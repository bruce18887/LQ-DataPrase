"""A3：``compute_wafer_fail_data`` 对 NaN/±inf 读数统一为「缺失，不判定」。

旧行为（ANALYSIS-4 路由出来的同族缺陷③，方向相反的同一类）：

* ``NaN`` 与规格限比较恒 False ⇒ 被算成 **pass**；
* ``±inf`` 穿过 ``< min`` / ``> max`` ⇒ 被算成 **fail**。

两种都不是「这颗 die 有有效读数」。按 A2 的结论对齐：**缺失值既不是 pass
也不是 fail，只从分母剔除**；fail 掩码只标记「有限且越界」。

判据表（P 的规格限 [0, 10]；全局模式两列 P1/P2 同限）：

| 档位 | 输入 | total / pass / fail / yield |
|---|---|---|
| 全 NaN | [nan, nan, nan] | 0 / 0 / 0 / 0.0 |
| 全 inf | [inf, inf, inf] | 0 / 0 / 0 / 0.0 |
| 混合 | [5, nan, inf, 20, -inf, 0] | 3 / 2 / 1 / 66.666667 |
| 真实样本量 4800 判定 | 100 inf + 100 nan + 50 越限 + 4750 合规 | 4800 / 4750 / 50 / 98.958333 |
| 全局混合 | P1/P2 各一行缺失（另一列有读数） | 5 / 3 / 2 / 60.0 |
| 全局全缺失 | P1/P2 同一行都缺失 | 该行不进分母 |

全局模式的判据是「**至少一个**有规格限的列给出有限读数」而不是「每一列都有限」：
后者会把真实 CP 文件里被稀疏列波及的 die 整片剔除（2026-11-30 实测：按列 AND
时 15103 颗 die 全被清零，`test_duplicate_coordinates` 直接红）。缺失的列不产生
fail，也不把「其他列有读数」的 die 赶出分母。

``fail_mask`` 本身一并钉住：inf 不再是 True；缺失行只是 False（该二元契约的
下游消费者——晶圆图点位与分区统计——仍按「非 fail 即 pass」呈现，属既有
可视化契约，本项不改结构）。``compute_wafer_map_data`` 的 stats 由本函数提供，
所以它的 total 也会随判定数下降：这是与「红格/普查同一有限框」对齐的结果。

runner: ``python -X utf8 manage.py test test.backend.test_wafer_fail_missing``
"""
import numpy as np
import pandas as pd
from django.test import SimpleTestCase

from apps.analysis.services.statistics import compute_wafer_fail_data

META = {'format': 'CTA8290D', 'mins': {'P': 0}, 'maxs': {'P': 10}}


class WaferFailMissingValueTests(SimpleTestCase):
    def _stats(self, values, param='P'):
        frame = pd.DataFrame({param: pd.Series(values, dtype='float64')})
        mask, stats = compute_wafer_fail_data(frame, dict(META), param)
        return mask, stats

    def test_all_nan_readings_are_not_judged(self):
        """全 NaN 档：没有一颗 die 有有效读数 ⇒ 不给良率，也不报 fail。"""
        mask, stats = self._stats([np.nan, np.nan, np.nan])
        self.assertEqual(stats, {'total': 0, 'pass_count': 0,
                                 'fail_count': 0, 'yield_pct': 0.0})
        self.assertEqual(mask.tolist(), [False, False, False])

    def test_all_inf_readings_are_not_judged(self):
        """全 inf 档：旧代码全判 fail；新口径同样「缺失，不判定」。"""
        mask, stats = self._stats([np.inf, np.inf, np.inf])
        self.assertEqual(stats, {'total': 0, 'pass_count': 0,
                                 'fail_count': 0, 'yield_pct': 0.0})
        self.assertEqual(mask.tolist(), [False, False, False])

    def test_mixed_readings_only_finite_out_of_limit_fails(self):
        """混合档：NaN/±inf 不进分母；有限的 5/20/0 判定为 pass/pass/fail。"""
        mask, stats = self._stats([5.0, np.nan, np.inf, 20.0, -np.inf, 0.0])
        self.assertEqual(stats, {'total': 3, 'pass_count': 2,
                                 'fail_count': 1, 'yield_pct': 66.666667})
        self.assertEqual(mask.tolist(),
                         [False, False, False, True, False, False])

    def test_real_sample_size_uses_judged_rows(self):
        """真实样本量档：4800 颗有有效读数，其中 50 颗有限越限。"""
        values = ([np.inf] * 100 + [np.nan] * 100 + [50.0] * 50
                  + [5.0] * 4750)
        mask, stats = self._stats(values)
        self.assertEqual(stats, {'total': 4800, 'pass_count': 4750,
                                 'fail_count': 50, 'yield_pct': 98.958333})
        self.assertEqual(int(mask.sum()), 50)

    def test_global_mode_counts_dies_with_at_least_one_finite_reading(self):
        """全局模式：任一列缺失不影响其他列给出的判定；全缺失行不进分母。"""
        frame = pd.DataFrame({
            'P1': pd.Series([5.0, np.nan, 5.0, 20.0, 5.0, np.nan]),
            'P2': pd.Series([5.0, 5.0, np.inf, 5.0, 30.0, np.inf]),
        })
        meta = {'format': 'CTA8290D',
                'mins': {'P1': 0, 'P2': 0}, 'maxs': {'P1': 10, 'P2': 10}}
        mask, stats = compute_wafer_fail_data(frame, meta, None)
        # r0 pass；r1 由 P2 判 pass；r2 由 P1 判 pass（P2=inf 不产生 fail）；
        # r3/r4 各有一列有限越限；r5 两列都无有效读数 ⇒ 不判定
        self.assertEqual(stats, {'total': 5, 'pass_count': 3,
                                 'fail_count': 2, 'yield_pct': 60.0})
        self.assertEqual(mask.tolist(), [False, False, False, True, True, False])
