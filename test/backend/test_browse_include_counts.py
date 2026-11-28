"""``/browse/`` 的普查计数改为显式开启（2026-11-28）。

表头第三行 Valid / Fail 计数在宽表上要扫全表，产品口径是**默认不显示**，
只有前端开关打开（``include_counts=1``）时才在首包 col_meta 里下发。
本文件钉住开关的四种形状；计数口径本身仍由 test_browse_api.py 钉着。
"""
import json
import os
import shutil
import tempfile

from django.test import TestCase
from rest_framework.test import APIClient

from apps.accounts.models import User
from apps.datafiles import services as datafile_services
from apps.datafiles.census_cache import clear_test_item_census_cache
from apps.datafiles.models import DataFile

CSV = (
    'CTA8280F\n'
    'Device Name,TEST_DEVICE\n'
    'TestFileName,C:\\x\\prog.dll\n'
    '[Data]\n'
    'Index_No,Site_No,SW_Bin,KELVIN_VIN,\n'
    'Unit,Unit,Unit,ohm,\n'
    'Min,Min,Min,0,\n'
    'Max,Max,Max,2,\n'
    '1,1,1,0.5,\n'
    '2,1,1,1.0,\n'
    '3,1,5,3.0,\n'
)

COUNT_KEYS = {'valid_count', 'only_item_fail_count', 'total_fail_count'}


class BrowseIncludeCountsTests(TestCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.tmpdir = tempfile.mkdtemp(prefix='browse_counts_')

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmpdir, ignore_errors=True)
        super().tearDownClass()

    def setUp(self):
        datafile_services._parse_cache.clear()
        clear_test_item_census_cache()
        self.addCleanup(datafile_services._parse_cache.clear)
        self.addCleanup(clear_test_item_census_cache)
        self.user = User.objects.create_user('counts', password='pw')
        self.client = APIClient()
        self.client.force_authenticate(self.user)
        self.path = os.path.join(self.tmpdir, f'{self._testMethodName}.csv')
        with open(self.path, 'w', encoding='utf-8') as f:
            f.write(CSV)
        self.datafile = DataFile.objects.create(
            owner=self.user, filename=os.path.basename(self.path),
            file_path=self.path, file_size=os.path.getsize(self.path),
            format_type='CTA8280F', status='ready')

    def _meta(self, **params):
        params.setdefault('datafile_id', self.datafile.id)
        params.setdefault('page_size', 10)
        body = self.client.get('/api/v1/browse/', params).json()
        return body['col_meta']['KELVIN_VIN'], body

    def test_counts_are_off_by_default(self):
        meta, _body = self._meta()
        self.assertFalse(COUNT_KEYS & set(meta), '默认不应计算/下发普查计数')

    def test_explicit_zero_keeps_counts_off(self):
        meta, _body = self._meta(include_counts=0)
        self.assertFalse(COUNT_KEYS & set(meta))

    def test_include_counts_one_carries_valid_only_and_total(self):
        meta, _body = self._meta(include_counts=1)
        self.assertEqual(meta['valid_count'], 3)
        self.assertEqual(meta['only_item_fail_count'], 1)
        self.assertEqual(meta['total_fail_count'], 1)

    def test_page_gt1_stays_without_counts_even_when_requested(self):
        meta, _body = self._meta(page=2, page_size=1, include_counts=1)
        self.assertFalse(COUNT_KEYS & set(meta))

    def test_col_meta_json_stays_clean_when_counts_off(self):
        """无普查时仍走预序列化串：响应里的 col_meta 就是解析缓存那份，不被就地污染。"""
        body = self.client.get('/api/v1/browse/', {
            'datafile_id': self.datafile.id, 'page': 1, 'page_size': 10,
        }).json()
        self.assertEqual(
            json.loads(json.dumps(body['col_meta'], ensure_ascii=False)),
            body['col_meta'],
        )
        self.assertNotIn('valid_count', body['col_meta']['KELVIN_VIN'])
