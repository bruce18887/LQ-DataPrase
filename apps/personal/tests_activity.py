"""个人中心活动留痕（T2）：服务层与五处挂钩。

判据口径（spec 2026-12-08-personal-center-and-wafer-overview-design.md §3、
计划 Task 2，批次入口按主控裁决修正）：

- 分析类端点走 ``_load_df_from_request`` / ``_load_files_from_request``，成功后按
  DRF ``view.action`` 名映射成七类动作；映射表里没有的 action 归 ``analysis``。
- ``/browse/`` 取到有效 datafile 记 ``view_data``；``/files/`` 带非空
  ``batch_name`` 记 ``batch``；权重解析成功记 ``weight``（不关联 DataFile）。
- 批次活动的**真实入口**是 ``/batch-report/batch_yield_data/``（仪表板批次页签每选
  一批发一次）；前端从不给 ``/files/?batch_name=`` 传参，那条挂钩保留但只是备用面。
- 同一 ``(user, day, action, subject_type, subject_key)`` 只留一行（命中时只更新
  ``subject_name``）；``subject_key`` 截断到 128、``subject_name`` 到 255 —— 列宽
  即契约，超长不截会让唯一键/写入直接失败。
- 负向判据与正向同等承重：写库失败只 warning、绝不外抛；batch 缺参（400）/ 批次不存在
  （404）、browse 未知 ``file_id`` / 他人文件（均 404）都不得留下活动行 —— 挂钩的**位置**
  就是这些用例钉住的语义。

跑法：``python manage.py test apps.personal.tests_activity``
"""

import json
import os
import shutil
import tempfile
import types
from unittest import mock

import pandas as pd
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import SimpleTestCase, TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.models import User
from apps.datafiles import services as datafile_services
from apps.datafiles.models import DataFile
from apps.datafiles.utils import store_file_path
from apps.personal import services as personal_services
from apps.personal.models import FileActivity
from apps.personal.services import (
    ACTION_BY_VIEW_ACTION, activity_for_view_action, record_activity,
    record_request_activity,
)

WEIGHT_SINGLE = 'double A[1] = {1.0};\n'


class ViewActionMappingTests(SimpleTestCase):
    """``view.action`` → 七类活动码的纯映射（不碰 DB，所以用 SimpleTestCase）。"""

    def test_unknown_view_action_falls_back_to_analysis(self):
        for action in ('__no_such_action__', 'low_cpk', '', None):
            with self.subTest(action=action):
                self.assertEqual(activity_for_view_action(action), 'analysis')

    def test_known_view_actions_map_to_their_codes(self):
        cases = {
            'histogram': 'analysis', 'qqplot': 'analysis', 'boxplot': 'analysis',
            'serial_distribution': 'analysis', 'site_stats': 'analysis',
            'param_trend': 'analysis', 'multi_lot': 'analysis',
            'wafer_map': 'wafer', 'wafer_map_multi': 'wafer',
            'zonal_yield': 'wafer',
            'spc_capability': 'spc', 'spc_imr': 'spc',
            'file_correlation': 'correlation',
            'file_correlation_serials': 'correlation',
        }
        for action, expected in cases.items():
            with self.subTest(action=action):
                self.assertEqual(activity_for_view_action(action), expected)
                self.assertEqual(ACTION_BY_VIEW_ACTION[action], expected)
        # 词表只能落在七码之内：多写一个码等于前端的标签表缺一项
        valid = {key for key, _ in FileActivity._meta.get_field('action').choices}
        self.assertLessEqual(set(ACTION_BY_VIEW_ACTION.values()), valid)


class RecordActivityTests(TestCase):
    """写入口本身：去重、改名、截断、匿名请求不落行。"""

    def setUp(self):
        self.user = User.objects.create_user(
            username='activity-writer', password='strong-pass-123',
        )

    def test_same_subject_same_day_is_one_row_and_name_follows(self):
        for name in ('old-name.csv', 'new-name.csv'):
            record_activity(
                self.user, 'analysis', subject_type='file',
                subject_key='7', subject_name=name,
            )
        row = FileActivity.objects.get()
        self.assertEqual(row.subject_name, 'new-name.csv')
        self.assertEqual(row.day, timezone.localdate())

    def test_long_filename_truncated_to_128(self):
        """subject_key 列宽 128、subject_name 列宽 255：超长必须截断而不是写入失败。"""
        long_name = 'w' * 300 + '.csv'
        record_activity(
            self.user, 'weight', subject_type='weight',
            subject_key='weight:' + long_name, subject_name=long_name,
        )
        row = FileActivity.objects.get()
        self.assertEqual(len(row.subject_key), 128)
        self.assertEqual(row.subject_key, ('weight:' + long_name)[:128])
        self.assertEqual(len(row.subject_name), 255)
        self.assertEqual(row.subject_name, long_name[:255])

    def test_record_failure_is_swallowed_and_logged(self):
        """best-effort 纪律：写库炸了只留一条 warning，绝不让业务响应跟着失败。"""
        # patch 实际消费处的绑定（services 模块里的 FileActivity → 管理器实例），
        # 从写入口看下去就是唯一那次 get_or_create。
        with mock.patch.object(
                personal_services.FileActivity.objects, 'get_or_create',
                side_effect=RuntimeError('activity bookkeeping boom')):
            with self.assertLogs('apps.personal.services', level='WARNING') as logs:
                record_activity(
                    self.user, 'analysis', subject_type='file',
                    subject_key='1', subject_name='boom.csv',
                )
        self.assertEqual(FileActivity.objects.count(), 0)
        self.assertTrue(
            any('record_activity 失败' in line for line in logs.output),
            logs.output,
        )

    def test_anonymous_request_records_nothing(self):
        """未登录请求不是用户动作（loader 也可能被别的调用方复用）。"""
        request = types.SimpleNamespace(
            user=types.SimpleNamespace(pk=None, is_authenticated=False),
            parser_context={'view': types.SimpleNamespace(action='histogram')},
        )
        record_request_activity(
            request, types.SimpleNamespace(pk=1, filename='x.csv'))
        self.assertEqual(FileActivity.objects.count(), 0)

    def test_request_without_view_action_records_nothing(self):
        """裸调用 loader（无 DRF action）不记账，也不给 loader 添 SQL。"""
        request = types.SimpleNamespace(
            user=self.user, parser_context={'view': types.SimpleNamespace()})
        record_request_activity(
            request, types.SimpleNamespace(pk=1, filename='x.csv'))
        self.assertEqual(FileActivity.objects.count(), 0)


class _StubParser:
    """固定 df/metadata 的解析器替身：走真 loader，但不依赖真实文件格式。"""

    def __init__(self, frame, metadata):
        self.frame = frame
        self.metadata = metadata

    def parse(self, path):
        return self.frame.copy(), dict(self.metadata)


class ParsedFileActivityMixin:
    """真实 DataFile 行 + 临时 MEDIA_ROOT + 打桩解析器。

    挂钩住在 ``_load_df_from_request`` 函数体内，所以像
    ``apps/analysis/tests_api_contract`` 那样 patch loader 会把待测行为一起换掉；
    这里只换**解析器**这一层（与 ``apps/datafiles/tests_parse_cache`` 同法），
    loader / 缓存 / 鉴权全部走真路径。
    """

    METADATA = {
        'format': 'CTA8290D',
        'mins': {'Param0': '0.0'},
        'maxs': {'Param0': '10.0'},
        'units': {'Param0': 'V'},
    }

    def frame(self):
        return pd.DataFrame({
            'serial': [1, 2, 3],
            'SW_Bin': [1, 1, 1],
            'Site': [1, 2, 1],
            'Param0': [1.0, 2.0, 3.0],
        })

    def setUp(self):
        super().setUp()
        self.user = User.objects.create_user(
            username='activity-endpoint', password='strong-pass-123',
        )
        self.media_root = tempfile.mkdtemp(prefix='lqdp-personal-activity-')
        self.addCleanup(shutil.rmtree, self.media_root, ignore_errors=True)
        override = override_settings(MEDIA_ROOT=self.media_root)
        override.enable()
        self.addCleanup(override.disable)

        # 解析/失败检测缓存是进程级共享的：清一遍，免得别的用例的条目串进来
        datafile_services.clear_parse_cache()
        self.addCleanup(datafile_services.clear_parse_cache)

        parser = _StubParser(self.frame(), self.METADATA)
        parser_patch = mock.patch.object(
            datafile_services, 'get_parser', return_value=parser)
        parser_patch.start()
        self.addCleanup(parser_patch.stop)

        self.abs_path = os.path.join(
            self.media_root, 'data', f'u{self.user.pk}', 'single', 'activity.csv')
        os.makedirs(os.path.dirname(self.abs_path), exist_ok=True)
        with open(self.abs_path, 'w', encoding='utf-8') as handle:
            handle.write('[Data]\nBin,Param0\n1,1.0\n')
        self.datafile = DataFile.objects.create(
            owner=self.user, filename='activity.csv',
            file_path=store_file_path(self.abs_path),
            file_size=os.path.getsize(self.abs_path),
            format_type='CTA8290D', file_type='single', status='ready',
        )
        self.client = APIClient()
        self.client.force_authenticate(user=self.user)


class AnalysisEndpointActivityTests(ParsedFileActivityMixin, TestCase):
    """histogram 连发两次只留一行：去重落在服务层，不是靠前端不重复点。"""

    def test_analysis_endpoint_records_one_row(self):
        url = '/api/v1/analysis/histogram/'
        for _ in range(2):
            response = self.client.post(
                url, {'file_id': self.datafile.pk}, format='json')
            self.assertEqual(response.status_code, 200, response.content)

        row = FileActivity.objects.get()
        self.assertEqual(row.user_id, self.user.pk)
        self.assertEqual(row.action, 'analysis')
        self.assertEqual(row.subject_type, 'file')
        self.assertEqual(row.subject_key, str(self.datafile.pk))
        self.assertEqual(row.subject_name, 'activity.csv')
        self.assertEqual(row.datafile_id, self.datafile.pk)

    def test_failed_load_records_nothing(self):
        """file_id 不存在时 loader 提前返回错误码，不得留下活动行。"""
        response = self.client.post(
            '/api/v1/analysis/histogram/', {'file_id': self.datafile.pk + 1000},
            format='json')
        self.assertEqual(response.status_code, 400, response.content)
        self.assertEqual(FileActivity.objects.count(), 0)


class BrowseActivityTests(ParsedFileActivityMixin, TestCase):
    """/browse/ 取到有效 datafile 即记 view_data（与同文件的 analysis 行并存）。"""

    def test_browse_records_view_data(self):
        response = self.client.get(
            '/api/v1/browse/', {'datafile_id': self.datafile.pk})
        self.assertEqual(response.status_code, 200, response.content)

        row = FileActivity.objects.get()
        self.assertEqual(row.action, 'view_data')
        self.assertEqual(row.subject_type, 'file')
        self.assertEqual(row.subject_key, str(self.datafile.pk))
        self.assertEqual(row.subject_name, 'activity.csv')

    def test_browse_unknown_file_records_nothing(self):
        """不存在的 file_id 在 get_object_or_404 就 404，挂钩必须在它之后。"""
        response = self.client.get(
            '/api/v1/browse/', {'datafile_id': self.datafile.pk + 1000})
        self.assertEqual(response.status_code, 404, response.content)
        self.assertEqual(FileActivity.objects.count(), 0)

    def test_browse_foreign_file_records_nothing(self):
        """他人文件的 404 同理：没资格看的数据不算「看过」。"""
        other = User.objects.create_user(
            username='activity-other-owner', password='strong-pass-123',
        )
        foreign = DataFile.objects.create(
            owner=other, filename='foreign.csv',
            file_path='data/other/foreign.csv', file_size=1,
            format_type='CTA8290D', file_type='single', status='ready',
        )
        response = self.client.get(
            '/api/v1/browse/', {'datafile_id': foreign.pk})
        self.assertEqual(response.status_code, 404, response.content)
        self.assertEqual(FileActivity.objects.count(), 0)

    def test_browse_without_datafile_id_records_nothing(self):
        response = self.client.get('/api/v1/browse/')
        self.assertEqual(response.status_code, 400, response.content)
        self.assertEqual(FileActivity.objects.count(), 0)


class BatchListActivityTests(ParsedFileActivityMixin, TestCase):
    """只有「选定批次」才算看批次数据；裸列表页不记（spec §3）。"""

    def test_batch_list_with_batch_name_records_batch(self):
        response = self.client.get('/api/v1/files/', {'batch_name': 'BATCH_2026'})
        self.assertEqual(response.status_code, 200, response.content)

        row = FileActivity.objects.get()
        self.assertEqual(row.action, 'batch')
        self.assertEqual(row.subject_type, 'batch')
        self.assertEqual(row.subject_key, 'batch:BATCH_2026')
        self.assertEqual(row.subject_name, 'BATCH_2026')
        self.assertIsNone(row.datafile_id)

    def test_plain_file_list_records_nothing(self):
        response = self.client.get('/api/v1/files/')
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(FileActivity.objects.count(), 0)


class BatchYieldDataActivityTests(TestCase):
    """``/batch-report/batch_yield_data/`` 是「按批次请求」的真实入口。

    仪表板批次页签每选一批就发一次这个 GET；前端对 ``/files/?batch_name=`` 从不传参
    （2026-12-09 实测），所以批次活动的主入口在这里。计算本身 mock 成空 payload ——
    本条只钉活动行的落地与 key 形状，批次载荷的判据仍在 ``apps.batch_report.tests``。
    """

    url = '/api/v1/batch-report/batch_yield_data/'

    def setUp(self):
        self.user = User.objects.create_user(
            username='activity-batch-yield', password='strong-pass-123',
        )
        self.client = APIClient()
        self.client.force_authenticate(user=self.user)

    def test_batch_yield_data_records_batch(self):
        # R6③：patch 实际消费模块里的绑定（views 直接 from services import）。
        with mock.patch(
                'apps.batch_report.views.compute_batch_yield_data',
                return_value={}) as compute:
            response = self.client.get(self.url, {'batch_name': 'BATCH_2026'})
        self.assertEqual(response.status_code, 200, response.content)
        compute.assert_called_once_with(self.user, 'BATCH_2026')

        row = FileActivity.objects.get()
        self.assertEqual(row.user_id, self.user.pk)
        self.assertEqual(row.action, 'batch')
        self.assertEqual(row.subject_type, 'batch')
        self.assertEqual(row.subject_key, 'batch:BATCH_2026')
        self.assertEqual(row.subject_name, 'BATCH_2026')
        self.assertIsNone(row.datafile_id)

    def test_batch_yield_data_missing_param_records_nothing(self):
        """缺 batch_name 在计算前就 400，挂钩必须排在计算成功之后。"""
        response = self.client.get(self.url)
        self.assertEqual(response.status_code, 400, response.content)
        self.assertEqual(FileActivity.objects.count(), 0)

    def test_batch_yield_data_not_found_records_nothing(self):
        """不存在的批次走真实 404 分支（compute 抛 BatchNotAvailableError），不记。"""
        response = self.client.get(
            self.url, {'batch_name': 'NO_SUCH_BATCH_2026_12_08'})
        self.assertEqual(response.status_code, 404, response.content)
        self.assertEqual(FileActivity.objects.count(), 0)


class WeightParseActivityTests(TestCase):
    """权重解析成功记 weight（不落 DataFile）；失败分支一条都不写。"""

    url = '/api/v1/weight/workspace/parse/'

    def setUp(self):
        self.user = User.objects.create_user(
            username='activity-weight', password='strong-pass-123',
        )
        self.client = APIClient()
        self.client.force_authenticate(user=self.user)

    def _post(self, content, filename='trim_weight.csv'):
        payload = json.dumps({
            'sources': [{'id': 's1', 'filename': filename, 'group': 1}],
            'options': {}})
        return self.client.post(self.url, data={
            'payload': payload,
            'files': [SimpleUploadedFile(filename, content)],
        }, format='multipart')

    def test_weight_parse_records_weight(self):
        response = self._post(WEIGHT_SINGLE.encode())
        self.assertEqual(response.status_code, 200, response.content)

        row = FileActivity.objects.get()
        self.assertEqual(row.action, 'weight')
        self.assertEqual(row.subject_type, 'weight')
        self.assertEqual(row.subject_key, 'weight:trim_weight.csv')
        self.assertEqual(row.subject_name, 'trim_weight.csv')
        self.assertIsNone(row.datafile_id)

    def test_weight_parse_error_records_nothing(self):
        response = self._post(b'no declaration\n', 'x.csv')
        self.assertEqual(response.status_code, 400, response.content)
        self.assertEqual(FileActivity.objects.count(), 0)
