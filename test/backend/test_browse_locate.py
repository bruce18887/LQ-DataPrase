"""T11：``/browse/`` 首包按序列号定位行（``locate_index``）。

口径（设计 §6.1）：

* 只在 ``page==1`` **且显式请求定位**（``locate_serial`` 去空白后非空）时计算并下发
  ``locate_index`` / ``locate_serial`` / ``locate_col``；未请求/空串时三键**缺席**，
  首包键集合与 T11 之前（仅 profile 四键）逐字一致；
* 序列列：显式 ``locate_serial_col`` 在帧上存在则用，否则回退
  ``column_profile.serial_column``；两者都没有 → 忽略（``locate_index`` 为 null，不 500）；
* 匹配发生在**已应用 site/pass/filter_model/sort_model 的帧**上：返回首个命中的
  0-based 行号，语义与 ``data``/``fail_cells`` 的行并行位置一致；
* 数值列按数值比较（``pd.to_numeric``），其余列按 ``astype(str)``；
* 未命中 → null；空串 ``locate_serial`` 视为未提供。

素材全部自造（CTA8280F 模板，6 行）：SW_Bin != 1 或 KELVIN_VIN 越限 [0,2] 即 fail，
于是 fail 行 = 第 2/4/6 行（Serial_No 102/104/106）。

runner: ``python -X utf8 manage.py test test.backend.test_browse_locate``
"""
import os
import shutil
import tempfile

import pandas as pd
from django.test import SimpleTestCase, TestCase
from rest_framework.test import APIClient

from apps.accounts.models import User
from apps.datafiles import services as datafile_services
from apps.datafiles.column_profile import COLUMN_PROFILE_KEYS
from apps.datafiles.models import DataFile
from apps.datafiles.views.browse_locate import resolve_locate_index

META_HEADER = 'CTA8280F\nDevice Name,TEST_DEVICE\nTestFileName,C:\\x\\prog.dll\n'

NUMERIC_SERIAL_COLS = (
    'Index_No,Dut_No,Serial_No,Site_No,Dut_Pass,SW_Bin,X_COORD,Y_COORD,'
    'QR_Code,Test_Time,Data_Num,KELVIN_VIN'
)
NUMERIC_SERIAL_UNITS = 'Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,ohm'
NUMERIC_SERIAL_MINS = 'Min,Min,Min,Min,Min,Min,Min,Min,Min,Min,Min,0'
NUMERIC_SERIAL_MAXS = 'Max,Max,Max,Max,Max,Max,Max,Max,Max,Max,Max,2'

# 行 1/3/5 是 pass（SW_Bin=1 且值在限内），行 2/4/6 是 fail。
_ROW_BINS = (1, 5, 1, 5, 1, 5)
_ROW_VINS = ('1.0', '1.0', '1.5', '3.0', '0.5', '1.0')


def build_csv(serials):
    """按给定序列号值列生成 6 行 CTA8280F 文件正文。

    ``Dut_No`` 取每行不同的 1..6：它也是序列候选（``_dut_column_match``），
    正好用来验证「显式 ``locate_serial_col`` 胜过自动优先级（Serial_No）」。
    """
    rows = [
        f'{i},{i},{serial},1,TRUE,{bin_val},0,0,None,4.1,10,{vin},'
        for i, (serial, bin_val, vin) in enumerate(
            zip(serials, _ROW_BINS, _ROW_VINS), start=1)
    ]
    return (
        META_HEADER
        + '[Data]\n'
        + NUMERIC_SERIAL_COLS + ',\n'
        + NUMERIC_SERIAL_UNITS + ',\n'
        + NUMERIC_SERIAL_MINS + ',\n'
        + NUMERIC_SERIAL_MAXS + ',\n'
        + '\n'.join(rows) + '\n'
    )


NUMERIC_CSV = build_csv([101, 102, 103, 104, 105, 106])
STRING_CSV = build_csv(['SN-101', 'SN-102', 'SN-103', 'SN-104', 'SN-105', 'SN-106'])

# 同一 Serial_No 跨两个 Site 各一行（点级定位必须按 (serial, site) 消歧）
DUP_SITE_CSV = (
    META_HEADER
    + '[Data]\n'
    + NUMERIC_SERIAL_COLS + ',\n'
    + NUMERIC_SERIAL_UNITS + ',\n'
    + NUMERIC_SERIAL_MINS + ',\n'
    + NUMERIC_SERIAL_MAXS + ',\n'
    + '1,1,104,1,TRUE,1,0,0,None,4.1,10,1.0,\n'
    + '2,2,104,2,TRUE,5,0,0,None,4.1,10,3.0,\n'
    + '3,3,105,2,TRUE,1,0,0,None,4.1,10,1.0,\n'
)

NO_SITE_CSV = (
    META_HEADER
    + '[Data]\n'
    + 'Index_No,Dut_No,Serial_No,Dut_Pass,SW_Bin,KELVIN_VIN,\n'
    + 'Unit,Unit,Unit,Unit,Unit,ohm,\n'
    + 'Min,Min,Min,Min,Min,0,\n'
    + 'Max,Max,Max,Max,Max,2,\n'
    + '1,1,104,TRUE,1,1.0,\n'
    + '2,2,104,TRUE,1,1.0,\n'
)

# 没有任何序列候选列（无 serial/dut 分词/part+id）的帧：定位必须静默忽略。
NO_SERIAL_CSV = (
    META_HEADER
    + '[Data]\n'
    + 'Index_No,Dut_Pass,SW_Bin,KELVIN_VIN,\n'
    + 'Unit,Unit,Unit,ohm,\n'
    + 'Min,Min,Min,0,\n'
    + 'Max,Max,Max,2,\n'
    + '1,TRUE,1,0.5,\n'
    + '2,TRUE,5,1.0,\n'
)


class BrowseLocateTests(TestCase):
    """API 层：首包按序列号定位的行号契约。"""

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.tmpdir = tempfile.mkdtemp(prefix='browse_locate_')

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmpdir, ignore_errors=True)
        super().tearDownClass()

    def setUp(self):
        # 解析缓存按 (路径, mtime_ns) 键存；用例会覆盖同一路径，显式清掉
        # 避免上一只文件的帧漏到本用例（与 test_browse_col_meta_prestd 同手法）。
        datafile_services._parse_cache.clear()
        self.addCleanup(datafile_services._parse_cache.clear)
        self.user = User.objects.create_user('locate_tester', password='pw')
        self.client = APIClient()
        self.client.force_authenticate(self.user)
        self.path = os.path.join(self.tmpdir, f'{self._testMethodName}.csv')
        self._write(NUMERIC_CSV)
        self.datafile = DataFile.objects.create(
            owner=self.user,
            filename=os.path.basename(self.path),
            file_path=self.path,
            file_size=os.path.getsize(self.path),
            format_type='CTA8280F',
            status='ready',
        )

    def _write(self, content):
        with open(self.path, 'w', encoding='utf-8') as f:
            f.write(content)

    def _browse(self, **params):
        params.setdefault('datafile_id', self.datafile.id)
        resp = self.client.get('/api/v1/browse/', params)
        self.assertEqual(resp.status_code, 200, resp.content)
        return resp.json()

    @staticmethod
    def _serial_at(body, index, col='Serial_No'):
        """定位行号处的序列号值（data 行值与 headers 对位）。"""
        return body['data'][index][body['headers'].index(col)]

    # ── 命中语义 ──

    def test_numeric_serial_hits_original_row_index(self):
        """数值序列列命中：无筛选/排序时 = 该行在文件顺序中的 0-based 下标。"""
        body = self._browse(page=1, page_size=100, locate_serial='103')
        # 素材保留真实 CTA 的尾逗号 → 解析后多一列空名 ''，于是 `'' in df.columns`
        # 为真：实现必须显式把「空列名」当未提供，否则会去比那一列、永远 null。
        self.assertIn('', body['headers'])
        self.assertEqual(body['locate_index'], 2)
        self.assertEqual(body['locate_serial'], '103')
        self.assertEqual(body['locate_col'], 'Serial_No')
        self.assertEqual(self._serial_at(body, body['locate_index']), 103)
        self.assertEqual(len(body['data']), 6)

    def test_string_serial_column_hits(self):
        """object（字符串）序列列按字符串比较，不走数值强转。"""
        self._write(STRING_CSV)
        body = self._browse(page=1, page_size=100, locate_serial='SN-104')
        self.assertEqual(body['locate_index'], 3)
        self.assertEqual(body['locate_col'], 'Serial_No')
        self.assertEqual(self._serial_at(body, body['locate_index']), 'SN-104')

    def test_explicit_existing_column_wins_over_auto_serial(self):
        """显式 ``locate_serial_col`` 存在于帧上时优先于自动序列列。"""
        body = self._browse(
            page=1, page_size=100, locate_serial='4', locate_serial_col='Dut_No')
        self.assertEqual(body['locate_col'], 'Dut_No')
        self.assertEqual(body['locate_index'], 3)
        self.assertEqual(self._serial_at(body, body['locate_index'], 'Dut_No'), 4)

    # ── 点级定位：serial + site 双键 ──

    def test_locate_site_disambiguates_duplicate_serial(self):
        """同一 Serial_No 跨 Site：site=2 命中的是第二个行，site=1 是第一行。"""
        self._write(DUP_SITE_CSV)
        body = self._browse(
            page=1, page_size=100, locate_serial='104', locate_site='2')
        self.assertEqual(body['locate_index'], 1)
        self.assertEqual(self._serial_at(body, 1), 104)
        body1 = self._browse(
            page=1, page_size=100, locate_serial='104', locate_site='1')
        self.assertEqual(body1['locate_index'], 0)

    def test_locate_site_without_site_column_is_null(self):
        """点级定位要求精确：缺 Site 列时宁可 null，不回退成首个同 serial 行。"""
        self._write(NO_SITE_CSV)
        body = self._browse(
            page=1, page_size=100, locate_serial='104', locate_site='2')
        self.assertIsNone(body['locate_index'])

    def test_locate_site_mismatch_is_null(self):
        self._write(DUP_SITE_CSV)
        body = self._browse(
            page=1, page_size=100, locate_serial='104', locate_site='9')
        self.assertIsNone(body['locate_index'])

    def test_locate_site_col_override(self):
        """显式 ``locate_site_col`` 存在时优先于自动 site 列。"""
        self._write(DUP_SITE_CSV)
        body = self._browse(
            page=1, page_size=100, locate_serial='104',
            locate_site='2', locate_site_col='Site_No')
        self.assertEqual(body['locate_index'], 1)

    # ── 位置语境：排序 / 筛选后的帧 ──

    def test_sort_model_shifts_position(self):
        """带 ``sort_model`` 时行号是排序后的位置（Serial_No 降序 → 102 落到第 5 行）。"""
        body = self._browse(
            page=1, page_size=100, locate_serial='102',
            sort_model='[{"colId":"Serial_No","sort":"desc"}]')
        self.assertEqual(body['locate_index'], 4)
        self.assertEqual(self._serial_at(body, body['locate_index']), 102)
        serial_idx = body['headers'].index('Serial_No')
        self.assertEqual([row[serial_idx] for row in body['data']],
                         [106, 105, 104, 103, 102, 101])

    def test_pass_filter_shifts_position(self):
        """``pass_filter=FAIL`` 时行号按筛选后的帧算（fail 行只剩 2/4/6）。"""
        body = self._browse(
            page=1, page_size=100, locate_serial='104', pass_filter='FAIL')
        self.assertEqual(body['total'], 3)
        self.assertEqual(body['locate_index'], 1)
        self.assertEqual(self._serial_at(body, body['locate_index']), 104)
        serial_idx = body['headers'].index('Serial_No')
        self.assertEqual([row[serial_idx] for row in body['data']], [102, 104, 106])

    def test_filter_model_shifts_position(self):
        """``filter_model`` 收窄后行号同样按收窄后的帧算。"""
        # Serial_No > 103 → 帧只剩 104/105/106，105 的原位置是 4、收窄后是 1。
        body = self._browse(
            page=1, page_size=100,
            locate_serial='105',
            filter_model='{"Serial_No":{"filterType":"number","type":"greaterThan","filter":103}}')
        self.assertEqual(body['total'], 3)
        self.assertEqual(body['locate_index'], 1)
        self.assertEqual(self._serial_at(body, body['locate_index']), 105)

    # ── 绝对行号 / 真值边界 ──

    def test_locate_index_is_absolute_before_pagination(self):
        """命中行号相对**切片前**的帧：page_size=2 时第 6 行仍是 5。

        首包只回前两行，命中行并不在 ``data`` 里——若定位在切片后计算，
        这里只能是 null（或页内偏移），与 IRM 绝对行号口径不符。
        """
        body = self._browse(page=1, page_size=2, locate_serial='106')
        self.assertEqual(body['total'], 6)
        self.assertEqual(len(body['data']), 2)
        self.assertEqual(body['locate_index'], 5)
        serial_idx = body['headers'].index('Serial_No')
        self.assertEqual([row[serial_idx] for row in body['data']], [101, 102])

    def test_hit_excluded_by_pass_filter_is_null(self):
        """命中行被 ``pass_filter`` 排除 → null（只认筛选后的帧，不回头原帧）。"""
        # 103 是 pass 行；FAIL 筛选后帧里只剩 102/104/106。
        body = self._browse(
            page=1, page_size=100, locate_serial='103', pass_filter='FAIL')
        self.assertEqual(body['total'], 3)
        self.assertIsNone(body['locate_index'])

    def test_first_row_hit_returns_zero_not_none(self):
        """命中首行时 index == 0：不得被 ``x or None`` 类真值判断吞成 null。"""
        body = self._browse(page=1, page_size=100, locate_serial='101')
        self.assertEqual(body['locate_index'], 0)
        self.assertEqual(self._serial_at(body, 0), 101)

    # ── 未命中 / 回退 / 边界 ──

    def test_missing_serial_returns_null_index(self):
        body = self._browse(page=1, page_size=100, locate_serial='999')
        self.assertIsNone(body['locate_index'])
        self.assertEqual(body['locate_serial'], '999')

    def test_unknown_locate_column_falls_back_to_auto_serial(self):
        """``locate_serial_col`` 不存在 → 回退自动序列列，不 500。"""
        body = self._browse(
            page=1, page_size=100, locate_serial='103', locate_serial_col='NOPE')
        self.assertEqual(body['locate_col'], 'Serial_No')
        self.assertEqual(body['locate_index'], 2)

    def test_non_numeric_serial_on_numeric_column_is_null_not_crash(self):
        """数值列上给非数值串：比较不成立 → null（``to_numeric`` 的 NaN 不参与匹配）。"""
        body = self._browse(page=1, page_size=100, locate_serial='abc')
        self.assertIsNone(body['locate_index'])

    def test_page1_without_locate_param_omits_locate_fields(self):
        """未带 ``locate_serial`` 的首包不得下发 locate 三键（形状回到 T11 之前）。

        键集合判据：page1 与 page2 的差恰好是 profile 四键；多出 locate 三键
        就是把「增强」变成了无条件契约变更（Task 11 回归）。
        """
        body = self._browse(page=1, page_size=100)
        for key in ('locate_index', 'locate_serial', 'locate_col'):
            self.assertNotIn(key, body)
        page2 = self._browse(page=2, page_size=2)
        self.assertEqual(set(body) - set(page2), set(COLUMN_PROFILE_KEYS),
                         '首包只该多出 profile 四键，不许带 locate 三键')

    def test_empty_locate_serial_omits_locate_fields(self):
        """``locate_serial=`` 空串 / 纯空白同样不算请求：三键缺席，而非带 null 占位。"""
        for raw in ('', '   '):
            with self.subTest(locate_serial=repr(raw)):
                body = self._browse(page=1, page_size=100, locate_serial=raw)
                for key in ('locate_index', 'locate_serial', 'locate_col'):
                    self.assertNotIn(key, body)

    def test_file_without_serial_column_is_null_and_does_not_500(self):
        self._write(NO_SERIAL_CSV)
        body = self._browse(page=1, page_size=100, locate_serial='1')
        self.assertIsNone(body['locate_index'])
        self.assertIn('locate_col', body)

    def test_page_gt1_omits_locate_fields(self):
        """定位只在首包：page>1 既不计算也不下发。"""
        body = self._browse(page=2, page_size=2, locate_serial='103')
        self.assertNotIn('locate_index', body)
        self.assertNotIn('locate_serial', body)
        self.assertNotIn('locate_col', body)
        self.assertEqual([self._serial_at(body, i) for i in range(len(body['data']))],
                         [103, 104])


class ResolveLocateIndexUnitTests(SimpleTestCase):
    """纯函数 T1：缺列/空串两条「不抛、不定位」的边界（API 接线由上面的用例覆盖）。"""

    @staticmethod
    def _frame():
        return pd.DataFrame({'Serial_No': [101, 102], 'Dut_No': [1, 2]})

    def test_missing_columns_return_none_and_empty(self):
        """显式列与回退序列列都不在帧上 → ``(None, '')``，不抛 KeyError。"""
        df = self._frame()
        self.assertEqual(
            resolve_locate_index(df, '101', 'NOPE', 'ALSO_NOPE'), (None, ''))

    def test_empty_locate_serial_is_not_provided(self):
        """空串 ``locate_serial`` 视为未提供 → ``(None, '')``，即使列存在。"""
        df = self._frame()
        self.assertEqual(
            resolve_locate_index(df, '', 'Serial_No', 'Serial_No'), (None, ''))

    def test_site_key_disambiguates_duplicate_serial(self):
        df = pd.DataFrame({'Serial_No': [104, 104], 'Site_No': [1, 2]})
        self.assertEqual(
            resolve_locate_index(df, '104', 'Serial_No', 'Serial_No', '2', 'Site_No'),
            (1, 'Serial_No'))
        self.assertEqual(
            resolve_locate_index(df, '104', 'Serial_No', 'Serial_No', '1', 'Site_No'),
            (0, 'Serial_No'))

    def test_site_without_site_column_returns_null(self):
        df = pd.DataFrame({'Serial_No': [104, 104]})
        self.assertEqual(
            resolve_locate_index(df, '104', 'Serial_No', 'Serial_No', '2', ''),
            (None, 'Serial_No'))

    def test_empty_site_falls_back_to_serial_only(self):
        df = pd.DataFrame({'Serial_No': [104, 104], 'Site_No': [1, 2]})
        self.assertEqual(
            resolve_locate_index(df, '104', 'Serial_No', 'Serial_No'),
            (0, 'Serial_No'))
