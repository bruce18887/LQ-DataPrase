"""个人中心模型（T1）：活动去重、产物约束、保留期设置字段。

判据口径来自 spec 2026-12-08-personal-center-and-wafer-overview-design.md §2：

- 活动按 ``(user, day, action, subject_type, subject_key)`` 去重；命中后
  ``subject_name`` 变了只更新这一列（仍是一行）。
- 产物 ``rel_path`` 唯一；``job`` 一对一级联删行；``datafile`` 删除置 NULL。
- ``UserSetting.artifact_retention_days`` 合法区间 1–30；
  ``storage_quota_bytes`` 进读形但不由普通设置写。

跑法：``python manage.py test apps.personal.tests_models``
"""

from django.db import IntegrityError, transaction
from django.test import TestCase
from django.utils import timezone

from apps.accounts.models import User, UserSetting
from apps.accounts.serializers import UserSettingSerializer
from apps.datafiles.models import DataFile
from apps.jobs.models import Job
from apps.personal.models import ACTION_CHOICES, Artifact, FileActivity


def make_datafile(user, filename='sample.csv'):
    return DataFile.objects.create(
        owner=user,
        filename=filename,
        file_path=f'data/{user.pk}/{filename}',
        file_size=128,
        format_type='CTA8290D',
    )


class ActivityDedupeTests(TestCase):
    """一天一条：同一 (user, day, action, subject_type, subject_key) 只留一行。"""

    def setUp(self):
        self.user = User.objects.create_user(
            username='dedupe-user', password='strong-pass-123',
        )
        self.datafile = make_datafile(self.user)
        self.day = timezone.localdate()

    def touch(self, subject_name, action='analysis'):
        """spec §2 写作路径：get_or_create；命中且名字变了只更新该列。"""
        row, created = FileActivity.objects.get_or_create(
            user=self.user,
            day=self.day,
            action=action,
            subject_type='file',
            subject_key=str(self.datafile.pk),
            defaults={'subject_name': subject_name, 'datafile': self.datafile},
        )
        if not created and row.subject_name != subject_name:
            row.subject_name = subject_name
            row.save(update_fields=['subject_name'])
        return row, created

    def test_same_day_same_action_same_file_is_one_row(self):
        first, created_first = self.touch('old-name.csv')
        self.assertTrue(created_first)

        second, created_second = self.touch('new-name.csv')
        self.assertFalse(created_second)
        self.assertEqual(second.pk, first.pk)
        self.assertEqual(FileActivity.objects.count(), 1)

        second.refresh_from_db()
        self.assertEqual(second.subject_name, 'new-name.csv')

    def test_duplicate_row_is_rejected_by_unique_constraint(self):
        """去重键必须落成数据库约束：并发写撞键由 DB 兜底（spec §2）。"""
        self.touch('first.csv')
        with self.assertRaises(IntegrityError):
            with transaction.atomic():
                FileActivity.objects.create(
                    user=self.user,
                    day=self.day,
                    action='analysis',
                    subject_type='file',
                    subject_key=str(self.datafile.pk),
                    subject_name='raced.csv',
                )

    def test_different_action_on_same_file_is_separate_row(self):
        self.touch('one.csv', action='analysis')
        self.touch('one.csv', action='wafer')
        self.assertEqual(FileActivity.objects.count(), 2)

    def test_datafile_delete_keeps_row_with_null(self):
        row, _ = self.touch('kept.csv')
        self.datafile.delete()
        row.refresh_from_db()
        self.assertIsNone(row.datafile_id)
        self.assertEqual(row.subject_name, 'kept.csv')

    def test_action_choices_vocabulary(self):
        """七类动作是 T2 挂钩映射与前端标签的共同词表。"""
        self.assertEqual(
            [key for key, _ in ACTION_CHOICES],
            ['view_data', 'analysis', 'wafer', 'spc', 'correlation', 'batch', 'weight'],
        )


class ArtifactTests(TestCase):
    """产物登记：作业回链级联、rel_path 唯一、同步导出可无作业。"""

    def setUp(self):
        self.user = User.objects.create_user(
            username='artifact-user', password='strong-pass-123',
        )
        self.job = Job.objects.create(owner=self.user, kind='export_excel')

    def make_artifact(self, **overrides):
        values = {
            'owner': self.user,
            'kind': 'export_excel',
            'display_name': 'result.xlsx',
            'rel_path': f'jobs/{self.user.pk}/artifacts/1/result.xlsx',
            'size_bytes': 42,
        }
        values.update(overrides)
        return Artifact.objects.create(**values)

    def test_job_cascade_deletes_artifact(self):
        artifact = self.make_artifact(job=self.job)
        self.job.delete()
        self.assertFalse(Artifact.objects.filter(pk=artifact.pk).exists())

    def test_rel_path_is_unique(self):
        self.make_artifact()
        with self.assertRaises(IntegrityError):
            with transaction.atomic():
                self.make_artifact(display_name='copy.xlsx')

    def test_job_link_is_optional(self):
        """同步导出没有作业行：job 留空也要能登记。"""
        artifact = self.make_artifact(kind='gage_report', job=None)
        self.assertIsNone(artifact.job_id)

    def test_kinds_vocabulary(self):
        kinds = [key for key, _ in Artifact.KINDS]
        self.assertEqual(
            kinds,
            [
                'export_excel', 'export_batch_charts', 'export_html_report',
                'export_wafer_maps', 'sftp_download',
                'gage_report', 'buyoff_report', 'batch_report_html',
                'batch_report_excel', 'weight_export', 'correlation_export',
            ],
        )
        self.assertEqual(len(kinds), len(set(kinds)))


class RetentionSettingTests(TestCase):
    """保留期 1–30 钳位；共享配额只读。"""

    def setUp(self):
        self.user = User.objects.create_user(
            username='retention-user', password='strong-pass-123',
        )
        self.setting = UserSetting.objects.create(user=self.user)

    def serialize(self, data):
        return UserSettingSerializer(self.setting, data=data, partial=True)

    def test_clamped_to_1_30(self):
        for value in (1, 30):
            serializer = self.serialize({'artifact_retention_days': value})
            self.assertTrue(serializer.is_valid(), serializer.errors)
            serializer.save()
            self.setting.refresh_from_db()
            self.assertEqual(self.setting.artifact_retention_days, value)

        for value in (0, 31):
            serializer = self.serialize({'artifact_retention_days': value})
            self.assertFalse(serializer.is_valid())
            self.assertIn('artifact_retention_days', serializer.errors)

    def test_default_retention_is_seven_days(self):
        self.assertEqual(self.setting.artifact_retention_days, 7)

    def test_storage_quota_bytes_is_read_only(self):
        serializer = self.serialize({'storage_quota_bytes': 1024})
        self.assertTrue(serializer.is_valid(), serializer.errors)
        serializer.save()
        self.setting.refresh_from_db()
        self.assertIsNone(self.setting.storage_quota_bytes)

        read = UserSettingSerializer(self.setting).data
        self.assertIn('storage_quota_bytes', read)
        self.assertIsNone(read['storage_quota_bytes'])
