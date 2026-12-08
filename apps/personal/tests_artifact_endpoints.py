"""六个同步导出端点的产物登记判据（Task 3 评审 Important 1）。

背景：``apps/personal/tests_artifacts.py`` 只对 gage / weight 两个端点断过
「Artifact 一行 + kind 正确 + 文件在盘」，其余六个已接入点没有任何断言 ⇒
「接入被误删」在本套件里是静默的。本文件给每个端点各一条，判据统一：

- 响应 200 且流可读（``streaming_content`` 非空）；
- ``Artifact.objects.filter(owner=user, kind=<词表>)`` **恰一行**；
- ``resolve_file_path(artifact.rel_path)`` 存在、``size_bytes`` 与盘上一致；
- 响应字节与盘上字节逐字节相同（产物优先从磁盘流回）。

纪律：**真实视图路由 + 真实持久化代码**。重计算部分按任务书允许在服务边界
patch（解析缓存 / 批次载荷 / 源文件加载），但落盘走的是真 ``persist_artifact``、
写入的是每个用例独立的临时 ``MEDIA_ROOT``（不碰本机真实数据目录）。

跑法：``python -X utf8 manage.py test apps.personal.tests_artifact_endpoints``
"""

import os
import shutil
import tempfile
from types import SimpleNamespace
from unittest import mock

import pandas as pd
from django.contrib.auth import get_user_model
from django.test import override_settings
from rest_framework.test import APITestCase

from apps.analysis.views import file_correlation_views as fc_views
from apps.batch_report import views as batch_views
from apps.buyoff import views as buyoff_views
from apps.datafiles.models import DataFile
from apps.datafiles.utils import resolve_file_path
from apps.export import views as export_views
from apps.personal.models import Artifact

User = get_user_model()

BUYOFF_URL = '/api/v1/buyoff/generate_form/'
BATCH_HTML_URL = '/api/v1/batch-report/batch_html_report/'
BATCH_EXCEL_URL = '/api/v1/batch-report/generate_report/'
CORRELATION_URL = '/api/v1/analysis/file_correlation_export/'
SIGMA_URL = '/api/v1/export/sigma_limit/'
HTML_URL = '/api/v1/export/html_report/'

METADATA = {
    'format': 'CTA8290D',
    'units': {'V_R': 'mV'},
    'mins': {'V_R': '0.5'},
    'maxs': {'V_R': '1.5'},
}


class _ArtifactEndpointBase(APITestCase):
    """独立临时 MEDIA_ROOT + 已登录用户 + 统一的产物判据。"""

    def setUp(self):
        super().setUp()
        self.user = User.objects.create_user(
            username='artifact-endpoint', password='pw')
        self.client.force_authenticate(self.user)
        self.media_root = tempfile.mkdtemp(prefix='lqdp-artifact-endpoints-')
        self.addCleanup(shutil.rmtree, self.media_root, ignore_errors=True)
        override = override_settings(MEDIA_ROOT=self.media_root)
        override.enable()
        self.addCleanup(override.disable)

    def _datafile(self, filename, **extra):
        return DataFile.objects.create(
            owner=self.user, filename=filename,
            file_path=f'data/artifact-endpoint/{filename}',
            file_size=1024, format_type='CTA8290D',
            file_type=extra.pop('file_type', 'single'),
            status='ready', **extra)

    def _patch(self, target, **kwargs):
        patcher = mock.patch.object(target[0], target[1], **kwargs)
        patcher.start()
        self.addCleanup(patcher.stop)

    def assert_artifact_registered(self, resp, kind, content_type):
        """200 + 流可读 + 恰一行 + 文件在盘且 size/字节相符（判据见模块 docstring）。"""
        self.assertEqual(200, resp.status_code, getattr(resp, 'data', None))
        self.assertIn(content_type, resp['Content-Type'])

        rows = Artifact.objects.filter(owner=self.user, kind=kind)
        self.assertEqual(
            1, rows.count(), f'{kind}: 产物登记必须恰一行（实测 {rows.count()}）')
        artifact = rows.get()

        abs_path = resolve_file_path(artifact.rel_path)
        self.assertTrue(os.path.isfile(abs_path), abs_path)
        self.assertEqual(os.path.getsize(abs_path), artifact.size_bytes)

        body = b''.join(resp.streaming_content)
        resp.close()
        self.assertTrue(body, f'{kind}: 响应流为空')
        self.assertEqual(artifact.size_bytes, len(body))
        with open(abs_path, 'rb') as handle:
            self.assertEqual(handle.read(), body)
        return artifact


class BuyoffArtifactEndpointTests(_ArtifactEndpointBase):
    """buyoff ``generate_form`` → ``buyoff_report``。"""

    def setUp(self):
        super().setUp()
        self.files = [self._datafile(f'FT{i}.csv') for i in (1, 2)]
        df = pd.DataFrame({
            'SW_Bin': [1, 1, 9],
            'Site': [1, 1, 1],
            'V_R': [1.0, 1.1, 1.2],
        })
        # 解析在服务边界替换：出表（excelize）与落盘都是真代码。
        self._patch((buyoff_views, 'get_cached_parsed_file'),
                    return_value=(df.copy(), dict(METADATA), 'CTA8290D'))

    def test_buyoff_export_registers_artifact(self):
        resp = self.client.post(
            BUYOFF_URL, {'file_ids': [f.id for f in self.files]}, format='json')
        artifact = self.assert_artifact_registered(
            resp, 'buyoff_report', 'spreadsheetml')
        self.assertEqual('FT1.csv、FT2.csv', artifact.source_label)


class BatchHtmlReportArtifactEndpointTests(_ArtifactEndpointBase):
    """batch_report ``batch_html_report`` → ``batch_report_html``。"""

    def test_batch_html_report_registers_artifact(self):
        # HTML 分支的载荷形状认门（build_batch_html_report 的入口守卫）：
        # 必须带 bin_site_columns、不得带 site_pass_data；其余分区允许为空。
        payload = {
            'batch_name': 'ART-B1',
            'kpi': {'file_count': 1},
            'bin_site_columns': [],
        }
        self._patch((batch_views, 'compute_batch_yield_data'),
                    return_value=payload)
        resp = self.client.post(
            BATCH_HTML_URL, {'batch_name': 'ART-B1'}, format='json')
        artifact = self.assert_artifact_registered(
            resp, 'batch_report_html', 'text/html')
        self.assertEqual('ART-B1', artifact.source_label)


class BatchExcelReportArtifactEndpointTests(_ArtifactEndpointBase):
    """batch_report ``generate_report``（Excel）→ ``batch_report_excel``。"""

    def setUp(self):
        super().setUp()
        self.datafile = self._datafile(
            'LOT_ART_B1.csv', file_type='batch', batch_name='ART-B1')
        df = pd.DataFrame({'SW_Bin': [1, 1, 9], 'Site': [1, 1, 1]})
        self._patch((batch_views, 'get_cached_parsed_file'),
                    return_value=(df, {'format': 'CTA8290D'}, 'CTA8290D'))

    def test_batch_excel_report_registers_artifact(self):
        resp = self.client.post(
            BATCH_EXCEL_URL,
            {'file_ids': [self.datafile.id], 'batch_name': 'ART-B1'},
            format='json')
        artifact = self.assert_artifact_registered(
            resp, 'batch_report_excel', 'spreadsheetml')
        self.assertEqual('ART-B1', artifact.source_label)


class CorrelationExportArtifactEndpointTests(_ArtifactEndpointBase):
    """analysis ``file_correlation_export`` → ``correlation_export``。"""

    def setUp(self):
        super().setUp()
        self.files = [self._datafile(f'FILE{i}.csv') for i in (1, 2)]
        frames = {
            self.files[0].id: pd.DataFrame({
                'Serial_No': [1, 2, 3],
                'V_R': [1.0, 2.0, 3.0],
            }),
            self.files[1].id: pd.DataFrame({
                'Serial_No': [1, 2, 3],
                'V_R': [1.1, 2.1, 3.1],
            }),
        }
        meta = {
            'format': 'CTA8290D',
            'mins': {'V_R': '0.5'}, 'maxs': {'V_R': '2.0'},
            'units': {'V_R': 'V'},
        }
        # get_object_or_404 不 patch：两个 DataFile 行是真的，所有者为真实用户。
        self._patch((fc_views, 'get_cached_parsed_file'),
                    side_effect=lambda fid, owner_id, datafile=None: (
                        frames[fid], meta, 'CTA8290D'))
        self._patch((fc_views, 'get_serial_column'),
                    return_value='Serial_No')

    def test_correlation_export_registers_artifact(self):
        resp = self.client.post(CORRELATION_URL, {
            'file1_id': self.files[0].id, 'file2_id': self.files[1].id,
        }, format='json')
        artifact = self.assert_artifact_registered(
            resp, 'correlation_export', 'spreadsheetml')
        self.assertEqual('FILE1.csv、FILE2.csv', artifact.source_label)


class _ExportSourceMixin(_ArtifactEndpointBase):
    """export 两个同步分支共用：源文件加载替换成合成 DataFrame（同既有套件）。"""

    def setUp(self):
        super().setUp()
        df = pd.DataFrame({'SW_Bin': [1, 1, 1, 9],
                           'V1': [1.0, 2.0, 3.0, 4.0]})
        datafile = SimpleNamespace(
            id=1, filename='probe.csv', format_type='CTA8290D',
            program_name='PRG')
        self._patch((export_views, 'load_user_file'),
                    return_value=(df, datafile, dict(
                        units={'V1': 'V'}, mins={'V1': '0'},
                        maxs={'V1': '10'}, format='CTA8290D')))


class SigmaLimitArtifactEndpointTests(_ExportSourceMixin):
    """export ``sigma_limit``（xlsx）→ ``export_excel``。"""

    def test_sigma_limit_registers_artifact(self):
        resp = self.client.post(
            SIGMA_URL, {'file_id': 1, 'sigma': 3}, format='json')
        artifact = self.assert_artifact_registered(
            resp, 'export_excel', 'spreadsheetml')
        self.assertEqual('probe.csv', artifact.source_label)


class HtmlReportArtifactEndpointTests(_ExportSourceMixin):
    """export ``html_report``（同步分支）→ ``export_html_report``。"""

    def test_html_report_registers_artifact(self):
        resp = self.client.post(HTML_URL, {'file_id': 1}, format='json')
        artifact = self.assert_artifact_registered(
            resp, 'export_html_report', 'text/html')
        self.assertEqual('probe.csv', artifact.source_label)
