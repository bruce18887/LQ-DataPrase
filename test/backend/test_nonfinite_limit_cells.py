"""A1：非有限读数不是「超限红格」，按「数据缺失」呈现（与 valid_count 灰色口径对齐）。

旧行为：``_scan_limit_cells`` 的越限判据是 ``col_data < min | col_data > max``。
``NaN`` 比较恒 False 侥幸安全，但 ``±inf`` 会稳定穿过 ``> max`` / ``< min`` 被涂成
超限红 —— 而同一份文件的 ``calculate_test_item_census`` 早已按 ``np.isfinite``
把它们排除在 Fail 分子/分母之外（ANALYSIS-4 ``e3977d8d``）。结果就是 browse 表头
``Fail N`` 说 0、格子却是红的（本批 ANALYSIS-4 签知里点名的「红格 + Fail 0」）。

口径（与 A2/A3 同一条）：**NaN / ±inf 既不是 pass 也不是 fail**，红格只标记
「有限且越界」的读数。

**夹具前提（实测 2026-11-30）**：红格只扫 ``Bin != 1`` 的 fail 行 —— 判据是
``fail_row_mask & (越限)``（limits.py:124-153）。所以下面所有夹具的 ``SW_Bin``
都取 2；bin 列自身也会进 ``fail_cells``（`_scan_limit_cells` 的 bin 记账），
断言因此钉「P 列有没有红」而不是整个 fail_cells 字典。判据表（P 限 [0, 10]）：

| 档位 | P 列取值 | P 列红格 |
|---|---|---|
| 全 NaN（列存在、全缺失） | [nan, nan, nan] | 0 |
| 全 inf（旧代码全红） | [inf, inf, inf] | 0 |
| 混合（有限/NaN/±inf 同列） | [5, nan, inf, 20, -inf, 0] | 仅 index 3 |
| 真实样本量 5000 行 | 100 inf + 100 nan + 50 越限 + 4750 合规 | 恰好 50 |

同一判据的第二个消费者是 ``calculate_fail_test_item_statistics``：ANALYSIS-4
路由出来的「全 inf 列仍报 percentage 100.0」同族缺陷（todo.md 记的待办②）
在 ``_scan_limit_cells`` 收口后自然归零，这里一并钉住。

runner: ``python -X utf8 manage.py test test.backend.test_nonfinite_limit_cells``
"""
import numpy as np
import pandas as pd
from django.test import SimpleTestCase

from apps.analysis.services.statistics import (
    calculate_fail_test_item_statistics,
    detect_fail_data,
)

META = {'format': 'CTA8290D', 'mins': {'P': 0}, 'maxs': {'P': 10}}


def _frame(values):
    """所有行都是 fail 行（SW_Bin=2），红格扫描才会覆盖到测试项列。"""
    return pd.DataFrame({'SW_Bin': [2] * len(values), 'P': values})


def _p_red_cells(values) -> list:
    _indices, _cols, fail_cells = detect_fail_data(
        _frame(values), dict(META))
    return sorted(idx for idx, cols in fail_cells.items() if 'P' in cols)


class NonFiniteLimitCellTests(SimpleTestCase):
    def test_all_nan_readings_are_never_red(self):
        """全 NaN 档：列存在但整列无有效读数 ⇒ P 列一格都不红。"""
        self.assertEqual(_p_red_cells([np.nan, np.nan, np.nan]), [])

    def test_all_inf_readings_are_never_red(self):
        """全 inf 档：旧代码把每一格都当越限；新口径一格都不红。"""
        self.assertEqual(_p_red_cells([np.inf, np.inf, np.inf]), [])

    def test_mixed_column_only_finite_out_of_limit_is_red(self):
        """混合档：inf/-inf 与 NaN 同列时，只有有限越限那一格红。"""
        self.assertEqual(
            _p_red_cells([5.0, np.nan, np.inf, 20.0, -np.inf, 0.0]), [3])
        _indices, fail_columns, fail_cells = detect_fail_data(
            _frame([5.0, np.nan, np.inf, 20.0, -np.inf, 0.0]), dict(META))
        self.assertEqual(fail_columns, ['P'])
        self.assertEqual(fail_cells[3], ['P', 'SW_Bin'])

    def test_real_sample_size_counts_only_finite_out_of_limit(self):
        """真实样本量档：5000 个 fail 行里只有 50 个有限越限格。"""
        values = ([np.inf] * 100 + [np.nan] * 100 + [50.0] * 50
                  + [5.0] * 4750)
        frame = pd.DataFrame({
            'SW_Bin': [2] * len(values),
            'P': pd.Series(values, dtype='float64'),
        })
        _indices, fail_columns, _fail_cells = detect_fail_data(
            frame, dict(META))
        # 每个 fail 行的 SW_Bin 各记一格；P 只记那 50 个有限越限
        self.assertEqual(fail_columns.count('P'), 50)
        self.assertEqual(fail_columns.count('SW_Bin'), 0)

    def test_nonfinite_readings_do_not_make_bin_fail_rows_disappear(self):
        """Bin 失败是另一条判据：读数缺失不把「Bin != 1」那格抹掉。"""
        frame = pd.DataFrame({
            'SW_Bin': [2, 2, 1],
            'P': [np.nan, np.inf, 5.0],
        })
        _indices, _cols, fail_cells = detect_fail_data(frame, dict(META))
        self.assertEqual(fail_cells, {0: ['SW_Bin'], 1: ['SW_Bin']})


class NonFiniteTestItemStatisticsTests(SimpleTestCase):
    """范围外同族缺陷②：全 inf 列曾被报成 percentage 100.0 的 fail 测试项。"""

    def test_all_inf_column_is_not_a_fail_test_item(self):
        self.assertEqual(
            calculate_fail_test_item_statistics(
                _frame([np.inf, np.inf, np.inf]), dict(META)),
            {})

    def test_mixed_column_reports_only_the_finite_fail(self):
        result = calculate_fail_test_item_statistics(
            _frame([np.inf, 20.0, 5.0]), dict(META))
        self.assertEqual(result, {'P': {'fail_count': 1, 'percentage': 100.0}})
