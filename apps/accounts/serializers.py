import base64
from datetime import timedelta

from django.conf import settings
from django.utils import timezone
from rest_framework import serializers
from rest_framework_simplejwt.serializers import TokenRefreshSerializer
from rest_framework_simplejwt.tokens import RefreshToken

from apps.common.constants import PAGE_SIZE_MAX, PAGE_SIZE_MIN
from apps.common.export_naming import EXPORT_TEMPLATE_DEFAULTS, MAX_TEMPLATE_LENGTH
from apps.common.usernames import is_safe_username
from .avatar import JPEG_DATA_URL_PREFIX, resolve_avatar_file
from .lifecycle import days_remaining, is_admin, password_gate_reason
from .models import AuditEvent, User, UserSetting, DEFAULT_HIDDEN_COLUMNS
from .password_policy import validate_password_or_raise
from .tokens import REMEMBER_CLAIM, REMEMBER_REFRESH_LIFETIME, sync_outstanding_expiry

# 图表 DPI 合法区间：须与设置页 el-input-number 的 min/max（ChartSettingsForm.vue）
# 以及 apps/export/charts.py 的 EXPORT_DPI_MIN/MAX 三处一致，
# 由 apps/export/tests_chart_dpi.py 的三方一致性用例钉住。
CHART_DPI_MIN = 72
CHART_DPI_MAX = 600

# 「默认每页行数」的上下界住在 apps.common.constants（唯一事实源），此处只引用。


class ValidUntilValidationMixin:
    """``valid_until`` 的唯一校验口径（创建与编辑两条写路共用）。

    抽出来不是为了少写三行：编辑路径（``UserSerializer``）与创建路径
    （``UserCreateSerializer``）一旦各写一份，就会出现「PUT 拒绝过去时间、
    POST 照收」这种口径漂移 —— 创建即锁死的账号正是这样造出来的
    （``days_remaining`` 立刻为 0，人却刚拿到初始口令）。
    """

    def validate_valid_until(self, value):
        # null = 不限（管理员豁免或运维显式建的不限期账号）。已是过去的日期
        # 存进去只会造出一个「创建即锁死」的账号，没人会想要这个结果。
        if value is not None and value <= timezone.now():
            raise serializers.ValidationError('有效期必须晚于当前时间')
        return value


class UserSerializer(ValidUntilValidationMixin, serializers.ModelSerializer):
    """Admin-facing representation.

    ``role`` / ``is_active`` stay writable here on purpose: this is the
    serializer ``UserManagementViewSet`` uses for its CRUD, and that ViewSet is
    gated by ``FeaturePermission('user_management')`` (administrators only).
    Self-service profile writes must use :class:`UserProfileSerializer`.

    生命周期三字段是只读派生值（`SerializerMethodField`）：它们回答的是
    「现在这门拦不拦得住这个账号」，不是可设置的属性。``GET /auth/profile/``
    用的是 :class:`ProfileSerializer`（= 本类 + 只读 ``avatar``），强制改密页
    与顶栏因此读得到自己的状态；本类本身**不带** ``avatar``，管理员列表不背
    base64。
    """

    password_change_required = serializers.SerializerMethodField()
    password_change_reason = serializers.SerializerMethodField()
    days_remaining = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = [
            'id', 'username', 'email', 'display_name', 'role',
            'is_active', 'date_joined', 'last_login', 'lockout_until',
            'valid_until', 'password_change_required', 'password_change_reason',
            'days_remaining',
        ]
        read_only_fields = ['id', 'date_joined', 'last_login', 'lockout_until']

    def get_password_change_required(self, obj):
        return password_gate_reason(obj) is not None

    def get_password_change_reason(self, obj):
        return password_gate_reason(obj)

    def get_days_remaining(self, obj):
        return days_remaining(obj.valid_until)


def avatar_data_url(user):
    """头像的唯一读出口：``data:image/jpeg;base64,…``，没有就是 ``None``。

    走「读文件 → base64」而不是把二进制存库：头像只有一张 256×256 的 JPEG
    （约 25–40KB base64），自读 profile 时顺手带上最省事；同时**不开** media
    静态路由，数据目录对外仍是黑的。

    文件不在盘上（手工清了 media、换机迁移漏拷）返回 ``None`` 而不是抛：头像
    是装饰性数据，读不到不该把整个 profile 打成 500。``avatar_path`` 越出
    ``avatars/`` 目录（脏数据/手工改库）时也按缺失处理 —— 读路径不做目录穿越。
    """
    path = resolve_avatar_file(
        settings.MEDIA_ROOT, getattr(user, 'avatar_path', '') or '')
    if path is None:
        return None
    try:
        with open(path, 'rb') as handle:
            payload = handle.read()
    except OSError:
        return None
    return JPEG_DATA_URL_PREFIX + base64.b64encode(payload).decode('ascii')


class ProfileSerializer(UserSerializer):
    """``GET /api/v1/auth/profile/`` 的读形 = :class:`UserSerializer` + 头像。

    **不要**把 ``avatar`` 塞进 ``UserSerializer``：那个序列化器同时服务管理员
    用户列表（``UserManagementViewSet``），每人 25–40KB 的 base64 会把列表响应
    放大一个数量级。PUT 仍走 :class:`UserProfileSerializer`（不含 avatar 字段，
    头像只能经 ``/auth/avatar/`` 换，避免用 profile 写路直改路径）。
    """

    avatar = serializers.SerializerMethodField()

    class Meta(UserSerializer.Meta):
        fields = UserSerializer.Meta.fields + ['avatar']

    def get_avatar(self, obj):
        return avatar_data_url(obj)


class UserProfileSerializer(serializers.ModelSerializer):
    """Self-service profile (``PUT /api/v1/auth/profile/``).

    Deliberately narrower than :class:`UserSerializer`. That endpoint only
    requires ``IsAuthenticated``, and ``FeaturePermission`` re-reads ``role``
    from the DB on every request — so a writable ``role`` let any regular user
    promote itself with ``PUT /auth/profile/ {"role": "administrator"}`` and
    then reach user management / data delete / system config. A writable
    ``is_active`` likewise allowed self-unlock after a lockout, and a writable
    ``username`` would rename the login identity. Role and activation changes
    remain an admin-only action via ``UserManagementViewSet``.
    """

    class Meta:
        model = User
        fields = [
            'id', 'username', 'email', 'display_name', 'role',
            'is_active', 'date_joined', 'last_login', 'lockout_until',
        ]
        read_only_fields = [
            'id', 'username', 'role', 'is_active',
            'date_joined', 'last_login', 'lockout_until',
        ]


class UserCreateSerializer(ValidUntilValidationMixin, serializers.ModelSerializer):
    password = serializers.CharField(
        write_only=True,
        min_length=8,
        error_messages={'min_length': '密码至少 8 位'},
    )

    class Meta:
        model = User
        fields = [
            'id', 'username', 'email', 'display_name', 'role',
            'password', 'is_active', 'valid_until',
        ]
        read_only_fields = ['id']

    def validate_username(self, value):
        if not is_safe_username(value):
            raise serializers.ValidationError('账号名无法用作数据目录名')
        return value

    def validate(self, attrs):
        # 相似度校验需要 username/email，用户尚未落库时先构造内存实例。
        validate_password_or_raise(
            attrs['password'],
            User(username=attrs.get('username', ''), email=attrs.get('email', '')),
        )
        return attrs

    def create(self, validated_data):
        password = validated_data.pop('password')
        user = User(**validated_data)
        user.set_password(password)
        if is_admin(user):
            # 管理员两个 gate 恒放行（lifecycle.is_admin 同口径），所以这两项默认值
            # 对管理员一律不落：写进 +90 天就是一个**永不生效**的到期日 —— 列表上
            # `days_remaining` 照常倒数到 0、到期也不拦，运维会以为期限生效了；
            # `must_change_password=True` 同理会永不出现在强制改密页。
            user.valid_until = None
            user.must_change_password = False
        else:
            # 新建普通账号的两条默认（spec 2026-11-28 §3.5）：给 90 天有效期，并要求
            # 首次登录改密 —— 管理员知道这串初始口令，不知道它的人不该能长期用下去。
            # 两项都在**同一次** INSERT 里落库（先 save 再补第二次 save 会多一条 UPDATE）。
            if user.valid_until is None:
                user.valid_until = timezone.now() + timedelta(
                    days=settings.ACCOUNT_DEFAULT_VALIDITY_DAYS)
            user.must_change_password = True
        user.save()
        UserSetting.objects.create(user=user)
        return user


class LoginSerializer(serializers.Serializer):
    username = serializers.CharField()
    password = serializers.CharField()
    remember = serializers.BooleanField(required=False, default=False)


class TokenResponseSerializer(serializers.Serializer):
    token = serializers.CharField()
    user_id = serializers.IntegerField()
    username = serializers.CharField()
    role = serializers.CharField()
    display_name = serializers.CharField()


class UserSettingSerializer(serializers.ModelSerializer):
    class Meta:
        model = UserSetting
        fields = [
            'page_size', 'chart_height', 'table_height', 'chart_dpi',
            'cpk_a_threshold', 'cpk_b_threshold', 'cpk_c_threshold',
            'chart_engine', 'chart_renderer', 'aggrid_header_font_size',
            'recent_files', 'max_recent_files', 'histogram_label_offset',
            'export_filename_templates',
            'export_timeout',
            'sftp_download_timeout',
            'default_hidden_columns',
            'filename_wrap',
            'analysis_chart_memory',
            'analysis_chart_state',
            'artifact_retention_days',
            'storage_quota_bytes',
        ]
        # 共享配额只走管理员配额接口（spec §5）；普通设置 PUT 带着该键也被忽略，
        # 而不是报校验错——旧客户端整对象回写时不该因多一个只读键而失败。
        read_only_fields = ['storage_quota_bytes']

    def to_representation(self, instance):
        data = super().to_representation(instance)
        # Always expose the full 8-key table (defaults merged with overrides)
        templates = data.get('export_filename_templates') or {}
        data['export_filename_templates'] = {**EXPORT_TEMPLATE_DEFAULTS, **templates}
        # 默认隐藏列：空列表（未设置/用户清空）回退到默认 8 列
        hidden = instance.default_hidden_columns
        data['default_hidden_columns'] = (
            hidden if isinstance(hidden, list) and hidden else list(DEFAULT_HIDDEN_COLUMNS)
        )
        return data

    def validate_export_filename_templates(self, value):
        if not isinstance(value, dict):
            raise serializers.ValidationError('export_filename_templates 必须是对象')
        for key, tpl in value.items():
            if not isinstance(key, str) or key not in EXPORT_TEMPLATE_DEFAULTS:
                raise serializers.ValidationError(f'未知导出类型: {key}')
            if not isinstance(tpl, str):
                raise serializers.ValidationError(f'{key} 的模板必须是字符串')
            if len(tpl) > MAX_TEMPLATE_LENGTH:
                raise serializers.ValidationError(
                    f'{key} 的模板不能超过 {MAX_TEMPLATE_LENGTH} 字符')
        return value

    def validate_export_timeout(self, value):
        if not isinstance(value, int) or not 30 <= value <= 3600:
            raise serializers.ValidationError('导出超时必须在 30-3600 秒之间')
        return value

    def validate_sftp_download_timeout(self, value):
        if not isinstance(value, int) or not 30 <= value <= 3600:
            raise serializers.ValidationError('SFTP 下载超时必须在 30-3600 秒之间')
        return value

    def validate_chart_dpi(self, value):
        if not isinstance(value, int) or not CHART_DPI_MIN <= value <= CHART_DPI_MAX:
            raise serializers.ValidationError(
                f'图表 DPI 必须在 {CHART_DPI_MIN}-{CHART_DPI_MAX} 之间')
        return value

    def validate_page_size(self, value):
        if not isinstance(value, int) or not PAGE_SIZE_MIN <= value <= PAGE_SIZE_MAX:
            raise serializers.ValidationError(
                f'每页行数必须在 {PAGE_SIZE_MIN}-{PAGE_SIZE_MAX} 之间')
        return value

    def validate_default_hidden_columns(self, value):
        if not isinstance(value, list):
            raise serializers.ValidationError('default_hidden_columns 必须是数组')
        if any(not isinstance(v, str) or not v.strip() for v in value):
            raise serializers.ValidationError('default_hidden_columns 的元素必须是字符串')
        if len(value) > 100:
            raise serializers.ValidationError('默认隐藏列数量不能超过 100')
        return [v.strip() for v in value]

    def validate_artifact_retention_days(self, value):
        # 与清理端的 clamp(1, 30) 同一区间（spec §6 effective_retention_days）。
        if not isinstance(value, int) or not 1 <= value <= 30:
            raise serializers.ValidationError('产物保留天数必须在 1-30 天之间')
        return value

    def validate_chart_renderer(self, value):
        if value not in ('svg', 'canvas'):
            raise serializers.ValidationError('图表渲染器必须为 svg 或 canvas')
        return value


class PasswordChangeSerializer(serializers.Serializer):
    old_password = serializers.CharField()
    new_password = serializers.CharField(
        min_length=8, error_messages={'min_length': '密码至少 8 位'}
    )
    confirm_password = serializers.CharField(
        min_length=8, error_messages={'min_length': '密码至少 8 位'}
    )

    def validate(self, data):
        user = self.context.get('user')
        if user is not None and not user.check_password(data['old_password']):
            raise serializers.ValidationError('当前密码不正确')
        if data['new_password'] != data['confirm_password']:
            raise serializers.ValidationError('两次输入的新密码不一致')
        validate_password_or_raise(data['new_password'], user)
        return data


class AdminResetPasswordSerializer(serializers.Serializer):
    new_password = serializers.CharField(
        min_length=8, error_messages={'min_length': '密码至少 8 位'}
    )

    def validate(self, attrs):
        validate_password_or_raise(
            attrs['new_password'], self.context.get('user')
        )
        return attrs


class AuditEventSerializer(serializers.ModelSerializer):
    """审计事件的对外读形（spec §6）；`fields` 清单与顺序都是 Task 11 那页的契约。

    整表 read-only 不是省事而是语义：`AuditEvent` 只由 `apps/accounts/audit.record()`
    追加（spec §5.1），序列化器一旦有可写字段，就出现「用 API 改审计」这条路 ——
    而取证记录能被改，等于没有记录。判据在
    `test/backend/test_audit_api.py::AccessAndShapeTests::test_serializer_exposes_no_writable_fields`
    （它比 `Meta.read_only_fields` 那句声明看的是 `_writable_fields` 这个事实）。
    `actor`/`target` 两个 FK 刻意不暴露：快照列已经带「当时是谁」，FK 在账号被删之后
    是 None，读出来只会让页面在「空用户名」和「快照用户名」之间二选一。
    """

    class Meta:
        model = AuditEvent
        fields = ['id', 'created_at', 'event', 'actor_username',
                  'target_username', 'ip_address', 'detail']
        read_only_fields = fields


class RememberAwareTokenRefreshSerializer(TokenRefreshSerializer):
    """SimpleJWT 轮换会把 refresh 重置回默认 7 天；这里给 remember 会话续回 30 天。"""

    def validate(self, attrs):
        remember = RefreshToken(attrs['refresh']).payload.get(
            REMEMBER_CLAIM, False
        )
        data = super().validate(attrs)
        if remember and 'refresh' in data:
            rotated = RefreshToken(data['refresh'])
            rotated[REMEMBER_CLAIM] = True
            rotated.set_exp(lifetime=REMEMBER_REFRESH_LIFETIME)
            data['refresh'] = str(rotated)
            # super() 已按 7 天 outstand() 过，把落库到期时间同步成 30 天。
            sync_outstanding_expiry(rotated)
        return data
