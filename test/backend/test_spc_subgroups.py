import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings.unit')

import django
django.setup()

import numpy as np
import pandas as pd
from django.test import SimpleTestCase

from apps.analysis.services.spc.subgroups import build_fixed_subgroups, coerce_finite_series


def _frame(n=250):
    return pd.DataFrame({
        'Serial_No': [f'S{i}' for i in range(n)],
        'P': np.arange(n, dtype=float),
    })


class FixedSubgroupTests(SimpleTestCase):
    def test_250_rows_bucket_100_produces_three_groups_and_tail(self):
        groups = build_fixed_subgroups(_frame(), 'P', 100, 'Serial_No')
        self.assertEqual([g['total_n'] for g in groups], [100, 100, 50])
        self.assertEqual([g['valid_n'] for g in groups], [100, 100, 50])
        self.assertEqual([g['row_start'] for g in groups], [0, 100, 200])
        self.assertEqual([g['row_end'] for g in groups], [99, 199, 249])
        self.assertEqual(groups[-1]['serial_start'], 'S200')
        self.assertEqual(groups[-1]['serial_end'], 'S249')
        self.assertEqual(groups[0]['values'].tolist(), [float(i) for i in range(100)])
        self.assertEqual(groups[1]['values'].tolist(), [float(i) for i in range(100, 200)])
        self.assertEqual(groups[2]['values'].tolist(), [float(i) for i in range(200, 250)])
        self.assertFalse(groups[0]['is_tail'])
        self.assertFalse(groups[1]['is_tail'])
        self.assertTrue(groups[2]['is_tail'])

    def test_invalid_values_occupy_rows_but_not_valid_n(self):
        values = [float(i) for i in range(25)]
        values[1] = 'bad'
        values[2] = np.nan
        df = pd.DataFrame({'Serial_No': [f'S{i}' for i in range(25)], 'P': values})
        groups = build_fixed_subgroups(df, 'P', 20, 'Serial_No')
        self.assertEqual(groups[0]['total_n'], 20)
        self.assertEqual(groups[0]['valid_n'], 18)
        self.assertEqual(groups[1]['total_n'], 5)
        self.assertEqual(groups[1]['valid_n'], 5)

    def test_non_integer_index_falls_back_to_positional_rows(self):
        df = pd.DataFrame({'P': [1.0, 2.0, 3.0]}, index=['a', 'b', 'c'])
        groups = build_fixed_subgroups(df, 'P', 20)
        self.assertEqual((groups[0]['row_start'], groups[0]['row_end']), (0, 2))

    def test_filtered_integer_index_preserves_source_row_labels(self):
        df = pd.DataFrame({'P': [1.0, 2.0, 3.0]}, index=[0, 2, 3])
        groups = build_fixed_subgroups(df, 'P', 20)
        self.assertEqual((groups[0]['row_start'], groups[0]['row_end']), (0, 3))

    def test_coerce_finite_handles_bool_string_and_inf(self):
        df = pd.DataFrame({'P': [True, '2.5', 'bad', np.inf, -np.inf, None]})
        self.assertEqual(coerce_finite_series(df, 'P').tolist(), [1.0, 2.5])

    def test_invalid_bucket_size_raises(self):
        for size in (0, -1, 19, 1001):
            with self.assertRaises(ValueError):
                build_fixed_subgroups(_frame(), 'P', size)
