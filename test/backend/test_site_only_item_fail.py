"""T1：SITE 仅此项 Fail 只改 SITE 表，不改直方图/统计卡。"""
import os
import sys
from unittest.mock import patch

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings.unit')

import django  # noqa: E402

django.setup()

import numpy as np  # noqa: E402
import pandas as pd  # noqa: E402
from django.test import SimpleTestCase  # noqa: E402
from rest_framework.test import APIRequestFactory, force_authenticate  # noqa: E402

from apps.analysis import test_support  # noqa: E402
from apps.analysis.services.data_services.histogram import compute_histogram_stats  # noqa: E402
from apps.analysis.services.statistics import (  # noqa: E402
    build_only_item_fail_mask,
    detect_fail_data,
    limits,
)
from apps.analysis.services.statistics.helpers import (  # noqa: E402
    dedupe_by_coordinate)
from apps.analysis.test_support import fake_datafile  # noqa: E402
from apps.analysis.views import AnalysisViewSet  # noqa: E402
from apps.analysis.views.statistics_views import StatisticsViewSet  # noqa: E402


def _frame():
    return pd.DataFrame({
        'Serial_No': [1, 2, 3, 4],
        'Site_No': ['1', '1', '2', '2'],
        'SW_Bin': [99, 99, 1, 99],
        'A': [3.0, 1.0, 1.0, 1.0],
        'B': [1.0, 3.0, 1.0, 3.0],
    })


def _md():
    return {
        'format': 'CTA8290D',
        'units': {'A': 'V', 'B': 'V'},
        'mins': {'A': '0', 'B': '0'},
        'maxs': {'A': '2', 'B': '2'},
    }


def _fake_user():
    import types
    return types.SimpleNamespace(
        pk=1, is_authenticated=True, is_active=True, is_anonymous=False,
        is_staff=False, is_superuser=False, settings=None,
    )


class SiteOnlyItemFailServiceTests(SimpleTestCase):
    def test_mask_changes_only_site_totals(self):
        df = _frame()
        all_stats = compute_histogram_stats(
            df, _md(), 'B', 'Site_No', include_kde=False, degraded=[])
        mask = build_only_item_fail_mask(df, _md(), 'B')
        only_stats = compute_histogram_stats(
            df, _md(), 'B', 'Site_No', include_kde=False, degraded=[],
            site_only_item_fail_mask=mask)
        self.assertEqual(all_stats['total_count'], 4)
        self.assertEqual(only_stats['total_count'], 4)
        self.assertIsNone(all_stats['site_stats_only_item_fail'])
        # 原表口径不变；第二份数组才是「仅此项 Fail」
        self.assertEqual(all_stats['site_stats'][-1]['TotalNum'], 4)
        self.assertEqual(only_stats['site_stats'][-1]['TotalNum'], 4)
        self.assertEqual(
            only_stats['site_stats_only_item_fail'][-1]['TotalNum'], 3)
        self.assertEqual(
            only_stats['site_stats_only_item_fail'][-1]['FailCountNum'], 2)
        # 统计卡值仍来自全帧
        self.assertEqual(all_stats['mean'], only_stats['mean'])
        self.assertEqual(all_stats['cpk'], only_stats['cpk'])

    def test_all_false_mask_empties_site_table_only(self):
        """资格掩码全 False ⇒ 第二份 SITE 数组为空（[]），原表/统计卡仍来自全帧。"""
        df = _frame()
        baseline = compute_histogram_stats(
            df, _md(), 'B', 'Site_No', include_kde=False, degraded=[])
        empty_mask = pd.Series(False, index=df.index)
        masked = compute_histogram_stats(
            df, _md(), 'B', 'Site_No', include_kde=False, degraded=[],
            site_only_item_fail_mask=empty_mask)
        self.assertEqual(masked['site_stats_only_item_fail'], [])
        self.assertEqual(
            masked['site_stats'][-1]['TotalNum'],
            baseline['site_stats'][-1]['TotalNum'])
        self.assertEqual(masked['total_count'], baseline['total_count'])
        self.assertEqual(masked['total_count'], 4)
        self.assertEqual(masked['mean'], baseline['mean'])
        self.assertEqual(masked['cpk'], baseline['cpk'])


class SiteOnlyItemFailViewTests(SimpleTestCase):
    def _post(self, payload):
        df = _frame()
        md = _md()
        restore = test_support.patch_df_loader(df, fake_datafile(), md)
        try:
            fail_indices, _cols, fail_cells = detect_fail_data(df, md)
            with patch(
                'apps.analysis.views.analysis_views.get_cached_fail_data',
                return_value=(fail_indices, [], fail_cells, {}),
            ):
                request = APIRequestFactory().post(
                    '/api/v1/analysis/histogram/', payload, format='json')
                force_authenticate(request, user=_fake_user())
                response = AnalysisViewSet.as_view({'post': 'histogram'})(request)
                response.render()
                return response
        finally:
            restore()

    def test_flag_changes_site_only(self):
        base = {'file_id': 1, 'params': ['B']}
        baseline = self._post(base)
        only = self._post({**base, 'site_only_item_fail': True})
        self.assertEqual(baseline.status_code, 200, baseline.content)
        self.assertEqual(only.status_code, 200, only.content)
        self.assertEqual(baseline.data['results']['B']['total_count'], 4)
        self.assertEqual(only.data['results']['B']['total_count'], 4)
        self.assertIsNone(
            baseline.data['results']['B']['site_stats_only_item_fail'])
        # 开关开启后原表不变，第二份数组收窄
        self.assertEqual(
            only.data['results']['B']['site_stats'][-1]['TotalNum'], 4)
        self.assertEqual(
            only.data['results']['B']['site_stats_only_item_fail'][-1]['TotalNum'],
            3)

    def test_exclusions_report_excluded_row_count(self):
        """serials 排除规则：命中行数随响应下发，统计改用排除后的帧。"""
        base = {'file_id': 1, 'params': ['B']}
        baseline = self._post(base)
        excluded = self._post({
            **base,
            'exclusions': [{'kind': 'serials', 'serials': [2]}],
        })
        self.assertEqual(baseline.status_code, 200, baseline.content)
        self.assertEqual(excluded.status_code, 200, excluded.content)
        self.assertEqual(baseline.data['excluded_row_count'], 0)
        self.assertEqual(excluded.data['excluded_row_count'], 1)
        self.assertEqual(baseline.data['results']['B']['total_count'], 4)
        self.assertEqual(excluded.data['results']['B']['total_count'], 3)

    def test_flag_and_exclusion_stack_frame_then_eligible_mask(self):
        """开关与排除同时生效：排除先改帧，资格掩码再按排除后的帧判定。

        夹具 fail 图景：serial 1 先红 A（到不了 B）⇒ B 不合格；serial 2/4 仅红
        B ⇒ 合格；serial 3 全绿 ⇒ 合格。排除 serial 3 后直方图 total_count=3
        （统计卡只认排除后的帧），SITE 表只留合格行 2/4 ⇒ TotalNum=2。
        """
        resp = self._post({
            'file_id': 1, 'params': ['B'],
            'site_only_item_fail': True,
            'exclusions': [{'kind': 'serials', 'serials': [3]}],
        })
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual(resp.data['excluded_row_count'], 1)
        self.assertEqual(resp.data['results']['B']['total_count'], 3)
        self.assertEqual(
            resp.data['results']['B']['site_stats'][-1]['TotalNum'], 3)
        self.assertEqual(
            resp.data['results']['B']['site_stats_only_item_fail'][-1]['TotalNum'],
            2)


class FlagAndExclusionParityTests(SimpleTestCase):
    """开关 + 排除同时开启：内嵌站点表必须与独立端点逐字段相等。

    这是 ``tests_param_switch_load`` 等价性判据缺的「flag-on」半边（那边只比
    无排除、无开关的旧口径）。夹具让排除与资格掩码各自真的生效，否则逐字段
    相等会退化成空断言（两边都返回同一张全 0 表也照样相等）。
    """

    def setUp(self):
        # s1 先红 A ⇒ 到不了 B；s2/s4/s6 仅红 B（合格）；s3/s5 全绿。s5 被排除。
        self.df = pd.DataFrame({
            'Serial_No': [1, 2, 3, 4, 5, 6],
            'Site_No': ['1', '1', '1', '2', '2', '2'],
            'SW_Bin': [99, 99, 1, 99, 1, 99],
            'A': [3.0, 1.0, 1.0, 1.0, 1.0, 1.0],
            'B': [1.0, 3.0, 1.0, 3.0, 1.0, 3.0],
        })
        self.md = {
            'format': 'CTA8290D',
            'units': {'A': 'V', 'B': 'V'},
            'mins': {'A': '0', 'B': '0'},
            'maxs': {'A': '2', 'B': '2'},
        }
        self.restore = test_support.patch_df_loader(
            self.df, fake_datafile(), self.md)
        self.addCleanup(self.restore)
        fail_indices, _cols, fail_cells = detect_fail_data(self.df, self.md)
        # 两只端点喂同一份「解析缓存那份」全帧检测结果：生产里 fail 缓存是
        # 文件级（排除前）的，两边读到的必须是同一套 fail_cells。
        self.fail_data = (fail_indices, [], fail_cells, {})

    def _post(self, viewset, action, payload):
        with patch(
                'apps.analysis.views.analysis_views.get_cached_fail_data',
                return_value=self.fail_data), patch(
                'apps.analysis.views.statistics_views.get_cached_fail_data',
                return_value=self.fail_data):
            request = APIRequestFactory().post(
                '/api/v1/x/', payload, format='json')
            force_authenticate(request, user=_fake_user())
            response = viewset.as_view({'post': action})(request)
            response.render()
            return response

    def _flags(self):
        return {
            'file_id': 1,
            'site_only_item_fail': True,
            'exclusions': [{'kind': 'serials', 'serials': [5]}],
        }

    def test_flag_on_with_exclusions_parity(self):
        hist = self._post(
            AnalysisViewSet, 'histogram', {**self._flags(), 'params': ['B']})
        site = self._post(
            StatisticsViewSet, 'site_stats', {**self._flags(), 'param': 'B'})
        self.assertEqual(hist.status_code, 200, hist.content)
        self.assertEqual(site.status_code, 200, site.content)
        merged = hist.data['results']['B']['site_stats_only_item_fail']
        endpoint = site.data['site_data_only_item_fail']
        # 原表两份端点在开关开启时也必须一致（且不是掩码后的那份）
        self.assertEqual(
            hist.data['results']['B']['site_stats'], site.data['site_data'])
        # 排除真的改了帧（6→5），掩码真的留下合格行（5→4），fail 计数非零：
        # 三条守卫同时成立，逐字段相等才不是空断言。
        self.assertEqual(hist.data['excluded_row_count'], 1)
        self.assertEqual(hist.data['results']['B']['total_count'], 5)
        self.assertEqual(
            [r['TotalNum'] for r in endpoint], [2, 2, 4])
        self.assertEqual(
            sum(r.get('FailCountNum', 0) for r in endpoint
                if r['Site'] != 'ALL Site'), 3)
        self.assertEqual(merged, endpoint)

    def test_two_params_build_fail_context_once_and_each_table_matches(self):
        """多参数只建一次失败上下文，且每个参数的站点表仍与独立端点相等。"""
        real = limits._test_item_fail_context
        with patch(
                'apps.analysis.services.statistics.limits._test_item_fail_context',
                side_effect=real) as spy:
            hist = self._post(
                AnalysisViewSet, 'histogram',
                {**self._flags(), 'params': ['A', 'B']})
        self.assertEqual(hist.status_code, 200, hist.content)
        self.assertEqual(
            spy.call_count, 1,
            '多参数请求只应构建一次失败上下文（逐参数重建是 O(params) 全帧扫描）')
        for param in ('A', 'B'):
            site = self._post(
                StatisticsViewSet, 'site_stats',
                {**self._flags(), 'param': param})
            self.assertEqual(site.status_code, 200, site.content)
            self.assertEqual(
                hist.data['results'][param]['site_stats'],
                site.data['site_data'], f'{param} 的原表与独立端点不等')
            self.assertEqual(
                hist.data['results'][param]['site_stats_only_item_fail'],
                site.data['site_data_only_item_fail'],
                f'{param} 的仅此项表与独立端点不等')
        # A 的掩码只留 s1/s3（s5 被排除 ⇒ site2 整站消失），B 至少各有两行：
        # 两个参数的站点表形状不同，才能证明掩码是按参数各自生效的。
        self.assertEqual(
            [r['Site'] for r in hist.data['results']['A']['site_stats_only_item_fail']],
            ['Site1', 'ALL Site'])
        self.assertEqual(
            [r['Site'] for r in hist.data['results']['B']['site_stats_only_item_fail']],
            ['Site1', 'Site2', 'ALL Site'])


class NonFiniteCoordinateScopeTests(SimpleTestCase):
    """ANALYSIS-1 的作用域护栏：非有限「坐标」只改 die 口径，不改 SITE/判定表。

    坐标列既无 Limit 也不是测量值，把「有限坐标」谓词接错到测量口径上（让
    inf 坐标行整行退出 SITE 统计/资格掩码）就会在这里变红。夹具刻意用**一对
    重复的 inf 坐标**：那正是 S6 老口径会误折叠的形状——折掉一行记录后 SITE
    表与 ALL Site 分母跟着变，而这张表与晶圆坐标毫无关系。
    """

    def _with_coords(self):
        df = _frame().copy()
        df['X_COORD'] = [0.0, np.inf, np.inf, 2.0]
        df['Y_COORD'] = [0.0, 1.0, 1.0, 3.0]
        return df

    def _tables(self, df):
        mask = build_only_item_fail_mask(df, _md(), 'B')
        stats = compute_histogram_stats(
            df, _md(), 'B', 'Site_No', include_kde=False,
            site_only_item_fail_mask=mask)
        return ([{'Site': r['Site'], 'TotalNum': r['TotalNum'],
                  'FailCountNum': r['FailCountNum']}
                 for r in stats['site_stats']],
                [{'Site': r['Site'], 'TotalNum': r['TotalNum']}
                 for r in stats['site_stats_only_item_fail']])

    def test_duplicate_inf_coordinates_do_not_shrink_the_frame(self):
        df = self._with_coords()

        deduped, info = dedupe_by_coordinate(df)

        self.assertFalse(info['applied'])
        self.assertEqual(info['removed'], 0)
        self.assertEqual(len(deduped), 4)
        self.assertEqual(deduped['Serial_No'].tolist(), [1, 2, 3, 4])

    def test_site_tables_match_the_coordinate_free_frame(self):
        """带 inf 坐标的同一份记录，SITE 两张表必须与无坐标帧逐字段相等。"""
        deduped, _info = dedupe_by_coordinate(self._with_coords())

        self.assertEqual(self._tables(_frame()), self._tables(deduped))

    def test_fail_cells_keys_are_measurement_rows_not_coordinate_rows(self):
        """判定表读的是「去重后的记录集」，坐标非有限不得让它丢一条测量记录。

        老口径会把 label1/2 那对重复 inf 坐标折成一条 ⇒ label1 的红 B 从
        fail_cells 里消失（SITE 的 FailCountNum 跟着少一个）。
        """
        base_idx, _bc, base_cells = detect_fail_data(_frame(), _md())
        deduped, _info = dedupe_by_coordinate(self._with_coords())
        idx, _cols, cells = detect_fail_data(deduped, _md())

        self.assertEqual(base_idx, idx)
        self.assertEqual(base_cells, cells)
        # label 0/1/3 三条 bin≠1 的红记录都在；label2 bin=1 本来就不红
        self.assertEqual(sorted(cells), [0, 1, 3])
        self.assertEqual(cells[1], ['B', 'SW_Bin'])
