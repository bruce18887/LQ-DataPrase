"""晶圆图 Summary xlsx 导出（T1）：版式判据 + worker 接线 + 多片提交降级通路。

版式对齐用户样例：Summary 一行一片（Total/Pass/Fail/Yield + BIN n 计数占比）；
每片一页 X 降序 / Y 降序、格内写 BIN 号、Pass 绿 / Fail 红 / M 黄。
跑法：python -X utf8 manage.py test test.backend.test_wafer_map_export
"""
import io
import os
import shutil
import tempfile
from datetime import timedelta
from unittest import mock

import openpyxl
import pandas as pd
from django.test import SimpleTestCase
from django.utils import timezone
from rest_framework.test import APITestCase

from apps.accounts.models import User
from apps.datafiles.models import DataFile
from apps.export.wafer_map_export import (
    COLOR_FAIL, COLOR_MISSING, COLOR_PASS, build_wafer_map_workbook)
from apps.jobs import executor, runner
from apps.jobs.models import Job

PASSWORD = 'x-wafer-export-12345678'


def _points():
    return [
        {'x': 0, 'y': 0, 'status': 'Pass', 'bin': '1'},
        {'x': 1, 'y': 0, 'status': 'Pass', 'bin': '1'},
        {'x': 0, 'y': 1, 'status': 'Fail', 'bin': '5'},
        {'x': 1, 'y': 1, 'status': 'Pass', 'bin': 'M'},
    ]


def _record(wafer_id='TTTA082982.05-02'):
    return {
        'wafer_id': wafer_id,
        'device_name': 'BN281R3CYCAA',
        'lot_id': 'TTTA082982.05',
        'points': _points(),
        'stats': {'total': 4, 'pass_count': 3, 'fail_count': 1, 'yield_pct': 75.0},
    }


def _load(content):
    return openpyxl.load_workbook(io.BytesIO(content), data_only=True)


class _FakeParser:
    def __init__(self, df, meta):
        self.df, self.meta = df, meta

    def parse(self, _path):
        return self.df, self.meta


GOOD_DF = pd.DataFrame({'X_COORD': [0, 1, 0], 'Y_COORD': [0, 0, 1],
                        'SOFT_BIN': ['1', '1', '5']})
# ANALYSIS-1：第四行 X_COORD=inf 不是 die。老口径下 Summary 的 Total 数它、
# 网格里没有它 ⇒ 同一本工作簿自相矛盾。
INF_DF = pd.DataFrame({'X_COORD': [0, 1, 0, float('inf')],
                       'Y_COORD': [0, 0, 1, 1],
                       'SOFT_BIN': ['1', '1', '5', '1']})
BAD_DF = pd.DataFrame({'A': [1]})
# 合并口径：两份同坐标不同 BIN —— 较晚创建的那份（NEW）必须胜出。
OLD_DF = pd.DataFrame({'X_COORD': [0, 1], 'Y_COORD': [0, 0],
                       'SOFT_BIN': ['5', '5']})
NEW_DF = pd.DataFrame({'X_COORD': [0, 1], 'Y_COORD': [0, 0],
                       'SOFT_BIN': ['1', '1']})
# X 列名与其它文件不同（列名闸的判据只看逐字列名，不看语义）。
X2_DF = pd.DataFrame({'X_COORD_V2': [0, 1], 'Y_COORD': [0, 0],
                      'SOFT_BIN': ['1', '1']})
PARSERS = {
    'GOOD': _FakeParser(GOOD_DF, {'format': 'STS8200'}),
    'INF': _FakeParser(INF_DF, {'format': 'STS8200'}),
    'BAD': _FakeParser(BAD_DF, {'format': 'STS8200'}),
    'OLD': _FakeParser(OLD_DF, {'format': 'STS8200', 'device_name': 'OLDDEV'}),
    'NEW': _FakeParser(NEW_DF, {'format': 'STS8200', 'device_name': 'NEWDEV'}),
    'X2': _FakeParser(X2_DF, {'format': 'STS8200'}),
}


def _fake_get_parser(fmt):
    return PARSERS[fmt]


class WaferWorkbookLayoutTests(SimpleTestCase):
    def test_summary_row_and_bin_columns(self):
        wb = _load(build_wafer_map_workbook([_record()]))
        self.assertEqual(wb.sheetnames, ['Summary', '001.TTTA082982.05-02'])
        ws = wb['Summary']
        headers = [ws.cell(9, c).value for c in range(1, 9)]
        self.assertEqual(headers, ['Wafer ID', 'Total', 'Pass', 'Fail', 'Yield',
                                   'BIN 1', 'BIN 2', 'BIN 3'])
        row = [ws.cell(10, c).value for c in range(1, 8)]
        self.assertEqual(row[:4], ['TTTA082982.05-02', 4, 3, 1])
        self.assertAlmostEqual(row[4], 0.75)
        self.assertEqual(ws['E10'].number_format, '0.00%')
        self.assertEqual(row[5], '2 (50.00)%')      # BIN 1
        self.assertEqual(row[6], '0 (0.00)%')       # BIN 2

    def test_grid_orientation_fills_and_labels(self):
        wb = _load(build_wafer_map_workbook([_record()]))
        ws = wb['001.TTTA082982.05-02']
        self.assertEqual(ws['C1'].value, 'X')
        # X 降序：1 在 C2、0 在 D2；Y 降序：1 在 B3、0 在 B4
        self.assertEqual([ws['C2'].value, ws['D2'].value], [1, 0])
        self.assertEqual([ws['B3'].value, ws['B4'].value], [1, 0])
        # X 降序 ⇒ x=1 在 C、x=0 在 D；(x=1,y=1) M 黄；(x=0,y=1) Fail bin5
        self.assertEqual(ws['C3'].value, 'M')
        self.assertEqual(ws['C3'].fill.fgColor.rgb, 'FF' + COLOR_MISSING)
        self.assertEqual(ws['D3'].value, 5)
        self.assertEqual(ws['D3'].fill.fgColor.rgb, 'FF' + COLOR_FAIL)
        self.assertEqual(ws['C4'].fill.fgColor.rgb, 'FF' + COLOR_PASS)
        self.assertEqual(ws['E2'].value, None)      # 晶圆外空格
        self.assertEqual(ws.freeze_panes, 'C3')     # 与样例一致
        self.assertEqual(ws.sheet_view.zoomScale, 25)

    def test_grid_column_width_matches_sample_aspect(self):
        """网格页全列 2.875 字符宽 + 22.5pt 行高（对齐样例，防 die 被拉扁）。"""
        wb = _load(build_wafer_map_workbook([_record()]))
        ws = wb['001.TTTA082982.05-02']
        covered = {}
        for dim in ws.column_dimensions.values():
            if dim.width:
                for col in range(dim.min, dim.max + 1):
                    covered[col] = dim.width
        for col in range(1, 5):          # A(Y 表头) + B(Y 值) + C/D(X 值)
            self.assertEqual(covered.get(col), 2.875, f'column {col}')
        self.assertEqual(ws.row_dimensions[3].height, 22.5)

    def test_two_wafers_get_ordered_unique_sheet_names(self):
        wb = _load(build_wafer_map_workbook(
            [_record('A'), _record('A'), _record('B')]))
        self.assertEqual(len(wb.sheetnames), 4)
        self.assertTrue(wb.sheetnames[1].startswith('001.A'))
        self.assertTrue(wb.sheetnames[2].startswith('002.A'))
        self.assertTrue(wb.sheetnames[3].startswith('003.B'))


class WaferMapRunnerTests(SimpleTestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix='lqdp-wafer-run-')
        self.addCleanup(shutil.rmtree, self.tmp, True)

    def _task(self, specs, **extra):
        task = {
            'file_specs': specs,
            'out_path': os.path.join(self.tmp, 'out.xlsx'),
            'result_name': 'out.xlsx',
            'progress_path': os.path.join(self.tmp, '.progress'),
        }
        task.update(extra)
        return task

    def test_worker_skips_coordless_files_and_writes_workbook(self):
        specs = [
            {'abs_path': 'g1.csv', 'fmt': 'GOOD', 'filename': 'g1.csv'},
            {'abs_path': 'b1.csv', 'fmt': 'BAD', 'filename': 'b1.csv'},
        ]
        with mock.patch.object(runner, 'get_parser', _fake_get_parser):
            result = runner.run_export_wafer_maps(self._task(specs))
        self.assertTrue(os.path.exists(result['out_path']))
        wb = _load(open(result['out_path'], 'rb').read())
        self.assertEqual(len(wb.sheetnames), 2)      # Summary + 唯一的 good
        with open(os.path.join(self.tmp, '.progress'), encoding='utf-8') as fh:
            self.assertEqual(int(fh.read()), 100)

    def test_all_coordless_raises_a_sentence(self):
        with mock.patch.object(runner, 'get_parser', _fake_get_parser):
            with self.assertRaisesMessage(ValueError, '坐标列'):
                runner.run_export_wafer_maps(self._task([
                    {'abs_path': 'b.csv', 'fmt': 'BAD', 'filename': 'b.csv'}]))

    def test_nonfinite_coordinate_row_is_excluded_from_summary_and_grid(self):
        """ANALYSIS-1/S1：inf 坐标行既不能进 Summary 的 Total，也不能进网格表头。

        老口径下 Summary 数 4 条记录、网格只画 3 个 die —— 同一本工作簿里
        「Total」与图不符（grid 侧早有 isfinite 掩码，stats 侧没有）。
        """
        specs = [{'abs_path': 'i1.csv', 'fmt': 'INF', 'filename': 'i1.csv'}]
        with mock.patch.object(runner, 'get_parser', _fake_get_parser):
            result = runner.run_export_wafer_maps(self._task(specs))
        wb = _load(open(result['out_path'], 'rb').read())
        summary = wb['Summary']
        sheet = wb[wb.sheetnames[1]]

        xs = [v for v in (sheet.cell(2, c).value for c in range(3, 11))
              if v is not None]
        ys = [v for v in (sheet.cell(r, 2).value for r in range(3, 11))
              if v is not None]
        dies = sum(1 for r in range(3, 3 + len(ys))
                   for c in range(3, 3 + len(xs))
                   if sheet.cell(r, c).value is not None)

        self.assertEqual(xs, [1, 0], 'inf 成了 X 表头')
        self.assertEqual(summary.cell(10, 2).value, 3)
        self.assertEqual(summary.cell(10, 2).value, dies,
                         'Summary 的 Total 与网格落地的 die 数不等')

    def test_merge_rejects_mismatched_coord_columns(self):
        """合并要求所有文件的 X/Y 列名逐字相同；不同名必须明确失败，不许硬拼。"""
        specs = [
            {'abs_path': 'old.csv', 'fmt': 'OLD', 'filename': 'old.csv',
             'created_at': '2026-01-01T00:00:00'},
            {'abs_path': 'x2.csv', 'fmt': 'X2', 'filename': 'x2.csv',
             'created_at': '2026-01-02T00:00:00'},
        ]
        with mock.patch.object(runner, 'get_parser', _fake_get_parser):
            with self.assertRaisesMessage(ValueError, '相同的 X/Y 列名'):
                runner.run_export_wafer_maps(self._task(specs, merge=True))

    def test_separate_mode_still_one_sheet_per_file(self):
        """merge=False（分离模式）保持原多页行为：Summary + 每片一页，防回归。"""
        specs = [
            {'abs_path': 'a.csv', 'fmt': 'NEW', 'filename': 'a.csv'},
            {'abs_path': 'b.csv', 'fmt': 'OLD', 'filename': 'b.csv'},
        ]
        with mock.patch.object(runner, 'get_parser', _fake_get_parser):
            result = runner.run_export_wafer_maps(self._task(specs, merge=False))
        wb = _load(open(result['out_path'], 'rb').read())
        self.assertEqual(wb.sheetnames, ['Summary', '001.a', '002.b'])

    def test_merge_bypasses_placeholder_ratio_guard(self):
        """6 份共用同一网格：unique/valid = 2/12 < 0.2。

        不显式传 `dedupe_min_ratio=0.0`，占位坐标比例闸会把整表 no-op ⇒ Summary
        的 Total 是拼接后的 12 条而不是去重后的 2 个 die。这条钉的是
        `compute_wafer_map_data(..., dedupe_min_ratio=0.0)` 那一句本身。
        """
        specs = [
            {'abs_path': f'f{i}.csv', 'fmt': 'NEW', 'filename': f'f{i}.csv',
             'created_at': f'2026-01-0{i}T00:00:00'}
            for i in range(1, 7)
        ]
        with mock.patch.object(runner, 'get_parser', _fake_get_parser):
            result = runner.run_export_wafer_maps(self._task(specs, merge=True))
        wb = _load(open(result['out_path'], 'rb').read())
        self.assertEqual(wb.sheetnames, ['Summary', '001.f1_merged'])
        self.assertEqual(wb['Summary']['B10'].value, 2)
        grid = wb['001.f1_merged']
        self.assertEqual([grid['C3'].value, grid['D3'].value], [1, 1])


class WaferMapSubmitTests(APITestCase):
    def setUp(self):
        self.user = User.objects.create_user('wafer_owner', 'w@localhost', PASSWORD)
        self.other = User.objects.create_user('wafer_other', 'wo@localhost', PASSWORD)
        self.client.force_authenticate(user=self.user)
        self.tmp = tempfile.mkdtemp(prefix='lqdp-wafer-submit-')
        self.addCleanup(shutil.rmtree, self.tmp, True)

    def _file(self, name, fmt='GOOD', owner=None):
        path = os.path.join(self.tmp, name)
        with open(path, 'w', encoding='utf-8') as fh:
            fh.write('x')
        return DataFile.objects.create(
            owner=owner or self.user, filename=name, file_path=path,
            file_size=1, format_type=fmt, status='ready')

    def test_multi_file_fallback_returns_workbook_and_marks_job_done(self):
        f1 = self._file('g1.csv')
        f2 = self._file('g2.csv')
        f3 = self._file('b1.csv', fmt='BAD')
        with mock.patch.object(runner, 'get_parser', _fake_get_parser), \
                mock.patch.object(executor, 'executor_available', lambda: False), \
                self.settings(MEDIA_ROOT=os.path.join(self.tmp, 'media')):
            resp = self.client.post('/api/v1/jobs/export_wafer_maps/',
                                    {'file_ids': [f1.id, f2.id, f3.id]}, format='json')
        self.assertEqual(resp.status_code, 200, resp.get('Content-Type'))
        self.assertEqual(resp['X-Job-Fallback'], '1')
        wb = _load(b''.join(resp.streaming_content))
        self.assertEqual(len(wb.sheetnames), 3)   # Summary + 2 good（bad 无坐标被跳过）
        job = Job.objects.get(owner=self.user)
        self.assertEqual(job.kind, 'export_wafer_maps')
        self.assertEqual(job.status, 'done')
        self.assertTrue(job.result_name.startswith('Wafer_Map_'))

    def test_merge_two_files_keeps_last_measurement(self):
        """合并：按 created_at 升序拼接、同坐标 keep last ⇒ 较晚创建文件的 BIN 胜出。

        提交顺序故意「新文件在前」：若实现只是按请求顺序 concat，keep last 留下
        的会是**旧**文件的 BIN 5，`C3/D3 == 1` 即红。Summary 只许一行、只许一张
        网格页 —— 合并产出一片，不是每片一页。
        """
        old = self._file('old.csv', fmt='OLD')
        new = self._file('new.csv', fmt='NEW')
        now = timezone.now()
        DataFile.objects.filter(pk=old.pk).update(created_at=now - timedelta(days=2))
        DataFile.objects.filter(pk=new.pk).update(created_at=now - timedelta(days=1))
        with mock.patch.object(runner, 'get_parser', _fake_get_parser), \
                mock.patch.object(executor, 'executor_available', lambda: False), \
                self.settings(MEDIA_ROOT=os.path.join(self.tmp, 'media')):
            resp = self.client.post(
                '/api/v1/jobs/export_wafer_maps/',
                {'file_ids': [new.id, old.id], 'merge': True}, format='json')
        self.assertEqual(resp.status_code, 200, resp.get('Content-Type'))
        self.assertEqual(resp['X-Job-Fallback'], '1')
        wb = _load(b''.join(resp.streaming_content))
        self.assertEqual(wb.sheetnames, ['Summary', '001.old_merged'])
        summary = wb['Summary']
        self.assertEqual(summary['A10'].value, 'old_merged')
        self.assertIsNone(summary['A11'].value)          # Summary 只有一行
        self.assertEqual(summary['B7'].value, '1 pcs')
        self.assertEqual(summary['B10'].value, 2)
        grid = wb['001.old_merged']
        self.assertEqual([grid['C3'].value, grid['D3'].value], [1, 1])
        self.assertEqual(grid['C3'].fill.fgColor.rgb, 'FF' + COLOR_PASS)
        job = Job.objects.get(owner=self.user)
        self.assertEqual(job.status, 'done')
        self.assertTrue(job.params.get('merge'))

    def test_merge_requires_two_files(self):
        """merge=true 且去重后少于 2 个文件 ⇒ 400，且不落 Job 行。"""
        mine = self._file('g1.csv')
        for file_ids in ([mine.id], [mine.id, mine.id]):
            with self.subTest(file_ids=file_ids):
                resp = self.client.post(
                    '/api/v1/jobs/export_wafer_maps/',
                    {'file_ids': file_ids, 'merge': True}, format='json')
                self.assertEqual(resp.status_code, 400)
                body = resp.json()
                self.assertEqual(body['code'], 'need_at_least_2_files')
                self.assertEqual(body['detail'], '合并导出至少选择 2 个文件')
        self.assertEqual(Job.objects.count(), 0)

    def test_validation_errors(self):
        resp = self.client.post('/api/v1/jobs/export_wafer_maps/', {}, format='json')
        self.assertEqual(resp.status_code, 400)
        self.assertEqual(resp.json()['code'], 'param_required')
        resp = self.client.post('/api/v1/jobs/export_wafer_maps/',
                                {'file_ids': ['x']}, format='json')
        self.assertEqual(resp.status_code, 400)
        self.assertEqual(resp.json()['code'], 'invalid_file_ids')
        foreign = self._file('g1.csv', owner=self.other)
        resp = self.client.post('/api/v1/jobs/export_wafer_maps/',
                                {'file_ids': [foreign.id]}, format='json')
        self.assertEqual(resp.status_code, 404)
        self.assertEqual(resp.json()['code'], 'file_not_found')

    def test_file_ids_reject_ambiguous_numbers_on_the_guard_sentence(self):
        """ANALYSIS-5/S9：`1.9` 过去被 `int()` 截成 1 直接进作业，`10**1000` 过去 500。

        断言钉的是**这道闸门的句子**，不是「反正都 400」（lessons 2026-11-15 同形）：
        闸门一删，`True → 1` 会撞「主键 1 不是你的」那条旁路（404 file_not_found），
        `10**1000` 会撞 SQLite 的 `pk__in` 溢出（500 internal_error），两者都不是
        ``invalid_file_ids``；只断状态码就能被旁路蒙过去。
        """
        mine = self._file('g1.csv')          # 真实存在的自有行 ⇒ 拒绝只能来自形状
        for value in (1.9, 2.5, True, 10 ** 1000, str(10 ** 1000),
                      'Infinity', '-Infinity', 'NaN', '1.9', '1e3', -5, 0,
                      [1], {'id': 1}):
            with self.subTest(value=repr(value)[:40]):
                resp = self.client.post('/api/v1/jobs/export_wafer_maps/',
                                        {'file_ids': [value]}, format='json')
                self.assertEqual(resp.status_code, 400, repr(value))
                body = resp.json()
                self.assertEqual(body['code'], 'invalid_file_ids', repr(value))
                self.assertEqual(body['detail'], 'file_ids 必须是文件 id 列表')

        # 字面量 `Infinity` 进不了 JSON body（DRF 的 renderer 与 parser 都是 strict，
        # 两个方向都拦），可达形态是字符串 —— 而 `float('Infinity')` 是合法转换，
        # 所以旧写法的 `int()` 只是**碰巧**在这儿抛了 ValueError。
        for literal in ('Infinity', '-Infinity', 'NaN', 'inf', '-inf', 'nan'):
            with self.subTest(literal=literal):
                resp = self.client.post('/api/v1/jobs/export_wafer_maps/',
                                        {'file_ids': [literal]}, format='json')
                self.assertEqual(resp.status_code, 400, literal)
                self.assertEqual(resp.json()['code'], 'invalid_file_ids')

        # 控制格：同一支请求把 id 换成合法整数就穿过这道闸（回落到同步导出，
        # 响应体是 xlsx 流而不是 JSON —— 能拿到 200 就说明没被 invalid_file_ids 拦）
        with mock.patch.object(runner, 'get_parser', _fake_get_parser), \
                mock.patch.object(executor, 'executor_available', lambda: False), \
                self.settings(MEDIA_ROOT=os.path.join(self.tmp, 'media')):
            resp = self.client.post('/api/v1/jobs/export_wafer_maps/',
                                    {'file_ids': [mine.id]}, format='json')
        self.assertEqual(resp.status_code, 200)   # FileResponse：没有 .content 可读
        self.assertEqual(resp['X-Job-Fallback'], '1')
        wb = _load(b''.join(resp.streaming_content))
        self.assertEqual(len(wb.sheetnames), 2)   # Summary + 那一片 GOOD
