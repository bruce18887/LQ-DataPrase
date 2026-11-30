"""散点端点的 only_low_cpk 必须在 die 去重帧上算，与相关矩阵同口径（PRD-02）。

``only_low_cpk``（前端勾选「仅显示低CPK项」）保留的是**在低 CPK 集合里**的参数
（``filter_test_items``：``p not in low_cpk_items`` 即丢），所以「口径不同」的
可见后果是：同一只 CP 重测文件，散点按原始行帧算出来的集合与矩阵按 die 帧算的
不一样，两边留下的参数因此不同（``docs/reference/release-readiness-1.0.md`` §4.3）。

``test/backend/test_duplicate_coordinates.py`` 已 561 行（600 行闸），本批
不在那里加行；夹具形状与该文件的 CP 重测用例同源。

2026-11-30 ANALYSIS-2 追加 ``CorrelationScatterPairingTests``（同一条散点链路、
同一个 600 行闸，故并到本文件而不是再开一个模块）：钉「两轴对齐必须位置化」。

runner: ``manage.py test test.backend.test_correlation_scatter_low_cpk``
"""

import types
from unittest import mock

import numpy as np
import pandas as pd
from django.test import SimpleTestCase

from apps.analysis.services.data_services import compute_correlation_scatter
from apps.analysis.services.statistics import filter_finite, get_1d_from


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


class CorrelationScatterPairingTests(SimpleTestCase):
    """ANALYSIS-2/S3：两轴对齐必须**位置化**，重复 index 标签不得交叉配对。

    ``dedupe_by_coordinate`` 保留原始 index（解析器给的行号可以重复），而老写法是
    两个 ``filter_finite`` 结果各自丢行后用 ``index.intersection`` + ``.loc[标签]``
    对齐：同一标签命中多行 ⇒ A 行的 x 配到 B 行的 y（凭空造出一个 die），``n`` 与
    点数还会各说各话（n 取交集长度、点取 `.loc` 展开后的长度）。带 Site 列时布尔掩码
    长度不匹配直接 ``IndexError`` → 500（lessons 2026-11-28「位置 ≠ 索引」同源）。

    判据形状沿用 ``test/backend/test_wafer_finite_coords.py``：既断正确配对，也**就地
    重演**错误写法产出什么，避免「只是没崩」。
    """

    def test_duplicate_index_labels_do_not_cross_pair_rows(self):
        # 第 1 行只有 x 有限、第 2 行只有 y 有限：标签化会把它们配成 (1.0, 2.0)
        df = pd.DataFrame({'P': [1.0, np.nan, 3.0], 'Q': [np.nan, 2.0, 6.0]},
                          index=[7, 7, 7])

        out = compute_correlation_scatter(df, 'P', 'Q')

        self.assertEqual(out['n'], 1)
        self.assertEqual(out['series_data'],
                         [{'name': 'Data', 'data': [[3.0, 6.0]]}])
        # n<=2 时 r 无定义（保持默认 0.0 / p=None），但绝不能用幻影点凑样本
        self.assertEqual(out['pearson_r'], 0.0)
        self.assertIsNone(out['p_value'])

    def test_duplicate_labels_with_site_column_do_not_raise(self):
        # 老写法在这里 IndexError（site 掩码长度来自 .loc 展开，x/y 不是）→ 500
        df = pd.DataFrame({'Site': ['1', '2', '1'],
                           'P': [1.0, 2.0, np.nan],
                           'Q': [2.0, 4.0, 6.0]}, index=[3, 3, 3])

        out = compute_correlation_scatter(df, 'P', 'Q')

        self.assertEqual(out['n'], 2)
        self.assertEqual(out['series_data'], [
            {'name': 'Site 1', 'data': [[1.0, 2.0]]},
            {'name': 'Site 2', 'data': [[2.0, 4.0]]}])

    def test_repeat_labels_keep_n_and_point_count_identical(self):
        # 全行两轴都有限：n 必须等于点数，且 r 按真实样本算（标签化 n=1 ⇒ r 恒 0）
        df = pd.DataFrame({'P': [1.0, 2.0, 3.0], 'Q': [10.0, 20.0, 30.0]},
                          index=[5, 5, 5])

        out = compute_correlation_scatter(df, 'P', 'Q')
        pts = out['series_data'][0]['data']

        self.assertEqual(out['n'], 3)
        self.assertEqual(len(pts), out['n'])
        self.assertEqual(pts, [[1.0, 10.0], [2.0, 20.0], [3.0, 30.0]])
        self.assertEqual(out['pearson_r'], 1.0)

    def test_nonfinite_axis_drops_the_whole_row_even_with_repeat_labels(self):
        # 数值入口卫生（R4①）：±inf 与 NaN 一样不算一对，且过滤是位置化的
        df = pd.DataFrame({'P': [1.0, np.inf, 3.0], 'Q': [10.0, 20.0, -np.inf]},
                          index=[9, 9, 9])

        out = compute_correlation_scatter(df, 'P', 'Q')

        self.assertEqual(out['n'], 1)
        self.assertEqual(out['series_data'],
                         [{'name': 'Data', 'data': [[1.0, 10.0]]}])

    def test_label_intersection_would_cross_pair_duplicate_labels(self):
        """把位置化改回「交集 + ``.loc[标签]``」会怎样——在本用例里重演一遍。

        期望值不是推出来的：幻影点 (1.0, 2.0) 是标签 7 的两行交叉配出来的产物。
        """
        df = pd.DataFrame({'P': [1.0, np.nan, 3.0], 'Q': [np.nan, 2.0, 6.0]},
                          index=[7, 7, 7])
        out = compute_correlation_scatter(df, 'P', 'Q')

        x_series = filter_finite(get_1d_from(df, 'P'))
        y_series = filter_finite(get_1d_from(df, 'Q'))
        common_idx = x_series.index.intersection(y_series.index)
        # 交集只剩 1 个标签，但每个标签展开成 2 行 ⇒ n 与点数从这一步开始分叉
        self.assertEqual(list(common_idx), [7])
        phantom = [[float(a), float(b)] for a, b in
                   zip(x_series.loc[common_idx], y_series.loc[common_idx])]
        self.assertEqual(phantom, [[1.0, 2.0], [3.0, 6.0]])
        self.assertEqual(out['series_data'][0]['data'], [[3.0, 6.0]],
                         '生产输出必须只剩真实那一行')
        self.assertEqual(out['n'], 1)

    def test_unique_index_pairing_is_unchanged(self):
        """特征化：标签唯一时位置化与老写法同解（本批不改正常帧的口径）。"""
        df = pd.DataFrame({'X_COORD': [0.0, 1.0, 2.0, 3.0],
                           'Y_COORD': [0.0, 1.0, 2.0, 3.0],
                           'P': [1.0, np.nan, 3.0, 4.0],
                           'Q': [10.0, 20.0, np.inf, 40.0]})

        out = compute_correlation_scatter(df, 'P', 'Q')

        # 两轴都有限：行 0、行 3（无坐标列 → 去重 no-op）
        self.assertEqual(out['n'], 2)
        self.assertEqual(out['series_data'][0]['data'],
                         [[1.0, 10.0], [4.0, 40.0]])
        self.assertFalse(out['dedupe']['applied'])
