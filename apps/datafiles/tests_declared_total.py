"""表头 Total 与解析行数校验（CTA/STS 的 Total 行 vs 实际数据行）。

判据（T1，DTO/契约层）：
- ``extract_declared_total`` 只认行首 ``Total,`` / ``Total:`` 后的整数；
  ``Total Testing Time: ...`` 不得被当成 Total（它就是同文件的另一行）。
- CTA / STS 夹具解析后 ``metadata['declared_total']`` 等于表头声明值。
- 上传一致文件 → ``row_count_mismatch`` 为 False；截短文件（Total 保留）
  仍 201 上传，``declared_row_count`` 保持原值且 mismatch 为 True。
- 同路径重传（内容行数变化）→ ``row_count`` 与 ``declared_row_count`` 都刷新
  （旧实现只刷新组合/批次号/标签，行数会一直停在首次导入值）。
- 同路径重传只刷新计数：``DataFile.metadata`` 保持创建时的原值，不把
  整份 parser metadata（units/mins/maxs，宽表可达上千列）搬进 DB 与响应体。
- 同路径重传且计数/声明全不变 → **不写库**（``updated_at`` 不跳、零条 UPDATE）。
- 只改表头 Total（数据行数与列宽逐字不变）→ 只有 ``declared_row_count`` 的值变，
  整次重传仅一条 DataFile UPDATE，``updated_at`` 随之刷新一次。
- ``declared_row_count`` 是解析链路的只读契约：详情与列表两个序列化器都收不下它，
  PATCH 伪造的声明值既进不了 ``validated_data``，也落不了库。
"""

import os
import shutil
import tempfile
from contextlib import contextmanager
from unittest import mock

from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db.models.query import QuerySet
from django.test import SimpleTestCase, override_settings
from rest_framework.test import APITestCase

from apps.datafiles.models import DataFile
from apps.datafiles.parsers.base import extract_declared_total
from apps.datafiles.parsers.cta8290d import CTA8290DParser
from apps.datafiles.parsers.sts8200 import STS8200Parser
from apps.datafiles.serializers import DataFileListSerializer, DataFileSerializer
from apps.datafiles.services import get_cached_parsed_file


def _cta_csv(total, data_rows, with_total=True, extra_cols=0):
    """CTA8290D 小夹具：[SUMMARY] 的 Total 行 + [Data] 数据区（data_rows 行）。

    extra_cols>0 时在 TestA 之后追加同构列（Extra1..N），用来在重传时改变列数。
    """
    summary = f'Total,{total},100.00%,\n' if with_total else ''
    extra_head = ''.join(f',Extra{i}' for i in range(1, extra_cols + 1))
    head = (
        '[GENERAL],\n'
        'Tester_Type,CTA8290DPlus,\n'
        '[SUMMARY]\n'
        f'{summary}'
        '[Data]\n'
        f'Serial_No,Part_No,Site_No,TestA{extra_head}\n'
        f',,,V{",V" * extra_cols}\n'
        f',,,0.0{",0.0" * extra_cols}\n'
        f',,,10.0{",10.0" * extra_cols}\n'
    )

    def data_row(i):
        extras = ''.join(f',{float(i)}' for _ in range(extra_cols))
        return f'{i},P{i},1,{float(i)}{extras}\n'

    rows = ''.join(data_row(i) for i in range(1, data_rows + 1))
    return head + rows


_STS_CSV = (
    'STS8200-43 StationA\n'
    'Beginning Time: 2026-01-03 09:00:00\n'
    'Total Testing Time: 0 day 0:37:33\n'
    'Total: 2\n'
    'Program: /remote/path/JAVBN281R3CYCAAV1.6.pgs\n'
    'SITE_NUM,PART_ID,PASSFG,SOFT_BIN,T_TIME,TestA\n'
    ',,,,ms,V\n'
    ',,,,0,0\n'
    ',,,,10,5\n'
    '# end of limits\n'
    '1,P1,1,1,0.1,1.5\n'
    '2,P2,1,1,0.2,3.5\n'
)


class _TempCsvMixin:
    def write_csv(self, text):
        fd, path = tempfile.mkstemp(suffix='.csv', text=True)
        os.close(fd)
        with open(path, 'w', encoding='utf-8', newline='') as f:
            f.write(text)
        self.addCleanup(os.remove, path)
        return path


class DeclaredTotalRegexTests(SimpleTestCase):
    def test_cta_summary_total(self):
        lines = ['[SUMMARY]\n', 'Total,2525,100.00%,627,100.00%,\n']
        self.assertEqual(extract_declared_total(lines), 2525)

    def test_sts_colon_total(self):
        lines = ['Total Testing Time: 0 day 0:37:33\n', 'Total: 14174\n']
        self.assertEqual(extract_declared_total(lines), 14174)

    def test_no_total_returns_none(self):
        self.assertIsNone(extract_declared_total(['Test Name,x\n']))

    def test_total_testing_time_is_not_total(self):
        self.assertIsNone(extract_declared_total(['Total Testing Time: 0 day\n']))


class DeclaredTotalParserTests(_TempCsvMixin, SimpleTestCase):
    def test_cta_metadata_declares_total(self):
        df, meta = CTA8290DParser().parse(
            self.write_csv(_cta_csv(total=2, data_rows=2)))
        self.assertEqual(df.shape[0], 2)
        self.assertEqual(meta['declared_total'], 2)

    def test_sts_metadata_declares_total(self):
        df, meta = STS8200Parser().parse(self.write_csv(_STS_CSV))
        self.assertEqual(df.shape[0], 2)
        self.assertEqual(meta['declared_total'], 2)


class _UploadApiMixin:
    """上传夹具：临时 MEDIA_ROOT + 已登录用户；数据一律自造，不读真实样例。"""

    def setUp(self):
        self.media_root = tempfile.mkdtemp(prefix='declared_total_')
        override = override_settings(MEDIA_ROOT=self.media_root)
        override.enable()
        self.addCleanup(override.disable)
        self.addCleanup(shutil.rmtree, self.media_root, ignore_errors=True)
        self.user = get_user_model().objects.create_user(
            username='declared_user', password='pw')
        self.client.force_authenticate(self.user)

    def _upload(self, name, content):
        uploaded = SimpleUploadedFile(name, content.encode('utf-8'))
        return self.client.post('/api/v1/upload/', {'files': [uploaded]},
                                format='multipart')

    @contextmanager
    def _capture_datafile_updates(self):
        """记录本次请求里 ``DataFile`` 的 QuerySet.update 语句（SET 列 → 值）。

        行值相同推不出「写没写、写了几条」：只改声明的重传与全不变的重传
        在 DB 里的可见差异只有 ``updated_at``，而「只刷新一次」必须数语句。
        这里只旁观、不改写行为，且过滤到 ``DataFile`` 模型本身。
        """
        recorded = []
        real_update = QuerySet.update

        def spy(queryset, **kwargs):
            if queryset.model is DataFile:
                recorded.append(kwargs)
            return real_update(queryset, **kwargs)

        with mock.patch.object(QuerySet, 'update', spy):
            yield recorded


class DeclaredTotalUploadTests(_UploadApiMixin, APITestCase):
    def test_consistent_file_has_no_mismatch(self):
        resp = self._upload('e2e_total_ok.csv', _cta_csv(total=2, data_rows=2))
        self.assertEqual(resp.status_code, 201, resp.data)
        row = resp.data[0]
        self.assertEqual(row['row_count'], 2)
        self.assertEqual(row['declared_row_count'], 2)
        self.assertFalse(row['row_count_mismatch'])

    def test_truncated_file_uploads_with_mismatch(self):
        resp = self._upload('e2e_total_short.csv', _cta_csv(total=3, data_rows=2))
        self.assertEqual(resp.status_code, 201, resp.data)
        row = resp.data[0]
        self.assertEqual(row['declared_row_count'], 3)
        self.assertEqual(row['row_count'], 2)
        self.assertTrue(row['row_count_mismatch'])
        db_row = DataFile.objects.get(pk=row['id'])
        self.assertEqual(db_row.declared_row_count, 3)

    def test_file_without_total_has_null_declared_and_no_mismatch(self):
        resp = self._upload(
            'e2e_total_absent.csv', _cta_csv(total=2, data_rows=2, with_total=False))
        self.assertEqual(resp.status_code, 201, resp.data)
        row = resp.data[0]
        self.assertIsNone(row['declared_row_count'])
        self.assertFalse(row['row_count_mismatch'])

    def test_list_endpoint_exposes_mismatch(self):
        self._upload('e2e_total_list.csv', _cta_csv(total=4, data_rows=2))
        resp = self.client.get('/api/v1/files/', {'page_size': 100})
        self.assertEqual(resp.status_code, 200)
        body = resp.data if isinstance(resp.data, list) else resp.data['results']
        row = next(r for r in body if r['filename'] == 'e2e_total_list.csv')
        self.assertEqual(row['declared_row_count'], 4)
        self.assertTrue(row['row_count_mismatch'])

    def test_reupload_same_path_refreshes_both_counts(self):
        name = 'e2e_total_reupload.csv'
        first = self._upload(name, _cta_csv(total=2, data_rows=2))
        self.assertEqual(first.status_code, 201, first.data)
        self.assertFalse(first.data[0]['row_count_mismatch'])

        second = self._upload(name, _cta_csv(total=5, data_rows=3))
        self.assertEqual(second.status_code, 201, second.data)
        self.assertEqual(
            DataFile.objects.filter(owner=self.user, file_type='single').count(), 1)
        db_row = DataFile.objects.get(filename=name)
        self.assertEqual(db_row.row_count, 3)
        self.assertEqual(db_row.declared_row_count, 5)
        self.assertTrue(second.data[0]['row_count_mismatch'])

    def test_reupload_same_path_keeps_parser_metadata_out_of_db(self):
        """同路径重传刷新计数，但不把整份 parser metadata 写进 DB / 响应体。"""
        name = 'e2e_total_meta.csv'
        first = self._upload(name, _cta_csv(total=5, data_rows=3))
        self.assertEqual(first.status_code, 201, first.data)
        pk = first.data[0]['id']
        self.assertEqual(DataFile.objects.get(pk=pk).metadata, {})

        # 列数也从 4 变 5：col_count 必须跟着刷新，才能与 metadata 的保持原值区分开。
        second = self._upload(
            name, _cta_csv(total=7, data_rows=4, extra_cols=1))
        self.assertEqual(second.status_code, 201, second.data)
        db_row = DataFile.objects.get(pk=pk)
        self.assertEqual(db_row.row_count, 4)
        self.assertEqual(db_row.col_count, 5)
        self.assertEqual(db_row.declared_row_count, 7)
        self.assertEqual(
            db_row.metadata, {},
            '重传不得把 parser metadata（units/mins/maxs）落库')

        detail = self.client.get(f'/api/v1/files/{pk}/')
        self.assertEqual(detail.status_code, 200)
        self.assertFalse(
            {'units', 'mins', 'maxs'} & set(detail.data.get('metadata') or {}),
            '详情响应不应随重传带出整份 parser metadata')

        listing = self.client.get('/api/v1/files/', {'page_size': 100})
        self.assertEqual(listing.status_code, 200)
        body = listing.data if isinstance(listing.data, list) else listing.data['results']
        row = next(r for r in body if r['filename'] == name)
        self.assertFalse(
            {'units', 'mins', 'maxs'} & set(row.get('metadata') or {}),
            '列表行不应带出整份 parser metadata')

    def test_reupload_changing_only_total_updates_that_column_once(self):
        """行数/列宽逐字不变、只改表头 Total：只该动声明列，且只刷新一次。"""
        name = 'e2e_total_only_declared.csv'
        first = self._upload(name, _cta_csv(total=2, data_rows=2))
        self.assertEqual(first.status_code, 201, first.data)
        pk = first.data[0]['id']
        before = DataFile.objects.get(pk=pk)
        self.assertEqual(
            (before.row_count, before.col_count, before.declared_row_count),
            (2, 4, 2))

        with self._capture_datafile_updates() as writes:
            second = self._upload(name, _cta_csv(total=5, data_rows=2))

        self.assertEqual(second.status_code, 201, second.data)
        after = DataFile.objects.get(pk=pk)
        # 数据行数与列宽都没变 ⇒ 这两列的值不得被这次重传改坏。
        self.assertEqual((after.row_count, after.col_count), (2, 4))
        self.assertEqual(after.declared_row_count, 5)
        self.assertEqual(second.data[0]['declared_row_count'], 5)
        self.assertTrue(second.data[0]['row_count_mismatch'])
        # 「刷新一次」= 整次重传只有一条 DataFile UPDATE，且声明值与 updated_at
        # 写在同一条语句里；没有第二条补写。
        self.assertGreater(after.updated_at, before.updated_at)
        self.assertEqual(len(writes), 1, writes)
        self.assertEqual(writes[0].get('declared_row_count'), 5)
        self.assertIn('updated_at', writes[0])
        self.assertEqual(writes[0].get('row_count', before.row_count),
                         before.row_count)
        self.assertEqual(writes[0].get('col_count', before.col_count),
                         before.col_count)

    def test_reupload_with_identical_counts_writes_nothing(self):
        """同路径重传且计数/声明全不变：全短路，一条 UPDATE 都不发。"""
        name = 'e2e_total_noop.csv'
        first = self._upload(name, _cta_csv(total=2, data_rows=2))
        self.assertEqual(first.status_code, 201, first.data)
        pk = first.data[0]['id']
        before = DataFile.objects.get(pk=pk)

        with self._capture_datafile_updates() as writes:
            second = self._upload(name, _cta_csv(total=2, data_rows=2))

        self.assertEqual(second.status_code, 201, second.data)
        self.assertEqual(writes, [], '计数与声明都没变时不得再写库')
        after = DataFile.objects.get(pk=pk)
        self.assertEqual(after.updated_at, before.updated_at)
        self.assertEqual(
            (after.row_count, after.col_count, after.declared_row_count),
            (before.row_count, before.col_count, before.declared_row_count))
        self.assertFalse(second.data[0]['row_count_mismatch'])


class ReuploadDispatchKeyTests(_UploadApiMixin, APITestCase):
    """同路径重传必须刷新**解析分派键**，不只是计数。

    读侧按 ``datafile.format_type`` 选 parser（``services.get_cached_parsed_file``
    → ``get_parser``）：同一路径换成另一种格式的内容后，格式留在旧值就会让
    browse/导出一直用旧 parser 的列集合与单位去解一份新格式文件 —— 行数刷新了，
    解析口径却还是错的。``program_name`` / ``status`` 同理是内容属性。
    """

    def test_switching_format_refreshes_dispatch_keys(self):
        name = 'e2e_dispatch_switch.csv'
        first = self._upload(name, _cta_csv(total=2, data_rows=2))
        self.assertEqual(first.status_code, 201, first.data)
        pk = first.data[0]['id']
        before = DataFile.objects.get(pk=pk)
        self.assertEqual(
            (before.format_type, before.status, before.program_name),
            ('CTA8290D', 'ready', ''))

        # 同一路径换成 STS 内容：格式、程序名、状态都必须跟着内容走。
        with self._capture_datafile_updates() as writes:
            second = self._upload(name, _STS_CSV)
        self.assertEqual(second.status_code, 201, second.data)

        after = DataFile.objects.get(pk=pk)
        self.assertEqual(after.format_type, 'STS8200')
        self.assertEqual(after.status, 'ready')
        self.assertEqual(after.program_name, 'JAVBN281R3CYCAAV1.6.pgs')
        # 计数照旧刷新，且分派键与计数写在**同一条** UPDATE 里。
        self.assertEqual((after.row_count, after.col_count), (2, 6))
        self.assertEqual(after.declared_row_count, 2)
        self.assertEqual(len(writes), 1, writes)
        self.assertEqual(writes[0].get('format_type'), 'STS8200')
        self.assertEqual(writes[0].get('program_name'),
                         'JAVBN281R3CYCAAV1.6.pgs')

        # 读侧不再用旧 parser：缓存键含 format_type，取回的就是 STS 的解析结果。
        _, metadata, fmt = get_cached_parsed_file(pk, self.user.pk)
        self.assertEqual(fmt, 'STS8200')
        self.assertEqual(metadata['format'], 'STS8200')

    def test_unknown_content_keeps_format_but_marks_row_error(self):
        """解析失败时的口径与创建路径对齐：格式回落到旧值（写 Unknown 会让读侧抛），
        行必须标红 —— 一个解不开的文件不该继续显示 ready。"""
        name = 'e2e_dispatch_unknown.csv'
        first = self._upload(name, _cta_csv(total=2, data_rows=2))
        self.assertEqual(first.status_code, 201, first.data)
        pk = first.data[0]['id']

        second = self._upload(name, 'not a known report\n1,2,3\n')
        self.assertEqual(second.status_code, 201, second.data)

        after = DataFile.objects.get(pk=pk)
        self.assertEqual(after.format_type, 'CTA8290D')
        self.assertEqual(after.status, 'error')
        self.assertEqual(after.program_name, '')


class DeclaredTotalReadOnlySerializerTests(_UploadApiMixin, APITestCase):
    """声明行数只由解析链路写：两个序列化器都收不下客户端给的值。"""

    def _upload_row(self, name='e2e_total_ro.csv', total=2, data_rows=2):
        resp = self._upload(name, _cta_csv(total=total, data_rows=data_rows))
        self.assertEqual(resp.status_code, 201, resp.data)
        return DataFile.objects.get(pk=resp.data[0]['id'])

    def test_detail_serializer_declared_row_count_is_read_only(self):
        datafile = self._upload_row()
        serializer = DataFileSerializer(datafile)
        writable = {field.field_name for field in serializer._writable_fields}
        self.assertNotIn('declared_row_count', writable)
        # 反方向：带假声明值的载荷必须丢掉该键，不能进 validated_data。
        probe = DataFileSerializer(
            datafile, data={'declared_row_count': 999}, partial=True)
        self.assertTrue(probe.is_valid(), probe.errors)
        self.assertNotIn('declared_row_count', probe.validated_data)

    def test_list_serializer_counted_fields_are_read_only(self):
        """列表行今天只读不写；仍把三个计数列锁住，防将来复用成写序列化器。"""
        datafile = self._upload_row(total=4)
        serializer = DataFileListSerializer(datafile)
        writable = {field.field_name for field in serializer._writable_fields}
        self.assertEqual(
            writable & {'declared_row_count', 'row_count', 'col_count'}, set())
        # 只读不等于不暴露：警告图标读的就是这两个输出键。
        self.assertEqual(serializer.data['declared_row_count'], 4)
        self.assertTrue(serializer.data['row_count_mismatch'])

    def test_patch_cannot_forge_declared_row_count(self):
        datafile = self._upload_row(total=3)
        resp = self.client.patch(
            f'/api/v1/files/{datafile.pk}/', {'declared_row_count': 999},
            format='json')
        self.assertEqual(resp.status_code, 200, resp.data)
        datafile.refresh_from_db()
        self.assertEqual(datafile.declared_row_count, 3)
