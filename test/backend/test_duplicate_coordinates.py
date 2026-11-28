"""CP 重复坐标去重（同一坐标取最新一次）的回归网。

真实样例 ``Data/SampleData/CP/BN281R4CYCAB_...csv``（STS8200）共 17159 条记录、
15103 个唯一坐标；重测记录由测试机追加在文件尾部，所以「最新」= 行序最后一条。
该样例在 ``Data/``（本机私有、不入库），缺失时整类跳过。
"""
import os
import types
import unittest
from unittest import mock

import pandas as pd
from django.test import SimpleTestCase

from apps.analysis.services.data_services import (
    compute_correlation_scatter,
    compute_wafer_geometry,
    compute_wafer_map_data,
    compute_wafer_zone_stats,
)
from apps.analysis.services.statistics import compute_wafer_fail_data
from apps.analysis.services.statistics.helpers import dedupe_by_coordinate
from apps.dashboard.services import compute_dashboard_summary

SAMPLE = os.path.join(
    os.path.dirname(__file__), '..', '..', 'Data', 'SampleData', 'CP',
    'BN281R4CYCAB_2611120007_A091315-CP1_CP1_20261125110119.csv')

GAGE_SAMPLE = os.path.join(
    os.path.dirname(__file__), '..', '..', 'Data', 'SampleData', 'Gage',
    'gage_m_S1.csv')


def _meta():
    return {'format': 'CTA8290D',
            'mins': {'P1': '0'}, 'maxs': {'P1': '10'}, 'units': {'P1': 'mV'}}


class DedupeByCoordinateTests(SimpleTestCase):
    """助手本身：last 胜出、无效行保留、计数口径、入参不变。"""

    def test_last_row_wins_per_coordinate(self):
        df = pd.DataFrame({
            'X_COORD': [0.0, 0.0, 1.0],
            'Y_COORD': [0.0, 0.0, 1.0],
            'P1': [1.0, 99.0, 5.0],
            'SW_Bin': ['1', '2', '1'],
        })
        out, info = dedupe_by_coordinate(df)

        self.assertEqual(out['P1'].tolist(), [99.0, 5.0])
        self.assertEqual(out['SW_Bin'].tolist(), ['2', '1'])
        self.assertEqual(info, {'applied': True, 'rows_before': 3,
                                'rows_after': 2, 'removed': 1,
                                'duplicate_coords': 1})

    def test_invalid_coordinate_rows_are_kept_untouched(self):
        # 有效坐标 3 行 / 2 个唯一坐标（过守卫）；两行无效坐标原样保留
        df = pd.DataFrame({
            'X_COORD': [0.0, 0.0, 1.0, None, 'abc'],
            'Y_COORD': [0.0, 0.0, 1.0, None, 3.0],
            'P1': [1.0, 2.0, 5.0, 3.0, 4.0],
        })
        out, info = dedupe_by_coordinate(df)

        # 一个去重后的 die + 一个唯一 die + 两行无效坐标原样保留
        self.assertEqual(out['P1'].tolist(), [2.0, 5.0, 3.0, 4.0])
        self.assertEqual(info['rows_before'], 5)
        self.assertEqual(info['rows_after'], 4)
        self.assertEqual(info['removed'], 1)
        self.assertEqual(info['duplicate_coords'], 1)

    def test_no_coord_columns_returns_input_unchanged(self):
        df = pd.DataFrame({'P1': [1.0, 2.0]})
        out, info = dedupe_by_coordinate(df)

        self.assertIs(out, df)
        self.assertEqual(info, {'applied': False, 'rows_before': 2,
                                'rows_after': 2, 'removed': 0,
                                'duplicate_coords': 0})

    def test_no_duplicates_is_a_noop(self):
        df = pd.DataFrame({'X_COORD': [0.0, 1.0], 'Y_COORD': [0.0, 1.0],
                           'P1': [1.0, 2.0]})
        out, info = dedupe_by_coordinate(df)

        self.assertEqual(len(out), 2)
        self.assertFalse(info['applied'])
        self.assertEqual(info['removed'], 0)
        self.assertEqual(info['duplicate_coords'], 0)
        self.assertEqual(info['rows_after'], info['rows_before'])

    def test_duplicate_coords_counts_groups_not_removed_rows(self):
        """同一坐标 3 条记录：removed=2，但 duplicate_coords 只算 1 个坐标。

        额外一个唯一坐标让表过坐标多样性守卫（2 个坐标 / 4 行 = 0.5）；否则
        单坐标属于占位坐标、整表 no-op，测不到计数口径。
        """
        df = pd.DataFrame({'X_COORD': [0.0, 0.0, 0.0, 5.0],
                           'Y_COORD': [0.0, 0.0, 0.0, 5.0],
                           'P1': [1.0, 2.0, 3.0, 4.0]})
        out, info = dedupe_by_coordinate(df)

        self.assertEqual(out['P1'].tolist(), [3.0, 4.0])
        self.assertEqual(info['removed'], 2)
        self.assertEqual(info['duplicate_coords'], 1)

    def test_result_is_sorted_by_original_index_and_input_not_mutated(self):
        df = pd.DataFrame({'X_COORD': [0.0, 0.0, 5.0, 7.0],
                           'Y_COORD': [0.0, 0.0, 5.0, 7.0],
                           'P1': [1.0, 2.0, 3.0, 4.0]},
                          index=[4, 2, 9, 1])
        before = df.copy(deep=True)
        out, info = dedupe_by_coordinate(df)

        self.assertEqual(out.index.tolist(), [1, 2, 9])
        self.assertTrue(df.equals(before), '入参 df 不得被修改')
        self.assertEqual(info['applied'], True)


class DegenerateCoordinateGuardTests(SimpleTestCase):
    """非 CP 文件的占位坐标（恒定 X/Y）不是重测：守卫必须 no-op。

    实测 Gage / CTA8280F / CTA8290D 样例的 X/Y 全是同一个占位值，若无守卫会被
    塌成 1 die（良率失真、相关性与仪表板样本被毁）。判据：唯一坐标数 >= 2 且
    ``unique_coords / valid_rows >= 0.2`` 才视为重测网格。
    """

    def test_constant_coordinate_is_a_noop(self):
        df = pd.DataFrame({'X_COORD': [0.0] * 10, 'Y_COORD': [0.0] * 10,
                           'P1': [float(i) for i in range(10)]})
        before = df.copy(deep=True)
        out, info = dedupe_by_coordinate(df)

        self.assertIs(out, df)
        self.assertFalse(info['applied'])
        self.assertEqual(info['removed'], 0)
        self.assertEqual(info['rows_before'], info['rows_after'])
        self.assertEqual(info['rows_before'], 10)
        self.assertTrue(df.equals(before), 'no-op 不得改动入参 df')

    def test_two_coords_in_ten_rows_is_at_ratio_boundary_and_dedupes(self):
        # ratio == 2/10 == 0.2 恰好过线（>=，不是 >）：去重必须生效
        df = pd.DataFrame({'X_COORD': [0.0] * 5 + [1.0] * 5,
                           'Y_COORD': [0.0] * 5 + [1.0] * 5,
                           'P1': [float(i) for i in range(10)]})
        out, info = dedupe_by_coordinate(df)

        self.assertEqual(len(out), 2)
        self.assertEqual(out['P1'].tolist(), [4.0, 9.0])
        self.assertTrue(info['applied'])
        self.assertEqual(info['rows_after'], 2)
        self.assertEqual(info['removed'], 8)
        self.assertEqual(info['duplicate_coords'], 2)

    def test_two_coords_in_eleven_rows_is_below_ratio_and_noop(self):
        # ratio == 2/11 < 0.2：按占位坐标处理，整表原样返回
        df = pd.DataFrame({'X_COORD': [0.0] * 6 + [1.0] * 5,
                           'Y_COORD': [0.0] * 6 + [1.0] * 5,
                           'P1': [float(i) for i in range(11)]})
        out, info = dedupe_by_coordinate(df)

        self.assertIs(out, df)
        self.assertFalse(info['applied'])
        self.assertEqual(info['removed'], 0)
        self.assertEqual(info['rows_before'], info['rows_after'])
        self.assertEqual(info['rows_after'], 11)

    def test_invalid_rows_do_not_count_towards_ratio(self):
        # 8 行有效坐标（2 个唯一坐标 → ratio 0.25 过线）+ 3 行无效坐标原样保留
        df = pd.DataFrame({
            'X_COORD': [0.0, 0.0, 0.0, 0.0, 1.0, 1.0, 1.0, 1.0,
                        None, None, 'abc'],
            'Y_COORD': [0.0, 0.0, 0.0, 0.0, 1.0, 1.0, 1.0, 1.0,
                        None, 2.0, 3.0],
            'P1': [float(i) for i in range(11)],
        })
        out, info = dedupe_by_coordinate(df)

        self.assertEqual(len(out), 5)  # 2 个 die + 3 行无效坐标
        self.assertTrue(info['applied'])
        self.assertEqual(info['removed'], 6)


class WaferMapDedupeTests(SimpleTestCase):
    """``compute_wafer_map_data``：points/stats 与 bin/status 取值都用去重后的 df。"""

    def test_points_stats_and_dedupe_info_use_unique_die(self):
        df = pd.DataFrame({
            'X_COORD': [0.0, 0.0, 10.0, 10.0],
            'Y_COORD': [0.0, 0.0, 10.0, 10.0],
            'SW_Bin': ['1', '2', '1', '2'],
            'P1': [1.0, -5.0, 1.0, -5.0],
        })
        out = compute_wafer_map_data(df, _meta(), 'P1', 'result',
                                     'X_COORD', 'Y_COORD')

        self.assertEqual(len(out['points']), 2)
        self.assertEqual(out['stats']['total'], 2)
        self.assertEqual([p['bin'] for p in out['points']], ['2', '2'])
        self.assertEqual([p['status'] for p in out['points']], ['Fail', 'Fail'])
        self.assertEqual(out['dedupe'], {'applied': True, 'rows_before': 4,
                                         'rows_after': 2, 'removed': 2,
                                         'duplicate_coords': 2})

    def test_no_duplicates_keeps_dedupe_contract_without_changes(self):
        df = pd.DataFrame({'X_COORD': [0.0, 10.0], 'Y_COORD': [0.0, 10.0],
                           'P1': [1.0, 2.0]})
        out = compute_wafer_map_data(df, _meta(), 'P1', 'result',
                                     'X_COORD', 'Y_COORD')

        self.assertEqual(len(out['points']), 2)
        self.assertEqual(out['stats']['total'], 2)
        self.assertFalse(out['dedupe']['applied'])
        self.assertEqual(out['dedupe']['removed'], 0)


class ZonalYieldDedupeWiringTests(SimpleTestCase):
    """zonal_yield 视图接线：去重在坐标守卫之后、分区/几何基于去重后的 df。"""

    def _call(self, df, metadata):
        from rest_framework.test import APIRequestFactory, force_authenticate
        from apps.analysis.views import StatisticsViewSet

        fake_file = types.SimpleNamespace(id=1, filename='fake.csv',
                                          format_type='CTA8290D')
        user = types.SimpleNamespace(
            pk=1, is_authenticated=True, is_active=True, is_anonymous=False,
            is_staff=False, is_superuser=False)
        request = APIRequestFactory().post(
            '/api/v1/statistics/zonal_yield/', {'file_id': 1}, format='json')
        force_authenticate(request, user=user)
        with mock.patch(
                'apps.analysis.views.statistics_views._load_df_from_request',
                return_value=(df, fake_file, metadata, None)):
            response = StatisticsViewSet.as_view({'post': 'zonal_yield'})(request)
        response.render()
        return response

    def test_zones_and_dedupe_follow_unique_die(self):
        # 两个角 die 各测两次（重测改为 Fail）；中心 die 唯一且 Pass
        df = pd.DataFrame({
            'X_COORD': [-10.0, -10.0, 10.0, 10.0, 0.0],
            'Y_COORD': [-10.0, -10.0, 10.0, 10.0, 0.0],
            'P1': [1.0, -1.0, 1.0, -1.0, 1.0],
        })
        response = self._call(df, _meta())

        self.assertEqual(response.status_code, 200, response.content)
        zones = response.data['zones']
        self.assertEqual(sum(z['total'] for z in zones), 3)
        self.assertEqual(zones[0]['pass'], 1)
        self.assertEqual(zones[2]['fail'], 2)
        self.assertEqual(response.data['dedupe'], {
            'applied': True, 'rows_before': 5, 'rows_after': 3,
            'removed': 2, 'duplicate_coords': 2})


@unittest.skipUnless(os.path.exists(SAMPLE), '本机私有 CP 样例缺失')
class RealCpSampleDedupeTests(SimpleTestCase):
    """真实 STS8200 CP 样例：17159 条记录 / 15103 个唯一坐标。"""

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        from apps.datafiles.parsers import get_parser
        cls.df, cls.metadata = get_parser('STS8200').parse(SAMPLE)

    def test_wafer_map_reports_unique_die(self):
        wm = compute_wafer_map_data(self.df, self.metadata, None, 'result',
                                    'X_COORD', 'Y_COORD')

        self.assertEqual(len(wm['points']), 15103)
        self.assertEqual(wm['stats']['total'], 15103)
        self.assertEqual(wm['dedupe'], {'applied': True, 'rows_before': 17159,
                                        'rows_after': 15103, 'removed': 2056,
                                        'duplicate_coords': 2056})

    def test_zonal_totals_cover_unique_die(self):
        deduped, info = dedupe_by_coordinate(self.df)
        xs = pd.to_numeric(deduped['X_COORD'], errors='coerce')
        ys = pd.to_numeric(deduped['Y_COORD'], errors='coerce')
        geometry = compute_wafer_geometry(xs.tolist(), ys.tolist())
        fail_mask, stats = compute_wafer_fail_data(deduped, self.metadata, None)
        zones = compute_wafer_zone_stats(xs.tolist(), ys.tolist(),
                                         fail_mask.tolist(), geometry)

        self.assertEqual(info['rows_after'], 15103)
        self.assertEqual(stats['total'], 15103)
        self.assertEqual(sum(z['total'] for z in zones), 15103)
        # 良率金值（评审遗留）：按 die 取最新记录后 Pass=13159 / Fail=1944
        self.assertEqual(stats['pass_count'], 13159)
        self.assertEqual(stats['fail_count'], 1944)
        self.assertAlmostEqual(stats['yield_pct'], 87.13, places=2)

    def test_dashboard_totals_follow_unique_die(self):
        payload = compute_dashboard_summary(
            self.df, types.SimpleNamespace(id=1, filename='cp.csv',
                                           program_name='CP1'),
            'STS8200', self.metadata)

        metrics = payload['metrics']
        self.assertEqual(metrics['total_rows'], 15103)
        self.assertEqual(metrics['pass_count'], 13159)
        self.assertEqual(metrics['fail_count'], 1944)
        self.assertAlmostEqual(metrics['yield_pct'], 87.13, places=2)
        self.assertEqual(payload['dedupe'], {
            'applied': True, 'rows_before': 17159, 'rows_after': 15103,
            'removed': 2056, 'duplicate_coords': 2056})

    def test_scatter_n_is_the_unique_die_sample(self):
        out = compute_correlation_scatter(self.df, 'VthHS', 'Idlin_HSCS_60mV')

        deduped = dedupe_by_coordinate(self.df)[0]
        both_finite = pd.to_numeric(deduped['VthHS'], errors='coerce').notna() & \
            pd.to_numeric(deduped['Idlin_HSCS_60mV'], errors='coerce').notna()
        self.assertEqual(out['n'], int(both_finite.sum()))
        self.assertEqual(out['dedupe'], {
            'applied': True, 'rows_before': 17159, 'rows_after': 15103,
            'removed': 2056, 'duplicate_coords': 2056})


@unittest.skipUnless(os.path.exists(GAGE_SAMPLE), '本机私有 Gage 样例缺失')
class RealGageSampleGuardTests(SimpleTestCase):
    """真实 Gage 样例：100 行 / 1 个占位坐标，守卫必须 no-op（不能塌成 1 die）。"""

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        from apps.datafiles.parsers import get_parser
        cls.df, cls.metadata = get_parser('CTA8290D').parse(GAGE_SAMPLE)

    def test_dedupe_is_a_noop_for_placeholder_coordinates(self):
        rows_before = len(self.df)
        out, info = dedupe_by_coordinate(self.df)

        self.assertEqual(rows_before, 100)
        self.assertIs(out, self.df)
        self.assertFalse(info['applied'])
        self.assertEqual(info['rows_after'], rows_before)
        self.assertEqual(info['removed'], 0)

    def test_wafer_map_keeps_all_records(self):
        wm = compute_wafer_map_data(self.df, self.metadata, None, 'result',
                                    'X_COORD', 'Y_COORD')

        self.assertEqual(len(wm['points']), 100)
        self.assertFalse(wm['dedupe']['applied'])
        self.assertEqual(wm['dedupe']['rows_after'], 100)


class CorrelationScatterDedupeTests(SimpleTestCase):
    """``compute_correlation_scatter``：入口按坐标去重，n/r/点数用唯一 die。"""

    def test_retest_record_does_not_change_n_or_r(self):
        # (0,0) 重测一次；末行值 x=[1,2,3]/y=[2,4,6] 恰为完全线性（r=1），
        # 若按首行（100,100）入统则 r 不再是 1 —— 钉住「末行胜出」。
        df = pd.DataFrame({
            'X_COORD': [0.0, 0.0, 1.0, 2.0],
            'Y_COORD': [0.0, 0.0, 1.0, 2.0],
            'P1': [100.0, 1.0, 2.0, 3.0],
            'P2': [100.0, 2.0, 4.0, 6.0],
        })

        out = compute_correlation_scatter(df, 'P1', 'P2')

        self.assertEqual(out['n'], 3)
        self.assertEqual(out['pearson_r'], 1.0)
        self.assertEqual(out['series_data'],
                         [{'name': 'Data', 'data': [[1.0, 2.0], [2.0, 4.0],
                                                    [3.0, 6.0]]}])
        self.assertEqual(out['dedupe'], {
            'applied': True, 'rows_before': 4, 'rows_after': 3,
            'removed': 1, 'duplicate_coords': 1})

    def test_two_die_from_four_rows_keep_last_values(self):
        df = pd.DataFrame({
            'X_COORD': [0.0, 0.0, 1.0, 1.0],
            'Y_COORD': [0.0, 0.0, 1.0, 1.0],
            'P1': [1.0, 10.0, 2.0, 20.0],
            'P2': [1.0, 100.0, 2.0, 200.0],
        })

        out = compute_correlation_scatter(df, 'P1', 'P2')

        self.assertEqual(out['n'], 2)
        self.assertEqual(out['series_data'],
                         [{'name': 'Data', 'data': [[10.0, 100.0],
                                                    [20.0, 200.0]]}])
        self.assertEqual(out['dedupe'], {
            'applied': True, 'rows_before': 4, 'rows_after': 2,
            'removed': 2, 'duplicate_coords': 2})

    def test_without_coordinate_columns_behaviour_is_unchanged(self):
        df = pd.DataFrame({'P1': [1.0, 2.0, 3.0, 4.0],
                           'P2': [2.0, 4.0, 6.0, 8.0]})

        out = compute_correlation_scatter(df, 'P1', 'P2')

        self.assertEqual(out['n'], 4)
        self.assertEqual(out['pearson_r'], 1.0)
        self.assertEqual(len(out['series_data'][0]['data']), 4)
        self.assertEqual(out['dedupe'], {
            'applied': False, 'rows_before': 4, 'rows_after': 4,
            'removed': 0, 'duplicate_coords': 0})


class CorrelationMatrixDedupeTests(SimpleTestCase):
    """``correlation_matrix`` 视图：去重在筛选之前，sample_size 按去重后的 die。"""

    _META = {'format': 'CTA8290D', 'mins': {}, 'maxs': {}, 'units': {}}

    def _post(self, df, payload):
        from rest_framework.test import APIRequestFactory, force_authenticate
        from apps.analysis.test_support import fake_datafile, patch_df_loader
        from apps.analysis.views import StatisticsViewSet

        restore = patch_df_loader(df, fake_datafile(), self._META)
        self.addCleanup(restore)
        request = APIRequestFactory().post(
            '/api/v1/statistics/correlation_matrix/', payload, format='json')
        force_authenticate(request, user=types.SimpleNamespace(
            pk=1, is_authenticated=True, is_active=True, is_anonymous=False,
            is_staff=False, is_superuser=False))
        response = StatisticsViewSet.as_view(
            {'post': 'correlation_matrix'})(request)
        response.render()
        return response

    def test_sample_size_counts_unique_die(self):
        # 6 条记录 / 4 个唯一坐标（前两个坐标各测两次）
        df = pd.DataFrame({
            'X_COORD': [0.0, 0.0, 1.0, 1.0, 2.0, 3.0],
            'Y_COORD': [0.0, 0.0, 1.0, 1.0, 2.0, 3.0],
            'P1': [1.0, 1.0, 2.0, 2.0, 3.0, 4.0],
            'P2': [10.0, 20.0, 30.0, 40.0, 50.0, 60.0],
        })

        response = self._post(df, {'file_id': 1, 'params': ['P1', 'P2']})

        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.data['sample_size'], 4)
        self.assertEqual(response.data['dedupe'], {
            'applied': True, 'rows_before': 6, 'rows_after': 4,
            'removed': 2, 'duplicate_coords': 2})


class DashboardDedupeTests(SimpleTestCase):
    """仪表板良率按 die 算；参数总览/普查仍按原始记录。"""

    _META = {'format': 'CTA8290D',
             'mins': {'P1': '0'}, 'maxs': {'P1': '10'}, 'units': {'P1': 'mV'}}

    def _frame(self):
        # 5 条记录 / 4 个 die：(0,0) 重测一次，末行 bin=2（Fail）
        return pd.DataFrame({
            'X_COORD': [0.0, 0.0, 1.0, 2.0, 3.0],
            'Y_COORD': [0.0, 0.0, 1.0, 2.0, 3.0],
            'P1': [1.0, 1.0, 1.0, 1.0, 1.0],
            'SW_Bin': [1, 2, 1, 1, 2],
            'Site': ['1', '1', '2', '2', '1'],
        })

    def _payload(self, df=None):
        return compute_dashboard_summary(
            self._frame() if df is None else df,
            types.SimpleNamespace(id=1, filename='f.csv', program_name='P'),
            'CTA8290D', self._META)

    def test_yield_and_bins_use_unique_die(self):
        payload = self._payload()

        metrics = payload['metrics']
        self.assertEqual(metrics['total_rows'], 4)
        self.assertEqual(metrics['pass_count'], 2)
        self.assertEqual(metrics['fail_count'], 2)
        self.assertEqual(metrics['yield_pct'], 50.0)
        # Bin 构成按 die：去重后 bin1=2、bin2=2
        self.assertEqual({b['name']: b['value'] for b in payload['bin_pie_data']},
                         {'Bin 1': 2, 'Bin 2': 2})
        self.assertEqual(sum(s['Total'] for s in payload['site_yield_data']), 4)
        self.assertEqual(payload['dedupe'], {
            'applied': True, 'rows_before': 5, 'rows_after': 4,
            'removed': 1, 'duplicate_coords': 1})

    def test_quality_alert_uses_die_yield(self):
        payload = self._payload()

        low_yield = [a for a in payload['quality_alerts']
                     if a['type'] == 'low_yield']
        self.assertEqual(len(low_yield), 1)
        self.assertIn('50.00%', low_yield[0]['message'])

    def test_test_item_overview_keeps_raw_record_count(self):
        payload = self._payload()

        p1 = next(r for r in payload['test_item_overview'] if r['name'] == 'P1')
        self.assertEqual(p1['data_count'], 5)
        self.assertNotEqual(p1['data_count'], payload['metrics']['total_rows'])

    def test_without_coordinates_dedupe_is_a_noop(self):
        df = self._frame().drop(columns=['X_COORD', 'Y_COORD'])

        payload = self._payload(df)

        self.assertEqual(payload['metrics']['total_rows'], 5)
        self.assertFalse(payload['dedupe']['applied'])
        self.assertEqual(payload['dedupe']['removed'], 0)


class LowCpkFrameKeyCallSiteWiringTests(SimpleTestCase):
    """调用点接线：相关矩阵必须把去重帧的 low-CPK 集合挂到 'coord-dedupe' 键。

    helper 层的键判别（``apps.analysis.tests_low_cpk_cache``）钉不住调用点——
    把这里的 ``frame_key='coord-dedupe'`` 删掉，旧用例仍全绿（集合照样算出，
    只是与原始行帧共键）。本用例走端点、把 helper 换成 spy 断言实参。
    """

    _META = {'format': 'CTA8290D', 'mins': {}, 'maxs': {}, 'units': {}}

    def test_matrix_call_site_passes_coord_dedupe_frame_key(self):
        from rest_framework.test import APIRequestFactory, force_authenticate
        from apps.analysis.views import StatisticsViewSet

        df = pd.DataFrame({
            'X_COORD': [0.0, 0.0, 1.0, 1.0],
            'Y_COORD': [0.0, 0.0, 1.0, 1.0],
            'P1': [1.0, 2.0, 3.0, 5.0],
            'P2': [2.0, 4.0, 6.0, 9.0],
        })
        fake_file = types.SimpleNamespace(id=1, filename='fake.csv',
                                          format_type='CTA8290D')
        request = APIRequestFactory().post(
            '/api/v1/statistics/correlation_matrix/',
            {'file_id': 1, 'params': ['P1', 'P2'], 'only_low_cpk': True},
            format='json')
        force_authenticate(request, user=types.SimpleNamespace(
            pk=1, is_authenticated=True, is_active=True, is_anonymous=False,
            is_staff=False, is_superuser=False))

        loader = mock.patch(
            'apps.analysis.views.statistics_views._load_df_from_request',
            return_value=(df, fake_file, self._META, None))
        loader.start()
        self.addCleanup(loader.stop)
        # 返回两个参数让端点走完筛选；断言点只是 helper 的实参
        spy = mock.patch(
            'apps.analysis.views.statistics_views.cached_low_cpk_items',
            return_value={'P1', 'P2'})
        spy_mock = spy.start()
        self.addCleanup(spy.stop)

        response = StatisticsViewSet.as_view(
            {'post': 'correlation_matrix'})(request)
        response.render()

        self.assertEqual(response.status_code, 200, response.content)
        spy_mock.assert_called_once()
        _, kwargs = spy_mock.call_args
        self.assertEqual(kwargs.get('frame_key'), 'coord-dedupe')

