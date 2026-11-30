"""T1：非有限坐标（NaN / ±inf）不得被当成真实 die 位置。

覆盖 2026-11-30 计划 ANALYSIS-1 的三条风险：
  S1 ``compute_wafer_map_data`` 的 ``stats`` 在有限坐标过滤之前算 ⇒ inf 行虚增 total
  S6 ``dedupe_by_coordinate`` 用 ``notna()`` 判有效 ⇒ 一列 inf 被当成合法坐标去重
  S7 ``zonal_yield`` 用同一份未过滤帧建几何 ⇒ ``compute_wafer_geometry`` 收到 inf

判据另立一模块（不塞进 ``test_duplicate_coordinates.py``）的理由与去重契约不变：
本文件只钉「有限」这条口径，去重语义（keep='last'、占位坐标守卫）的判据仍在原模块。
跑法：python -X utf8 manage.py test test.backend.test_wafer_finite_coords
"""
import math
import types
from unittest import mock

import numpy as np
import pandas as pd
from django.test import SimpleTestCase

from apps.analysis.services.data_services import compute_wafer_map_data
from apps.analysis.services.statistics.helpers import (
    dedupe_by_coordinate, finite_coordinate_mask)
from apps.analysis.views.statistics_views import StatisticsViewSet

META = {'format': 'CTA8290D',
        'mins': {'P1': '0', 'P2': '0'},
        'maxs': {'P1': '10', 'P2': '10'},
        'units': {'P1': 'mV', 'P2': 'mV'}}


def _user():
    return types.SimpleNamespace(
        pk=1, is_authenticated=True, is_active=True, is_anonymous=False,
        is_staff=False, is_superuser=False)


def _fake_file():
    return types.SimpleNamespace(id=1, filename='fake.csv',
                                format_type='CTA8290D')


def _post_zonal(df, metadata=META):
    """走真实 zonal_yield 端点（视图层接线也算判据）。"""
    from rest_framework.test import APIRequestFactory, force_authenticate

    request = APIRequestFactory().post(
        '/api/v1/statistics/zonal_yield/', {'file_id': 1}, format='json')
    force_authenticate(request, user=_user())
    with mock.patch(
            'apps.analysis.views.statistics_views._load_df_from_request',
            return_value=(df, _fake_file(), metadata, None)):
        response = StatisticsViewSet.as_view({'post': 'zonal_yield'})(request)
    response.render()
    return response


class FiniteCoordinateMaskTests(SimpleTestCase):
    """共享谓词本身：数值入口卫生（lessons R4①）+ 四条 dtype 行为。"""

    def _mask(self, xs, ys, dtypes=(None, None)):
        frame = pd.DataFrame({'X_COORD': xs, 'Y_COORD': ys})
        if dtypes[0]:
            frame['X_COORD'] = frame['X_COORD'].astype(dtypes[0])
        if dtypes[1]:
            frame['Y_COORD'] = frame['Y_COORD'].astype(dtypes[1])
        return finite_coordinate_mask(frame, 'X_COORD', 'Y_COORD')

    def test_nan_and_both_infinities_are_excluded(self):
        mask = self._mask([0.0, np.nan, np.inf, -np.inf, 3.0], [0.0] * 5)

        self.assertEqual(list(mask), [True, False, False, False, True])

    def test_one_axis_nonfinite_invalidates_the_row(self):
        mask = self._mask([0.0, 1.0], [np.inf, 2.0])

        self.assertEqual(list(mask), [False, True])

    def test_bool_dtype_is_promoted_before_the_test(self):
        # pd.to_numeric 不改 bool dtype（真实 CTA8290D 的 Dut_Pass 进去仍是 bool）；
        # 缺 .astype(float) 时这条谓词与下游算术在 numpy 2.x 上是雷。
        frame = pd.DataFrame({'X_COORD': pd.Series([True, False]),
                              'Y_COORD': pd.Series([True, True])})
        self.assertEqual(frame['X_COORD'].dtype, bool)

        mask = finite_coordinate_mask(frame, 'X_COORD', 'Y_COORD')

        self.assertEqual(list(mask), [True, True])
        self.assertEqual(mask.dtype, np.dtype(bool))

    def test_object_string_column_coerces_instead_of_raising(self):
        # 逐行 abs(x) < inf 的老写法在 str 元素上抛 TypeError；向量化谓词必须
        # 把无法转换的值 coerce 成 NaN 后自然滤掉。
        mask = self._mask(['0', 'abc', None, '2'], ['1'] * 4)

        self.assertEqual(list(mask), [True, False, False, True])

    def test_all_nonfinite_column_is_all_false(self):
        mask = self._mask([np.nan, np.inf], [np.inf, np.nan])

        self.assertEqual(list(mask), [False, False])

    def test_nullable_unsigned_int_with_na_flattens_to_false(self):
        # UInt8 + pd.NA：to_numeric 保留 UInt8，astype(float) 才把 NA 摊平成 NaN
        frame = pd.DataFrame({'X_COORD': pd.Series([1, 2, None], dtype='UInt8'),
                              'Y_COORD': pd.Series([1.0, 2.0, 3.0])})

        self.assertEqual(list(finite_coordinate_mask(
            frame, 'X_COORD', 'Y_COORD')), [True, True, False])

    def test_duplicate_index_labels_do_not_shift_the_mask(self):
        # 掩码必须是**位置化**的 numpy 数组：index 有重复标签时按标签索引会错位
        frame = pd.DataFrame({'X_COORD': [np.inf, 0.0, 0.0],
                              'Y_COORD': [1.0, 1.0, 1.0]},
                             index=[7, 7, 8])

        mask = finite_coordinate_mask(frame, 'X_COORD', 'Y_COORD')

        self.assertIsInstance(mask, np.ndarray)
        self.assertEqual(list(mask), [False, True, True])

    def test_duplicate_column_name_takes_the_first_column(self):
        frame = pd.DataFrame([[0.0, np.inf], [1.0, 1.0]],
                             columns=['X_COORD', 'X_COORD'])
        self.assertEqual(frame['X_COORD'].shape, (2, 2))

        mask = finite_coordinate_mask(frame, 'X_COORD', 'X_COORD')

        # 首列 [0.0, 1.0] 全有限 ⇒ 与 get_1d_from 的「取首列」语义一致
        self.assertEqual(list(mask), [True, True])


class DedupeFiniteCoordinateTests(SimpleTestCase):
    """S6：inf 不是合法坐标，不得被当成重测网格折叠掉。"""

    def test_inf_column_is_not_deduplicated_as_a_real_coordinate(self):
        df = pd.DataFrame({'X_COORD': [np.inf] * 4 + [1],
                           'Y_COORD': [0, 0, 0, 0, 1]})
        before = df.copy(deep=True)
        out, info = dedupe_by_coordinate(df, 'X_COORD', 'Y_COORD')

        # inf 行与 NaN 行同义（不参与去重、原样保留），整表 no-op
        self.assertEqual(len(out), len(df))
        self.assertEqual(info['rows_after'], len(df))
        self.assertFalse(info['applied'])
        self.assertEqual(info['removed'], 0)
        self.assertEqual(info['duplicate_coords'], 0)
        self.assertTrue(out.equals(before))

    def test_keep_last_semantics_survive_the_finite_predicate(self):
        # inf 与 NaN 同义（不参与去重、原样保留）；有限坐标仍按「行序最后一条」取最新
        df = pd.DataFrame({
            'X_COORD': [0.0, 0.0, np.inf, np.nan, 0.0, 5.0],
            'Y_COORD': [0.0, 0.0, 0.0, 0.0, 0.0, 5.0],
            'P1': [1.0, 2.0, 3.0, 4.0, 5.0, 6.0],
        })
        out, info = dedupe_by_coordinate(df, 'X_COORD', 'Y_COORD')

        # index 升序：inf 行(2)、NaN 行(3) 原样保留，(0,0) 取最新的 4，(5,5) 取 5
        self.assertEqual(out['P1'].tolist(), [3.0, 4.0, 5.0, 6.0])
        self.assertTrue(info['applied'])
        self.assertEqual(info['rows_before'], 6)
        self.assertEqual(info['rows_after'], 4)
        self.assertEqual(info['removed'], 2)
        self.assertEqual(info['duplicate_coords'], 1)

    def test_inf_only_duplicates_do_not_satisfy_the_diversity_guard_denominator(self):
        """占位坐标守卫的分母改成「有限行数」。

        原口径下 2 个 inf 重复 + 2 个有限唯一坐标会算成 valid_rows=4、
        unique=3 ⇒ ratio 0.75 触发生效并把 inf 折叠掉；改后 valid_rows=2、
        unique=2 ⇒ removed=0 直接 no-op，重复的 inf 一条不少。
        """
        df = pd.DataFrame({'X_COORD': [np.inf, np.inf, 0.0, 5.0],
                           'Y_COORD': [0.0, 0.0, 0.0, 5.0],
                           'P1': [1.0, 2.0, 3.0, 4.0]})
        out, info = dedupe_by_coordinate(df, 'X_COORD', 'Y_COORD')

        self.assertEqual(out['P1'].tolist(), [1.0, 2.0, 3.0, 4.0])
        self.assertFalse(info['applied'])
        self.assertEqual(info['removed'], 0)


class WaferMapFiniteCoordinateTests(SimpleTestCase):
    """S1：stats / points / geometry 全部基于过滤后的帧。"""

    def test_wafer_stats_exclude_nonfinite_coordinates(self):
        df = pd.DataFrame({'X_COORD': [0, np.nan, np.inf],
                           'Y_COORD': [0, 1, 1],
                           'P1': [1.0, 2.0, 3.0]})
        result = compute_wafer_map_data(df, META, 'P1', 'result',
                                        'X_COORD', 'Y_COORD')

        self.assertEqual(len(result['points']), 1)
        self.assertEqual(result['stats']['total'], 1)
        self.assertEqual(result['wafer']['center_x'], 0)

    def test_stats_pass_and_fail_counts_are_the_finite_die_only(self):
        # inf 行的 P1 越限：老口径下它进 fail_count 也进 total，良率被非 die 污染
        df = pd.DataFrame({'X_COORD': [0.0, 1.0, np.inf, 3.0],
                           'Y_COORD': [0.0, 1.0, 1.0, 3.0],
                           'P1': [1.0, 2.0, -9.0, 4.0]})
        out = compute_wafer_map_data(df, META, 'P1', 'result',
                                     'X_COORD', 'Y_COORD')

        self.assertEqual(out['stats'], {'total': 3, 'pass_count': 3,
                                        'fail_count': 0, 'yield_pct': 100.0})
        self.assertEqual([p['status'] for p in out['points']],
                         ['Pass', 'Pass', 'Pass'])

    def test_geometry_never_sees_an_infinite_coordinate(self):
        # inf 进 min/max 会把圆心/半径推成 inf（clean_data 后变 null，圆环静默消失）
        df = pd.DataFrame({'X_COORD': [-10.0, 10.0, np.inf],
                           'Y_COORD': [-10.0, 10.0, 5.0],
                           'P1': [1.0, 2.0, 3.0]})
        out = compute_wafer_map_data(df, META, 'P1', 'result',
                                     'X_COORD', 'Y_COORD')
        wafer = out['wafer']

        for key in ('center_x', 'center_y', 'radius', 'die_size'):
            self.assertTrue(math.isfinite(wafer[key]), f'{key}={wafer[key]!r}')
        self.assertEqual(wafer['center_x'], 0.0)
        self.assertEqual(wafer['radius'], 10.8)

    def test_all_coordinates_nonfinite_returns_no_points_and_zero_total(self):
        df = pd.DataFrame({'X_COORD': [np.inf, np.nan],
                           'Y_COORD': [np.nan, np.inf],
                           'P1': [1.0, 2.0]})
        out = compute_wafer_map_data(df, META, 'P1', 'result',
                                     'X_COORD', 'Y_COORD')

        self.assertEqual(out['points'], [])
        self.assertEqual(out['stats']['total'], 0)
        self.assertIsNone(out['wafer'])

    def test_dedupe_accounting_stays_a_dedupe_report(self):
        """dedupe 只报去重这一步；被有限坐标滤掉的行不混进 removed。

        前端文案「已按坐标去重：{removed} 条重测记录取最新一次（共 {rows_after} die）」
        的 removed 语义是重测条数，混入坐标过滤会让文案说谎。两者在本帧里
        确实不等（4→2 去重、再 2→1 过滤），差异由 stats.total 兜住。
        """
        df = pd.DataFrame({'X_COORD': [0.0, 0.0, np.inf, 5.0],
                           'Y_COORD': [0.0, 0.0, 1.0, 5.0],
                           'P1': [1.0, 2.0, 3.0, 4.0]})
        out = compute_wafer_map_data(df, META, 'P1', 'result',
                                     'X_COORD', 'Y_COORD')

        self.assertEqual(out['dedupe'], {'applied': True, 'rows_before': 4,
                                         'rows_after': 3, 'removed': 1,
                                         'duplicate_coords': 1})
        self.assertEqual(out['stats']['total'], 2)
        self.assertEqual(len(out['points']), 2)


class WaferMapFailDetailFrameKeyTests(SimpleTestCase):
    """位置 vs 索引（lessons 2026-11-28）：重过滤后 fail 明细必须按 index 标签取。

    去重留下 index 缺口、有限过滤再删一行，此时「第 i 个点」的 ``i`` 既不是
    df 位置也不是 df 标签。若把 ``df.index[i]`` 写回成 ``i``，两个点的明细会
    双双错位（第一个点查 label 0 落空、第二个点查到邻居 label 1）。
    """

    def _frame(self):
        return pd.DataFrame({
            'X_COORD': [0.0, 0.0, np.inf, 10.0],
            'Y_COORD': [0.0, 0.0, 5.0, 10.0],
            # label1 红 P1+P2；label2（inf 坐标）红 P1；label3 只红 P2
            'P1': [-1.0, -5.0, -9.0, 5.0],
            'P2': [20.0, 30.0, 9.0, -9.0],
            'SW_Bin': [1, 2, 2, 2],
        }, index=[0, 1, 2, 3])

    def _fail_cells(self, df):
        from apps.analysis.services.statistics import detect_fail_data
        # 生产里 fail_cells 来自**未过滤全帧**的解析缓存，键是原始 index 标签
        _idx, _cols, fail_cells = detect_fail_data(df, META)
        return fail_cells

    def test_frame_keys_the_fail_cells_dict_by_index_label(self):
        # 夹具自检：fail_cells 必须同时含被去重的 label1、被过滤的 label2、以及 label3。
        # 键是 index 标签；值末尾那项 SW_Bin 是 bin≠1 的记账列，_fail_item_index 会剔除。
        fail_cells = self._fail_cells(self._frame())

        self.assertEqual(sorted(fail_cells), [1, 2, 3])
        self.assertEqual(fail_cells[1], ['P1', 'P2', 'SW_Bin'])
        self.assertEqual(fail_cells[2], ['P1', 'SW_Bin'])
        self.assertEqual(fail_cells[3], ['P2', 'SW_Bin'])

    def test_latest_row_kept_and_its_fail_detail_lands_on_the_right_die(self):
        df = self._frame()
        out = compute_wafer_map_data(df, META, 'P1', 'result', 'X_COORD',
                                     'Y_COORD', self._fail_cells(df))
        points = out['points']

        # 去重取最新一次：(0,0) 的值是 label1 的 -5，不是 label0 的 -1
        self.assertEqual([(p['x'], p['y']) for p in points],
                         [(0.0, 0.0), (10.0, 10.0)])
        self.assertTrue(all('fail_first' in p for p in points),
                        '有点缺 fail_first：按位置取明细会落到被淘汰的 label0 上')
        self.assertEqual([p['fail_first']['param'] for p in points],
                         ['P1', 'P2'])
        self.assertEqual([p['fail_first']['value'] for p in points],
                         [-5.0, -9.0])
        self.assertEqual([p['fail_last']['param'] for p in points],
                         ['P2', 'P2'])
        self.assertEqual([p['fail_last']['value'] for p in points],
                         [30.0, -9.0])
        self.assertNotIn('only_bin_fail', points[0])
        # label2（inf 坐标、红 P1）被过滤掉 ⇒ 只剩两个点，明细无从挂上
        self.assertEqual(len(points), 2)
        self.assertEqual(out['dedupe']['rows_after'], 3)
        self.assertEqual(out['stats']['total'], 2)

    def test_positional_index_would_misattribute_the_detail(self):
        """把 ``df.index[i]`` 写回成 ``i`` 会怎样——在本用例里重演一遍而不是靠读者推。

        去重留下 index 缺口、有限过滤再删一行，此时「第 i 个点」的 ``i`` 既不是
        帧位置也不是 index 标签：位置化写法让第一个点查 label 0（被淘汰的那条）
        ⇒ 明细整块丢失，第二个点查 label 1 ⇒ 拿到邻居 die 的 P1/-5。
        """
        df = self._frame()
        fail_cells = self._fail_cells(df)
        out = compute_wafer_map_data(df, META, 'P1', 'result', 'X_COORD',
                                     'Y_COORD', fail_cells)
        deduped, _info = dedupe_by_coordinate(df, 'X_COORD', 'Y_COORD')
        filtered = deduped.iloc[np.flatnonzero(
            finite_coordinate_mask(deduped, 'X_COORD', 'Y_COORD'))]

        self.assertEqual(filtered.index.tolist(), [1, 3])
        positional = [fail_cells.get(i) for i in range(len(filtered))]
        # 位置化：i=0 → label 0 不在 fail_cells（被淘汰）；i=1 → 借到 label 1 的
        self.assertEqual(positional, [None, ['P1', 'P2', 'SW_Bin']])
        # 标签化（生产写法）：两个点各自命中
        label_based = [fail_cells.get(filtered.index[i])
                       for i in range(len(filtered))]
        self.assertEqual(label_based,
                         [['P1', 'P2', 'SW_Bin'], ['P2', 'SW_Bin']])

        # 重演一遍查找点本身：把 df.index[i] 换成 i 会产出什么
        from apps.analysis.services.data_services.wafer_map import _fail_item_index
        info = _fail_item_index(filtered, META, fail_cells)
        first_params = lambda key_fn: [  # noqa: E731
            info.get(key_fn(i), {}).get('fail_first', {}).get('param')
            for i in range(len(filtered))]
        self.assertEqual(first_params(lambda i: i), [None, 'P1'],
                         '位置化的期望结果（第一个点丢明细、第二个点借邻居）')
        self.assertEqual(first_params(lambda i: filtered.index[i]), ['P1', 'P2'])
        self.assertEqual([p['fail_first']['param'] for p in out['points']],
                         ['P1', 'P2'], '生产输出必须走标签化那一支')

    def test_superseded_retest_detail_does_not_leak_to_the_kept_die(self):
        # label0（被去重淘汰）即便也红，也不得出现在任何点上
        df = self._frame().copy()
        df.loc[0, 'SW_Bin'] = 2
        df.loc[0, 'P1'] = -7.0
        out = compute_wafer_map_data(df, META, 'P1', 'result', 'X_COORD',
                                     'Y_COORD', self._fail_cells(df))

        first = out['points'][0]
        self.assertEqual(first['fail_first']['value'], -5.0,
                         '取到 -7.0 说明用的是被淘汰的 label0')


class ZonalYieldFiniteCoordinateTests(SimpleTestCase):
    """S7：分区几何与分区计数只用有限坐标。"""

    def test_geometry_is_finite_when_a_row_has_infinite_x(self):
        df = pd.DataFrame({'X_COORD': [-10.0, 10.0, 0.0, np.inf],
                           'Y_COORD': [-10.0, 10.0, 0.0, 5.0],
                           'P1': [1.0, 2.0, 3.0, 4.0],
                           'SW_Bin': [1, 1, 1, 2]})
        response = _post_zonal(df)

        self.assertEqual(response.status_code, 200, response.content)
        wafer = response.data['wafer']
        self.assertIsNotNone(wafer)
        for key in ('center_x', 'center_y', 'radius'):
            self.assertIsNotNone(wafer[key], f'{key} 被 clean_data 清成 null')
            self.assertTrue(math.isfinite(wafer[key]), f'{key}={wafer[key]!r}')
        self.assertEqual(wafer['center_x'], 0.0)

    def test_zone_totals_and_geometry_cover_the_same_die(self):
        # 老口径：inf 行被 compute_wafer_zone_stats 跳过、但把外接圆推到 inf，
        # 于是「分区总数」与「画出来的圆」不再是同一批 die。
        df = pd.DataFrame({'X_COORD': [-10.0, 10.0, 0.0, np.inf, -np.inf],
                           'Y_COORD': [-10.0, 10.0, 0.0, 5.0, -5.0],
                           'P1': [1.0, 2.0, 3.0, 4.0, -1.0],
                           'SW_Bin': [1, 1, 1, 2, 2]})
        response = _post_zonal(df)

        zones = response.data['zones']
        wafer = response.data['wafer']
        self.assertIsNotNone(wafer, '外接圆被 inf 推成 null（clean_data 清了 inf）')
        self.assertTrue(math.isfinite(wafer['radius']),
                        f"radius={wafer['radius']!r}")
        self.assertEqual(sum(z['total'] for z in zones), 3)

    def test_all_nonfinite_coordinates_degrade_to_null_wafer_and_empty_zones(self):
        df = pd.DataFrame({'X_COORD': [np.inf, np.nan],
                           'Y_COORD': [np.nan, np.inf],
                           'P1': [1.0, 2.0],
                           'SW_Bin': [1, 2]})
        response = _post_zonal(df)

        self.assertEqual(response.status_code, 200, response.content)
        self.assertIsNone(response.data['wafer'])
        self.assertEqual(response.data['zones'], [])

    def test_finite_frames_are_unaffected_by_the_predicate(self):
        # 回归护栏：全有限 CP 帧的分区/几何结果必须与改动前逐字一致。
        # 两角 die 落在外接圆外（dist 14.14 > 10.8）⇒ 兜底档边缘区，中心 die 唯一。
        df = pd.DataFrame({'X_COORD': [-10.0, 10.0, 0.0],
                           'Y_COORD': [-10.0, 10.0, 0.0],
                           'P1': [1.0, 2.0, -3.0],
                           'SW_Bin': [1, 1, 2]})
        response = _post_zonal(df)

        zones = response.data['zones']
        self.assertEqual([(z['total'], z['pass'], z['fail']) for z in zones],
                         [(1, 0, 1), (0, 0, 0), (2, 2, 0)])
        self.assertIsNone(zones[1]['yield'])
        self.assertEqual(response.data['wafer']['radius'], 10.8)
        self.assertEqual(response.data['dedupe']['rows_after'], 3)
