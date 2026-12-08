"""个人/管理员活动与产物 API（spec 2026-12-08 §4，计划 Task 5）。

判据口径：

- 本人活动：``action`` 非法值 400 ``validation_error``；``days`` 默认 30、钳 1–30；
  按 ``day DESC, created_at DESC``，行含
  ``{id, action, subject_type, subject_name, datafile_id, day, created_at}``。
- 本人产物：只列自己的行；``page``/``page_size``（默认 50、钳 1–200）；``kind`` 非法 400；
  返回 ``{count, page, page_size, results}``，``results`` 直接复用
  ``services.artifact_payload``（文件缺失 ⇒ ``size_bytes=null``、``downloadable=false``）。
- 下载：本人 200；他人（非管理员）404 ``not_found``；管理员 200。路径必须落在
  ``MEDIA_ROOT/jobs/<owner_id>/`` 前缀内（带 ``os.sep`` 边界，``jobs/12`` 不得放行
  ``jobs/123``），否则 404 ``result_missing``；``../`` 穿越与绝对路径同样 404。
- 管理员四个端点走 ``FeaturePermission('user_management')``，普通用户一律 403；
  目标用户不存在 404；配额 PUT 只认非负整数或 null。
- 设置读取只读（缺行回默认 7 / None），PUT 配额是唯一写入口。

造盘一律用每个用例独立的临时 ``MEDIA_ROOT``（同 ``tests_artifact_endpoints`` 范式），
不碰本机真实数据目录。跑法：``python manage.py test apps.personal.tests_api``
"""

import os
import shutil
import tempfile
from datetime import timedelta

from django.contrib.auth import get_user_model
from django.test import override_settings
from django.utils import timezone
from rest_framework.test import APITestCase

from apps.accounts.models import UserSetting
from apps.personal.models import Artifact, FileActivity

User = get_user_model()

ACTIVITY_URL = '/api/v1/personal/activity/'
ARTIFACTS_URL = '/api/v1/personal/artifacts/'


def download_url(pk):
    return f'/api/v1/personal/artifacts/{pk}/download/'


def admin_url(user_id, leaf):
    return f'/api/v1/personal/admin/users/{user_id}/{leaf}/'


class _PersonalApiBase(APITestCase):
    """独立临时 MEDIA_ROOT + 三个真实账号（本人 / 他人 / 管理员）。"""

    def setUp(self):
        super().setUp()
        self.media_root = tempfile.mkdtemp(prefix='lqdp-personal-api-')
        self.addCleanup(shutil.rmtree, self.media_root, ignore_errors=True)
        override = override_settings(MEDIA_ROOT=self.media_root)
        override.enable()
        self.addCleanup(override.disable)

        self.user = User.objects.create_user(
            username='personal-api-owner', password='pw-owner')
        self.other = User.objects.create_user(
            username='personal-api-other', password='pw-other')
        self.admin = User.objects.create_user(
            username='personal-api-admin', password='pw-admin',
            role='administrator')
        self.client.force_authenticate(self.user)

    def _write_file(self, rel_path, content=b'payload'):
        """在临时 MEDIA_ROOT 下按 ``rel_path`` 造盘，返回绝对路径。"""
        abs_path = os.path.join(self.media_root, *rel_path.split('/'))
        os.makedirs(os.path.dirname(abs_path), exist_ok=True)
        with open(abs_path, 'wb') as handle:
            handle.write(content)
        return abs_path

    def _artifact(self, owner, rel_path, *, kind='export_excel',
                  display_name='out.xlsx', size_bytes=7):
        return Artifact.objects.create(
            owner=owner, kind=kind, display_name=display_name,
            rel_path=rel_path, size_bytes=size_bytes)


class MyActivityTests(_PersonalApiBase):
    """GET /api/v1/personal/activity/：action/days 过滤、排序、行形状、非法值。"""

    def test_my_activity_filters_by_action_and_days(self):
        today = timezone.localdate()
        recent = FileActivity.objects.create(
            user=self.user, action='analysis', subject_type='file',
            subject_key='1', subject_name='A.csv', day=today)
        FileActivity.objects.create(
            user=self.user, action='wafer', subject_type='file',
            subject_key='2', subject_name='B.csv', day=today)
        in_window = FileActivity.objects.create(
            user=self.user, action='analysis', subject_type='file',
            subject_key='3', subject_name='C.csv', day=today - timedelta(days=4))
        ten_days = FileActivity.objects.create(
            user=self.user, action='analysis', subject_type='file',
            subject_key='4', subject_name='D.csv', day=today - timedelta(days=10))
        FileActivity.objects.create(
            user=self.user, action='analysis', subject_type='file',
            subject_key='5', subject_name='E.csv', day=today - timedelta(days=40))
        # 他人的行绝不出现（含 days 窗口内、同名 action）。
        FileActivity.objects.create(
            user=self.other, action='analysis', subject_type='file',
            subject_key='9', subject_name='OTHER.csv', day=today)

        resp = self.client.get(ACTIVITY_URL, {'action': 'analysis', 'days': 5})
        self.assertEqual(200, resp.status_code, resp.data)
        body = resp.data
        self.assertFalse(body['truncated'])
        self.assertEqual([recent.id, in_window.id],
                         [row['id'] for row in body['results']])
        row = body['results'][0]
        self.assertEqual(
            {'id', 'action', 'subject_type', 'subject_name', 'datafile_id',
             'day', 'created_at'}, set(row))
        self.assertEqual('analysis', row['action'])
        self.assertEqual('file', row['subject_type'])
        self.assertEqual('A.csv', row['subject_name'])
        self.assertIsNone(row['datafile_id'])
        self.assertEqual(today.isoformat(), row['day'])
        self.assertTrue(row['created_at'])
        self.assertEqual(
            (today - timedelta(days=4)).isoformat(),
            body['results'][1]['day'])

        # days=0 钳到 1：只剩今天；days=999 钳到 30：40 天前的行被排除。
        resp = self.client.get(ACTIVITY_URL, {'action': 'analysis', 'days': 0})
        self.assertEqual([recent.id], [r['id'] for r in resp.data['results']])
        resp = self.client.get(ACTIVITY_URL, {'action': 'analysis', 'days': 999})
        self.assertEqual(
            [recent.id, in_window.id, ten_days.id],
            [r['id'] for r in resp.data['results']])

        # 非法 action：400 validation_error，不静默退化成「不过滤」。
        resp = self.client.get(ACTIVITY_URL, {'action': 'no_such_action'})
        self.assertEqual(400, resp.status_code)
        self.assertEqual('validation_error', resp.data['code'])


class MyArtifactsTests(_PersonalApiBase):
    """GET /api/v1/personal/artifacts/：owner 隔离、分页、kind 过滤与非法值。"""

    def test_my_artifacts_lists_own_only_and_pagination(self):
        rows = []
        for index, kind in enumerate(
                ('gage_report', 'export_excel', 'export_excel')):
            rel_path = f'jobs/{self.user.id}/artifacts/s{index}/a{index}.xlsx'
            self._write_file(rel_path, b'x%d' % index)
            rows.append(self._artifact(
                self.user, rel_path, kind=kind,
                display_name=f'a{index}.xlsx', size_bytes=2))
        self._artifact(self.other,
                       f'jobs/{self.other.id}/artifacts/s9/other.xlsx')

        resp = self.client.get(ARTIFACTS_URL, {'page': 1, 'page_size': 2})
        self.assertEqual(200, resp.status_code, resp.data)
        body = resp.data
        self.assertEqual(3, body['count'])
        self.assertEqual(1, body['page'])
        self.assertEqual(2, body['page_size'])
        self.assertEqual(
            [rows[2].id, rows[1].id], [r['id'] for r in body['results']])
        # 文件在盘：登记体积保留、可下载。
        self.assertEqual(2, body['results'][0]['size_bytes'])
        self.assertTrue(body['results'][0]['downloadable'])

        resp = self.client.get(ARTIFACTS_URL, {'page': 2, 'page_size': 2})
        self.assertEqual([rows[0].id], [r['id'] for r in resp.data['results']])
        resp = self.client.get(ARTIFACTS_URL, {'page': 9, 'page_size': 2})
        self.assertEqual([], resp.data['results'])
        # page_size=0 钳到 1；page=0 钳到 1（不 500、不越界）。
        resp = self.client.get(ARTIFACTS_URL, {'page': 0, 'page_size': 0})
        self.assertEqual(1, resp.data['page'])
        self.assertEqual(1, resp.data['page_size'])
        self.assertEqual(1, len(resp.data['results']))
        # page_size=999 钳到 200：不 400、不上报 999、行数照常返回。
        resp = self.client.get(ARTIFACTS_URL, {'page_size': 999})
        self.assertEqual(200, resp.status_code, resp.data)
        self.assertEqual(200, resp.data['page_size'])
        self.assertEqual(3, len(resp.data['results']))

        resp = self.client.get(ARTIFACTS_URL, {'kind': 'export_excel'})
        self.assertEqual(2, resp.data['count'])
        self.assertEqual(
            [rows[2].id, rows[1].id], [r['id'] for r in resp.data['results']])

        resp = self.client.get(ARTIFACTS_URL, {'kind': 'no_such_kind'})
        self.assertEqual(400, resp.status_code)
        self.assertEqual('validation_error', resp.data['code'])


class ArtifactDownloadTests(_PersonalApiBase):
    """下载围栏：本人/管理员 200，他人 404 not_found，越界 404 result_missing。"""

    def test_download_own_200_other_404_admin_200(self):
        content = b'own-bytes'
        rel_path = f'jobs/{self.user.id}/artifacts/20260101_000000-deadbeef/report.csv'
        self._write_file(rel_path, content)
        artifact = self._artifact(
            self.user, rel_path, display_name='report.csv',
            size_bytes=len(content))

        resp = self.client.get(download_url(artifact.pk))
        self.assertEqual(200, resp.status_code, getattr(resp, 'data', None))
        self.assertEqual(content, b''.join(resp.streaming_content))
        self.assertIn('attachment', resp['Content-Disposition'])
        self.assertIn('report.csv', resp['Content-Disposition'])
        resp.close()

        self.client.force_authenticate(self.other)
        resp = self.client.get(download_url(artifact.pk))
        self.assertEqual(404, resp.status_code)
        self.assertEqual('not_found', resp.data['code'])

        self.client.force_authenticate(self.admin)
        resp = self.client.get(download_url(artifact.pk))
        self.assertEqual(200, resp.status_code)
        self.assertEqual(content, b''.join(resp.streaming_content))
        resp.close()

        resp = self.client.get(download_url(artifact.pk + 999))
        self.assertEqual(404, resp.status_code)
        self.assertEqual('not_found', resp.data['code'])

    def test_download_path_escape_404(self):
        # 相对路径穿越：解析后落在 MEDIA_ROOT 之外，围栏必须拒。
        escape = self._artifact(self.user, '../data/x.csv',
                                display_name='x.csv')
        resp = self.client.get(download_url(escape.pk))
        self.assertEqual(404, resp.status_code)
        self.assertEqual('result_missing', resp.data['code'])

        # 绝对路径行：即便文件真实存在，也必须在 jobs/<owner_id>/ 前缀之外 ⇒ 拒。
        outside = tempfile.mkdtemp(prefix='lqdp-personal-api-abs-')
        self.addCleanup(shutil.rmtree, outside, ignore_errors=True)
        abs_path = os.path.join(outside, 'x.csv')
        with open(abs_path, 'wb') as handle:
            handle.write(b'outside')
        absolute = self._artifact(self.user, abs_path, display_name='x.csv')
        resp = self.client.get(download_url(absolute.pk))
        self.assertEqual(404, resp.status_code)
        self.assertEqual('result_missing', resp.data['code'])

    def test_download_prefix_boundary_404(self):
        # 前缀边界：owner id=12 的围栏不得放行 jobs/123/（同前缀的兄弟目录）。
        owner12 = User.objects.create_user(
            username='personal-api-owner12', password='pw', pk=12)
        leak_rel = 'jobs/123/leak.csv'
        self._write_file(leak_rel, b'leaked')
        leak = self._artifact(owner12, leak_rel, display_name='leak.csv')

        ok_rel = 'jobs/12/ok.csv'
        self._write_file(ok_rel, b'ok-bytes')
        ok = self._artifact(owner12, ok_rel, display_name='ok.csv')

        self.client.force_authenticate(owner12)
        resp = self.client.get(download_url(leak.pk))
        self.assertEqual(404, resp.status_code)
        self.assertEqual('result_missing', resp.data['code'])
        # 阳性对照：同一 owner 的真目录必须仍可下载（证明拦的是边界不是全部）。
        resp = self.client.get(download_url(ok.pk))
        self.assertEqual(200, resp.status_code)
        self.assertEqual(b'ok-bytes', b''.join(resp.streaming_content))
        resp.close()

    def test_download_missing_file_payload_and_404(self):
        # 文件被清理后：列表可下载性为 false，下载 404 result_missing。
        artifact = self._artifact(
            self.user, f'jobs/{self.user.id}/artifacts/gone/gone.csv')
        resp = self.client.get(ARTIFACTS_URL)
        row = resp.data['results'][0]
        self.assertIsNone(row['size_bytes'])
        self.assertFalse(row['downloadable'])
        resp = self.client.get(download_url(artifact.pk))
        self.assertEqual(404, resp.status_code)
        self.assertEqual('result_missing', resp.data['code'])


class AdminApiTests(_PersonalApiBase):
    """管理员四端点：功能门禁、目标用户 404、配额写入口、摘要只读取值。"""

    def test_admin_endpoints_require_feature(self):
        target_id = self.other.id
        for leaf in ('activity', 'artifacts', 'summary'):
            resp = self.client.get(admin_url(target_id, leaf))
            self.assertEqual(403, resp.status_code, leaf)
            self.assertEqual('forbidden', resp.data['code'])
        resp = self.client.put(admin_url(target_id, 'quota'),
                               {'storage_quota_bytes': 1}, format='json')
        self.assertEqual(403, resp.status_code)
        self.assertEqual('forbidden', resp.data['code'])

    def test_quota_put_persists_and_validates(self):
        self.client.force_authenticate(self.admin)
        url = admin_url(self.other.id, 'quota')

        resp = self.client.put(url, {'storage_quota_bytes': 4096}, format='json')
        self.assertEqual(200, resp.status_code, resp.data)
        self.assertEqual(4096, resp.data['storage_quota_bytes'])
        self.assertEqual(
            4096, UserSetting.objects.get(user=self.other).storage_quota_bytes)

        for bad in (-1, 'abc', 1.5, True, None):
            payload = {} if bad is None else {'storage_quota_bytes': bad}
            resp = self.client.put(url, payload, format='json')
            self.assertEqual(400, resp.status_code, (bad, resp.data))
            self.assertEqual('validation_error', resp.data['code'])
            self.assertEqual(
                4096,
                UserSetting.objects.get(user=self.other).storage_quota_bytes)

        resp = self.client.put(url, {'storage_quota_bytes': None}, format='json')
        self.assertEqual(200, resp.status_code)
        self.assertIsNone(resp.data['storage_quota_bytes'])
        self.assertIsNone(
            UserSetting.objects.get(user=self.other).storage_quota_bytes)

        resp = self.client.put(admin_url(self.other.id + 999999, 'quota'),
                               {'storage_quota_bytes': 1}, format='json')
        self.assertEqual(404, resp.status_code)
        self.assertEqual('not_found', resp.data['code'])

    def test_summary_includes_usage_and_settings(self):
        self.other.display_name = '目标用户'
        self.other.save(update_fields=['display_name'])
        self.client.force_authenticate(self.admin)
        url = admin_url(self.other.id, 'summary')

        resp = self.client.get(url)
        self.assertEqual(200, resp.status_code, resp.data)
        body = resp.data
        self.assertEqual(self.other.username, body['username'])
        self.assertEqual('目标用户', body['display_name'])
        self.assertIsInstance(body['usage'], dict)
        self.assertIn('total_bytes', body['usage'])
        # 缺 settings 行：只读通路回默认，不建行。
        self.assertEqual(7, body['artifact_retention_days'])
        self.assertIsNone(body['storage_quota_bytes'])
        self.assertFalse(
            UserSetting.objects.filter(user=self.other).exists())

        UserSetting.objects.create(
            user=self.other, artifact_retention_days=30,
            storage_quota_bytes=1024)
        resp = self.client.get(url)
        self.assertEqual(30, resp.data['artifact_retention_days'])
        self.assertEqual(1024, resp.data['storage_quota_bytes'])

    def test_admin_reads_target_user_activity_not_own(self):
        """admin 活动必须读目标用户：误读 request.user 或空列表都应转红。"""
        today = timezone.localdate()
        target_recent = FileActivity.objects.create(
            user=self.other, action='analysis', subject_type='file',
            subject_key='target-1', subject_name='TARGET-A.csv', day=today)
        target_older = FileActivity.objects.create(
            user=self.other, action='wafer', subject_type='file',
            subject_key='target-2', subject_name='TARGET-B.csv',
            day=today - timedelta(days=2))
        # 管理员自己的行：日期与 subject 都能和目标用户区分开，视图若误用
        # request.user 就会拿到这两条。
        admin_today = FileActivity.objects.create(
            user=self.admin, action='spc', subject_type='file',
            subject_key='admin-1', subject_name='ADMIN-A.csv', day=today)
        admin_yesterday = FileActivity.objects.create(
            user=self.admin, action='weight', subject_type='batch',
            subject_key='admin-2', subject_name='ADMIN-B.batch',
            day=today - timedelta(days=1))

        self.client.force_authenticate(self.admin)
        resp = self.client.get(admin_url(self.other.id, 'activity'))
        self.assertEqual(200, resp.status_code, resp.data)
        rows = resp.data['results']
        ids = [row['id'] for row in rows]
        # 目标用户两条（day DESC），且不含管理员自己的任何一行。
        self.assertEqual([target_recent.id, target_older.id], ids)
        self.assertEqual({'TARGET-A.csv', 'TARGET-B.csv'},
                         {row['subject_name'] for row in rows})
        self.assertNotIn(admin_today.id, ids)
        self.assertNotIn(admin_yesterday.id, ids)

        # 阳性对照：目标换成管理员自己时拿到的正是那两条（证明不是常量空表）。
        resp = self.client.get(admin_url(self.admin.id, 'activity'))
        self.assertEqual([admin_today.id, admin_yesterday.id],
                         [row['id'] for row in resp.data['results']])

    def test_admin_reads_target_user_artifacts_not_own(self):
        """admin 产物列表的 count/结果均为目标用户，且文件在盘 ⇒ 可下载。"""
        target_content = b'target-bytes'
        target_rel = (f'jobs/{self.other.id}/artifacts/'
                      '20260101_000000-aaaaaaaa/target.xlsx')
        self._write_file(target_rel, target_content)
        target = self._artifact(
            self.other, target_rel, display_name='target.xlsx',
            size_bytes=len(target_content))
        own_rel = (f'jobs/{self.admin.id}/artifacts/'
                   '20260101_000000-bbbbbbbb/admin.xlsx')
        self._write_file(own_rel, b'admin-bytes')
        own = self._artifact(self.admin, own_rel, display_name='admin.xlsx')

        self.client.force_authenticate(self.admin)
        resp = self.client.get(admin_url(self.other.id, 'artifacts'))
        self.assertEqual(200, resp.status_code, resp.data)
        body = resp.data
        self.assertEqual(1, body['count'])
        ids = [row['id'] for row in body['results']]
        self.assertEqual([target.id], ids)
        self.assertNotIn(own.id, ids)
        row = body['results'][0]
        self.assertEqual('target.xlsx', row['display_name'])
        self.assertEqual(len(target_content), row['size_bytes'])
        self.assertTrue(row['downloadable'])

    def test_admin_download_target_user_artifact_200(self):
        """下载矩阵目标侧：管理员下载他人产物 200 且字节一致。"""
        content = b'admin-download-bytes'
        rel_path = (f'jobs/{self.other.id}/artifacts/'
                    '20260102_000000-cccccccc/target.csv')
        self._write_file(rel_path, content)
        artifact = self._artifact(
            self.other, rel_path, display_name='target.csv',
            size_bytes=len(content))

        self.client.force_authenticate(self.admin)
        resp = self.client.get(download_url(artifact.pk))
        self.assertEqual(200, resp.status_code, getattr(resp, 'data', None))
        self.assertEqual(content, b''.join(resp.streaming_content))
        self.assertIn('attachment', resp['Content-Disposition'])
        self.assertIn('target.csv', resp['Content-Disposition'])
        resp.close()
