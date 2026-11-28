import os
import shutil
import tempfile
from datetime import timedelta
from unittest import mock

from django.contrib.auth import get_user_model
from django.db import IntegrityError, transaction
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APITestCase

from apps.datafiles.combination_service import (
    backfill_batch_combinations,
    ensure_batch_combination,
    remove_empty_batch_combination,
    validate_combination_membership,
)
from apps.datafiles.models import DataCombination, DataFile
from apps.datafiles.views._helpers import _user_upload_dir


class CombinationKindModelTests(TestCase):
    def setUp(self):
        self.owner = get_user_model().objects.create_user('kind_owner', password='x')

    def test_lab_is_default_and_batch_requires_batch_name(self):
        lab = DataCombination.objects.create(owner=self.owner, name='gage')
        self.assertEqual(lab.kind, 'lab')
        self.assertEqual(lab.batch_name, '')
        with self.assertRaises(ValueError):
            DataCombination.objects.create(owner=self.owner, name='FT-01', kind='batch')

    def test_batch_combination_is_unique_per_owner_and_batch_name(self):
        DataCombination.objects.create(
            owner=self.owner, name='FT-01', kind='batch', batch_name='FT-01')
        with self.assertRaises(IntegrityError), transaction.atomic():
            DataCombination.objects.create(
                owner=self.owner, name='FT-01 dup', kind='batch', batch_name='FT-01')

    def test_lab_name_cap_is_40_chars(self):
        """列已放宽到 255，40 字符上限只剩 ``save()`` 这一道闸。"""
        at_limit = DataCombination.objects.create(owner=self.owner, name='F' * 40)
        self.assertEqual(len(at_limit.name), 40)
        with self.assertRaises(ValueError):
            DataCombination.objects.create(owner=self.owner, name='F' * 41)

    def test_lab_clears_batch_name_and_batch_allows_255_name(self):
        lab = DataCombination.objects.create(
            owner=self.owner, name='lab2', kind='lab', batch_name='FT-01')
        self.assertEqual(lab.batch_name, '')
        long_name = 'F' * 255
        combo = DataCombination.objects.create(
            owner=self.owner, name=long_name, kind='batch', batch_name=long_name)
        self.assertEqual(len(combo.name), 255)


class CombinationServiceTests(TestCase):
    def setUp(self):
        self.owner = get_user_model().objects.create_user('service_owner', password='x')

    def _file(self, filename, file_type='batch', batch_name='FT-01', owner=None, **extra):
        owner = owner or self.owner
        return DataFile.objects.create(
            owner=owner,
            filename=filename,
            file_path=f'data/{owner.username}/{file_type}/{filename}',
            file_size=1,
            format_type='CTA8290D',
            file_type=file_type,
            batch_name=batch_name,
            status='ready',
            **extra,
        )

    def test_ensure_reuses_and_never_steals_lab_name(self):
        lab = DataCombination.objects.create(owner=self.owner, name='FT-01')
        batch = ensure_batch_combination(self.owner, 'FT-01')
        self.assertEqual(batch.kind, 'batch')
        self.assertNotEqual(batch.id, lab.id)
        self.assertNotEqual(batch.name_key, lab.name_key)
        self.assertEqual(ensure_batch_combination(self.owner, 'FT-01').id, batch.id)

    def test_backfill_reassigns_batch_files_and_is_idempotent(self):
        lab = DataCombination.objects.create(owner=self.owner, name='gage')
        batched = self._file('a.csv', combination=lab)
        single = self._file('b.csv', file_type='single', batch_name='')
        backfill_batch_combinations(self.owner)
        batched.refresh_from_db()
        single.refresh_from_db()
        combo = DataCombination.objects.get(
            owner=self.owner, kind='batch', batch_name='FT-01')
        self.assertEqual(batched.combination_id, combo.id)
        self.assertIsNone(single.combination_id)
        backfill_batch_combinations(self.owner)
        self.assertEqual(DataCombination.objects.filter(
            owner=self.owner, kind='batch', batch_name='FT-01').count(), 1)

    def test_remove_empty_batch_combination_only_when_no_rows(self):
        ensure_batch_combination(self.owner, 'FT-02')
        file = self._file('c.csv', batch_name='FT-02')
        remove_empty_batch_combination(self.owner, 'FT-02')
        self.assertTrue(DataCombination.objects.filter(
            owner=self.owner, kind='batch', batch_name='FT-02').exists())
        file.delete()
        remove_empty_batch_combination(self.owner, 'FT-02')
        self.assertFalse(DataCombination.objects.filter(
            owner=self.owner, kind='batch', batch_name='FT-02').exists())

    def test_membership_validation(self):
        batch = ensure_batch_combination(self.owner, 'FT-03')
        batch_file = self._file('d.csv', batch_name='FT-03')
        single = self._file('e.csv', file_type='single', batch_name='')
        self.assertEqual(validate_combination_membership(batch, [batch_file]), [])
        self.assertEqual(validate_combination_membership(batch, [single]), [single])
        lab = DataCombination.objects.create(owner=self.owner, name='lab-1')
        self.assertEqual(validate_combination_membership(lab, [batch_file]), [batch_file])
        self.assertEqual(validate_combination_membership(lab, [single]), [])

    def test_ensure_normalizes_name_and_rejects_dot_segments(self):
        """边界规范化：ensure 存的是 strip 后的键，`.`/`..` 直接拒绝。"""
        combo = ensure_batch_combination(self.owner, '  FT-PAD  ')
        self.assertEqual(combo.batch_name, 'FT-PAD')
        self.assertEqual(
            ensure_batch_combination(self.owner, 'FT-PAD').id, combo.id)
        for bad in ('.', '..'):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                ensure_batch_combination(self.owner, bad)

    def test_ensure_adopts_members_left_unlinked_by_combo_delete(self):
        """删掉批次组合（SET_NULL）后再 ensure：老的批次文件必须被重新挂上。"""
        combo = ensure_batch_combination(self.owner, 'FT-05')
        row = self._file('adopt.csv', batch_name='FT-05', combination=combo)
        combo.delete()
        row.refresh_from_db()
        self.assertIsNone(row.combination_id)

        adopted = ensure_batch_combination(self.owner, 'FT-05')
        row.refresh_from_db()
        self.assertEqual(row.combination_id, adopted.id)
        self.assertEqual(adopted.files.count(), 1)
        # 幂等：第二次 ensure 仍只有这一行、同一个组合。
        ensure_batch_combination(self.owner, 'FT-05')
        self.assertEqual(DataCombination.objects.filter(
            owner=self.owner, kind='batch', batch_name='FT-05').count(), 1)

    def test_ensure_and_backfill_are_isolated_per_owner(self):
        owner_b = get_user_model().objects.create_user(
            'service_owner_b', password='x')
        combo_a = ensure_batch_combination(self.owner, 'FT-01')
        combo_b = ensure_batch_combination(owner_b, 'FT-01')
        self.assertNotEqual(combo_a.id, combo_b.id)

        file_a = self._file('iso-a.csv')
        file_b = self._file('iso-b.csv', owner=owner_b)
        backfill_batch_combinations(self.owner)
        file_a.refresh_from_db()
        file_b.refresh_from_db()
        self.assertEqual(file_a.combination_id, combo_a.id)
        self.assertIsNone(file_b.combination_id)

    def test_backfill_ensures_each_owner_batch_group_once(self):
        first = self._file('first.csv')
        second = self._file('second.csv')
        # 旧实现没有清掉默认排序，``-created_at`` 会跟着进 DISTINCT，两个文件
        # 各成一组。固定时间戳保证旧查询下必然是两行不同的分组结果。
        DataFile.objects.filter(pk=first.pk).update(
            created_at=timezone.now() - timedelta(minutes=1))
        DataFile.objects.filter(pk=second.pk).update(created_at=timezone.now())

        with mock.patch(
            'apps.datafiles.combination_service.ensure_batch_combination',
            wraps=ensure_batch_combination,
        ) as ensure:
            backfill_batch_combinations(self.owner)

        self.assertEqual(ensure.call_count, 1)
        combo = DataCombination.objects.get(
            owner=self.owner, kind='batch', batch_name='FT-01')
        self.assertEqual(
            DataFile.objects.filter(owner=self.owner, combination=combo).count(), 2)


class BackfillBatchCombinationsAtomicityTests(TestCase):
    """批量补挂全有或全无：一个不可规范化的历史 ``batch_name`` 必须整批回滚。"""

    def setUp(self):
        self.owner = get_user_model().objects.create_user(
            'atomic_owner', password='x')

    def _file(self, filename, batch_name):
        return DataFile.objects.create(
            owner=self.owner,
            filename=filename,
            file_path=f'data/{self.owner.username}/batch/{filename}',
            file_size=1,
            format_type='CTA8290D',
            file_type='batch',
            batch_name=batch_name,
            status='ready',
        )

    def test_whitespace_batch_name_rolls_back_earlier_groups(self):
        good = self._file('good.csv', 'FT-01')
        bad = self._file('legacy.csv', '   ')
        # 旧实现按 ``-created_at`` 分组：让正常的 FT-01 组先被处理（先写入、后炸），
        # 才能证明失败时把已经写下的组合与挂接一起回滚，而不是留在库里。
        DataFile.objects.filter(pk=bad.pk).update(
            created_at=timezone.now() - timedelta(minutes=1))
        DataFile.objects.filter(pk=good.pk).update(created_at=timezone.now())

        with self.assertRaises(ValueError):
            backfill_batch_combinations(self.owner)

        good.refresh_from_db()
        self.assertFalse(DataCombination.objects.filter(
            owner=self.owner, kind='batch').exists())
        self.assertIsNone(good.combination_id)


class EnsureBatchCombinationSavepointTests(TestCase):
    """真实写入冲突必须被 ``ensure_batch_combination`` 自己的 savepoint 兜住。

    只用 mock 让 ``create`` 抛 ``IntegrityError`` 测不出问题：没有真正执行
    ``save()``，``mark_for_rollback_on_error`` 不会置 ``needs_rollback``，
    外层事务无论有没有 savepoint 都「看起来」可用。这里让模拟的并发赢家先
    真插一行、再让真正的 INSERT 撞唯一约束，才能复现事务被打坏。
    """

    def setUp(self):
        self.owner = get_user_model().objects.create_user(
            'savepoint_owner', password='x')

    def test_real_integrity_error_is_contained_inside_outer_atomic(self):
        original_create = DataCombination.objects.create

        def racing_create(**kwargs):
            original_create(
                owner=kwargs['owner'],
                kind='batch',
                batch_name=kwargs['batch_name'],
                name='race-winner',
            )
            return original_create(**kwargs)

        with transaction.atomic():
            with mock.patch.object(
                DataCombination.objects, 'create', side_effect=racing_create,
            ):
                # 含 savepoint 时：每轮赢家被回滚、重试 5 次后抛 IntegrityError，
                # 而不是在恢复查询处抛 TransactionManagementError。
                with self.assertRaises(IntegrityError):
                    ensure_batch_combination(self.owner, 'FT-09')
            self.assertFalse(DataCombination.objects.filter(
                owner=self.owner, kind='batch', batch_name='FT-09').exists())
            probe = DataCombination.objects.create(
                owner=self.owner, name='after-savepoint')
            self.assertTrue(DataCombination.objects.filter(pk=probe.pk).exists())


class CombinationCrudKindTests(APITestCase):
    def setUp(self):
        self.owner = get_user_model().objects.create_user('crud_owner', password='x')
        self.client.force_authenticate(self.owner)

    def _batch_dir(self, name):
        path = os.path.join(_user_upload_dir(self.owner, 'batch'), name)
        os.makedirs(path, exist_ok=True)
        self.addCleanup(shutil.rmtree, path, ignore_errors=True)
        return path

    def _batch_file(self, name, batch_name):
        return DataFile.objects.create(
            owner=self.owner,
            filename=name,
            file_path=f'data/{self.owner.username}/batch/{batch_name}/{name}',
            file_size=1,
            format_type='CTA8290D',
            file_type='batch',
            batch_name=batch_name,
            status='ready',
        )

    def test_create_batch_combination_links_existing_files(self):
        self._batch_dir('FT-01')
        row = self._batch_file('a.csv', 'FT-01')
        resp = self.client.post(
            '/api/v1/combinations/',
            {'kind': 'batch', 'batch_name': 'FT-01'},
            format='json',
        )
        self.assertEqual(resp.status_code, 201, resp.data)
        self.assertEqual(resp.data['kind'], 'batch')
        self.assertEqual(resp.data['batch_name'], 'FT-01')
        row.refresh_from_db()
        self.assertEqual(row.combination_id, resp.data['id'])

    def test_batch_create_requires_dir_and_is_unique(self):
        missing = self.client.post(
            '/api/v1/combinations/',
            {'kind': 'batch', 'batch_name': 'NOPE'},
            format='json',
        )
        self.assertEqual(missing.status_code, 404)
        self.assertEqual(missing.data['code'], 'batch_not_found')

        self._batch_dir('FT-02')
        first = self.client.post(
            '/api/v1/combinations/',
            {'kind': 'batch', 'batch_name': 'FT-02'},
            format='json',
        )
        self.assertEqual(first.status_code, 201, first.data)
        second = self.client.post(
            '/api/v1/combinations/',
            {'kind': 'batch', 'batch_name': 'FT-02'},
            format='json',
        )
        self.assertEqual(second.status_code, 400)
        self.assertEqual(second.data['code'], 'duplicate_batch_combination')

    def test_lab_rejects_batch_name_and_kind_is_immutable(self):
        lab = self.client.post(
            '/api/v1/combinations/',
            {'name': 'gage', 'kind': 'lab', 'batch_name': 'FT-03'},
            format='json',
        )
        self.assertEqual(lab.status_code, 400)
        self.assertEqual(lab.data['code'], 'validation_error')

        self._batch_dir('FT-03')
        created = self.client.post(
            '/api/v1/combinations/',
            {'kind': 'batch', 'batch_name': 'FT-03'},
            format='json',
        )
        combo_id = created.data['id']
        changed_kind = self.client.patch(
            f'/api/v1/combinations/{combo_id}/', {'kind': 'lab'}, format='json')
        self.assertEqual(changed_kind.status_code, 400)
        self.assertEqual(changed_kind.data['code'], 'validation_error')
        changed_batch = self.client.patch(
            f'/api/v1/combinations/{combo_id}/',
            {'batch_name': 'FT-04'},
            format='json',
        )
        self.assertEqual(changed_batch.status_code, 400)
        renamed = self.client.patch(
            f'/api/v1/combinations/{combo_id}/', {'name': 'FT-03 批次'}, format='json')
        self.assertEqual(renamed.status_code, 200, renamed.data)

    def test_batch_rename_round_trips_name_above_lab_cap(self):
        # 批次名上限 255，批次组合名跟着放宽；41 字符的批次组合必须能创建并
        # 原名回写、再改名，不能被 lab 的 40 字符闸门挡住。
        long_name = 'B' * 41
        self._batch_dir(long_name)
        created = self.client.post(
            '/api/v1/combinations/',
            {'kind': 'batch', 'batch_name': long_name},
            format='json',
        )
        self.assertEqual(created.status_code, 201, created.data)
        self.assertEqual(created.data['name'], long_name)
        combo_id = created.data['id']

        untouched = self.client.patch(
            f'/api/v1/combinations/{combo_id}/',
            {'name': long_name},
            format='json',
        )
        self.assertEqual(untouched.status_code, 200, untouched.data)
        self.assertEqual(untouched.data['name'], long_name)

        longer = long_name + 'x'
        self.assertEqual(len(longer), 42)
        renamed = self.client.patch(
            f'/api/v1/combinations/{combo_id}/',
            {'name': longer},
            format='json',
        )
        self.assertEqual(renamed.status_code, 200, renamed.data)
        self.assertEqual(renamed.data['name'], longer)

    def test_lab_name_cap_is_40_chars_at_api_layer(self):
        # 模型层 lab 名字 40 字符封顶；API 层必须先回 validation_error，
        # 不能把 save() 的 ValueError 漏成 500。
        too_long_create = self.client.post(
            '/api/v1/combinations/',
            {'kind': 'lab', 'name': 'L' * 41},
            format='json',
        )
        self.assertEqual(too_long_create.status_code, 400)
        self.assertEqual(too_long_create.data['code'], 'validation_error')

        lab = DataCombination.objects.create(owner=self.owner, name='L' * 40)
        too_long_rename = self.client.patch(
            f'/api/v1/combinations/{lab.id}/',
            {'name': 'L' * 41},
            format='json',
        )
        self.assertEqual(too_long_rename.status_code, 400)
        self.assertEqual(too_long_rename.data['code'], 'validation_error')

    def test_delete_combo_keeps_files_and_directory(self):
        dir_path = self._batch_dir('FT-04')
        combo = DataCombination.objects.create(
            owner=self.owner, name='FT-04', kind='batch', batch_name='FT-04')
        row = self._batch_file('b.csv', 'FT-04')
        row.combination = combo
        row.save(update_fields=['combination'])

        resp = self.client.delete(f'/api/v1/combinations/{combo.id}/')
        self.assertEqual(resp.status_code, 204)
        row.refresh_from_db()
        self.assertIsNone(row.combination_id)
        self.assertTrue(os.path.isdir(dir_path))
        listed = self.client.get('/api/v1/combinations/')
        self.assertEqual(listed.status_code, 200)


class AssignCombinationKindTests(APITestCase):
    def setUp(self):
        self.owner = get_user_model().objects.create_user('assign_owner', password='x')
        self.client.force_authenticate(self.owner)
        self.lab = DataCombination.objects.create(owner=self.owner, name='gage')
        self.batch = DataCombination.objects.create(
            owner=self.owner, name='FT-01', kind='batch', batch_name='FT-01')

    def _file(self, name, file_type, batch_name='', combination=None):
        return DataFile.objects.create(
            owner=self.owner,
            filename=name,
            file_path=f'data/{self.owner.username}/{file_type}/{name}',
            file_size=1,
            format_type='CTA8290D',
            file_type=file_type,
            batch_name=batch_name,
            combination=combination,
            status='ready',
        )

    def _assign(self, file_id, combination_id):
        return self.client.post('/api/v1/files/assign_combination/', {
            'file_ids': [file_id], 'combination_id': combination_id,
        }, format='json')

    def test_assign_rejects_batch_combination_and_batch_files(self):
        single = self._file('s.csv', 'single')
        batch_file = self._file('b.csv', 'batch', 'FT-01')
        resp = self._assign(single.id, self.batch.id)
        self.assertEqual(resp.status_code, 400)
        self.assertEqual(resp.data['code'], 'combination_kind_mismatch')
        resp = self._assign(batch_file.id, self.lab.id)
        self.assertEqual(resp.status_code, 400)
        self.assertEqual(resp.data['code'], 'combination_kind_mismatch')
        ok = self._assign(single.id, self.lab.id)
        self.assertEqual(ok.status_code, 200, ok.data)
        single.refresh_from_db()
        self.assertEqual(single.combination_id, self.lab.id)

    def test_unassign_batch_file_is_rejected(self):
        batch_file = self._file('c.csv', 'batch', 'FT-01')
        resp = self._assign(batch_file.id, None)
        self.assertEqual(resp.status_code, 400)
        self.assertEqual(resp.data['code'], 'combination_kind_mismatch')

    def test_mixed_single_and_batch_list_is_rejected_without_partial_write(self):
        single = self._file('mixed_single.csv', 'single')
        batch_file = self._file('mixed_batch.csv', 'batch', 'FT-01')
        resp = self.client.post('/api/v1/files/assign_combination/', {
            'file_ids': [single.id, batch_file.id],
            'combination_id': self.lab.id,
        }, format='json')
        self.assertEqual(resp.status_code, 400)
        self.assertEqual(resp.data['code'], 'combination_kind_mismatch')
        single.refresh_from_db()
        self.assertIsNone(single.combination_id)


class BatchDirectoryKindTests(APITestCase):
    def setUp(self):
        self.media = tempfile.mkdtemp(prefix='batch-kind-')
        self.addCleanup(shutil.rmtree, self.media, ignore_errors=True)
        override = override_settings(MEDIA_ROOT=self.media)
        override.enable()
        self.addCleanup(override.disable)
        self.owner = get_user_model().objects.create_user('batch_kind_owner', password='x')
        self.client.force_authenticate(self.owner)

    def _batch_dir(self, name, sub_batch=''):
        path = os.path.join(_user_upload_dir(self.owner, 'batch'), name, sub_batch)
        os.makedirs(path, exist_ok=True)
        return path

    def _batch_file(self, batch_name, filename='a.csv', sub_batch=''):
        path = self._batch_dir(batch_name, sub_batch)
        full_path = os.path.join(path, filename)
        with open(full_path, 'wb') as handle:
            handle.write(b'a,b\n1,2\n')
        return DataFile.objects.create(
            owner=self.owner,
            filename=filename,
            file_path=full_path,
            file_size=8,
            format_type='CTA8290D',
            file_type='batch',
            batch_name=batch_name,
            sub_batch=sub_batch,
            status='ready',
        )

    def _combo(self, batch_name):
        return DataCombination.objects.create(
            owner=self.owner, name=batch_name, kind='batch', batch_name=batch_name)

    def test_list_includes_batch_combination_fields(self):
        combo = self._combo('FT-01')
        row_file = self._batch_file('FT-01')
        row_file.combination = combo
        row_file.save(update_fields=['combination'])
        resp = self.client.get('/api/v1/batch-dirs/')
        self.assertEqual(resp.status_code, 200)
        row = next(item for item in resp.data if item['name'] == 'FT-01')
        self.assertEqual(row['combination_id'], combo.id)
        self.assertEqual(row['combination_name'], 'FT-01')
        self.assertEqual(row['combination_kind'], 'batch')
        self.assertEqual(row['files'][0]['combination_kind'], 'batch')

    def test_unassociated_batch_has_null_combination(self):
        self._batch_file('FT-02')
        resp = self.client.get('/api/v1/batch-dirs/')
        row = next(item for item in resp.data if item['name'] == 'FT-02')
        self.assertIsNone(row['combination_id'])
        self.assertIsNone(row['combination_kind'])

    def test_delete_batch_dir_deletes_combination(self):
        combo = self._combo('FT-03')
        self._batch_file('FT-03')
        dir_path = os.path.join(_user_upload_dir(self.owner, 'batch'), 'FT-03')
        resp = self.client.delete('/api/v1/batch-dirs/FT-03/')
        self.assertEqual(resp.status_code, 200, resp.data)
        self.assertTrue(resp.data['deleted_combination'])
        self.assertFalse(DataCombination.objects.filter(pk=combo.id).exists())
        self.assertFalse(DataFile.objects.filter(batch_name='FT-03').exists())
        self.assertFalse(os.path.isdir(dir_path))

    def test_sub_batch_delete_removes_empty_combination(self):
        combo = self._combo('FT-04')
        self._batch_file('FT-04', sub_batch='sub')
        resp = self.client.delete('/api/v1/batch-dirs/FT-04/sub/sub/')
        self.assertEqual(resp.status_code, 200, resp.data)
        self.assertTrue(resp.data['deleted_combination'])
        self.assertFalse(DataCombination.objects.filter(pk=combo.id).exists())

    def test_padded_legacy_directory_lists_with_stripped_keys(self):
        """历史遗留的带空格物理目录：行/组合按规范化键查到，不出现幽灵未注册目录。"""
        padded_dir = self._batch_dir(' FT-05 ')
        self.addCleanup(shutil.rmtree, padded_dir, ignore_errors=True)
        file_path = os.path.join(padded_dir, 'a.csv')
        with open(file_path, 'wb') as handle:
            handle.write(b'a,b\n1,2\n')
        combo = self._combo('FT-05')
        DataFile.objects.create(
            owner=self.owner,
            filename='a.csv',
            file_path=file_path,
            file_size=8,
            format_type='CTA8290D',
            file_type='batch',
            batch_name=' FT-05 ',
            status='ready',
            combination=combo,
        )
        resp = self.client.get('/api/v1/batch-dirs/')
        self.assertEqual(resp.status_code, 200)
        row = next(item for item in resp.data if item['name'] == ' FT-05 ')
        self.assertTrue(row['registered'])
        self.assertEqual(row['combination_id'], combo.id)
        self.assertEqual(row['files'][0]['batch_name'], 'FT-05')

    def test_delete_padded_name_still_removes_rows_and_combo(self):
        combo = self._combo('FT-06')
        row_file = self._batch_file('FT-06')
        row_file.combination = combo
        row_file.save(update_fields=['combination'])
        resp = self.client.delete('/api/v1/batch-dirs/%20FT-06%20/')
        self.assertEqual(resp.status_code, 200, resp.data)
        self.assertEqual(resp.data['deleted_files'], 1)
        self.assertTrue(resp.data['deleted_combination'])
        self.assertFalse(DataCombination.objects.filter(pk=combo.id).exists())
        self.assertFalse(DataFile.objects.filter(batch_name='FT-06').exists())
