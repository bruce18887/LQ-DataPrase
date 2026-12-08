"""共享存储配额（spec 2026-12-08 §5，计划 Task 6）：上传数据与产物共用一只池。

判据口径：

- ``storage_quota_bytes`` 是**一只**池子：``data/``（上传数据）与 ``jobs/``（作业产物）
  一起算进 ``total_bytes``（``apps.datafiles.storage_usage`` 的口径），任一侧超限
  都会拦住**另一侧的写入** —— 这是本文件最后那条 ``SharedPoolQuotaTests`` 承重的事。
- 判定只看「当前占用 ≥ 配额」，**不按本次请求大小预测**（spec §5 软上限语义）：
  配额 = 当前占用时，下一次上传/导出被拒；配额 = 占用 + 1 时放行。
- 拒绝 = HTTP 413 + 稳定码 ``storage_quota_exceeded`` + ``used`` / ``quota`` 两个
  结构化字段（``error_response`` 的 extra 平铺，前端与 e2e 按名读取）。
- 配额为 null（无设置行或列空）⇒ 闸恒放行，全部端点行为与此前一致（回归对照）。
- 闸的位置在「参数校验之后、重活/落库之前」：413 请求不得留下 DataFile / Job /
  产物行，也不得移动磁盘文件。

造占用一律用每个用例独立的临时 ``MEDIA_ROOT``（与 ``tests_artifacts`` 同范式），
写的是真文件、走的是 ``get_user_usage`` 的盘扫；每个请求前后清 30s TTL 缓存，
避免同桶里的旧扫描串味。跑法：``python manage.py test apps.personal.tests_quota``
"""

import os
import shutil
import tempfile
from unittest import mock

from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from rest_framework.test import APITestCase

from apps.accounts.models import UserSetting
from apps.datafiles.models import DataFile
from apps.datafiles.storage_usage import clear_usage_cache, get_user_usage
from apps.jobs.models import Job
from apps.personal.quota import quota_exceeded_response

User = get_user_model()

UPLOAD_URL = '/api/v1/upload/'
EXPORT_JOB_URL = '/api/v1/jobs/export_excel/'
COMBINE_URL = '/api/v1/files/combine/'
BATCH_IMPORT_URL = '/api/v1/batch-dirs/import/'
GAGE_URL = '/api/v1/gage/generate_summary/'
WEIGHT_EXPORT_URL = '/api/v1/weight/export/'

# 与 apps/datafiles/tests.py / test/backend/test_combination_import.py 同源的最小 CSV。
MIN_CSV = (
    '[GENERAL],\nTester_Type,CTA8290DPlus,\n[Data]\n'
    'col1,col2\nu1,u2\nmin1,min2\nmax1,max2\n1,2\n3,4\n'
).encode()

# CI 夹具（与 apps/gage/tests.py 同源）：gage 同步导出的正向对照必须真跑一次解析。
GAGE_S1_PATH = os.path.join(
    os.path.dirname(__file__), '..', '..', 'test', 'fixtures', 'gage', 'gage_m_S1.csv')


class _QuotaBase(APITestCase):
    """临时 MEDIA_ROOT + 已登录用户 + 前后清 usage 缓存的请求助手。"""

    def setUp(self):
        super().setUp()
        self.media_root = tempfile.mkdtemp(prefix='lqdp-quota-')
        self.addCleanup(shutil.rmtree, self.media_root, ignore_errors=True)
        override = override_settings(MEDIA_ROOT=self.media_root)
        override.enable()
        self.addCleanup(override.disable)
        clear_usage_cache()
        self.addCleanup(clear_usage_cache)
        self.user = User.objects.create_user(username='quota_user', password='pw')
        self.client.force_authenticate(self.user)

    # ── 造盘 / 造行 ────────────────────────────────────────────────
    def _write_file(self, parts, content):
        path = os.path.join(self.media_root, *parts)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, 'wb') as fh:
            fh.write(content)
        return path

    def _pad(self, parts, size=512):
        """在指定树下写一个纯占位文件（bytes 不参与解析，只贡献占用）。"""
        return self._write_file(parts, b'x' * size)

    def _datafile(self, filename='seed.csv', content=MIN_CSV, file_type='single'):
        parts = ('data', self.user.username, file_type, filename)
        self._write_file(parts, content)
        return DataFile.objects.create(
            owner=self.user, filename=filename,
            file_path=os.path.join(*parts),   # 相对 MEDIA_ROOT（store_file_path 口径）
            file_size=len(content), format_type='CTA8290DPlus', status='ready')

    # ── 配额 / 占用 ────────────────────────────────────────────────
    def _total(self):
        clear_usage_cache()
        return get_user_usage(self.user, fresh=True)['total_bytes']

    def _set_quota(self, value):
        setting, _ = UserSetting.objects.get_or_create(user=self.user)
        setting.storage_quota_bytes = value
        setting.save(update_fields=['storage_quota_bytes'])
        # 反向 OneToOne 缓存在 force_authenticate 的同一个实例上；不清掉的话下一次
        # 请求读到的是改前的值（refresh_from_db 会一并清 cached relations）。
        self.user.refresh_from_db()

    # ── 请求 ──────────────────────────────────────────────────────
    def _post(self, url, data=None, fmt='json'):
        clear_usage_cache()
        resp = self.client.post(url, data if data is not None else {}, format=fmt)
        clear_usage_cache()
        return resp

    def _upload(self, name='a.csv', content=MIN_CSV):
        uploaded = SimpleUploadedFile(name, content)
        return self._post(UPLOAD_URL, {'files': [uploaded]}, 'multipart')

    def assertQuotaBlocked(self, resp, used, quota):
        self.assertEqual(413, resp.status_code, getattr(resp, 'content', b''))
        body = resp.json()
        self.assertEqual('storage_quota_exceeded', body['code'])
        self.assertEqual(used, body['used'])
        self.assertEqual(quota, body['quota'])


class QuotaGateUnitTests(_QuotaBase):
    """闸本身就是契约：null 放行、到线拒绝、信封字段齐。"""

    def test_no_setting_row_means_unlimited(self):
        self.assertIsNone(quota_exceeded_response(self.user))

    def test_null_quota_means_unlimited(self):
        self._set_quota(None)
        self.assertIsNone(quota_exceeded_response(self.user))

    def test_at_quota_returns_413_envelope(self):
        self._pad(('data', self.user.username, 'single', 'seed.csv'))
        total = self._total()
        self._set_quota(total)
        resp = quota_exceeded_response(self.user)
        self.assertIsNotNone(resp)
        self.assertEqual(413, resp.status_code)
        self.assertEqual('storage_quota_exceeded', resp.data['code'])
        self.assertEqual(total, resp.data['used'])
        self.assertEqual(total, resp.data['quota'])
        self.assertIsNone(resp.data['message'])
        self.assertIsNone(resp.data['detail'])


class UploadQuotaTests(_QuotaBase):
    def test_upload_blocked_when_usage_reaches_quota(self):
        self._pad(('data', self.user.username, 'single', 'seed.csv'))
        total = self._total()
        self.assertGreater(total, 0)
        self._set_quota(total)

        resp = self._upload()
        self.assertQuotaBlocked(resp, total, total)
        self.assertEqual(0, DataFile.objects.filter(owner=self.user).count())
        # 拒绝发生在写盘前：single 目录下只应有那颗占位文件。
        single_dir = os.path.join(self.media_root, 'data', self.user.username, 'single')
        self.assertEqual(['seed.csv'], os.listdir(single_dir))

    def test_upload_allowed_one_byte_below_quota(self):
        self._pad(('data', self.user.username, 'single', 'seed.csv'))
        total = self._total()
        self._set_quota(total + 1)

        resp = self._upload()
        self.assertEqual(201, resp.status_code, getattr(resp, 'content', b''))
        self.assertEqual(1, DataFile.objects.filter(owner=self.user).count())

    def test_null_quota_allows_upload(self):
        self._pad(('data', self.user.username, 'single', 'seed.csv'))
        self._set_quota(None)

        resp = self._upload()
        self.assertEqual(201, resp.status_code, getattr(resp, 'content', b''))


class ExportJobQuotaTests(_QuotaBase):
    """作业提交（export_excel）：413 时不落 Job 行；未超限照旧 202。"""

    def setUp(self):
        super().setUp()
        self.datafile = self._datafile()
        self.submitted = []
        patcher = mock.patch('apps.jobs.executor.submit',
                             side_effect=lambda job, task: self.submitted.append(job.id))
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_export_submit_blocked_without_job_row(self):
        self._pad(('jobs', str(self.user.pk), 'old', 'result.xlsx'))
        total = self._total()
        self._set_quota(total)

        resp = self._post(EXPORT_JOB_URL, {'file_id': self.datafile.id})
        self.assertQuotaBlocked(resp, total, total)
        self.assertEqual(0, Job.objects.filter(owner=self.user).count())
        self.assertEqual([], self.submitted)

    def test_export_submit_allowed_below_quota(self):
        self._pad(('jobs', str(self.user.pk), 'old', 'result.xlsx'))
        total = self._total()
        self._set_quota(total + 1)

        resp = self._post(EXPORT_JOB_URL, {'file_id': self.datafile.id})
        self.assertEqual(202, resp.status_code, getattr(resp, 'content', b''))
        self.assertEqual(1, Job.objects.filter(owner=self.user).count())


class CombineQuotaTests(_QuotaBase):
    def test_combine_blocked_before_moves(self):
        datafile = self._datafile()
        self._pad(('data', self.user.username, 'single', 'filler.csv'))
        total = self._total()
        self._set_quota(total)

        resp = self._post(COMBINE_URL, {'ids': [datafile.id], 'batch_name': 'B1'})
        self.assertQuotaBlocked(resp, total, total)
        datafile.refresh_from_db()
        self.assertEqual('single', datafile.file_type)
        self.assertFalse(os.path.isdir(
            os.path.join(self.media_root, 'data', self.user.username, 'batch', 'B1')))

    def test_combine_allowed_below_quota(self):
        datafile = self._datafile()
        self._pad(('data', self.user.username, 'single', 'filler.csv'))
        total = self._total()
        self._set_quota(total + 1)

        resp = self._post(COMBINE_URL, {'ids': [datafile.id], 'batch_name': 'B1'})
        self.assertEqual(200, resp.status_code, getattr(resp, 'content', b''))
        self.assertEqual(1, resp.json()['combined'])


class BatchImportQuotaTests(_QuotaBase):
    def test_batch_import_blocked_before_registration(self):
        self._write_file(
            ('data', self.user.username, 'batch', 'B1', 'a.csv'), MIN_CSV)
        total = self._total()
        self._set_quota(total)

        resp = self._post(BATCH_IMPORT_URL, {'dir_name': 'B1'})
        self.assertQuotaBlocked(resp, total, total)
        self.assertEqual(0, DataFile.objects.filter(owner=self.user).count())

    def test_batch_import_allowed_below_quota(self):
        self._write_file(
            ('data', self.user.username, 'batch', 'B1', 'a.csv'), MIN_CSV)
        total = self._total()
        self._set_quota(total + 1)

        resp = self._post(BATCH_IMPORT_URL, {'dir_name': 'B1'})
        self.assertEqual(201, resp.status_code, getattr(resp, 'content', b''))
        self.assertEqual(1, DataFile.objects.filter(owner=self.user).count())


class GageExportQuotaTests(_QuotaBase):
    """同步导出（gage）的闸在解析之前：413 时不读文件、不登记产物。"""

    def setUp(self):
        super().setUp()
        self.files = []
        for i in range(2):
            self.files.append(DataFile.objects.create(
                owner=self.user, filename=f'gage_m_S{i + 1}.csv',
                file_path=GAGE_S1_PATH,
                file_size=os.path.getsize(GAGE_S1_PATH),
                format_type='CTA8290D', status='ready'))

    def _payload(self):
        return {'assignments': [{'file_id': f.id, 'site': 1} for f in self.files],
                'only_bin1': False, 'ignore_no_limit': False}

    def test_gage_export_blocked_before_recompute(self):
        self._pad(('data', self.user.username, 'single', 'seed.csv'))
        total = self._total()
        self._set_quota(total)

        resp = self._post(GAGE_URL, self._payload())
        self.assertQuotaBlocked(resp, total, total)
        from apps.personal.models import Artifact
        self.assertEqual(0, Artifact.objects.filter(owner=self.user).count())

    def test_gage_export_allowed_with_null_quota(self):
        self._set_quota(None)
        resp = self._post(GAGE_URL, self._payload())
        self.assertEqual(200, resp.status_code, getattr(resp, 'content', b''))


class WeightExportQuotaTests(_QuotaBase):
    """同步导出的第二个样本：闸在解析之前（空占用 + quota=0 即触发）。"""

    def test_weight_export_blocked_before_parse(self):
        self._set_quota(0)
        # palette 恒 8 项是入站硬校验（少一项 400 param_required），所以必须先凑齐
        # 才轮到配额闸 —— 否则这条用例钉的是参数校验而不是闸的位置。
        resp = self._post(WEIGHT_EXPORT_URL, {
            'text': 'x', 'filename': 'w.csv', 'palette': ['#000000'] * 8})
        self.assertQuotaBlocked(resp, 0, 0)


class SharedPoolQuotaTests(_QuotaBase):
    """同一只池子：只有 jobs 树占着盘（data=0）也要拦住新的上传/导出。"""

    def test_jobs_bytes_alone_block_data_and_jobs_writes(self):
        self._pad(('jobs', str(self.user.pk), 'old', 'result.xlsx'))
        usage = get_user_usage(self.user, fresh=True)
        self.assertEqual(0, usage['bytes'])
        self.assertGreater(usage['jobs_bytes'], 0)

        total = usage['total_bytes']
        self._set_quota(total)
        self.assertQuotaBlocked(self._upload(), total, total)

        # 导出作业的源文件也是真盘文件（+88B）：重测占用后再钉同一只池子。
        datafile = self._datafile()
        total = self._total()
        self._set_quota(total)
        resp = self._post(EXPORT_JOB_URL, {'file_id': datafile.id})
        self.assertQuotaBlocked(resp, total, total)
