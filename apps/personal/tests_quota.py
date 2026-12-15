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

import json
import os
import shutil
import stat
import tempfile
from types import SimpleNamespace
from unittest import mock

import pandas as pd
from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from rest_framework.test import APITestCase

from apps.accounts.models import UserSetting
from apps.analysis.views import file_correlation_views as fc_views
from apps.batch_report import views as batch_views
from apps.buyoff import views as buyoff_views
from apps.datafiles.models import DataFile
from apps.datafiles import storage_usage
from apps.datafiles.storage_usage import clear_usage_cache, get_user_usage
from apps.export import views as export_views
from apps.jobs import executor, sftp_job
from apps.jobs.models import Job
from apps.personal.models import Artifact
from apps.personal.quota import quota_exceeded_response
from apps.sftp.views import SftpViewSet

User = get_user_model()

UPLOAD_URL = '/api/v1/upload/'
EXPORT_JOB_URL = '/api/v1/jobs/export_excel/'
COMBINE_URL = '/api/v1/files/combine/'
BATCH_IMPORT_URL = '/api/v1/batch-dirs/import/'
GAGE_URL = '/api/v1/gage/generate_summary/'
WEIGHT_EXPORT_URL = '/api/v1/weight/workspace/export/xlsx/'
WAFER_URL = '/api/v1/jobs/export_wafer_maps/'
SFTP_JOB_URL = '/api/v1/jobs/sftp_download/'
SIGMA_URL = '/api/v1/export/sigma_limit/'
HTML_REPORT_URL = '/api/v1/export/html_report/'
CORRELATION_URL = '/api/v1/analysis/file_correlation_export/'
BATCH_HTML_URL = '/api/v1/batch-report/batch_html_report/'
BATCH_EXCEL_URL = '/api/v1/batch-report/generate_report/'
BUYOFF_URL = '/api/v1/buyoff/generate_form/'
SFTP_DOWNLOAD_URL = '/api/v1/sftp/download/'
SFTP_DIR_URL = '/api/v1/sftp/download_dir/'

# 与 apps/datafiles/tests.py / test/backend/test_combination_import.py 同源的最小 CSV。
MIN_CSV = (
    '[GENERAL],\nTester_Type,CTA8290DPlus,\n[Data]\n'
    'col1,col2\nu1,u2\nmin1,min2\nmax1,max2\n1,2\n3,4\n'
).encode()

# CI 夹具（与 apps/gage/tests.py 同源）：gage 同步导出的正向对照必须真跑一次解析。
GAGE_S1_PATH = os.path.join(
    os.path.dirname(__file__), '..', '..', 'test', 'fixtures', 'gage', 'gage_m_S1.csv')


class _FakeSftp:
    """最小 SFTPClient 替身：列目录一只 CSV + close；落盘由用例自行补 ``get``。"""

    def __init__(self):
        self.closed = 0

    def close(self):
        self.closed += 1

    def listdir_attr(self, _path):
        attr = mock.Mock()
        attr.filename = 'a.csv'
        attr.st_mode = stat.S_IFREG | 0o644
        attr.st_size = 5
        attr.st_mtime = 0
        return [attr]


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

    def _at_quota(self):
        """把配额钉到当前占用（判定即 `used >= quota` ⇒ 下一次写入必被拒）。"""
        total = self._total()
        self._set_quota(total)
        return total

    def _under_quota(self):
        total = self._total()
        self._set_quota(total + 1)
        return total

    def _snapshot(self):
        """MEDIA_ROOT 下全部文件的相对路径集合（用于钉「拒绝不写任何文件」）。"""
        found = set()
        for root, _dirs, names in os.walk(self.media_root):
            for name in names:
                found.add(os.path.relpath(os.path.join(root, name), self.media_root))
        return found

    def _patch(self, target, **kwargs):
        patcher = mock.patch.object(target[0], target[1], **kwargs)
        started = patcher.start()
        self.addCleanup(patcher.stop)
        return started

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
        # 「无响应内容」：413 只带 JSON 信封，不得夹带文件流。
        self.assertFalse(hasattr(resp, 'streaming_content'))

    def assertNoWrites(self, before):
        self.assertEqual(before, self._snapshot(), '413 请求不得新增任何文件')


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
        payload = {
            'sources': [{'id': 's1', 'filename': 'w.csv', 'group': 1}],
            'options': {}, 'palette': [''] * 8, 'mean_color': '',
            'show_mean': False}
        resp = self._post(WEIGHT_EXPORT_URL, {
            'payload': json.dumps(payload),
            'files': [SimpleUploadedFile('w.csv', b'double BG[2] = {0.1,0.2};\n')],
        }, 'multipart')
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


class FreshUsageTests(_QuotaBase):
    """``fresh=True`` 的判据（Task 6 评审 Important 2）：**缓存暖着也要看见新写入**。

    实现若退回读 30s 桶缓存，本用例必红 —— 「暖一次 → 写爆 → 再判」是唯一能把
    ``fresh`` 与陈旧缓存分开的形状。
    """

    def test_fresh_usage_sees_files_written_after_cache_warm(self):
        self._set_quota(100)
        # 冻结分桶时钟（只换 storage_usage 模块里的 time 引用）：不钉的话第二次
        # 判定若恰好跨过 30s 桶边界会换 key 重扫，「缓存读」的坏实现也能靠换桶
        # 蒙过本用例（假绿）。同一 (username, bucket) 窗口内完成，第二次拿到的
        # 只能是缓存值或 fresh 重扫值。
        frozen = SimpleNamespace(monotonic=lambda: 1000.0)
        with mock.patch.object(storage_usage, 'time', frozen):
            self.assertIsNone(quota_exceeded_response(self.user))
            self._pad(('data', self.user.username, 'single', 'late.csv'), size=512)
            resp = quota_exceeded_response(self.user)
        self.assertIsNotNone(resp, '暖过缓存后新写入的占用必须被 fresh 重扫看见')
        self.assertEqual(413, resp.status_code)

    def test_other_value_errors_are_not_swallowed(self):
        """只放行「用户名非安全路径段」这一支；扫描层的 ValueError 不许被吞。"""
        self._set_quota(0)
        with mock.patch('apps.personal.quota.get_user_usage',
                        side_effect=ValueError('boom')):
            with self.assertRaises(ValueError):
                quota_exceeded_response(self.user)

    def test_unsafe_username_is_allowed_best_effort(self):
        self._set_quota(0)
        self.user.username = '..'   # 仅实例态：真实账号在上传入口已按 400 拒绝
        self.assertIsNone(quota_exceeded_response(self.user))


class EndpointEnforcementTests(_QuotaBase):
    """评审 Important 1：八个强制点各一条超限 413 + 一条放行对照（表驱动）。

    表项 = ``(端点名, url, payload, 成功侧效应)``；成功侧效应 ``'job'`` 表示作业端点
    （Job 行 +1），否则是产物 kind（同步导出 ⇒ Artifact 恰一行）。重活边界在本类
    ``setUp`` 统一替换成最小替身：真实路由 + 真实闸 + 真实落盘照旧。
    """

    CASES = (
        ('wafer_maps', WAFER_URL, lambda s: {'file_ids': [s.wafer.id]}, 'job'),
        ('sftp_submit', SFTP_JOB_URL, lambda s: {'path': '/data/BAT01'}, 'job'),
        ('sigma_limit', SIGMA_URL, lambda s: {'file_id': 1, 'sigma': 3},
         'export_excel'),
        ('html_report', HTML_REPORT_URL, lambda s: {'file_id': 1},
         'export_html_report'),
        ('correlation', CORRELATION_URL,
         lambda s: {'file1_id': s.corr[0].id, 'file2_id': s.corr[1].id},
         'correlation_export'),
        ('batch_html', BATCH_HTML_URL, lambda s: {'batch_name': 'QB1'},
         'batch_report_html'),
        ('batch_excel', BATCH_EXCEL_URL,
         lambda s: {'file_ids': [s.batch.id], 'batch_name': 'QB1'},
         'batch_report_excel'),
        ('buyoff', BUYOFF_URL, lambda s: {'file_ids': [f.id for f in s.buyoff]},
         'buyoff_report'),
    )

    def setUp(self):
        super().setUp()
        self.wafer = self._datafile()
        self.corr = [self._datafile(f'FILE{i}.csv') for i in (1, 2)]
        self.batch = DataFile.objects.create(
            owner=self.user, filename='LOT_Q1.csv', file_path='data/x/LOT_Q1.csv',
            file_size=10, format_type='CTA8290D', file_type='batch',
            batch_name='QB1', status='ready')
        self.buyoff = [DataFile.objects.create(
            owner=self.user, filename=f'FT{i}.csv', file_path=f'data/x/FT{i}.csv',
            file_size=10, format_type='CTA8290D', status='ready')
            for i in (1, 2)]
        self.submitted = []
        self._patch((executor, 'executor_available'), return_value=True)
        self._patch((executor, 'submit'),
                    side_effect=lambda job, task: self.submitted.append(job.id))
        self._patch((sftp_job, '_open_temp_sftp'), return_value=_FakeSftp())
        self._patch((SftpViewSet, '_get_connection'), return_value=_FakeSftp())
        export_df = pd.DataFrame(
            {'SW_Bin': [1, 1, 1, 9], 'V1': [1.0, 2.0, 3.0, 4.0]})
        side = SimpleNamespace(
            id=1, filename='probe.csv', format_type='CTA8290D', program_name='PRG')
        self._patch((export_views, 'load_user_file'), return_value=(
            export_df, side,
            {'units': {'V1': 'V'}, 'mins': {'V1': '0'},
             'maxs': {'V1': '10'}, 'format': 'CTA8290D'}))
        frames = {self.corr[0].id: pd.DataFrame(
                      {'Serial_No': [1, 2, 3], 'V_R': [1.0, 2.0, 3.0]}),
                  self.corr[1].id: pd.DataFrame(
                      {'Serial_No': [1, 2, 3], 'V_R': [1.1, 2.1, 3.1]})}
        corr_meta = {'format': 'CTA8290D', 'mins': {'V_R': '0.5'},
                     'maxs': {'V_R': '2.0'}, 'units': {'V_R': 'V'}}
        self._patch((fc_views, 'get_cached_parsed_file'),
                    side_effect=lambda fid, owner_id, datafile=None: (
                        frames[fid], corr_meta, 'CTA8290D'))
        self._patch((fc_views, 'get_serial_column'), return_value='Serial_No')
        self._patch(
            (batch_views, 'compute_batch_yield_data'),
            return_value={'batch_name': 'QB1', 'kpi': {'file_count': 1},
                          'bin_site_columns': []})
        self._patch((batch_views, 'get_cached_parsed_file'), return_value=(
            pd.DataFrame({'SW_Bin': [1, 1, 9], 'Site': [1, 1, 1]}),
            {'format': 'CTA8290D'}, 'CTA8290D'))
        self._patch((buyoff_views, 'get_cached_parsed_file'), return_value=(
            pd.DataFrame({'SW_Bin': [1, 1, 9], 'Site': [1, 1, 1],
                          'V_R': [1.0, 1.1, 1.2]}),
            {'format': 'CTA8290D', 'mins': {'V_R': '0.5'},
             'maxs': {'V_R': '1.5'}, 'units': {'V_R': 'V'}}, 'CTA8290D'))

    def test_blocked_endpoints_have_no_side_effects(self):
        self._pad(('jobs', str(self.user.pk), 'old', 'r.xlsx'))
        for label, url, payload, _effect in self.CASES:
            with self.subTest(endpoint=label):
                total = self._at_quota()
                before = self._snapshot()
                jobs_before = Job.objects.filter(owner=self.user).count()
                artifacts_before = Artifact.objects.filter(owner=self.user).count()
                submitted_before = len(self.submitted)
                resp = self._post(url, payload(self))
                self.assertQuotaBlocked(resp, total, total)
                self.assertNoWrites(before)
                # 计数按「本次请求前后不变」钉：跨用例共用一个类时，全局 0 断言会被
                # 别的端点的合法建行污染，掩盖真正的失败点。
                self.assertEqual(
                    jobs_before, Job.objects.filter(owner=self.user).count())
                self.assertEqual(
                    artifacts_before,
                    Artifact.objects.filter(owner=self.user).count())
                self.assertEqual(submitted_before, len(self.submitted))

    def test_allowed_endpoints_reach_business_path(self):
        self._set_quota(None)
        for label, url, payload, effect in self.CASES:
            with self.subTest(endpoint=label):
                jobs_before = Job.objects.filter(owner=self.user).count()
                resp = self._post(url, payload(self))
                self.assertIn(resp.status_code, (200, 202),
                              getattr(resp, 'content', b''))
                if effect == 'job':
                    self.assertEqual(
                        jobs_before + 1,
                        Job.objects.filter(owner=self.user).count())
                else:
                    self.assertEqual(1, Artifact.objects.filter(
                        owner=self.user, kind=effect).count())


class SftpDirectWriteQuotaTests(_QuotaBase):
    """SFTP 直写端点（评审主控裁决）：单文件下载与 SSE 目录下载同样落进
    ``data/<username>/`` 并注册 DataFile ⇒ 入口即闸，连连接都不该先建。"""

    def test_single_download_blocked_before_connection(self):
        conn = self._patch((SftpViewSet, '_get_connection'),
                           return_value=_FakeSftp())
        self._set_quota(0)
        before = self._snapshot()
        resp = self._post(SFTP_DOWNLOAD_URL, {'path': '/r/a.csv'})
        self.assertQuotaBlocked(resp, 0, 0)
        self.assertNoWrites(before)
        self.assertFalse(conn.called, '配额闸必须先于 SFTP 连接')
        self.assertEqual(0, DataFile.objects.filter(owner=self.user).count())

    def test_dir_download_blocked_before_connection(self):
        conn = self._patch((SftpViewSet, '_get_connection'),
                           return_value=_FakeSftp())
        self._set_quota(0)
        before = self._snapshot()
        resp = self._post(SFTP_DIR_URL, {'path': '/r'})
        self.assertQuotaBlocked(resp, 0, 0)
        self.assertNoWrites(before)
        self.assertFalse(conn.called, '配额闸必须先于 SFTP 连接')
        self.assertEqual(0, DataFile.objects.filter(owner=self.user).count())

    def test_single_download_allowed_below_quota(self):
        def fake_get(_remote, local_path):
            os.makedirs(os.path.dirname(local_path), exist_ok=True)
            with open(local_path, 'w', encoding='utf-8') as fh:
                fh.write('a,b\n1,2\n')

        sftp = _FakeSftp()
        sftp.get = fake_get
        self._patch((SftpViewSet, '_get_connection'), return_value=sftp)
        self._under_quota()
        resp = self._post(SFTP_DOWNLOAD_URL, {'path': '/r/a.csv'})
        self.assertEqual(200, resp.status_code, getattr(resp, 'content', b''))
        self.assertEqual(1, DataFile.objects.filter(owner=self.user).count())

    def test_dir_download_allowed_with_null_quota(self):
        self._patch((SftpViewSet, '_get_connection'), return_value=_FakeSftp())
        self._set_quota(None)
        resp = self._post(SFTP_DIR_URL, {'path': '/r'})
        self.assertEqual(200, resp.status_code, getattr(resp, 'content', b''))
        self.assertIn('text/event-stream', resp['Content-Type'])
