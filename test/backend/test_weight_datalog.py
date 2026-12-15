import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings.unit')
import django  # noqa: E402
django.setup()
from django.test import SimpleTestCase  # noqa: E402

from apps.weight.datalog import (  # noqa: E402
    datalog_to_source, discover_trim_groups, find_header_row, is_datalog, parse_datalog,
)
from apps.weight.parser import WeightError  # noqa: E402

MINI = [
    ['[GENERAL],'],
    ['Tester_Type,CTA8290DPlus,'],
    ['[PARAMINFO],'],
    ['BG0,0,0%,0,0%'],
    ['BG11,0,0%,0,0%'],
    ['[Data],,,,,,,'],
    ['Serial_No', 'Part_No', 'Dut_No', 'Site_No',
     'BG0', 'BG1', 'BG10', 'BG11', 'BG100', 'BG101', 'BG110', 'BG111',
     'OSC0', 'OSC1', 'R_Kelvin_VIN1'],
    ['Unit', 'Unit', 'Unit', 'Unit', 'V', 'V', 'V', 'V', 'V', 'V', 'V', 'V', 'V', 'V', 'V'],
    ['Min', 'Min', 'Min', 'Min', '0', '0', '0', '0', '0', '0', '0', '0', '0', '0', '0'],
    ['1', '1', '1', '2', '1.0', '1.1', '1.2', '1.3', '1.4', '1.5', '1.6', '1.7', '5.0', '5.2', '0.5'],
    ['2', '2', '2', '2', '2.0', '2.2', '2.4', '2.6', '2.8', '3.0', '3.2', '3.4', '6.0', '6.3', '0.6'],
]


def header_datalog(names):
    return [['[Data],'], ['Serial_No', 'Part_No', 'Dut_No', 'Site_No', *names],
            ['1', '1', '1', '2', *(['1.0'] * len(names))]]


class DetectionTests(SimpleTestCase):
    def test_is_datalog_and_header_row(self):
        self.assertTrue(is_datalog(MINI))
        self.assertFalse(is_datalog([['a', 'b'], ['1', '2']]))
        self.assertEqual(find_header_row(MINI), 6)

    def test_discover_binary_groups_excludes_plain_params(self):
        groups = discover_trim_groups(MINI[6])
        names = [g.name for g in groups]
        self.assertEqual(names, ['BG', 'OSC'])
        bg = groups[0]
        self.assertEqual((bg.width, bg.bits, bg.naming, bg.base_col), (8, 3, 'bin', 4))
        self.assertEqual([c for _, c in bg.cols], list(range(8)))
        self.assertNotIn('R_Kelvin_VIN', names)

    def test_decimal_zero_based_naming(self):
        groups = discover_trim_groups(['BG0', 'BG1', 'BG2', 'BG3'])
        self.assertEqual([(g.name, g.width, g.naming) for g in groups], [('BG', 4, 'dec0')])

    def test_one_based_naming_requires_trim_context(self):
        groups = discover_trim_groups(['BG1', 'BG2', 'BG3', 'BG4'])
        self.assertEqual([(g.name, g.width, g.naming) for g in groups], [('BG', 4, 'dec1')])
        self.assertEqual([c for _, c in groups[0].cols], [0, 1, 2, 3])
        self.assertEqual(discover_trim_groups(['PGND1', 'PGND2']), [])

    def test_binary_wins_when_tied(self):
        groups = discover_trim_groups(['BG0', 'BG1'])
        self.assertEqual(groups[0].naming, 'bin')


class ParseAndConvertTests(SimpleTestCase):
    def test_rows_skip_meta_lines(self):
        parsed = parse_datalog(MINI)
        self.assertEqual(len(parsed.data_rows), 2)
        self.assertEqual(parsed.idx['Site_No'], 3)

    def test_weights_subtract_row_base_and_bit0_is_zero(self):
        src = datalog_to_source(parse_datalog(MINI))
        bg = next(it for it in src.items if it.name == 'BG')
        first = bg.series[0].values
        second = bg.series[1].values
        self.assertEqual(first[0], 0)
        self.assertAlmostEqual(first[1], 0.1)
        self.assertAlmostEqual(first[3], 0.3)
        self.assertAlmostEqual(first[7], 0.7)
        self.assertAlmostEqual(second[1], 0.2)
        self.assertEqual([s.display for s in bg.series], ['S2-D1', 'S2-D2'])
        self.assertEqual((src.kind, src.dut_count, src.series_count), ('datalog', 2, 4))

    def test_missing_base_yields_none_not_zero(self):
        rows = [list(r) for r in MINI]
        rows[9][4] = ''
        src = datalog_to_source(parse_datalog(rows))
        bg = next(it for it in src.items if it.name == 'BG')
        self.assertIsNone(bg.series[0].values[1])
        self.assertGreater(src.filtered_values, 0)

    def test_invalid_threshold_and_empty_cell(self):
        rows = [list(r) for r in MINI]
        rows[9][5] = '3.4e38'
        rows[9][6] = ''
        src = datalog_to_source(parse_datalog(rows))
        bg = next(it for it in src.items if it.name == 'BG')
        self.assertIsNone(bg.series[0].values[1])
        self.assertIsNone(bg.series[0].values[2])

    def test_duplicate_dut_ids_are_deduped(self):
        rows = [list(r) for r in MINI]
        rows[10][3] = rows[9][3]
        rows[10][2] = rows[9][2]
        src = datalog_to_source(parse_datalog(rows))
        bg = next(it for it in src.items if it.name == 'BG')
        self.assertEqual([s.display for s in bg.series], ['S2-D1', 'S2-D1(2)'])

    def test_errors(self):
        with self.assertRaises(WeightError) as no_hdr:
            parse_datalog([['[Data],'], ['x', 'y']])
        self.assertEqual(no_hdr.exception.code, 'weight_datalog_no_header')
        with self.assertRaises(WeightError) as no_grp:
            parse_datalog([['[Data],'], ['Serial_No', 'Dut_No', 'Site_No']])
        self.assertEqual(no_grp.exception.code, 'weight_no_trim_groups')
