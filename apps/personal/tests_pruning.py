"""T7 · 保留期清理的**判据层**（`apps/personal/pruning.py`）。

钉住 spec 2026-12-08 §5 的保留期口径（计划 Task 7）：

* 每用户有效保留期 = ``min(UserSetting.artifact_retention_days（默认 7，钳 1–30）, cap_days)``；
  ``cap_days`` 是运维给的**全局上限**（``--days``），可以为 0（测试/运维全清）。
* ``prune_user`` 只清**同步产物**（``job__isnull=True``）+ 已过保留期的活动行；
  作业类产物行由 ``prune_jobs`` 自己的行索引负责，这里一行都不许碰。
* 文件删不掉（``OSError``）⇒ **行保留**并计入 ``kept``（照 ``prune_jobs`` 的 KEPT 语义：
  行是路径的唯一索引，行一没就再没有东西能推出那个文件）；文件本就不在 ⇒ 行照删。
* ``maybe_lazy_sweep`` 进程内按「用户 + 本地日期」去重：同一天重复请求只扫一次；
  失败也要记日期（否则每个请求都会重试同一件失败的事）。

视图接线（本人 activity/artifacts GET 触发、管理员跨用户读取不触发）与「空壳
``<stamp>-<uuid8>`` 目录删掉、``artifacts_root`` 本身留下」各有一组用例在文件尾
（评审 B-2 / B-4 补的判据）。

命令层（``prune_personal`` 与 ``prune_jobs`` 的 per-owner 选行）在
``apps/personal/tests_pruning_command.py``；这里只测函数层。

跑法：``python manage.py test apps.personal.tests_pruning``
"""

import os
import shutil
import tempfile
import uuid
from datetime import date, timedelta
from unittest import mock

from django.contrib.auth import get_user_model
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APITestCase

from apps.accounts.models import UserSetting
from apps.datafiles.utils import resolve_file_path
from apps.jobs.models import Job
from apps.personal import pruning
from apps.personal.models import Artifact, FileActivity
from apps.personal.services import artifacts_root

User = get_user_model()


class PruneCaseMixin:
    """每个用例一个临时 MEDIA_ROOT；产物按 ``services.persist_artifact`` 的布局手造。

    `_artifact` 直接拼 ``jobs/<owner>/artifacts/<stamp>-<uuid>/<name>`` 并用
    ``Artifact.objects.create`` 登记，再回写 ``created_at``（``auto_now_add`` 不认入参）：
    被测函数只读行与盘，不经过导出服务，用例也就不把 ``persist_artifact`` 的失败面
    混进保留期判据里。
    """

    def setUp(self):
        super().setUp()
        self.media = tempfile.mkdtemp(prefix='lqdp-personal-prune-')
        override = override_settings(MEDIA_ROOT=self.media)
        override.enable()
        self.addCleanup(override.disable)
        self.addCleanup(shutil.rmtree, self.media, True)
        pruning._sweep_state.clear()
        self.addCleanup(pruning._sweep_state.clear)

    def _user(self, name, retention=None):
        user = User.objects.create_user(username=name, password='x-prune-12345678')
        if retention is not None:
            UserSetting.objects.create(user=user, artifact_retention_days=retention)
        return user

    def _artifact(self, owner, days_old, name='out.xlsx'):
        """造一条**同步**产物（``job`` 为空）：盘上文件 + 行，``created_at`` 回拨。"""
        rel_path = (f'jobs/{owner.pk}/artifacts/'
                    f'20260101_000000-{uuid.uuid4().hex[:8]}/{name}')
        abs_path = resolve_file_path(rel_path)
        os.makedirs(os.path.dirname(abs_path), exist_ok=True)
        with open(abs_path, 'wb') as handle:
            handle.write(b'payload')
        artifact = Artifact.objects.create(
            owner=owner, kind='export_excel', display_name=name,
            rel_path=rel_path, size_bytes=len(b'payload'))
        Artifact.objects.filter(pk=artifact.pk).update(
            created_at=timezone.now() - timedelta(days=days_old))
        artifact.refresh_from_db()
        return artifact, abs_path

    def _activity(self, owner, days_old, key='1'):
        return FileActivity.objects.create(
            user=owner, action='analysis', subject_type='file',
            subject_key=key, subject_name=f'subject-{key}.csv',
            day=timezone.localdate() - timedelta(days=days_old))


class EffectiveRetentionTests(PruneCaseMixin, TestCase):
    def test_default_is_seven_and_clamped_to_one_through_thirty(self):
        user = self._user('retention-default')          # 没有 UserSetting 行
        self.assertEqual(pruning.effective_retention_days(user, 30), 7)
        UserSetting.objects.create(user=user, artifact_retention_days=1)
        self.assertEqual(pruning.effective_retention_days(user, 30), 1)
        UserSetting.objects.filter(user=user).update(artifact_retention_days=30)
        user.refresh_from_db()
        self.assertEqual(pruning.effective_retention_days(user, 90), 30,
                         '用户设置超过 30 必须被钳住')


class PruneUserRetentionTests(PruneCaseMixin, TestCase):
    def test_per_user_retention_a7_b30(self):
        """同一批 20 天前的产物：A(7) 删、B(30) 留；活动行同一口径。"""
        user_a = self._user('retention-a', retention=7)
        user_b = self._user('retention-b', retention=30)
        artifact_a, path_a = self._artifact(user_a, days_old=20)
        artifact_b, path_b = self._artifact(user_b, days_old=20)
        activity_a = self._activity(user_a, days_old=20, key='a')
        activity_b = self._activity(user_b, days_old=20, key='b')

        stats_a = pruning.prune_user(user_a, 30)
        stats_b = pruning.prune_user(user_b, 30)

        self.assertEqual(stats_a, {'artifacts': 1, 'kept': 0, 'activities': 1})
        self.assertEqual(stats_b, {'artifacts': 0, 'kept': 0, 'activities': 0})
        self.assertFalse(Artifact.objects.filter(pk=artifact_a.pk).exists())
        self.assertFalse(os.path.exists(path_a), '产物行删了文件却留在盘上')
        self.assertFalse(FileActivity.objects.filter(pk=activity_a.pk).exists())
        self.assertTrue(Artifact.objects.filter(pk=artifact_b.pk).exists())
        self.assertTrue(os.path.exists(path_b), 'B 设了 30 天，20 天前的产物不该被删')
        self.assertTrue(FileActivity.objects.filter(pk=activity_b.pk).exists())

    def test_cap_days_compresses_user_setting(self):
        """``--days=10`` 是全局上限：B(30) 的 20 天前产物按 10 删。"""
        user_b = self._user('retention-b10', retention=30)
        artifact, path = self._artifact(user_b, days_old=20)
        self.assertEqual(pruning.effective_retention_days(user_b, 10), 10)
        stats = pruning.prune_user(user_b, 10)
        self.assertEqual(stats['artifacts'], 1)
        self.assertFalse(Artifact.objects.filter(pk=artifact.pk).exists())
        self.assertFalse(os.path.exists(path))

    def test_cap_days_zero_clears_synchronous_artifacts(self):
        """``cap_days=0`` 合法：运维/测试全清（行是今天写的也删）。"""
        user = self._user('retention-zero', retention=7)
        artifact, _path = self._artifact(user, days_old=0)
        stats = pruning.prune_user(user, 0)
        self.assertEqual(stats['artifacts'], 1)
        self.assertFalse(Artifact.objects.filter(pk=artifact.pk).exists())


class ActivityDayBoundaryTests(PruneCaseMixin, TestCase):
    def test_activity_day_boundary(self):
        """第 7 天留、第 8 天删（按 ``localdate``，与活动列表的 day 口径同源）。"""
        user = self._user('activity-boundary', retention=7)
        keep = self._activity(user, days_old=7, key='keep')
        drop = self._activity(user, days_old=8, key='drop')
        stats = pruning.prune_user(user, 30)
        self.assertEqual(stats['activities'], 1)
        self.assertTrue(FileActivity.objects.filter(pk=keep.pk).exists())
        self.assertFalse(FileActivity.objects.filter(pk=drop.pk).exists())


class JobLinkedArtifactTests(PruneCaseMixin, TestCase):
    def test_job_linked_artifact_not_touched_by_prune_personal(self):
        """作业类产物行（``job`` 非空）归 ``prune_jobs`` 的行索引管，这里一行都不碰。"""
        user = self._user('job-linked', retention=7)
        job = Job.objects.create(owner=user, kind='export_excel', status='done',
                                 finished_at=timezone.now())
        rel_path = f'jobs/{user.pk}/{job.pk}/export.xlsx'
        abs_path = resolve_file_path(rel_path)
        os.makedirs(os.path.dirname(abs_path), exist_ok=True)
        with open(abs_path, 'wb') as handle:
            handle.write(b'job payload')
        artifact = Artifact.objects.create(
            owner=user, kind='export_excel', display_name='export.xlsx',
            rel_path=rel_path, size_bytes=11, job=job)
        Artifact.objects.filter(pk=artifact.pk).update(
            created_at=timezone.now() - timedelta(days=60))

        stats = pruning.prune_user(user, 30)

        self.assertEqual(stats['artifacts'], 0)
        self.assertTrue(Artifact.objects.filter(pk=artifact.pk).exists())
        self.assertTrue(os.path.exists(abs_path), '作业产物的文件被 prune_personal 删了')


class KeptOnRemovalFailureTests(PruneCaseMixin, TestCase):
    def test_kept_when_file_removal_fails(self):
        """``os.remove`` 抛 ``OSError`` ⇒ 行保留、计入 ``kept``、下一轮再试。"""
        user = self._user('kept-failure', retention=7)
        artifact, path = self._artifact(user, days_old=20)
        with mock.patch.object(pruning.os, 'remove', side_effect=OSError('busy')):
            stats = pruning.prune_user(user, 30)
        self.assertEqual(stats, {'artifacts': 0, 'kept': 1, 'activities': 0})
        self.assertTrue(Artifact.objects.filter(pk=artifact.pk).exists(),
                        '文件没删掉却把行删了 ⇒ 那个文件从此无人索引（prune_jobs 的 KEPT 语义）')
        self.assertTrue(os.path.exists(path))

    def test_next_round_deletes_the_kept_row_once_the_file_is_gone(self):
        """留行的意义：下一轮文件不在了 ⇒ 行照删（文件缺失不等于失败）。"""
        user = self._user('kept-then-gone', retention=7)
        artifact, path = self._artifact(user, days_old=20)
        os.remove(path)                                  # 模拟外部先把文件清掉
        stats = pruning.prune_user(user, 30)
        self.assertEqual(stats, {'artifacts': 1, 'kept': 0, 'activities': 0})
        self.assertFalse(Artifact.objects.filter(pk=artifact.pk).exists())


class PruneAllTests(PruneCaseMixin, TestCase):
    def test_prune_all_covers_artifact_owners_and_activity_only_users(self):
        """目标集合 = 产物 owner ∪ 活动行 user：只有活动的用户也要被清到。"""
        owner = self._user('all-owner', retention=7)
        activity_only = self._user('all-activity-only')
        self._artifact(owner, days_old=20)
        self._activity(activity_only, days_old=20, key='only')

        rows = pruning.prune_all(30)
        by_name = {row['username']: row for row in rows}
        self.assertEqual(set(by_name), {'all-owner', 'all-activity-only'})
        self.assertEqual(by_name['all-owner']['artifacts'], 1)
        self.assertEqual(by_name['all-activity-only']['activities'], 1)
        self.assertEqual(FileActivity.objects.filter(user=activity_only).count(), 0)


class LazySweepTests(PruneCaseMixin, TestCase):
    EMPTY = {'artifacts': 0, 'kept': 0, 'activities': 0}

    def test_lazy_sweep_once_per_day(self):
        user = self._user('lazy-sweep', retention=7)
        with mock.patch.object(pruning, 'prune_user',
                               return_value=self.EMPTY) as probe, \
                mock.patch.object(pruning, 'timezone') as fake_tz:
            fake_tz.localdate.return_value = date(2026, 12, 9)
            pruning.maybe_lazy_sweep(user)
            pruning.maybe_lazy_sweep(user)
            self.assertEqual(probe.call_count, 1, '同一天第二次请求又扫了一遍')
            # 惰性路径必须用短锁窗口（评审 B-5）：备份持锁时 GET 不能挂 30 秒。
            probe.assert_called_with(user, 30, lock_timeout=2.0)
            fake_tz.localdate.return_value = date(2026, 12, 10)
            pruning.maybe_lazy_sweep(user)
            self.assertEqual(probe.call_count, 2, '跨天后的第一次请求必须再扫')

    def test_failed_sweep_still_marks_the_day(self):
        """失败也只记一次：否则每个请求都重试同一件失败的事（请求风暴）。"""
        user = self._user('lazy-sweep-fail', retention=7)
        with mock.patch.object(pruning, 'prune_user',
                               side_effect=RuntimeError('boom')) as probe, \
                mock.patch.object(pruning, 'timezone') as fake_tz:
            fake_tz.localdate.return_value = date(2026, 12, 9)
            self.assertIsNone(pruning.maybe_lazy_sweep(user))
            self.assertIsNone(pruning.maybe_lazy_sweep(user))
            self.assertEqual(probe.call_count, 1, '失败后同一天不应重试')


class EmptyDirectoryCleanupTests(PruneCaseMixin, TestCase):
    """空壳目录回收（评审 B-4）：stamped 子目录删掉，``artifacts_root`` 本身永不删。

    根目录留着是因为并发的 ``services.persist_artifact`` 会往
    ``jobs/<owner>/artifacts/<stamp>/`` 里 ``makedirs``：把根一起 rmdir 掉，那一发
    导出就可能撞上「父目录刚被删」的窄窗口，产物静默丢失。
    """

    def test_empty_stamp_dirs_removed_but_artifacts_root_kept(self):
        user = self._user('rmdir-root', retention=7)
        _artifact, path = self._artifact(user, days_old=20)
        stamp_dir = os.path.dirname(path)
        root = artifacts_root(user.pk)
        self.assertTrue(os.path.isdir(stamp_dir), '前置：stamped 子目录应已建好')

        stats = pruning.prune_user(user, 30)

        self.assertEqual(stats, {'artifacts': 1, 'kept': 0, 'activities': 0})
        self.assertFalse(os.path.exists(stamp_dir),
                         '删完最后一个产物后空壳 stamped 目录应被 rmdir')
        self.assertTrue(
            os.path.isdir(root),
            'artifacts_root 被一起删了：并发 persist_artifact 的 makedirs 会踩空')


class LazySweepHookTests(PruneCaseMixin, APITestCase):
    """本人 GET 入口的惰性清理挂钩（评审 B-2）：只对本人触发、一天恰一次。

    函数层去重由 ``LazySweepTests`` 钉住；这里钉的是**视图接线**：本人
    activity/artifacts 各 GET 一次 ⇒ ``prune_user`` 恰好 1 次；管理员跨用户读取
    ⇒ 0 次（不能在别人的浏览里删别人的文件）。
    """

    ACTIVITY_URL = '/api/v1/personal/activity/'
    ARTIFACTS_URL = '/api/v1/personal/artifacts/'

    EMPTY = {'artifacts': 0, 'kept': 0, 'activities': 0}

    def _admin_url(self, user_id, leaf):
        return f'/api/v1/personal/admin/users/{user_id}/{leaf}/'

    def test_self_get_triggers_lazy_sweep_once(self):
        user = self._user('lazy-hook-self')
        self.client.force_authenticate(user)
        with mock.patch.object(pruning, 'prune_user',
                               return_value=self.EMPTY) as probe:
            self.assertEqual(200, self.client.get(self.ACTIVITY_URL).status_code)
            self.assertEqual(200, self.client.get(self.ARTIFACTS_URL).status_code)
            self.assertEqual(
                probe.call_count, 1, '本人两个入口同一天各 GET 一次，只应扫一遍')
            # 同一天再 GET 不增（模块级 (user, localdate) 去重）。
            self.assertEqual(200, self.client.get(self.ACTIVITY_URL).status_code)
            self.assertEqual(probe.call_count, 1, '同一天重复读取又扫了一遍')

    def test_admin_cross_user_get_does_not_trigger_sweep(self):
        target = self._user('lazy-hook-target')
        admin = User.objects.create_user(
            username='lazy-hook-admin', password='x-prune-12345678',
            role='administrator')
        self.client.force_authenticate(admin)
        with mock.patch.object(pruning, 'prune_user',
                               return_value=self.EMPTY) as probe:
            self.assertEqual(
                200,
                self.client.get(self._admin_url(target.pk, 'activity')).status_code)
            self.assertEqual(
                200,
                self.client.get(self._admin_url(target.pk, 'artifacts')).status_code)
        self.assertEqual(probe.call_count, 0,
                         '管理员跨用户读取不得替别人清文件')
