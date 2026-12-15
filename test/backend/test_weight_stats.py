import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings.unit')
import django  # noqa: E402
django.setup()
from django.test import SimpleTestCase  # noqa: E402

from apps.weight.stats import (  # noqa: E402
    compute_stats, exclude_outlier_chips, item_consistency, missing_patterns,
)
from apps.weight.units import suggest_unit  # noqa: E402


class SuggestUnitTests(SimpleTestCase):
    def test_rules(self):
        self.assertEqual(suggest_unit('Ibias_10uA'), 'µA')
        self.assertEqual(suggest_unit('VCOMP_320mV'), 'mV')
        self.assertEqual(suggest_unit('OSC_156P25KHZ'), 'kHz')
        self.assertEqual(suggest_unit('1234BG_1P23'), 'V')
        self.assertEqual(suggest_unit('foobar'), '')
        self.assertEqual(suggest_unit(''), '')


class ComputeStatsTests(SimpleTestCase):
    def test_n_mean_std_min_max_missing(self):
        st = compute_stats([[0.1, None, 0.3], [0.3, 0.2, 0.3]], 3)
        self.assertEqual(st['n'], [2, 1, 2])
        self.assertEqual(st['missing'], [0, 1, 0])
        self.assertAlmostEqual(st['mean'][0], 0.2)
        self.assertAlmostEqual(st['mean'][1], 0.2)
        self.assertIsNone(st['std'][1])
        self.assertAlmostEqual(st['std'][0], math.sqrt(0.02))
        self.assertEqual(st['min'], [0.1, 0.2, 0.3])
        self.assertEqual(st['max'], [0.3, 0.2, 0.3])

    def test_short_series_is_missing_beyond_its_length(self):
        st = compute_stats([[1.0]], 2)
        self.assertEqual(st['n'], [1, 0])
        self.assertEqual(st['missing'], [0, 1])
        self.assertEqual(st['mean'], [1.0, None])

    def test_empty_group_is_all_null_and_never_falls_back(self):
        st = compute_stats([], 2)
        self.assertEqual(st['n'], [0, 0])
        self.assertEqual(st['mean'], [None, None])
        self.assertEqual(st['missing'], [0, 0])


class OutlierTests(SimpleTestCase):
    def test_chip_outlying_on_over_30pct_codes_is_excluded(self):
        chips = [(f'C{i}', [0.01 * (i + 1) + 0.001 * c for c in range(4)]) for i in range(10)]
        chips[9] = ('C9', [100.0, 100.0, 100.0, 100.0])
        self.assertEqual(exclude_outlier_chips(chips, 4), {'C9'})

    def test_exactly_30pct_hits_is_not_enough(self):
        chips = [(f'C{i}', [0.01 * (i + 1) + c for c in range(10)]) for i in range(10)]
        vals = list(chips[9][1]); vals[0] = vals[1] = vals[2] = 100.0
        chips[9] = ('C9', vals)
        self.assertEqual(exclude_outlier_chips(chips, 10), set())

    def test_fewer_than_five_chips_disables_detection(self):
        chips = [('A', [0.0, 100.0]), ('B', [0.0, 0.0]), ('C', [0.0, 0.0]), ('D', [0.0, 0.0])]
        self.assertEqual(exclude_outlier_chips(chips, 2), set())

    def test_cap_is_ten_percent_of_chips(self):
        chips = [(f'N{i}', [0.01 * i + c for c in range(4)]) for i in range(15)]
        chips += [(f'X{j}', [100.0 + j + c for c in range(4)]) for j in range(5)]
        self.assertEqual(len(exclude_outlier_chips(chips, 4)), 2)


class QualityHelperTests(SimpleTestCase):
    def test_missing_patterns_by_chip(self):
        items = [{
            'name': 'BG', 'width': 3,
            'series': [
                {'name': 'A', 'display': 'S1-D1', 'source_id': 's1', 'group': 1,
                 'values': [0, None, 0.2]},
                {'name': 'B', 'display': 'S1-D2', 'source_id': 's1', 'group': 1,
                 'values': [None, None, None]},
            ],
        }]
        out = missing_patterns(items)
        by_chip = {r['chip']: r for r in out}
        self.assertEqual(by_chip['S1-D1']['items'],
                         [{'name': 'BG', 'codes': [1], 'total': 3, 'full': False}])
        self.assertEqual((by_chip['S1-D1']['full_items'], by_chip['S1-D1']['partial_items']), (0, 1))
        self.assertTrue(by_chip['S1-D2']['items'][0]['full'])
        self.assertEqual(by_chip['S1-D2']['missing_cells'], 3)

    def test_item_consistency_reports_missing_items_per_source(self):
        sources = [{'id': 's1', 'name': 'a.txt'}, {'id': 's2', 'name': 'b.csv'}]
        items = [
            {'name': 'BG', 'series': [{'source_id': 's1'}]},
            {'name': 'OSC', 'series': [{'source_id': 's2'}]},
        ]
        out = item_consistency(sources, items)
        self.assertEqual(out['item_count'], 2)
        self.assertTrue(out['inconsistent'])
        per = {p['source_id']: p for p in out['per_source']}
        self.assertEqual(per['s1']['missing'], ['OSC'])
        self.assertEqual(per['s2']['missing'], ['BG'])
        self.assertEqual([p['name'] for p in out['partial_items']], ['BG', 'OSC'])
