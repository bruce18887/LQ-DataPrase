import os
import sys
import time
import warnings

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
        self.assertAlmostEqual(limits['i_lcl'], 3.0 - 3 * (1.0 / 1.128))
        self.assertAlmostEqual(limits['mr_cl'], 1.0)
        self.assertAlmostEqual(limits['mr_ucl'], 3.267)
        self.assertAlmostEqual(limits['mr_lcl'], 0.0)

    def test_missing_value_breaks_moving_range(self):
        df = pd.DataFrame({'P': [1.0, 2.0, np.nan, 4.0]})
        result = compute_imr(df, 'P', min_points=2)
        self.assertEqual([p['row_index'] for p in result['moving_ranges']], [1])
        self.assertEqual(result['moving_ranges'][0]['value'], 1.0)

    def test_filtered_index_gap_does_not_break_moving_range(self):
        df = pd.DataFrame({'P': [1.0, 2.0, 3.0]}, index=[0, 2, 3])
        result = compute_imr(df, 'P', min_points=2)
        self.assertEqual([p['row_index'] for p in result['points']], [0, 2, 3])
        self.assertEqual([p['row_index'] for p in result['moving_ranges']], [2, 3])

    def test_insufficient_data_has_no_limits(self):
        result = compute_imr(pd.DataFrame({'P': np.arange(19, dtype=float)}), 'P')
        self.assertTrue(result['insufficient_data'])
        self.assertIsNone(result['limits'])
        self.assertEqual(result['sampling'], {
            'total_points': 19, 'returned_points': 0, 'downsampled': True,
        })

    def test_constant_column_has_zero_control_limits_and_no_violations(self):
        result = compute_imr(pd.DataFrame({'P': np.full(20, 7.0)}), 'P')
        self.assertFalse(result['insufficient_data'])
        self.assertEqual(result['limits']['mr_bar'], 0.0)
        self.assertEqual(result['limits']['i_ucl'], 7.0)
        self.assertEqual(result['limits']['i_cl'], 7.0)
        self.assertEqual(result['limits']['i_lcl'], 7.0)
        self.assertEqual(result['limits']['mr_cl'], 0.0)
        self.assertEqual(result['limits']['mr_ucl'], 0.0)
        self.assertEqual(result['limits']['mr_lcl'], 0.0)
        self.assertEqual(result['violations'], [])

    def test_alternating_invalid_rows_have_no_moving_range(self):
        values = np.full(39, np.nan)
        values[::2] = np.arange(20, dtype=float)
        result = compute_imr(pd.DataFrame({'P': values}), 'P')
        self.assertTrue(result['insufficient_data'])
        self.assertIsNone(result['limits'])
        self.assertEqual(result['moving_ranges'], [])
        self.assertEqual(result['sampling'], {
            'total_points': 20, 'returned_points': 0, 'downsampled': True,
        })

    def test_max_points_boundary(self):
        for count, returned, downsampled in ((20, 20, False), (21, 20, True)):
            with self.subTest(count=count):
                result = compute_imr(
                    pd.DataFrame({'P': np.arange(count) % 2}),
                    'P', max_points=20,
                )
                self.assertEqual(result['sampling'], {
                    'total_points': count,
                    'returned_points': returned,
                    'downsampled': downsampled,
                })
                self.assertEqual(len(result['points']), returned)

    def test_duplicate_integer_index_with_serial_uses_row_positions(self):
        values = np.arange(21, dtype=float)
        values[5] = np.nan
        df = pd.DataFrame({
            'Serial_No': [f'S{i}' for i in range(21)],
            'P': values,
        }, index=[7] * 21)
        result = compute_imr(df, 'P')
        expected_positions = [i for i in range(21) if i != 5]
        expected_serials = [f'S{i}' for i in expected_positions]
        self.assertEqual([p['serial'] for p in result['points']], expected_serials)
        self.assertEqual([p['row_index'] for p in result['points']], expected_positions)
        self.assertEqual(
            [p['row_index'] for p in result['moving_ranges']],
            [i for i in range(1, 21) if i not in (5, 6)],
        )

    def test_duplicate_index_preserves_all_outliers_in_violations_when_downsampled(self):
        values = np.ones(100, dtype=float)
        values[50] = 100.0
        df = pd.DataFrame({'P': values}, index=[7] * 100)
        result = compute_imr(df, 'P', max_points=20, min_points=2)
        self.assertLessEqual(len(result['points']), 20)
        self.assertLessEqual(len(result['moving_ranges']), 20)
        self.assertEqual(result['points'][0]['row_index'], 0)
        self.assertEqual(result['points'][-1]['row_index'], 99)
        self.assertEqual(result['moving_ranges'][0]['row_index'], 1)
        self.assertEqual(result['moving_ranges'][-1]['row_index'], 99)
        self.assertEqual(
            [(v['kind'], v['row_index'], v['value']) for v in result['violations']],
            [('I', 50, 100.0), ('MR', 50, 99.0), ('MR', 51, 99.0)],
        )

    def test_non_integer_index_falls_back_to_zero_based_positions(self):
        cases = (
            ('string', ['row-0', 'row-1', 'row-2', 'row-3']),
            ('float', [10.5, 20.5, 30.5, 40.5]),
            ('numeric-string', ['10', '20', '30', '40']),
            ('negative', [-4, -3, -2, -1]),
            ('mixed', [10, 'x', 1, 20]),
            ('bool', [False, True, False, True]),
        )
        for name, index in cases:
            with self.subTest(index=name):
                df = pd.DataFrame({
                    'Serial_No': ['S0', 'S1', 'S2', 'S3'],
                    'P': [1.0, np.nan, 3.0, 4.0],
                }, index=index)
                result = compute_imr(df, 'P', min_points=2)
                self.assertEqual([p['row_index'] for p in result['points']], [0, 2, 3])
                self.assertEqual([p['serial'] for p in result['points']], ['S0', 'S2', 'S3'])
                self.assertEqual([p['row_index'] for p in result['moving_ranges']], [3])

    def test_unique_bool_index_falls_back_to_zero_based_positions(self):
        df = pd.DataFrame({
            'Serial_No': ['S0', 'S1'],
            'P': [1.0, 2.0],
        }, index=[False, True])
        result = compute_imr(df, 'P', min_points=2)
        self.assertEqual([p['row_index'] for p in result['points']], [0, 1])
        self.assertEqual([p['serial'] for p in result['points']], ['S0', 'S1'])
        self.assertEqual([p['row_index'] for p in result['moving_ranges']], [1])

    def test_outlier_is_preserved_when_downsampled(self):
        values = np.ones(100, dtype=float)
        values[-1] = 100.0
        result = compute_imr(pd.DataFrame({'P': values}), 'P', max_points=20, min_points=2)
        self.assertTrue(result['sampling']['downsampled'])
        self.assertLessEqual(len(result['points']), 20)
        self.assertLessEqual(len(result['moving_ranges']), 20)
        self.assertEqual(result['sampling']['returned_points'], len(result['points']))
        self.assertEqual(result['points'][0]['row_index'], 0)
        self.assertEqual(result['points'][-1]['row_index'], 99)
        self.assertTrue(any(p['value'] == 100.0 for p in result['points']))
        self.assertEqual([v['kind'] for v in result['violations']], ['I', 'MR'])

    def test_dense_anomalies_stay_in_violations_not_in_downsampled_lines(self):
        values = np.ones(1000, dtype=float)
        values[::10] = 100.0
        started = time.perf_counter()
        result = compute_imr(pd.DataFrame({'P': values}), 'P', max_points=20, min_points=2)
        elapsed = time.perf_counter() - started
        i_rows = list(range(0, 1000, 10))
        mr_rows = [1] + [row for spike in range(10, 1000, 10) for row in (spike, spike + 1)]
        print(
            'IMR_DENSE '
            f'input=1000 max_points=20 points={len(result["points"])} '
            f'moving_ranges={len(result["moving_ranges"])} '
            f'returned={result["sampling"]["returned_points"]} '
            f'violations={len(result["violations"])} '
            f'I={sum(v["kind"] == "I" for v in result["violations"])} '
            f'MR={sum(v["kind"] == "MR" for v in result["violations"])} '
            f'elapsed={elapsed:.6f}s'
        )
        self.assertLessEqual(len(result['points']), 20)
        self.assertLessEqual(len(result['moving_ranges']), 20)
        self.assertLessEqual(result['sampling']['returned_points'], 20)
        self.assertEqual(result['sampling']['returned_points'], len(result['points']))
        self.assertEqual(result['points'][0]['row_index'], 0)
        self.assertEqual(result['points'][-1]['row_index'], 999)
        self.assertEqual(result['moving_ranges'][0]['row_index'], 1)
        self.assertEqual(result['moving_ranges'][-1]['row_index'], 999)
        self.assertEqual(
            [v['row_index'] for v in result['violations'] if v['kind'] == 'I'], i_rows,
        )
        self.assertEqual(
            [v['row_index'] for v in result['violations'] if v['kind'] == 'MR'], mr_rows,
        )

    def test_downsampling_does_not_change_limits_or_violations(self):
        values = np.ones(100, dtype=float)
        values[50] = 100.0
        df = pd.DataFrame({'P': values})
        full = compute_imr(df, 'P', max_points=100, min_points=2)
        sampled = compute_imr(df, 'P', max_points=20, min_points=2)
        self.assertEqual(sampled['limits'], full['limits'])
        self.assertEqual(sampled['violations'], full['violations'])

    def test_large_input_keeps_bounded_lines_and_complete_violations(self):
        values = np.ones(100_000, dtype=float)
        values[::100] = 100.0
        started = time.perf_counter()
        result = compute_imr(pd.DataFrame({'P': values}), 'P', max_points=20, min_points=2)
        elapsed = time.perf_counter() - started
        i_count = sum(v['kind'] == 'I' for v in result['violations'])
        mr_count = sum(v['kind'] == 'MR' for v in result['violations'])
        print(
            'IMR_SCALE '
            f'input=100000 max_points=20 points={len(result["points"])} '
            f'moving_ranges={len(result["moving_ranges"])} '
            f'returned={result["sampling"]["returned_points"]} '
            f'violations={len(result["violations"])} I={i_count} MR={mr_count} '
            f'elapsed={elapsed:.6f}s'
        )
        self.assertLessEqual(len(result['points']), 20)
        self.assertLessEqual(len(result['moving_ranges']), 20)
        self.assertLessEqual(result['sampling']['returned_points'], 20)
        self.assertEqual(result['points'][0]['row_index'], 0)
        self.assertEqual(result['points'][-1]['row_index'], 99_999)
        self.assertEqual(result['moving_ranges'][0]['row_index'], 1)
        self.assertEqual(result['moving_ranges'][-1]['row_index'], 99_999)
        self.assertEqual(i_count, 1000)
        self.assertEqual(mr_count, 1999)

    def test_mr_violation_keeps_serial_when_current_i_point_is_downsampled(self):
        values = np.tile([-1.0, 1.0], 50)
        values[50] = 3.5
        values[51] = -3.5
        df = pd.DataFrame({
            'Serial_No': [f'S{i + 1:03d}' for i in range(100)],
            'P': values,
        })
        result = compute_imr(df, 'P', max_points=20)
        self.assertEqual(result['violations'], [{
            'kind': 'MR', 'row_index': 51, 'serial': 'S052',
            'reason': 'above_ucl', 'value': 7.0,
        }])
        self.assertNotIn(51, [p['row_index'] for p in result['points']])

    def test_i_and_mr_violations_include_current_row_serial(self):
        values = np.ones(20, dtype=float)
        values[10] = 100.0
        df = pd.DataFrame({
            'Serial_No': [f'S{i:03d}' for i in range(20)],
            'P': values,
        })
        result = compute_imr(df, 'P', min_points=2)
        self.assertEqual(
            [(v['kind'], v['row_index'], v.get('serial')) for v in result['violations']],
            [('I', 10, 'S010'), ('MR', 10, 'S010'), ('MR', 11, 'S011')],
        )

    def test_overflowing_finite_inputs_return_no_control_limits(self):
        cases = (
            ('alternating', np.tile([-1e308, 1e308], 10)),
            ('constant', np.full(20, 1e308)),
        )
        for name, values in cases:
            with self.subTest(values=name):
                with warnings.catch_warnings(record=True) as caught:
                    warnings.simplefilter('always')
                    result = compute_imr(pd.DataFrame({'P': values}), 'P')
                self.assertTrue(result['insufficient_data'])
                self.assertIsNone(result['limits'])
                self.assertEqual(result['points'], [])
                self.assertEqual(result['moving_ranges'], [])
                self.assertEqual(result['violations'], [])
                self.assertEqual(caught, [])

    def test_serial_nan_is_returned_as_null(self):
        df = pd.DataFrame({'Serial_No': [1, np.nan, 3], 'P': [1.0, 2.0, 3.0]})
        result = compute_imr(df, 'P', min_points=2)
        self.assertEqual([p['serial'] for p in result['points']], [1, None, 3])

    def test_missing_violation_serial_is_returned_as_null(self):
        values = np.ones(20, dtype=float)
        values[10] = 100.0
        serials = [f'S{i:03d}' for i in range(20)]
        serials[10] = np.nan
        result = compute_imr(pd.DataFrame({'Serial_No': serials, 'P': values}), 'P', min_points=2)
        self.assertEqual(
            [(v['kind'], v['row_index'], v['serial']) for v in result['violations']],
            [('I', 10, None), ('MR', 10, None), ('MR', 11, 'S011')],
        )

    def test_three_sigma_direction(self):
        self.assertEqual(three_sigma_violation(11, 0, 10), 'above_ucl')
        self.assertEqual(three_sigma_violation(-1, 0, 10), 'below_lcl')
        self.assertIsNone(three_sigma_violation(5, 0, 10))

    def test_three_sigma_equal_limits_are_not_violations(self):
        self.assertIsNone(three_sigma_violation(0, 0, 0))
        self.assertIsNone(three_sigma_violation(10, 0, 10))
        self.assertIsNone(three_sigma_violation(0, 0, 10))
