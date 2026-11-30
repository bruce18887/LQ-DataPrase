"""A4：UPH 的有效测试时间必须是「正的有限值」，与注释同义。

旧代码（``uph.py:153``）：注释写 ``positive, finite``，判据却是
``per_unit_seconds.notna() & (per_unit_seconds > 0)`` —— ``inf > 0`` 为真，
一个 inf 的 Test_Time 就能把 ``mean`` 拖成 inf，``UPH = total / inf * 3600``
静默归零；而 ``-inf``/NaN 只是被 ``> 0`` 顺带挡住，不是按「有限」判的。

判据表（Test_Time 单位 s，单站点；期望值按
``UPH = 3600 * site_count / avg_test_time``）：

| 档位 | Test_Time | total_tested | avg | UPH |
|---|---|---|---|---|
| 全 inf | [inf, inf, inf] | 0 | - | 0（空态 + 告警） |
| 混合 | [4, inf, 5, -1, 0, nan] | 2 | 4.5 | 800.0 |
| 真实样本量 1000 | 900×4 + 90×inf + 10×nan | 900 | 4.0 | 900.0 |

runner: ``python -X utf8 manage.py test test.backend.test_uph_finite_time``
"""
import numpy as np
import pandas as pd
from django.test import SimpleTestCase

from apps.analysis.services.statistics import compute_uph

META = {'units': {'Test_Time': 's'}}


def _frame(times):
    return pd.DataFrame({
        'Site_No': [1] * len(times),
        'Test_Time': pd.Series(times, dtype='float64'),
    })


class UphFiniteTimeTests(SimpleTestCase):
    def test_all_inf_test_time_is_unavailable_not_zero_uph_from_inf_mean(self):
        out = compute_uph(_frame([np.inf, np.inf, np.inf]), dict(META))
        self.assertEqual(out['total_tested'], 0)
        self.assertEqual(out['uph'], 0.0)
        self.assertEqual(out['source'], 'Test_Time')
        self.assertIn('无有效测试时间数据', out['warnings'])

    def test_mixed_times_ignore_inf_negative_zero_and_nan(self):
        out = compute_uph(
            _frame([4.0, np.inf, 5.0, -1.0, 0.0, np.nan]), dict(META))
        self.assertEqual(out['total_tested'], 2)
        self.assertEqual(out['avg_test_time'], 4.5)
        self.assertEqual(out['total_time_seconds'], 9.0)
        self.assertEqual(out['uph'], 800.0)
        self.assertEqual(out['by_site'], [{'site': '1', 'tested': 2, 'uph': 800.0}])

    def test_real_sample_size_excludes_nonfinite_rows(self):
        times = [4.0] * 900 + [np.inf] * 90 + [np.nan] * 10
        out = compute_uph(_frame(times), dict(META))
        self.assertEqual(out['total_tested'], 900)
        self.assertEqual(out['avg_test_time'], 4.0)
        self.assertEqual(out['uph'], 900.0)
        self.assertEqual(out['warnings'], ['100 行缺少有效测试时间，已忽略'])
