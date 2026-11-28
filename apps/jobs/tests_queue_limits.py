"""作业队列上限与超时语义（OPS-03）。

runner: ``manage.py test apps.jobs.tests_queue_limits``
"""

import os
import shutil
import tempfile
from unittest import mock

from django.conf import settings
from django.contrib.auth import get_user_model
from django.test import TestCase, override_settings
from rest_framework.test import APITestCase

from apps.datafiles.models import DataFile
from apps.jobs import executor, monitor, sftp_job
from apps.jobs.models import Job
from apps.jobs.views import JobSubmitView

User = get_user_model()
DUMMY_CSV = 'Index_No,Dut_No,VOLT\n1,1,1.5\n'


class QueueLimitApiTests(APITestCase):
    def setUp(self):
        self.user = User.objects.create_user(username='queue_user', password='pw')
        self.other = User.objects.create_user(username='queue_other', password='pw')
        self.client.force_authenticate(self.user)
        self.tmp = tempfile.mkdtemp(prefix='jobs-queue-')
        self.addCleanup(shutil.rmtree, self.tmp, True)
        media = override_settings(MEDIA_ROOT=os.path.join(self.tmp, 'media'))
        media.enable()
        self.addCleanup(media.disable)

        path = os.path.join(self.tmp, 'f.csv')
        with open(path, 'w', encoding='utf-8') as fh:
            fh.write(DUMMY_CSV)
        self.row = DataFile.objects.create(
            owner=self.user, filename='f.csv', file_path=path,
            file_size=os.path.getsize(path), format_type='CTA8280F',
            file_type='single', status='ready')

        for name, value in (
                ('executor_available', True), ('submit', None)):
            patcher = mock.patch.object(executor, name, return_value=value)
            patcher.start()
            self.addCleanup(patcher.stop)

    def _post(self):
        return self.client.post(
            '/api/v1/jobs/export_excel/',
            {'file_id': self.row.id, 'params': ['VOLT']},
            format='json')

    def _active(self, owner, count, status='running'):
        return [
            Job.objects.create(owner=owner, kind='export_excel',
                               status=status, params={})
            for _ in range(count)
        ]

    def test_per_user_limit_returns_429_without_creating_a_job(self):
        self._active(self.user, settings.JOBS_MAX_ACTIVE_PER_USER)
        before = Job.objects.count()
        resp = self._post()
        self.assertEqual(resp.status_code, 429, getattr(resp, 'data', resp))
        self.assertEqual(resp.data['code'], 'job_quota_exceeded')
        self.assertEqual(Job.objects.count(), before)

    def test_global_limit_returns_503(self):
        self._active(self.other, 2)
        before = Job.objects.count()
        with override_settings(JOBS_MAX_ACTIVE_TOTAL=2):
            resp = self._post()
        self.assertEqual(resp.status_code, 503, getattr(resp, 'data', resp))
        self.assertEqual(resp.data['code'], 'server_busy')
        self.assertEqual(Job.objects.count(), before)

    def test_sftp_limit_returns_429_without_touching_the_connection(self):
        self._active(self.user, settings.JOBS_MAX_ACTIVE_PER_USER)
        before = Job.objects.count()
        with mock.patch.object(sftp_job, '_open_temp_sftp') as open_sftp:
            resp = self.client.post(
                '/api/v1/jobs/sftp_download/', {'path': '/remote/dir'},
                format='json')
        self.assertEqual(resp.status_code, 429, getattr(resp, 'data', resp))
        self.assertEqual(resp.data['code'], 'job_quota_exceeded')
        open_sftp.assert_not_called()
        self.assertEqual(Job.objects.count(), before)

    def test_recovery_after_a_job_finishes(self):
        jobs = self._active(self.user, settings.JOBS_MAX_ACTIVE_PER_USER)
        self.assertEqual(self._post().status_code, 429)
        jobs[0].status = 'done'
        jobs[0].save(update_fields=['status'])
        resp = self._post()
        self.assertEqual(resp.status_code, 202, getattr(resp, 'data', resp))


class TimeoutSemanticsTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(username='timeout_user', password='pw')

    def test_timeout_declares_waiting_stopped_not_computation_cancelled(self):
        job = Job.objects.create(owner=self.user, kind='export_excel',
                                 status='running', params={})
        future = mock.Mock()
        future.cancel.return_value = False
        monitor._timed_out(job.id, future, 1800, {job.id: object()})
        job.refresh_from_db()
        self.assertEqual(job.status, 'error')
        self.assertIn('停止等待', job.error)
        self.assertNotIn('已中止', job.error)


class DispatchFailureSettlementTests(TestCase):
    """异步派发抛出非 PoolBroken 异常时，已建好的 pending 行必须结算掉。

    留着 pending 会永久占用用户的队列配额，而 `prune_jobs` 只收终态行。
    """

    def setUp(self):
        self.user = User.objects.create_user(username='dispatch_user', password='pw')

    def test_pending_row_is_settled_when_submit_raises(self):
        job = Job.objects.create(owner=self.user, kind='export_excel',
                                 status='pending', params={})
        with mock.patch.object(executor, 'executor_available', return_value=True), \
                mock.patch.object(executor, 'submit', side_effect=RuntimeError('boom')):
            with self.assertRaises(RuntimeError):
                JobSubmitView()._dispatch(job, {})
        job.refresh_from_db()
        self.assertEqual(job.status, 'error')
        self.assertIn('派发失败', job.error)

    def test_a_running_row_is_not_clobbered_by_the_dispatch_settlement(self):
        """窗口守卫：行已被别的通路推进到 running 时，结算不许覆它。

        钉的是 `views.py::_dispatch` 里 `status='pending'` 这道过滤本身 —— 摘掉它本用例
        即红（行会被「作业派发失败」盖成 error），其余用例全绿。
        """
        row = Job.objects.create(owner=self.user, kind='export_excel',
                                 status='running', params={})
        with mock.patch.object(executor, 'executor_available', return_value=True), \
                mock.patch.object(executor, 'submit', side_effect=RuntimeError('boom')):
            with self.assertRaises(RuntimeError):
                JobSubmitView()._dispatch(row, {})
        row.refresh_from_db()
        self.assertEqual(row.status, 'running')
        self.assertEqual(row.error, '')
