"""相关性散点 meta（单位 + 规格限）回归测试（2026-12-14）。

散点明细卡需要展示两个测试项各自的单位与 RDL 规格限。口径：

- ``unit`` 直接取 ``metadata['units']``（缺失为空串）；
- ``lower_limit``/``upper_limit`` 走 ``resolve_spec_limits``——占位 ``'Max'``/
  ``'Min'``、空串、缺失一律 None，不得伪装成 0 或数据极值（与直方图
  ``lower_limit`` 口径同源）；
- 无 metadata 时给空 meta（前端据此隐藏注记/限值线）。

运行：``manage.py test test.backend.test_correlation_scatter_meta``
"""
import pandas as pd
from django.test import SimpleTestCase

from apps.analysis.services.data_services import compute_correlation_scatter


class CorrelationScatterMetaTests(SimpleTestCase):
    """compute_correlation_scatter 的 x_meta/y_meta 契约。"""

    @staticmethod
    def _df() -> pd.DataFrame:
        return pd.DataFrame({'X': [1.0, 2.0, 3.0, 4.0], 'Y': [2.0, 4.0, 6.0, 8.0]})

    def test_both_sides_limits_and_units(self):
        meta = {
            'mins': {'X': '0.5', 'Y': '-1'},
            'maxs': {'X': '1.5', 'Y': '1'},
            'units': {'X': 'V', 'Y': 'mV'},
        }
        out = compute_correlation_scatter(self._df(), 'X', 'Y', meta)
        self.assertEqual(
            out['x_meta'],
            {'unit': 'V', 'lower_limit': 0.5, 'upper_limit': 1.5})
        self.assertEqual(
            out['y_meta'],
            {'unit': 'mV', 'lower_limit': -1.0, 'upper_limit': 1.0})

    def test_one_sided_and_placeholder_limits_become_none(self):
        # 'Max' 是真实文件里的字面占位（Test_Time 形态），必须解析成 None，
        # 不能回退成数据极值或 0
        meta = {
            'mins': {'X': '0.5', 'Y': ''},
            'maxs': {'X': 'Max', 'Y': '2'},
            'units': {},
        }
        out = compute_correlation_scatter(self._df(), 'X', 'Y', meta)
        self.assertEqual(out['x_meta']['lower_limit'], 0.5)
        self.assertIsNone(out['x_meta']['upper_limit'])
        self.assertIsNone(out['y_meta']['lower_limit'])
        self.assertEqual(out['y_meta']['upper_limit'], 2.0)
        self.assertEqual(out['x_meta']['unit'], '')

    def test_no_metadata_returns_empty_meta(self):
        out = compute_correlation_scatter(self._df(), 'X', 'Y')
        empty = {'unit': '', 'lower_limit': None, 'upper_limit': None}
        self.assertEqual(out['x_meta'], empty)
        self.assertEqual(out['y_meta'], empty)

    def test_limits_rounded_like_histogram(self):
        meta = {
            'mins': {'X': '0.123456789'},
            'maxs': {'X': '1.987654321'},
            'units': {'X': 'mA'},
        }
        out = compute_correlation_scatter(self._df(), 'X', 'Y', meta)
        self.assertEqual(out['x_meta']['lower_limit'], 0.123457)
        self.assertEqual(out['x_meta']['upper_limit'], 1.987654)
