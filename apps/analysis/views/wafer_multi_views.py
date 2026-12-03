"""晶圆图多图 / 多文件合并 action（从 analysis_views 拆出，保 600 行闸）。

并排 = 每片各算一张图（各自去重、各画各的轴名）；合并 = 按 ``created_at`` 升序拼接后
一次性算，同一坐标由 ``compute_wafer_map_data`` 内部的 ``dedupe_by_coordinate``
按**拼接后的行序** keep last ⇒ 较晚文件的最新测量胜出（需求 6 的复测口径）。

``param`` 着色只有单图支持：多图请求带 ``param`` 直接 400（先于取文件，坏档不会把
每片都解析一遍），前端那侧隐藏该档。
"""
import pandas as pd
from rest_framework.decorators import action
from rest_framework.response import Response

from apps.analysis.services.data_services.wafer_map import compute_wafer_map_data
from apps.analysis.services.statistics.helpers import get_coord_columns
from apps.common.errors import error_response
from apps.common.params import get_param, get_param_list

from ._helpers import _load_files_from_request, clean_data

MAX_MULTI_WAFER_FILES = 9
ALLOWED_COLOR_BY = {'result', 'bin', 'site'}


class WaferMultiActions:
    @action(detail=False, methods=['post'])
    def wafer_map_multi(self, request):
        file_ids = get_param_list(request, 'file_ids')
        if len(file_ids) < 2:
            return error_response('need_at_least_2_files')
        if len(file_ids) > MAX_MULTI_WAFER_FILES:
            return error_response(
                'too_many_files', f'一次最多 {MAX_MULTI_WAFER_FILES} 片')
        if get_param(request, 'param', ''):
            return error_response(
                'param_not_supported_multi', '多图模式不支持参数着色')
        color_by = get_param(request, 'color_by', 'result')
        if color_by not in ALLOWED_COLOR_BY:
            return error_response('invalid_color_by', 'color_by 必须是 result/bin/site')
        merge = str(request.data.get('merge', '')).lower() in {'1', 'true', 'yes'}

        items = _load_files_from_request(request, file_ids)
        if not items:
            return error_response('file_not_found_or_parse_failed')
        maps, skipped = [], []
        for item in items:
            x_col, y_col = get_coord_columns(item['df'])
            if not x_col or not y_col:
                skipped.append({'file_id': item['file_id'], 'filename': item['filename'],
                                'reason': 'no_coord_columns'})
                continue
            wm = compute_wafer_map_data(
                item['df'], item['metadata'], None, color_by, x_col, y_col)
            maps.append({'file_id': item['file_id'], 'filename': item['filename'],
                         'x_col': x_col, 'y_col': y_col, **wm})

        if not merge:
            if not maps:
                return error_response(
                    'no_coord_columns', '所选文件都不含坐标列（X_COORD/Y_COORD）')
            return Response(clean_data({'mode': 'separate', 'maps': maps,
                                        'skipped': skipped}))

        # 合并只收「两轴都齐」的文件：只有 X 没有 Y 的档在上面的循环里已进 skipped，
        # 这里若只判 x 就会把它放进 usable，``coordinate_axes`` 拿 None 去取列即 500。
        usable = [i for i in items if all(get_coord_columns(i['df']))]
        if not usable:
            return error_response(
                'no_coord_columns', '所选文件都不含坐标列（X_COORD/Y_COORD）')
        cols = {get_coord_columns(i['df']) for i in usable}
        if len(cols) != 1:
            return error_response(
                'coord_columns_mismatch', '合并要求所有文件使用相同的 X/Y 列名')
        x_col, y_col = cols.pop()
        ordered = sorted(usable, key=lambda i: i.get('created_at') or '')
        merged_df = pd.concat([i['df'] for i in ordered], ignore_index=True)
        latest = ordered[-1]
        wm = compute_wafer_map_data(
            merged_df, latest['metadata'], None, color_by, x_col, y_col)
        return Response(clean_data({
            'mode': 'merged',
            'file_ids': [i['file_id'] for i in ordered],
            'files': [{'file_id': i['file_id'], 'filename': i['filename'],
                       'created_at': i.get('created_at') or ''} for i in ordered],
            'map': {'x_col': x_col, 'y_col': y_col, **wm},
            'skipped': skipped,
        }))
