import io
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings.unit')
import django  # noqa: E402
django.setup()
from django.core.files.uploadedfile import SimpleUploadedFile  # noqa: E402
from django.db import connection  # noqa: E402
from django.test import TestCase  # noqa: E402
from django.test.utils import CaptureQueriesContext  # noqa: E402
from openpyxl import Workbook  # noqa: E402
from rest_framework.test import APIClient  # noqa: E402

from apps.accounts.models import User  # noqa: E402
from apps.datafiles.models import DataFile, ParseHistory  # noqa: E402
from apps.personal.models import FileActivity  # noqa: E402
from test.backend.media_probe import media_paths  # noqa: E402

URL = '/api/v1/weight/workspace/parse/'
OLD = b'double BG[2] = {0.1,0.2};\n'
NEW = b'double BG[2] = {0.3,0.4};\n'


def _file(name, data):
    return SimpleUploadedFile(name, data, content_type='application/octet-stream')


class WorkspaceParseApiTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(username='w-ws', password='x-pass-12345678')
        self.client = APIClient()
        self.client.force_authenticate(user=self.user)

    def _post(self, sources, files, options=None, raw_payload=None):
        payload = raw_payload if raw_payload is not None else {
            'sources': sources, 'options': options or {}}
        data = {'payload': json.dumps(payload) if not isinstance(payload, str) else payload,
                'files': files}
        return self.client.post(URL, data=data, format='multipart')

    def test_requires_auth(self):
        r = APIClient().post(URL, data={}, format='multipart')
        self.assertIn(r.status_code, (401, 403))

    def test_happy_path_two_groups(self):
        sources = [{'id': 's1', 'filename': 'old.txt', 'group': 1},
                   {'id': 's2', 'filename': 'new.txt', 'group': 2}]
        r = self._post(sources, [_file('old.txt', OLD), _file('new.txt', NEW)])
        self.assertEqual(r.status_code, 200)
        body = r.json()
        self.assertEqual([s['group'] for s in body['sources']], [1, 2])
        item = body['items'][0]
        # 均值不四舍五入：(0.2 + 0.4) / 2 在二进制浮点下是 0.30000000000000004
        for got, want in zip(item['combined']['stats']['mean'], [0.2, 0.3]):
            self.assertAlmostEqual(got, want)
        self.assertEqual(item['groups']['1']['stats']['mean'], [0.1, 0.2])
        self.assertEqual(set(body), {'sources', 'items', 'code_max', 'counters', 'quality'})

    def test_partial_failure_returns_200_with_source_error(self):
        sources = [{'id': 's1', 'filename': 'ok.txt', 'group': 1},
                   {'id': 's2', 'filename': 'bad.bin', 'group': 2}]
        r = self._post(sources, [_file('ok.txt', OLD), _file('bad.bin', b'garbage')])
        self.assertEqual(r.status_code, 200)
        self.assertFalse(r.json()['sources'][1]['ok'])
        self.assertEqual(r.json()['sources'][1]['error']['code'], 'weight_unsupported_file')

    def test_all_fail_is_400_with_machine_code(self):
        r = self._post([{'id': 's1', 'filename': 'bad.bin', 'group': 1}],
                       [_file('bad.bin', b'garbage')])
        self.assertEqual(r.status_code, 400)
        self.assertEqual(r.json()['code'], 'weight_unsupported_file')

    def test_xlsx_weight_table_upload(self):
        wb = Workbook()
        ws = wb.active
        ws.append(['Pcs #', 'Item', 'Bit_0', 'Bit_1'])
        ws.append(['1', 'BG', '0.1', '0.2'])
        ws.append(['2', 'BG', '0.3', '0.4'])
        buf = io.BytesIO()
        wb.save(buf)
        r = self._post([{'id': 's1', 'filename': 'w.xlsx', 'group': 1}],
                       [_file('w.xlsx', buf.getvalue())])
        self.assertEqual(r.status_code, 200)
        body = r.json()
        self.assertEqual(body['sources'][0]['kind'], 'weight_table')
        self.assertEqual(len(body['items'][0]['series']), 2)

    def test_envelope_guards(self):
        cases = [
            {'payload': '', 'files': []},
            {'payload': '{oops', 'files': []},
            {'payload': json.dumps(['not', 'object']), 'files': []},
            {'payload': json.dumps({'sources': [], 'options': {}}), 'files': []},
            {'payload': json.dumps({'sources': [{'id': 's1', 'filename': 'a.txt', 'group': 1}]}),
             'files': []},
            {'payload': json.dumps({'sources': [{'id': 's1', 'filename': 'a.txt', 'group': 3}]}),
             'files': [_file('a.txt', OLD)]},
            {'payload': json.dumps({'sources': [
                {'id': 's1', 'filename': 'a.txt', 'group': 1},
                {'id': 's1', 'filename': 'b.txt', 'group': 1}]}),
             'files': [_file('a.txt', OLD), _file('b.txt', OLD)]},
            {'payload': json.dumps({'sources': [{'id': 's1', 'filename': 'a.txt', 'group': 1}],
                                    'options': {'exclude_outliers': 'false'}}),
             'files': [_file('a.txt', OLD)]},
        ]
        for data in cases:
            r = self.client.post(URL, data=data, format='multipart')
            self.assertEqual(r.status_code, 400, data)
            body = r.json()
            self.assertEqual(body['code'], 'param_required', data)
            self.assertIsNone(body['message'], data)
            self.assertIsNone(body['detail'], data)

    def test_too_many_sources(self):
        sources = [{'id': f's{i}', 'filename': f'{i}.txt', 'group': 1} for i in range(11)]
        files = [_file(f'{i}.txt', OLD) for i in range(11)]
        r = self._post(sources, files)
        self.assertEqual(r.status_code, 400)
        body = r.json()
        self.assertEqual(body['code'], 'weight_workspace_too_large')
        self.assertEqual(body['which'], 'sources')

    def test_success_touches_only_activity_table(self):
        before = (DataFile.objects.count(), ParseHistory.objects.count())
        with CaptureQueriesContext(connection) as captured:
            r = self._post([{'id': 's1', 'filename': 'a.txt', 'group': 1}],
                           [_file('a.txt', OLD)])
        self.assertEqual(r.status_code, 200)
        self.assertEqual((DataFile.objects.count(), ParseHistory.objects.count()), before)
        touched = set()
        for query in captured.captured_queries:
            verb = query['sql'].lstrip().split(' ', 1)[0].upper()
            if verb in ('SELECT', 'INSERT', 'UPDATE', 'DELETE'):
                touched.add(query['sql'].split('"')[1])
        self.assertEqual(touched, {'personal_fileactivity'})
        activity = FileActivity.objects.get()
        self.assertEqual((activity.action, activity.subject_type), ('weight', 'weight'))

    def test_error_paths_zero_sql_and_no_media_writes(self):
        before = media_paths()
        with self.assertNumQueries(0):
            r = self.client.post(URL, data={'payload': '{oops', 'files': []}, format='multipart')
        self.assertEqual(r.status_code, 400)
        r = self._post([{'id': 's1', 'filename': 'bad.bin', 'group': 1}],
                       [_file('bad.bin', b'garbage')])
        self.assertEqual(r.status_code, 400)
        self.assertEqual(media_paths(), before)

    def test_no_models_or_migrations(self):
        from pathlib import Path
        pkg = Path(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))) / 'apps' / 'weight'
        self.assertFalse((pkg / 'models.py').exists())
        self.assertFalse((pkg / 'migrations').exists())
