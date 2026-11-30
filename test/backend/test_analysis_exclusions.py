"""T1：统一排除规则的解析、校验与请求级行过滤。"""
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings.unit')

import django  # noqa: E402

django.setup()

import types  # noqa: E402
from unittest import mock  # noqa: E402

import pandas as pd  # noqa: E402
from django.test import SimpleTestCase  # noqa: E402
from rest_framework.parsers import JSONParser  # noqa: E402
from rest_framework.request import Request  # noqa: E402
from rest_framework.test import APIRequestFactory, force_authenticate  # noqa: E402

from apps.analysis import test_support  # noqa: E402
from apps.analysis.services.data_services.exclusions import (  # noqa: E402
    exclusions_cache_key,
    parse_exclusions,
)
from apps.analysis.test_support import fake_datafile  # noqa: E402
from apps.analysis.views import AnalysisViewSet  # noqa: E402
from apps.analysis.views._helpers import parse_and_apply_exclusions  # noqa: E402
from apps.analysis.views.statistics_views import StatisticsViewSet  # noqa: E402


def _frame():
    return pd.DataFrame({
        'Serial_No': [1, 2, 3, 4],
        'Site_No': ['1', '1', '2', '2'],
        'A': [1.0, 10.0, 2.0, 11.0],
        'SW_Bin': [1, 99, 1, 99],
    })


def _limit_meta():
    return {'format': 'CTA8290D', 'mins': {'A': '2'}, 'maxs': {'A': '10'}}


def _request(payload):
    # 直接调 helper 而非走视图时，工厂返回的是裸 WSGIRequest（没有 .data），
    # 裸 Request 又没有配置 parsers；get_param 读 request.data，故两者都要补。
    django_request = APIRequestFactory().post('/x', payload, format='json')
    return Request(django_request, parsers=[JSONParser()])


class ParseExclusionsTests(SimpleTestCase):
    def test_none_and_empty_list_are_noop(self):
        for raw in (None, '', []):
            rules, mask, err = parse_exclusions(raw, _frame())
            self.assertEqual(rules, [])
            self.assertIsNone(mask)
            self.assertIsNone(err)

    def test_value_range_is_inclusive_and_accepts_open_side(self):
        rules, mask, err = parse_exclusions(
            [{'kind': 'value_range', 'param': 'A', 'lo': 2.0, 'hi': 10.0}], _frame())
        self.assertIsNone(err)
        self.assertEqual(mask.tolist(), [False, True, True, False])
        _, mask_open, _ = parse_exclusions(
            [{'kind': 'value_range', 'param': 'A', 'lo': 10.0, 'hi': None}], _frame())
        self.assertEqual(mask_open.tolist(), [False, True, False, True])

    def test_serials_numeric_and_string_columns(self):
        df = _frame()
        _, mask, err = parse_exclusions([{'kind': 'serials', 'serials': [2, 4]}], df)
        self.assertIsNone(err)
        self.assertEqual(mask.tolist(), [False, True, False, True])
        df['Serial_No'] = ['S1', 'S2', 'S3', 'S4']
        _, mask_s, err = parse_exclusions(
            [{'kind': 'serials', 'serials': ['S2', 'S4'], 'serial_col': 'Serial_No'}], df)
        self.assertIsNone(err)
        self.assertEqual(mask_s.tolist(), [False, True, False, True])

    def test_rules_are_union(self):
        rules, mask, err = parse_exclusions([
            {'kind': 'serials', 'serials': [2]},
            {'kind': 'value_range', 'param': 'A', 'lo': 2.0, 'hi': 10.0},
        ], _frame())
        self.assertIsNone(err)
        self.assertEqual(len(rules), 2)
        self.assertEqual(mask.tolist(), [False, True, True, False])

    def test_json_string_request_form(self):
        _, mask, err = parse_exclusions(
            '[{"kind":"serials","serials":[3]}]', _frame())
        self.assertIsNone(err)
        self.assertEqual(mask.tolist(), [False, False, True, False])

    def test_invalid_forms_all_return_invalid_exclusions(self):
        bad = [
            {'kind': 'magic'},
            [1, 2],
            [{'kind': 'serials', 'serials': []}],
            [{'kind': 'serials', 'serials': [True]}],
            [{'kind': 'serials', 'serials': [float('inf')]}],
            [{'kind': 'serials', 'serials': [1], 'serial_col': 5}],
            [{'kind': 'value_range', 'param': 'NOPE', 'lo': 1, 'hi': 2}],
            [{'kind': 'value_range', 'param': 'A', 'lo': None, 'hi': None}],
            [{'kind': 'value_range', 'param': 'A', 'lo': 3, 'hi': 1}],
            [{'kind': 'value_range', 'param': 'A', 'lo': float('nan'), 'hi': 1}],
        ]
        for raw in bad:
            _, _, err = parse_exclusions(raw, _frame())
            self.assertIsNotNone(err, raw)
            self.assertEqual(err.status_code, 400)
            self.assertEqual(err.data['code'], 'invalid_exclusions')

    def test_no_serial_column_is_invalid(self):
        _, _, err = parse_exclusions(
            [{'kind': 'serials', 'serials': [1]}],
            _frame().drop(columns=['Serial_No']))
        self.assertEqual(err.data['code'], 'invalid_exclusions')

    def test_supplied_serial_col_absent_from_file_is_invalid(self):
        # 显式给出 serial_col 但文件没有该列时不能回落到自动检测，必须 400。
        _, _, err = parse_exclusions(
            [{'kind': 'serials', 'serials': [1], 'serial_col': 'NoSuchCol'}], _frame())
        self.assertIsNotNone(err)
        self.assertEqual(err.status_code, 400)
        self.assertEqual(err.data['code'], 'invalid_exclusions')

    def test_rule_cap_and_total_serial_cap(self):
        too_many = [{'kind': 'value_range', 'param': 'A', 'lo': 1, 'hi': 2}] * 51
        _, _, err = parse_exclusions(too_many, _frame())
        self.assertEqual(err.data['code'], 'invalid_exclusions')
        huge = [{'kind': 'serials', 'serials': list(range(100001))}]
        _, _, err = parse_exclusions(huge, _frame())
        self.assertEqual(err.data['code'], 'invalid_exclusions')

    def test_limit_fail_is_strict_and_never_excludes_equal_limits(self):
        # A = [1, 10, 2, 11]，Min=2、Max=10：等于限值的 10 / 2 都不是 fail。
        expected = {
            'below': [True, False, False, False],
            'above': [False, False, False, True],
            'any': [True, False, False, True],
        }
        for side, want in expected.items():
            rules, mask, err = parse_exclusions(
                [{'kind': 'limit_fail', 'param': 'A', 'side': side}],
                _frame(), _limit_meta())
            self.assertIsNone(err, side)
            self.assertEqual(mask.tolist(), want, side)
            self.assertEqual(rules[0], {'kind': 'limit_fail', 'param': 'A', 'side': side})

    def test_limit_fail_rejects_missing_limits_side_and_bad_param(self):
        bad = [
            [{'kind': 'limit_fail', 'param': 'A', 'side': 'both'}],
            [{'kind': 'limit_fail', 'param': 'NOPE', 'side': 'any'}],
            [{'kind': 'limit_fail', 'param': 'A', 'side': 'below'}],
        ]
        metas = [_limit_meta(), _limit_meta(),
                 {'format': 'CTA8290D', 'mins': {'A': ''}, 'maxs': {'A': '10'}}]
        for raw, meta in zip(bad, metas):
            _, _, err = parse_exclusions(raw, _frame(), meta)
            self.assertIsNotNone(err, raw)
            self.assertEqual(err.status_code, 400)
            self.assertEqual(err.data['code'], 'invalid_exclusions')

    def test_limit_fail_cache_key_includes_side(self):
        below = [{'kind': 'limit_fail', 'param': 'A', 'side': 'below'}]
        above = [{'kind': 'limit_fail', 'param': 'A', 'side': 'above'}]
        self.assertNotEqual(exclusions_cache_key(below), exclusions_cache_key(above))
        self.assertEqual(
            exclusions_cache_key(below),
            exclusions_cache_key([dict(below[0])]))

    def test_cache_key_is_order_insensitive_but_type_sensitive(self):
        a = [{'kind': 'serials', 'serials': [2, 1]}]
        b = [{'kind': 'serials', 'serials': [1, 2]}]
        c = [{'kind': 'serials', 'serials': ['1', '2']}]
        self.assertEqual(exclusions_cache_key(a), exclusions_cache_key(b))
        self.assertEqual(
            exclusions_cache_key([{'kind': 'serials', 'serials': [1, 1, 2]}]),
            exclusions_cache_key([{'kind': 'serials', 'serials': [1, 2]}]))
        self.assertNotEqual(exclusions_cache_key(a), exclusions_cache_key(c))
        d = [
            {'kind': 'value_range', 'param': 'A', 'lo': 1.0, 'hi': 2.0},
            {'kind': 'serials', 'serials': [3]},
        ]
        e = list(reversed(d))
        self.assertEqual(exclusions_cache_key(d), exclusions_cache_key(e))


class ApplyExclusionsHelperTests(SimpleTestCase):
    def test_no_rules_returns_same_frame_and_zero(self):
        df = _frame()
        out, count, rules, err = parse_and_apply_exclusions(_request({}), df)
        self.assertIs(out, df)
        self.assertEqual(count, 0)
        self.assertEqual(rules, [])
        self.assertIsNone(err)

    def test_filters_and_counts(self):
        out, count, rules, err = parse_and_apply_exclusions(
            _request({'exclusions': [{'kind': 'serials', 'serials': [2, 4]}]}), _frame())
        self.assertIsNone(err)
        self.assertEqual(count, 2)
        self.assertEqual(out['Serial_No'].tolist(), [1, 3])
        self.assertEqual(len(rules), 1)

    def test_limit_fail_helper_receives_metadata(self):
        out, count, rules, err = parse_and_apply_exclusions(
            _request({'exclusions': [
                {'kind': 'limit_fail', 'param': 'A', 'side': 'any'}
            ]}), _frame(), _limit_meta())
        self.assertIsNone(err)
        self.assertEqual(count, 2)
        self.assertEqual(out['Serial_No'].tolist(), [2, 3])
        self.assertEqual(rules[0]['side'], 'any')

    def test_all_rows_excluded_is_structured_400(self):
        out, count, rules, err = parse_and_apply_exclusions(
            _request({'exclusions': [
                {'kind': 'value_range', 'param': 'A', 'lo': 0.0, 'hi': None}
            ]}), _frame())
        self.assertIsNone(out)
        self.assertEqual(count, 4)
        self.assertEqual(len(rules), 1)
        self.assertEqual(err.status_code, 400)
        self.assertEqual(err.data['code'], 'empty_exclusions')


# ───────────────────────── 端点接线矩阵（Task 4） ─────────────────────────

def _endpoint_frame():
    # serial 2 与 serial 4 同时是 fail 行（SW_Bin=99 且 A 超上限）：排除任一后
    # 各端点的计数/均值必须一起变，才能证明排除真的先行于统计派生。
    return pd.DataFrame({
        'Serial_No': [1, 2, 3, 4],
        'Site_No': ['1', '1', '2', '2'],
        'SW_Bin': [1, 99, 1, 99],
        'A': [1.0, 10.0, 2.0, 11.0],
    })


def _endpoint_md():
    return {
        'format': 'CTA8290D',
        'units': {'A': 'V'},
        'mins': {'A': '0'},
        'maxs': {'A': '2'},
    }


def _fake_user():
    return types.SimpleNamespace(
        pk=1, is_authenticated=True, is_active=True, is_anonymous=False,
        is_staff=False, is_superuser=False, settings=None,
    )


def _post(viewset, action, payload):
    request = APIRequestFactory().post('/api/v1/x/', payload, format='json')
    force_authenticate(request, user=_fake_user())
    response = viewset.as_view({'post': action})(request)
    response.render()
    return response


class EndpointExclusionWiringTests(SimpleTestCase):
    """serial_distribution / qqplot / cpk / boxplot / site_stats 的排除接线。

    五个端点各挑一个随 exclusions 变化的既有字段做判据（形状已核实的那个），
    不新增响应键；排除 1 行后「4 → 3」是统一的形状信号。
    """

    def setUp(self):
        self.df = _endpoint_frame()
        self.md = _endpoint_md()
        self.restore = test_support.patch_df_loader(
            self.df, fake_datafile(), self.md)
        self.addCleanup(self.restore)

    def _excl(self):
        return [{'kind': 'serials', 'serials': [2]}]

    def test_serial_distribution(self):
        base = {'file_id': 1, 'param': 'A', 'chart_config': []}
        a = _post(AnalysisViewSet, 'serial_distribution', base)
        b = _post(AnalysisViewSet, 'serial_distribution',
                  {**base, 'exclusions': self._excl()})
        self.assertEqual(a.status_code, 200, a.content)
        self.assertEqual(b.status_code, 200, b.content)
        self.assertEqual(a.data['pass_count'] + a.data['fail_count'], 4)
        self.assertEqual(b.data['pass_count'] + b.data['fail_count'], 3)

    def test_qqplot(self):
        base = {'file_id': 1, 'param': 'A'}
        a = _post(AnalysisViewSet, 'qqplot', base)
        b = _post(AnalysisViewSet, 'qqplot',
                  {**base, 'exclusions': self._excl()})
        self.assertEqual(a.status_code, 200, a.content)
        self.assertEqual(b.status_code, 200, b.content)
        self.assertEqual(a.data['n'], 4)
        self.assertEqual(b.data['n'], 3)

    def test_cpk_mean_changes(self):
        base = {'file_id': 1, 'params': ['A']}
        a = _post(AnalysisViewSet, 'cpk', base)
        b = _post(AnalysisViewSet, 'cpk',
                  {**base, 'exclusions': self._excl()})
        self.assertEqual(a.status_code, 200, a.content)
        self.assertEqual(b.status_code, 200, b.content)
        self.assertAlmostEqual(a.data['results']['A']['mean'], 6.0, places=6)
        self.assertAlmostEqual(
            b.data['results']['A']['mean'], 4.666667, places=6)

    def test_boxplot(self):
        base = {'file_id': 1, 'params': ['A']}
        a = _post(StatisticsViewSet, 'boxplot', base)
        b = _post(StatisticsViewSet, 'boxplot',
                  {**base, 'exclusions': self._excl()})
        self.assertEqual(a.status_code, 200, a.content)
        self.assertEqual(b.status_code, 200, b.content)
        self.assertEqual(a.data['results']['A']['overall']['count'], 4)
        self.assertEqual(b.data['results']['A']['overall']['count'], 3)

    def test_site_stats(self):
        base = {'file_id': 1, 'param': 'A'}
        a = _post(StatisticsViewSet, 'site_stats', base)
        b = _post(StatisticsViewSet, 'site_stats',
                  {**base, 'exclusions': self._excl()})
        self.assertEqual(a.status_code, 200, a.content)
        self.assertEqual(b.status_code, 200, b.content)
        self.assertEqual(a.data['site_data'][-1]['TotalNum'], 4)
        self.assertEqual(b.data['site_data'][-1]['TotalNum'], 3)

    def test_fully_excluding_rule_returns_empty_exclusions_before_compute(self):
        """全排除 ⇒ 400 empty_exclusions，且统计计算一次都不进入。

        接线必须排在参数校验/派生之前：只断言状态码无法区分「先算了再报错」，
        故用 compute 函数的调用次数做判据。
        """
        payload = {
            'file_id': 1, 'param': 'A', 'chart_config': [],
            # A ∈ [0, +∞) 覆盖全部 4 行
            'exclusions': [
                {'kind': 'value_range', 'param': 'A', 'lo': 0.0, 'hi': None}],
        }
        with mock.patch(
                'apps.analysis.views.param_actions.'
                'compute_serial_distribution_data') as compute:
            resp = _post(AnalysisViewSet, 'serial_distribution', payload)
        self.assertEqual(resp.status_code, 400, resp.content)
        self.assertEqual(resp.data['code'], 'empty_exclusions')
        compute.assert_not_called()

    def test_histogram_without_exclusions_shares_empty_low_cpk_key(self):
        """无排除规则 ⇒ 低 CPK 缓存键必须是空串。

        空规则若折成 ``exclusions_cache_key([])``（即 ``'[]'``），同一只文件在
        multi_lot 等原始帧端点（默认 ``''``）与 histogram 各算一遍、各存一条 ——
        「未排除」只有一种含义，键也必须只有一种写法。
        """
        base = {'file_id': 1, 'only_low_cpk': True}
        with mock.patch(
                'apps.analysis.views.analysis_views._cached_low_cpk_items',
                return_value=set()) as spy:
            a = _post(AnalysisViewSet, 'histogram', base)
            b = _post(AnalysisViewSet, 'histogram',
                      {**base, 'exclusions': self._excl()})
        self.assertEqual(a.status_code, 200, a.content)
        self.assertEqual(b.status_code, 200, b.content)
        self.assertEqual(spy.call_count, 2)
        self.assertEqual(spy.call_args_list[0].kwargs['exclusions_key'], '')
        self.assertEqual(
            spy.call_args_list[1].kwargs['exclusions_key'],
            exclusions_cache_key([{'kind': 'serials', 'serials': [2]}]))


# ─────────── S11：超大整数与边界类型契约（Task ANALYSIS-6） ───────────

BOUND_MSG = 'value_range 边界必须是有限数或 null'
SERIAL_OVERFLOW_MSG = 'serials 整数超出可计算范围'


class ExclusionBoundTypeBoundaryTests(SimpleTestCase):
    """value_range / serials 校验器对「一切非可计算数形状」必须给出显式 400。

    断言三件套（status / code / message）全查：只断 code 证明不了「哪道守卫拦的」，
    message 才是守卫身份 —— 2026-11-15 教训：判据只钉外层形状时，别的防线恰好
    兜住也算绿（另见 R3②：直连 API 绕过前端，类型边界不能指望调用方净化）。
    """

    def _assert_rejected(self, raw, message):
        _, _, err = parse_exclusions(raw, _frame())
        self.assertIsNotNone(err, raw)
        self.assertEqual(err.status_code, 400)
        self.assertEqual(err.data['code'], 'invalid_exclusions')
        self.assertEqual(err.data['message'], message)

    def test_huge_int_bound_is_400_not_overflow(self):
        # math.isfinite(10**1000) 自身抛 OverflowError（int too large to convert
        # to float）：守卫必须先转换、把转换异常吞成 400，而不是让它穿到端点变 500。
        self._assert_rejected(
            [{'kind': 'value_range', 'param': 'A', 'lo': 10**1000, 'hi': None}],
            BOUND_MSG)
        self._assert_rejected(
            [{'kind': 'value_range', 'param': 'A', 'lo': None, 'hi': -(10**1000)}],
            BOUND_MSG)

    def test_non_numeric_bound_types_are_400(self):
        # bool：isinstance(True, int) 且 math.isfinite(True) 为真 —— 显式 bool 闸
        # 是唯一防线；数字字符串不许隐式转数（'5' 不是 5，契约在排除语义里）。
        self._assert_rejected(
            [{'kind': 'value_range', 'param': 'A', 'lo': True, 'hi': 5}], BOUND_MSG)
        self._assert_rejected(
            [{'kind': 'value_range', 'param': 'A', 'lo': '5', 'hi': None}], BOUND_MSG)
        self._assert_rejected(
            [{'kind': 'value_range', 'param': 'A', 'lo': None, 'hi': [5]}], BOUND_MSG)

    def test_non_finite_float_bound_is_400(self):
        # 1e400 字面量经 Python/JSON 解析即 inf；nan 同闸 —— 都钉既有回归。
        self._assert_rejected(
            [{'kind': 'value_range', 'param': 'A', 'lo': 1e400, 'hi': None}],
            BOUND_MSG)
        self._assert_rejected(
            [{'kind': 'value_range', 'param': 'A', 'lo': None, 'hi': float('nan')}],
            BOUND_MSG)

    def test_legal_bound_boundary_keeps_working(self):
        # None=开口侧；float 可表示的超大 int（10**308）转换后照常进计算；
        # 最大有限 float 放行 —— 闸只拦「不可表示/非有限」，不是拦「数值大」。
        rules, _, err = parse_exclusions(
            [{'kind': 'value_range', 'param': 'A', 'lo': 10**308, 'hi': None}],
            _frame())
        self.assertIsNone(err)
        self.assertEqual(rules[0]['lo'], float(10**308))
        _, _, err = parse_exclusions(
            [{'kind': 'value_range', 'param': 'A', 'lo': -1.7976931348623157e308,
              'hi': None}], _frame())
        self.assertIsNone(err)
        _, mask, err = parse_exclusions(
            [{'kind': 'value_range', 'param': 'A', 'lo': None, 'hi': 10.0}], _frame())
        self.assertIsNone(err)
        # 闭区间上界：A=[1,10,2,11] 中 10 也被排除（等于限值不算越界）
        self.assertEqual(mask.tolist(), [True, True, True, False])

    def test_huge_int_serial_is_400_not_overflow(self):
        # 修复前的第二条 500 通路：整型在 serials 校验里绕过 isfinite 检查（47 行只查
        # float），随后 _serials_mask 的 pd.to_numeric(errors='coerce') 对不可表示的
        # int 仍抛 OverflowError 而不是 coerce 成 NaN（2026-11-30 本机实测）。
        self._assert_rejected(
            [{'kind': 'serials', 'serials': [10**1000]}], SERIAL_OVERFLOW_MSG)
        self._assert_rejected(
            [{'kind': 'serials', 'serials': [3, -(10**1000)]}], SERIAL_OVERFLOW_MSG)

    def test_representable_int_serial_still_accepted(self):
        # 10**300 可表示为 float：维持原契约（进校验；匹配不到任何行是正常语义，
        # 不是溢出守卫该管的事）。
        _, _, err = parse_exclusions(
            [{'kind': 'serials', 'serials': [10**300]}], _frame())
        self.assertIsNone(err)


class EndpointHugeIntExclusionTests(SimpleTestCase):
    """走真实 viewset 的端点判据：crafted 超大整数规则落 400 invalid_exclusions。

    修复前 OverflowError 穿透视图、由全局处理器转 500 internal_error —— 状态码
    本身就是 bug 的签名；message 再钉是哪道守卫拦的（与 500 处理器、empty_exclusions
    闸、JSON 形状闸区分开）。
    """

    def setUp(self):
        self.restore = test_support.patch_df_loader(
            _endpoint_frame(), fake_datafile(), _endpoint_md())
        self.addCleanup(self.restore)

    def test_histogram_huge_int_bound_returns_400(self):
        resp = _post(AnalysisViewSet, 'histogram', {
            'file_id': 1, 'params': ['A'],
            'exclusions': [
                {'kind': 'value_range', 'param': 'A', 'lo': 10**1000, 'hi': None}],
        })
        self.assertEqual(resp.status_code, 400, resp.content)
        self.assertEqual(resp.data['code'], 'invalid_exclusions')
        self.assertEqual(resp.data['message'], BOUND_MSG)

    def test_histogram_huge_int_serial_returns_400(self):
        resp = _post(AnalysisViewSet, 'histogram', {
            'file_id': 1, 'params': ['A'],
            'exclusions': [{'kind': 'serials', 'serials': [10**1000]}],
        })
        self.assertEqual(resp.status_code, 400, resp.content)
        self.assertEqual(resp.data['code'], 'invalid_exclusions')
        self.assertEqual(resp.data['message'], SERIAL_OVERFLOW_MSG)

    def test_histogram_get_query_string_path_same_guard(self):
        # 排除规则也能从 GET query string 进来（get_param → _as_rule_list 对字符串
        # 做 json.loads，大整数字面量解析后仍是 int）：两条通路共用同一校验器。
        request = APIRequestFactory().get('/api/v1/analysis/histogram/', {
            'file_id': '1', 'params': 'A',
            'exclusions': json.dumps(
                [{'kind': 'value_range', 'param': 'A', 'lo': 10**1000, 'hi': None}]),
        })
        force_authenticate(request, user=_fake_user())
        resp = AnalysisViewSet.as_view({'get': 'histogram'})(request)
        resp.render()
        self.assertEqual(resp.status_code, 400, resp.content)
        self.assertEqual(resp.data['code'], 'invalid_exclusions')
        self.assertEqual(resp.data['message'], BOUND_MSG)


class SiteStatsOnlyItemFailWiringTests(SimpleTestCase):
    """site_stats 的「仅此项 Fail」：资格按排除后的全帧判定，缓存缺数据才现算。"""

    def setUp(self):
        # serial 2 只坏 Bin（SW_Bin=99）且 A 在限内 ⇒ 不算「到达测试项」，
        # 资格掩码必须把它从 SITE 表剔除（4 → 3）。
        self.df = pd.DataFrame({
            'Serial_No': [1, 2, 3, 4],
            'Site_No': ['1', '1', '2', '2'],
            'SW_Bin': [1, 99, 1, 1],
            'A': [1.0, 1.5, 2.0, 0.5],
        })
        self.md = _endpoint_md()
        self.restore = test_support.patch_df_loader(
            self.df, fake_datafile(), self.md)
        self.addCleanup(self.restore)

    def test_only_item_fail_falls_back_to_detect_when_cache_missing(self):
        base = {'file_id': 1, 'param': 'A'}
        with mock.patch(
                'apps.analysis.views.statistics_views.get_cached_fail_data',
                return_value=(None, None, None, None)) as spy:
            a = _post(StatisticsViewSet, 'site_stats', base)
            b = _post(StatisticsViewSet, 'site_stats',
                      {**base, 'site_only_item_fail': True})
        self.assertEqual(a.status_code, 200, a.content)
        self.assertEqual(b.status_code, 200, b.content)
        self.assertEqual(spy.call_count, 1, '未开开关的请求不该读 fail 缓存')
        self.assertEqual(a.data['site_data'][-1]['TotalNum'], 4)
        # 原表不变；仅此项 Fail 走第二份数组
        self.assertEqual(b.data['site_data'][-1]['TotalNum'], 4)
        self.assertEqual(
            b.data['site_data_only_item_fail'][-1]['TotalNum'], 3)

    def test_exclusion_then_eligible_mask_both_narrow_site_table(self):
        """排除先收窄帧，「仅此项 Fail」再按排除后的帧叠资格掩码。

        夹具：serial 2 只坏 Bin（不合格），serial 3/4 全绿（合格）。排除 serial 1
        后剩 2/3/4 —— 只开排除是 3、只开开关是 3，两者同时才是 2，唯一区分
        「帧收窄」与「掩码」各自生效。响应里没有直方图统计卡键。
        """
        base = {'file_id': 1, 'param': 'A'}
        with mock.patch(
                'apps.analysis.views.statistics_views.get_cached_fail_data',
                return_value=(None, None, None, None)):
            resp = _post(StatisticsViewSet, 'site_stats', {
                **base,
                'exclusions': [{'kind': 'serials', 'serials': [1]}],
                'site_only_item_fail': True,
            })
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual(
            set(resp.data.keys()),
            {'param', 'site_data', 'site_data_only_item_fail'})
        # 原表只吃排除；「仅此项」再叠资格掩码 ⇒ 2 行
        self.assertEqual(resp.data['site_data'][-1]['TotalNum'], 3)
        rows = resp.data['site_data_only_item_fail']
        self.assertEqual([r['Site'] for r in rows], ['Site2', 'ALL Site'])
        self.assertEqual([r['TotalNum'] for r in rows], [2, 2])
