import csv
import io
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings.unit')
import django  # noqa: E402
django.setup()
from django.test import SimpleTestCase  # noqa: E402

from apps.weight.export_csv import build_compare_csv, build_datalog_weight_csv  # noqa: E402
from apps.weight.export_trimtable import build_trim_table, trim_table_ident  # noqa: E402
from apps.weight.parser import WeightError  # noqa: E402
from apps.weight.workspace import SourceRequest, parse_workspace  # noqa: E402

META = {'generated_at': '2026-12-15T00:00:00Z', 'tool_version': '2.0.0', 'basis': '全部曲线'}
OLD = b'double BG[2] = {0.1,0.2};\n'
NEW = b'double BG[2] = {0.3,0.5};\n'
NAN_OLD = b'double BG[2] = {0.1,NAN};\n'
DATALOG = (
    '[Data],\n'
    'Serial_No,Part_No,Dut_No,Site_No,BG0,BG1,BG10,BG11,OSC0,OSC1\n'
    '1,1,1,2,1.0,1.1,1.2,1.3,5.0,5.2\n'
    '2,2,2,2,2.0,2.2,2.4,2.6,6.0,6.3\n'
).encode('utf-8')


def ws(files, groups=None):
    reqs = [SourceRequest(f's{i + 1}', f'f{i + 1}.txt', (groups or [1] * len(files))[i])
            for i in range(len(files))]
    return parse_workspace(reqs, files)


class TrimTableExportTests(SimpleTestCase):
    def test_ident_rules(self):
        self.assertEqual(trim_table_ident('BG'), 'BG_TrimWeight')
        self.assertEqual(trim_table_ident('1234BG_1P23'), 'TW_1234BG_1P23_TrimWeight')
        self.assertEqual(trim_table_ident('A-B'), 'A_B_TrimWeight')

    def test_trace_block_and_array_with_original_name_comment(self):
        text = ('// 原名=1234BG_1P23 单位=V\n'
                'double TW_1234BG_1P23_TrimWeight[2] = {0.1,0.2};\n').encode('utf-8')
        doc = ws([text])
        out = build_trim_table(doc, meta=META)
        self.assertIn('// 生成时间 : 2026-12-15T00:00:00Z', out)
        self.assertIn('// 工具版本 : 2.0.0', out)
        self.assertIn('// 样本数   : 1 条曲线', out)
        self.assertIn('// 参与均值 : 全部曲线', out)
        self.assertIn('//   - f1.txt  hash=' + doc['sources'][0]['hash'], out)
        self.assertIn('// 单位=V  原名=1234BG_1P23（非合法 C 标识符，已改写）', out)
        self.assertIn('double TW_1234BG_1P23_TrimWeight[2] = { 0.1,0.2 ', out)
        self.assertIn('};', out)

    def test_missing_is_blocked_then_allowed_with_warning(self):
        doc = ws([NAN_OLD])
        with self.assertRaises(WeightError) as ctx:
            build_trim_table(doc, meta=META)
        self.assertEqual(ctx.exception.code, 'weight_missing_values')
        self.assertEqual(ctx.exception.fields['items'], [{'name': 'BG', 'codes': [1]}])
        out = build_trim_table(doc, meta=META, allow_missing=True)
        self.assertIn('{ 0.1,NAN ', out)
        self.assertIn('用户已确认', out)

    def test_scope_selects_group_mean(self):
        doc = ws([OLD, NEW], groups=[1, 2])
        out2 = build_trim_table(doc, scope='2', meta={**META, 'basis': '组2'})
        self.assertIn('{ 0.3,0.5 ', out2)
        out1 = build_trim_table(doc, scope='1', meta=META)
        self.assertIn('{ 0.1,0.2 ', out1)

    def test_flip_written_as_comment(self):
        vals = [0, 0.0021, 0.00417, 0.00625, 0.0081, 0.0102, 0.0123, 0.0144,
                -0.0167, -0.01463, -0.01258, -0.0105, -0.00863, -0.00655, -0.00448, -0.0024]
        text = ('double BG[16] = {' + ','.join(str(v) for v in vals) + '};\n').encode('utf-8')
        out = build_trim_table(ws([text]), meta=META)
        self.assertIn('flip@8', out)

    def test_untraceable_is_rejected(self):
        doc = ws([OLD])
        with self.assertRaises(WeightError) as ctx:
            build_trim_table(doc, meta={'generated_at': '', 'tool_version': '2.0.0'})
        self.assertEqual(ctx.exception.code, 'weight_untraceable')


class CompareCsvTests(SimpleTestCase):
    def test_compare_layout_and_diff(self):
        doc = ws([OLD, NEW], groups=[1, 2])
        out = build_compare_csv(doc, group_names={1: '旧版', 2: '新版'}, meta=META)
        lines = out.split('\r\n')
        header_idx = next(i for i, ln in enumerate(lines) if ln.startswith('Item,'))
        self.assertIn('N_旧版', lines[header_idx])
        self.assertIn('Bit_0_Diff', lines[header_idx])
        self.assertIn('# Diff = 新版 − 旧版', out)
        rows = list(csv.reader(io.StringIO('\n'.join(lines[header_idx:]))))
        row = rows[1]
        self.assertEqual(row[0], 'BG')
        self.assertEqual((row[3], row[4]), ('1', '1'))
        self.assertEqual((row[5], row[6]), ('0.3', '0.25'))
        self.assertTrue(row[7].startswith('66.6666'))
        self.assertEqual(row[8:11], ['0.1', '0.3', '0.2'])

    def test_missing_side_leaves_diff_blank(self):
        doc = ws([NAN_OLD, NEW], groups=[1, 2])
        out = build_compare_csv(doc, group_names={1: '', 2: ''}, meta=META)
        lines = out.split('\r\n')
        header_idx = next(i for i, ln in enumerate(lines) if ln.startswith('Item,'))
        rows = list(csv.reader(io.StringIO('\n'.join(lines[header_idx:]))))
        self.assertIn('N_组1', out)
        row = rows[1]
        self.assertEqual(row[5], '0.2')
        self.assertEqual(row[11], '')   # Bit_1_组1：旧组该 code 缺失
        self.assertEqual(row[13], '')   # Bit_1_Diff：任一侧缺失 → 留空不写 0


class DatalogCsvTests(SimpleTestCase):
    def test_datalog_weight_csv(self):
        doc = ws([DATALOG])
        out = build_datalog_weight_csv(doc, meta=META)
        lines = out.split('\r\n')
        self.assertEqual(len(lines), 4)          # 2 DUT × 2 组
        self.assertEqual(lines[0], 'BG,0,0.1,0.2,0.3')
        self.assertEqual(lines[1], 'BG,0,0.2,0.4,0.6')
        self.assertEqual(lines[3], 'OSC,0,0.3')

    def test_requires_datalog_source(self):
        with self.assertRaises(WeightError) as ctx:
            build_datalog_weight_csv(ws([OLD]), meta=META)
        self.assertEqual(ctx.exception.code, 'param_required')
