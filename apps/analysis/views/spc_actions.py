from rest_framework.decorators import action
from rest_framework.response import Response

from apps.analysis.services.spc.service import build_capability_payload, build_imr_payload
from apps.analysis.services.statistics import filter_bin1_rows, get_serial_column
from apps.common.errors import error_response
from apps.common.params import get_param
from apps.common.user_settings import get_cpk_thresholds

from ._helpers import (
    _load_df_from_request,
    clean_data,
    get_bool_param,
    parse_and_apply_exclusions,
)


_LOAD_ERROR_MAP = {
    'file_not_found': ('not_found', 404),
    'file_not_found_or_parse_failed': ('not_found', 404),
    'file_id_required': ('validation_error', 400),
    'file_id_invalid': ('validation_error', 400),
}


class SpcActions:
    def _load_spc_frame(self, request):
        df, datafile, metadata, err = _load_df_from_request(request)
        if err:
            code, status = _LOAD_ERROR_MAP.get(err, (err, 400))
            return None, None, None, None, None, error_response(code, status=status)
        df, excluded_count, _rules, excl_err = parse_and_apply_exclusions(request, df, metadata)
        if excl_err is not None:
            return None, None, None, None, None, excl_err
        param = get_param(request, 'param')
        if not isinstance(param, str) or not param.strip():
            return None, None, None, None, None, error_response(
                'validation_error', 'param 必须是非空字符串')
        if param not in df.columns:
            return None, None, None, None, None, error_response(
                'validation_error', 'param 必须对应文件中的列')
        bin1_only = get_bool_param(request, 'bin1_only')
        if bin1_only:
            df = filter_bin1_rows(df, metadata)
        filter_meta = {'excluded_row_count': excluded_count, 'bin1_only': bin1_only}
        return df, datafile, metadata, param, filter_meta, None

    @action(detail=False, methods=['post'], url_path='spc/capability', url_name='spc-capability')
    def spc_capability(self, request):
        df, datafile, metadata, param, filter_meta, err = self._load_spc_frame(request)
        if err is not None:
            return err
        if 'bucket_size' in request.data:
            raw_size = request.data.get('bucket_size')
        else:
            raw_size = request.query_params.get('bucket_size', 100)
        try:
            if isinstance(raw_size, bool):
                raise ValueError
            if isinstance(raw_size, float) and not raw_size.is_integer():
                raise ValueError
            bucket_size = int(raw_size)
        except (TypeError, ValueError):
            return error_response('validation_error', 'bucket_size 必须是 20–1000 的整数')
        if not 20 <= bucket_size <= 1000:
            return error_response('validation_error', 'bucket_size 必须是 20–1000 的整数')
        payload = build_capability_payload(
            df, datafile, metadata, param, bucket_size,
            get_cpk_thresholds(request.user), get_serial_column(df),
        )
        payload['excluded_row_count'] = filter_meta['excluded_row_count']
        payload['meta']['bin1_only'] = filter_meta['bin1_only']
        if not payload['meta']['spec_valid']:
            return error_response('no_valid_spec', '当前参数缺少有效双边规格限', status=422)
        if payload['summary']['valid_values'] == 0:
            return error_response('no_valid_values', '当前参数没有有限数值', status=422)
        return Response(clean_data(payload))

    @action(detail=False, methods=['post'], url_path='spc/imr', url_name='spc-imr')
    def spc_imr(self, request):
        df, datafile, metadata, param, filter_meta, err = self._load_spc_frame(request)
        if err is not None:
            return err
        payload = build_imr_payload(df, datafile, param)
        payload['excluded_row_count'] = filter_meta['excluded_row_count']
        payload['bin1_only'] = filter_meta['bin1_only']
        if payload['sampling']['total_points'] == 0:
            return error_response('no_valid_values', '当前参数没有有限数值', status=422)
        if payload['insufficient_data']:
            return error_response('insufficient_data', '有效单值不足 20 个，无法计算稳定控制限', status=422)
        return Response(clean_data(payload))
