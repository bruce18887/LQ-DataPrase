import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings.unit')

import django
django.setup()

import numpy as np
import pandas as pd
from django.test import SimpleTestCase

from apps.analysis.services.spc.capability import compute_capability_trend
from apps.common.user_settings import DEFAULT_CPK_THRESHOLDS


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

    def test_missing_spec_returns_spec_invalid(self):
        result = compute_capability_trend(pd.DataFrame({'P': [1, 2, 3]}), {}, 'P', 100)
        self.assertFalse(result['meta']['spec_valid'])
        self.assertEqual(result['points'], [])

    def test_below_threshold_uses_cpk_b(self):
        df = pd.DataFrame({'P': [18.0, 19.0, 20.0]})
        result = compute_capability_trend(df, MD, 'P', 100, DEFAULT_CPK_THRESHOLDS)
        self.assertTrue(result['points'][0]['below_threshold'])
