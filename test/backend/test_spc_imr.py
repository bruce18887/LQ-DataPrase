import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings.unit')

import django
django.setup()

import numpy as np
import pandas as pd
from django.test import SimpleTestCase

from apps.analysis.services.spc.control_charts import compute_imr
from apps.analysis.services.spc.rules import three_sigma_violation


class ImrTests(SimpleTestCase):
    def test_known_control_limits(self):
        df = pd.DataFrame({'P': [1.0, 2.0, 3.0, 4.0, 5.0]})
        result = compute_imr(df, 'P', min_points=2)
        limits = result['limits']
        self.assertAlmostEqual(limits['mr_bar'], 1.0)
        self.assertAlmostEqual(limits['sigma_hat'], 1.0 / 1.128)
        self.assertAlmostEqual(limits['i_cl'], 3.0)
        self.assertAlmostEqual(limits['i_ucl'], 3.0 + 3 * (1.0 / 1.128))
        self.assertAlmostEqual(limits['mr_ucl'], 3.267)

    def test_missing_value_breaks_moving_range(self):
        df = pd.DataFrame({'P': [1.0, 2.0, np.nan, 4.0]})
        result = compute_imr(df, 'P', min_points=2)
        self.assertEqual([p['row_index'] for p in result['moving_ranges']], [1])
        self.assertEqual(result['moving_ranges'][0]['value'], 1.0)

    def test_filtered_index_gap_does_not_break_moving_range(self):
        df = pd.DataFrame({'P': [1.0, 2.0, 3.0]}, index=[0, 2, 3])
        result = compute_imr(df, 'P', min_points=2)
        self.assertEqual([p['row_index'] for p in result['moving_ranges']], [2, 3])

    def test_insufficient_data_has_no_limits(self):
        result = compute_imr(pd.DataFrame({'P': np.arange(19, dtype=float)}), 'P')
        self.assertTrue(result['insufficient_data'])
        self.assertIsNone(result['limits'])

    def test_outlier_is_preserved_when_downsampled(self):
        values = np.ones(100, dtype=float)
        values[-1] = 100.0
        result = compute_imr(pd.DataFrame({'P': values}), 'P', max_points=20, min_points=2)
        self.assertTrue(result['sampling']['downsampled'])
        self.assertTrue(any(p['value'] == 100.0 for p in result['points']))
        self.assertTrue(result['violations'])

    def test_serial_nan_is_returned_as_null(self):
        df = pd.DataFrame({'Serial_No': [1, np.nan, 3], 'P': [1.0, 2.0, 3.0]})
        result = compute_imr(df, 'P', min_points=2)
        self.assertEqual([p['serial'] for p in result['points']], [1, None, 3])

    def test_three_sigma_direction(self):
        self.assertEqual(three_sigma_violation(11, 0, 10), 'above_ucl')
        self.assertEqual(three_sigma_violation(-1, 0, 10), 'below_lcl')
        self.assertIsNone(three_sigma_violation(5, 0, 10))
