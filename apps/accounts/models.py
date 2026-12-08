from django.conf import settings
from django.contrib.auth.models import AbstractUser, UserManager as DjangoUserManager
from django.db import models
from django.utils import timezone

# 默认隐藏的记录级列（来自 CTA8290D/CTA8280F 等格式 [Data] 表头记录块）。
# 导出 Excel 与查看数据 ag-grid 共用；仅为默认值，用户可在系统设置中调整。
DEFAULT_HIDDEN_COLUMNS = [
    'Part_No', 'Dut_Pass', 'X_COORD', 'Y_COORD', 'QR_Code',
    'Start_T', 'Alarm', 'Data_Cnt',
]


class UserManager(DjangoUserManager):
    """Keep the custom ``role`` field in sync with superuser status.

    Django's default ``create_superuser`` only sets is_superuser/is_staff;
    the app's permission system (FeaturePermission, JWT ``role`` claim,
    frontend admin checks) reads ``role`` exclusively, so a superuser left
    at the model default 'user' silently loses administrator privileges —
    exactly what the packaged-app bootstrap hit on fresh installs.
    """

    def create_superuser(self, username, email=None, password=None, **extra_fields):
        # A superuser is an administrator by definition; force the role so a
        # caller-supplied value can't create a superuser that the app's
        # role-based checks treat as a regular user.
        extra_fields['role'] = 'administrator'
        return super().create_superuser(username, email, password, **extra_fields)


class User(AbstractUser):
    objects = UserManager()
    ROLE_CHOICES = [
        ('administrator', 'Administrator'),
        ('user', 'User'),
    ]

    role = models.CharField(
        max_length=20,
        choices=ROLE_CHOICES,
        default='user',
    )
    display_name = models.CharField(max_length=150, blank=True)
    login_attempts = models.IntegerField(default=0)
    lockout_until = models.DateTimeField(null=True, blank=True)
    # 账号生命周期（spec 2026-11-28 §3.1）。password_changed_at 用 default=
    # timezone.now 而非 null：测试与运维直接 ORM 创建的账号也该有可判定的密码
    # 基线。同时允许 null（spec §3.2 明确定义了 None 分支）：只有异常数据
    # （历史行/手工 SQL）会落到 None，此时判定为「不过期」而不是误伤。
    # `db_default` 与 `default` 并列出现在两个 NOT NULL 新列上，不是重复：`default`
    # 只作用于 ORM 的 INSERT，缺了数据库级默认值，任何**不走 live model** 的写
    # （历史模型 / 手工 SQL）都会撞 NOT NULL —— test_combination_migration 把库退到
    # datafiles 0008 后用历史 accounts.User 插入，正是这条路径。
    must_change_password = models.BooleanField(default=False, db_default=False)
    password_changed_at = models.DateTimeField(
        default=timezone.now, null=True, blank=True,
    )
    # null = 不限（管理员豁免，或运维显式建的不限期账号）。
    valid_until = models.DateTimeField(null=True, blank=True)
    # 头像：磁盘文件名（MEDIA_ROOT/avatars/<id>.jpg）与最后更新时间。只存路径
    # 不存二进制，且不开放公开 media 路由（profile 接口以 data URL 返回）。
    avatar_path = models.CharField(
        max_length=255, blank=True, default='', db_default='',
    )
    avatar_updated_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = 'accounts_user'
        verbose_name = 'User'
        verbose_name_plural = 'Users'

    def __str__(self):
        return self.username


class UserSetting(models.Model):
    user = models.OneToOneField(
        User,
        on_delete=models.CASCADE,
        related_name='settings',
    )
    page_size = models.IntegerField(default=100)
    chart_height = models.IntegerField(default=500)
    table_height = models.IntegerField(default=700)
    # 导出图表 DPI（系统设置 → 显示设置）。默认 100 = apps/export/charts.py 里
    # EXPORT_DPI_DEFAULT 的实测最优值（Excel 按固定 EMU 显示，100 与 150 观感相同
    # 而 PNG 体积小 2/3）；合法区间 72–600 与设置页 el-input-number 一致。
    chart_dpi = models.IntegerField(default=100)
    cpk_a_threshold = models.FloatField(default=1.67)
    cpk_b_threshold = models.FloatField(default=1.33)
    cpk_c_threshold = models.FloatField(default=1.0)
    chart_engine = models.CharField(max_length=50, default='echarts')
    aggrid_header_font_size = models.IntegerField(default=11)
    recent_files = models.JSONField(default=list)
    max_recent_files = models.IntegerField(default=10)
    histogram_label_offset = models.IntegerField(default=4)
    # Per-export-type filename templates: {export_type: template}
    # (keys/defaults in apps.common.export_naming.EXPORT_TEMPLATE_DEFAULTS)
    export_filename_templates = models.JSONField(default=dict, blank=True)
    # 导出请求超时（秒）。前端所有 /export/ 调用统一读取此值设置 axios
    # timeout（默认 600 与 DataBrowser 此前硬编码的 600000ms 一致）。
    export_timeout = models.IntegerField(default=600)
    # SFTP 浏览器单文件下载超时（秒）。SSE 下载流服务端按此值设 channel
    # socket 超时并作为整体 deadline；前端下载请求也读取此值设置 axios
    # timeout（批量下载）。(默认 600，用户可在 SFTP 工具栏自由调整)
    sftp_download_timeout = models.IntegerField(default=600)
    # 默认隐藏列（记录级列名单）：同时作用于「查看数据」ag-grid 与「导出 Excel」
    # （导出中保留列但标记为 Excel 隐藏列）。空列表 = 未设置，由序列化层回退
    # 到 DEFAULT_HIDDEN_COLUMNS（用户主动清空全部选项时同样回退，语义：这些
    # 列始终保持默认隐藏）。
    default_hidden_columns = models.JSONField(default=list, blank=True)
    # ECharts 渲染器：'svg' | 'canvas'（前端 echarts-theme.ts 启动时读取）。
    # 曾缺失该字段——保存时 DRF 静默丢弃未知键，刷新后回退默认值。
    chart_renderer = models.CharField(max_length=20, default='svg')
    # SFTP 浏览器断线续连：上次访问路径 + 上次连接凭据（手动连接记录 host/port/username，
    # 保存配置连接记录 config_name 用于服务端自动重连）。不在 UserSettingSerializer 白名单内，
    # 由 apps.sftp 直接 ORM 读写，settings 页 GET/PUT 不受影响。
    sftp_last_path = models.CharField(max_length=1024, default='/')
    sftp_last_config = models.CharField(max_length=100, blank=True, default='')
    sftp_last_host = models.CharField(max_length=255, blank=True, default='')
    sftp_last_port = models.IntegerField(default=22)
    sftp_last_username = models.CharField(max_length=100, blank=True, default='')
    # 文件名显示：自动换行（文件列表 + 批次数据列表共同生效）。默认开启——长文件名
    # 不换行只能 hover 看全名，体验差；关闭 = 单行截断（hover 看全名）。
    filename_wrap = models.BooleanField(default=True)
    # 单文件分析图表记忆：总开关 + 布局/勾选快照（layout 与前端 useChartDock
    # .DockLayout 同构、含 v 版本号）。哑 JSON 存储、后保存者胜，结构校验在前端。
    # 两字段必须加进 UserSettingSerializer.fields，否则 DRF 静默丢弃
    # （chart_renderer 的前车之鉴，见上方该字段注释）。
    analysis_chart_memory = models.BooleanField(default=True)
    analysis_chart_state = models.JSONField(default=dict, blank=True)
    # 个人中心（spec 2026-12-08 §2）：产物登记与活动历史共用的保留天数，
    # 序列化层钳 1–30（用户可设），清理端再与全局 --days 取 min。
    artifact_retention_days = models.IntegerField(default=7)
    # 共享空间池硬配额，字节；null = 不限。只由管理员配额接口写：
    # 普通设置 PUT 里该键是只读的（serializer.read_only_fields）。
    storage_quota_bytes = models.BigIntegerField(null=True, blank=True, default=None)

    class Meta:
        db_table = 'accounts_user_setting'
        verbose_name = 'User Setting'
        verbose_name_plural = 'User Settings'

    def __str__(self):
        return f'Settings for {self.user.username}'


class AuditEvent(models.Model):
    """账号安全事件流水：只追加，产品内不提供改/删入口（spec §5.1）。

    username 快照与 FK 分开存：账号删除后事件仍要能读出「当时是谁对谁做了什么」，
    而 `target` 的 SET_NULL 会把那条关联抹平。
    """

    created_at = models.DateTimeField(auto_now_add=True, db_index=True)
    event = models.CharField(max_length=32)
    actor = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True,
        on_delete=models.SET_NULL, related_name='audit_actions',
    )
    actor_username = models.CharField(max_length=150, blank=True, default='')
    target = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True,
        on_delete=models.SET_NULL, related_name='audit_targets',
    )
    target_username = models.CharField(max_length=150, blank=True, default='')
    ip_address = models.GenericIPAddressField(null=True, blank=True)
    detail = models.JSONField(default=dict, blank=True)

    class Meta:
        db_table = 'accounts_audit_event'
        ordering = ['-created_at']
        indexes = [
            models.Index(fields=['event', 'created_at']),
            models.Index(fields=['actor_username', 'created_at']),
            models.Index(fields=['target_username', 'created_at']),
        ]

    def __str__(self):
        return f'{self.event} {self.actor_username or "-"} → {self.target_username or "-"}'
