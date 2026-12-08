"""T7 · 保留期清理的**命令层**判据（`prune_jobs` 的 per-owner 选行 + `prune_personal`）。

函数层（保留期口径、活动边界、KEPT 语义、惰性清理）在 ``apps/personal/tests_pruning.py``；
这里只钉两条命令：

* ``prune_jobs``：选行不再是全局 ``--days``，而是**每 owner** 的
  ``min(UserSetting.artifact_retention_days（默认 7，钳 1–30）, --days)``。
  ``--days`` 因此是**全局上限**（运维旋钮），不是所有人的保留期；
  ``--days=0`` 仍是「全清」的运维口径（回归）。
  目录定位、形状闸、归属闸、KEPT 语义一律没动 —— 那半边判据在
  ``test.backend.test_prune_jobs_dir`` / ``..._fence``。
* ``prune_personal``：逐用户打印 `产物 n 条（留盘 k）/ 活动 m 行`，末尾汇总；
  ``--dry-run`` 只统计不删；命令本身必须登记进 ``OFFLINE_COMMANDS``（否则从
  systemd 跑一遍会把正在执行的作业误判成「进程重启中断」）。

跑法：``python manage.py test apps.personal.tests_pruning_command``
"""

import os
from datetime import timedelta
from io import StringIO

from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.test import TestCase
from django.utils import timezone

from apps.accounts.models import UserSetting
from apps.datafiles.utils import resolve_file_path
from apps.jobs.models import Job
from apps.personal.models import Artifact, FileActivity
from apps.personal.tests_pruning import PruneCaseMixin

User = get_user_model()


def run_prune_personal(**options):
    out, err = StringIO(), StringIO()
    call_command('prune_personal', stdout=out, stderr=err, **options)
    return out.getvalue() + err.getvalue()


class PruneJobsPerOwnerTests(PruneCaseMixin, TestCase):
    def _job_with_dir(self, owner, *, finished_days_ago):
        job = Job.objects.create(
            owner=owner, kind='export_excel', status='done',
            finished_at=timezone.now() - timedelta(days=finished_days_ago))
        job_dir = os.path.join(self.media, 'jobs', str(owner.pk), str(job.pk))
        os.makedirs(job_dir, exist_ok=True)
        with open(os.path.join(job_dir, 'export.xlsx'), 'wb') as handle:
            handle.write(b'job output')
        return job, job_dir

    def _run(self, days):
        out, err = StringIO(), StringIO()
        call_command('prune_jobs', days=days, stdout=out, stderr=err)
        return out.getvalue() + err.getvalue()

    def test_prune_jobs_follows_owner_setting(self):
        """A=7 / B=30，作业 20 天前结束：``--days=30`` 时 A 删、B 留；再 ``--days=7`` B 也删。"""
        user_a = self._user('jobs-a', retention=7)
        user_b = self._user('jobs-b', retention=30)
        job_a, dir_a = self._job_with_dir(user_a, finished_days_ago=20)
        job_b, dir_b = self._job_with_dir(user_b, finished_days_ago=20)

        summary = self._run(30)
        self.assertFalse(Job.objects.filter(pk=job_a.pk).exists(),
                         'A 设了 7 天，20 天前的作业在 --days=30 下就该被清')
        self.assertFalse(os.path.exists(dir_a))
        self.assertTrue(Job.objects.filter(pk=job_b.pk).exists(),
                        'B 设了 30 天，--days=30 下 20 天前的作业还在保留期内')
        self.assertTrue(os.path.isdir(dir_b))
        self.assertIn('删行 1、删目录 1', summary)

        summary = self._run(7)
        self.assertFalse(Job.objects.filter(pk=job_b.pk).exists(),
                         '--days=7 把 B 的有效保留期压到 7 天，20 天前的作业应被清')
        self.assertFalse(os.path.exists(dir_b))
        self.assertIn('删行 1、删目录 1', summary)

    def test_prune_jobs_zero_days_still_prunes_all(self):
        """回归：``--days=0`` 是「凡是结束了的都算超期」，不看用户设置。"""
        user_a = self._user('jobs-zero-a', retention=7)
        user_b = self._user('jobs-zero-b', retention=30)
        job_a, dir_a = self._job_with_dir(user_a, finished_days_ago=0)
        job_b, dir_b = self._job_with_dir(user_b, finished_days_ago=0)

        summary = self._run(0)
        self.assertFalse(Job.objects.filter(pk=job_a.pk).exists())
        self.assertFalse(Job.objects.filter(pk=job_b.pk).exists())
        self.assertFalse(os.path.exists(dir_a))
        self.assertFalse(os.path.exists(dir_b))
        self.assertIn('删行 2、删目录 2', summary)


class PrunePersonalCommandTests(PruneCaseMixin, TestCase):
    def _artifact_and_activity(self, owner, *, days_old=20):
        artifact, path = self._artifact(owner, days_old=days_old)
        activity = self._activity(owner, days_old=days_old)
        return artifact, path, activity

    def test_command_prunes_and_reports_per_user(self):
        user = self._user('personal-command', retention=7)
        artifact, path, activity = self._artifact_and_activity(user)

        summary = run_prune_personal(days=30)

        self.assertIn('用户 personal-command：产物 1 条（留盘 0）/ 活动 1 行', summary)
        self.assertFalse(Artifact.objects.filter(pk=artifact.pk).exists())
        self.assertFalse(os.path.exists(path))
        self.assertFalse(FileActivity.objects.filter(pk=activity.pk).exists())

    def test_dry_run_counts_without_deleting(self):
        user = self._user('personal-dry-run', retention=7)
        artifact, path, activity = self._artifact_and_activity(user)

        summary = run_prune_personal(days=30, dry_run=True)

        self.assertIn('用户 personal-dry-run：产物 1 条（留盘 0）/ 活动 1 行', summary)
        self.assertIn('（dry-run，未改动）', summary)
        self.assertTrue(Artifact.objects.filter(pk=artifact.pk).exists())
        self.assertTrue(os.path.exists(path), 'dry-run 动了盘')
        self.assertTrue(FileActivity.objects.filter(pk=activity.pk).exists())

    def test_command_is_registered_as_offline(self):
        """从 systemd 跑批不许触发 ``mark_interrupted_jobs``（同 backfill 的登记理由）。"""
        from apps.jobs.apps import OFFLINE_COMMANDS
        self.assertIn('prune_personal', OFFLINE_COMMANDS)


class PrunePersonalPathSafetyTests(PruneCaseMixin, TestCase):
    def test_artifact_outside_the_owner_artifacts_root_is_kept(self):
        """库里的畸形 ``rel_path``（指向别人的 artifacts 子树）⇒ fail-closed：行与文件都留。

        行是自由字符串，围栏只验归属不验形状的实现会把「删一行」变成「删别处一个文件」；
        本命令的删除目标只有 ``jobs/<owner>/artifacts/`` 这一棵子树（同步产物的唯一写入面）。
        """
        owner = self._user('fence-owner', retention=7)
        other = self._user('fence-other', retention=7)
        rel_path = f'jobs/{other.pk}/artifacts/20260101_000000-deadbeef/x.xlsx'
        abs_path = resolve_file_path(rel_path)
        os.makedirs(os.path.dirname(abs_path), exist_ok=True)
        with open(abs_path, 'wb') as handle:
            handle.write(b'other payload')
        artifact = Artifact.objects.create(
            owner=owner, kind='export_excel', display_name='x.xlsx',
            rel_path=rel_path, size_bytes=13)
        Artifact.objects.filter(pk=artifact.pk).update(
            created_at=timezone.now() - timedelta(days=20))

        summary = run_prune_personal(days=30)

        self.assertIn('用户 fence-owner：产物 0 条（留盘 1）/ 活动 0 行', summary)
        self.assertTrue(Artifact.objects.filter(pk=artifact.pk).exists())
        self.assertTrue(os.path.exists(abs_path), '越界路径被删了：围栏失效')
