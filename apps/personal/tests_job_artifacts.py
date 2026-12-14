"""作业完成登记 + 历史回填（T1）：spec 2026-12-08 §4，计划 Task 4。

判据口径：

- ``register_job_artifact(job, out_path)``：kind 可登记（``Artifact.KINDS`` 去掉
  ``sftp_download``）⇒ 一行 ``Artifact`` —— ``rel_path`` 与作业行 ``result_path``
  **同口径**（``executor._relativize``，判据直接比对两者）、``size_bytes`` = 盘上大小、
  ``display_name`` = ``job.result_name``（缺失回落文件名）；同一 job 已有行 ⇒
  原样返回（幂等，不靠 ``rel_path`` 唯一键撞库）。
- 不可登记 / 文件不在盘上 / 参数脏值：返回 ``None`` 且不写行，warning 不外抛
  （作业终态已由调用方落库，产物层失败不该有第二条错误通路）。
- ``source_label``：``params.file_id`` / ``params.file_ids`` 查 ``DataFile`` 文件名，
  最多 3 个、超出追加「等」，查不到留空，总长截 255（列宽即契约）。
- ``executor._write_back`` 成功分支接线：done + ``result_path`` 落库后登记一行；
  失败作业不登记；登记抛错不改变作业终态（best-effort）。
- ``manage.py backfill_job_artifacts``：``done`` 且 ``result_path`` 非空的行，
  文件在且无产物行 ⇒ 新增；跑两次第二次 0 新增（按 job_id 幂等）；文件缺失计
  「跳过（文件缺失）」；``--dry-run`` 只统计不写。

跑法：``python manage.py test apps.personal.tests_job_artifacts``
"""

import os
from concurrent.futures import Future
from io import StringIO
from unittest import mock

from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.test import SimpleTestCase, TestCase, TransactionTestCase
from rest_framework.test import APIClient

from apps.datafiles.models import DataFile
from apps.jobs import executor
from apps.jobs.models import Job
from apps.personal.models import Artifact
from apps.personal.services import ARTIFACT_LABEL_MAX, register_job_artifact
# MEDIA_ROOT 临时隔离与 T3 的产物判据共用同一份实现（不复制第二份临时树夹子）。
from apps.personal.tests_artifacts import MediaRootIsolationMixin

User = get_user_model()


class JobArtifactCase(MediaRootIsolationMixin, TestCase):
    """作业产物登记一族共用的造数夹子：用户、Job 行、盘上产物。"""

    def setUp(self):
        super().setUp()
        self.user = User.objects.create_user(username='job-artifact', password='pw')

    def _job(self, kind='export_excel', *, status='running', params=None,
             result_name=''):
        return Job.objects.create(owner=self.user, kind=kind, status=status,
                                  params=params or {}, result_name=result_name)

    def _out_file(self, job, name='result.xlsx', payload=b'PK\x03\x04payload'):
        folder = os.path.join(self.media_root, 'jobs', str(self.user.pk), str(job.pk))
        os.makedirs(folder, exist_ok=True)
        path = os.path.join(folder, name)
        with open(path, 'wb') as handle:
            handle.write(payload)
        return path

    def _expected_rel(self, job, name='result.xlsx'):
        return os.path.join('jobs', str(self.user.pk), str(job.pk), name)

    def _datafile(self, filename):
        return DataFile.objects.create(
            owner=self.user, filename=filename,
            file_path=f'data/{self.user.pk}/{filename}', file_size=1,
            format_type='CTA8290D', status='ready')


class RegisterJobArtifactTests(JobArtifactCase):
    """服务层单点：行内容、幂等、不可登记 kind、best-effort。"""

    def test_registers_row_for_job(self):
        job = self._job()
        path = self._out_file(job, payload=b'PK\x03\x04hello')

        artifact = register_job_artifact(job, path)

        self.assertIsNotNone(artifact)
        self.assertEqual(job.pk, artifact.job_id)
        self.assertEqual(self.user.pk, artifact.owner_id)
        self.assertEqual('export_excel', artifact.kind)
        self.assertEqual('result.xlsx', artifact.display_name)
        self.assertEqual(self._expected_rel(job), artifact.rel_path)
        self.assertEqual(len(b'PK\x03\x04hello'), artifact.size_bytes)
        self.assertTrue(os.path.isfile(os.path.join(self.media_root, artifact.rel_path)))

    def test_display_name_prefers_result_name(self):
        job = self._job(result_name='报表_20261209.xlsx')
        path = self._out_file(job, name='disk-name.xlsx')

        artifact = register_job_artifact(job, path)

        self.assertIsNotNone(artifact)
        self.assertEqual('报表_20261209.xlsx', artifact.display_name)
        # rel_path 认盘上名（读侧按它重开文件），display_name 只是展示名
        self.assertEqual(self._expected_rel(job, 'disk-name.xlsx'), artifact.rel_path)

    def test_is_idempotent_per_job(self):
        job = self._job()
        path = self._out_file(job)

        first = register_job_artifact(job, path)
        second = register_job_artifact(job, path)

        self.assertIsNotNone(first)
        self.assertEqual(first.pk, second.pk)
        self.assertEqual(1, Artifact.objects.filter(job_id=job.pk).count())

    def test_sftp_download_not_registered(self):
        """SFTP 下载的结果本身就是数据文件，不另登记产物（模型词表的注释口径）。"""
        job = self._job(kind='sftp_download')
        path = self._out_file(job, name='a.csv')

        self.assertIsNone(register_job_artifact(job, path))
        self.assertEqual(0, Artifact.objects.count())

    def test_unknown_kind_not_registered(self):
        job = self._job(kind='mystery_kind')
        path = self._out_file(job)

        self.assertIsNone(register_job_artifact(job, path))
        self.assertEqual(0, Artifact.objects.count())

    def test_missing_file_returns_none_and_logs(self):
        job = self._job()
        ghost = os.path.join(self.media_root, 'jobs', str(self.user.pk), 'no-such.xlsx')

        with self.assertLogs('apps.personal.services', level='WARNING'):
            self.assertIsNone(register_job_artifact(job, ghost))
        self.assertEqual(0, Artifact.objects.count())

    def test_invalid_arguments_return_none(self):
        job = self._job()
        path = self._out_file(job)

        self.assertIsNone(register_job_artifact(None, path))
        self.assertIsNone(register_job_artifact(Job(), path))   # 未保存的行（pk=None）
        self.assertEqual(0, Artifact.objects.count())

    def test_source_label_from_params(self):
        alpha = self._datafile('alpha.csv')
        beta = self._datafile('beta.csv')
        gamma = self._datafile('gamma.csv')
        delta = self._datafile('delta.csv')

        cases = [
            ({'file_id': alpha.pk}, 'alpha.csv'),
            ({'file_ids': [alpha.pk, beta.pk, gamma.pk, delta.pk]},
             'alpha.csv、beta.csv、gamma.csv等'),
            ({'file_ids': [beta.pk]}, 'beta.csv'),
            ({}, ''),
            ({'file_id': 999999}, ''),                 # 文件已删：留空
            ({'file_ids': []}, ''),
            ({'file_id': 'abc'}, ''),                  # 脏值：留空
        ]
        for params, expected in cases:
            with self.subTest(params=params):
                job = self._job(params=params)
                path = self._out_file(job)
                artifact = register_job_artifact(job, path)
                self.assertIsNotNone(artifact)
                self.assertEqual(expected, artifact.source_label)

    def test_source_label_truncated_to_column_width(self):
        long_names = [('f%d_' % index + 'x' * 140 + '.csv') for index in range(3)]
        files = [self._datafile(name) for name in long_names]
        job = self._job(params={'file_ids': [f.pk for f in files]})
        path = self._out_file(job)

        artifact = register_job_artifact(job, path)

        self.assertIsNotNone(artifact)
        self.assertEqual(ARTIFACT_LABEL_MAX, len(artifact.source_label))
        self.assertTrue(artifact.source_label.startswith('f0_'))


class WriteBackRegistersArtifactTests(MediaRootIsolationMixin, TransactionTestCase):
    """接线：``executor._write_back`` 的成功分支必须顺手登记（TransactionTestCase：
    ``_write_back`` 的 finally 会 ``connections.close_all()``，TestCase 的外层事务经不起）。"""

    def setUp(self):
        super().setUp()
        self.user = User.objects.create_user(username='wb-artifact', password='pw')

    def _running_job(self):
        return Job.objects.create(owner=self.user, kind='export_excel',
                                  status='running', params={})

    def _out_file(self, job, payload=b'PK\x03\x04write-back'):
        folder = os.path.join(self.media_root, 'jobs', str(self.user.pk), str(job.pk))
        os.makedirs(folder, exist_ok=True)
        path = os.path.join(folder, 'export.xlsx')
        with open(path, 'wb') as handle:
            handle.write(payload)
        return path, len(payload)

    def test_successful_write_back_records_artifact(self):
        job = self._running_job()
        path, size = self._out_file(job)
        future = Future()
        future.set_result({'out_path': path, 'bytes_written': size})

        executor._write_back(job.pk, future)

        job.refresh_from_db()
        self.assertEqual('done', job.status)
        self.assertEqual(100, job.progress)
        artifact = Artifact.objects.get(job_id=job.pk)
        # 同一份口径：读侧（JobDownloadView / 产物下载）按各自字段重开的是同一个文件
        self.assertEqual(job.result_path, artifact.rel_path)
        self.assertEqual('export.xlsx', artifact.display_name)
        self.assertEqual(size, artifact.size_bytes)
        self.assertTrue(os.path.isfile(os.path.join(self.media_root, artifact.rel_path)))

    def test_failed_job_does_not_register_artifact(self):
        job = self._running_job()
        future = Future()
        future.set_exception(RuntimeError('boom'))

        with self.assertLogs('apps.jobs.executor', level='ERROR'):
            executor._write_back(job.pk, future)

        job.refresh_from_db()
        self.assertEqual('error', job.status)
        self.assertEqual(0, Artifact.objects.count())

    def test_registration_failure_keeps_done_status(self):
        """best-effort：产物登记抛错只留 warning，作业终态照旧是 done。"""
        job = self._running_job()
        path, size = self._out_file(job)
        future = Future()
        future.set_result({'out_path': path, 'bytes_written': size})

        with mock.patch.object(executor, 'register_job_artifact',
                               side_effect=RuntimeError('ledger down')):
            with self.assertLogs('apps.jobs.executor', level='WARNING'):
                executor._write_back(job.pk, future)

        job.refresh_from_db()
        self.assertEqual('done', job.status)
        self.assertNotEqual('', job.result_path)
        self.assertEqual(0, Artifact.objects.count())


class SyncFallbackRegistersArtifactTests(MediaRootIsolationMixin, TestCase):
    """评审 Important 1：池不可用的同步降级成功分支也必须登记产物。

    ``_sync_fallback`` 是**唯一**不经 ``executor._write_back`` 的完成通路（池建不起来
    时 ``_dispatch`` 连 ``submit()`` 都绕过去了）。少了登记，降级导出的产物在产物页
    缺失，直到人工回填 —— 降级不是「另一种导出实现」，不该有两套记账口径。

    形态沿用 ``test/backend/test_admission_wiring.py::SyncFallbackAdmissionTests``：
    假池状态（``executor_available`` → False）+ 假 entry（只写 ``task['out_path']``），
    断言响应形状（200 + ``X-Job-Fallback``）与 ``Artifact`` 行。放本文件而不是
    ``test/backend/``：断言对象是个人中心的产物契约（T4 的 kind/rel_path/source_label
    口径），与 ``_write_back`` 接线用例同组，且复用本文件的 MEDIA_ROOT 隔离夹子。
    """

    def setUp(self):
        super().setUp()
        self.user = User.objects.create_user(
            username='sync-fallback-artifact', password='pw')
        self.source = os.path.join(self.media_root, 'source.csv')
        with open(self.source, 'w', encoding='utf-8') as handle:
            handle.write('CTA8280F\n[Data]\nA,\n1,\n')
        self.datafile = DataFile.objects.create(
            owner=self.user, filename='source.csv', file_path=self.source,
            file_size=os.path.getsize(self.source), format_type='CTA8280F',
            status='ready', program_name='PROG')
        self.client = APIClient()
        self.client.force_authenticate(user=self.user)

    def test_fallback_success_registers_artifact(self):
        def fake_entry(task):
            os.makedirs(os.path.dirname(task['out_path']), exist_ok=True)
            with open(task['out_path'], 'wb') as handle:
                handle.write(b'PK\x03\x04fallback')
            return {'out_path': task['out_path'], 'downloadable': True}

        with mock.patch.object(executor, 'executor_available', return_value=False), \
                mock.patch.dict('apps.jobs.views.executor.KIND_RUNNERS',
                                {'export_excel': {'entry': fake_entry}}, clear=True):
            resp = self.client.post('/api/v1/jobs/export_excel/',
                                    {'file_id': self.datafile.pk}, format='json')
        resp.close()

        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.get('X-Job-Fallback'), '1')
        job = Job.objects.get(owner=self.user)
        self.assertEqual('done', job.status)
        artifact = Artifact.objects.get(job_id=job.pk)
        self.assertEqual('export_excel', artifact.kind)
        self.assertEqual(self.user.pk, artifact.owner_id)
        # 与作业行同口径：产物下载端与作业下载端重开的是同一个文件
        self.assertEqual(job.result_path, artifact.rel_path)
        self.assertTrue(
            os.path.isfile(os.path.join(self.media_root, artifact.rel_path)))
        # source_label 走 params.file_id 查 DataFile 文件名（与 _write_back 同一条）
        self.assertEqual('source.csv', artifact.source_label)


class BackfillCommandTests(JobArtifactCase):
    """``manage.py backfill_job_artifacts``：幂等、文件缺失计数、dry-run。"""

    def _done_job(self, name='r.xlsx', params=None, payload=b'backfill'):
        job = self._job(status='done', params=params)
        self._out_file(job, name=name, payload=payload)
        Job.objects.filter(pk=job.pk).update(
            result_path=self._expected_rel(job, name), result_name=name)
        job.refresh_from_db()
        return job

    def _run(self, **options):
        out = StringIO()
        call_command('backfill_job_artifacts', stdout=out, **options)
        return out.getvalue()

    def test_registers_done_jobs_and_second_run_is_idempotent(self):
        first = self._done_job('one.xlsx')
        second = self._done_job('two.xlsx')

        output = self._run()
        self.assertIn('新增 2', output)
        self.assertEqual(2, Artifact.objects.count())
        for job in (first, second):
            artifact = Artifact.objects.get(job_id=job.pk)
            self.assertEqual(job.result_path, artifact.rel_path)
            self.assertTrue(os.path.isfile(
                os.path.join(self.media_root, artifact.rel_path)))

        again = self._run()
        self.assertIn('新增 0', again)
        self.assertIn('已有 2', again)
        self.assertEqual(2, Artifact.objects.count())

    def test_missing_file_counted_as_skipped(self):
        job = self._job(status='done')
        Job.objects.filter(pk=job.pk).update(
            result_path=os.path.join('jobs', str(self.user.pk), str(job.pk), 'gone.xlsx'),
            result_name='gone.xlsx')

        output = self._run()

        self.assertIn('新增 0', output)
        self.assertIn('跳过 1', output)
        self.assertEqual(0, Artifact.objects.count())

    def test_only_done_jobs_with_result_path_are_considered(self):
        # done 但没 result_path：filter 直接排除（任何计数器都不该动）
        self._job(status='done')
        # 有路径但还在跑：不是历史作业
        running = self._job(status='running')
        self._out_file(running)
        Job.objects.filter(pk=running.pk).update(
            result_path=self._expected_rel(running))

        output = self._run()

        self.assertIn('新增 0', output)
        self.assertEqual(0, Artifact.objects.count())

    def test_sftp_download_job_not_registered(self):
        job = self._job(kind='sftp_download', status='done')
        self._out_file(job, name='batch.csv')
        Job.objects.filter(pk=job.pk).update(
            result_path=self._expected_rel(job, 'batch.csv'))

        output = self._run()

        self.assertIn('新增 0', output)
        self.assertEqual(0, Artifact.objects.count())

    def test_dry_run_counts_without_writing(self):
        self._done_job('dry.xlsx')

        output = self._run(dry_run=True)

        self.assertIn('新增 1', output)
        self.assertIn('dry-run', output)
        self.assertEqual(0, Artifact.objects.count())


class BackfillCommandOfflineRegistrationTests(SimpleTestCase):
    """回填命令是批处理/运维命令，必须登记进 ``OFFLINE_COMMANDS``。

    ``apps/jobs/apps.py`` 的启动钩子把名单外的命令一律当作「服务启动」，
    顺手把在飞的 running/pending 作业翻成 error —— 回填命令与 ``prune_jobs``
    同族，在线运行它不该误杀作业。
    """

    def test_registered_in_offline_commands(self):
        from apps.jobs.apps import OFFLINE_COMMANDS
        self.assertIn('backfill_job_artifacts', OFFLINE_COMMANDS)
