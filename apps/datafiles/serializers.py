from rest_framework import serializers

from apps.datafiles.combination_service import (
    managed_tags_for,
    normalize_combination_name,
)
from apps.datafiles.models import DataCombination, DataFile, ParseHistory
from apps.datafiles.utils import extract_data_date, extract_stage
from apps.datafiles.utils import resolve_file_path


# Tag normalisation policy applied both to inbound payloads (set_tags) and
# to outbound representations. We keep this as a tiny module-level helper so
# the unit tests can assert against the same contract.
TAG_MAX_LENGTH = 50
TAG_MAX_COUNT = 20


def normalize_tags(raw):
    """Trim, drop empties, dedup case-insensitively, enforce length limits.

    Returns a list of canonical (original-cased) tag strings. Always returns
    a list, even when the input is None / malformed. Raises
    ``serializers.ValidationError`` when limits are exceeded.
    """
    if raw is None or raw == '':
        return []
    if not isinstance(raw, list):
        raise serializers.ValidationError('tags 必须是列表')
    cleaned = []
    seen = set()  # case-insensitive seen
    for item in raw:
        if not isinstance(item, str):
            raise serializers.ValidationError('tag 必须是字符串')
        t = item.strip()
        if not t:
            continue
        if len(t) > TAG_MAX_LENGTH:
            raise serializers.ValidationError(
                f'tag「{t[:20]}…」长度 {len(t)} 超过 {TAG_MAX_LENGTH}'
            )
        key = t.lower()
        if key in seen:
            continue
        seen.add(key)
        cleaned.append(t)
    if len(cleaned) > TAG_MAX_COUNT:
        raise serializers.ValidationError(
            f'tag 数量 {len(cleaned)} 超过 {TAG_MAX_COUNT}'
        )
    return cleaned


class DataCombinationSerializer(serializers.ModelSerializer):
    file_count = serializers.IntegerField(read_only=True)
    batched_file_count = serializers.IntegerField(read_only=True)
    unbatched_file_count = serializers.IntegerField(read_only=True)

    class Meta:
        model = DataCombination
        fields = [
            'id', 'name', 'kind', 'batch_name', 'description',
            'file_count', 'batched_file_count', 'unbatched_file_count',
            'created_at', 'updated_at',
        ]
        read_only_fields = ['id', 'created_at', 'updated_at']

    def validate_name(self, value):
        kind = (
            self.instance.kind if self.instance is not None
            else self.initial_data.get('kind', 'lab')
        )
        max_length = 255 if kind == 'batch' else 40
        try:
            return normalize_combination_name(value, max_length=max_length)
        except ValueError as exc:
            raise serializers.ValidationError(str(exc)) from exc


class DataFileSerializer(serializers.ModelSerializer):
    owner = serializers.ReadOnlyField(source='owner.username')
    format_type_display = serializers.CharField(
        source='get_format_type_display', read_only=True
    )
    status_display = serializers.CharField(
        source='get_status_display', read_only=True
    )
    file_type_display = serializers.CharField(
        source='get_file_type_display', read_only=True
    )
    # DB 存相对路径（Storage Layout v2），API 契约保持绝对路径不变
    file_path = serializers.SerializerMethodField()

    # 从文件名/程序名轻量解析（不落库）：测试阶段（FT/QA/UIS/CP）与测试日期
    stage = serializers.SerializerMethodField()
    data_date = serializers.SerializerMethodField()
    combination_id = serializers.IntegerField(source='combination.id', read_only=True)
    combination_name = serializers.CharField(source='combination.name', read_only=True)
    combination_kind = serializers.CharField(
        source='combination.kind', read_only=True)
    managed_tags = serializers.SerializerMethodField()
    # 表头声明的数据行数 vs 实际解析行数的提示位：只做展示，不拦上传。
    row_count_mismatch = serializers.SerializerMethodField()

    class Meta:
        model = DataFile
        fields = [
            'id', 'owner', 'filename', 'file_path', 'file_size',
            'format_type', 'format_type_display', 'file_type', 'file_type_display',
            'batch_name', 'sub_batch', 'row_count', 'col_count',
            'declared_row_count', 'row_count_mismatch',
            'program_name', 'display_name', 'product_code', 'stage_override',
            'source_mtime',
            'metadata', 'tags', 'stage', 'data_date',
            'combination_id', 'combination_name', 'combination_kind',
            'batch_no', 'managed_tags',
            'is_hidden', 'status', 'status_display',
            'created_at', 'updated_at',
        ]
        # 派生列白名单：以下九列全部由解析链路独占写入——创建路径
        # `_helpers._register_file`（`DataFile.objects.create`）与刷新路径
        # `import_coordinator._refresh_in_transaction`（`QuerySet.update`）。
        # 放开 PATCH 就等于让手搓请求把库里那一行改成与盘上文件无关的值
        # （行数/列数/格式/status），而分析、仪表板、gage 读的都是库里那份。
        # 只读字段对 PATCH 是**静默忽略**（仍回 200），不是报错——这是有意的：
        # 现有客户端（文件管理页）只 PATCH is_hidden，标签走 set_tags。
        #
        # B4 起 `product_code` **不在只读集**：它是唯一的「解析器默认值 + 手动覆盖」
        # 列。默认值仍由解析链路写；手动非空值由两条通路共同保证不被覆盖——
        # `fix_product_codes` 的扫描集就是 `product_code=''`（只填空），
        # 重传 refresh 的 `updates` 也根本不含它。`display_name`/`stage_override`
        # 是纯手动列，解析链路从不写，所以同样可写。
        # 可写集合的精确断言（内省 `field.read_only`）见
        # `test/backend/test_datafile_field_whitelist.py`。
        read_only_fields = [
            'id', 'owner', 'filename', 'batch_no', 'created_at', 'updated_at',
            # declared_row_count 由解析链路写入：客户端不该能把「声明行数」改成一个假值。
            'declared_row_count',
            # 这三列只由专用流程改写（combine/uncombine、批次导入/删除）；
            # 放开 PATCH 会写出无 UI 可修复的非法态（single 行挂在批次里、
            # 批次行没有组合/没有 batch_name）。前端唯一的 PATCH 是 is_hidden。
            'file_type', 'batch_name', 'sub_batch',
            # 解析器独占的派生列（DATA-1 / risk D1）。
            'file_size', 'format_type', 'row_count', 'col_count',
            'program_name', 'source_mtime',
            'metadata', 'status',
        ]

    def get_file_path(self, obj) -> str:
        return resolve_file_path(obj.file_path)

    def get_row_count_mismatch(self, obj) -> bool:
        return (obj.declared_row_count is not None
                and obj.declared_row_count != obj.row_count)

    def get_stage(self, obj) -> str:
        # 有效阶段：手动覆盖优先，空串回落到文件名/程序名解析。
        return obj.stage_override or extract_stage(obj.filename, obj.program_name)

    def get_data_date(self, obj) -> str:
        return extract_data_date(obj.filename)

    def get_managed_tags(self, obj) -> list[str]:
        combination_name = obj.combination.name if obj.combination_id else None
        combination_kind = obj.combination.kind if obj.combination_id else ''
        return managed_tags_for(
            combination_name, obj.batch_no or '', combination_kind)

    def validate_tags(self, value):
        return normalize_tags(value)

    def validate_display_name(self, value):
        return (value or '').strip()

    def validate_product_code(self, value):
        return (value or '').strip()

    def validate_stage_override(self, value):
        return (value or '').strip().upper()


class DataFileListSerializer(serializers.ModelSerializer):
    owner = serializers.ReadOnlyField(source='owner.username')
    format_type_display = serializers.CharField(
        source='get_format_type_display', read_only=True
    )
    status_display = serializers.CharField(
        source='get_status_display', read_only=True
    )
    file_type_display = serializers.CharField(
        source='get_file_type_display', read_only=True
    )
    # 轻量解析字段（同 DataFileSerializer）
    stage = serializers.SerializerMethodField()
    data_date = serializers.SerializerMethodField()
    combination_id = serializers.IntegerField(source='combination.id', read_only=True)
    combination_name = serializers.CharField(source='combination.name', read_only=True)
    combination_kind = serializers.CharField(
        source='combination.kind', read_only=True)
    managed_tags = serializers.SerializerMethodField()
    # 列表行也要带提示位：文件列表的警告图标与详情展开读的是 /files/ 的行。
    row_count_mismatch = serializers.SerializerMethodField()

    class Meta:
        model = DataFile
        fields = [
            'id', 'owner', 'filename', 'file_size', 'format_type',
            'format_type_display', 'file_type', 'file_type_display',
            'batch_name', 'sub_batch', 'row_count', 'col_count', 'program_name',
            'declared_row_count', 'row_count_mismatch',
            'display_name', 'product_code', 'stage_override', 'source_mtime',
            'tags', 'stage', 'data_date',
            'combination_id', 'combination_name', 'combination_kind',
            'batch_no', 'managed_tags',
            'is_hidden', 'status', 'status_display', 'created_at', 'updated_at',
        ]
        # 今天这个序列化器只服务 list（GET），但计数三列全由解析链路写入：
        # 仍显式锁成只读，防止将来被复用成写序列化器时客户端伪造行数/声明值
        # （与 `DataFileSerializer` 对 `declared_row_count` 的口径一致）。
        # 锁的是同一整套派生列，不是只有计数三列——留一半等于把 risk D1 的其余
        # 列重新打开（`test_serializers_expose_no_parser_owned_field_as_writable`
        # 钉的就是这件事）。
        # DATA-1 follow-up 2：只读集与详情类对齐（外加身份/时间列）；
        # B4 起详情类把三个手动列（display_name/product_code/stage_override）
        # 放成可写，**列表类仍全部只读**——它没有写路由，可写集合必须仍是
        # 精确的 `{tags, is_hidden}`，这是那条内省断言唯一的防线
        # （断的是 field.read_only 事实，不是 Meta 声明）。
        read_only_fields = [
            # 身份与时间列（同详情类）：owner/filename 由注册链路写，
            # created_at/updated_at 是 auto_now 族。
            'id', 'owner', 'filename', 'batch_no', 'created_at', 'updated_at',
            # 这三列只由专用流程改写（combine/uncombine、批次导入/删除），
            # 口径与 `DataFileSerializer` 一致。
            'file_type', 'batch_name', 'sub_batch',
            # 解析器独占的派生列（DATA-1 / risk D1）。
            'declared_row_count', 'row_count', 'col_count',
            'file_size', 'format_type', 'program_name',
            'source_mtime', 'metadata', 'status',
            # 三个手动列在详情类可写，这里只读：列表没有写路由，放开等于给
            # 将来复用留一条手搓覆盖通路。
            'display_name', 'product_code', 'stage_override',
        ]

    def get_row_count_mismatch(self, obj) -> bool:
        return (obj.declared_row_count is not None
                and obj.declared_row_count != obj.row_count)

    def get_stage(self, obj) -> str:
        return obj.stage_override or extract_stage(obj.filename, obj.program_name)

    def get_data_date(self, obj) -> str:
        return extract_data_date(obj.filename)

    def get_managed_tags(self, obj) -> list[str]:
        combination_name = obj.combination.name if obj.combination_id else None
        combination_kind = obj.combination.kind if obj.combination_id else ''
        return managed_tags_for(
            combination_name, obj.batch_no or '', combination_kind)

    def validate_tags(self, value):
        return normalize_tags(value)


class ParseHistorySerializer(serializers.ModelSerializer):
    user = serializers.ReadOnlyField(source='user.username')
    datafile_name = serializers.ReadOnlyField(source='datafile.filename')
    # DB 存相对路径，API 契约保持绝对路径不变
    filepath = serializers.SerializerMethodField()

    class Meta:
        model = ParseHistory
        fields = [
            'id', 'user', 'datafile', 'datafile_name', 'filename',
            'filepath', 'format_type', 'rows', 'cols', 'parsed_at',
        ]

    def get_filepath(self, obj) -> str:
        return resolve_file_path(obj.filepath)
