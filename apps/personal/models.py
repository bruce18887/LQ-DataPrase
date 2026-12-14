"""个人中心：活动历史与产物登记（spec 2026-12-08 §2）。

两个模型都只做「记账」：写入一律 best-effort，失败不得阻断业务（服务层在后续任务）。
"""

from django.conf import settings
from django.db import models

# 七类分析动作：T2 的 view.action → 动作映射与前端标签共用这一份词表。
ACTION_CHOICES = [
    ('view_data', '查看数据'),
    ('analysis', '单文件分析'),
    ('wafer', '晶圆图'),
    ('spc', 'SPC'),
    ('correlation', '相关性对比'),
    ('batch', '批次数据'),
    ('weight', '权重画图'),
]

# 活动主体类型。subject_key 是文本快照而非 NULL：SQLite 唯一键不约束 NULL，
# 拿 NULL 去重会退化成「每写一次多一行」（spec §2）。
SUBJECT_TYPE_CHOICES = [
    ('file', '文件'),
    ('batch', '批次'),
    ('weight', '权重'),
]


class FileActivity(models.Model):
    """用户动作历史（一天一条，按 user/day/action/subject_type/subject_key 去重）。"""

    user = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE,
        related_name='file_activities',
    )
    action = models.CharField(max_length=16, choices=ACTION_CHOICES)
    subject_type = models.CharField(max_length=8, choices=SUBJECT_TYPE_CHOICES)
    subject_key = models.CharField(max_length=128)
    subject_name = models.CharField(max_length=255)
    # 只有文件类动作才有；文件删除后行仍要能读出「当时对谁做了什么」。
    datafile = models.ForeignKey(
        'datafiles.DataFile', null=True, blank=True,
        on_delete=models.SET_NULL, related_name='activities',
    )
    day = models.DateField(db_index=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        verbose_name = 'File Activity'
        verbose_name_plural = 'File Activities'
        constraints = [
            models.UniqueConstraint(
                fields=['user', 'day', 'action', 'subject_type', 'subject_key'],
                name='uniq_file_activity_dedupe',
            ),
        ]
        indexes = [
            models.Index(fields=['user', 'day'], name='idx_file_activity_user_day'),
        ]

    def __str__(self):
        return f'{self.user_id} {self.day} {self.action} {self.subject_key}'


class Artifact(models.Model):
    """一次导出的可重复下载产物（spec §2/§4）。"""

    # 作业 5 类 + 同步导出 6 类。sftp_download 只占 choices：SFTP 下载的结果
    # 本身就是数据文件，不另登记产物。词表由 T2 服务层与前端标签共用。
    KINDS = [
        ('export_excel', '导出 Excel'),
        ('export_batch_charts', '批量图表'),
        ('export_html_report', 'HTML 报告'),
        ('export_wafer_maps', '晶圆图导出'),
        ('sftp_download', 'SFTP 批量下载'),
        ('gage_report', 'Gage 汇总'),
        ('buyoff_report', 'Buyoff 表单导出'),
        ('batch_report_html', '批次报表 HTML'),
        ('batch_report_excel', '批次报表 Excel'),
        ('weight_export', '权重画图导出'),
        ('correlation_export', '文件相关性对比'),
    ]

    owner = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.CASCADE,
        related_name='artifacts',
    )
    kind = models.CharField(max_length=32, choices=KINDS)
    display_name = models.CharField(max_length=255)
    # 相对 MEDIA_ROOT；唯一，回填/重试因此幂等。
    rel_path = models.CharField(max_length=512, unique=True)
    size_bytes = models.BigIntegerField()
    source_label = models.CharField(max_length=255, blank=True, default='')
    # 作业类回链：删作业行级联删产物行（文件由 prune_jobs 清）。
    job = models.OneToOneField(
        'jobs.Job', null=True, blank=True,
        on_delete=models.CASCADE, related_name='artifact',
    )
    created_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        verbose_name = 'Artifact'
        verbose_name_plural = 'Artifacts'
        ordering = ['-created_at']

    def __str__(self):
        return f'{self.kind} {self.display_name}'
