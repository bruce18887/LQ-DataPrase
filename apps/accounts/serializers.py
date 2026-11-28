from rest_framework import serializers
from rest_framework_simplejwt.serializers import TokenRefreshSerializer
from rest_framework_simplejwt.tokens import RefreshToken

from apps.common.constants import PAGE_SIZE_MAX, PAGE_SIZE_MIN
from apps.common.export_naming import EXPORT_TEMPLATE_DEFAULTS, MAX_TEMPLATE_LENGTH
from apps.common.usernames import is_safe_username
from .models import AuditEvent, User, UserSetting, DEFAULT_HIDDEN_COLUMNS
from .password_policy import validate_password_or_raise
from .tokens import REMEMBER_CLAIM, REMEMBER_REFRESH_LIFETIME, sync_outstanding_expiry

# 图表 DPI 合法区间：须与设置页 el-input-number 的 min/max（ChartSettingsForm.vue）
# 以及 apps/export/charts.py 的 EXPORT_DPI_MIN/MAX 三处一致，
# 由 apps/export/tests_chart_dpi.py 的三方一致性用例钉住。
CHART_DPI_MIN = 72
CHART_DPI_MAX = 600

# 「默认每页行数」的上下界住在 apps.common.constants（唯一事实源），此处只引用。


class UserSerializer(serializers.ModelSerializer):
    """Admin-facing representation.

    ``role`` / ``is_active`` stay writable here on purpose: this is the
    serializer ``UserManagementViewSet`` uses for its CRUD, and that ViewSet is
    gated by ``FeaturePermission('user_management')`` (administrators only).
    Self-service profile writes must use :class:`UserProfileSerializer`.
    """

    class Meta:
        model = User
        fields = [
            'id', 'username', 'email', 'display_name', 'role',
            'is_active', 'date_joined', 'last_login', 'lockout_until',
        ]
        read_only_fields = ['id', 'date_joined', 'last_login', 'lockout_until']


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


class UserCreateSerializer(serializers.ModelSerializer):
    password = serializers.CharField(
        write_only=True,
        min_length=8,
        error_messages={'min_length': '密码至少 8 位'},
    )

    class Meta:
        model = User
        fields = [
            'id', 'username', 'email', 'display_name', 'role',
            'password', 'is_active',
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
        ]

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
