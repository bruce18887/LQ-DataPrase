"""A2：bin 统计与 ``compute_pass_yield`` 对 NaN bin 行统一口径。

旧行为（ANALYSIS-4 路由出来的同族缺陷①）：

* ``calculate_fail_bin_statistics`` 的百分比分母是 ``len(df)``，而
  ``value_counts`` 丢 NaN 键 ⇒ 一条 1/3 行无 bin 的文件，百分比只加到 66.7%；
* ``compute_pass_yield`` 用 ``total_rows - pass_count`` 算 fail ⇒ 同一批
  NaN bin 行被算成 fail，而 ``_scan_limit_cells`` 的 bin 记账刻意不算它们
  （``bin_num.notna() & (bin_num != 1)``）。

口径（A1/A3 同一条）：**缺失值既不是 pass 也不是 fail，只从分母剔除**。
判据表（SW_Bin 列；P 的规格限 [0, 10]，仅为让 dashboard 消费者能算完）：

| 档位 | SW_Bin | bin_stats | pass / fail / yield |
|---|---|---|---|
| 全 NaN | [nan, nan, nan, nan] | {} | 0 / 0 / 0.0 |
| 混合 | [1, 1, 1, 2, nan] | Bin1 3(75%) · Bin2 1(25%) | 3 / 1 / 75.0 |
| 真实样本量 5000 | 4900×Bin1 + 80×Bin7 + 20×nan | 98.393574% / 1.606426% | 4900 / 80 / 98.393574 |

消费者一起钉：dashboard summary 的 metrics 三件套、trends 的 trend_data。
``compute_yield_trend`` 的「无 bin 列」回落（``_bin_stats_and_total`` 取调用方
``total``）保持不变；但 fail 也必须从 bin_stats 推，不能再用 ``total - pass``
把无 bin 的 5 行算成 5 个 fail —— 该回归断言在
``test_bin_trend_yield.test_missing_bin_column_still_reports_the_caller_total``
里同步改为 fail=0（total 仍为 5）。

runner: ``python -X utf8 manage.py test test.backend.test_bin_yield_missing``
"""
from types import SimpleNamespace

import numpy as np
import pandas as pd
from django.test import SimpleTestCase

from apps.analysis.services.statistics import (
    calculate_fail_bin_statistics,
    compute_pass_yield,
)
from apps.analysis.services.statistics.trends import compute_yield_trend
from apps.dashboard.services import compute_dashboard_summary

META = {'format': 'CTA8290D', 'mins': {'P': 0}, 'maxs': {'P': 10}}


def _df(bins):
    return pd.DataFrame({
        'SW_Bin': pd.Series(bins, dtype='float64'),
        'P': pd.Series(np.linspace(1.0, 9.0, len(bins))),
    })


class BinStatsMissingBinTests(SimpleTestCase):
    def test_all_nan_bin_column_has_no_denominator(self):
        """全 NaN 档：没有一颗 die 有 bin 结果 ⇒ 互不判定，不给百分比。"""
        frame = _df([np.nan, np.nan, np.nan, np.nan])
        self.assertEqual(calculate_fail_bin_statistics(frame, dict(META)), {})
        self.assertEqual(
            compute_pass_yield({}, len(frame)),
            {'pass_count': 0, 'fail_count': 0, 'yield_pct': 0.0})

    def test_mixed_nan_bin_rows_are_neither_pass_nor_fail(self):
        """混合档：百分比回到 100%，NaN 行既不算 pass 也不算 fail。"""
        frame = _df([1, 1, 1, 2, np.nan])
        stats = calculate_fail_bin_statistics(frame, dict(META))
        self.assertEqual(stats, {
            1.0: {'count': 3, 'percentage': 75.0},
            2.0: {'count': 1, 'percentage': 25.0},
        })
        self.assertEqual(
            compute_pass_yield(stats, len(frame)),
            {'pass_count': 3, 'fail_count': 1, 'yield_pct': 75.0})

    def test_real_sample_size_percentages_sum_to_100(self):
        """真实样本量档：5000 行里 20 行无 bin，百分比仍加总 100。"""
        frame = _df([1] * 4900 + [7] * 80 + [np.nan] * 20)
        stats = calculate_fail_bin_statistics(frame, dict(META))
        self.assertEqual(stats[1.0], {'count': 4900, 'percentage': 98.393574})
        self.assertEqual(stats[7.0], {'count': 80, 'percentage': 1.606426})
        self.assertAlmostEqual(
            sum(s['percentage'] for s in stats.values()), 100.0, places=6)
        self.assertEqual(
            compute_pass_yield(stats, len(frame)),
            {'pass_count': 4900, 'fail_count': 80,
             'yield_pct': 98.393574})


class BinYieldConsumerTests(SimpleTestCase):
    def test_dashboard_summary_uses_judged_rows_as_denominator(self):
        """dashboard metrics：total 仍是记录数，pass/fail/yield 只按有 bin 的行算。"""
        frame = _df([1, 1, 1, 2, np.nan])
        payload = compute_dashboard_summary(
            frame,
            SimpleNamespace(id=1, filename='mix.csv', program_name='P1'),
            'CTA8290D', dict(META))
        self.assertEqual(payload['metrics'], {
            'total_rows': 5, 'pass_count': 3, 'fail_count': 1,
            'yield_pct': 75.0, 'format': 'CTA8290D',
        })

    def test_yield_trend_keeps_total_but_fail_comes_from_bin_stats(self):
        """trends：total_count 取 bin 计数之和（4），fail 不能回算成 total-pass。"""
        frame = _df([1, 1, 1, 2, np.nan])
        bin_stats = calculate_fail_bin_statistics(frame, dict(META))
        out = compute_yield_trend([{
            'bin_stats': bin_stats, 'total': len(frame), 'file_id': 1,
            'filename': 'mix.csv', 'timestamp': '',
        }])
        row = out['trend_data'][0]
        self.assertEqual(row['total_count'], 4)
        self.assertEqual(row['pass_count'], 3)
        self.assertEqual(row['fail_count'], 1)
        self.assertEqual(row['yield'], 75.0)
