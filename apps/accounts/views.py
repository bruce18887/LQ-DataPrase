import logging
from datetime import datetime, timedelta

from django.contrib.auth import authenticate
from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework import status
from rest_framework.exceptions import ValidationError
from rest_framework.generics import ListAPIView
from rest_framework.pagination import PageNumberPagination
from rest_framework.permissions import IsAuthenticated, AllowAny
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle
from rest_framework.views import APIView
from rest_framework_simplejwt.tokens import RefreshToken

from apps.common.errors import error_response

from . import audit
from .lifecycle import account_gate_reason, password_gate_reason
from .login_writes import note_counter_write_lost
from .models import AuditEvent, User, UserSetting
from .permissions import FeaturePermission
from .serializers import (
    AuditEventSerializer,
    LoginSerializer,
    PasswordChangeSerializer,
    ProfileSerializer,
    TokenResponseSerializer,
    UserProfileSerializer,
    UserSettingSerializer,
)
from .services import get_user_setting
from .tokens import get_tokens_for_user, revoke_refresh_tokens

logger = logging.getLogger(__name__)

MAX_LOGIN_ATTEMPTS = 5
LOCKOUT_DURATION = timedelta(minutes=15)

# 审计 detail 里的等待时长从这个常量推导，**不**抄字面 15：常量若调，抄来的数字会
# 开始说谎，而审计是事后取证的。下面 `_error(...)` 载荷里那两个字面 15（文案那句
# 「已被锁定 15 分钟」与 `retry_after_minutes=15`）反过来是**故意**抄死的 —— 那是已下发的
# API 契约（`LoginPage.vue` 按 `retry_after_minutes` 出提示，`apps/accounts/tests.py` 与
# `test_audit_login_events.py` 按它取值）。抄死的代价要讲清楚：真的调常量时**没人会 notice**
# 载荷在说谎（M5b 实测：常量改 20 分钟，114 例全绿，因为那两处本来就返回字面 15），
# 所以改常量属于契约变更，得单独一次改动并同时复核那两处字面值与两条载荷判据。
# 判据：test/backend/test_audit_login_events.py 同时钉「detail 跟着常量」与「载荷仍是 15」。
_AUDIT_LOCKOUT_MINUTES = int(LOCKOUT_DURATION.total_seconds() // 60)

# Stable error codes the front-end branches on. Never rename — the
# front-end LoginPage.vue switches on these strings to pick a Chinese
# user-facing message.
LOGIN_ERROR_CODES = {
    'MISSING_CREDENTIALS': 'missing_credentials',
    'USER_NOT_FOUND': 'user_not_found',
    'INVALID_CREDENTIALS': 'invalid_credentials',
    'ACCOUNT_DISABLED': 'account_disabled',
    'ACCOUNT_LOCKED': 'account_locked',
    # spec 2026-11-28 §3.4：有效期已过的账号在发 token 前就被拒。码名与认证类
    # （apps/accounts/authentication.py 的 AccountExpired）刻意同名 —— 前端对
    # 「登录被拒」与「拿着旧 token 被拒」做同一处理（清会话回登录页）。
    'ACCOUNT_EXPIRED': 'account_expired',
}


def _error(code, detail, *, status_code, **extra):
    """Standard error envelope so the front-end can pattern-match
    on ``code`` without parsing free-form ``detail`` text.

    形态由 apps/common/errors.error_response 统一（评审 P1-5）：这里只是保留
    登录侧既有的「detail 必填 + 任意附加字段」调用习惯，附加字段原样透传。
    """
    return error_response(code, detail, status_code, **extra)


def _login_row_gone(request, username):
    """窄写命中 0 行 ⇒ 降到密码错误那发 401：既不 500，也绝不把删掉的行写回来。

    兜底动作（WARNING + 快照口径的审计）连同全部理由在
    `apps/accounts/login_writes.note_counter_write_lost`；信封留在这里是因为
    `LOGIN_ERROR_CODES` 与 `_error` 都住本文件（反向 import 会成环）。
    不报 `remaining_attempts`：行都没了，任何剩余次数都是凭空的数（前端按 != null 才显示）。
    **不对称是有意的**：同一条 NotUpdated 刻意不往下面 `UserProfileView.put` 接 ——
    自服务写撞上被删的行该给 401 还是 404 得先定，不属本批，那条路上目前仍会冒到 500。
    """
    note_counter_write_lost(request, username)
    return _error(
        LOGIN_ERROR_CODES['INVALID_CREDENTIALS'],
        '密码错误，请重试',
        status_code=status.HTTP_401_UNAUTHORIZED,
    )


class LoginView(APIView):
    permission_classes = [AllowAny]
    # Login may take a beat (LDAP/SSO/etc) but not the full 30s axios
    # timeout. Keep the server's hard limit tight so the user gets a
    # meaningful "server slow" error rather than the generic timeout.
    authentication_classes: list = []
    # IP-scoped rate limit — the 'login' scope in
    # ``REST_FRAMEWORK['DEFAULT_THROTTLE_RATES']`` (config/settings/base.py).
    #
    # ``ScopedRateThrottle`` keys on the authenticated user when there is one
    # and on the client IP otherwise. Login requests are always anonymous here
    # (``authentication_classes`` is empty), so this is purely an IP throttle.
    # It is a *complement* to the per-account lockout below (5 failures → 423 +
    # 15 min): that one defends a single username, this one defends the
    # endpoint — one host cannot enumerate usernames, nor lock real users out
    # by spraying failures against them.
    #
    # Exceeding it returns 429 with ``code: 'throttled'`` via the global
    # exception handler (apps/common/exceptions.py), not the local ``_error``
    # envelope — the front-end maps that code already.
    throttle_classes = [ScopedRateThrottle]
    throttle_scope = 'login'

    def post(self, request):
        serializer = LoginSerializer(data=request.data)
        if not serializer.is_valid():
            missing = []
            for field in ('username', 'password'):
                if not serializer.validated_data.get(field):
                    missing.append(field)
            return _error(
                LOGIN_ERROR_CODES['MISSING_CREDENTIALS'],
                f'请填写 {"、".join(missing) if missing else "用户名和密码"}',
                status_code=status.HTTP_400_BAD_REQUEST,
                missing_fields=missing,
            )

        username = serializer.validated_data['username']
        password = serializer.validated_data['password']

        # `filter().first()` 而非 `get()`：两条路径的语句数实测相同（各 1 条 SELECT，
        # 见 test/backend/test_login_path_statements.py 的缺失/命中形状判据），
        # 差异只在 SQL 形状与不走异常控制流。
        user = User.objects.filter(username=username).first()
        if user is None:
            # 库里没有这一行 ⇒ `target=` 无从给起，快照列 target_username 就是全部线索；
            # 探测用的超长用户名由写入器的 `_snapshot` 截到列宽（spec §5.4 规则 2）。
            audit.record(request, 'login_failure', target_username=username,
                         detail={'reason': 'unknown_user'})
            return _error(
                LOGIN_ERROR_CODES['USER_NOT_FOUND'],
                f'用户名「{username}」不存在，请确认后重试',
                status_code=status.HTTP_401_UNAUTHORIZED,
            )

        # Disabled account is checked before lockout so the user gets a
        # stable, fixable message ("ask the admin to re-enable") rather
        # than a confusing "try again in 15 minutes".
        if not user.is_active:
            audit.record(request, 'login_failure', target=user,
                         detail={'reason': 'account_disabled'})
            return _error(
                LOGIN_ERROR_CODES['ACCOUNT_DISABLED'],
                '账号已被禁用，请联系管理员',
                status_code=status.HTTP_403_FORBIDDEN,
            )

        if user.lockout_until and user.lockout_until > timezone.now():
            remaining_minutes = max(
                1, (user.lockout_until - timezone.now()).seconds // 60 + 1
            )
            audit.record(request, 'login_failure', target=user,
                         detail={'reason': 'account_locked',
                                 'retry_after_minutes': remaining_minutes})
            return _error(
                LOGIN_ERROR_CODES['ACCOUNT_LOCKED'],
                f'登录失败次数过多，账号已被锁定，请在 {remaining_minutes} 分钟后重试',
                status_code=status.HTTP_423_LOCKED,
                retry_after_minutes=remaining_minutes,
                locked_until=user.lockout_until.isoformat(),
            )

        authenticated_user = authenticate(
            request, username=username, password=password
        )

        if authenticated_user is None:
            # AUTH-5（规格复审挖出、不在计划风险表里）：这两支以前是**裸 `user.save()`**，
            # 写的是上面 `filter(...).first()` 那份快照，而中间夹着 `authenticate()` 里
            # 那次 pbkdf2_sha256$1200000（本机实测约 0.3 s）。整行写会把这 0.3 s 内管理员
            # 并发落库的 `is_active=False` / `valid_until` / `must_change_password` 按陈旧
            # 值盖回去 —— 被停用或过期的账号因为别人输错一次密码就复活，且这条通路
            # **未认证也能触发**。收窄成「只写本分支拥有的列」，与下面成功路径
            # （`update_fields=['last_login','login_attempts','lockout_until']`）同一条纪律。
            # 判据：test/backend/test_login_path_statements.py 的 AUTH-5 两条（列集合 +
            # 库里的值，注入形状与局限写在那份探针的 docstring 里）。
            user.login_attempts += 1
            if user.login_attempts >= MAX_LOGIN_ATTEMPTS:
                user.lockout_until = timezone.now() + LOCKOUT_DURATION
                user.login_attempts = 0
                try:
                    user.save(update_fields=['login_attempts', 'lockout_until'])
                except User.NotUpdated:
                    # 行没了 ⇒ 没有可锁的东西：423 + locked_until 会在库里宣称一次
                    # 从未发生的锁定，所以降回下面那支的 401（理由见 `_login_row_gone`）。
                    return _login_row_gone(request, username)
                # 两条行、顺序即时间线：先记「这一次为什么失败」，再记「它触发了锁定」
                # 这个状态变化（spec §5.2 把 account_locked 定义为状态变化，不是第五次
                # 失败的别名 —— 计数已被清零，不单独留这一笔就查不到锁于何时）。
                audit.record(request, 'login_failure', target=user,
                             detail={'reason': 'bad_password',
                                     'remaining_attempts': 0})
                audit.record(request, 'account_locked', target=user,
                             detail={'retry_after_minutes': _AUDIT_LOCKOUT_MINUTES,
                                     'locked_until': user.lockout_until.isoformat()})
                return _error(
                    LOGIN_ERROR_CODES['ACCOUNT_LOCKED'],
                    f'连续 {MAX_LOGIN_ATTEMPTS} 次登录失败，账号已被锁定 15 分钟',
                    status_code=status.HTTP_423_LOCKED,
                    retry_after_minutes=15,
                    locked_until=user.lockout_until.isoformat(),
                )
            # 这一支只动 `login_attempts` 一列（见上面 AUTH-5 那段）。
            try:
                user.save(update_fields=['login_attempts'])
            except User.NotUpdated:
                # 同一条竞态、同一个收口：无行可加 ⇒ 401，不是 500，也不 INSERT 回来。
                return _login_row_gone(request, username)
            remaining = MAX_LOGIN_ATTEMPTS - user.login_attempts
            audit.record(request, 'login_failure', target=user,
                         detail={'reason': 'bad_password',
                                 'remaining_attempts': remaining})
            return _error(
                LOGIN_ERROR_CODES['INVALID_CREDENTIALS'],
                '密码错误，请重试',
                status_code=status.HTTP_401_UNAUTHORIZED,
                remaining_attempts=remaining,
            )

        # 有效期门排在 authenticate() **之后**：密码错的人不该借这里探出
        # 「这个账号存在且已过期」。也排在写 last_login **之前** —— 被拒的这次
        # 尝试不该把「最后登录」刷成现在（用户管理页那一列会因此说谎）。
        gate = account_gate_reason(user)
        if gate is not None:
            audit.record(request, 'login_failure', target=user,
                         detail={'reason': 'account_expired'})
            return _error(
                LOGIN_ERROR_CODES['ACCOUNT_EXPIRED'],
                '账号已过期，请联系管理员延长有效期',
                status_code=status.HTTP_403_FORBIDDEN,
            )
        # 强制改密不拦登录：登录响应要带标记，前端据此直接进强制改密页；
        # 真正拦业务请求的是认证类（那才是绕过不了的那道门）。
        pwd_reason = password_gate_reason(user)

        # 成功登录统一落三件事：最后登录时刻、失败计数清零、锁定时间清空。
        # 这里不再做「只在确有东西要清时写」的条件判断 —— 「最后登录」是产品要求显示的
        # 字段（用户管理页一直在渲染它），而**本仓这条 JWT 登录通路从来没写过它**：本视图走
        # `authenticate()` → ModelBackend，它不发 `user_logged_in`（只有
        # `contrib.auth.login()` 发，签 JWT 从不调它），Django 挂在信号上的
        # `update_last_login` 接收器因此一次都没跑过。
        # 唯一早就在写它的是 Django admin 的登录页（`config/urls.py` 挂了 `admin/`，
        # `AdminSite.login` → `contrib.auth.views.LoginView.form_valid` → `auth_login`），
        # 那条走 session 且要 `is_staff`，产品里没有入口，普通 `user` 角色也进不去 ——
        # 所以「管理页那一列一直是空的」在实际使用中成立，但别把话说过成「全仓没有通路」。
        # 顺带被这次无条件写清掉的：过期的 `lockout_until`。原来那半个条件
        # （`lockout_until is not None`）的全部理由就是「过期之后没有通路会碰它」——
        # 现在成功登录就是那条通路，条件本身不再是区分点，连同理由一起删。
        # 代价：干净账号的成功路径比 2026-10-30 那次收敛多一条 UPDATE，
        # 语句形状判据已随之重测（`test/backend/test_login_path_statements.py` 模块头）。
        user.last_login = timezone.now()
        user.login_attempts = 0
        user.lockout_until = None
        user.save(update_fields=['last_login', 'login_attempts', 'lockout_until'])

        remember = serializer.validated_data.get('remember', False)
        tokens = get_tokens_for_user(user, remember=remember)
        audit.record(request, 'login_success', actor=user, target=user)

        response_data = TokenResponseSerializer({
            'token': tokens['access'],
            'user_id': user.id,
            'username': user.username,
            'role': user.role,
            'display_name': user.display_name,
        })

        return Response({
            **response_data.data,
            'refresh': tokens['refresh'],
            # 生命周期三字段走响应体而不进 TokenResponseSerializer：`valid_until`
            # 按 `isoformat()` 原样交（UTC 的 `+00:00`），与同一响应里的
            # `locked_until` 口径一致；而 DRF 的 DateTimeField 会按当前时区
            # （Asia/Shanghai）重渲染成 `+08:00`。两者指同一时刻，前端要解析而不是
            # 切字符串 —— profile 的 `valid_until` 正是走序列化器的那一种写法。
            'password_change_required': pwd_reason is not None,
            'password_change_reason': pwd_reason,
            'valid_until': user.valid_until.isoformat() if user.valid_until else None,
        })


class LogoutView(APIView):
    # 登出要能在 access 已过期时仍然生效：被吊销的凭据在 body 的 refresh 里，
    # 不能因为 Authorization 头过期就先 401 掉。
    permission_classes = [AllowAny]
    authentication_classes: list = []

    def post(self, request):
        try:
            refresh_token = request.data.get('refresh')
            if refresh_token:
                token = RefreshToken(refresh_token)
                token.blacklist()
        except Exception:
            pass
        return Response({'detail': 'Successfully logged out.'})


def _concrete_update_fields(instance, changed):
    """筛出 ``save(update_fields=…)`` 真收得下的键（= 表里确有这一列）。

    Django 6.0.9 的 ``Model.save`` 拿 ``_meta._non_pk_concrete_field_names`` 比对
    ``update_fields``，多出来的键直接 ``ValueError`` ⇒ HTTP 500（引符号名不引行号：
    ``.venv`` 不入库，行号会静默腐烂 —— 同 `apps/accounts/audit.py` 文件头的约定）。
    ``list(serializer.validated_data)`` 今天恰好全是列，但那是**巧合不是契约**：将来
    给序列化器加一个可写的非具体字段（注解 / property / 方法字段），整条自服务路由
    就会 500。这里把非具体键挡在写之外，并给它记一条 WARNING —— 过滤不能是静默的，
    否则加字段的人只会看到「它从来没落库」。
    键名与 attname 两个口径都收（FK 的 ``user``/``user_id``），与 Django 自己一致。
    """
    columns = {
        name
        for field in instance._meta.concrete_fields
        if not field.primary_key
        for name in (field.name, field.attname)
    }
    dropped = [name for name in changed if name not in columns]
    if dropped:
        logger.warning(
            '%s.save(update_fields=…) 收到非具体字段 %s：这些键没有对应的模型列，'
            '已被排除在本次写之外（validated_data 里有它们却不落库 = 需要显式通路）。',
            type(instance).__name__, dropped,
        )
    return [name for name in changed if name in columns]


class UserProfileView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        # ProfileSerializer, not UserSerializer: 只有自读需要头像 data URL，
        # 管理员用户列表仍用 UserSerializer（列表不背 base64，见序列化器注释）。
        serializer = ProfileSerializer(request.user)
        return Response(serializer.data)

    def put(self, request):
        # UserProfileSerializer, not UserSerializer: this endpoint is open to
        # every authenticated user, so role/is_active/username must not be
        # writable here (self-promotion to administrator was a single PUT away).
        serializer = UserProfileSerializer(
            request.user, data=request.data, partial=True
        )
        serializer.is_valid(raise_exception=True)
        # AUTH-2：不用 serializer.save()（ModelSerializer.update 末尾是不带
        # update_fields 的全行 save，SET 里连 password/is_active/valid_until/
        # must_change_password/role 都在写）——陈旧内存对象会把管理员并发的
        # 停用/改期盖回去（风险 A1）。这里只回写本次校验通过的展示列；
        # 空变更集 ⇒ update_fields=[] ⇒ Django 直接早退，整请求零写。
        # 响应仍交 serializer.data，载荷形状与收窄前逐字段一致。
        # AUTH-2 复审 Finding 3：过一遍「这键在表里真有列吗」再交给 update_fields ——
        # 见 _concrete_update_fields（同文件 UserSettingsView.put 共用这一形状，那边尚未接）。
        update_fields = _concrete_update_fields(request.user, serializer.validated_data)
        for attr in update_fields:
            setattr(request.user, attr, serializer.validated_data[attr])
        request.user.save(update_fields=update_fields)
        return Response(serializer.data)


class UserSettingsView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        """只读：缺行时**不建行**，交出内存默认实例（D2）。

        读走 D1 的单一入口 `get_user_setting`（只读分支，`apps/accounts/services.py`）：
        行缺失 ⇒ None ⇒ 构造 `UserSetting(user_id=request.user.pk)` 交给序列化器。
        为什么不是计划正文那句 `UserSetting(user=request.user)`：传 `user` 对象会让
        Django 的 `Model.__init__` 把这条**未落库**实例挂进 `request.user` 的反向缓存
        （D1 的毒缓存，`test_user_setting_reads.py::UnsavedCacheGuardTests` 钉着可达性），
        同请求内直读 `user.settings` 的通路（`apps/common/user_settings.py` 的
        `get_cpk_thresholds`、`apps/export/views.py` 的 `to_excel`）就会把它当真实设置；
        `user_id=` 形状实测（Django 6.0.9，本机 2026-10-30 量出）不碰那份缓存，判据在
        `test/backend/test_accounts_write_paths.py::SettingsGetCacheShapeTests`。
        序列化器不暴露 `id`/`user`，内存默认实例与 HEAD「先建行再序列化」的 JSON 逐字段
        等价（同文件 `test_get_without_row_serializes_the_head_row_body` 现场比对）。
        """
        settings = get_user_setting(request.user)
        if settings is None:
            settings = UserSetting(user_id=request.user.pk)
        serializer = UserSettingSerializer(settings)
        return Response(serializer.data)

    def put(self, request):
        """写通路：缺行仍建行（走 helper 的 `create=True`），但 UPDATE 只写本次变更的列 ——
        不带 `update_fields` 的全行写实测 SET 里 **28 列**（`user_id` + 27 个设置列，含 5 个
        `sftp_last_*`；`UserSettingSerializer` 只暴露 22 个字段，那是字段数不是列数，
        两个数别混 —— 出处是现量：同文件 `SettingsPutWriteShapeTests
        .test_head_full_row_update_sets_28_columns_not_the_22_serializer_fields`；
        2026-12-08 随 `artifact_retention_days` / `storage_quota_bytes` 两列同轮改记 28/22）。
        空变更集 ⇒ `update_fields=[]` ⇒ Django 6.0.9 在 `db/models/base.py:843` 直接早退，
        一条 UPDATE 都不发，因此这里**不需要**额外的 `if changed:` 守卫（守卫是死码，复评审
        Minor 1 已删）。别把 `test_put_empty_body_writes_nothing` 读成「视图里没有守卫」的判据 ——
        它钉的是零写与语句形状；守卫加回去本批照样 `Ran 20 / OK`（2026-10-30 两轮各量一次）。
        整块包在 `transaction.atomic()` 里：建行与补写同生同灭 —— 失败或校验不过时
        库里不留一条只有默认值的行。这层包裹是**新增**保证，不是找回丢掉的东西：
        本仓 DRF 3.18.3 的 `serializer.save()` 自己不带原子块（`ATOMIC_REQUESTS` 也没开），
        代价是一对 SAVEPOINT/RELEASE，账面钉在 `SettingsPutAtomicityTests`。
        """
        with transaction.atomic():
            settings = get_user_setting(request.user, create=True)
            serializer = UserSettingSerializer(
                settings, data=request.data, partial=True
            )
            serializer.is_valid(raise_exception=True)
            changed = serializer.validated_data
            for attr, value in changed.items():
                setattr(settings, attr, value)
            settings.save(update_fields=list(changed))
        return Response(serializer.data)


class ChangePasswordView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        serializer = PasswordChangeSerializer(
            data=request.data, context={'user': request.user}
        )
        serializer.is_valid(raise_exception=True)
        # 新旧相同必须在写入前拒：否则 `set_password` 会把同一串再哈希一遍，
        # `password_changed_at` 跟着刷新，「改了密码」这件事在库里成了假的。
        # 放在序列化器**之后**是有意的：那一步已经把「旧密码不对 / 两次不一致 /
        # 弱口令」报完，用户拿到的第一条错误始终是最该先修的那个。
        if request.user.check_password(serializer.validated_data['new_password']):
            return error_response('same_password', '新密码不能与当前密码相同')
        with transaction.atomic():
            request.user.set_password(serializer.validated_data['new_password'])
            request.user.password_changed_at = timezone.now()
            request.user.must_change_password = False
            request.user.save(update_fields=[
                'password', 'password_changed_at', 'must_change_password',
            ])
            revoke_refresh_tokens(request.user)
        # 审计写在 atomic 块之后（不是里面）：生产上是 autocommit，record() 因此只发一条
        # INSERT；写进块里整条通路多一对 SAVEPOINT/RELEASE（本机实跑 5 条 vs 7 条）。
        audit.record(request, 'password_changed',
                     actor=request.user, target=request.user)
        return Response({'detail': '密码已修改，请重新登录。'})


# 审计查询的分页边界，取 spec §6 那两个数（默认 50、最大 100）。
# 这三套页大小各有域、别去「对齐」：`REST_FRAMEWORK['PAGE_SIZE']=20` 是全局默认，
# `apps/common/constants.py` 的 `PAGE_SIZE_MIN/MAX`（50–500）管数据浏览侧的序列化器，
# 这两数只管审计页（50，1–100）。`AUDIT_PAGE_SIZE_DEFAULT` 与 `PAGE_SIZE_MIN` 相等纯属巧合。
AUDIT_PAGE_SIZE_DEFAULT = 50
AUDIT_PAGE_SIZE_MAX = 100


class AuditEventPagination(PageNumberPagination):
    """`page_size_query_param` 必须显式声明：全局分页类那个值是 None，参数会被整个忽略。

    刻意**不**设 `max_page_size`：上限由 `AuditEventListView.get_queryset` 判成 400，
    那层 clamp 一次都够不到 —— 留着它只会让后来人以为「超限是被 clamp 掉的」而去删校验。
    DRF 3.18.3 原生对 `page_size` 一个 400 都不发（现量 `get_page_size()`：`0`/`-5`/
    `abc`/`2.5`/空串一律静默回落默认值，`101` 在配了 max_page_size 时静默截到上限），
    所以显式校验是唯一那道闸，判据是
    `test/backend/test_audit_api.py::BadParamTests::test_page_size_that_drf_would_silently_absorb`。
    """

    page_size = AUDIT_PAGE_SIZE_DEFAULT
    page_size_query_param = 'page_size'


def _parse_day_bound(raw, *, name, end_of_day):
    """`YYYY-MM-DD` → 项目时区里的整日边界；`end_of_day` 交回**次日零点**，配 `__lt` 用。

    用「次日零点 + `__lt`」而不是「当天 23:59:59 + `__lte`」：`created_at` 存到微秒，
    现量 23:59:59.123456 那一行在 `__lte(23:59:59)` 下会被筛掉、在 `__lt(次日零点)` 下留着。
    边界一律 `timezone.make_aware(...)`（默认取当前时区 = `TIME_ZONE`），不拿 UTC 拼
    —— spec §10 要的就是这一条。
    """
    if not raw:
        return None
    try:
        day = datetime.strptime(raw, '%Y-%m-%d').date()
    except ValueError:
        raise ValidationError(f'{name} 必须是 YYYY-MM-DD：{raw}')
    if end_of_day:
        day = day + timedelta(days=1)
    return timezone.make_aware(datetime(day.year, day.month, day.day))


class AuditEventListView(ListAPIView):
    """审计时间线的读端点（spec §6）：只读、管理员专用、参数不合契约就给 400 信封。

    校验全部排在过滤之前：倒置的日期区间若直接进 filter，得到的是一个形状完好的空页，
    用户读到的是「那两天没有事件」而不是「日期填反了」。`page` 不归这里管 —— 非法页码
    由 DRF 分页自己抛 `NotFound`（404 `not_found`），判据
    `test_audit_api.py::PaginationTests::test_invalid_page_number_is_404_not_400`。

    这组东西（分页类 + `_parse_day_bound` + 本视图，约 110 行）是 `views.py` 里最后一块
    还能整块搬走的：本文件现在 594 行（会漂，动前先量）、上限 600，再往里加东西之前先切出
    `apps/accounts/audit_views.py`（本仓没有 `views` 包，只有 `apps/datafiles/views/`
    那个目录先例），别靠削注释腾地方。
    """

    queryset = AuditEvent.objects.all()
    serializer_class = AuditEventSerializer
    permission_classes = [IsAuthenticated, FeaturePermission]
    required_feature = 'audit_log_view'
    pagination_class = AuditEventPagination

    def get_queryset(self):
        params = self.request.query_params

        event = params.get('event', '')
        if event and event not in audit.AUDIT_EVENTS:
            raise ValidationError(f'未知审计事件码：{event}')

        username = params.get('username', '')
        # 上限取模型列宽（`audit.USERNAME_MAX_LENGTH` 由 `actor_username.max_length` 现推），
        # 不在这里抄第二份：两份一旦漂移，坏的方向是「一个存得进快照列的用户名被筛掉」，
        # 于是审计页永远搜不到那笔事件，而搜的那串字符本身看着完全合法。
        if len(username) > audit.USERNAME_MAX_LENGTH:
            raise ValidationError(f'username 最长 {audit.USERNAME_MAX_LENGTH} 字符')

        date_from = _parse_day_bound(params.get('date_from', ''),
                                     name='date_from', end_of_day=False)
        date_to = _parse_day_bound(params.get('date_to', ''),
                                   name='date_to', end_of_day=True)
        # 同一天不算倒置：`date_to` 已经是次日零点，所以判据是 `>=` 而不是 `>`。
        if date_from is not None and date_to is not None and date_from >= date_to:
            raise ValidationError('date_from 不能晚于 date_to')

        # 空值走默认（与 DRF 同侧：空串在它那里也是回落默认 50）；解析用 `int()`，
        # 和 DRF 后面那次 `int()` 同一个口径，两边不会把同一个值读成两个数。
        size_raw = params.get('page_size') or ''
        if size_raw:
            try:
                size = int(size_raw)
            except ValueError:
                raise ValidationError('page_size 必须是整数')
            if not 1 <= size <= AUDIT_PAGE_SIZE_MAX:
                raise ValidationError(f'page_size 必须在 1–{AUDIT_PAGE_SIZE_MAX} 之间')

        qs = self.queryset
        if event:
            qs = qs.filter(event=event)
        if username:
            # actor 与 target 两侧都搜：管理员来这一页多半是在问「我的账号被人动过没有」，
            # 只搜操作者那一侧对这个问题一律答「没有记录」。
            qs = qs.filter(Q(actor_username__icontains=username)
                           | Q(target_username__icontains=username))
        if date_from is not None:
            qs = qs.filter(created_at__gte=date_from)
        if date_to is not None:
            qs = qs.filter(created_at__lt=date_to)
        # `-id` 是为了让排序成为**全序**：只按 `-created_at` 排时，时间戳相同的两笔谁在前
        # 由执行计划决定，翻页就会重复/漏行。本机现量（200 次连记两笔）量不出平手 —— 两次
        # INSERT 之间天然差约 134–149 µs；但那是「一次写要花时间」的副产品，不是引擎的
        # 承诺：相邻两次 `timezone.now()` 在同一进程里 2000 次有 1402 次撞成同一个值，
        # 换后端、换索引、或将来把两笔审计并到同一次写里，平手就会真的出现。
        # 两支判据（同瞬间的顺序/页边界 + 发出的 ORDER BY 文本）都在
        # `test_audit_api.py::PaginationTests` 里 —— 前者在本机抓不到删掉 `-id`，
        # 唯一抓得住它的是后者，理由写在那条用例的 docstring。
        return qs.order_by('-created_at', '-id')
