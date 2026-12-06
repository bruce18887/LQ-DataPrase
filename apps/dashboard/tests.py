"""Dashboard 测试：测试项总览（CPK 参数表 ∪ Fail 测试项明细）与 summary API。"""

import json
import math
import os
import types
import unittest

import pandas as pd
from django.contrib.auth import get_user_model
from django.test import SimpleTestCase
from rest_framework.test import APITestCase

from apps.analysis.services.statistics import (
    calculate_fail_test_item_statistics,
    get_columns_with_limits,
)
from apps.datafiles.models import DataFile
from apps.datafiles.services import clear_parse_cache
from apps.dashboard.services import clear_dashboard_summary_cache
from apps.dashboard.views import compute_test_item_overview, _derive_param_stats

User = get_user_model()

SAMPLE_DATA_DIR = os.path.join(os.path.dirname(__file__), '..', '..', 'Data', 'SampleData')
GAGE_S1_PATH = os.path.join(SAMPLE_DATA_DIR, 'Gage', 'gage_m_S1.csv')
CTA8280F_PATH = os.path.join(
    SAMPLE_DATA_DIR, 'CTA8280F',
    'DA35_BPC50338_CL08D4.01#AEA3_414A07_2604140567_FT_20260420_164504.csv',
)


def _make_df():
    """构造小 DataFrame：P1(限+fail) P2(限无fail) P3(无限无fail) P4(无限+fail) + Site/Bin。"""
    return pd.DataFrame({
        'P1': [1.0, 2.0, 3.0, 4.0],
        'P2': [10.0, 11.0, 12.0, 12.0],
        'P3': [100.0, 200.0, 300.0, 400.0],
        'P4': ['ok', 'ng', 'ok', 'ng'],
        'Site': ['S1', 'S1', 'S2', 'S2'],
        'Bin': [1, 2, 1, 1],
    })


def _make_meta():
    return {
        'format': 'CTA8290D',
        'units': {'P1': 'V'},
        'mins': {'P1': '0.5', 'P2': '9.0'},
        'maxs': {'P1': '5.0', 'P2': '13.0'},
    }


def _make_fail_stats():
    return {
        'P1': {'fail_count': 3, 'percentage': 60.0},
        'P4': {'fail_count': 2, 'percentage': 40.0},
    }


class TestItemOverviewUnitTests(SimpleTestCase):
    """compute_test_item_overview / _derive_param_stats 纯函数测试。"""

    def test_rows_union_and_column_order(self):
        """行集 = 限值参数 ∪ fail 项，按 df.columns 原始顺序；无规格限无 fail 的列不出现。"""
        rows = compute_test_item_overview(_make_df(), _make_meta(), _make_fail_stats())
        self.assertEqual([r['name'] for r in rows], ['P1', 'P2', 'P4'])
        # P3 / Site / Bin 不在行集
        self.assertNotIn('P3', [r['name'] for r in rows])
        self.assertNotIn('Site', [r['name'] for r in rows])

    def test_no_fail_param_gets_zero(self):
        rows = compute_test_item_overview(_make_df(), _make_meta(), _make_fail_stats())
        p2 = next(r for r in rows if r['name'] == 'P2')
        self.assertEqual(p2['fail_count'], 0)
        self.assertEqual(p2['percentage'], 0.0)

    def test_fail_without_limits_shows_none_stats(self):
        """无规格限 fail 项：统计列全 None（前端显示 N/A），fail 计数正确。"""
        rows = compute_test_item_overview(_make_df(), _make_meta(), _make_fail_stats())
        p4 = next(r for r in rows if r['name'] == 'P4')
        self.assertEqual(p4['fail_count'], 2)
        self.assertEqual(p4['percentage'], 40.0)
        for key in ('mean', 'std', 'min', 'max', 'range',
                    'lsl', 'usl', 'cpk', 'cpk_level', 'cpk_color'):
            self.assertIsNone(p4[key], f'{key} 应为 None')

    def test_numeric_stats_correct(self):
        """已知序列的 count/mean/std(ddof=0)/min/max/lsl/usl 与 4 位舍入。"""
        rows = compute_test_item_overview(_make_df(), _make_meta(), _make_fail_stats())
        p1 = next(r for r in rows if r['name'] == 'P1')
        self.assertEqual(p1['data_count'], 4)
        self.assertEqual(p1['mean'], 2.5)
        self.assertAlmostEqual(p1['std'], 1.1180, places=3)
        self.assertEqual(p1['min'], 1.0)
        self.assertEqual(p1['max'], 4.0)
        self.assertEqual(p1['range'], 3.0)  # max - min
        self.assertEqual(p1['lsl'], 0.5)
        self.assertEqual(p1['usl'], 5.0)
        self.assertEqual(p1['unit'], 'V')

    def test_cpk_level_color_present(self):
        """cpk/cpk_level/cpk_color 与 compute_cpk 输出一致（有限值）。"""
        from apps.analysis.services.statistics import compute_cpk
        rows = compute_test_item_overview(_make_df(), _make_meta(), _make_fail_stats())
        p1 = next(r for r in rows if r['name'] == 'P1')
        expected = compute_cpk(2.5, 1.1180, 0.5, 5.0)
        self.assertEqual(p1['cpk'], round(expected['cpk'], 3))
        self.assertEqual(p1['cpk_level'], expected['cpk_level'])
        self.assertEqual(p1['cpk_color'], expected['cpk_color'])
        self.assertIsNotNone(p1['cpk'])

    def test_single_sided_limit_kept(self):
        """单边限参数保留（回归：旧 compute_parameter_summary 语义），缺失侧 None，cpk 为单边值。"""
        df = pd.DataFrame({'P': [1.0, 2.0, 3.0]})
        meta = {
            'format': 'CTA8290D', 'units': {},
            'mins': {}, 'maxs': {'P': '4.0'},  # 只有 USL
        }
        rows = compute_test_item_overview(df, meta, {})
        self.assertEqual(len(rows), 1)
        row = rows[0]
        self.assertIsNone(row['lsl'])
        self.assertEqual(row['usl'], 4.0)
        # 单边 CPK = (4-2)/(3*std(ddof=0))，std=sqrt(2/3)≈0.8165
        self.assertIsNotNone(row['cpk'])
        self.assertAlmostEqual(row['cpk'], round((4.0 - 2.0) / (3 * 0.8165), 3), places=2)

    def test_all_nan_column_yields_none_stats(self):
        """全 NaN 限值列：data_count=0、统计列 None、cpk None（防 inf 破坏 JSON）。"""
        df = pd.DataFrame({'P': [float('nan'), float('nan')]})
        meta = {'format': 'CTA8290D', 'units': {}, 'mins': {'P': '0.0'}, 'maxs': {'P': '1.0'}}
        rows = compute_test_item_overview(df, meta, {})
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]['data_count'], 0)
        self.assertIsNone(rows[0]['cpk'])
        self.assertIsNone(rows[0]['mean'])
        self.assertIsNone(rows[0]['range'])

    def test_inf_cells_excluded_from_stats(self):
        """±inf 单元格不得进统计（回归 /summary/ 500）。

        成因（真实文件 BPD96079 / ETS88 / PG_RES 列，全文件仅 1 格）：ATE 把超量程
        读数写成字面文本 ``inf``，``pd.to_numeric(errors='coerce')`` 认它是合法浮点
        而非 NaN；旧写法只 ``.dropna()``（滤 NaN 不滤 ±inf），于是 mean→inf、
        std(ddof=0)→nan（并打 pandas nanops 的 invalid-value 警告），DRF 严格渲染器
        随后抛 ``ValueError: Out of range float values are not JSON compliant: inf``。
        """
        df = pd.DataFrame({'P': ['1.0', '2.0', 'inf', '3.0']})
        meta = {'format': 'ETS88', 'units': {'P': 'Kohm'},
                'mins': {'P': '765.0'}, 'maxs': {'P': '935.0'}}

        # 对照组：夹具本身确实带毒 —— 旧写法（只 dropna）在这一列上算出 inf。
        # 没有这一句，本用例可能只是在验证一只干净的 df，改了实现也不会变红。
        raw = pd.to_numeric(df['P'], errors='coerce').dropna()
        self.assertTrue(math.isinf(float(raw.mean())))
        self.assertTrue(math.isnan(float(raw.std(ddof=0))))

        row = compute_test_item_overview(df, meta, {})[0]
        self.assertEqual(row['data_count'], 3, 'inf 那一格应被排除在计数外')
        self.assertEqual(row['mean'], 2.0)
        self.assertEqual(row['min'], 1.0)
        self.assertEqual(row['max'], 3.0)
        self.assertEqual(row['range'], 2.0)  # inf 剔除后 max - min
        self.assertTrue(math.isfinite(row['std']))
        # 出口判据：整行必须能被严格 JSON 序列化（DRF 用的就是 allow_nan=False）
        json.dumps(row, allow_nan=False)

    def test_duplicate_column_guard(self):
        """重复列名兜底：不崩溃（df[col] 返回 DataFrame，取第一列），每列各一行。"""
        df = pd.concat([
            pd.DataFrame({'P': [1.0, 2.0, 3.0]}),
            pd.DataFrame({'P': [9.0, 9.0, 9.0]}),
        ], axis=1)
        meta = {'format': 'CTA8290D', 'units': {}, 'mins': {'P': '0.0'}, 'maxs': {'P': '5.0'}}
        rows = compute_test_item_overview(df, meta, {})
        self.assertEqual(len(rows), 2)  # 重复列名出现两次 → 两行（与旧行为一致）
        for row in rows:
            self.assertEqual(row['data_count'], 3)
            self.assertEqual(row['mean'], 2.0)  # 取第一列

    def test_derive_param_stats_sorted_and_keys(self):
        """_derive_param_stats：cpk 升序、键集 = 旧 param_stats 键集、过滤 cpk None。"""
        rows = compute_test_item_overview(_make_df(), _make_meta(), _make_fail_stats())
        stats = _derive_param_stats(rows)
        keys = set(stats[0].keys())
        self.assertEqual(
            keys,
            {'param', 'mean', 'std', 'cpk', 'cpk_level', 'cpk_color', 'unit', 'lsl', 'usl'},
        )
        self.assertEqual([s['cpk'] for s in stats], sorted(s['cpk'] for s in stats))
        self.assertEqual([s['param'] for s in stats], ['P1', 'P2'])  # P1 cpk≈0.596 < P2≈0.704
        # P4 cpk 为 None 被过滤
        self.assertNotIn('P4', [s['param'] for s in stats])

    def test_empty_df(self):
        rows = compute_test_item_overview(pd.DataFrame(), {'format': 'CTA8290D'}, {})
        self.assertEqual(rows, [])


@unittest.skipUnless(os.path.exists(GAGE_S1_PATH), 'SampleData/Gage 目录不存在（跳过）')
class SummaryApiGageTests(APITestCase):
    """GET /api/v1/summary/：GAGE 样例（233 个限值参数、无 fail 项）。"""

    def setUp(self):
        self.user = User.objects.create_user(username='dashuser', password='pw')
        self.client.force_authenticate(self.user)
        clear_parse_cache()
        self.datafile = DataFile.objects.create(
            owner=self.user,
            filename='gage_m_S1.csv',
            file_path=GAGE_S1_PATH,
            file_size=os.path.getsize(GAGE_S1_PATH),
            format_type='CTA8290D',
            status='ready',
        )

    def test_summary_returns_overview_in_column_order(self):
        """200 + test_item_overview 行名序列 == 限值参数（按 df.columns 顺序）的前 200。

        B4 之后默认只回 50 行；这条钉列序，显式要满档（top_n=200）再比对前缀，
        并用 param_total 证明文件的限值参数总数没被截丢。
        """
        from apps.datafiles.parsers import get_parser
        resp = self.client.get('/api/v1/summary/',
                               {'file_id': self.datafile.id, 'top_n': 200})
        self.assertEqual(resp.status_code, 200)
        df, meta = get_parser('CTA8290D').parse(GAGE_S1_PATH)
        # 独立复算宽松限值集（与实现同语义：有有效 LSL 或 USL）
        limits = [
            c for c in df.columns
            if (str(meta.get('mins', {}).get(c, '')).strip().lower() not in ('', 'nan', 'none', 'n/a') and
                str(meta.get('mins', {}).get(c, '')).strip())
            or (str(meta.get('maxs', {}).get(c, '')).strip().lower() not in ('', 'nan', 'none', 'n/a') and
                str(meta.get('maxs', {}).get(c, '')).strip())
        ]
        expected = [c for c in df.columns if c in limits]
        names = [r['name'] for r in resp.data['test_item_overview']]
        self.assertEqual(names, expected[:200])
        self.assertEqual(resp.data['param_total'], len(expected))

    def test_overview_row_schema(self):
        """每行含全部 13 键；统计为数值；lsl/usl/cpk 仅在**真有规格限**时为数值。

        本样本（gage_m_S1.csv）里 Serial_No / Part_No / Dut_No / Site_No /
        Dut_Pass / SW_Bin / X_COORD / Y_COORD / QR_Code / Start_T / Test_Time /
        Alarm 共 13 个系统列的限值字段是字面 ``'Min'``/``'Max'``——在该格式里
        这就是「无规格限」的占位写法。旧实现（parse_limit_string）把它们解析成
        **数据自身的极值**当 LSL/USL，于是这些列都算出 Cpk（μ ∈ [min,max] 且
        range ≈ 6.9σ → Cpk 必然 ≤ 0.5）并判 D 级红——把系统列报成工艺能力不足。
        现在 resolve_spec_limit 对 'Min'/'Max' 返回 None，这三列输出 None。
        """
        from apps.datafiles.parsers import get_parser
        from apps.analysis.services.statistics import resolve_spec_limit

        resp = self.client.get('/api/v1/summary/', {'file_id': self.datafile.id})
        self.assertEqual(resp.status_code, 200)
        rows = resp.data['test_item_overview']
        self.assertGreater(len(rows), 0)
        _df, meta = get_parser('CTA8290D').parse(GAGE_S1_PATH)
        # a9916979 起仪表板总览带 Total Fail 两列（include_total_fail=True）。
        # 这条用例依赖 SampleData，缺料年代一直 skip；2026-11-27 种子恢复后暴露。
        expected_keys = {
            'name', 'data_count', 'mean', 'std', 'min', 'max', 'range', 'lsl', 'usl',
            'cpk', 'cpk_level', 'cpk_color', 'unit', 'fail_count', 'percentage',
            'total_fail_count', 'total_fail_percentage',
        }
        placeholder_rows = []
        for row in rows:
            self.assertEqual(set(row.keys()), expected_keys, f'{row["name"]} 键集')
            self.assertEqual(row['fail_count'], 0)  # GAGE 无 fail
            self.assertEqual(row['percentage'], 0.0)
            self.assertEqual(row['total_fail_count'], 0)
            self.assertEqual(row['total_fail_percentage'], 0.0)
            self.assertGreaterEqual(row['data_count'], 0)
            if row['data_count'] > 0:
                self.assertIsInstance(row['mean'], float)
                real_lsl = resolve_spec_limit(meta.get('mins', {}).get(row['name'], ''))
                real_usl = resolve_spec_limit(meta.get('maxs', {}).get(row['name'], ''))
                # 逐侧判定：单边限时缺失侧为 None、另一侧仍为数值
                if real_lsl is None:
                    self.assertIsNone(row['lsl'], f'{row["name"]} 无 LSL → 应为 None')
                else:
                    self.assertIsInstance(row['lsl'], float, f'{row["name"]} lsl')
                if real_usl is None:
                    self.assertIsNone(row['usl'], f'{row["name"]} 无 USL → 应为 None')
                else:
                    self.assertIsInstance(row['usl'], float, f'{row["name"]} usl')
                if real_lsl is None and real_usl is None:
                    self.assertIsNone(
                        row['cpk'], f'{row["name"]} 两侧都无规格限 → cpk 应为 None')
                    placeholder_rows.append(row['name'])
                else:
                    self.assertIsInstance(row['cpk'], float, f'{row["name"]} cpk')
            else:
                self.assertIsNone(row['cpk'], f'{row["name"]} 全 NaN 列 cpk 应为 None')
        # 钉住「'Min'/'Max' 占位列确实存在且被正确识别」，否则上面那段
        # None 分支永远不执行，测试就退化成只验证了数值分支。
        self.assertIn('Serial_No', placeholder_rows)
        self.assertIn('Test_Time', placeholder_rows)
        self.assertGreaterEqual(len(placeholder_rows), 10)

    def test_param_stats_derived_consistent(self):
        """param_stats 与 overview 同名行 cpk 一致（防双路径漂移）+ CPK 升序。

        B4 之后两条列表各有自己的「前 N」次序（overview 列序、param_stats 最差在前），
        所以一致性对照走服务层 ``top_n=None``（不封顶）取全量 —— 端点级封顶由
        ``test.backend.test_dashboard_top_n`` 钉。
        """
        from apps.dashboard.services import (
            clear_dashboard_summary_cache, get_dashboard_summary)
        from apps.datafiles.parsers import get_parser

        clear_dashboard_summary_cache()
        self.addCleanup(clear_dashboard_summary_cache)
        df, meta = get_parser('CTA8290D').parse(GAGE_S1_PATH)
        payload = get_dashboard_summary(
            self.datafile, df, 'CTA8290D', meta, None, top_n=None)
        overview_by_name = {r['name']: r for r in payload['test_item_overview']}
        stats = payload['param_stats']
        self.assertGreater(len(stats), 0)
        for s in stats:
            self.assertEqual(s['cpk'], overview_by_name[s['param']]['cpk'], s['param'])
        cpks = [s['cpk'] for s in stats]
        self.assertEqual(cpks, sorted(cpks))

    def test_fail_test_items_field_kept(self):
        """响应仍含 fail_test_items（DataQualityOverview 契约）。"""
        resp = self.client.get('/api/v1/summary/', {'file_id': self.datafile.id})
        self.assertEqual(resp.status_code, 200)
        self.assertIn('fail_test_items', resp.data)
        self.assertEqual(resp.data['fail_test_items'], [])

    def test_unauthorized_401(self):
        self.client.force_authenticate(user=None)
        resp = self.client.get('/api/v1/summary/', {'file_id': self.datafile.id})
        self.assertEqual(resp.status_code, 401)

    def test_invalid_file_404(self):
        resp = self.client.get('/api/v1/summary/', {'file_id': 999999})
        self.assertEqual(resp.status_code, 404)


@unittest.skipUnless(os.path.exists(CTA8280F_PATH), 'SampleData/CTA8280F 目录不存在（跳过）')
class SummaryApiCta8280fTests(APITestCase):
    """GET /api/v1/summary/：CTA8280F 样例（含 fail 项，验证 fail 并集）。"""

    def setUp(self):
        self.user = User.objects.create_user(username='dashuser2', password='pw')
        self.client.force_authenticate(self.user)
        clear_parse_cache()
        self.datafile = DataFile.objects.create(
            owner=self.user,
            filename='DA35_CTA8280F.csv',
            file_path=CTA8280F_PATH,
            file_size=os.path.getsize(CTA8280F_PATH),
            format_type='CTA8280F',
            status='ready',
        )

    def test_fail_items_included_in_overview(self):
        """每个 fail 测试项都出现在 overview 行集；fail_count/percentage 与普查一致。

        该样例 188 个参数 < top_n 上限 200，显式要满档即可拿到完整行集。
        仪表板 Fail 口径是「仅本项 Fail」（2026-11-26 设计），所以对照值取自
        ``calculate_test_item_census``（only_item_fail_count / valid_count），
        不再是失败事件次数。
        """
        from apps.analysis.services.statistics import calculate_test_item_census
        from apps.datafiles.parsers import get_parser
        resp = self.client.get('/api/v1/summary/',
                               {'file_id': self.datafile.id, 'top_n': 200})
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.data['param_total'], len(resp.data['test_item_overview']))
        df, meta = get_parser('CTA8280F').parse(CTA8280F_PATH)
        fails = calculate_fail_test_item_statistics(df, meta)
        self.assertGreater(len(fails), 0, '样例应含 fail 项')
        overview_by_name = {r['name']: r for r in resp.data['test_item_overview']}
        for name in fails:
            self.assertIn(name, overview_by_name, f'{name} 应在 overview 中')
        census = calculate_test_item_census(df, meta)
        checked = 0
        for name, counts in census.items():
            only = counts['only_item_fail_count']
            if only <= 0:
                continue
            valid = counts['valid_count']
            self.assertEqual(overview_by_name[name]['fail_count'], only, name)
            self.assertEqual(
                overview_by_name[name]['percentage'],
                round(only / valid * 100, 6) if valid else 0.0,
                name,
            )
            checked += 1
        self.assertGreater(checked, 0, '样例应含仅本项 fail 项')
        # 有 fail 的行统计列有值（fail 判定依赖规格限，均值应为数值）
        first_fail = next(iter(fails))
        self.assertIsInstance(overview_by_name[first_fail]['mean'], float)
        self.assertIsInstance(overview_by_name[first_fail]['cpk'], float)


class SummaryInfApiTests(APITestCase):
    """GET /api/v1/summary/ 对含 ±inf 的数据必须返回 200 且为合法 JSON（回归 500）。

    走完整 view → DRF 渲染 通路：``rest_framework.response.Response`` 是
    SimpleTemplateResponse，测试客户端会触发 ``render()``，所以 allow_nan 违规在这里
    同样暴露（生产里它在 handler 层炸成 500，视图自己的 except 根本接不到）。
    """

    def setUp(self):
        from apps.dashboard import views as dash_views

        self.user = User.objects.create_user(username='dashinf', password='pw')
        self.client.force_authenticate(self.user)
        clear_parse_cache()
        clear_dashboard_summary_cache()
        self.datafile = DataFile.objects.create(
            owner=self.user,
            filename='pg_res_inf.csv',
            file_path='pg_res_inf.csv',
            file_size=1,
            format_type='ETS88',
            status='ready',
        )
        # 与真实脏文件同形状：文本 'inf' 混在数值列里，且该列有规格限（会进 overview）
        self.df = pd.DataFrame({
            'PG_RES': ['770.0', '800.0', 'inf', '810.0'],
            'Site #': ['1', '1', '2', '2'],
            'Bin': [1, 1, 1, 2],
        })
        self.meta = {
            'format': 'ETS88',
            'units': {'PG_RES': 'Kohm'},
            'mins': {'PG_RES': '765.0000'},
            'maxs': {'PG_RES': '935.0000'},
        }

        self._orig = (dash_views.resolve_file_path, dash_views.get_cached_parsed_file)
        dash_views.resolve_file_path = lambda p: __file__
        dash_views.get_cached_parsed_file = lambda *a, **k: (self.df, self.meta, 'ETS88')
        self.addCleanup(setattr, dash_views, 'resolve_file_path', self._orig[0])
        self.addCleanup(setattr, dash_views, 'get_cached_parsed_file', self._orig[1])

    def test_inf_cell_returns_200_and_strict_json(self):
        resp = self.client.get('/api/v1/summary/', {'file_id': self.datafile.id})
        self.assertEqual(resp.status_code, 200)
        payload = json.loads(resp.content)  # 前端 JSON.parse 的同一条判据
        row = next(r for r in payload['test_item_overview'] if r['name'] == 'PG_RES')
        self.assertEqual(row['data_count'], 3, 'inf 那一格不参与统计')
        self.assertEqual(row['mean'], round((770.0 + 800.0 + 810.0) / 3, 4))
        self.assertTrue(math.isfinite(row['std']))
        json.dumps(payload, allow_nan=False)

    def test_inf_cells_are_not_counted_as_total_fail(self):
        """整列 ±inf 的参数不得在总览里报成「Fail N (0.00%)」（评审 S5）。

        普查层的分子与分母同框后，这一列 ``total_fail_count`` = 0；仪表板服务对
        「only 与 total 都是 0」的行直接跳过计数，出口仍是**数值** 0.0（不是 null），
        所以前端 ``total_fail_percentage: number`` 契约不变 —— 这条同时钉住那两层。
        """
        from apps.datafiles.census_cache import clear_test_item_census_cache

        clear_test_item_census_cache()
        self.addCleanup(clear_test_item_census_cache)
        # 与上一条同形状，但整列都是超量程 inf（且每行 Bin!=1 ⇒ 每行都判红）
        self.df = pd.DataFrame({
            'PG_RES': ['inf', 'inf', 'inf', 'inf'],
            'Site #': ['1', '1', '2', '2'],
            'Bin': [2, 2, 2, 2],
        })
        resp = self.client.get('/api/v1/summary/', {'file_id': self.datafile.id})
        self.assertEqual(resp.status_code, 200)
        payload = json.loads(resp.content)
        row = next(r for r in payload['test_item_overview'] if r['name'] == 'PG_RES')
        self.assertEqual(row['total_fail_count'], 0, 'inf 不是有限读数，不算 Fail')
        self.assertEqual(row['total_fail_percentage'], 0.0,
                         '普查层的 None 不得漏进 API 数值字段')
        self.assertIsInstance(row['total_fail_percentage'], float)
        self.assertEqual(row['fail_count'], 0)
        self.assertEqual(row['data_count'], 0, '整列非有限 ⇒ 没有统计读数')
        self.assertNotIn('PG_RES', [i['name'] for i in payload['fail_test_items']])
        json.dumps(payload, allow_nan=False)

    def test_mixed_inf_and_finite_fail_counts_only_finite(self):
        """inf + 真实越限混在一列：总 Fail 只数有限那颗，且不归零。

        4 行里 row0 是 inf（判红、非有限）、row1 是 950（判红、有限），row2/3 合格
        ⇒ 分子 1 / 分母 3（有限读数）= 33.333333%。旧实现分子算 2 ⇒ 66.666667%。
        """
        from apps.datafiles.census_cache import clear_test_item_census_cache

        clear_test_item_census_cache()
        self.addCleanup(clear_test_item_census_cache)
        self.df = pd.DataFrame({
            'PG_RES': ['inf', '950.0', '800.0', '820.0'],
            'Site #': ['1', '1', '2', '2'],
            'Bin': [2, 2, 2, 2],
        })
        resp = self.client.get('/api/v1/summary/', {'file_id': self.datafile.id})
        self.assertEqual(resp.status_code, 200)
        payload = json.loads(resp.content)
        row = next(r for r in payload['test_item_overview'] if r['name'] == 'PG_RES')
        self.assertEqual(row['total_fail_count'], 1)
        self.assertEqual(row['total_fail_percentage'], 33.333333)
        self.assertEqual(row['fail_count'], 1, '有限越限仍在「仅本项 Fail」里')
        self.assertEqual(row['data_count'], 3)
        json.dumps(payload, allow_nan=False)

    def test_nonfinite_from_any_source_is_neutralized_before_response(self):
        """防线：payload 里混进 ±inf/nan 时，Response 仍必须序列化成功。

        与上一条各挡一种变异 —— 这条不经过统计层，直接把脏 payload 喂给
        ``compute_dashboard_summary``（J5 起清洗住在**写入侧**，视图出口不再兜第二遍），
        统计层哪天换了算法也不会把 500 放回来。断的是「用户拿到 200 + 合法 JSON」，
        不关心中间哪一层动的手；写法按 R6③ patch 消费方绑定 ``apps.dashboard.services``。
        """
        from unittest import mock

        from apps.analysis.views._helpers import clean_data
        from apps.dashboard import services as dash_services

        raw = {
            'file_id': 1,
            'filename': 'f.csv',
            'metrics': {'total_rows': 4, 'yield_pct': float('nan')},
            'test_item_overview': [{'name': 'P', 'mean': float('inf'),
                                    'std': float('nan'), 'cpk': float('-inf')}],
        }
        dash_services._summary_cache.clear()
        self.addCleanup(dash_services._summary_cache.clear)
        with mock.patch.object(dash_services, 'compute_dashboard_summary', return_value=raw):
            resp = self.client.get('/api/v1/summary/', {'file_id': self.datafile.id})

        self.assertEqual(resp.status_code, 200)
        payload = json.loads(resp.content)
        self.assertIsNone(payload['metrics']['yield_pct'])
        for key in ('mean', 'std', 'cpk'):
            self.assertIsNone(payload['test_item_overview'][0][key], key)
        # 逐字节等价（J5「响应字节不变」的另一面）：与旧「出口清洗」写法同形。
        # B4 起 payload 另带两个计数键（param_total / top_n），不属于清洗产物。
        expected = clean_data(raw)
        self.assertEqual({k: payload[k] for k in expected}, expected)
        self.assertEqual(payload['param_total'], 1)
        self.assertIsNone(payload['top_n'], '缺省 = 不封顶（2026-11-27 起）')
