import io
import json
import os
import shutil
import tempfile
import zipfile
from unittest import skipUnless
from unittest.mock import patch

import pandas as pd
from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from rest_framework.test import APITestCase

from apps.datafiles.models import DataCombination, DataFile
from apps.datafiles.serializers import DataFileSerializer
from apps.datafiles.utils import resolve_file_path
from apps.datafiles.views import _helpers, _user_upload_dir


MIN_CSV = (
    '[GENERAL],\nTester_Type,CTA8290DPlus,\n[Data]\n'
    'col1,col2\nu1,u2\nmin1,min2\nmax1,max2\n1,2\n3,4\n'
).encode()


def zip_bytes(entries):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w') as zf:
        for name, content in entries.items():
            zf.writestr(name, content)
    return buf.getvalue()


class CombinationImportTests(APITestCase):
    def setUp(self):
        self.media = tempfile.mkdtemp(prefix='combo-import-')
        self.addCleanup(shutil.rmtree, self.media, ignore_errors=True)
        override = override_settings(MEDIA_ROOT=self.media)
        override.enable()
        self.addCleanup(override.disable)
        User = get_user_model()
        self.owner = User.objects.create_user('combo_import_owner', password='x')
        self.client.force_authenticate(self.owner)
        self.combo = DataCombination.objects.create(owner=self.owner, name='gage')

    def _upload(self, filename, content, **fields):
        uploaded = SimpleUploadedFile(filename, content)
        return self.client.post('/api/v1/upload/', {
            'files': uploaded, **fields,
        }, format='multipart')

    def _write_batch_csv(self, batch_name, filename, content=MIN_CSV):
        path = os.path.join(_user_upload_dir(self.owner, 'batch'), batch_name, filename)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, 'wb') as fh:
            fh.write(content)
        return path

    def _make_single(self, filename='a.csv'):
        path = os.path.join(_user_upload_dir(self.owner, 'single'), filename)
        with open(path, 'wb') as fh:
            fh.write(MIN_CSV)
        return DataFile.objects.create(
            owner=self.owner,
            filename=filename,
            file_path=path,
            file_size=len(MIN_CSV),
            format_type='CTA8290D',
            file_type='single',
            status='ready',
        )

    def test_single_upload_accepts_combination_and_manual_tags(self):
        resp = self._upload(
            'a.csv', MIN_CSV,
            combination_id=str(self.combo.id),
            tags=json.dumps(['manual']),
        )
        self.assertEqual(resp.status_code, 201, resp.data)
        row = DataFile.objects.get(filename='a.csv')
        self.assertEqual(row.combination_id, self.combo.id)
        # 批次号只属于批次语境：单文件上传恒为空，系统标签只有组合名。
        self.assertEqual(row.batch_no, '')
        self.assertEqual(row.tags, ['manual'])
        self.assertEqual(resp.data[0]['managed_tags'], ['gage'])

    def test_single_upload_rejects_batch_no(self):
        resp = self._upload(
            'a.csv', MIN_CSV, batch_no='BE01-2608130015')
        self.assertEqual(resp.status_code, 400, resp.data)
        self.assertEqual(resp.data['code'], 'validation_error')
        self.assertFalse(DataFile.objects.filter(filename='a.csv').exists())
        self.assertFalse(os.path.exists(os.path.join(
            _user_upload_dir(self.owner, 'single'), 'a.csv')))

    def test_invalid_combination_or_tags_fails_before_file_write(self):
        resp = self._upload(
            'bad.csv', MIN_CSV, combination_id='999', tags='["manual"]')
        self.assertEqual(resp.status_code, 404)
        self.assertFalse(DataFile.objects.filter(filename='bad.csv').exists())
        self.assertFalse(os.path.exists(os.path.join(
            _user_upload_dir(self.owner, 'single'), 'bad.csv')))

        resp = self._upload('bad2.csv', MIN_CSV, tags='not-json')
        self.assertEqual(resp.status_code, 400)
        self.assertFalse(DataFile.objects.filter(filename='bad2.csv').exists())
        self.assertFalse(os.path.exists(os.path.join(
            _user_upload_dir(self.owner, 'single'), 'bad2.csv')))

    def test_zip_uses_parser_lot_id_and_does_not_use_zip_name(self):
        parsed = (
            'CTA8290D', pd.DataFrame({'col1': [1], 'col2': [2]}),
            {'lot_id': 'BE01-2608130015'}, 1, 2, 'PTS',
        )
        with patch.object(_helpers, 'parse_file_meta', return_value=parsed):
            resp = self._upload('LOT-NAME.zip', zip_bytes({'a.csv': MIN_CSV}))
        self.assertEqual(resp.status_code, 201, resp.data)
        row = DataFile.objects.get(filename='a.csv')
        self.assertEqual(row.batch_name, 'LOT-NAME')
        self.assertEqual(row.batch_no, 'BE01-2608130015')
        combo = DataCombination.objects.get(
            owner=self.owner, kind='batch', batch_name='LOT-NAME')
        self.assertEqual(row.combination_id, combo.id)

    def test_zip_without_lot_id_leaves_batch_number_empty(self):
        parsed = (
            'CTA8290D', pd.DataFrame({'col1': [1], 'col2': [2]}),
            {}, 1, 2, 'PTS',
        )
        with patch.object(_helpers, 'parse_file_meta', return_value=parsed):
            resp = self._upload('LOT-NAME.zip', zip_bytes({'a.csv': MIN_CSV}))
        self.assertEqual(resp.status_code, 201, resp.data)
        row = DataFile.objects.get(filename='a.csv')
        self.assertEqual(row.batch_no, '')
        self.assertEqual(resp.data[0]['managed_tags'], ['LOT-NAME'])

    def test_new_zip_row_prefers_explicit_batch_over_parser_lot_id(self):
        parsed = (
            'CTA8290D', pd.DataFrame({'col1': [1], 'col2': [2]}),
            {'lot_id': 'BE01-PARSED'}, 1, 2, 'PTS',
        )
        with patch.object(_helpers, 'parse_file_meta', return_value=parsed):
            resp = self._upload(
                'LOT-EXPLICIT.zip', zip_bytes({'a.csv': MIN_CSV}),
                batch_no='BE01-EXPLICIT',
            )
        self.assertEqual(resp.status_code, 201, resp.data)
        row = DataFile.objects.get(filename='a.csv')
        self.assertEqual(row.batch_no, 'BE01-EXPLICIT')
        self.assertEqual(resp.data[0]['managed_tags'], [
            'LOT-EXPLICIT', 'LOT-EXPLICIT / BE01-EXPLICIT',
        ])

    def test_existing_zip_row_backfills_empty_batch_from_new_parser_lot_id(self):
        parsed_without_lot = (
            'CTA8290D', pd.DataFrame({'col1': [1], 'col2': [2]}),
            {}, 1, 2, 'PTS',
        )
        with patch.object(_helpers, 'parse_file_meta', return_value=parsed_without_lot):
            first = self._upload(
                'LOT-BACKFILL.zip', zip_bytes({'a.csv': MIN_CSV}))
        self.assertEqual(first.status_code, 201, first.data)
        row = DataFile.objects.get(filename='a.csv')
        self.assertEqual(row.batch_no, '')
        self.assertEqual(first.data[0]['managed_tags'], ['LOT-BACKFILL'])

        parsed_with_lot = (
            'CTA8290D', pd.DataFrame({'col1': [1], 'col2': [2]}),
            {'lot_id': 'BE01-BACKFILL'}, 1, 2, 'PTS',
        )
        with patch.object(_helpers, 'parse_file_meta', return_value=parsed_with_lot):
            second = self._upload(
                'LOT-BACKFILL.zip', zip_bytes({'a.csv': MIN_CSV}))
        self.assertEqual(second.status_code, 201, second.data)
        row.refresh_from_db()
        self.assertEqual(row.batch_no, 'BE01-BACKFILL')
        self.assertEqual(DataFileSerializer(row).data['managed_tags'], [
            'LOT-BACKFILL', 'LOT-BACKFILL / BE01-BACKFILL',
        ])

    def test_existing_zip_row_keeps_batch_when_parser_lot_id_changes(self):
        parsed_original = (
            'CTA8290D', pd.DataFrame({'col1': [1], 'col2': [2]}),
            {'lot_id': 'BE01-ORIGINAL'}, 1, 2, 'PTS',
        )
        with patch.object(_helpers, 'parse_file_meta', return_value=parsed_original):
            first = self._upload('LOT-KEEP.zip', zip_bytes({'a.csv': MIN_CSV}))
        self.assertEqual(first.status_code, 201, first.data)
        row = DataFile.objects.get(filename='a.csv')
        self.assertEqual(row.batch_no, 'BE01-ORIGINAL')

        parsed_changed = (
            'CTA8290D', pd.DataFrame({'col1': [1], 'col2': [2]}),
            {'lot_id': 'BE01-CHANGED'}, 1, 2, 'PTS',
        )
        with patch.object(_helpers, 'parse_file_meta', return_value=parsed_changed):
            second = self._upload('LOT-KEEP.zip', zip_bytes({'a.csv': MIN_CSV}))
        self.assertEqual(second.status_code, 201, second.data)
        row.refresh_from_db()
        self.assertEqual(row.batch_no, 'BE01-ORIGINAL')
        self.assertEqual(DataFileSerializer(row).data['managed_tags'], [
            'LOT-KEEP', 'LOT-KEEP / BE01-ORIGINAL',
        ])

    def test_reupload_links_batch_combination_and_merges_manual_tags(self):
        first = self._upload('LOT-R.zip', zip_bytes({'a.csv': MIN_CSV}), tags='["old"]')
        self.assertEqual(first.status_code, 201, first.data)
        second = self._upload(
            'LOT-R.zip', zip_bytes({'a.csv': MIN_CSV}), tags='["new"]')
        self.assertEqual(second.status_code, 201, second.data)
        self.assertEqual(DataFile.objects.filter(filename='a.csv').count(), 1)
        combo = DataCombination.objects.get(
            owner=self.owner, kind='batch', batch_name='LOT-R')
        row = DataFile.objects.get(filename='a.csv')
        self.assertEqual(row.combination_id, combo.id)
        self.assertEqual({tag.lower() for tag in row.tags}, {'old', 'new'})

    @skipUnless(os.name == 'nt', 'Windows paths are case-insensitive')
    def test_zip_reimport_matches_filename_case_and_refreshes_metadata(self):
        first = self._upload(
            'LOT-CASE.zip', zip_bytes({'a.csv': MIN_CSV}), tags='["old"]')
        self.assertEqual(first.status_code, 201, first.data)
        second = self._upload(
            'LOT-CASE.zip', zip_bytes({'A.csv': MIN_CSV}),
            batch_no='BE01-CASE', tags='["new"]',
        )
        self.assertEqual(second.status_code, 201, second.data)
        self.assertEqual(DataFile.objects.filter(batch_name='LOT-CASE').count(), 1)
        combo = DataCombination.objects.get(
            owner=self.owner, kind='batch', batch_name='LOT-CASE')
        row = DataFile.objects.get(batch_name='LOT-CASE')
        self.assertEqual(row.combination_id, combo.id)
        self.assertEqual(row.batch_no, 'BE01-CASE')
        self.assertEqual({tag.lower() for tag in row.tags}, {'old', 'new'})
        self.assertEqual(DataFileSerializer(row).data['managed_tags'], [
            'LOT-CASE', 'LOT-CASE / BE01-CASE',
        ])

    def test_zip_with_duplicate_normalized_target_registers_one_row(self):
        resp = self._upload(
            'LOT-DUP.zip', zip_bytes({'a.csv': MIN_CSV, './a.csv': MIN_CSV}))
        self.assertEqual(resp.status_code, 201, resp.data)
        self.assertEqual(len(resp.data), 1)
        self.assertEqual(DataFile.objects.filter(batch_name='LOT-DUP').count(), 1)

    @skipUnless(os.name == 'nt', 'Windows paths are case-insensitive')
    def test_batch_dir_reimport_matches_filename_case_and_refreshes_metadata(self):
        path = self._write_batch_csv('LOT-DIR-CASE', 'a.csv')
        first = self.client.post('/api/v1/batch-dirs/import/', {
            'dir_name': 'LOT-DIR-CASE', 'tags': json.dumps(['old']),
        }, format='json')
        self.assertEqual(first.status_code, 201, first.data)
        os.rename(path, os.path.join(os.path.dirname(path), 'A.csv'))

        second = self.client.post('/api/v1/batch-dirs/import/', {
            'dir_name': 'LOT-DIR-CASE',
            'batch_no': 'BE01-DIR-CASE',
            'tags': json.dumps(['new']),
        }, format='json')
        self.assertEqual(second.status_code, 201, second.data)
        self.assertEqual(DataFile.objects.filter(batch_name='LOT-DIR-CASE').count(), 1)
        combo = DataCombination.objects.get(
            owner=self.owner, kind='batch', batch_name='LOT-DIR-CASE')
        row = DataFile.objects.get(batch_name='LOT-DIR-CASE')
        self.assertEqual(row.combination_id, combo.id)
        self.assertEqual(row.batch_no, 'BE01-DIR-CASE')
        self.assertEqual({tag.lower() for tag in row.tags}, {'old', 'new'})
        self.assertEqual(DataFileSerializer(row).data['managed_tags'], [
            'LOT-DIR-CASE', 'LOT-DIR-CASE / BE01-DIR-CASE',
        ])

    def test_batch_dir_import_and_reimport_update_metadata_without_duplicates(self):
        self._write_batch_csv('LOT-DIR', 'a.csv')
        first = self.client.post('/api/v1/batch-dirs/import/', {
            'dir_name': 'LOT-DIR',
            'batch_no': ' BE01-1 ',
            'tags': json.dumps(['manual']),
        }, format='json')
        self.assertEqual(first.status_code, 201, first.data)
        combo = DataCombination.objects.get(
            owner=self.owner, kind='batch', batch_name='LOT-DIR')
        row = DataFile.objects.get(filename='a.csv')
        self.assertEqual(row.combination_id, combo.id)
        self.assertEqual(row.batch_no, 'BE01-1')
        self.assertEqual(row.tags, ['manual'])

        second = self.client.post('/api/v1/batch-dirs/import/', {
            'dir_name': 'LOT-DIR',
            'batch_no': 'BE01-2',
            'tags': json.dumps(['Manual', 'new']),
        }, format='json')
        self.assertEqual(second.status_code, 201, second.data)
        self.assertEqual(second.data, [])
        self.assertEqual(DataFile.objects.filter(filename='a.csv').count(), 1)
        row.refresh_from_db()
        self.assertEqual(row.combination_id, combo.id)
        self.assertEqual(row.batch_no, 'BE01-2')
        self.assertEqual(row.tags, ['manual', 'new'])

    def test_batch_dir_import_rejects_combination_id(self):
        path = self._write_batch_csv('LOT-DIR', 'a.csv')
        other = get_user_model().objects.create_user('combo_import_other', password='x')
        theirs = DataCombination.objects.create(owner=other, name='theirs')
        resp = self.client.post('/api/v1/batch-dirs/import/', {
            'dir_name': 'LOT-DIR', 'combination_id': theirs.id,
        }, format='json')
        self.assertEqual(resp.status_code, 400, resp.data)
        self.assertEqual(resp.data['code'], 'batch_combination_automatic')
        self.assertFalse(DataFile.objects.filter(filename='a.csv').exists())
        self.assertTrue(os.path.exists(path))
        self.assertFalse(DataCombination.objects.filter(
            owner=self.owner, kind='batch', batch_name='LOT-DIR').exists())

    def test_batch_dir_import_strips_dir_name_for_rows_and_combination(self):
        self._write_batch_csv('LOT-STRIP', 'a.csv')
        resp = self.client.post('/api/v1/batch-dirs/import/', {
            'dir_name': ' LOT-STRIP ',
        }, format='json')
        self.assertEqual(resp.status_code, 201, resp.data)
        combo = DataCombination.objects.get(
            owner=self.owner, kind='batch', batch_name='LOT-STRIP')
        row = DataFile.objects.get(batch_name='LOT-STRIP')
        self.assertEqual(row.combination_id, combo.id)

    def test_combine_creates_batch_combination_and_uncombine_clears_it(self):
        row = self._make_single()
        resp = self.client.post('/api/v1/files/combine/', {
            'ids': [row.id],
            'batch_name': 'LOT-COMBINED',
            'batch_no': ' BE01-3 ',
        }, format='json')
        self.assertEqual(resp.status_code, 200, resp.data)
        row.refresh_from_db()
        combo = DataCombination.objects.get(
            owner=self.owner, kind='batch', batch_name='LOT-COMBINED')
        self.assertEqual(row.combination_id, combo.id)
        self.assertEqual(row.batch_no, 'BE01-3')
        self.assertEqual(row.file_type, 'batch')

        resp = self.client.post('/api/v1/files/uncombine/', {'ids': [row.id]}, format='json')
        self.assertEqual(resp.status_code, 200, resp.data)
        row.refresh_from_db()
        self.assertEqual(row.file_type, 'single')
        self.assertEqual(row.batch_name, '')
        self.assertIsNone(row.combination_id)
        # 回到单文件即清空批次号（批次号只属于批次语境）。
        self.assertEqual(row.batch_no, '')
        self.assertTrue(os.path.exists(resolve_file_path(row.file_path)))
        self.assertFalse(DataCombination.objects.filter(pk=combo.id).exists())

    def test_single_upload_accepts_file_and_files_multipart_keys(self):
        for index, key in enumerate(('file', 'files')):
            with self.subTest(key=key):
                resp = self.client.post('/api/v1/upload/', {
                    key: SimpleUploadedFile(f'shape-{index}.csv', MIN_CSV),
                }, format='multipart')
                self.assertEqual(resp.status_code, 201, resp.data)
                self.assertEqual(resp.data[0]['filename'], f'shape-{index}.csv')

    def test_import_rejects_invalid_batch_numbers_before_writing(self):
        # 批次号只在批次导入（ZIP / 批次目录）生效，校验发生在写盘之前。
        invalid = ('bad/value', 'bad\\value', 'bad\x01value', 'x' * 41)
        for index, value in enumerate(invalid):
            with self.subTest(value=value):
                resp = self._upload(
                    f'invalid-{index}.zip',
                    zip_bytes({'a.csv': MIN_CSV}), batch_no=value)
                self.assertEqual(resp.status_code, 400, resp.data)
        self.assertFalse(DataFile.objects.filter(filename='a.csv').exists())

    def test_import_rejects_invalid_combination_values_before_writing(self):
        for index, value in enumerate((0, -1, 'not-an-id')):
            with self.subTest(value=value):
                resp = self._upload(f'bad-combo-{index}.csv', MIN_CSV, combination_id=value)
                self.assertEqual(resp.status_code, 400, resp.data)
                self.assertFalse(DataFile.objects.filter(filename=f'bad-combo-{index}.csv').exists())

    def test_import_validates_tag_type_count_and_length_before_writing(self):
        invalid_tags = (
            '{}', '123', '[1]', '[' + ','.join(f'"tag-{i}"' for i in range(21)) + ']',
            json.dumps(['x' * 51]),
        )
        for index, tags in enumerate(invalid_tags):
            with self.subTest(tags=tags):
                resp = self._upload(f'bad-tag-{index}.csv', MIN_CSV, tags=tags)
                self.assertEqual(resp.status_code, 400, resp.data)
                self.assertFalse(DataFile.objects.filter(filename=f'bad-tag-{index}.csv').exists())
        valid = [f'tag-{i}' for i in range(19)] + ['x' * 50]
        resp = self._upload('tag-boundary.csv', MIN_CSV, tags=json.dumps(valid))
        self.assertEqual(resp.status_code, 201, resp.data)
        self.assertEqual(len(DataFile.objects.get(filename='tag-boundary.csv').tags), 20)

    def test_json_directory_import_rejects_numeric_batch_number(self):
        self._write_batch_csv('LOT-NUMERIC', 'a.csv')
        resp = self.client.post('/api/v1/batch-dirs/import/', {
            'dir_name': 'LOT-NUMERIC', 'batch_no': 123,
        }, format='json')
        self.assertEqual(resp.status_code, 400, resp.data)
        self.assertFalse(DataFile.objects.filter(filename='a.csv').exists())

    def test_json_directory_import_rejects_blank_combination_option(self):
        self._write_batch_csv('LOT-JSON', 'a.csv')
        rejected = self.client.post('/api/v1/batch-dirs/import/', {
            'dir_name': 'LOT-JSON', 'combination_id': '   ',
            'batch_no': ' BE01-JSON ', 'tags': ['manual'],
        }, format='json')
        self.assertEqual(rejected.status_code, 400, rejected.data)
        self.assertEqual(rejected.data['code'], 'batch_combination_automatic')
        self.assertFalse(DataFile.objects.filter(filename='a.csv').exists())

        resp = self.client.post('/api/v1/batch-dirs/import/', {
            'dir_name': 'LOT-JSON',
            'batch_no': ' BE01-JSON ', 'tags': ['manual'],
        }, format='json')
        self.assertEqual(resp.status_code, 201, resp.data)
        combo = DataCombination.objects.get(
            owner=self.owner, kind='batch', batch_name='LOT-JSON')
        row = DataFile.objects.get(filename='a.csv')
        self.assertEqual(row.combination_id, combo.id)
        self.assertEqual(row.batch_no, 'BE01-JSON')
        self.assertEqual(row.tags, ['manual'])

    def test_combine_rejects_combination_id_before_moving(self):
        row = self._make_single()
        src = resolve_file_path(row.file_path)
        resp = self.client.post('/api/v1/files/combine/', {
            'ids': [row.id],
            'batch_name': 'LOT-REJECT',
            'combination_id': 1,
        }, format='json')
        self.assertEqual(resp.status_code, 400, resp.data)
        self.assertEqual(resp.data['code'], 'batch_combination_automatic')
        row.refresh_from_db()
        self.assertEqual(row.file_type, 'single')
        self.assertIsNone(row.combination_id)
        self.assertTrue(os.path.exists(src))

    def test_combine_rejects_unsafe_batch_name_before_moving(self):
        row = self._make_single()
        src = resolve_file_path(row.file_path)
        for bad in ('..', '.', 'bad/name', 'bad\\name', 'bad\x01name'):
            with self.subTest(batch_name=bad):
                resp = self.client.post('/api/v1/files/combine/', {
                    'ids': [row.id],
                    'batch_name': bad,
                }, format='json')
                self.assertEqual(resp.status_code, 400, resp.data)
                self.assertEqual(resp.data['code'], 'invalid_name_chars')
                row.refresh_from_db()
                self.assertEqual(row.file_type, 'single')
                self.assertTrue(os.path.exists(src))

    def test_combine_reuses_existing_batch_combination(self):
        first = self._make_single('reuse-1.csv')
        second = self._make_single('reuse-2.csv')
        for row in (first, second):
            resp = self.client.post('/api/v1/files/combine/', {
                'ids': [row.id],
                'batch_name': 'LOT-REUSE',
            }, format='json')
            self.assertEqual(resp.status_code, 200, resp.data)
        combos = DataCombination.objects.filter(
            owner=self.owner, kind='batch', batch_name='LOT-REUSE')
        self.assertEqual(combos.count(), 1)
        self.assertEqual(combos.get().files.count(), 2)

    def test_append_to_batch_relinks_files_left_unlinked_by_combo_delete(self):
        """删组合（SET_NULL）后再追加：老成员必须一起挂回，不能只挂新来的。"""
        first = self._make_single('append-1.csv')
        resp = self.client.post('/api/v1/files/combine/', {
            'ids': [first.id], 'batch_name': 'LOT-APPEND',
        }, format='json')
        self.assertEqual(resp.status_code, 200, resp.data)
        original = DataCombination.objects.get(
            owner=self.owner, kind='batch', batch_name='LOT-APPEND')
        self.assertEqual(
            self.client.delete(f'/api/v1/combinations/{original.id}/').status_code, 204)
        first.refresh_from_db()
        self.assertIsNone(first.combination_id)

        second = self._make_single('append-2.csv')
        resp = self.client.post('/api/v1/files/combine/', {
            'ids': [second.id], 'batch_name': 'LOT-APPEND',
        }, format='json')
        self.assertEqual(resp.status_code, 200, resp.data)
        new_combo = DataCombination.objects.get(
            owner=self.owner, kind='batch', batch_name='LOT-APPEND')
        first.refresh_from_db()
        second.refresh_from_db()
        self.assertNotEqual(new_combo.id, original.id)
        self.assertEqual(first.combination_id, new_combo.id)
        self.assertEqual(second.combination_id, new_combo.id)
        self.assertEqual(new_combo.files.count(), 2)

    def test_zip_upload_rejects_combination_id(self):
        resp = self._upload(
            'LOT-X.zip', zip_bytes({'a.csv': MIN_CSV}),
            combination_id=str(self.combo.id),
        )
        self.assertEqual(resp.status_code, 400)
        self.assertEqual(resp.data['code'], 'batch_combination_automatic')

    def test_zip_named_dot_falls_back_to_archive_batch(self):
        """去扩展名后只剩 ``.``/``..`` 的压缩包名不得当成批次目录名。

        （``.zip`` 本身会被 ``splitext`` 当成无扩展名文件拒掉；`` . .zip``
        这类带空格的变体才会真的落到 ``_zip_base_name``，必须回退到 archive。）
        """
        for name in (' . .zip', ' .. .zip'):
            with self.subTest(name=name):
                resp = self._upload(name, zip_bytes({'a.csv': MIN_CSV}))
                self.assertEqual(resp.status_code, 201, resp.data)
        row = DataFile.objects.get(filename='a.csv')
        self.assertEqual(row.batch_name, 'archive')
        combo = DataCombination.objects.get(
            owner=self.owner, kind='batch', batch_name='archive')
        self.assertEqual(row.combination_id, combo.id)
        self.assertFalse(DataCombination.objects.filter(
            owner=self.owner, kind='batch', batch_name__in=('.', '..')).exists())

    def test_zip_upload_auto_creates_batch_combination(self):
        resp = self._upload('LOT-Z.zip', zip_bytes({'a.csv': MIN_CSV}))
        self.assertEqual(resp.status_code, 201, resp.data)
        combo = DataCombination.objects.get(
            owner=self.owner, kind='batch', batch_name='LOT-Z')
        row = DataFile.objects.get(filename='a.csv')
        self.assertEqual(row.combination_id, combo.id)

    def test_single_upload_rejects_batch_combination(self):
        os.makedirs(os.path.join(
            _user_upload_dir(self.owner, 'batch'), 'FT-01'), exist_ok=True)
        batch = DataCombination.objects.create(
            owner=self.owner, name='FT-01', kind='batch', batch_name='FT-01')
        resp = self._upload('a.csv', MIN_CSV, combination_id=str(batch.id))
        self.assertEqual(resp.status_code, 400)
        self.assertEqual(resp.data['code'], 'combination_kind_mismatch')

    def test_batch_dir_import_auto_creates_combination_and_is_idempotent(self):
        self._write_batch_csv('FT-DIR', 'a.csv')
        rejected = self.client.post('/api/v1/batch-dirs/import/', {
            'dir_name': 'FT-DIR', 'combination_id': str(self.combo.id),
        }, format='json')
        self.assertEqual(rejected.status_code, 400)
        self.assertEqual(rejected.data['code'], 'batch_combination_automatic')

        for _attempt in range(2):
            resp = self.client.post(
                '/api/v1/batch-dirs/import/', {'dir_name': 'FT-DIR'}, format='json')
            self.assertEqual(resp.status_code, 201, resp.data)

        combo = DataCombination.objects.get(
            owner=self.owner, kind='batch', batch_name='FT-DIR')
        row = DataFile.objects.get(filename='a.csv', batch_name='FT-DIR')
        self.assertEqual(row.combination_id, combo.id)
        self.assertEqual(DataCombination.objects.filter(
            owner=self.owner, kind='batch', batch_name='FT-DIR').count(), 1)
