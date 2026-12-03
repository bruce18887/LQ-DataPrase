from django.conf import settings
from django.db import models


class DataCombination(models.Model):
    KIND_CHOICES = [
        ('batch', '批次组合'),
        ('lab', '普通组合'),
    ]

    owner = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name='data_combinations',
    )
    name = models.CharField(max_length=255)
    name_key = models.CharField(max_length=512)
    kind = models.CharField(max_length=10, choices=KIND_CHOICES, default='lab')
    batch_name = models.CharField(max_length=255, blank=True, default='')
    description = models.TextField(blank=True, default='')
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['name']
        constraints = [
            models.UniqueConstraint(
                fields=['owner', 'name_key'],
                name='uniq_combination_owner_name_key',
            ),
            models.UniqueConstraint(
                fields=['owner', 'batch_name'],
                condition=models.Q(kind='batch'),
                name='uniq_batch_combination_owner_batch_name',
            ),
            models.CheckConstraint(
                condition=(
                    models.Q(kind='lab', batch_name='')
                    | (models.Q(kind='batch') & ~models.Q(batch_name=''))
                ),
                name='combination_kind_batch_name_coherent',
            ),
        ]

    def save(self, *args, **kwargs):
        from apps.datafiles.combination_service import normalize_combination_name
        max_length = 255 if self.kind == 'batch' else 40
        self.name = normalize_combination_name(self.name, max_length=max_length)
        self.name_key = self.name.casefold()
        if self.kind == 'batch':
            self.batch_name = (self.batch_name or '').strip()
            if not self.batch_name:
                raise ValueError('批次组合必须指定 batch_name')
        else:
            self.batch_name = ''
        super().save(*args, **kwargs)


class DataFile(models.Model):
    FORMAT_CHOICES = [
        ('CTA8290D', 'CTA8290D'),
        ('CTA8280F', 'CTA8280F'),
        ('ETS88', 'ETS88'),
        ('STS8200', 'STS8200'),
    ]

    STATUS_CHOICES = [
        ('pending', 'Pending'),
        ('parsing', 'Parsing'),
        ('ready', 'Ready'),
        ('error', 'Error'),
    ]

    FILE_TYPE_CHOICES = [
        ('single', '单文件'),
        ('batch', '批次文件'),
    ]

    owner = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name='datafiles',
    )
    filename = models.CharField(max_length=255)
    file_path = models.CharField(max_length=512)
    file_size = models.BigIntegerField()
    format_type = models.CharField(max_length=20, choices=FORMAT_CHOICES)
    file_type = models.CharField(max_length=10, choices=FILE_TYPE_CHOICES, default='single')
    batch_name = models.CharField(max_length=255, blank=True, default='')
    sub_batch = models.CharField(max_length=255, blank=True, default='', help_text='子批次名称（子目录名）')
    row_count = models.IntegerField(null=True, blank=True)
    col_count = models.IntegerField(null=True, blank=True)
    # 表头声明的数据行数（CTA 的 [SUMMARY] `Total,<n>` / STS 的 `Total: <n>`）。
    # 与 row_count 不一致只做提示、不拦上传；ETS88 等无 Total 行的格式为 NULL。
    declared_row_count = models.IntegerField(null=True, blank=True)
    program_name = models.CharField(max_length=255, blank=True, default='')
    # 手动「显示名」：页面展示用的人类可读名；空串表示沿用 ``filename``。
    # 与解析器独占列的差别：这一列**只**由 PATCH 写，任何解析链路都不碰。
    display_name = models.CharField(max_length=255, blank=True, default='')
    # 产品码是「解析器默认值 + 手动覆盖」列：创建/刷新链路会写解析结果，
    # 客户端 PATCH 的手动非空值不被 ``fix_product_codes``（只认空值）覆盖。
    product_code = models.CharField(
        max_length=32, blank=True, default='', db_index=True
    )
    # 手动「阶段覆盖」：空串表示沿用 ``extract_stage(filename, program_name)``，
    # 非空时序列化器的 ``stage`` 就是它。
    stage_override = models.CharField(max_length=16, blank=True, default='')
    source_mtime = models.DateTimeField(null=True, blank=True)
    metadata = models.JSONField(default=dict, blank=True)
    # User-defined free-form tags. Each element is a non-empty trimmed string.
    # We intentionally store as JSONField (rather than a M2M ``DataFileTag``
    # table) because the usage is per-user / per-file labels — no global
    # "tag dimension" semantics. The list_tags action performs case-insensitive
    # de-dup server-side, so callers may send a sloppy payload.
    tags = models.JSONField(default=list, blank=True)
    combination = models.ForeignKey(
        'datafiles.DataCombination',
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='files',
    )
    batch_no = models.CharField(max_length=40, blank=True, default='', db_index=True)
    status = models.CharField(
        max_length=20, choices=STATUS_CHOICES, default='pending'
    )
    # 软隐藏：只影响选文件的候选列表（/files/ 默认排除、/files/options/ 恒排除），
    # 详情/更新/删除/按 id 取数一律不拦。过滤内核见 apps/datafiles/visibility.py。
    is_hidden = models.BooleanField(default=False, db_index=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-created_at']
        verbose_name = 'Data File'
        verbose_name_plural = 'Data Files'

    def __str__(self):
        return self.filename


class ParseHistory(models.Model):
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name='parse_histories',
    )
    datafile = models.ForeignKey(
        DataFile,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name='parse_histories',
    )
    filename = models.CharField(max_length=255)
    filepath = models.CharField(max_length=512)
    format_type = models.CharField(max_length=20, choices=DataFile.FORMAT_CHOICES)
    rows = models.IntegerField()
    cols = models.IntegerField()
    parsed_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['-parsed_at']
        verbose_name = 'Parse History'
        verbose_name_plural = 'Parse Histories'

    def __str__(self):
        return f"{self.filename} - {self.parsed_at}"
