"""管理员账号管理视图集（从 ``views.py`` 原样搬出，行为不变）。

拆分理由只有一条：``apps/accounts/views.py`` 已顶到 600 行上限（本仓硬约束），
而本批（spec 2026-11-28）还要往登录/改密路径加东西。整块搬远比削注释腾地方安全：
这个视图集与 ``views.py`` 其余部分没有共享状态，只共用 ``serializers`` / ``audit`` /
``tokens`` 三个模块。

导入约定：``urls.py`` 与判据都从这里导入，``views`` **不再** re-export ——
留一条 ``from .views_users import *`` 会让「到底哪份是权威」重新变成两处。
"""

from datetime import datetime

from django.db import transaction
from django.utils import timezone
from rest_framework import viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from . import audit
from .models import User
from .permissions import FeaturePermission
from .serializers import (
    AdminResetPasswordSerializer,
    UserCreateSerializer,
    UserSerializer,
)
from .tokens import revoke_refresh_tokens


class UserManagementViewSet(viewsets.ModelViewSet):
    # 无序集合不能分页：`User.Meta` 无 ordering、`.query.order_by` 空 ⇒ 两次 LIMIT 查询之间不保证同一
    # 次序，页间可重复/漏行（还每次都命中 django/core/paginator.py 那条 UnorderedObjectListWarning），
    # 而 kpi 统计与 admin.spec.ts 的 afterAll 都要走完全表。取 `id`＝今天 SQLite 的 rowid 序，可见顺序
    # 不变、只把凑巧变成保证（同 `AuditEventListView` 的 `-id`）；判据 test_user_list_pagination.py
    queryset = User.objects.all().order_by('id')
    permission_classes = [IsAuthenticated, FeaturePermission]
    required_feature = 'user_management'
    # 审计 detail 的白名单（spec §5.3）：按构造排除其余一切，含任何口令字段。
    # `valid_until` 是本批（spec 2026-11-28 §3.5）加的：延期/取消限期属于账号状态
    # 变化，取证时要看得到。`perform_update` 负责把 datetime 转 iso 字符串 ——
    # 写入器不兜 datetime（apps/accounts/audit.py 规则 4），交进去就是整行丢失。
    AUDITABLE_FIELDS = (
        'username', 'email', 'display_name', 'role', 'is_active', 'valid_until',
    )

    def get_serializer_class(self):
        if self.action == 'create':
            return UserCreateSerializer
        return UserSerializer

    def update(self, request, *args, **kwargs):
        """
        Force ``partial=True`` on PUT as well. DRF's default
        ``ModelViewSet.update()`` hard-codes ``partial=False`` when
        forwarding to ``get_serializer()``, so a plain
        ``get_serializer`` override that sets ``partial=True`` by
        default is silently ignored on PUT. The front-end
        ``UserManagement.vue`` calls ``PUT /auth/users/<id>/ {is_active:
        false}`` to disable a user — a *partial* update — and we
        need the same lax semantics as ``UserProfileView.put()`` and
        DRF's built-in PATCH handler.
        """
        kwargs['partial'] = True
        return super().update(request, *args, **kwargs)

    def perform_create(self, serializer):
        instance = serializer.save()
        audit.record(
            self.request, 'user_created', actor=self.request.user, target=instance,
            detail={'role': instance.role, 'is_active': instance.is_active},
        )

    def perform_update(self, serializer):
        self._guard_lockout(
            self.request, serializer.instance, serializer.validated_data
        )
        self._clear_admin_exempt_fields(serializer)
        instance = serializer.save(**self._revoke_superuser_on_demotion(serializer))
        # 变更集 = 白名单 ∩ 本次 validated_data，values 因此就是「改完之后」的那几个值。
        # 口径要说清：记的是「这次请求带了哪些字段」，加上上面提升为管理员时由本视图
        # 一并清掉的键 —— 不是「哪些字段的值真的变了」，重发当前值也算 changed。这跟
        # 同一条路上另外两方对齐（守卫与 serializer 都只看请求带了什么），审计若自己
        # 比 before/after 就成了另一条时间线。判据见
        # test_user_updated_records_requested_fields_not_a_diff。
        changed = {}
        for key, value in serializer.validated_data.items():
            if key not in self.AUDITABLE_FIELDS:
                continue
            # JSONField 存不下 datetime；不在这里转，审计行会整条丢失
            # （写入器 best-effort 咽掉 TypeError，只留一条 warning）。
            if isinstance(value, datetime):
                value = value.isoformat()
            changed[key] = value
        audit.record(
            self.request, 'user_updated', actor=self.request.user, target=instance,
            detail={'changed_fields': sorted(changed), 'values': changed},
        )

    @staticmethod
    def _clear_admin_exempt_fields(serializer):
        """提升为管理员时清掉两个永不生效的约束，口径同 ``UserCreateSerializer.create``。

        管理员两个 gate 恒放行（``lifecycle.is_admin``）：留着 ``valid_until`` 只会
        让列表红字倒数到 0、到期也不拦，运维会以为期限生效了；留着
        ``must_change_password`` 则永远不会出现强制改密页。角色判据只看 ``role``
        —— ``UserManager.create_superuser`` 已强制把 superuser 的 role 写成
        ``administrator``，不存在「superuser 但角色是 user」的合法行。

        写回走 ``validated_data`` 里同一次 ``save()``（一次 UPDATE，不整行再存一遍）。
        只在确有值要清时注入：否则每次编辑管理员都会把这两列写进 UPDATE 与审计。
        降回 ``user`` 不反补日期 —— 编辑路径不替人猜期限（创建路径才补 +90 天），
        由管理员显式延期。
        """
        target = serializer.instance
        role = serializer.validated_data.get('role', target.role)
        if role != 'administrator':
            return
        if target.valid_until is not None:
            serializer.validated_data['valid_until'] = None
        if target.must_change_password:
            # 不在 UserSerializer.Meta.fields 里，只作为写入口经 validated_data
            # 落到 ModelSerializer.update 的 setattr 上；审计白名单同样不含它。
            serializer.validated_data['must_change_password'] = False

    @staticmethod
    def _revoke_superuser_on_demotion(serializer):
        """降出 ``administrator`` 时一并撤掉 django 的两个特权标志。

        ``lifecycle.is_admin`` 的判据是「``role == 'administrator'`` **或**
        ``is_superuser``」，而这两个 gate 一旦豁免，``valid_until`` /
        ``must_change_password`` 就再不生效 —— 只改 ``role`` 等于没降级。
        还有一条更硬的：``standalone._promote_superusers`` 每次启动都把
        ``is_superuser`` 的行升回 ``administrator``，所以残留标志会让降级在
        下一次重启时自动回滚。

        `is_staff` 一起清：Django admin 的准入门是 ``is_active and is_staff``，
        留着一个 staff 的 role=user 行等于留了一条关不掉的后门。

        走 ``save(**kwargs)``：DRF 把它们并进同一份 validated_data、由
        ``ModelSerializer.update`` 落成**一条** UPDATE —— 与 ``_clear_admin_exempt_fields``
        改 ``validated_data`` 是同一笔写的两种投递方式，不是两次保存。
        只在确有值要撤时注入：普通账号的日常编辑不该每次重写这两列。
        """
        target = serializer.instance
        role = serializer.validated_data.get('role', target.role)
        if role == 'administrator':
            return {}
        overrides = {}
        if target.is_superuser:
            overrides['is_superuser'] = False
        if target.is_staff:
            overrides['is_staff'] = False
        return overrides

    def perform_destroy(self, instance):
        # 删除没有 serializer，构造等价的「停用」变更集交给同一守卫。
        self._guard_lockout(self.request, instance, {'is_active': False})
        # 快照要在 delete 之前抓：行一没就只剩这份内存实例可读。Django 删完只把 pk 置
        # None、其余属性留着，但那是实现细节，不押它 —— 先取到局部变量再动手。
        username, role = instance.username, instance.role
        instance.delete()
        # 删除类事件一律用 target_username= 而不是 target=：理由见 apps/accounts/audit.py 的 `_live`。
        audit.record(
            self.request, 'user_deleted', actor=self.request.user,
            target_username=username, detail={'role': role},
        )

    @staticmethod
    def _guard_lockout(request, target, changes):
        """拒绝会把请求者自己、或整个系统锁在门外的改动。

        ``changes`` 是本次实际写入的字段（部分更新时只含请求体出现的键），
        缺的键回落到目标当前值。管理员一旦被停用，登录端点会在
        ``authenticate()`` 之前直接 403（``account_disabled``），SimpleJWT
        也会立刻吊销其 token，事后只能直连数据库改回来 —— 所以这里必须拦。

        规则二实际只拦「唯一管理员把*自己*降级掉角色」：请求者必然已是
        启用的管理员（SimpleJWT 挡住停用者），目标非自己时请求者本人就在
        ``exclude(pk=target)`` 里，该规则不可能成立。
        """
        role = changes.get('role', target.role)
        is_active = changes.get('is_active', target.is_active)

        if target.pk == request.user.pk and not is_active:
            raise ValidationError('不能禁用或删除自己的账号')

        loses_admin = (
            target.role == 'administrator'
            and target.is_active
            and not (role == 'administrator' and is_active)
        )
        still_another = (
            User.objects.filter(role='administrator', is_active=True)
            .exclude(pk=target.pk)
            .exists()
        )
        if loses_admin and not still_another:
            raise ValidationError('系统必须保留至少一个启用的管理员')

    @action(detail=True, methods=['post'])
    def reset_password(self, request, pk=None):
        user = self.get_object()
        serializer = AdminResetPasswordSerializer(
            data=request.data, context={'user': user}
        )
        serializer.is_valid(raise_exception=True)
        with transaction.atomic():
            user.set_password(serializer.validated_data['new_password'])
            user.login_attempts = 0
            user.lockout_until = None
            # 管理员重置的口令用户自己不知道 ⇒ 下次登录必须先改（spec §3.4）。
            # `password_changed_at` 同时刷新：它是「这串口令从何时起生效」的基线，
            # 不写就会让被重置成弱口令的账号沿用旧的 180 天计时。
            user.must_change_password = True
            user.password_changed_at = timezone.now()
            user.save(
                update_fields=[
                    'password', 'login_attempts', 'lockout_until',
                    'must_change_password', 'password_changed_at',
                ]
            )
            revoke_refresh_tokens(user)
        # lockout_cleared 恒真而不是条件：上面那段无条件把这两个字段清干净，
        # 把它写成「仅在确有锁定时才 true」反而会让审计谎报。审计写在块外，同 ChangePasswordView。
        audit.record(self.request, 'password_reset', actor=self.request.user,
                     target=user, detail={'lockout_cleared': True})
        return Response({'detail': '密码已重置，请告知用户登录后立即修改。'})

    @action(detail=True, methods=['post'])
    def unlock(self, request, pk=None):
        user = self.get_object()
        # update_fields 只写这两列：整行 save() 会把 password 等其余列一起 SET 回去，
        # 而同批其余写路径（reset_password / ChangePasswordView）早已是这个口径。
        user.login_attempts = 0
        user.lockout_until = None
        user.save(update_fields=['login_attempts', 'lockout_until'])
        audit.record(request, 'account_unlocked', actor=request.user, target=user)
        return Response({'detail': '账号已解锁。'})
