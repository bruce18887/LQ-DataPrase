import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings.unit')
import django  # noqa: E402
django.setup()
from django.test import SimpleTestCase  # noqa: E402

from apps.weight.parser import WeightError  # noqa: E402
from apps.weight.weight_table import detect_layout, parse_weight_rows  # noqa: E402


class DetectLayoutTests(SimpleTestCase):
    def test_header_layout(self):
        layout = detect_layout([['Pcs #', 'Item', 'Bit_0', 'Bit_1'], ['1', 'A', '0.1', '0.2']])
        self.assertEqual((layout['has_header'], layout['item_idx'], layout['chip_idx'],
                          layout['code_cols']), (True, 1, 0, [(2, 0), (3, 1)]))

    def test_no_header_layout(self):
        layout = detect_layout([['A', '0.1', '0.2']])
        self.assertEqual((layout['has_header'], layout['item_idx'], layout['code_cols']),
                         (False, 0, [(1, 0), (2, 1)]))

    def test_numeric_suffix_fallback_for_code_columns(self):
        layout = detect_layout([['Item', 'v0', 'v1'], ['A', '0.1', '0.2']])
        self.assertEqual(layout['code_cols'], [(1, 0), (2, 1)])


class ParseRowsTests(SimpleTestCase):
    def test_rows_merge_into_items_and_pad_width(self):
        rows = [['Pcs #', 'Item', 'Bit_0', 'Bit_1', 'Bit_2'],
                ['1', 'A', '0.1', '0.2', '0.3'],
                ['2', 'A', '0.4', '']]
        src = parse_weight_rows(rows, source_index=1)
        self.assertEqual(src.kind, 'weight_table')
        item = src.items[0]
        self.assertEqual((item.name, item.width), ('A', 3))
        self.assertEqual([s.name for s in item.series], ['1', '2'])
        self.assertEqual(item.series[1].values, [0.4, None, None])

    def test_no_header_rows(self):
        src = parse_weight_rows([['A', '0.1', '0.2'], ['B', '0.3', '0.4']])
        self.assertEqual([it.name for it in src.items], ['A', 'B'])
        self.assertEqual(src.series_count, 2)

    def test_invalid_value_keeps_width_and_counts_filtered(self):
        src = parse_weight_rows([['Item', 'Bit_0', 'Bit_1'], ['A', '0.1', '3.4e38']])
        self.assertEqual(src.items[0].width, 2)
        self.assertIsNone(src.items[0].series[0].values[1])
        self.assertEqual(src.filtered_values, 1)

    def test_numeric_item_names_are_skipped(self):
        src = parse_weight_rows([['Item', 'Bit_0'], ['123', '0.5'], ['A', '0.6']])
        self.assertEqual([it.name for it in src.items], ['A'])

    def test_default_chip_id_and_dedupe(self):
        src = parse_weight_rows([['Item', 'Bit_0'], ['A', '0.1'], ['A', '0.2']], source_index=2)
        self.assertEqual([s.name for s in src.items[0].series], ['F2#2', 'F2#3'])

    def test_unsupported_raises(self):
        with self.assertRaises(WeightError) as ctx:
            parse_weight_rows([['foo', 'bar']])
        self.assertEqual(ctx.exception.code, 'weight_unsupported_file')
