"""单文件相关性散点端点。

从 ``analysis_views.py`` 拆出：该文件已到 600 行上限，PRD-02 的口径对齐
需要在这里加「先按 die 去重、再算低 CPK」的筛选链。
"""

from rest_framework.decorators import action
from rest_framework.response import Response

from apps.analysis.services.data_services import compute_correlation_scatter
from apps.analysis.services.statistics import (
    calculate_fail_test_item_statistics,
    filter_bin1_rows,
    filter_test_items,
)
from apps.analysis.services.statistics.helpers import dedupe_by_coordinate
from apps.common.errors import error_response
from apps.common.params import get_param

from ._helpers import (
    _load_df_from_request,
    _sanitize_numeric_params,
    cached_low_cpk_items,
    clean_data,
    get_cpk_b_threshold,
    parse_filter_flags,
)


class CorrelationScatterActions:
    @action(detail=False, methods=['get', 'post'])
    def correlation(self, request):
        """Return raw data for two selected parameters, organized by Site for scatter plot."""
        df, datafile, metadata, err = _load_df_from_request(request)
        if err:
            return error_response(err)

        param_x = get_param(request, 'param_x')
        param_y = get_param(request, 'param_y')
        # 类型守卫必须在 `in df.columns` **之前**（S10）：list/dict 走到那一步会抛
        # ``TypeError: unhashable type`` → 500；int/bool 则会穿到下一分支报
        # ``param_not_found``——同一类「参数形状不对」的失败两套码（lessons R3①②）。
        # 写法与 ``services/data_services/exclusions.py``、``views/spc_actions.py``
        # 的 ``isinstance(param, str)`` 同形；机器码沿用既有那一个（前端
        # ``utils/error.ts`` 已映射 ``param_x_and_param_y_required``，改名等于改契约）。
        if (not isinstance(param_x, str) or not isinstance(param_y, str)
                or not param_x or not param_y):
            return error_response('param_x_and_param_y_required')

        if param_x not in df.columns or param_y not in df.columns:
            return error_response('param_not_found')

        flags = parse_filter_flags(request)
        cpk_threshold = get_cpk_b_threshold(request.user)
        iqr_multiplier = flags['iqr_multiplier']

        # 去重先于 only-fail / low-CPK / bin1 等用户筛选：与 correlation_matrix
        # 同一份 die 口径（2026-11-28，PRD-02）。服务层还会再调一次
        # dedupe_by_coordinate，对已经是 die 帧的输入是幂等的。
        df, dedupe = dedupe_by_coordinate(df)

        fail_items = None
        if flags['only_fail_test_item']:
            fail_items = set(calculate_fail_test_item_statistics(
                df, metadata, columns=[param_x, param_y]).keys())
        low_cpk_items = None
        if flags['only_low_cpk']:
            # 与相关矩阵同键：同一 datafile+阈值下 raw 帧与 coord-dedupe 帧
            # 的集合不同，frame_key 漏传会随 tab 顺序互相污染。
            low_cpk_items = cached_low_cpk_items(
                datafile, df, metadata,
                cpk_threshold, iqr_multiplier, flags['data_only_bin1'],
                cpk_filtered=flags['cpk_filtered'],
                frame_key='coord-dedupe')
        if flags['data_only_bin1']:
            df = filter_bin1_rows(df, metadata)

        if len(_sanitize_numeric_params(df, [param_x, param_y])) < 2:
            return error_response(
                'no_valid_params', '请求的参数不是有效数值列，请重新选择参数',
                requested=[param_x, param_y])
        keep = filter_test_items(
            df, metadata, [param_x, param_y],
            ignore_no_test_value=flags['ignore_no_test_value'],
            only_fail_test_item=flags['only_fail_test_item'],
            only_low_cpk=flags['only_low_cpk'],
            cpk_threshold=cpk_threshold,
            fail_items=fail_items,
            iqr_multiplier=iqr_multiplier,
            low_cpk_items=low_cpk_items,
            cpk_filtered=flags['cpk_filtered'],
        )
        if len(keep) < 2:
            return error_response(
                'no_valid_params',
                '参数在当前数据筛选下无效（如非 Fail 测试项），请调整筛选或参数')

        result = compute_correlation_scatter(
            df, param_x, param_y, metadata, iqr_multiplier=iqr_multiplier)
        # 服务层对已去重帧再算一次，其 dedupe 恒为 applied=False；用视图层
        # 的那一份，前端「重测已去重 N 条」提示才是真实值。
        result['dedupe'] = dedupe
        return Response(clean_data(result))
