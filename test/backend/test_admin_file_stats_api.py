"""管理员文件统计端点：只统计目标用户，不混磁盘口径。"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings.unit')

import django  # noqa: E402

django.setup()

from django.test import TestCase  # noqa: E402
from rest_framework.test import APIClient  # noqa: E402

from apps.accounts.models import User  # noqa: E402
from apps.datafiles.models import DataFile  # noqa: E402

STATS_URL = '/api/v1/admin/files/stats/'
PASSWORD = 'x-pass-12345678'


class AdminFileStatsTests(TestCase):
    def setUp(self):
        self.admin = User.objects.create_user(
            'stats_admin', 'sa@localhost', PASSWORD, role='administrator')
        self.plain = User.objects.create_user('stats_plain', 'sp@localhost', PASSWORD)
        self.target = User.objects.create_user('stats_target', 'st@localhost', PASSWORD)
        self._file(self.target, 'a.csv', 'CTA8290D', hidden=False)
        self._file(self.target, 'b.csv', 'ETS88', hidden=True)
        self._file(self.admin, 'own.csv', 'STS8200', hidden=False)

    def _file(self, owner, filename, fmt, *, hidden):
        return DataFile.objects.create(
            owner=owner, filename=filename,
            file_path=f'data/{owner.username}/single/{filename}',
            file_size=128, format_type=fmt, status='ready', is_hidden=hidden,
        )

    def _client(self, user=None):
        client = APIClient()
        if user is not None:
            client.force_authenticate(user=user)
        return client

    def test_counts_only_target_owner(self):
        resp = self._client(self.admin).get(STATS_URL, {'owner_id': self.target.id})
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual(resp.data, {
            'file_count': 2,
            'hidden_count': 1,
            'by_format': {'CTA8290D': 1, 'ETS88': 1},
        })

    def test_permissions(self):
        self.assertEqual(
            self._client(self.plain).get(STATS_URL, {'owner_id': self.target.id}).status_code,
            403,
        )
        self.assertEqual(
            self._client().get(STATS_URL, {'owner_id': self.target.id}).status_code,
            401,
        )

    def test_missing_or_bad_owner_id_is_validation_error(self):
        for params in ({}, {'owner_id': 'abc'}):
            resp = self._client(self.admin).get(STATS_URL, params)
            self.assertEqual(resp.status_code, 400, resp.content)
            self.assertEqual(resp.data['code'], 'validation_error')
