"""GET /api/v1/export/to_source/ —— 原样下载上传时的源文件。

与 ``to_csv`` 的分工：``to_csv`` 按当前筛选（passfail/site/sort/filter_model）
重算一份规范 CSV；``to_source`` 只做「所有者校验 → 定位磁盘文件 → 原样字节
流出」，**不加载 DataFrame、不套任何筛选项**。T1 钉字节级相等与四类守卫；
「筛选生效时下载仍是源文件」由 T3（e2e）覆盖。
"""

import os
import shutil

from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from rest_framework.test import APITestCase

from apps.datafiles.models import DataFile
from apps.datafiles.utils import resolve_file_path
from apps.datafiles.views import _user_upload_dir

User = get_user_model()

# 含源表头注释行（[GENERAL] / Tester_Type）+ 一个 fail 行（SW_Bin=5）：
# 下载内容里能同时认出「注释行」与「没被筛选裁掉的行」，是源文件而非重算产物的证据。
SOURCE_CSV = (
    '[GENERAL],\n'
    'Tester_Type,CTA8290DPlus,\n'
    '[Data]\n'
    'Index_No,Dut_No,Serial_No,Site_No,Dut_Pass,SW_Bin,KELVIN_VIN,\n'
    'Unit,Unit,Unit,Unit,Unit,Unit,ohm,\n'
    'Min,Min,Min,Min,Min,Min,0,\n'
    'Max,Max,Max,Max,Max,Max,2,\n'
    '1,1,1,1,TRUE,1,1.0,\n'
    '2,1,2,1,FALSE,5,3.0,\n'
)
SOURCE_BYTES = SOURCE_CSV.encode('utf-8')


class ToSourceApiTests(APITestCase):
    """``/export/to_source/``：200 / 他人 404 / 盘上缺失 404 / 参数 400。"""

    def setUp(self):
        self.user = User.objects.create_user(username='src_owner', password='pw')
        self.client.force_authenticate(self.user)
        self.upload_dir = _user_upload_dir(self.user, 'single')

    def tearDown(self):
        # 上传落盘在 MEDIA_ROOT 下，自建自清（lessons R2③）
        shutil.rmtree(self.upload_dir, ignore_errors=True)

    def _upload(self, name='e2e_source_a.csv', content=SOURCE_CSV, owner=None):
        owner = owner or self.user
        uploaded = SimpleUploadedFile(name, content.encode('utf-8'))
        resp = self.client.post('/api/v1/upload/', {'files': uploaded}, format='multipart')
        self.assertEqual(resp.status_code, 201, resp.data)
        return DataFile.objects.get(owner=owner, filename=name)

    @staticmethod
    def _body(resp):
        # FileResponse 是流式响应：只消费一次，先落成 bytes 再断言
        return b''.join(resp.streaming_content)

    def _get(self, **params):
        return self.client.get('/api/v1/export/to_source/', params)

    def test_returns_source_bytes_with_original_filename(self):
        datafile = self._upload()
        with open(resolve_file_path(datafile.file_path), 'rb') as fh:
            on_disk = fh.read()
        self.assertEqual(on_disk, SOURCE_BYTES, '夹具应逐字落盘')

        resp = self._get(file_id=datafile.id)
        body = self._body(resp)

        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp['Content-Type'], 'text/csv')
        disposition = resp['Content-Disposition']
        self.assertIn('attachment', disposition)
        self.assertIn('e2e_source_a.csv', disposition)
        self.assertEqual(body, on_disk, '下载内容必须与磁盘源文件逐字相等')
        # 两条都能证明“这是源文件，不是按筛选重算的 CSV”
        self.assertIn(b'[GENERAL]', body)
        self.assertIn(b'Tester_Type,CTA8290DPlus', body)

    def test_other_users_file_is_404(self):
        other = User.objects.create_user(username='src_other', password='pw')
        self.addCleanup(shutil.rmtree, _user_upload_dir(other, 'single'), True)
        self.client.force_authenticate(other)
        datafile = self._upload('e2e_source_other.csv', owner=other)

        self.client.force_authenticate(self.user)
        resp = self._get(file_id=datafile.id)
        self.assertEqual(resp.status_code, 404)

    def test_missing_disk_file_returns_file_not_found(self):
        missing = os.path.join(self.upload_dir, 'gone.csv')
        datafile = DataFile.objects.create(
            owner=self.user,
            filename='gone.csv',
            file_path=missing,
            file_size=0,
            format_type='CTA8290D',
            status='ready',
        )
        resp = self._get(file_id=datafile.id)
        self.assertEqual(resp.status_code, 404)
        self.assertEqual(resp.data['code'], 'file_not_found')

    def test_missing_file_id_is_400(self):
        resp = self._get()
        self.assertEqual(resp.status_code, 400)
        self.assertEqual(resp.data['code'], 'file_id_required')

    def test_non_integer_file_id_is_400(self):
        resp = self._get(file_id='abc')
        self.assertEqual(resp.status_code, 400)
        self.assertEqual(resp.data['code'], 'file_id_invalid')
