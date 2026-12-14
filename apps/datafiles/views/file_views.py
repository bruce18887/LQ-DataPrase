"""File CRUD and upload views."""

import os
from datetime import datetime, time as dtime

from django.db.models import Q
from django.shortcuts import get_object_or_404
from django_filters.rest_framework import DjangoFilterBackend
from rest_framework import mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import ValidationError
from rest_framework.filters import OrderingFilter
from rest_framework.pagination import PageNumberPagination
from rest_framework.parsers import FormParser, MultiPartParser
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.common.errors import error_response
from apps.common.media_coordinator import media_guard
from apps.datafiles.models import DataFile
from apps.datafiles.search import annotate_managed_tag, build_search_q
from apps.datafiles.serializers import (
    DataFileListSerializer, DataFileSerializer, normalize_tags,
)
from apps.datafiles.services import evict_parse_cache_for_paths, get_cached_parsed_file
from apps.datafiles.visibility import apply_visibility
# 共享存储配额（spec 2026-12-08 §5，T6）：上传与产物同一只池，超限 413。
from apps.personal.quota import quota_exceeded_response

from ._helpers import (
    _register_zip_batch,
    _user_upload_dir,
    _parse_last_modified,
    _delete_datafile_file_only,
    _UNSAFE_NAME_CHARS,
)
from .admin_scope import scoped_files
from .import_coordinator import (
    RegistrationLostError, import_or_refresh_file, import_owner_lock, import_path_lock,
)
from .import_options import parse_import_options
from .upload_publish import publish_staged_upload


def _parse_date_bound(raw: str):
    """解析日期边界；纯日期转 date，带时间转 datetime，非法值转 None。

    必须按输入是否含时间分量显式区分，否则纯日期 lte 补不到当天末尾。
    """
    if not raw:
        return None
    has_time = ':' in raw
    for fmt in ('%Y-%m-%d %H:%M:%S', '%Y-%m-%dT%H:%M:%S', '%Y-%m-%d', '%Y/%m/%d'):
        try:
            parsed = datetime.strptime(raw, fmt)
        except ValueError:
            continue
        return parsed if has_time else parsed.date()
    return None


def _date_bound(raw: str, end_of_day: bool):
    """把日期边界参数转成可用 filter 值：纯日期补全时刻（gte=00:00:00 /
    lte=23:59:59.999999，否则「当天上传」被 lte 漏掉），带时间原样使用。"""
    parsed = _parse_date_bound(raw)
    if parsed is None:
        return None
    if isinstance(parsed, datetime):
        return parsed
    return datetime.combine(parsed, dtime.max if end_of_day else dtime.min)


class DataFilePagination(PageNumberPagination):
    """Honor bounded ``page_size`` for full dropdown/dashboard loads.

    DRF otherwise truncates these callers to PAGE_SIZE=20.
    """

    page_size_query_param = 'page_size'
    max_page_size = 10000


class DataFileViewSet(
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    mixins.DestroyModelMixin,
    viewsets.GenericViewSet,
):
    """文件清单/详情/软删的读写面（DATA-1 follow-up 1 起不含 create/update）。

    行只由上传/ZIP/SFTP/combine 链路创建与刷新（`_helpers._register_file` 的
    `objects.create` 与 `import_coordinator._refresh_in_transaction` 的
    `QuerySet.update`），这里**故意不提供** `create`/`update` 属性：DRF
    `SimpleRouter.get_method_map` 按 hasattr 过滤绑定（routers.py:226），
    POST /files/ 与 PUT /files/<id>/ 因此在路由层就没有 handler，dispatch 落
    `http_method_not_allowed` → 405（十列只读化后裸 POST 本会 IntegrityError 500）。
    不用 `http_method_names` 砍 post：`APIView.dispatch` 在查 @action 映射**之前**
    先按它拦（views.py:517），会连累 bulk_delete/list_tags/set_tags 三个
    detail/list @action（前端 datafiles.ts:230/297/300 在用）。
    """
    serializer_class = DataFileSerializer
    permission_classes = [IsAuthenticated]
    pagination_class = DataFilePagination
    # 过滤器仅在本视图声明；搜索由 get_queryset 自管，以纳入标签命中。
    filter_backends = [DjangoFilterBackend, OrderingFilter]
    filterset_fields = ['product_code', 'format_type', 'file_type']
    ordering_fields = ['id', 'created_at', 'source_mtime', 'filename', 'file_size']

    def get_queryset(self):
        queryset = scoped_files(
            self.request, self.action,
            DataFile.objects.filter(owner=self.request.user).select_related('combination'),
        )

        combination_id = (self.request.query_params.get('combination_id') or '').strip()
        if combination_id:
            try:
                combination_id = int(combination_id)
            except (TypeError, ValueError):
                raise ValidationError({'combination_id': '必须是整数'})
            if combination_id <= 0:
                raise ValidationError({'combination_id': '必须是正整数'})
            queryset = queryset.filter(combination_id=combination_id)

        batch_no = (self.request.query_params.get('batch_no') or '').strip()
        if batch_no:
            queryset = queryset.filter(batch_no__iexact=batch_no)

        # Custom search: visible text columns + manual/managed tags + numeric ID.
        search = self.request.query_params.get('search', '').strip()
        if search:
            queryset = annotate_managed_tag(queryset)
            search_q = build_search_q(queryset, search)
            if search_q is not None:
                queryset = queryset.filter(search_q)

        # 表头列筛选：文件名 / 测试程序 contains（服务端生效，20 条/页必须后端过滤）
        # 文件名列同时匹配手动显示名：用户改过显示名后按看到的名字搜不到才是怪事。
        filename_ic = self.request.query_params.get('filename__icontains', '').strip()
        if filename_ic:
            queryset = queryset.filter(
                Q(filename__icontains=filename_ic)
                | Q(display_name__icontains=filename_ic))
        program_ic = self.request.query_params.get('program_name__icontains', '').strip()
        if program_ic:
            queryset = queryset.filter(program_name__icontains=program_ic)

        # Filter by a manual or managed tag, case-insensitively.
        tag = self.request.query_params.get('tag', '').strip()
        if tag:
            tag_lower = tag.lower()
            matching_ids = []
            for row in queryset.values(
                'id', 'tags', 'combination__name', 'combination__kind', 'batch_no',
            ):
                from apps.datafiles.combination_service import managed_tags_for
                values = list(row.get('tags') or []) + managed_tags_for(
                    row.get('combination__name'), row.get('batch_no') or '',
                    row.get('combination__kind') or '')
                if any(str(value).lower() == tag_lower for value in values):
                    matching_ids.append(row['id'])
            queryset = queryset.filter(id__in=matching_ids)

        # 上传时间范围：纯日期 gte/lte 覆盖当天；非法日期静默跳过。
        created_gte = self.request.query_params.get('created_at__gte', '').strip()
        created_lte = self.request.query_params.get('created_at__lte', '').strip()
        if created_gte:
            bound = _date_bound(created_gte, end_of_day=False)
            if bound is not None:
                queryset = queryset.filter(created_at__gte=bound)
        if created_lte:
            bound = _date_bound(created_lte, end_of_day=True)
            if bound is not None:
                queryset = queryset.filter(created_at__lte=bound)

        # 文件大小范围筛选：file_size__gte/__lte（浮点容错，非法值跳过）
        size_gte = self.request.query_params.get('file_size__gte', '').strip()
        size_lte = self.request.query_params.get('file_size__lte', '').strip()
        try:
            if size_gte:
                queryset = queryset.filter(file_size__gte=float(size_gte))
            if size_lte:
                queryset = queryset.filter(file_size__lte=float(size_lte))
        except ValueError:
            pass  # 非法数值静默跳过

        # 隐藏过滤放最后，所有搜索与标签匹配都只收窄当前 queryset，
        # 不得绕过组合/批次等前置条件（软隐藏，仅 list 生效）。
        return apply_visibility(queryset, self.request.query_params, self.action)

    def get_serializer_class(self):
        if self.action == 'list':
            return DataFileListSerializer
        return DataFileSerializer

    def list(self, request, *args, **kwargs):
        """清单读取面；带非空 ``batch_name`` 时记一条批次活动（spec 2026-12-08 §3）。

        只有「选定批次」才算看过批次数据 —— 裸列表页本身不记。记账排在成功响应
        之后：参数错误 / 权限拒绝都不是用户真看到了批次。函数内 import 防循环导入。
        """
        response = super().list(request, *args, **kwargs)
        batch_name = (request.query_params.get('batch_name') or '').strip()
        if batch_name and response.status_code == status.HTTP_200_OK:
            from apps.personal import services as personal_services
            personal_services.record_activity(
                request.user, 'batch', subject_type='batch',
                subject_key=f'batch:{batch_name}', subject_name=batch_name)
        return response

    def partial_update(self, request, *args, **kwargs):
        """PATCH-only：`update` 属性不存在 ⇒ 详情路由不绑 PUT（405）。

        复用 `UpdateModelMixin.update` 的正文而不是自写一份，只把
        `partial=True` 钉死；`get_method_map` 见类上没有 `update` 就把 PUT
        从映射里摘掉，动词层面的拒绝发生在 URL 绑定期，不依赖序列化器兜底。
        """
        return mixins.UpdateModelMixin.update(
            self, request, *args, partial=True, **kwargs)

    def perform_update(self, serializer):
        serializer.save()

    def destroy(self, request, *args, **kwargs):
        datafile = self.get_object()
        # 只删该文件（批次行也一样）——整批删除由 /batch-dirs/<name>/ 语义承担，
        # 历史实现（_delete_datafile_on_disk）对批次行 rmtree 整个批次目录，
        # 任何"删单个文件"的操作都可能误删整批。
        # 淘汰集合直接交**它真 unlink 掉的那条路径**：helper 内部用的就是读侧那同一个
        # `resolve_file_path` ⇒ 键的第一元逐字命中，不必在这儿再算一遍；盘上本来没文件时
        # 返回 None、被 `evict_parse_cache_for_paths` 的 `if p` 滤掉（那种键 mtime 读回 0，
        # 任何读也组不出来）。只动这一条，别再全站清一次让别人的帧重解析。
        touched_path = _delete_datafile_file_only(datafile)
        datafile.delete()
        evict_parse_cache_for_paths([touched_path])
        return Response(status=status.HTTP_204_NO_CONTENT)

    @action(detail=False, methods=['post'])
    def bulk_delete(self, request):
        """Delete multiple owned files at once: { "ids": [1, 2, 3] }."""
        ids = request.data.get('ids') or []
        if not isinstance(ids, list) or not ids:
            return error_response('file_ids_required', 'ids must be a non-empty list')
        # Owner-scoped: only the requesting user's files are ever touched.
        qs = DataFile.objects.filter(owner=request.user, id__in=ids)
        touched_paths = []
        # OPS-6：整批文件删除收成**一个** media 临界区（段内只有文件动作——helper
        # 的逐文件 media_guard 同线程重入是免费的；`qs.delete()` 的写事务留在锁外，
        # 见 media_coordinator 规则 2）。备份因此拍不到「删了一半」的批量。
        with media_guard(context='bulk file delete'):
            for datafile in qs:
                # 同上：交回的是**真 unlink 掉的那条路径**，盘上没文件时是 None（淘汰函数滤掉）
                touched_paths.append(_delete_datafile_file_only(datafile))
        deleted_count = qs.count()
        qs.delete()
        # 残留（刻意不防，只点名）：淘汰集合来自遍历 `qs` 那一遍，而 `qs.delete()` 先
        # `_chain()` 出一份**新** queryset、再让 Collector 重新 SELECT 一遍要删哪些行
        # （Django `db/models/query.py` 的 `delete()`，实测 6.0.5：遍历只看到 1 行时
        # `delete()` 仍报 2）⇒ 只在删除那一刻才匹配上的行会被删掉、却没人替它淘汰。
        # 它不脏，靠的是 `services.evict_parse_cache_for_paths` 两半论证里的 ①：循环没轮到它
        # ⇒ unlink 也没轮到它 ⇒ 盘上文件与 mtime 原样，条目还是那只文件的**正确内容**；
        # 同坐标还有存活行时它照样被**命中**（旧注释猜的「unlink 后 mtime 读回 0、任何读都
        # 组不出那条键」实测为假），没人读它才只是等预算回收的一条。
        # 「行没了、盘上文件留下」这半个形状是本刀之前就有的（HEAD 的循环同样只 unlink 遍历
        # 到的那几行），本刀只让条目也跟着留下 —— HEAD 那句无条件全清把两半一起盖住了。
        # 为此再查一遍库换不来任何正确性。
        evict_parse_cache_for_paths(touched_paths)
        return Response({'deleted': deleted_count})

    @action(detail=False, methods=['get'])
    def product_codes(self, request):
        """Distinct non-empty product codes for the current user's files."""
        codes = (
            DataFile.objects.filter(owner=request.user).filter(is_hidden=False)
            .exclude(product_code='')
            .values_list('product_code', flat=True)
            .distinct()
            .order_by('product_code')
        )
        return Response({'product_codes': list(codes)})

    @action(detail=False, methods=['get'])
    def format_types(self, request):
        """Distinct non-empty format types for the current user's files."""
        formats = (
            DataFile.objects.filter(owner=request.user).filter(is_hidden=False)
            .exclude(format_type='')
            .values_list('format_type', flat=True)
            .distinct()
            .order_by('format_type')
        )
        return Response({'format_types': list(formats)})

    @action(detail=False, methods=['get'], url_path='options')
    def options(self, request):
        """轻量标量下拉清单：默认 ready，``include_error=1`` 包含 error。

        ``limit`` 默认 5000、上限 20000。
        """
        queryset = DataFile.objects.filter(owner=request.user)
        if request.query_params.get('include_error') == '1':
            queryset = queryset.filter(status__in=['ready', 'error'])
        else:
            queryset = queryset.filter(status='ready')
        queryset = queryset.filter(is_hidden=False)
        try:
            limit = int(request.query_params.get('limit', 5000))
        except (TypeError, ValueError):
            limit = 5000
        limit = max(1, min(limit, 20000))
        # 排序与模型 Meta.ordering 一致；.values() 一把取完，避免序列化器逐行计算。
        rows = list(
            queryset.order_by('-created_at').values(
                'id', 'filename', 'display_name', 'file_type', 'batch_name',
                'sub_batch',
                'format_type', 'program_name', 'product_code', 'row_count',
                'col_count', 'file_size', 'source_mtime', 'created_at', 'status',
                'combination_id', 'combination__name', 'combination__kind',
                'batch_no',
            )[:limit]
        )
        for row in rows:
            row['combination_name'] = row.pop('combination__name')
            row['combination_kind'] = row.pop('combination__kind')
        return Response({'results': rows})

    # 文件头元数据的轻量投影：只回信息条需要的几个键，不下发 col_meta/units。
    HEADER_META_KEYS = ('start_time', 'end_time', 'total_test_time', 'lot_id', 'operator')

    @action(detail=True, methods=['get'], url_path='header_meta')
    def header_meta(self, request, pk=None):
        """文件名/程序名 + 文件头时间与 Lot（晶圆图信息条用）。

        上传链路不把整份 parser metadata 落库，所以先看 DB（种子/旧导入），
        缺字段时走解析缓存取文件头——上传时已写透，正常不会二次解析。
        """
        datafile = self.get_object()
        metadata = datafile.metadata if isinstance(datafile.metadata, dict) else {}
        if not metadata.get('start_time') and datafile.status == 'ready':
            df, parsed_meta, _fmt = get_cached_parsed_file(
                datafile.id, request.user.pk, datafile)
            if df is not None and isinstance(parsed_meta, dict):
                metadata = parsed_meta
        payload = {
            'filename': datafile.filename,
            # 手动显示名：信息条优先展示它；空串表示沿用 filename（前端判断）。
            'display_name': datafile.display_name,
            'program_name': datafile.program_name or metadata.get('program_name', ''),
        }
        for key in self.HEADER_META_KEYS:
            payload[key] = metadata.get(key) or ''
        return Response(payload)

    @action(detail=True, methods=['post'])
    def set_tags(self, request, pk=None):
        """Overwrite the file's tag list. Body: ``{"tags": ["a", "b"]}``.

        Owner-scoped: a 404 is returned if the file is not owned by the
        requesting user. Validation (length / count / type) is delegated to
        ``normalize_tags``; on success the response echoes the saved tags.
        """
        datafile = self.get_object()
        try:
            tags = normalize_tags(request.data.get('tags') or [])
        except Exception as e:
            return Response(
                {'tags': [str(e)]},
                status=status.HTTP_400_BAD_REQUEST,
            )
        datafile.tags = tags
        datafile.save(update_fields=['tags', 'updated_at'])
        return Response({'id': datafile.id, 'tags': datafile.tags})

    @action(detail=False, methods=['post'])
    def list_tags(self, request):
        """Return distinct manual/managed tags, optionally filtered by prefix."""
        prefix = (request.data.get('prefix') or '').strip()
        seen = {}
        managed_seen = {}
        for tags, combination_name, combination_kind, batch_no in (
            DataFile.objects.filter(owner=request.user, is_hidden=False)
            .values_list(
                'tags', 'combination__name', 'combination__kind', 'batch_no')
        ):
            if isinstance(tags, list):
                for tag in tags:
                    if not isinstance(tag, str):
                        continue
                    cleaned = tag.strip()
                    if cleaned:
                        seen.setdefault(cleaned.lower(), cleaned)
            from apps.datafiles.combination_service import managed_tags_for
            for tag in managed_tags_for(combination_name, batch_no or '', combination_kind or ''):
                managed_seen.setdefault(tag.lower(), tag)
                seen.setdefault(tag.lower(), tag)
        if prefix:
            prefix_lower = prefix.lower()
            seen = {key: value for key, value in seen.items() if key.startswith(prefix_lower)}
            managed_seen = {
                key: value for key, value in managed_seen.items()
                if key.startswith(prefix_lower)
            }
        return Response({
            'tags': sorted(seen.values(), key=str.lower),
            'managed_tags': sorted(managed_seen.values(), key=str.lower),
        })


class FileUploadView(APIView):
    permission_classes = [IsAuthenticated]
    parser_classes = [MultiPartParser, FormParser]

    def post(self, request):
        # Support both single 'file' and multiple 'files' keys
        files = request.FILES.getlist('files') or request.FILES.getlist('file')
        if not files:
            return error_response('no_files', '未选择文件')

        # CSV files and ZIP archives (containing CSVs) are supported.
        # basename first: a crafted multipart filename like "../../x.csv"
        # would otherwise escape the per-user upload dir via os.path.join.
        # Same rule as combine/uncombine (basename + _UNSAFE_NAME_CHARS).
        allowed_exts = {'.csv', '.zip'}
        for uploaded_file in files:
            safe_name = os.path.basename(uploaded_file.name or '')
            if not safe_name or _UNSAFE_NAME_CHARS.search(safe_name):
                return error_response(
                    'invalid_file_name', f'文件名非法，无法上传 {uploaded_file.name}')
            ext = os.path.splitext(safe_name)[1].lower()
            if ext not in allowed_exts:
                return error_response(
                    'unsupported_file_type',
                    f'仅支持 CSV 或 ZIP 文件，无法上传 {uploaded_file.name}')

        # A ZIP is a batch-shaped import: its rows are linked to the batch
        # combination derived from the archive name, so a caller-supplied
        # combination_id must be rejected rather than forwarded.
        has_zip = any(
            os.path.splitext(os.path.basename(item.name or ''))[1].lower() == '.zip'
            for item in files
        )
        combination, batch_no, manual_tags, options_error = parse_import_options(
            request, allow_combination=not has_zip)
        if options_error is not None:
            return options_error

        # 共享存储配额（spec §5）：参数校验之后、写盘之前。只看当前占用 ≥ 配额，
        # 不按本次上传大小预测 —— 拒绝时磁盘与 DataFile 行都不得有任何变化。
        resp = quota_exceeded_response(request.user)
        if resp:
            return resp

        # Optional per-file last_modified (epoch ms), parallel to the files list.
        last_modified_list = request.data.getlist('last_modified')

        upload_dir = _user_upload_dir(request.user, 'single')
        created = []

        for idx, uploaded_file in enumerate(files):
            base_name = os.path.basename(uploaded_file.name or '')
            ext = os.path.splitext(base_name)[1].lower()

            lm_value = last_modified_list[idx] if idx < len(last_modified_list) else None
            browser_mtime = _parse_last_modified(lm_value)

            # ZIP: extract CSVs and register them as batch data.
            if ext == '.zip':
                failed_paths = []
                zip_created, zip_error = _register_zip_batch(
                    request.user, uploaded_file, base_name,
                    batch_no_override=batch_no, tags=manual_tags,
                    failed_paths=failed_paths,
                )
                if zip_error:
                    return error_response('zip_import_failed', zip_error)
                if failed_paths:
                    return error_response(
                        'batch_import_incomplete', '部分文件注册失败', 409,
                        failed_paths=failed_paths,
                    )
                created.extend(zip_created)
                continue

            file_path = os.path.join(upload_dir, base_name)

            def write_row(parsed, file_path=file_path, browser_mtime=browser_mtime):
                """落库（短事务在 ``import_or_refresh_file`` 里，media 锁早已释放）。

                DATA-1 起行只由这条链路写；返回 ``None``（既有行在刷新前被删）
                交给 ``publish_staged_upload`` 翻成 ``RegistrationLostError``，
                好让已发布的文件跟着回滚 —— 「盘上新、库里旧」正是 DATA-2 要消掉的形状。
                """
                for _attempt in range(2):
                    row = import_or_refresh_file(
                        request.user, file_path, 'single',
                        source_mtime=browser_mtime, parsed=parsed, combination=combination,
                        batch_no_override=batch_no, tags=manual_tags, lock_target=False,
                    )
                    if row is not None:
                        return row
                return None

            with import_owner_lock(request.user):
                with import_path_lock(request.user, file_path):
                    try:
                        df = publish_staged_upload(uploaded_file, file_path, write_row)
                    except RegistrationLostError:
                        return error_response(
                            'file_registration_failed', '文件注册失败，请重试', 409)
            created.append(df)
        return Response(DataFileSerializer(created, many=True).data, status=status.HTTP_201_CREATED)
