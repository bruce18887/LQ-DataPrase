"""散点端点的 only_low_cpk 必须在 die 去重帧上算，与相关矩阵同口径（PRD-02）。

``only_low_cpk``（前端勾选「仅显示低CPK项」）保留的是**在低 CPK 集合里**的参数
（``filter_test_items``：``p not in low_cpk_items`` 即丢），所以「口径不同」的
可见后果是：同一只 CP 重测文件，散点按原始行帧算出来的集合与矩阵按 die 帧算的
不一样，两边留下的参数因此不同（``docs/reference/release-readiness-1.0.md`` §4.3）。

``test/backend/test_duplicate_coordinates.py`` 已 561 行（600 行闸），本批
不在那里加行；夹具形状与该文件的 CP 重测用例同源。

runner: ``manage.py test test.backend.test_correlation_scatter_low_cpk``
"""

import types
from unittest import mock

import pandas as pd
from django.test import SimpleTestCase


class CorrelationScatterLowCpkDieFrameTests(SimpleTestCase):
    _META = {
        'format': 'CTA8290D',
        'mins': {'P1': '0', 'P2': '9'},
        'maxs': {'P1': '10', 'P2': '11'},
        'units': {},
    }

    def setUp(self):
        # 低 CPK 集合按「内容坐标 + frame_key」缓存；测试替身没有 file_path，
        # 键退化成 (datafile.id, 0, 0, ...) ⇒ 本类用例共用一条键。泄漏会让
        # 判据假绿（集合被前一条用例占用，die 帧判据根本没执行），清缓存仍承重。
        # 前后各清一次，每条判据都真算。
        from apps.analysis.views._helpers import _low_cpk_cache

        _low_cpk_cache.clear()
        self.addCleanup(_low_cpk_cache.clear)

    def _post(self, df, payload):
        from rest_framework.test import APIRequestFactory, force_authenticate
        from apps.analysis.test_support import fake_datafile, patch_df_loader
        from apps.analysis.views import AnalysisViewSet

        restore = patch_df_loader(df, fake_datafile(), self._META)
        self.addCleanup(restore)
        request = APIRequestFactory().post(
            '/api/v1/analysis/correlation/', payload, format='json')
        force_authenticate(request, user=types.SimpleNamespace(
            pk=1, is_authenticated=True, is_active=True, is_anonymous=False,
            is_staff=False, is_superuser=False))
        response = AnalysisViewSet.as_view({'post': 'correlation'})(request)
        response.render()
        return response

    def _post_matrix(self, df, payload):
        from rest_framework.test import APIRequestFactory, force_authenticate
        from apps.analysis.test_support import fake_datafile, patch_df_loader
        from apps.analysis.views import StatisticsViewSet

        restore = patch_df_loader(df, fake_datafile(), self._META)
        self.addCleanup(restore)
        request = APIRequestFactory().post(
            '/api/v1/statistics/correlation_matrix/', payload, format='json')
        force_authenticate(request, user=types.SimpleNamespace(
            pk=1, is_authenticated=True, is_active=True, is_anonymous=False,
            is_staff=False, is_superuser=False))
        response = StatisticsViewSet.as_view(
            {'post': 'correlation_matrix'})(request)
        response.render()
        return response

    def _duplicate_frame(self):
        # 5 行 / 3 die：前两行是 (1,1)/(2,2) 的旧重测，去重保留行序最后一条。
        # die 帧 P1=[8.0,8.5,9.0]、P2=[10.6,10.7,10.8] → CPK≈1.22（ddof=0；
        # 默认 1.33 下余量约 8%）⇒ 两者都在低 CPK 集合里；
        # 原始行帧 CPK≈1.58 ⇒ 集合为空。
        # 若按原始行帧判（旧口径），两个参数都被筛掉 → 400。
        return pd.DataFrame({
            'X_COORD': [1, 2, 1, 2, 3],
            'Y_COORD': [1, 2, 1, 2, 3],
            'P1': [8.5, 8.5, 8.0, 8.5, 9.0],
            'P2': [10.65, 10.65, 10.6, 10.7, 10.8],
        })

    def test_only_low_cpk_uses_die_frame_cpk(self):
        resp = self._post(self._duplicate_frame(), {
            'file_id': 1, 'param_x': 'P1', 'param_y': 'P2',
            'only_low_cpk': True,
        })

        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual(resp.data['n'], 3)
        self.assertAlmostEqual(resp.data['pearson_r'], 1.0, places=6)
        self.assertEqual(resp.data['dedupe'], {
            'applied': True, 'rows_before': 5, 'rows_after': 3,
            'removed': 2, 'duplicate_coords': 2})

    def test_call_site_uses_coord_dedupe_frame_key(self):
        from apps.analysis.views import correlation_scatter_views as csv

        with mock.patch.object(
                csv, 'cached_low_cpk_items',
                return_value={'P1', 'P2'}) as spy:
            resp = self._post(self._duplicate_frame(), {
                'file_id': 1, 'param_x': 'P1', 'param_y': 'P2',
                'only_low_cpk': True,
            })

        self.assertEqual(resp.status_code, 200, resp.content)
        spy.assert_called_once()
        pos, kwargs = spy.call_args
        self.assertEqual(len(pos[1]), 3, '低 CPK 必须在去重帧上算')
        self.assertEqual(kwargs.get('frame_key'), 'coord-dedupe')

    def test_matrix_selects_the_same_params_on_the_die_frame(self):
        df = self._duplicate_frame()
        scatter = self._post(df, {
            'file_id': 1, 'param_x': 'P1', 'param_y': 'P2',
            'only_low_cpk': True,
        })
        self.assertEqual(scatter.status_code, 200, scatter.content)

        # 缓存键只认「文件 + frame_key」、不认帧内容：这里不清，先跑的散点会把
        # 自己的集合喂给矩阵，矩阵退回原始帧也照样 200（假绿）。清掉才是两条
        # 请求各自真算 —— 任一端按原始行帧判都拿不到两个参数。
        from apps.analysis.views._helpers import _low_cpk_cache

        _low_cpk_cache.clear()

        matrix = self._post_matrix(df, {
            'file_id': 1, 'params': ['P1', 'P2'], 'only_low_cpk': True,
        })
        self.assertEqual(matrix.status_code, 200, matrix.content)
        self.assertEqual(set(matrix.data['params']), {'P1', 'P2'})

    def test_non_coordinate_file_is_unchanged(self):
        # 无坐标列 ⇒ 去重 no-op；两个参数本来就低 CPK，勾选后仍应双双留下。
        df = pd.DataFrame({
            'P1': [1.0, 2.0, 3.0],
            'P2': [10.6, 10.7, 10.8],
        })
        resp = self._post(df, {
            'file_id': 1, 'param_x': 'P1', 'param_y': 'P2',
            'only_low_cpk': True,
        })
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual(resp.data['n'], 3)
        self.assertEqual(resp.data['dedupe'], {
            'applied': False, 'rows_before': 3, 'rows_after': 3,
            'removed': 0, 'duplicate_coords': 0})
