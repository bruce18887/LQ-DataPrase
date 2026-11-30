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
        # A1（2026-11-30）起 inf 不再判红：这一行没有测试项失败，只剩 Bin!=1
        # ⇒ 按既有「bin_only 行不到达测试项」规则，A 也不再算 valid（旧值 1）。
        self.assertEqual(census['A']['valid_count'], 0)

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
        # 行0(A,B) 是多因失败；行1 的 C=inf 自 A1（2026-11-30）起不再是红格，
        # 于是行1 只剩 A 一项 ⇒ 是一颗「仅 A」的芯片（旧值 0）。
        self.assertEqual(census['A']['only_item_fail_count'], 1)
        self.assertEqual(census['B']['total_fail_count'], 1)
        self.assertEqual(census['B']['total_fail_percentage'], 25.0)
        self.assertEqual(census['B']['only_item_fail_count'], 0)
        # inf 既是红格也不是有限读数 ⇒ 分子分母同框后两边都不计（S5）：
        # C 只有 3 个有限读数、0 个有限越限
        self.assertEqual(census['C']['total_fail_count'], 0)
        self.assertEqual(census['C']['total_fail_percentage'], 0.0)
        # 默认契约不变：不带 total 键
        plain = calculate_test_item_census(df, _meta())
        self.assertEqual(
            set(plain['A']), {'valid_count', 'only_item_fail_count'})

    def test_all_inf_column_reports_no_fail_and_no_zero_percent_pair(self):
        """整列 ±inf：判红却无有限读数 —— 不得「Fail 3 配 0.00%」（评审 S5）。

        旧实现分子把 inf 数成失败（3 颗）、分母按有限读数算（0 颗），
        `if finite_count else 0.0` 把 3/0 兜成 **0.0%** —— 表上就是
        「这颗测试项挂了 3 次，挂率 0%」的自相矛盾读数。
        """
        df = pd.DataFrame({
            'SW_Bin': [99, 99, 99],
            'A': [1.0, 1.0, 1.0],
            'B': [1.0, 1.0, 1.0],
            'C': [float('inf'), float('inf'), float('inf')],
        })
        # 对照组：夹具本身确实带毒 —— inf 越限在 A1（2026-11-30）**之前**是真红；
        # 现在非有限读数按「数据缺失」处理，只剩 Bin!=1 那一格。普查侧的有限分母
        # 口径不变：整列 inf ⇒ 有限读数 0 ⇒ 比率 None（本用例继续钉这一条）。
        _idx, _cols, fail_cells = detect_fail_data(df, _meta())
        self.assertEqual([sorted(fail_cells[i]) for i in (0, 1, 2)],
                         [['SW_Bin']] * 3)

        census = calculate_test_item_census(df, _meta(), include_total_fail=True)
        self.assertEqual(census['C']['total_fail_count'], 0,
                         '非有限读数不进分子')
        self.assertIsNone(census['C']['total_fail_percentage'],
                          '一个有限读数都没有 ⇒ 比率无定义，不是 0.0%')
        # 同帧的另两个计数早就按有限框算 —— 三者口径必须一致
        self.assertEqual(census['C']['valid_count'], 0)
        self.assertEqual(census['C']['only_item_fail_count'], 0)

    def test_total_fail_percentage_shares_the_finite_frame(self):
        """混框：inf 越限不进分子，真实有限越限照常计数（既不高估也不归零）。"""
        df = pd.DataFrame({
            'SW_Bin': [99, 99, 1, 1],             # 后两行 Bin=1：合格但进分母
            'A': [3.0, float('inf'), 1.0, 1.0],    # 1 颗有限越限 + 1 颗 inf 越限
            'B': [1.0, 1.0, 1.0, 1.0],
            'C': [float('nan'), 1.0, 1.0, 1.0],    # 空值既不红也不进分母
        })
        census = calculate_test_item_census(df, _meta(), include_total_fail=True)
        # 分子 1 / 分母 3（有限读数）= 33.333333%
        #   旧实现分子 2（inf 也算失败）⇒ 66.666667%（高估一倍）
        #   把分母改成 len(df)=4 的另一头错法 ⇒ 25%（低估）
        self.assertEqual(census['A']['total_fail_count'], 1)
        self.assertEqual(census['A']['total_fail_percentage'], 33.333333)
        # 那颗有限越限仍留在「仅本项 Fail」与「有效」里 ⇒ 不是整列一笔勾销
        self.assertEqual(census['A']['only_item_fail_count'], 1)
        self.assertEqual(census['A']['valid_count'], 3)
        # NaN 列：不进分子也不进分母，但分母非 0 ⇒ 比率是 0.0 而不是 None
        self.assertEqual(census['C']['total_fail_count'], 0)
        self.assertEqual(census['C']['total_fail_percentage'], 0.0)

    def test_labels_and_positions_stay_aligned_on_a_gapped_index(self):
        """``fail_cells`` 是 index **标签**键、有限掩码是**位置**数组（lessons 2026-11-28）。

        去重/过滤后的帧 index 有缺口甚至乱序；把标签当行号用就会静默错位，
        于是分子数到别的芯片。这条钉住标签→位置的换算。
        """
        df = pd.DataFrame(
            {
                'SW_Bin': [99, 99, 1, 1],
                'A': [3.0, float('inf'), 1.0, 1.0],
                'B': [1.0, 1.0, 1.0, 1.0],
                'C': [1.0, 1.0, 1.0, 1.0],
            },
            index=[10, 3, 77, 5],
        )
        _idx, _cols, fail_cells = detect_fail_data(df, _meta())
        # A 判红的只剩标签 10（3.0，位置 0）；标签 3 的 inf 自 A1（2026-11-30）
        # 起不再红，但它仍因 Bin!=1 留在红格表里（只剩 SW_Bin）——标签≠行号仍
        # 承重：若把标签当位置，A 的有限越限会数到位置 3/2 上。
        self.assertEqual(sorted(fail_cells), [3, 10])
        self.assertEqual(sorted(fail_cells[3]), ['SW_Bin'])
        self.assertEqual(sorted(fail_cells[10]), ['A', 'SW_Bin'])
        census = calculate_test_item_census(df, _meta(), include_total_fail=True)
        self.assertEqual(census['A']['total_fail_count'], 1)
        self.assertEqual(census['A']['total_fail_percentage'], 33.333333)
        self.assertEqual(census['A']['valid_count'], 3)

    def test_undefined_percentage_never_ships_with_a_nonzero_count(self):
        """None ⟺ 该列一个有限读数都没有 ⟹ ``total_fail_count`` 必为 0。

        消费契约（不在本文件实现、但由这条钉住）：``apps/dashboard/services.py``
        对普查值做裸 ``float(...)``，靠「only 与 total 都是 0 就跳过」挡住 None；
        这条不变量一旦破了，``/api/v1/summary/`` 就是 TypeError → 500。
        """
        df = pd.DataFrame({
            'SW_Bin': [99, 99, 1, 1],
            'A': [float('inf')] * 4,          # 判红 + 无有限读数 → None
            'B': [float('nan')] * 4,          # 不判红 + 无有限读数 → None
            'C': [3.0, 1.0, 1.0, 1.0],        # 有限越限 → 数值百分比
        })
        census = calculate_test_item_census(df, _meta(), include_total_fail=True)
        self.assertIsNone(census['A']['total_fail_percentage'])
        self.assertIsNone(census['B']['total_fail_percentage'])
        self.assertEqual(census['C']['total_fail_percentage'], 25.0)
        for param, counts in census.items():
            pct = counts['total_fail_percentage']
            if pct is None:
                self.assertEqual(counts['total_fail_count'], 0, param)
                self.assertEqual(counts['only_item_fail_count'], 0, param)
                continue
            self.assertIsInstance(pct, float, param)
            self.assertLessEqual(pct, 100.0, param)   # 分子 ⊆ 分母
            if counts['total_fail_count']:
                self.assertGreater(pct, 0.0, param)   # 有 Fail 就不该报 0%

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
        params, _pos, first_fail, only_fail, reached_base, _no_fail, fail_sets = \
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
        # 总 Fail 走同一条参考路径：按 index **标签**判「该行该项红」，再与 Series
        # 版有限掩码（同样带标签）取交 —— 与快路径的「isin 标签 → 位置 ∧ finite」
        # 是两套机制，结果必须逐项相等（bool/str/NaN/inf 四种列都在里面）。
        for param in params:
            fails = pd.Series(
                [param in fail_sets.get(idx, set()) for idx in df.index],
                index=df.index, dtype=bool)
            finite = _finite_mask(df, param)
            finite_count = int(finite.sum())
            total = int((fails & finite).sum())
            expected[param]['total_fail_count'] = total
            expected[param]['total_fail_percentage'] = (
                round(total / finite_count * 100, 6) if finite_count else None)
        self.assertEqual(
            calculate_test_item_census(
                df, _meta(), fail_indices=fail_indices, fail_cells=fail_cells,
                include_total_fail=True),
            expected)
