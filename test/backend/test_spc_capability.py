import os
import sys
import warnings

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings.unit')

import django
django.setup()

import numpy as np
import pandas as pd
from django.test import SimpleTestCase

from apps.analysis.services.spc.capability import compute_capability_trend
from apps.common.user_settings import CpkThresholds, DEFAULT_CPK_THRESHOLDS


MD = {'mins': {'P': '0'}, 'maxs': {'P': '20'}}


class CapabilityTrendTests(SimpleTestCase):
    def test_known_cp_and_cpk_use_population_std(self):
        df = pd.DataFrame({'Serial_No': ['a', 'b', 'c'], 'P': [9.0, 10.0, 11.0]})
        result = compute_capability_trend(df, MD, 'P', 100, DEFAULT_CPK_THRESHOLDS, 'Serial_No')
        point = result['points'][0]
        self.assertAlmostEqual(point['mean'], 10.0)
        self.assertAlmostEqual(point['std'], np.std([9, 10, 11], ddof=0))
        self.assertAlmostEqual(point['cp'], 20 / (6 * point['std']))
        self.assertAlmostEqual(point['cpk'], point['cp'])

    def test_tail_group_is_retained_and_marked(self):
        df = pd.DataFrame({'P': np.arange(250, dtype=float)})
        result = compute_capability_trend(df, MD, 'P', 100)
        self.assertEqual([p['total_n'] for p in result['points']], [100, 100, 50])
        self.assertTrue(result['points'][-1]['is_tail'])
        self.assertFalse(result['points'][0]['is_tail'])

    def test_constant_value_returns_null_indices(self):
        df = pd.DataFrame({'P': [10.0, 10.0, 10.0]})
        point = compute_capability_trend(df, MD, 'P', 100)['points'][0]
        self.assertIsNone(point['cp'])
        self.assertIsNone(point['cpk'])
        self.assertEqual(point['cpk_level'], 'N/A')

    def test_large_constant_value_has_finite_mean_zero_std_and_no_warnings(self):
        df = pd.DataFrame({'P': np.full(20, 1e308)})
        with warnings.catch_warnings(record=True) as caught:
            warnings.simplefilter('always')
            point = compute_capability_trend(df, MD, 'P', 100)['points'][0]
        self.assertEqual(caught, [])
        self.assertTrue(np.isfinite(point['mean']))
        self.assertEqual(point['mean'], 1e308)
        self.assertEqual(point['std'], 0.0)
        self.assertIsNone(point['cp'])
        self.assertIsNone(point['cpk'])

    def test_extreme_finite_range_keeps_scale_invariant_cp_and_cpk(self):
        metadata = {'mins': {'P': '-1e308'}, 'maxs': {'P': '1e308'}}
        df = pd.DataFrame({'P': [-1e308, 1e308]})
        thresholds = CpkThresholds(cpk_a=0.5, cpk_b=0.25, cpk_c=0.1)
        with warnings.catch_warnings(record=True) as caught:
            warnings.simplefilter('always')
            point = compute_capability_trend(df, metadata, 'P', 100, thresholds)['points'][0]
        self.assertEqual(caught, [])
        self.assertAlmostEqual(point['cp'], 1 / 3)
        self.assertAlmostEqual(point['cpk'], 1 / 3)
        self.assertEqual(point['cp_level'], 'B级 (良好)')
        self.assertEqual(point['cpk_level'], 'B级 (良好)')
        self.assertFalse(point['below_threshold'])

    def test_tiny_finite_spread_does_not_underflow_to_fake_zero(self):
        metadata = {'mins': {'P': '-1e308'}, 'maxs': {'P': '1e308'}}
        df = pd.DataFrame({'P': [0.0, 1e-308]})
        with warnings.catch_warnings(record=True) as caught:
            warnings.simplefilter('always')
            point = compute_capability_trend(df, metadata, 'P', 100)['points'][0]
        self.assertEqual(caught, [])
        self.assertTrue(np.isfinite(point['std']))
        self.assertGreater(point['std'], 0.0)

    def test_nonfinite_capability_indices_are_null_and_ungraded(self):
        # 1e-308 量级的 std 在 ±1e308 规格下溢出为 inf：非有限指数必须归 null
        # 且不参与分级（N/A/gray），不能留在「A级 + 序列化为 null」的错位上。
        metadata = {'mins': {'P': '-1e308'}, 'maxs': {'P': '1e308'}}
        df = pd.DataFrame({'P': [0.0, 1e-308]})
        point = compute_capability_trend(df, metadata, 'P', 20)['points'][0]
        self.assertIsNone(point['cp'])
        self.assertIsNone(point['cpk'])
        self.assertEqual(point['cp_level'], 'N/A')
        self.assertEqual(point['cpk_level'], 'N/A')
        self.assertEqual(point['cp_color'], 'gray')
        self.assertEqual(point['cpk_color'], 'gray')
        self.assertFalse(point['below_threshold'])

    def test_negative_cpk_out_of_spec_mean_still_grades(self):
        # lessons 2026-11-29「SPC 图表的静默裁切」：均值越出规格时 Cpk 合法为负，
        # 「null 化非有限值」不得顺手夹带「钳制负值」——负 Cpk 必须照常分级并标记。
        df = pd.DataFrame({'P': [21.0, 22.0]})
        point = compute_capability_trend(df, MD, 'P', 20)['points'][0]
        self.assertLess(point['cpk'], 0.0)
        self.assertEqual(point['cpk_level'], 'D级 (不足)')
        self.assertEqual(point['cpk_color'], 'red')
        self.assertTrue(point['below_threshold'])
        self.assertEqual(point['cp_level'], 'A级 (优秀)')
        self.assertEqual(point['cp_color'], 'green')

    def test_bucket_with_one_valid_value_returns_null_indices(self):
        df = pd.DataFrame({'P': [10.0] + [np.nan] * 19})
        point = compute_capability_trend(df, MD, 'P', 100)['points'][0]
        self.assertEqual(point['valid_n'], 1)
        for key in ('mean', 'std', 'cp', 'cpk'):
            self.assertIsNone(point[key])
        self.assertEqual(point['cp_level'], 'N/A')
        self.assertEqual(point['cpk_level'], 'N/A')

    def test_invalid_specs_return_empty_points(self):
        cases = {
            'missing_both': {},
            'missing_lower': {'maxs': {'P': '20'}},
            'missing_upper': {'mins': {'P': '0'}},
            'equal': {'mins': {'P': '10'}, 'maxs': {'P': '10'}},
            'reversed': {'mins': {'P': '11'}, 'maxs': {'P': '10'}},
            'infinite_lower': {'mins': {'P': '-inf'}, 'maxs': {'P': '20'}},
            'infinite_upper': {'mins': {'P': '0'}, 'maxs': {'P': 'inf'}},
            'nan_lower': {'mins': {'P': 'NaN'}, 'maxs': {'P': '20'}},
        }
        df = pd.DataFrame({'P': [1.0, 2.0, 3.0]})
        for name, metadata in cases.items():
            with self.subTest(spec=name):
                result = compute_capability_trend(df, metadata, 'P', 100)
                self.assertFalse(result['meta']['spec_valid'])
                self.assertIsNone(result['meta']['lsl'])
                self.assertIsNone(result['meta']['usl'])
                self.assertEqual(result['points'], [])
                self.assertEqual(result['summary']['valid_values'], 0)
                self.assertEqual(result['summary']['bucket_count'], 0)

    def test_missing_spec_returns_spec_invalid(self):
        result = compute_capability_trend(pd.DataFrame({'P': [1, 2, 3]}), {}, 'P', 100)
        self.assertFalse(result['meta']['spec_valid'])
        self.assertEqual(result['points'], [])

    def test_below_threshold_uses_cpk_b(self):
        df = pd.DataFrame({'P': [18.0, 19.0, 20.0]})
        result = compute_capability_trend(df, MD, 'P', 100, DEFAULT_CPK_THRESHOLDS)
        self.assertTrue(result['points'][0]['below_threshold'])
