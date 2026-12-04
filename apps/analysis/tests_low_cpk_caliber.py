"""低 CPK 判定口径（默认全量 / cpk_filtered=裁剪）在多端点的契约。

``cpk_filtered`` 跟随「异常值处理」开关：False=全量 CPK（不处理），
True=剔除 IQR 异常值后的 CPK（裁剪范围）。histogram 快/慢路径的口径在
``tests_chart_config``；本文件钉 multi_lot / correlation / correlation_matrix
三个端点也把同一旗标透传进共享缓存与 ``filter_test_items``。
"""
from django.test import SimpleTestCase

from apps.analysis.tests_chart_config import MultiFileCorrelationFilterApiTests as _Harness


class LowCpkCaliberApiTests(SimpleTestCase):
    """复用既有帧与请求桩，但只跑本文件定义的口径用例。

    不直接继承 ``MultiFileCorrelationFilterApiTests`` 的测试体：那会把它的
    十几个用例再跑一遍；这里只按名字借用它的 fixture 方法。
    """

    METADATA = _Harness.METADATA
    _frame = _Harness._frame
    _fake_objects = staticmethod(_Harness._fake_objects)
    _multi_lot = _Harness._multi_lot
    _correlation_request = _Harness._correlation_request

    def test_multi_lot_only_low_cpk_caliber_follows_cpk_filtered(self):
        """multi_lot 默认全量 CPK；cpk_filtered=true 才把异常值拉低的参数排除。"""
        frames = {1: (self._frame(), self.METADATA),
                  2: (self._frame(), self.METADATA)}
        raw = self._multi_lot(
            {'file_ids': [1, 2], 'only_low_cpk': True}, frames)
        self.assertEqual(raw.status_code, 200, raw.content)
        self.assertIn('ParamOutlierLow', raw.data['common_params'])

        filtered = self._multi_lot(
            {'file_ids': [1, 2], 'only_low_cpk': True, 'cpk_filtered': True},
            frames)
        self.assertEqual(filtered.status_code, 200, filtered.content)
        self.assertNotIn('ParamOutlierLow', filtered.data['common_params'])
        self.assertIn('ParamLowCpk', filtered.data['common_params'])

    def test_correlation_only_low_cpk_caliber_follows_cpk_filtered(self):
        """散点端点：默认全量；cpk_filtered=true 后只剩 ParamLowCpk 一个低 CPK。"""
        from apps.analysis.views import AnalysisViewSet
        payload = {'file_id': 1, 'param_x': 'ParamOutlierLow',
                   'param_y': 'ParamLowCpk', 'only_low_cpk': True}
        raw = AnalysisViewSet.as_view({'post': 'correlation'})(
            self._correlation_request(payload))
        raw.render()
        self.assertEqual(raw.status_code, 200, raw.content)

        filtered = AnalysisViewSet.as_view({'post': 'correlation'})(
            self._correlation_request({**payload, 'cpk_filtered': True}))
        filtered.render()
        self.assertEqual(filtered.status_code, 400, filtered.content)
        self.assertEqual(filtered.data.get('code'), 'no_valid_params')

    def test_correlation_matrix_only_low_cpk_caliber_follows_cpk_filtered(self):
        """矩阵端点：默认全量保留两个低 CPK 参数；裁剪口径只剩一个 → 400。"""
        from apps.analysis.views import StatisticsViewSet
        payload = {'file_id': 1, 'params': ['ParamLowCpk', 'ParamOutlierLow'],
                   'only_low_cpk': True}
        raw = StatisticsViewSet.as_view({'post': 'correlation_matrix'})(
            self._correlation_request(payload))
        raw.render()
        self.assertEqual(raw.status_code, 200, raw.content)

        filtered = StatisticsViewSet.as_view({'post': 'correlation_matrix'})(
            self._correlation_request({**payload, 'cpk_filtered': True}))
        filtered.render()
        self.assertEqual(filtered.status_code, 400, filtered.content)
        self.assertEqual(filtered.data.get('code'), 'need_at_least_2_params')
