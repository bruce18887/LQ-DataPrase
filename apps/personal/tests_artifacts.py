"""个人中心产物落盘（T3）：服务层 + gage 导出接入 + 失败降级。

判据口径（spec 2026-12-08-personal-center-and-wafer-overview-design.md §4、计划 Task 3）：

- ``persist_artifact`` 成功 = 文件在盘（内容逐字节一致）+ ``Artifact`` 行
  （``rel_path`` 相对 ``MEDIA_ROOT``、``size_bytes = os.path.getsize``、
  ``display_name`` = 文件名）；staging 的 ``.part`` 不得留在盘上。
- 落盘路径固定 ``jobs/<owner_id>/artifacts/<YYYYmmdd_HHMMSS>-<uuid8>/<filename>``
  ⇒ 同名文件两次导出天然不同 ``rel_path``（唯一键不靠去重撞库）。
- 文件名按「单段字节」截断到 ≤250 字节（POSIX 上限 255 字节，留 ``.part`` 余量），
  扩展名完整保留、截断处不撕裂多字节字符；``display_name`` 同值且仍在 255 字符列宽内。
- 任一步失败（本文件用 mock ``os.replace`` 抛 ``OSError`` 代表）⇒ 返回 ``None``、
  不写行、``apps.personal.services`` 记 warning；端点响应照常 200（回退内存流）——
  「导出不得因产物层失败而失败」是 spec §4 的降级承诺，负向判据与正向同等承重。
- ``artifact_payload``：文件丢了 ⇒ ``size_bytes=None`` / ``downloadable=False``
  （列表口径见 spec §4，不把登记值当成「现在还能下」）。

跑法：``python manage.py test apps.personal.tests_artifacts``
"""

import os
import shutil
import tempfile
from unittest import mock

from django.contrib.auth import get_user_model
from django.test import TestCase, override_settings
from rest_framework.test import APITestCase

from apps.datafiles.models import DataFile
from apps.personal.models import Artifact
from apps.personal.services import artifact_payload, artifacts_root, persist_artifact

User = get_user_model()

# CI 夹具（与 apps/gage/tests.py 同源、同口径）：随仓库走的虚拟化副本，
# 真实 Data/SampleData 不入库，见 scripts/make_gage_ci_fixture.py。
GAGE_S1_PATH = os.path.join(
    os.path.dirname(__file__), '..', '..', 'test', 'fixtures', 'gage', 'gage_m_S1.csv')


class MediaRootIsolationMixin:
    """每个用例一个临时 MEDIA_ROOT：产物写入绝不能落到本机真实数据目录。"""

    def setUp(self):
        super().setUp()
        self.media_root = tempfile.mkdtemp(prefix='lqdp-personal-artifacts-')
        self.addCleanup(shutil.rmtree, self.media_root, ignore_errors=True)
        override = override_settings(MEDIA_ROOT=self.media_root)
        override.enable()
        self.addCleanup(override.disable)

    def _disk_path(self, artifact):
        return os.path.join(self.media_root, artifact.rel_path)

    def _disk_files(self):
        found = []
        for root, _dirs, files in os.walk(self.media_root):
            found.extend(os.path.join(root, name) for name in files)
        return found


class PersistArtifactTests(MediaRootIsolationMixin, TestCase):
    def setUp(self):
        super().setUp()
        self.user = User.objects.create_user(username='artifact-owner', password='pw')

    def test_persist_writes_file_and_row(self):
        content = b'PK\x03\x04 fake xlsx payload' * 3
        artifact = persist_artifact(
            self.user, 'export_excel', '分析报表.xlsx', content,
            source_label='source.csv')

        self.assertIsNotNone(artifact)
        self.assertEqual('export_excel', artifact.kind)
        self.assertEqual('分析报表.xlsx', artifact.display_name)
        self.assertEqual('source.csv', artifact.source_label)
        self.assertTrue(
            artifact.rel_path.startswith(f'jobs/{self.user.pk}/artifacts/'),
            artifact.rel_path)

        abs_path = self._disk_path(artifact)
        self.assertTrue(os.path.isfile(abs_path))
        with open(abs_path, 'rb') as handle:
            self.assertEqual(content, handle.read())
        self.assertEqual(len(content), artifact.size_bytes)
        self.assertEqual(os.path.getsize(abs_path), artifact.size_bytes)
        # staging 中缀绝不留在最终名旁边（OPS-6 纪律：最终名只有「还没有」与「完整」）
        self.assertFalse(os.path.exists(abs_path + '.part'))

    def test_each_call_gets_its_own_directory(self):
        first = persist_artifact(self.user, 'export_html_report', 'same.html', b'<html>a</html>')
        second = persist_artifact(self.user, 'export_html_report', 'same.html', b'<html>b</html>')
        self.assertIsNotNone(first)
        self.assertIsNotNone(second)
        self.assertNotEqual(first.rel_path, second.rel_path)
        for artifact, blob in ((first, b'<html>a</html>'), (second, b'<html>b</html>')):
            with open(self._disk_path(artifact), 'rb') as handle:
                self.assertEqual(blob, handle.read())

    def test_filename_truncated(self):
        long_name = 'x' * 300 + '.xlsx'
        artifact = persist_artifact(self.user, 'gage_report', long_name, b'data')

        self.assertIsNotNone(artifact)
        # 字节口径：POSIX 单段上限 255 字节，留 .part 余量后截到 250 字节；
        # 扩展名完整保留（主体 245 + '.xlsx' 5 = 250）。
        self.assertEqual('x' * 245 + '.xlsx', artifact.display_name)
        self.assertEqual(250, len(os.fsencode(artifact.display_name)))
        self.assertEqual(250, len(os.fsencode(os.path.basename(artifact.rel_path))))
        self.assertTrue(os.path.isfile(self._disk_path(artifact)))

    def test_long_chinese_filename_truncated_by_bytes(self):
        # 120 个汉字 = 360 字节：按**字符**截到 255 会写出 765 字节的单段名，
        # POSIX 上 ENAMETOOLONG ⇒ 产物静默丢失。截断必须字节感知且不撕裂多字节字符。
        long_name = '汉' * 120 + '.xlsx'
        artifact = persist_artifact(
            self.user, 'export_excel', long_name, b'PK\x03\x04')

        self.assertIsNotNone(artifact)
        name = artifact.display_name
        self.assertLessEqual(len(os.fsencode(name)), 250)
        self.assertTrue(name.endswith('.xlsx'), name)
        # 245 字节主体只能装下 81 个汉字（243 字节），第 82 个会被完整跳过而非撕裂
        self.assertEqual('汉' * 81 + '.xlsx', name)
        self.assertEqual(name, os.path.basename(artifact.rel_path))
        self.assertTrue(os.path.isfile(self._disk_path(artifact)))
        self.assertEqual(os.path.getsize(self._disk_path(artifact)), artifact.size_bytes)

    def test_invalid_owner_returns_none(self):
        self.assertIsNone(persist_artifact(None, 'export_excel', 'a.xlsx', b'x'))

    def test_publish_failure_returns_none_and_logs(self):
        with mock.patch('apps.personal.services.os.replace',
                        side_effect=OSError('disk busy')):
            with self.assertLogs('apps.personal.services', level='WARNING'):
                artifact = persist_artifact(self.user, 'export_excel', 'a.xlsx', b'x')

        self.assertIsNone(artifact)
        self.assertEqual(0, Artifact.objects.count())
        # 失败清理必须连 staging 残片一起收掉：盘上不允许剩下任何文件
        self.assertEqual([], self._disk_files())
        self.assertTrue(os.path.isdir(artifacts_root(self.user.pk)))

    def test_artifact_payload_flags_missing_file(self):
        artifact = persist_artifact(self.user, 'weight_export', 'w.xlsx', b'12345')
        self.assertIsNotNone(artifact)

        payload = artifact_payload(artifact)
        self.assertEqual(artifact.pk, payload['id'])
        self.assertEqual('weight_export', payload['kind'])
        self.assertEqual(5, payload['size_bytes'])
        self.assertTrue(payload['downloadable'])

        os.remove(self._disk_path(artifact))
        payload = artifact_payload(artifact)
        self.assertIsNone(payload['size_bytes'])
        self.assertFalse(payload['downloadable'])


class GageExportArtifactTests(MediaRootIsolationMixin, APITestCase):
    """既有的 gage 同步导出接入：200 + 一行 ``gage_report`` + 响应字节与盘上一致。"""

    def setUp(self):
        super().setUp()
        self.user = User.objects.create_user(username='gage-artifact', password='pw')
        self.client.force_authenticate(self.user)
        # 取数范式照抄 apps/gage/tests.py（CI 夹具 + 两个真实 DataFile 行）
        self.files = []
        for i in range(2):
            self.files.append(DataFile.objects.create(
                owner=self.user, filename=f'gage_m_S{i + 1}.csv',
                file_path=GAGE_S1_PATH,
                file_size=os.path.getsize(GAGE_S1_PATH),
                format_type='CTA8290D', status='ready',
            ))

    def _post(self):
        return self.client.post(
            '/api/v1/gage/generate_summary/',
            {'assignments': [{'file_id': f.id, 'site': 1} for f in self.files],
             'only_bin1': False, 'ignore_no_limit': False},
            format='json')

    def test_gage_export_registers_artifact(self):
        resp = self._post()
        self.assertEqual(200, resp.status_code)

        artifact = Artifact.objects.get(owner=self.user, kind='gage_report')
        abs_path = self._disk_path(artifact)
        self.assertTrue(os.path.isfile(abs_path))
        self.assertGreater(artifact.size_bytes, 0)
        self.assertEqual(os.path.getsize(abs_path), artifact.size_bytes)

        body = b''.join(resp.streaming_content)
        with open(abs_path, 'rb') as handle:
            self.assertEqual(handle.read(), body)
        self.assertEqual(b'PK', body[:2])  # 仍是 xlsx（zip 魔数），没有空产物

    def test_write_failure_degrades_to_stream(self):
        with mock.patch('apps.personal.services.os.replace',
                        side_effect=OSError('disk busy')):
            with self.assertLogs('apps.personal.services', level='WARNING'):
                resp = self._post()

        self.assertEqual(200, resp.status_code)
        self.assertEqual(0, Artifact.objects.count())
        body = b''.join(resp.streaming_content)
        self.assertEqual(b'PK', body[:2])  # 回退内存流：导出照常成功
        self.assertEqual([], self._disk_files())
