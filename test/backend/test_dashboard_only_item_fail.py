"""T1：仪表板 Fail 只统计仅本项失败。"""
import os
import sys
import types

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings.unit')

import django  # noqa: E402

django.setup()

import pandas as pd  # noqa: E402
from django.test import SimpleTestCase  # noqa: E402

from apps.dashboard.services import compute_dashboard_summary  # noqa: E402
from apps.export.html_report import tables  # noqa: E402
from apps.export.html_report.single import build_single_html_report  # noqa: E402
from apps.export.html_report.tables import test_item_table  # noqa: E402


def _meta():
    return {
        'format': 'CTA8290D',
        'units': {'A': 'V', 'B': 'V', 'C': 'V', 'SW_Bin': ''},
        'mins': {'A': '0', 'B': '0', 'C': '0', 'SW_Bin': ''},
        'maxs': {'A': '2', 'B': '2', 'C': '2', 'SW_Bin': ''},
    }


def _frame():
    return pd.DataFrame({
        'SW_Bin': [99] * 94 + [1] * 6,
        'A': [3.0] * 70 + [1.0] * 30,
        'B': [1.0] * 70 + [3.0] * 24 + [1.0] * 6,
        'C': [1.0] * 100,
    })


def _datafile():
    return types.SimpleNamespace(id=1, filename='x.csv', program_name='P')


class DashboardOnlyItemFailTests(SimpleTestCase):
    def setUp(self):
        self.payload = compute_dashboard_summary(
            _frame(), _datafile(), 'CTA8290D', _meta())
        self.rows = {r['name']: r for r in self.payload['test_item_overview']}

    def test_fail_count_and_percentage_use_census(self):
        self.assertEqual(self.rows['A']['fail_count'], 70)
        self.assertEqual(self.rows['A']['percentage'], 70.0)
        self.assertEqual(self.rows['B']['fail_count'], 24)
        self.assertEqual(self.rows['B']['percentage'], 80.0)
        self.assertEqual(self.rows['C']['fail_count'], 0)
        self.assertEqual(self.rows['C']['percentage'], 0.0)

    def test_total_fail_is_shipped_alongside_only_item(self):
        # 本夹具没有多因失败：总 Fail 与仅本项在 A/B 上恰好相等
        self.assertEqual(self.rows['A']['total_fail_count'], 70)
        self.assertEqual(self.rows['A']['total_fail_percentage'], 70.0)
        self.assertEqual(self.rows['B']['total_fail_count'], 24)
        self.assertEqual(self.rows['B']['total_fail_percentage'], 24.0)
        self.assertEqual(self.rows['C']['total_fail_count'], 0)

    def test_total_fail_counts_multi_fail_rows(self):
        df = pd.DataFrame({
            'SW_Bin': [99, 99, 99],
            'A': [3.0, 3.0, 1.0],
            'B': [3.0, 1.0, 1.0],
            'C': [1.0, 1.0, 1.0],
        })
        payload = compute_dashboard_summary(
            df, _datafile(), 'CTA8290D', _meta())
        rows = {r['name']: r for r in payload['test_item_overview']}
        self.assertEqual(rows['A']['fail_count'], 1)
        self.assertEqual(rows['A']['total_fail_count'], 2)
        self.assertEqual(rows['A']['total_fail_percentage'], 66.666667)
        self.assertEqual(rows['B']['fail_count'], 0)
        self.assertEqual(rows['B']['total_fail_count'], 1)
        self.assertEqual(rows['B']['total_fail_percentage'], 33.333333)

    def test_other_columns_keep_their_old_caliber(self):
        self.assertEqual(self.rows['B']['data_count'], 100)
        self.assertAlmostEqual(self.rows['B']['mean'], 1.48, places=6)

    def test_top_fail_order_uses_only_item_count(self):
        names = [r['name'] for r in self.payload['fail_test_items']]
        self.assertEqual(len(self.payload['fail_test_items']), 2)
        self.assertEqual(names, ['A', 'B'])
        self.assertNotIn('C', names)
        self.assertEqual(self.payload['fail_test_items'][0]['name'], 'A')
        self.assertEqual(self.payload['fail_test_items'][0]['fail_count'], 70)
        self.assertEqual(self.payload['fail_test_items'][1]['name'], 'B')
        self.assertEqual(self.payload['fail_test_items'][1]['fail_count'], 24)

    def test_top_fail_title_constant_syncs_spec(self):
        self.assertEqual(tables.TOP_FAIL_TITLE, 'Top 10 Only Fail 测试项')

    def test_single_report_renders_synced_top_fail_title(self):
        """真实渲染单文件报告，钉住 single.py 使用 tables.TOP_FAIL_TITLE。"""
        html = build_single_html_report(
            self.payload, {'format': 'CTA8290D'}, None,
            dpi=50, generated_at='2026-11-26 00:00:00')
        self.assertIn('Top 10 Only Fail 测试项', html)
        self.assertNotIn('Top 10 Fail 测试项', html)
        self.assertNotIn('仅本项 Fail', html)

    def test_html_table_header_uses_new_labels(self):
        html = test_item_table(self.payload['test_item_overview'])
        self.assertIn('Total Fail', html)
        self.assertIn('Only Fail', html)
        self.assertIn('24 (80.00%)', html)
