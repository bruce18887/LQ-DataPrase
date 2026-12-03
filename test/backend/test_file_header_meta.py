"""GET /files/{id}/header_meta/：晶圆图信息条的文件头投影（T1）。

上传链路不把 parser metadata 落库，端点必须在 DB 缺字段时走解析缓存取文件头；
只回 7 个键，不下发 col_meta/units。
跑法：python -X utf8 manage.py test test.backend.test_file_header_meta
"""
import os
import shutil
import tempfile

from rest_framework.test import APITestCase

from apps.accounts.models import User
from apps.datafiles.models import DataFile

PASSWORD = 'x-header-meta-12345678'

STS_CSV = '\r\n'.join([
    'STS8200 StationA',
    'Date:2026-11-27',
    'Tester ID:',
    'User:op_li',
    'Program:C:\\E2E\\PARTIAL_CP.PGS',
    'Handler: Prober.dll',
    'Site: All Sites',
    'LOT_ID:E2E_LOT_2701',
    'Beginning Time: 2026-11-27 09:00:00',
    'Ending Time: 2026-11-27 09:01:40',
    'Total Testing Time: 0 day 0:01:40',
    'SITE_NUM,PART_ID,PASSFG,SOFT_BIN,T_TIME,X_COORD,Y_COORD,TEST_NUM',
    'Unit,,,,ms,,,',
    'LimitL,,,,,,,',
    'LimitU,,,,,,,',
    '',
    '1,1,True,1,100,0,0,1',
    '1,1,False,21,100,1,0,1',
    '',
])

EXPECTED_KEYS = {
    'filename', 'display_name', 'program_name', 'start_time', 'end_time',
    'total_test_time', 'lot_id', 'operator',
}


class FileHeaderMetaTests(APITestCase):
    def setUp(self):
        self.user = User.objects.create_user('meta_owner', 'm@localhost', PASSWORD)
        self.other = User.objects.create_user('meta_other', 'o@localhost', PASSWORD)
        self.client.force_authenticate(user=self.user)
        self.tmp = tempfile.mkdtemp(prefix='lqdp-header-meta-')
        self.addCleanup(shutil.rmtree, self.tmp, True)

    def _file(self, name='meta.csv', content=STS_CSV, *, status='ready',
              fmt='STS8200', metadata=None, owner=None):
        path = os.path.join(self.tmp, name)
        with open(path, 'w', encoding='utf-8', newline='') as fh:
            fh.write(content)
        return DataFile.objects.create(
            owner=owner or self.user, filename=name, file_path=path,
            file_size=os.path.getsize(path), format_type=fmt,
            status=status, metadata=metadata or {})

    def _get(self, datafile):
        return self.client.get(f'/api/v1/files/{datafile.id}/header_meta/')

    def test_parses_header_when_db_metadata_empty(self):
        resp = self._get(self._file())
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(set(body), EXPECTED_KEYS)
        self.assertEqual(body['filename'], 'meta.csv')
        self.assertEqual(body['program_name'], 'PARTIAL_CP.PGS')
        self.assertEqual(body['start_time'], '2026-11-27 09:00:00')
        self.assertEqual(body['end_time'], '2026-11-27 09:01:40')
        self.assertEqual(body['total_test_time'], '0 day 0:01:40')
        self.assertEqual(body['lot_id'], 'E2E_LOT_2701')
        self.assertEqual(body['operator'], 'op_li')

    def test_uses_stored_metadata_without_parsing_missing_file(self):
        datafile = self._file('seed.csv', 'not a parseable body', metadata={
            'start_time': '2026-01-02 03:04:05',
            'total_test_time': '0 day 1:00:00',
            'lot_id': 'L9',
            'operator': 'op9',
        })
        resp = self._get(datafile)
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body['start_time'], '2026-01-02 03:04:05')
        self.assertEqual(body['total_test_time'], '0 day 1:00:00')
        self.assertEqual(body['lot_id'], 'L9')
        self.assertEqual(body['operator'], 'op9')

    def test_other_users_file_is_404(self):
        resp = self._get(self._file(owner=self.other))
        self.assertEqual(resp.status_code, 404)
