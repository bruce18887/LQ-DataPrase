"""T1：测试项普查缓存（每文件一次、随内容坐标失效、失败形状不拦计算）。"""
import os
import sys
import tempfile
from types import SimpleNamespace
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings.unit')

import django  # noqa: E402

django.setup()

import pandas as pd  # noqa: E402
from django.test import SimpleTestCase  # noqa: E402

from apps.datafiles import census_cache  # noqa: E402
from apps.datafiles.census_cache import (  # noqa: E402
    clear_test_item_census_cache,
    get_cached_test_item_census,
)


def _meta():
    return {
        'format': 'CTA8290D',
        'mins': {'A': '0'},
        'maxs': {'A': '2'},
    }


def _frame():
    return pd.DataFrame({'SW_Bin': [99, 1], 'A': [3.0, 1.0]})


def _kick_mtime(path):
    st = os.stat(path)
    os.utime(path, ns=(st.st_atime_ns, st.st_mtime_ns + 2_000_000_000))


class CensusCacheTests(SimpleTestCase):
    def setUp(self):
        fd, self.path = tempfile.mkstemp(suffix='.csv')
        os.write(fd, b'x')
        os.close(fd)
        self.addCleanup(os.unlink, self.path)
        self.datafile = SimpleNamespace(
            id=1, owner_id=1, file_path=self.path, format_type='CTA8290D')
        self.df = _frame()
        self.meta = _meta()
        self.fail_data = ([0], ['A'], {0: ['A', 'SW_Bin']}, {})
        clear_test_item_census_cache()
        self.addCleanup(clear_test_item_census_cache)
        self.patcher = mock.patch.object(
            census_cache, 'get_cached_fail_data', return_value=self.fail_data)
        self.patcher.start()
        self.addCleanup(self.patcher.stop)

    def _call(self):
        return get_cached_test_item_census(self.datafile, self.df, self.meta)

    def test_second_call_reuses_the_same_object(self):
        with mock.patch.object(
                census_cache, 'calculate_test_item_census',
                wraps=census_cache.calculate_test_item_census) as spy:
            first = self._call()
            second = self._call()
        self.assertIs(second, first, '同内容坐标必须命中同一份缓存对象')
        self.assertEqual(spy.call_count, 1, '每文件只该算一次')

    def test_mtime_change_invalidates(self):
        with mock.patch.object(
                census_cache, 'calculate_test_item_census',
                wraps=census_cache.calculate_test_item_census) as spy:
            first = self._call()
            _kick_mtime(self.path)
            second = self._call()
        self.assertEqual(spy.call_count, 2, '盘上内容变了必须换键重算')
        self.assertIsNot(second, first)
        self.assertEqual(first, second, '同帧同规则 ⇒ 读数不应变化')

    def test_census_carries_total_fail_fields(self):
        census = self._call()
        # row0 仅 A 红（Bin 行）、row1 Bin=1 全绿 ⇒ 两项都到达 A
        self.assertEqual(census['A']['valid_count'], 2)
        self.assertEqual(census['A']['only_item_fail_count'], 1)
        self.assertEqual(census['A']['total_fail_count'], 1)
        self.assertEqual(census['A']['total_fail_percentage'], 50.0)

    def test_fail_cache_miss_falls_back_to_direct_census(self):
        with mock.patch.object(
                census_cache, 'get_cached_fail_data',
                return_value=(None, None, None, None)), \
             mock.patch.object(
                census_cache, 'calculate_test_item_census',
                wraps=census_cache.calculate_test_item_census) as spy:
            census = self._call()
        self.assertEqual(spy.call_args.kwargs.get('fail_cells'), None)
        self.assertEqual(census['A']['total_fail_count'], 1)

    def test_clear_drops_entries(self):
        with mock.patch.object(
                census_cache, 'calculate_test_item_census',
                wraps=census_cache.calculate_test_item_census) as spy:
            self._call()
            clear_test_item_census_cache()
            self._call()
        self.assertEqual(spy.call_count, 2)
