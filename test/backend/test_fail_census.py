"""T1：有效到达数与“仅本项 Fail”普查。"""
import copy
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings.unit')

import django  # noqa: E402

django.setup()

import pandas as pd  # noqa: E402
from django.test import SimpleTestCase  # noqa: E402

from apps.analysis.services.statistics import (  # noqa: E402
    build_only_item_fail_mask,
    calculate_test_item_census,
    detect_fail_data,
)


def _meta():
    return {
        'format': 'CTA8290D',
        'units': {'A': 'V', 'B': 'V', 'C': 'V', 'SW_Bin': ''},
        'mins': {'A': '0', 'B': '0', 'C': '0', 'SW_Bin': ''},
        'maxs': {'A': '2', 'B': '2', 'C': '2', 'SW_Bin': ''},
    }


def _main_frame():
    return pd.DataFrame({
        'Site_No': ['1'] * 50 + ['2'] * 50,
        'SW_Bin': [99] * 94 + [1] * 6,
        'A': [3.0] * 70 + [1.0] * 30,
        'B': [1.0] * 70 + [3.0] * 24 + [1.0] * 6,
        'C': [1.0] * 100,
    })


class CensusTests(SimpleTestCase):
    def test_fixed_100_row_example(self):
        df = _main_frame()
        census = calculate_test_item_census(df, _meta())
        self.assertEqual(census['A'], {'valid_count': 100, 'only_item_fail_count': 70})
        self.assertEqual(census['B'], {'valid_count': 30, 'only_item_fail_count': 24})
        self.assertEqual(census['C'], {'valid_count': 6, 'only_item_fail_count': 0})
        mask = build_only_item_fail_mask(df, _meta(), 'B')
        self.assertEqual(int(mask.sum()), 30)
        self.assertTrue(mask.iloc[70:100].all())
        self.assertFalse(mask.iloc[:70].any())

    def test_multi_fail_is_not_only_item(self):
        df = pd.DataFrame({
            'SW_Bin': [99, 99, 1],
            'A': [3.0, 1.0, 1.0],
            'B': [3.0, 3.0, 1.0],
            'C': [1.0, 1.0, 1.0],
        })
        census = calculate_test_item_census(df, _meta())
        self.assertEqual(census['A']['only_item_fail_count'], 0)
        self.assertEqual(census['B']['only_item_fail_count'], 1)
        self.assertEqual(census['C']['valid_count'], 1)

    def test_bin_only_rows_are_excluded_from_valid(self):
        df = pd.DataFrame({
            'SW_Bin': [99, 1],
            'A': [1.0, 1.0],
            'B': [1.0, 1.0],
            'C': [1.0, 1.0],
        })
        census = calculate_test_item_census(df, _meta())
        for param in ('A', 'B', 'C'):
            self.assertEqual(census[param], {'valid_count': 1, 'only_item_fail_count': 0})

    def test_inf_fail_is_not_only_item_and_not_valid(self):
        df = pd.DataFrame({
            'SW_Bin': [99],
            'A': [1.0],
            'B': [float('inf')],
            'C': [1.0],
        })
        census = calculate_test_item_census(df, _meta())
        self.assertEqual(census['B'], {'valid_count': 0, 'only_item_fail_count': 0})
        self.assertEqual(census['A']['valid_count'], 1)

    def test_no_fail_frame(self):
        df = pd.DataFrame({
            'SW_Bin': [1, 1],
            'A': [1.0, 1.0],
            'B': [1.0, 1.0],
        })
        census = calculate_test_item_census(df, _meta())
        self.assertEqual(census['A'], {'valid_count': 2, 'only_item_fail_count': 0})
        self.assertEqual(census['B'], {'valid_count': 2, 'only_item_fail_count': 0})

    def test_shared_fail_cells_are_not_mutated(self):
        df = pd.DataFrame({'SW_Bin': [99, 1], 'A': [3.0, 1.0], 'B': [1.0, 1.0]})
        fail_indices, _cols, fail_cells = detect_fail_data(df, _meta())
        before = copy.deepcopy((list(fail_indices), dict(fail_cells)))
        calculate_test_item_census(
            df, _meta(), fail_indices=fail_indices, fail_cells=fail_cells)
        self.assertEqual(fail_indices, before[0])
        self.assertEqual(fail_cells, before[1])

    def test_total_fail_counts_multi_fail_and_uses_finite_denominator(self):
        """总 Fail 含多因失败；百分比分母是「读数有限」而非「到达」芯片数。"""
        df = pd.DataFrame({
            'SW_Bin': [99, 99, 1, 1],
            'A': [3.0, 3.0, 1.0, 1.0],   # 行0 多因(A,B)、行1 仅 A
            'B': [3.0, 1.0, 3.0, 1.0],   # 行2 Bin=1 ⇒ 不参与红格判定
            'C': [1.0, float('inf'), 1.0, 1.0],
        })
        census = calculate_test_item_census(df, _meta(), include_total_fail=True)
        self.assertEqual(census['A']['total_fail_count'], 2)
        self.assertEqual(census['A']['total_fail_percentage'], 50.0)
        # 行0(A,B) 与 行1(A,C=inf) 都是多因失败 ⇒ 没有「仅 A」的芯片
        self.assertEqual(census['A']['only_item_fail_count'], 0)
        self.assertEqual(census['B']['total_fail_count'], 1)
        self.assertEqual(census['B']['total_fail_percentage'], 25.0)
        self.assertEqual(census['B']['only_item_fail_count'], 0)
        # inf 仍是红格（总 Fail 计入），但不进有限分母：C 只有 3 个有限读数
        self.assertEqual(census['C']['total_fail_count'], 1)
        self.assertEqual(census['C']['total_fail_percentage'], 33.333333)
        # 默认契约不变：不带 total 键
        plain = calculate_test_item_census(df, _meta())
        self.assertEqual(
            set(plain['A']), {'valid_count', 'only_item_fail_count'})

    def test_fast_path_matches_series_semantics_on_mixed_dtypes(self):
        """numpy 快路径与旧 Series 实现在 bool/str/NaN/inf 上逐项相等。"""
        from apps.analysis.services.statistics.limits import (
            _finite_mask,
            _test_item_fail_context,
        )
        df = pd.DataFrame({
            'SW_Bin': [99, 1, 1, 1],
            'A': [3.0, 1.0, 1.0, 1.0],
            'B': [True, False, True, False],
            'C': ['x', '1', '2', '3'],
            'D': [1.0, float('nan'), float('inf'), 2.0],
        })
        fail_indices, _cols, fail_cells = detect_fail_data(df, _meta())
        params, _pos, first_fail, only_fail, reached_base, _no_fail, _fs = \
            _test_item_fail_context(df, _meta(), fail_indices, fail_cells)
        expected = {}
        for i, param in enumerate(params):
            finite = _finite_mask(df, param)
            expected[param] = {
                'valid_count': int((reached_base & (first_fail >= i) & finite).sum()),
                'only_item_fail_count': int(((only_fail == param) & finite).sum()),
            }
        self.assertEqual(
            calculate_test_item_census(
                df, _meta(), fail_indices=fail_indices, fail_cells=fail_cells),
            expected)
