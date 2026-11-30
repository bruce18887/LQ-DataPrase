import os
import sys
import types
from unittest.mock import patch

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings.unit')

import django
django.setup()

import numpy as np
import pandas as pd
from django.contrib.auth import get_user_model
from django.test import SimpleTestCase, TestCase
from django.urls import resolve
from rest_framework.test import APIRequestFactory, force_authenticate

from apps.analysis import test_support
from apps.analysis.test_support import fake_datafile
from apps.analysis.views import AnalysisViewSet
from apps.datafiles.models import DataFile


def _user():
    return types.SimpleNamespace(
        pk=1, is_authenticated=True, is_active=True, is_anonymous=False,
        is_staff=False, is_superuser=False, settings=None,
    )


class SpcRouteTests(SimpleTestCase):
    def test_spc_urls_resolve_to_the_expected_actions(self):
        cases = (
            ('/api/v1/analysis/spc/capability/', 'analysis-spc-capability', 'spc_capability'),
            ('/api/v1/analysis/spc/imr/', 'analysis-spc-imr', 'spc_imr'),
        )
        for path, url_name, action_name in cases:
            with self.subTest(path=path):
                match = resolve(path)
                self.assertIs(match.func.cls, AnalysisViewSet)
                self.assertEqual(match.url_name, url_name)
                self.assertEqual(match.func.actions, {'post': action_name})


class SpcApiTests(SimpleTestCase):
    def setUp(self):
        self.df = pd.DataFrame({
            'Serial_No': [f'S{i}' for i in range(250)],
            'SW_Bin': [1] * 250,
            'P': np.linspace(9.8, 10.2, 250),
        })
        self.md = {'format': 'CTA8280F', 'mins': {'P': '9'}, 'maxs': {'P': '11'}}
        self.restore = test_support.patch_df_loader(self.df, fake_datafile(), self.md)
        self.addCleanup(self.restore)

    def _post(self, action, payload):
        request = APIRequestFactory().post('/api/v1/analysis/x/', payload, format='json')
        force_authenticate(request, user=_user())
        response = AnalysisViewSet.as_view({'post': action})(request)
        response.render()
        return response

    def test_capability_returns_three_buckets_and_tail(self):
        response = self._post('spc_capability', {'file_id': 1, 'param': 'P', 'bucket_size': 100})
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.data['file_id'], 1)
        self.assertEqual(response.data['filename'], 'fake.csv')
        self.assertEqual([p['total_n'] for p in response.data['points']], [100, 100, 50])
        self.assertTrue(response.data['points'][-1]['is_tail'])
        self.assertEqual(response.data['meta']['formula_note'], '现行总体 σ 口径（ddof=0）')
        self.assertEqual(response.data['meta']['bin1_only'], False)
        self.assertEqual(response.data['excluded_row_count'], 0)

    def test_capability_uses_account_cpk_thresholds(self):
        user = _user()
        user.settings = types.SimpleNamespace(
            cpk_a_threshold=1.8, cpk_b_threshold=1.6, cpk_c_threshold=1.2,
        )
        request = APIRequestFactory().post(
            '/api/v1/analysis/spc/capability/',
            {'file_id': 1, 'param': 'P'}, format='json',
        )
        force_authenticate(request, user=user)
        response = AnalysisViewSet.as_view({'post': 'spc_capability'})(request)
        response.render()
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(
            [response.data['meta'][key] for key in ('cpk_a', 'cpk_b', 'cpk_c')],
            [1.8, 1.6, 1.2],
        )

    def test_imr_returns_limits_and_points(self):
        response = self._post('spc_imr', {'file_id': 1, 'param': 'P'})
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.data['file_id'], 1)
        self.assertEqual(response.data['filename'], 'fake.csv')
        self.assertEqual(response.data['param'], 'P')
        self.assertEqual(response.data['excluded_row_count'], 0)
        self.assertFalse(response.data['bin1_only'])
        self.assertFalse(response.data['insufficient_data'])
        self.assertEqual(response.data['limits']['mr_lcl'], 0.0)
        self.assertGreater(len(response.data['points']), 0)

    def test_imr_ignores_bucket_size(self):
        response = self._post('spc_imr', {
            'file_id': 1, 'param': 'P', 'bucket_size': 10,
        })
        self.assertEqual(response.status_code, 200, response.content)
        self.assertFalse(response.data['insufficient_data'])

    def test_imr_filters_before_calculation(self):
        self.df.loc[0:49, 'SW_Bin'] = 2
        response = self._post('spc_imr', {
            'file_id': 1,
            'param': 'P',
            'bin1_only': True,
            'exclusions': [{'kind': 'serials', 'serials': [f'S{i}' for i in range(50, 100)]}],
        })
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.data['excluded_row_count'], 50)
        self.assertTrue(response.data['bin1_only'])
        self.assertEqual(response.data['sampling']['total_points'], 150)

    def test_imr_insufficient_data_is_422(self):
        self.df.drop(index=self.df.index[19:], inplace=True)
        response = self._post('spc_imr', {'file_id': 1, 'param': 'P'})
        self.assertEqual(response.status_code, 422, response.content)
        self.assertEqual(response.data['code'], 'insufficient_data')

    def test_imr_one_to_nineteen_valid_values_remain_insufficient_data(self):
        for count in (1, 19):
            with self.subTest(count=count):
                self.df['P'] = np.arange(250, dtype=float)
                self.df.loc[count:, 'P'] = np.nan
                response = self._post('spc_imr', {'file_id': 1, 'param': 'P'})
                self.assertEqual(response.status_code, 422, response.content)
                self.assertEqual(response.data['code'], 'insufficient_data')

    def test_imr_no_valid_values_is_422(self):
        self.df.drop(index=self.df.index[20:], inplace=True)
        cases = {
            'nan': np.full(20, np.nan),
            'positive_inf': np.full(20, np.inf),
            'negative_inf': np.full(20, -np.inf),
            'non_numeric': ['bad'] * 20,
            'mixed_invalid': [np.nan, np.inf, -np.inf, 'bad'] * 5,
        }
        for name, values in cases.items():
            with self.subTest(values=name):
                self.df['P'] = values
                response = self._post('spc_imr', {'file_id': 1, 'param': 'P'})
                self.assertEqual(response.status_code, 422, response.content)
                self.assertEqual(response.data['code'], 'no_valid_values')

    def test_exclusions_error_code_is_preserved(self):
        for action in ('spc_capability', 'spc_imr'):
            with self.subTest(action=action):
                response = self._post(action, {
                    'file_id': 1, 'param': 'P', 'exclusions': {'kind': 'serials'},
                })
                self.assertEqual(response.status_code, 400, response.content)
                self.assertEqual(response.data['code'], 'invalid_exclusions')

    def test_empty_exclusions_error_code_is_preserved(self):
        for action in ('spc_capability', 'spc_imr'):
            with self.subTest(action=action):
                response = self._post(action, {
                    'file_id': 1,
                    'param': 'P',
                    'exclusions': [{'kind': 'serials', 'serials': self.df['Serial_No'].tolist()}],
                })
                self.assertEqual(response.status_code, 400, response.content)
                self.assertEqual(response.data['code'], 'empty_exclusions')

    def test_invalid_bucket_size_is_400(self):
        response = self._post('spc_capability', {'file_id': 1, 'param': 'P', 'bucket_size': 10})
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.data['code'], 'validation_error')

    def test_bucket_size_rejects_bool_and_non_integer_values(self):
        for value in (True, 20.5, '100.5', 'bad', None, '', [], {}):
            with self.subTest(value=value):
                response = self._post('spc_capability', {
                    'file_id': 1, 'param': 'P', 'bucket_size': value,
                })
                self.assertEqual(response.status_code, 400, response.content)
                self.assertEqual(response.data['code'], 'validation_error')

    def test_bucket_size_accepts_integer_strings_and_boundaries(self):
        for value, expected in (('20', 20), (20, 20), (1000, 1000), ('1000', 1000)):
            with self.subTest(value=value):
                response = self._post('spc_capability', {
                    'file_id': 1, 'param': 'P', 'bucket_size': value,
                })
                self.assertEqual(response.status_code, 200, response.content)
                self.assertEqual(response.data['meta']['bucket_size'], expected)

    def test_missing_or_blank_param_is_validation_error(self):
        payloads = (
            {'file_id': 1},
            {'file_id': 1, 'param': ''},
            {'file_id': 1, 'param': '   '},
        )
        for action in ('spc_capability', 'spc_imr'):
            for payload in payloads:
                with self.subTest(action=action, payload=payload):
                    response = self._post(action, payload)
                    self.assertEqual(response.status_code, 400, response.content)
                    self.assertEqual(response.data['code'], 'validation_error')

    def test_unknown_param_is_validation_error(self):
        for action in ('spc_capability', 'spc_imr'):
            with self.subTest(action=action):
                response = self._post(action, {'file_id': 1, 'param': 'MISSING'})
                self.assertEqual(response.status_code, 400, response.content)
                self.assertEqual(response.data['code'], 'validation_error')

    def test_non_string_param_is_validation_error(self):
        for action in ('spc_capability', 'spc_imr'):
            for value in (['P'], [], {}, 0, 1, True):
                with self.subTest(action=action, value=value):
                    response = self._post(action, {'file_id': 1, 'param': value})
                    self.assertEqual(response.status_code, 400, response.content)
                    self.assertEqual(response.data['code'], 'validation_error')

    def test_missing_spec_is_422(self):
        self.md['maxs']['P'] = 'Max'
        response = self._post('spc_capability', {'file_id': 1, 'param': 'P'})
        self.assertEqual(response.status_code, 422)
        self.assertEqual(response.data['code'], 'no_valid_spec')

    def test_bin1_filter_runs_before_bucketing(self):
        self.df.loc[0:49, 'SW_Bin'] = 2
        response = self._post('spc_capability', {
            'file_id': 1, 'param': 'P', 'bucket_size': 100, 'bin1_only': True,
        })
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.data['summary']['total_rows'], 200)
        self.assertEqual([p['total_n'] for p in response.data['points']], [100, 100])
        self.assertTrue(response.data['meta']['bin1_only'])

    def test_exclusions_run_before_bucketing(self):
        response = self._post('spc_capability', {
            'file_id': 1,
            'param': 'P',
            'bucket_size': 100,
            'exclusions': [{'kind': 'serials', 'serials': [f'S{i}' for i in range(50)]}],
        })
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(response.data['excluded_row_count'], 50)
        self.assertEqual(response.data['summary']['total_rows'], 200)

    def test_no_valid_values_is_422(self):
        self.df['P'] = np.nan
        response = self._post('spc_capability', {'file_id': 1, 'param': 'P'})
        self.assertEqual(response.status_code, 422)
        self.assertEqual(response.data['code'], 'no_valid_values')


class SpcOwnershipApiTests(TestCase):
    def setUp(self):
        user_model = get_user_model()
        self.owner = user_model.objects.create_user(username='spc-owner')
        self.other = user_model.objects.create_user(username='spc-other')
        self.datafile = DataFile.objects.create(
            owner=self.owner,
            filename='owned.csv',
            file_path='unused-owned.csv',
            file_size=0,
            format_type='CTA8290D',
        )
        self.df = pd.DataFrame({
            'Serial_No': [f'S{i}' for i in range(20)],
            'SW_Bin': [1] * 20,
            'P': np.linspace(9.8, 10.2, 20),
        })
        self.metadata = {'format': 'CTA8290D', 'mins': {'P': '9'}, 'maxs': {'P': '11'}}
        cache_patch = patch(
            'apps.analysis.views._helpers.get_cached_parsed_file',
            return_value=(self.df, self.metadata, self.datafile.format_type),
        )
        self.cache = cache_patch.start()
        self.addCleanup(cache_patch.stop)

    def _post(self, action, payload, user):
        request = APIRequestFactory().post('/api/v1/analysis/x/', payload, format='json')
        force_authenticate(request, user=user)
        response = AnalysisViewSet.as_view({'post': action})(request)
        response.render()
        return response

    def test_owned_file_returns_200_and_cache_receives_owner_id(self):
        for action in ('spc_capability', 'spc_imr'):
            with self.subTest(action=action):
                self.cache.reset_mock()
                response = self._post(action, {'file_id': self.datafile.pk, 'param': 'P'}, self.owner)
                self.assertEqual(response.status_code, 200, response.content)
                self.cache.assert_called_once_with(
                    self.datafile.pk, self.owner.pk, self.datafile,
                )

    def test_other_users_and_missing_files_return_404_without_reading_cache(self):
        cases = {
            'other_owner': self.datafile.pk,
            'missing': self.datafile.pk + 1,
        }
        for name, file_id in cases.items():
            user = self.other if name == 'other_owner' else self.owner
            for action in ('spc_capability', 'spc_imr'):
                with self.subTest(case=name, action=action):
                    response = self._post(action, {'file_id': file_id, 'param': 'P'}, user)
                    self.assertEqual(response.status_code, 404, response.content)
                    self.assertEqual(response.data['code'], 'not_found')
                    self.cache.assert_not_called()

    def test_missing_or_invalid_file_id_is_validation_error_without_reading_cache(self):
        payloads = (
            {'param': 'P'},
            {'file_id': 'bad', 'param': 'P'},
            {'file_id': [], 'param': 'P'},
            # ANALYSIS-5/S8/S9：这些形状过去**不会**被判无效 —— `1.9`/`True` 被
            # `int()` 折成主键 1（本夹具里没有那一行，于是走 404 旁路，`cache 未
            # 被调用` 也一起失效），`10**1000` 同。`Infinity` 字面量进不了 JSON body
            # （DRF 的 renderer strict=True，发送侧就抛），这里用它可达的字符串形。
            {'file_id': 1.9, 'param': 'P'},
            {'file_id': True, 'param': 'P'},
            {'file_id': 'Infinity', 'param': 'P'},
            {'file_id': 10 ** 1000, 'param': 'P'},
            {'file_id': str(10 ** 1000), 'param': 'P'},
        )
        for payload in payloads:
            for action in ('spc_capability', 'spc_imr'):
                with self.subTest(action=action, payload=payload):
                    response = self._post(action, payload, self.owner)
                    self.assertEqual(response.status_code, 400, response.content)
                    self.assertEqual(response.data['code'], 'validation_error')
                    self.cache.assert_not_called()

    def test_loader_missing_or_parse_failure_is_not_found(self):
        for fmt in (None, self.datafile.format_type):
            for action in ('spc_capability', 'spc_imr'):
                with self.subTest(fmt=fmt, action=action):
                    self.cache.reset_mock()
                    self.cache.return_value = (None, None, fmt)
                    response = self._post(
                        action, {'file_id': self.datafile.pk, 'param': 'P'}, self.owner,
                    )
                    self.assertEqual(response.status_code, 404, response.content)
                    self.assertEqual(response.data['code'], 'not_found')
                    self.cache.assert_called_once_with(
                        self.datafile.pk, self.owner.pk, self.datafile,
                    )
