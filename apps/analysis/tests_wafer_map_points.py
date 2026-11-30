"""晶圆图点位构建的回归网（为向量化重构兜底）。

``compute_wafer_map_data`` 历史上逐行 ``df.loc[idx, col]`` 取 5–6 列，
10 万行实测约 4.7s 且产 7.6MB JSON。向量化改写属于**行为保持**重构，
因此这里先把「输出必须逐字段一致」钉死，再加一条量级性能守卫。
"""
import time

import numpy as np
import pandas as pd
from django.test import SimpleTestCase

from apps.analysis.services.data_services import compute_wafer_map_data


def _meta():
    return {'format': 'CTA8290D',
            'mins': {'P1': '0'}, 'maxs': {'P1': '10'}, 'units': {'P1': 'mV'}}


class WaferMapPointsShapeTests(SimpleTestCase):
    """点集的字段、顺序、跳过规则与状态判定。"""

    def test_point_fields_and_order_match_rows(self):
        df = pd.DataFrame({
            'X_COORD': [0.0, 10.0, 20.0],
            'Y_COORD': [0.0, 10.0, 20.0],
            'Serial_No': ['A1', 'A2', 'A3'],
            'SW_Bin': ['1', '2', '1'],
            'Site': ['1', '2', '1'],
            'P1': [1.0, -5.0, 3.0],
        })
        out = compute_wafer_map_data(df, _meta(), 'P1', 'result', 'X_COORD', 'Y_COORD')
        pts = out['points']

        self.assertEqual([(p['x'], p['y']) for p in pts],
                         [(0.0, 0.0), (10.0, 10.0), (20.0, 20.0)],
                         '点顺序必须跟随行顺序（前端 dataZoom/tooltip 依赖）')
        self.assertEqual([p['status'] for p in pts], ['Pass', 'Fail', 'Pass'])
        self.assertEqual(pts[1]['serial'], 'A2')
        self.assertEqual(pts[1]['bin'], '2')
        self.assertEqual(pts[1]['site'], '2')
        # color_by != 'site' → 不带 color_group
        self.assertNotIn('color_group', pts[0])
        self.assertEqual(out['stats']['total'], 3)
        self.assertEqual(out['stats']['fail_count'], 1)

    def test_fail_first_last_follow_file_column_order(self):
        df = pd.DataFrame({
            'X_COORD': [0.0, 1.0, 2.0],
            'Y_COORD': [0.0, 1.0, 2.0],
            'Serial_No': ['A1', 'A2', 'A3'],
            'SW_Bin': [5, 1, 5],
            'Z_LAST': [-1.0, 1.0, 1.0],
            'M_MID': [1.0, 1.0, 1.0],
            'A_FIRST': [20.0, 1.0, 1.0],
        })
        meta = {
            'format': 'CTA8290D', 'units': {},
            'mins': {'Z_LAST': '0', 'M_MID': '0', 'A_FIRST': '0'},
            'maxs': {'Z_LAST': '10', 'M_MID': '10', 'A_FIRST': '10'},
        }
        fail_cells = {0: ['SW_Bin', 'Z_LAST', 'A_FIRST'], 2: ['SW_Bin']}
        out = compute_wafer_map_data(
            df, meta, 'Z_LAST', 'result', 'X_COORD', 'Y_COORD', fail_cells=fail_cells)
        p0, p1, p2 = out['points']

        # 首/末按 df.columns 顺序（Z_LAST 在 A_FIRST 前），不是字典序。
        self.assertEqual(p0['fail_first'],
                         {'param': 'Z_LAST', 'value': -1.0, 'min': 0.0, 'max': 10.0})
        self.assertEqual(p0['fail_last'],
                         {'param': 'A_FIRST', 'value': 20.0, 'min': 0.0, 'max': 10.0})
        self.assertNotIn('fail_first', p1)
        self.assertNotIn('fail_last', p1)
        # 该 die 只有 Bin 失败：不得编造首/末测试项。
        self.assertTrue(p2.get('only_bin_fail'))
        self.assertNotIn('fail_first', p2)
        self.assertNotIn('fail_last', p2)

    def test_fail_items_align_after_coordinate_dedupe(self):
        df = pd.DataFrame({
            'X_COORD': [0.0, 0.0, 1.0],
            'Y_COORD': [0.0, 0.0, 1.0],
            'Serial_No': ['old', 'new', 'P'],
            'SW_Bin': [5, 5, 1],
            'P1': [-5.0, 30.0, 1.0],
        })
        meta = {'format': 'CTA8290D', 'units': {},
                'mins': {'P1': '0'}, 'maxs': {'P1': '10'}}
        out = compute_wafer_map_data(
            df, meta, 'P1', 'result', 'X_COORD', 'Y_COORD',
            fail_cells={0: ['SW_Bin', 'P1'], 1: ['SW_Bin', 'P1']})
        # 同坐标保留最新一行（索引 1），fail_first 必须取这一行的值。
        self.assertEqual(out['points'][0]['serial'], 'new')
        self.assertEqual(out['points'][0]['fail_first']['value'], 30.0)

    def test_color_by_site_adds_color_group(self):
        df = pd.DataFrame({'X_COORD': [0.0, 1.0], 'Y_COORD': [0.0, 1.0],
                           'Site': ['3', '4'], 'P1': [1.0, 2.0]})
        out = compute_wafer_map_data(df, _meta(), 'P1', 'site', 'X_COORD', 'Y_COORD')
        self.assertEqual([p['color_group'] for p in out['points']],
                         ['Site 3', 'Site 4'])

    def test_rows_with_non_finite_or_non_numeric_coords_are_skipped(self):
        df = pd.DataFrame({'X_COORD': [0.0, np.nan, 'abc', 30.0],
                           'Y_COORD': [0.0, 10.0, 10.0, 30.0],
                           'Site': ['1'] * 4, 'P1': [1.0] * 4})
        out = compute_wafer_map_data(df, _meta(), 'P1', 'result', 'X_COORD', 'Y_COORD')
        self.assertEqual(len(out['points']), 2)
        self.assertEqual([(p['x'], p['y']) for p in out['points']],
                         [(0.0, 0.0), (30.0, 30.0)])

    def test_skipped_rows_are_excluded_from_stats_too(self):
        """坐标非有限的行既不进 points、也不进 stats（ANALYSIS-1/S1 改了这条口径）。

        本用例原名 `test_skipped_rows_still_count_in_stats`，文档串写「stats 走全量
        判定口径、不因坐标缺而少计」，但断言只有 ``fail_count == 1``——NaN 那行
        P1=5.0 本来就在限内，改前改后都是 1，所以它当时并没有真把「走全量」钉住
        （虚增的是 ``total``/``pass_count``）。``inf`` 才是 S1 的实际伤害：它进
        total、进 Pass 分母，于是前端那条 e2e 契约「统计表『总 die』== 图 title
        的 Total」立刻对不上。这里把整份 stats 钉住，两条原断言逐字保留。
        """
        df = pd.DataFrame({'X_COORD': [0.0, np.nan], 'Y_COORD': [0.0, 1.0],
                           'Site': ['1', '1'], 'P1': [-1.0, 5.0]})
        out = compute_wafer_map_data(df, _meta(), 'P1', 'result', 'X_COORD', 'Y_COORD')
        self.assertEqual(len(out['points']), 1)
        self.assertEqual(out['stats']['fail_count'], 1)
        self.assertEqual(out['stats'], {'total': 1, 'pass_count': 0,
                                        'fail_count': 1, 'yield_pct': 0.0})

    def test_inf_coordinate_row_is_out_of_stats_total(self):
        """S1 的正题：inf 行曾进 total，把良率分母带上一条假 die。"""
        df = pd.DataFrame({'X_COORD': [0.0, 10.0, np.inf],
                           'Y_COORD': [0.0, 10.0, 5.0],
                           'Site': ['1', '1', '1'], 'P1': [-1.0, 5.0, 5.0]})
        out = compute_wafer_map_data(df, _meta(), 'P1', 'result', 'X_COORD', 'Y_COORD')

        self.assertEqual(len(out['points']), 2)
        self.assertEqual(out['stats']['total'], 2)
        self.assertEqual(out['stats']['pass_count'], 1)
        self.assertEqual(out['stats']['fail_count'], 1)
        self.assertEqual(out['stats']['yield_pct'], 50.0)

    def test_string_typed_coord_columns_are_coerced(self):
        """解析器给出的坐标列常是 object（字符串数字），必须能用。"""
        df = pd.DataFrame({'X_COORD': ['0', '10'], 'Y_COORD': ['0', '10'],
                           'Site': ['1', '1'], 'P1': [1.0, 2.0]})
        out = compute_wafer_map_data(df, _meta(), 'P1', 'result', 'X_COORD', 'Y_COORD')
        self.assertEqual([p['x'] for p in out['points']], [0.0, 10.0])

    def test_bool_site_column_is_stringified_not_summed(self):
        df = pd.DataFrame({'X_COORD': [0.0, 1.0], 'Y_COORD': [0.0, 1.0],
                           'Site': [True, False], 'P1': [1.0, 2.0]})
        out = compute_wafer_map_data(df, _meta(), 'P1', 'result', 'X_COORD', 'Y_COORD')
        self.assertEqual([p['site'] for p in out['points']], ['True', 'False'])

    def test_geometry_is_none_without_any_valid_point(self):
        df = pd.DataFrame({'X_COORD': [np.nan], 'Y_COORD': [np.nan],
                           'Site': ['1'], 'P1': [1.0]})
        out = compute_wafer_map_data(df, _meta(), 'P1', 'result', 'X_COORD', 'Y_COORD')
        self.assertEqual(out['points'], [])
        self.assertIsNone(out['wafer'])

    def test_no_param_uses_global_judgement(self):
        df = pd.DataFrame({'X_COORD': [0.0, 10.0], 'Y_COORD': [0.0, 10.0],
                           'Site': ['1', '1'], 'P1': [5.0, -9.0]})
        out = compute_wafer_map_data(df, _meta(), None, 'result', 'X_COORD', 'Y_COORD')
        self.assertEqual([p['status'] for p in out['points']], ['Pass', 'Fail'])

    def test_duplicate_columns_do_not_yield_dataframe_rows(self):
        """重名列经视图层去重后仍取单列；此处直接给重名列，必须不崩。"""
        df = pd.DataFrame(np.array([[0.0, 0.0, 1.0], [10.0, 10.0, 2.0]]),
                          columns=['X_COORD', 'X_COORD', 'P1'])
        df['Site'] = ['1', '2']
        out = compute_wafer_map_data(df, _meta(), 'P1', 'result', 'X_COORD', 'X_COORD')
        self.assertEqual(len(out['points']), 2)

    def test_param_selected_adds_pointwise_value(self):
        """选中判定参数时逐点补 value（参数值着色的数据源）。"""
        df = pd.DataFrame({
            'X_COORD': [0.0, 10.0, 20.0],
            'Y_COORD': [0.0, 10.0, 20.0],
            'Site': ['1', '1', '1'],
            'P1': [1.0, -5.0, 3.0],
        })
        out = compute_wafer_map_data(df, _meta(), 'P1', 'result', 'X_COORD', 'Y_COORD')
        self.assertEqual([p['value'] for p in out['points']], [1.0, -5.0, 3.0])

    def test_value_nan_points_omit_field(self):
        """参数列 NaN/非数值的点省略 value 字段（前端归入「无值」灰档）。"""
        df = pd.DataFrame({
            'X_COORD': [0.0, 10.0, 20.0],
            'Y_COORD': [0.0, 10.0, 20.0],
            'Site': ['1', '1', '1'],
            'P1': [1.0, None, 'abc'],
        })
        out = compute_wafer_map_data(df, _meta(), 'P1', 'result', 'X_COORD', 'Y_COORD')
        self.assertEqual(out['points'][0]['value'], 1.0)
        self.assertNotIn('value', out['points'][1])
        self.assertNotIn('value', out['points'][2])

    def test_no_param_omits_value(self):
        """未选参数（全局判定）不下发 value——省 payload。"""
        df = pd.DataFrame({
            'X_COORD': [0.0, 10.0], 'Y_COORD': [0.0, 10.0],
            'Site': ['1', '1'], 'P1': [1.0, 2.0],
        })
        out = compute_wafer_map_data(df, _meta(), None, 'result', 'X_COORD', 'Y_COORD')
        for p in out['points']:
            self.assertNotIn('value', p)

    def test_value_ignores_color_by(self):
        """value 与 color_by 解耦：选参数时无论着色模式都下发。"""
        df = pd.DataFrame({
            'X_COORD': [0.0, 10.0], 'Y_COORD': [0.0, 10.0],
            'Site': ['1', '2'], 'P1': [1.0, 2.0],
        })
        out = compute_wafer_map_data(df, _meta(), 'P1', 'site', 'X_COORD', 'Y_COORD')
        self.assertEqual([p['value'] for p in out['points']], [1.0, 2.0])

    def test_value_index_aligns_with_coords_mask(self):
        """坐标被剔除的行不产生点，value 不得错位（掩码对齐）。"""
        df = pd.DataFrame({
            'X_COORD': [0.0, np.nan, 20.0],
            'Y_COORD': [0.0, 10.0, 20.0],
            'Site': ['1', '1', '1'],
            'P1': [1.0, 99.0, 3.0],
        })
        out = compute_wafer_map_data(df, _meta(), 'P1', 'result', 'X_COORD', 'Y_COORD')
        self.assertEqual([p['value'] for p in out['points']], [1.0, 3.0])

    def test_label_columns_are_cast_only_for_valid_rows(self):
        """B7：标签列的 str 化只对有效坐标行发生（无效行不再整列转串）。

        列值用会记账的 ``__str__`` 对象：旧实现整列 ``astype(str)`` ⇒ 每列 100 次；
        新实现按 valid 切片 ⇒ 每列 1 次。三列合计 300 → 3。
        """
        calls = []

        class _Tracked:
            def __init__(self, text):
                self.text = text

            def __str__(self):
                calls.append(self.text)
                return self.text

        n = 100
        df = pd.DataFrame({
            'X_COORD': [0.0] + [np.nan] * (n - 1),
            'Y_COORD': [0.0] * n,
            'Serial_No': [_Tracked(f'S{i}') for i in range(n)],
            'SW_Bin': [_Tracked('1') for _ in range(n)],
            'Site': [_Tracked('2') for _ in range(n)],
            'P1': [1.0] * n,
        })
        out = compute_wafer_map_data(df, _meta(), 'P1', 'site', 'X_COORD', 'Y_COORD')
        self.assertEqual([p['serial'] for p in out['points']], ['S0'])
        self.assertEqual(calls, ['S0', '1', '2'],
                         f'标签列被 str 化 {len(calls)} 次，应只转有效行（3 列 × 1 行）')


class WaferMapBuildSpeedGuardTests(SimpleTestCase):
    """量级守卫：向量化前 50k 行约 2.3s，向量化后应远低于该量级。

    给 6× 余量（阈值 2.0s）以免慢盘/CI 抖动误报；它仍能在有人退回逐行
    ``df.loc`` 时立刻变红。
    """

    def test_50k_rows_build_under_two_seconds(self):
        n = 50_000
        rng = np.random.default_rng(7)
        # 坐标刻意全覆盖且唯一：随机整数会撞出重复坐标，被入口去重掉之后
        # 点数恒小于 n，这条守卫就不再是「50k 行建 50k 点」的量级断言。
        df = pd.DataFrame({
            'X_COORD': (np.arange(n) % 300).astype(float),
            'Y_COORD': (np.arange(n) // 300).astype(float),
            'Serial_No': [f'S{i}' for i in range(n)],
            'HardBin': rng.choice(['1', '2', '3'], n),
            'Site': rng.choice(['1', '2', '3', '4'], n),
            'P1': rng.normal(5, 1, n),
        })
        started = time.perf_counter()
        out = compute_wafer_map_data(df, _meta(), 'P1', 'site', 'X_COORD', 'Y_COORD')
        elapsed = time.perf_counter() - started

        self.assertEqual(len(out['points']), n)
        self.assertLess(elapsed, 2.0,
                        f'50k 行构建耗时 {elapsed:.2f}s，疑似退回逐行 df.loc')
