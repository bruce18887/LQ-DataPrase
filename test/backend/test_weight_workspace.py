import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings.unit')
import django  # noqa: E402
django.setup()
from django.test import SimpleTestCase  # noqa: E402

from apps.weight.parser import WeightError  # noqa: E402
from apps.weight.workspace import (  # noqa: E402
    MAX_SOURCES, SourceRequest, decode_text, parse_workspace,
)

OLD = b'double BG_TrimWeight[2] = {0.1,0.2};\n'
NEW = b'double BG_TrimWeight[2] = {0.3,0.4};\n'
DATALOG = (
    '[Data],\n'
    'Serial_No,Part_No,Dut_No,Site_No,BG0,BG1,BG10,BG11,OSC0,OSC1\n'
    '1,1,1,2,1.0,1.1,1.3,1.5,5.0,5.2\n'
    '2,2,2,2,2.0,2.2,2.6,3.0,6.0,6.3\n'
).encode('utf-8')


class DecodeTests(SimpleTestCase):
    def test_utf8_then_gbk(self):
        self.assertEqual(decode_text('权重'.encode('utf-8')), '权重')
        self.assertEqual(decode_text('权重'.encode('gbk')), '权重')
        with self.assertRaises(WeightError) as ctx:
            decode_text(b'\xff\xff\xff\xff')
        self.assertEqual(ctx.exception.code, 'weight_bad_encoding')


class WorkspaceTests(SimpleTestCase):
    def test_two_sources_two_groups(self):
        reqs = [SourceRequest('s1', 'old.txt', 1), SourceRequest('s2', 'new.txt', 2)]
        doc = parse_workspace(reqs, [OLD, NEW])
        self.assertEqual([s['ok'] for s in doc['sources']], [True, True])
        self.assertEqual(doc['sources'][0]['kind'], 'trimtable')
        self.assertEqual(len(doc['sources'][0]['hash']), 64)
        item = doc['items'][0]
        self.assertEqual((item['name'], item['width']), ('BG', 2))
        # 均值不四舍五入，(0.2 + 0.4) / 2 在二进制浮点下是 0.30000000000000004
        self.assertEqual(len(item['combined']['stats']['mean']), 2)
        for got, want in zip(item['combined']['stats']['mean'], [0.2, 0.3]):
            self.assertAlmostEqual(got, want)
        self.assertEqual(item['groups']['1']['stats']['mean'], [0.1, 0.2])
        self.assertEqual(item['groups']['2']['stats']['mean'], [0.3, 0.4])
        self.assertEqual([s['group'] for s in item['series']], [1, 2])
        self.assertEqual(doc['code_max'], 1)

    def test_partial_failure_keeps_ok_source(self):
        reqs = [SourceRequest('s1', 'ok.txt', 1), SourceRequest('s2', 'bad.txt', 2)]
        doc = parse_workspace(reqs, [OLD, b'garbage'])
        self.assertEqual([s['ok'] for s in doc['sources']], [True, False])
        self.assertEqual(doc['sources'][1]['error']['code'], 'weight_unsupported_file')
        self.assertEqual(len(doc['items']), 1)
        self.assertTrue(doc['quality']['item_consistency']['inconsistent'])

    def test_all_fail_raises_first_error(self):
        with self.assertRaises(WeightError) as ctx:
            parse_workspace([SourceRequest('s1', 'bad.txt', 1)], [b'garbage'])
        self.assertEqual(ctx.exception.code, 'weight_unsupported_file')

    def test_datalog_source_end_to_end(self):
        doc = parse_workspace([SourceRequest('s1', 'd.csv', 1)], [DATALOG])
        self.assertEqual(doc['sources'][0]['kind'], 'datalog')
        self.assertEqual(doc['counters']['dut'], 2)
        bg = next(it for it in doc['items'] if it['name'] == 'BG')
        self.assertAlmostEqual(bg['combined']['stats']['mean'][1], 0.15)
        self.assertEqual(doc['quality']['item_consistency']['inconsistent'], False)

    def test_outlier_exclusion_toggle(self):
        lines = ['Pcs #,Item,Bit_0,Bit_1,Bit_2,Bit_3']
        for i in range(9):
            lines.append(f'C{i},BG,' + ','.join(
                str(0.01 * (i + 1) + 0.001 * c) for c in range(4)))
        lines.append('C9,BG,100,100,100,100')
        data = '\n'.join(lines).encode('utf-8')
        plain = parse_workspace([SourceRequest('s1', 't.csv', 1)], [data])
        self.assertEqual(plain['items'][0]['excluded_chips'], [])
        self.assertEqual(plain['items'][0]['combined']['stats']['n'][0], 10)
        cleaned = parse_workspace([SourceRequest('s1', 't.csv', 1)], [data],
                                  exclude_outliers=True)
        self.assertEqual(cleaned['items'][0]['excluded_chips'], ['C9'])
        self.assertEqual(cleaned['items'][0]['combined']['stats']['n'][0], 9)

    def test_flip_detected_on_mean(self):
        vals = [0, 0.0021, 0.00417, 0.00625, 0.0081, 0.0102, 0.0123, 0.0144,
                -0.0167, -0.01463, -0.01258, -0.0105, -0.00863, -0.00655, -0.00448, -0.0024]
        text = 'double BG[16] = {' + ','.join(str(v) for v in vals) + '};\n'
        doc = parse_workspace([SourceRequest('s1', 'x.txt', 1)], [text.encode('utf-8')])
        self.assertEqual(doc['items'][0]['combined']['flip']['index'], 8)

    def test_gbk_trimtable_decodes(self):
        data = 'double A[1] = {1.0};\n// 权重'.encode('gbk')
        doc = parse_workspace([SourceRequest('s1', 'gbk.txt', 1)], [data])
        self.assertEqual(doc['items'][0]['name'], 'A')

    def test_envelope_and_limit_errors(self):
        with self.assertRaises(WeightError) as mismatch:
            parse_workspace([SourceRequest('s1', 'a.txt', 1)], [])
        self.assertEqual(mismatch.exception.code, 'param_required')
        reqs = [SourceRequest(f's{i}', 'a.txt', 1) for i in range(MAX_SOURCES + 1)]
        files = [OLD] * (MAX_SOURCES + 1)
        with self.assertRaises(WeightError) as too_many:
            parse_workspace(reqs, files)
        self.assertEqual(too_many.exception.code, 'weight_workspace_too_large')
        self.assertEqual(too_many.exception.fields['which'], 'sources')
