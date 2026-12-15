import csv
import io
import json
import os
import sys
import zipfile
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings.unit')
import django  # noqa: E402
django.setup()
from django.core.files.uploadedfile import SimpleUploadedFile  # noqa: E402
from django.test import SimpleTestCase, TestCase  # noqa: E402
from openpyxl import load_workbook  # noqa: E402
from rest_framework.test import APIClient  # noqa: E402

from apps.accounts.models import User  # noqa: E402
from apps.common.export_naming import (  # noqa: E402
    EXPORT_TEMPLATE_DEFAULTS, EXPORT_TEMPLATE_VARIABLES,
)
from apps.personal.models import Artifact  # noqa: E402
from apps.weight.export_csv import build_compare_csv, build_datalog_weight_csv  # noqa: E402
from apps.weight.export_trimtable import build_trim_table, trim_table_ident  # noqa: E402
from apps.weight.parser import WeightError, parse_weight_text  # noqa: E402
from apps.weight.workspace import SourceRequest, parse_workspace  # noqa: E402
from apps.weight.xlsx_workspace import build_workspace_workbook  # noqa: E402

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

    def test_roundtrip_preserves_original_item_names(self):
        names = ['Vout 1P2', 'A-B', '1234BG_1P23', 'TW_FOO', 'A, B (x)']
        lines = ['Pcs #,Item,Bit_0,Bit_1']
        for i, name in enumerate(names, 1):
            quoted = '"' + name.replace('"', '""') + '"' if any(ch in name for ch in ',"') else name
            lines.append(f'{i},{quoted},0.1,0.2')
        doc = ws(['\n'.join(lines).encode('utf-8')])
        out = build_trim_table(doc, meta=META)
        self.assertIn('原名=Vout 1P2（非合法 C 标识符，已改写）', out)
        self.assertIn('原名=TW_FOO（保留 TW_ 前缀）', out)
        back = parse_weight_text(out)
        self.assertEqual([g.name for g in back.groups], names)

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


PAL = ('2563EB', '047857', 'D97706', 'B91C1C', '0284C7', '86198F', '475569', '0D9488')


def _wb(doc, **kw):
    data = build_workspace_workbook(doc, palette=PAL, **kw)
    return load_workbook(io.BytesIO(data))


def _chart_xml(doc, **kw):
    data = build_workspace_workbook(doc, palette=PAL, **kw)
    with zipfile.ZipFile(io.BytesIO(data)) as zf:
        return zf.read('xl/charts/chart1.xml').decode('utf-8')


class XlsxWorkspaceTests(SimpleTestCase):
    def test_single_mode_sheets_summary_and_detail(self):
        text = b'double BG[3] = {0.123,0.234,0.345};\ndouble OSC[2] = {0.5,0.6};\n'
        doc = ws([text])
        wb = _wb(doc, show_mean=True)
        self.assertEqual(wb.sheetnames, ['总览', 'BG', 'OSC'])
        summary = wb['总览']
        self.assertEqual([summary.cell(1, c).value for c in range(1, 8)],
                         ['序号', '测试项', '系列数', '数据点数', '最长 Code', '最小权重', '最大权重'])
        self.assertEqual(summary.cell(2, 2).value, 'BG')
        self.assertTrue(summary.cell(2, 2).hyperlink.target.endswith("'!A1"))
        detail = wb['BG']
        self.assertEqual(detail.cell(24, 1).value, '原序号')
        self.assertEqual(detail.cell(24, 2).value, '系列名')
        self.assertEqual([detail.cell(24, c).value for c in (3, 4, 5)], [0, 1, 2])
        # 1 条原始行 + 均值行
        self.assertEqual(detail.cell(25, 2).value, 'BG')
        self.assertEqual(detail.cell(26, 2).value, 'BG_Avg')
        self.assertEqual(detail.cell(25, 3).value, 0.123)
        self.assertEqual(detail.cell(25, 3).number_format, '0.000')
        self.assertEqual(detail.cell(26, 3).number_format, '0.00000')
        self.assertEqual(len(detail._charts), 1)
        chart = detail._charts[0]
        titles = [s.tx.v for s in chart.series]
        self.assertEqual(titles, ['BG', 'BG_Avg'])
        raw, mean = chart.series
        self.assertEqual(raw.marker.symbol, 'circle')
        # openpyxl 读回把 <symbol val="none"/> 映射成 None（与「未设置」同形，
        # 同 test_weight_xlsx_chart.py:148-152）⇒ 「均值无圆点」的真值看 XML 标记
        self.assertIsNone(mean.marker.symbol)
        self.assertIn('<symbol val="none"/>', _chart_xml(doc, show_mean=True))
        self.assertTrue(mean.dLbls.showVal)
        self.assertEqual(chart.x_axis.scaling.max, 2)
        self.assertEqual((chart.x_axis.axPos, chart.y_axis.axPos), ('b', 'l'))

    def test_show_mean_off_drops_mean_row_and_series(self):
        doc = ws([b'double BG[2] = {0.1,0.2};\n'])
        detail = _wb(doc, show_mean=False)['BG']
        self.assertEqual([detail.cell(25, 2).value], ['BG'])
        titles = [s.tx.v for s in detail._charts[0].series]
        self.assertEqual(titles, ['BG'])

    def test_more_than_four_series_charts_mean_only_but_keeps_all_rows(self):
        text = ''.join(f'double A[{i}] = {{{",".join(["0.1"] * i)}}};\n' for i in range(1, 6)).encode()
        doc = ws([text])
        detail = _wb(doc, show_mean=False)['A']
        row_names = [detail.cell(25 + i, 2).value for i in range(6)]
        self.assertEqual(row_names[:5], ['A_1', 'A_2', 'A_3', 'A_4', 'A_5'])
        self.assertEqual(row_names[5], 'A_Avg')
        titles = [s.tx.v for s in detail._charts[0].series]
        self.assertEqual(titles, ['A_Avg'])

    def test_compare_mode_headers_group_column_and_two_mean_series(self):
        doc = ws([b'double BG[2] = {0.1,0.2};\n', b'double BG[2] = {0.3,0.5};\n'], groups=[1, 2])
        wb = _wb(doc, group_names={1: '旧版', 2: '新版'})
        summary = wb['总览']
        headers = [summary.cell(1, c).value for c in range(1, 13)]
        self.assertIn('N_旧版', headers)
        self.assertIn('N_新版', headers)
        self.assertIn('MaxAbsDiff', headers)
        detail = wb['BG']
        self.assertEqual(detail.cell(24, 3).value, '组')
        self.assertEqual([detail.cell(24, c).value for c in (4, 5)], [0, 1])
        self.assertEqual(detail.cell(25, 3).value, 1)
        self.assertEqual(detail.cell(26, 3).value, 2)
        titles = [s.tx.v for s in detail._charts[0].series]
        self.assertEqual(titles, ['旧版 均值', '新版 均值'])

    def test_visible_items_filter_and_junk_degrade(self):
        doc = ws([b'double BG[1] = {0.1};\ndouble OSC[1] = {0.2};\n'])
        wb = _wb(doc, visible_items=[1, 'x'])
        self.assertEqual(wb.sheetnames, ['总览', 'OSC'])
        self.assertEqual(wb['总览'].cell(2, 2).value, 'OSC')

    def test_palette_is_required_keyword(self):
        doc = ws([b'double BG[1] = {0.1};\n'])
        with self.assertRaises(TypeError):
            build_workspace_workbook(doc)  # type: ignore[call-arg]


XLSX_URL = '/api/v1/weight/workspace/export/xlsx/'
TRIM_URL = '/api/v1/weight/workspace/export/trimtable/'
CSV_URL = '/api/v1/weight/workspace/export/csv/'
PAL8 = [''] * 8


def _body(resp):
    """FileResponse 是流式响应（Django 6 没有 ``.content``）；消费流读取响应体。"""
    return b''.join(resp.streaming_content)


class ExportEndpointTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(username='w-export', password='x-pass-12345678')
        self.client = APIClient()
        self.client.force_authenticate(user=self.user)

    def _post(self, url, files, extra=None, groups=None):
        sources = [{'id': f's{i + 1}', 'filename': f'f{i + 1}.csv',
                    'group': (groups or [1] * len(files))[i]}
                   for i in range(len(files))]
        payload = {'sources': sources, 'options': {}, **(extra or {})}
        data = {'payload': json.dumps(payload),
                'files': [SimpleUploadedFile(f'f{i + 1}.csv', b,
                                             content_type='application/octet-stream')
                          for i, b in enumerate(files)]}
        return self.client.post(url, data=data, format='multipart')

    def test_xlsx_export_happy_and_artifact(self):
        r = self._post(XLSX_URL, [OLD], {
            'palette': PAL8, 'mean_color': '', 'show_mean': False,
            'visible_items': None, 'visible_batches': None,
        })
        self.assertEqual(r.status_code, 200)
        self.assertIn('spreadsheetml', r['Content-Type'])
        wb = load_workbook(io.BytesIO(_body(r)))
        self.assertEqual(wb.sheetnames, ['总览', 'BG'])
        self.assertIn('.xlsx', r['Content-Disposition'])
        self.assertEqual(Artifact.objects.count(), 1)

    def test_xlsx_guards(self):
        cases = [
            {'palette': ['', ''], 'mean_color': ''},
            {'palette': PAL8, 'mean_color': '', 'show_mean': 'false'},
            {'palette': PAL8, 'mean_color': '', 'visible_items': 'all'},
        ]
        for extra in cases:
            r = self._post(XLSX_URL, [OLD], extra)
            self.assertEqual(r.status_code, 400, extra)
            self.assertEqual(r.json()['code'], 'param_required', extra)

    def test_trimtable_happy(self):
        r = self._post(TRIM_URL, [OLD], {'scope': 'all', 'allow_missing': False})
        self.assertEqual(r.status_code, 200)
        text = _body(r).decode('utf-8')
        self.assertIn('double BG_TrimWeight[2] = { 0.1,0.2 ', text)
        self.assertIn('// 工具版本 : 2.0.0', text)
        self.assertIn('.txt', r['Content-Disposition'])
        self.assertEqual(Artifact.objects.count(), 1)

    def test_trimtable_missing_then_allow(self):
        r = self._post(TRIM_URL, [NAN_OLD], {'scope': 'all', 'allow_missing': False})
        self.assertEqual(r.status_code, 400)
        self.assertEqual(r.json()['code'], 'weight_missing_values')
        r2 = self._post(TRIM_URL, [NAN_OLD], {'scope': 'all', 'allow_missing': True})
        self.assertEqual(r2.status_code, 200)
        self.assertIn('NAN', _body(r2).decode('utf-8'))

    def test_trimtable_scope_guard_rejects_bool_and_float(self):
        for bad in (True, 1.0, 3, 'x'):
            r = self._post(TRIM_URL, [OLD], {'scope': bad, 'allow_missing': False})
            self.assertEqual(r.status_code, 400, bad)
            self.assertEqual(r.json()['code'], 'param_required', bad)
            self.assertEqual(r.json()['field'], 'scope', bad)

    def test_compare_csv_happy_and_group_names(self):
        r = self._post(CSV_URL, [OLD, NEW], {
            'kind': 'compare', 'group_names': {'1': '旧版', '2': '新版'},
        }, groups=[1, 2])
        self.assertEqual(r.status_code, 200)
        text = _body(r).decode('utf-8')
        self.assertIn('# Diff = 新版 − 旧版', text)
        self.assertIn('Bit_0_Diff', text)
        self.assertIn('.csv', r['Content-Disposition'])

    def test_datalog_csv_requires_datalog_source(self):
        r = self._post(CSV_URL, [OLD], {'kind': 'datalog_weight'})
        self.assertEqual(r.status_code, 400)
        self.assertEqual(r.json()['code'], 'param_required')
        r2 = self._post(CSV_URL, [DATALOG], {'kind': 'datalog_weight'})
        self.assertEqual(r2.status_code, 200)
        self.assertTrue(_body(r2).decode('utf-8').startswith('BG,0,0.1'))

    def test_requires_auth(self):
        anon = APIClient()
        r = anon.post(XLSX_URL, data={}, format='multipart')
        self.assertIn(r.status_code, (401, 403))

    def test_export_templates_registered_backend(self):
        expected = {
            'weight_trimtable': ('Weight_TrimTable_{filename}_{date}', 'txt'),
            'weight_report': ('Weight_Report_{filename}_{date}', 'html'),
            'weight_compare_csv': ('Weight_Compare_{filename}_{date}', 'csv'),
            'weight_datalog_csv': ('Weight_Datalog_{filename}_{date}', 'csv'),
        }
        for key, (default, _ext) in expected.items():
            self.assertEqual(EXPORT_TEMPLATE_DEFAULTS[key], default)
            self.assertEqual(EXPORT_TEMPLATE_VARIABLES[key],
                             ('filename', 'date', 'time', 'datetime', 'user'))
        self.assertIn('weight_plot', EXPORT_TEMPLATE_DEFAULTS)


REPORT_URL = '/api/v1/weight/workspace/export/report/'
HTML = '<!doctype html><html><body><h1>R</h1></body></html>'


class ReportEndpointTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(username='w-report', password='x-pass-12345678')
        self.client = APIClient()
        self.client.force_authenticate(user=self.user)

    def _post(self, html, extra=None):
        payload = {
            'sources': [{'id': 's1', 'filename': 'f1.csv', 'group': 1}],
            'options': {}, 'report_html': html, 'title': '报告', **(extra or {}),
        }
        data = {'payload': json.dumps(payload),
                'files': [SimpleUploadedFile('f1.csv', OLD, content_type='text/plain')]}
        return self.client.post(REPORT_URL, data=data, format='multipart')

    def test_report_happy_passes_html_and_registers_artifact(self):
        r = self._post(HTML)
        self.assertEqual(r.status_code, 200)
        self.assertIn('text/html', r['Content-Type'])
        self.assertEqual(_body(r).decode('utf-8'), HTML)
        self.assertIn('.html', r['Content-Disposition'])
        self.assertEqual(Artifact.objects.count(), 1)

    def test_report_guards(self):
        for bad in ('', '<div>no html tag</div>', 123, None):
            r = self._post(bad)
            self.assertEqual(r.status_code, 400, bad)
        with mock.patch('apps.weight.views_workspace.MAX_REPORT_HTML', 10):
            r = self._post(HTML)
            self.assertEqual(r.status_code, 400)
            self.assertEqual(r.json()['code'], 'weight_workspace_too_large')

    def _post_file(self, html):
        payload = {
            'sources': [{'id': 's1', 'filename': 'f1.csv', 'group': 1}],
            'options': {}, 'title': '报告',
        }
        data = {
            'payload': json.dumps(payload),
            'files': [SimpleUploadedFile('f1.csv', OLD, content_type='text/plain')],
            'report': SimpleUploadedFile('report.html', html.encode('utf-8'),
                                         content_type='text/html'),
        }
        return self.client.post(REPORT_URL, data=data, format='multipart')

    def test_report_accepts_file_part_beyond_post_field_cap(self):
        big = '<html><body>' + ('x' * (3 * 1024 * 1024)) + '</body></html>'
        r = self._post_file(big)
        self.assertEqual(r.status_code, 200)
        self.assertEqual(len(_body(r).decode('utf-8')), len(big))

    def test_report_file_part_guards(self):
        r = self._post_file('<div>no html tag</div>')
        self.assertEqual(r.status_code, 400)
        with mock.patch('apps.weight.views_workspace.MAX_REPORT_HTML', 10):
            r = self._post_file(HTML)
            self.assertEqual(r.status_code, 400)
            self.assertEqual(r.json()['code'], 'weight_workspace_too_large')
