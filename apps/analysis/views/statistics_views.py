"""Statistics and cross-file analysis views."""

import numpy as np
import pandas as pd

from rest_framework import viewsets, status
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated

from apps.analysis.services.statistics import (
    CorrelationMethodUnavailable,
    detect_fail_data,
    calculate_fail_bin_statistics,
    calculate_fail_test_item_statistics,
    compute_correlation_matrix,
    compute_bin_trend,
    compute_boxplot_stats,
    compute_param_trend,
    compute_range_statistics,
    compute_site_stats,
    get_site_column,
    get_columns_with_limits,
    get_bin_column_name,
    resolve_spec_limits,
    get_1d_from,
    filter_finite,
    build_fail_mask,
    build_only_item_fail_mask,
    build_col_meta,
    ensure_numeric,
    filter_bin1_rows,
    filter_test_items,
    get_coord_columns,
    compute_wafer_fail_data,
)
from apps.analysis.services.statistics.helpers import (
    dedupe_by_coordinate, finite_coordinate_mask)
from apps.datafiles.services import get_cached_fail_data
from apps.analysis.services.data_services import (
    compute_wafer_geometry,
    compute_wafer_zone_stats,
)
from apps.common.params import get_param, get_param_float, get_param_list
from apps.common.admission import HeavyActionMixin
from apps.common.errors import error_response
from apps.analysis.services.range_limits import site_table_limits

from ._guards import all_missing_params, guard_param, split_params
from ._helpers import (
    clean_data,
    _sanitize_numeric_params,
    _load_df_from_request,
    _load_files_from_request,
    get_bool_param,
    get_cpk_b_threshold,
    parse_filter_flags,
    parse_and_apply_exclusions,
    cached_low_cpk_items,
)

#: B2 载荷封顶（用户 2026-11-01 拍板）：默认参数集是「全部带规格限列」，矩阵随参数个数
#: 平方膨胀（50×50 = 2500 格）；超出的按列序截断，响应里带 truncated/total_params。
CORRELATION_PARAM_LIMIT = 50


class StatisticsViewSet(HeavyActionMixin, viewsets.GenericViewSet):
    permission_classes = [IsAuthenticated]

    # 重活登记（内存治理 spec §6.1）。`site_stats` 刻意不登记：单参数站点表是轻端点，
    # 登记它等于让「点开站点表」也可能收到 503。
    heavy_actions = frozenset({
        'detect_fail', 'bin_stats', 'zonal_yield', 'correlation_matrix',
        'bin_trend', 'boxplot', 'param_trend',
    })

    @action(detail=False, methods=['get', 'post'])
    def detect_fail(self, request):
        df, datafile, metadata, err = _load_df_from_request(request)
        if err:
            return error_response(err)

        fail_indices, fail_columns, fail_cells = detect_fail_data(df, metadata)
        unique_fail_rows = len(set(fail_indices))

        fail_mask = build_fail_mask(fail_cells)
        col_meta = metadata.get('col_meta') or build_col_meta(df, metadata)

        return Response(clean_data({
            'fail_row_count': unique_fail_rows,
            'total_rows': df.shape[0],
            'fail_col_summary': list(set(fail_columns))[:50],
            'fail_mask': fail_mask,
            'col_meta': col_meta,
        }))

    @action(detail=False, methods=['get', 'post'])
    def bin_stats(self, request):
        df, datafile, metadata, err = _load_df_from_request(request)
        if err:
            return error_response(err)

        stats = calculate_fail_bin_statistics(df, metadata)
        result = []
        for bv, s in stats.items():
            result.append({
                'bin': str(bv),
                'count': s['count'],
                'percentage': s['percentage'],
            })
        return Response({'bin_stats': result})

    @action(detail=False, methods=['get', 'post'])
    def site_stats(self, request):
        df, datafile, metadata, err = _load_df_from_request(request)
        if err:
            return error_response(err)
        # 请求级排除先于一切统计派生（与 histogram 同一步骤次序）
        df, _excluded_count, _exclusion_rules, excl_err = \
            parse_and_apply_exclusions(request, df, metadata)
        if excl_err is not None:
            return excl_err
        # 「仅此项 Fail」资格按排除后的完整帧判定：df_fail_base 必须在 bin1
        # 收窄之前捕获，否则收窄会改变「到达测试项」的先后关系。
        df_fail_base = df
        site_only_item_fail = get_bool_param(request, 'site_only_item_fail')

        param, shape_err = guard_param(request)
        if shape_err is not None:
            # 与单参数端点同闸（ANALYSIS-5 / R3①）：列表 param 过去死在下面那行
            # `param not in df.columns`（unhashable → 500）。
            return shape_err
        if not param:
            return error_response('param_required')
        if param not in df.columns:
            return error_response('param_not_found', f'参数 {param!r} 不在该文件中')

        range_type = get_param(request, 'range_type', 'RDL')
        # CL 语义三端点统一为「用户自定义限」（与 histogram 同口径）：未提供
        # custom 时才回退 stats['cl']（数据极值）——旧口径下 CL 模式 Site 表的
        # Fail 恒 0、Yield 恒 100%（2026-09-05 审查 契约#4）
        custom_low = get_param_float(request, 'custom_low')
        custom_high = get_param_float(request, 'custom_high')
        # data_only_bin1 narrows the rows before series/site extraction so
        # the site table matches the histogram's Bin1-filtered stats.
        if get_bool_param(request, 'data_only_bin1'):
            df = filter_bin1_rows(df, metadata)

        data_series = filter_finite(get_1d_from(df, param))
        site_col = get_site_column(df)

        if not site_col:
            return error_response('no_site_column', '该文件没有 Site 列，无法进行站点统计')

        stats = compute_range_statistics(data_series, metadata, param)
        lower_limit, upper_limit = site_table_limits(
            range_type, stats, custom_low, custom_high)

        site_idx = get_1d_from(df, site_col)
        site_index = site_idx.loc[data_series.index]
        # 2026-11-27 起 `site_data` 恒为原表口径；开关只决定是否**追加**
        # `site_data_only_item_fail`（与 histogram 内嵌结果逐字段一致）。
        site_result = (
            compute_site_stats(
                data_series, site_index, lower_limit, upper_limit,
                None, None, False
            ) if len(data_series) else []
        )
        site_only_result = None
        if site_only_item_fail:
            # 缓存命中与 histogram 同源（parse-cache 同族 fail 缓存）；
            # 缓存不可用时现算，判据口径不随数据来源变化。
            fail_indices, _fail_cols, fail_cells, _borderline = \
                get_cached_fail_data(datafile.id, request.user.pk, datafile)
            if fail_cells is None:
                fail_indices, _fail_cols, fail_cells = detect_fail_data(
                    df_fail_base, metadata)
            eligible = build_only_item_fail_mask(
                df_fail_base, metadata, param,
                fail_indices=fail_indices, fail_cells=fail_cells,
            ).reindex(df.index, fill_value=False).reindex(
                data_series.index, fill_value=False)
            only_series = data_series[eligible]
            only_index = site_index.loc[only_series.index]
            site_only_result = (
                compute_site_stats(
                    only_series, only_index, lower_limit, upper_limit,
                    None, None, False
                ) if len(only_series) else []
            )

        # 空序列返回 []（开关不开时第二份数组为 None）：本特性有意改变的
        # 响应形状，勿回退成「只剩 ALL Site 全 0 行」的旧行为。
        return Response(clean_data({
            'param': param,
            'site_data': site_result,
            'site_data_only_item_fail': site_only_result,
        }))

    @action(detail=False, methods=['get', 'post'])
    def zonal_yield(self, request):
        """晶圆分区良率：按半径 1/3、2/3 切中心/中间/边缘三区。

        Pass/Fail 判定复用 :func:`compute_wafer_fail_data`，与晶圆图同一口径；
        几何复用 :func:`compute_wafer_geometry`，与前端画出的圆环同源。
        ``param`` 缺省时按全部有 Limit 的测试项做全局判定（同 wafer_map）。
        """
        df, datafile, metadata, err = _load_df_from_request(request)
        if err:
            return error_response(err)

        param, shape_err = guard_param(request)
        if shape_err is not None:
            # 本端点的 ``param`` 是可选项（缺省走全局判定），但「可选」只覆盖
            # 没传 / 空串；传了却不是字符串同样是形状错误，不是「未提供」。
            return shape_err
        if param and param not in df.columns:
            return error_response('param_not_found', f'参数 {param!r} 不在该文件中')

        x_col, y_col = get_coord_columns(df)
        if not x_col or not y_col:
            return error_response(
                'no_coord_columns', '该文件没有坐标列（X_COORD/Y_COORD），无法分区统计')

        # 坐标守卫之后立刻去重：几何、判定与分区都必须按 die 算，
        # 否则重测记录会把同一个 die 数两次。
        df, dedupe = dedupe_by_coordinate(df, x_col, y_col)
        # 再按**有限性**筛，判据与晶圆图共用 finite_coordinate_mask（ANALYSIS-1/S7）。
        # 老口径用 notna 判有效 ⇒ inf 坐标留下来进 min/max，外接圆被推成 ±inf、
        # clean_data 再把整块 wafer 清成 null（圆环静默消失），而
        # compute_wafer_zone_stats 自己会跳过非有限行 —— 于是「分区总数」与
        # 「画出来的圆」不再是同一批 die。筛完 fail_mask 也落在同一个帧上。
        df = df.iloc[np.flatnonzero(finite_coordinate_mask(df, x_col, y_col))]
        # ensure_numeric 而不是裸 to_numeric：bool 坐标列经 to_numeric 仍是 bool，
        # .tolist() 会把 True/False 当坐标送进 min/max。
        xs = ensure_numeric(df, x_col)
        ys = ensure_numeric(df, y_col)
        geometry = compute_wafer_geometry(xs.tolist(), ys.tolist())
        fail_mask, _stats = compute_wafer_fail_data(df, metadata, param)

        return Response(clean_data({
            'file_id': datafile.id,
            'param': param or '',
            'wafer': geometry,
            'zones': compute_wafer_zone_stats(
                xs.tolist(), ys.tolist(), fail_mask.tolist(), geometry),
            'dedupe': dedupe,
        }))

    @action(detail=False, methods=['get', 'post'])
    def correlation_matrix(self, request):
        """
        Compute correlation matrix for multiple parameters.

        Request body:
        {
            "file_id": 123,
            "params": ["Param1", "Param2", "Param3"],  // Optional, defaults to all numeric params with limits
            "method": "pearson"  // Optional: "pearson", "spearman", or "kendall"
        }
        """
        df, datafile, metadata, err = _load_df_from_request(request)
        if err:
            return error_response(err)

        # 去重先于 only-fail / low-CPK / bin1 等用户筛选：后面每个开关都按
        # 「每个 die 最新一条」判定，与晶圆图/仪表板同一份 die 口径。
        df, dedupe = dedupe_by_coordinate(df)

        params = get_param_list(request,'params')
        method = get_param(request, 'method', 'pearson')

        # Validate method
        if method not in ['pearson', 'spearman', 'kendall']:
            return error_response(
                'invalid_method', valid_methods=['pearson', 'spearman', 'kendall'])

        # If no params specified, use all columns with limits
        if not params:
            params = get_columns_with_limits(df, metadata)

        # 数据筛选（单文件口径，2026-08-20）：fail 集合基于全量 df 预计算
        #（bin1 过滤前），bin1 收窄行，其余开关对 params 列表防御性重放。
        flags = parse_filter_flags(request)
        cpk_threshold = get_cpk_b_threshold(request.user)
        iqr_multiplier = flags['iqr_multiplier']
        fail_items = None
        if flags['only_fail_test_item']:
            fail_items = set(calculate_fail_test_item_statistics(df, metadata).keys())
        low_cpk_items = None
        if flags['only_low_cpk']:
            # frame_key：本端点算在**去重后**的 die 帧上，单文件/直方图端点算在原始
            # 行帧上；同一 datafile+阈值下两帧的集合不同，必须各占一条缓存键，否则
            # 谁先算谁把对方污染（结果随 tab 顺序漂移）。
            low_cpk_items = cached_low_cpk_items(
                datafile, df, metadata,
                cpk_threshold, iqr_multiplier, flags['data_only_bin1'],
                cpk_filtered=flags['cpk_filtered'],
                frame_key='coord-dedupe')
        if flags['data_only_bin1']:
            df = filter_bin1_rows(df, metadata)

        # Filter to valid numeric params
        params = _sanitize_numeric_params(df, params)
        if flags['ignore_no_test_value'] or flags['only_fail_test_item'] or flags['only_low_cpk']:
            params = filter_test_items(
                df, metadata, params,
                ignore_no_test_value=flags['ignore_no_test_value'],
                only_fail_test_item=flags['only_fail_test_item'],
                only_low_cpk=flags['only_low_cpk'],
                cpk_threshold=cpk_threshold,
                fail_items=fail_items,
                iqr_multiplier=iqr_multiplier,
                low_cpk_items=low_cpk_items,
                cpk_filtered=flags['cpk_filtered'],
            )

        # 截断放在所有筛选之后、进计算之前：total_params 是「本来会算的全部」，truncated
        # 只在真丢掉参数时为真；顺序保持 params 现有次序（默认列序 / 请求顺序）。
        total_params = len(params)
        truncated = total_params > CORRELATION_PARAM_LIMIT
        if truncated:
            params = params[:CORRELATION_PARAM_LIMIT]

        if not params or len(params) < 2:
            return error_response(
                'need_at_least_2_params',
                available_params=get_columns_with_limits(df, metadata))

        try:
            result = compute_correlation_matrix(df, params, method)
        except CorrelationMethodUnavailable as e:
            return error_response('method_unavailable', str(e), status=422)
        except (TypeError, ValueError) as e:
            return error_response('correlation_failed', str(e))

        return Response(clean_data({
            'file_id': datafile.id,
            'filename': datafile.filename,
            'total_params': total_params,
            'truncated': truncated,
            'dedupe': dedupe,
            **result
        }))

    @action(detail=False, methods=['get', 'post'])
    def bin_trend(self, request):
        """
        Compute bin distribution trend across multiple files.

        Request body:
        {
            "file_ids": [123, 124, 125]
        }
        """
        file_ids = get_param_list(request,'file_ids')
        if not file_ids:
            return error_response('file_ids_required')

        # Load all files
        file_data_list = _load_files_from_request(request, file_ids)

        if not file_data_list:
            return error_response('no_valid_files')

        result = compute_bin_trend(file_data_list)

        return Response(clean_data(result))

    @action(detail=False, methods=['get', 'post'])
    def boxplot(self, request):
        """
        Compute box plot statistics for parameters.

        Request body:
        {
            "file_id": 123,
            "params": ["Param1", "Param2"],
            "group_by": "site"  // Optional: "site", "bin", or null for overall
        }
        """
        df, datafile, metadata, err = _load_df_from_request(request)
        if err:
            return error_response(err)
        # 请求级排除先于一切统计派生（与 histogram 同一步骤次序）
        df, _excluded_count, _exclusion_rules, excl_err = \
            parse_and_apply_exclusions(request, df, metadata)
        if excl_err is not None:
            return excl_err

        params = get_param_list(request,'params')
        group_by = get_param(request, 'group_by')

        if not params:
            return error_response('params_required')

        # Filter out invalid params (blank, all-NaN, non-numeric)
        requested_params = list(params)
        present_params, missing = split_params(df, requested_params)
        if requested_params and not present_params:
            return all_missing_params(requested_params, missing)
        params = _sanitize_numeric_params(df, present_params)
        if not params:
            # 活到这里的列都「在该文件里但非数值 / 全 NaN / bool」——与 histogram
            # 计算路径的「均无有效数值数据」同一档，码也统一（评审 P1-2）。
            # ``missing`` 仍要发且为空：前端靠它区分「切错文件」与「参数不可测」
            return error_response(
                'no_valid_params', '请求的参数均无有效数值数据',
                requested=requested_params, missing=missing)

        # data_only_bin1 narrows the rows before the per-param series
        # extraction so overall / by_site / by_bin stats only cover
        # pass-bin rows. Params that are all-NaN inside Bin1 are silently
        # skipped by the dropna().empty check in the loop (same semantics
        # as the histogram Bin1 mode hiding such params).
        if get_bool_param(request, 'data_only_bin1'):
            df = filter_bin1_rows(df, metadata)

        results = {}
        # 敏感度（IQR 倍数）与规格限一并传给箱线图：此前 compute_boxplot_stats
        # 的 whisker 写死 1.5*iqr 且完全不看规格限，导致① 调敏感度后同屏
        # 其他四图变了、箱线图没变；② 规格限内的合法数据被当异常值
        #（outliers.py 早已修好的同一个缺陷，箱线图没跟上）。
        iqr_multiplier = get_param_float(request, 'iqr_multiplier', 1.5)

        for param in params:
            if param not in df.columns:
                continue

            data_series = ensure_numeric(df, param)
            if data_series.dropna().empty:
                continue
            spec_limits = resolve_spec_limits(metadata, param)
            param_result = {
                'overall': compute_boxplot_stats(
                    data_series, spec_limits, iqr_multiplier)
            }

            # Group by site or bin if requested
            if group_by == 'site':
                site_col = get_site_column(df)
                if site_col:
                    site_idx = get_1d_from(df, site_col)
                    by_group = {}
                    for site in site_idx.unique():
                        if pd.isna(site):
                            continue
                        mask = (site_idx == site)
                        if isinstance(mask, pd.Series):
                            mask = mask.values
                        site_data = data_series[mask]
                        by_group[str(site)] = compute_boxplot_stats(
                            site_data, spec_limits, iqr_multiplier)
                    param_result['by_site'] = by_group

            elif group_by == 'bin':
                # 优先用按格式映射的 bin 列（与 limits.calculate_fail_bin_statistics
                # 同源）。旧写法扫「第一个列名含 bin 的列」，依赖列序，可能取到
                # 硬件 bin 而不是软件 bin → 箱线图分组与良率统计分组不是同一个 bin。
                bin_col = get_bin_column_name(metadata.get('format', ''))
                if bin_col not in df.columns:
                    bin_col = None
                    for col in df.columns:
                        if 'bin' in col.lower():
                            bin_col = col
                            break
                if bin_col:
                    bin_idx = get_1d_from(df, bin_col)
                    by_group = {}
                    for bin_val in bin_idx.unique():
                        if pd.isna(bin_val):
                            continue
                        mask = (bin_idx == bin_val)
                        if isinstance(mask, pd.Series):
                            mask = mask.values
                        bin_data = data_series[mask]
                        by_group[str(bin_val)] = compute_boxplot_stats(
                            bin_data, spec_limits, iqr_multiplier)
                    param_result['by_bin'] = by_group

            results[param] = param_result

        return Response(clean_data({
            'file_id': datafile.id,
            'filename': datafile.filename,
            'results': results
        }))

    @action(detail=False, methods=['get', 'post'])
    def param_trend(self, request):
        """
        Compute parameter statistics trend across multiple files.

        Request body:
        {
            "file_ids": [123, 124, 125],
            "param": "Param1"
        }
        """
        file_ids = get_param_list(request,'file_ids')
        param, shape_err = guard_param(request)

        if not file_ids:
            return error_response('file_ids_required')

        # 形状闸必须排在 `_load_files_from_request` **之前**：本端点的 param 过去只在
        # service 里被用到，于是一个列表 param 会把 file_ids 全部解析一遍再 500
        # （`compute_param_trend` 里 `df[param]` → unhashable）。判据是零条 SELECT。
        if shape_err is not None:
            return shape_err

        if not param:
            return error_response('param_required')

        # Load all files
        file_data_list = _load_files_from_request(request, file_ids)

        if not file_data_list:
            return error_response('no_valid_files')

        result = compute_param_trend(file_data_list, param)

        return Response(clean_data(result))
