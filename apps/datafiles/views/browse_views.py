"""Data browsing views."""

import json
import os
from typing import Optional

from django.http import HttpResponse
from django.shortcuts import get_object_or_404
from rest_framework.generics import GenericAPIView, ListAPIView
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.common.constants import PAGE_SIZE_MAX
from apps.common.errors import error_response
from apps.common.grid_filters import (
    apply_filter_model as _apply_filter_model,
    apply_sort as _apply_sort,
)
from apps.datafiles.column_profile import COLUMN_PROFILE_KEYS, build_column_profile
from apps.datafiles.models import DataFile, ParseHistory
from apps.datafiles.serializers import DataFileSerializer, ParseHistorySerializer
from apps.datafiles.services import (
    get_cached_parsed_file,
    get_cached_fail_data,
)
from apps.datafiles.census_cache import get_cached_test_item_census
from apps.datafiles.utils import resolve_file_path
from apps.analysis.services.statistics import (
    build_col_meta,
    get_bin_column_name,
)
from apps.analysis.services.statistics.helpers import get_site_column

from .browse_locate import resolve_locate_index


class FileActivateView(GenericAPIView):
    permission_classes = [IsAuthenticated]
    serializer_class = DataFileSerializer

    def put(self, request, pk):
        datafile = get_object_or_404(DataFile, pk=pk, owner=request.user)
        datafile.status = 'ready'
        datafile.save(update_fields=['status', 'updated_at'])

        return Response(DataFileSerializer(datafile).data)


class ParseHistoryListView(ListAPIView):
    serializer_class = ParseHistorySerializer
    permission_classes = [IsAuthenticated]

    def get_queryset(self):
        return ParseHistory.objects.filter(user=self.request.user)[:20]


# ag-grid IRM 的 filterModel/sortModel 算子本体在 apps/common/grid_filters.py：
# 导出 worker（spawn 子进程，无 Django）要用同一套算子，逻辑不能有两份。


def _col_meta_json_with_census(df, metadata, census):
    """把首包普查计数并进 ``col_meta``，返回要拼进响应体的 JSON 串。

    口径（普查缓存，见 ``apps/datafiles/census_cache.py``）只在 page==1 取，所以这里
    只服务首包；page>1 仍用解析侧预序列化的那份串（``metadata['col_meta_json']``），零重算。
    ``metadata['col_meta']`` 是缓存条目的共享对象（``detect_fail`` 等消费方按 dict 读），
    逐项 ``dict(v)`` 复制后再写 —— 就地改会污染后续所有请求的 col_meta。
    普查缓存里还带着仪表板用的 total 字段，这里只挑表头需要的两项，避免漏进查看数据载荷。
    """
    raw = metadata.get('col_meta')
    if not isinstance(raw, dict):
        try:
            raw = json.loads(metadata.get('col_meta_json') or '{}')
        except (TypeError, ValueError):
            raw = {}
    col_meta = {k: dict(v) for k, v in (raw or build_col_meta(df, metadata)).items()}
    for param, counts in census.items():
        if param in col_meta:
            col_meta[param]['valid_count'] = counts['valid_count']
            col_meta[param]['only_item_fail_count'] = counts['only_item_fail_count']
            col_meta[param]['total_fail_count'] = counts['total_fail_count']
    return json.dumps(col_meta, ensure_ascii=False)


class DataBrowserView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        datafile_id = request.query_params.get('datafile_id')
        # Safe pagination: non-numeric → default; clamp to valid range.
        try:
            page = int(request.query_params.get('page', 1))
        except (ValueError, TypeError):
            page = 1
        page = max(1, page)
        try:
            # 参数缺失时的兜底块大小维持 50（改动前后一致）；它与「账号设置默认 100」
            # 是两个不同的量，勿合并。
            page_size = int(request.query_params.get('page_size', 50))
        except (ValueError, TypeError):
            page_size = 50
        # 只钳**上界**，且与账号设置域的上界同源（apps/common/constants.PAGE_SIZE_MAX）。
        # 原先这里写死 100000 —— 比合法设置域宽 200 倍，直连 API 可一次要走近乎全表。
        # 下界刻意保持 1 而非 PAGE_SIZE_MIN：设置页的 50 下限是为「滚动别变成请求风暴」，
        # 对端点而言小页只是更小的载荷，不是风险；把它抬到 50 会静默改变调用方要的块大小，
        # 也让按小页验证切片/越界的用例无法表达。勿「对齐」成对称区间。
        page_size = max(1, min(page_size, PAGE_SIZE_MAX))
        # ``search``（全表全文过滤，旧实测 16.2s）已删除，查看数据一律走 filter_model。
        # 存在即拒、空串也拒：静默忽略会让直连调用方以为筛过了，实际拿到全表。
        if 'search' in request.query_params:
            return error_response(
                'unsupported_param',
                'search is not supported on /browse/; filter per column with filter_model',
                param='search',
            )
        pass_filter = request.query_params.get('pass_filter', '')
        site_filter = request.query_params.get('site_filter', '')

        # 排序（服务端分页：ag-grid IRM sortModel → JSON 数组字符串）
        sort_model_raw = request.query_params.get('sort_model', '')
        sort_model = []
        if sort_model_raw:
            try:
                parsed = json.loads(sort_model_raw)
                if isinstance(parsed, list):
                    sort_model = parsed
            except ValueError:
                return error_response(
                    'invalid_sort_model', 'sort_model must be a JSON array')

        # 列过滤（ag-grid IRM filterModel → JSON 对象；白名单算子见 _apply_filter_model）
        filter_model_raw = request.query_params.get('filter_model', '')
        filter_model = {}
        if filter_model_raw:
            try:
                parsed = json.loads(filter_model_raw)
                if isinstance(parsed, dict):
                    filter_model = parsed
            except ValueError:
                return error_response(
                    'invalid_filter_model', 'filter_model must be a JSON object')

        if not datafile_id:
            return error_response('param_required', 'datafile_id is required')

        datafile = get_object_or_404(
            DataFile, pk=datafile_id, owner=request.user
        )

        # 活动留痕（spec 2026-12-08 §3）：`file_id` 有效即记 view_data。分析页的
        # 表格 tab 也走这里 ⇒ 同一文件可能同时出现 view_data + analysis 两条，
        # 那是两次真实动作，不视为重复。函数内 import 防循环导入。
        from apps.personal import services as personal_services
        personal_services.record_activity(
            request.user, 'view_data', subject_type='file',
            subject_key=str(datafile.pk), subject_name=datafile.filename,
            datafile=datafile)

        if not os.path.exists(resolve_file_path(datafile.file_path)):
            return error_response('file_not_found', 'File not found on disk', 404)

        df, metadata, fmt = get_cached_parsed_file(datafile.id, request.user.pk, datafile)
        if df is None:
            return error_response('parse_failed')

        # fail 检测按内容坐标 (绝对路径, mtime_ns, 格式) 缓存（G2，键不含 owner）：
        # 文件内容未变时零重算，两行/两个 owner 指向同一只物理文件也只检测一次。
        fail_indices, fail_columns, fail_cells, borderline_cells = get_cached_fail_data(
            datafile.id, request.user.pk, datafile)
        if fail_cells is None or borderline_cells is None:
            return error_response('parse_failed')

        fail_set = set(fail_indices)

        # 表头普查（有效 N / Fail N）只在首包、且前端显式开启时下发；必须在**任何展示
        # 筛选之前**基于完整帧计算：它是表头口径，不随站点/pass/filter_model 变化
        # （2026-11-26 设计 §"browse 首包"，口径本体在 calculate_test_item_census）。
        # 宽表上普查要扫全表，产品口径是默认不算（2026-11-28）：只有 include_counts=1 才付。
        include_counts = str(request.query_params.get('include_counts', '')).lower() in (
            '1', 'true', 'yes')
        census = {}
        if page == 1 and include_counts:
            # 每文件每个内容版本只算一次（与仪表板 summary 共用）；page>1 不付这笔钱。
            census = get_cached_test_item_census(datafile, df, metadata)
        # 预序列化串同样在筛选前定稿：census 非空就并进 col_meta 现序列化一次，
        # 否则沿用解析侧那份串（B5：page>1 与无普查时一字不改）。
        if census:
            col_meta_json = _col_meta_json_with_census(df, metadata, census)
        else:
            col_meta_json = (metadata.get('col_meta_json')
                             or json.dumps(metadata.get('col_meta')
                                           or build_col_meta(df, metadata),
                                           ensure_ascii=False))

        # page==1 时下发前端所需的全文件元信息（口径 = 解析时算好的 column_profile）
        site_options: list = []
        numeric_columns: list = []
        system_columns: list = []
        serial_column: Optional[str] = None
        if page == 1:
            # 列级元信息随解析只算一次（口径本体在 `apps.datafiles.column_profile`，与 col_meta 同址）：
            # 合成 $BIG 同形帧（1702 列、全 float64）本机实测 ~0.14–0.18s/次（best-of-3、rows 200–20000
            # 三档；属本机事实、换机器/换 pandas 需重测），旧写法每一次 page==1 都要付。
            # A4b 起这只 profile 还多算 histogram 专用候选（~0.03–0.06s/次），所以这个量级比 A4 当时变大：
            # 它一次算完随缓存走，换掉的是每一次直方图请求的同一笔现算。
            # 缺键＝这一只帧算不出四件套（重复列名那类极端入参）或写透时没带：
            # 必须回落现算，**绝不下发空元信息**
            # （下发空集会让前端的站点下拉与可选参数集凭空变空，用户看到的是「数据没了」）。
            profile = metadata.get('column_profile') if isinstance(metadata, dict) else None
            if not (isinstance(profile, dict)
                    and all(k in profile for k in COLUMN_PROFILE_KEYS)):
                profile = build_column_profile(df, datafile.format_type)
            site_options = profile['site_options']
            numeric_columns = profile['numeric_columns']
            system_columns = profile['system_columns']
            serial_column = profile['serial_column']

        # Apply filters at DataFrame level (fast pandas ops) before paginating
        if site_filter:
            site_col = get_site_column(df)
            if site_col:
                # 字符串比较（与 export_csv site_filter 语义一致；Site_No 是数字字符串 object 列）
                df = df[df[site_col].astype(str) == str(site_filter)]

        # 列过滤（白名单算子，逐列 AND；与 site/pass 组合）
        if filter_model:
            df = _apply_filter_model(df, filter_model)

        if pass_filter:
            if pass_filter.upper() == 'PASS':
                df = df[~df.index.isin(fail_set)]
            elif pass_filter.upper() == 'FAIL':
                df = df[df.index.isin(fail_set)]

        # 排序在切片前（稳定排序保证块间顺序一致）；fail_cells 按原 index 查表，
        # 过滤/排序只改变行序不改变 index 标签 → 与 data 行并行天然对齐
        if sort_model:
            df = _apply_sort(df, sort_model)

        # 首包序列定位（设计 §6.1，仅 page==1 且显式请求）：已筛选/排序帧上的首个命中行号；
        # 显式列优先、否则回退 serial_column。未请求（缺省/空白串）时连三键都不下发——
        # 首包响应形状与 T11 之前逐字一致（否则 page1 键集合会无故多出 locate 三键）。
        locate_serial = request.query_params.get('locate_serial', '')
        locate_requested = page == 1 and bool(locate_serial.strip())
        locate_index, locate_col = resolve_locate_index(
            df, locate_serial,
            request.query_params.get('locate_serial_col', ''),
            serial_column,
            request.query_params.get('locate_site', ''),
            request.query_params.get('locate_site_col', '')) if locate_requested else (None, '')

        # fail_row_count 为「当前筛选集内」的 fail 行数（IRM 下前端无法本地计算，
        # 原文件级全量语义改为筛选集语义；pass_filter=FAIL 时 == total、PASS 时 0）
        fail_row_count = int(df.index.to_series().isin(fail_set).sum())

        total = len(df)
        start = (page - 1) * page_size
        end = start + page_size

        # 预序列化：pandas to_json（C 引擎）直出 data JSON 字符串，零 Python 级
        # 逐格对象构建。orient='values'（行值数组）：208.9MB records 格式 → 68MB，
        # 前端 parse 提速 4.6x（V8 解析纯数组远快于字符串键对象，Node 实测 1299ms→281ms）。
        # pandas C 引擎对 NaN/+inf/-inf/None 一律输出 null，与旧 replace 语义逐值相等。
        # 切片必须 .copy()：缓存中的 df 只读，不得变异。
        paged_df = df.iloc[start:end].copy()
        data_json = paged_df.to_json(orient='values', date_format='iso')
        # __fail_cells__ 原生数组（不再逐行 json.dumps / 前端逐格 JSON.parse）；
        # 与 data 行并行（恒存在，pass 行为 []），不混入 df 列（headers 不被污染）
        fail_cells_json = json.dumps(
            [fail_cells.get(i, []) for i in paged_df.index], ensure_ascii=False
        )
        # 临界橙格：与 data 并行的原生数组（pass/无临界行 []）。
        # fail_cells 语义不变，Excel 导出/分析页继续只认红格。
        borderline_cells_json = json.dumps(
            [borderline_cells.get(i, []) for i in paged_df.index], ensure_ascii=False
        )

        payload = (
            '{"headers":' + json.dumps(list(df.columns), ensure_ascii=False)
            + ',"data":' + data_json
            + ',"fail_cells":' + fail_cells_json
            + ',"borderline_cells":' + borderline_cells_json
            + ',"total":' + str(total)
            + ',"page":' + str(page)
            + ',"page_size":' + str(page_size)
            + ',"total_pages":' + str((total + page_size - 1) // page_size)
            + ',"fail_row_count":' + str(fail_row_count)
            + ',"col_meta":' + col_meta_json
            + ',"bin_column":' + json.dumps(get_bin_column_name(datafile.format_type), ensure_ascii=False)
            + ((',"site_options":' + json.dumps(site_options, ensure_ascii=False) + ',"numeric_columns":' + json.dumps(numeric_columns, ensure_ascii=False)
                + ',"system_columns":' + json.dumps(system_columns, ensure_ascii=False)
                + ',"serial_column":' + json.dumps(serial_column, ensure_ascii=False)
                + (',"locate_index":' + json.dumps(locate_index) + ',"locate_serial":' + json.dumps(locate_serial, ensure_ascii=False)
                   + ',"locate_col":' + json.dumps(locate_col, ensure_ascii=False) if locate_requested else '')) if page == 1 else '')
            + '}'
        )
        return HttpResponse(payload, content_type='application/json; charset=utf-8')
