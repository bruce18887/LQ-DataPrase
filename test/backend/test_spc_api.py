import os
import sys
import types

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings.unit')

import django
django.setup()

import numpy as np
import pandas as pd
from django.test import SimpleTestCase
from django.urls import resolve
from rest_framework.test import APIRequestFactory, force_authenticate

from apps.analysis import test_support
from apps.analysis.test_support import fake_datafile
from apps.analysis.views import AnalysisViewSet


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

    def test_param_is_required(self):
        for action in ('spc_capability', 'spc_imr'):
            with self.subTest(action=action):
                response = self._post(action, {'file_id': 1})
                self.assertEqual(response.status_code, 400, response.content)
                self.assertEqual(response.data['code'], 'param_required')

    def test_unknown_param_is_400(self):
        for action in ('spc_capability', 'spc_imr'):
            with self.subTest(action=action):
                response = self._post(action, {'file_id': 1, 'param': 'MISSING'})
                self.assertEqual(response.status_code, 400, response.content)
                self.assertEqual(response.data['code'], 'param_not_found')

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
