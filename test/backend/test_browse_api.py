"""Tests for /browse/ API response contract (查看数据性能优化后).

Regression pins for the 2026-08-11 browse optimizations:
* fail detection cached per file — response shape unchanged;
* ``fail_mask`` removed from the response (only the type definition in the
  frontend consumed it; the /analysis/detect_fail/ endpoint keeps its own);
* rows pre-serialized via pandas ``to_json`` — null/NaN semantics must match
  the old ``replace + to_dict`` path (empty value → null);
* **传输格式压缩（第二轮）**：`rows` 对象数组改为 `headers` + `data`
  （orient='values' 行值数组）+ `fail_cells`（并行数组）三键拆分——
  209MB payload → 68MB、前端 parse 4.6x 提速。zip 后行对象与旧 records
  格式逐值相等（bench 断言验证）。

Run directly:  python test/backend/test_browse_api.py
(Runs against an isolated test DB via DiscoverRunner — dev db.sqlite3 is
never touched.)
"""
import os
import shutil
import sys
import tempfile

# test/backend/ → project root (for `import config` / `from apps...`)
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings.unit')

import django  # noqa: E402

django.setup()

from django.test import TestCase  # noqa: E402
from rest_framework.test import APIClient  # noqa: E402

from apps.accounts.models import User  # noqa: E402
from apps.common.constants import PAGE_SIZE_MAX  # noqa: E402
from apps.datafiles.models import DataFile  # noqa: E402

PASSWORD = 'x-pass-12345678'

META_HEADER = 'CTA8280F\nDevice Name,TEST_DEVICE\nTestFileName,C:\\x\\prog.dll\n'

# 8 行：KELVIN_VIN 规格限 [0,2]（headers 中索引 11）。
#  fail 行（SW_Bin != 1）：row2(3.0 超限)、row5(5000 超限)、row6(2.5 超限)、
#  row7(1.0 在限内，仅 bin fail)、row8(空值，仅 bin fail)；pass 行 1/3/4。
#  Site_No 分布（站点筛选测试素材）：1,1,2,1,3,2,1,3。
#
# 临界橙色（borderline_cells）素材：
#  EDGE_HI/EDGE_LO 限值 [0,2]，FIXED_EQ 限值 [1,1]。
#  pass 行 1/3 的值也恰好落在 EDGE_* 的边界上 —— 必须被 bin!=1 条件排除；
#  fail 行 5/6/7/8 落在 EDGE_* 边界 → 橙色；FIXED_EQ 的等值任何行都不橙。
FAIL_CSV = (
    META_HEADER
    + '[Data]\n'
    + 'Index_No,Dut_No,Serial_No,Site_No,Dut_Pass,SW_Bin,X_COORD,Y_COORD,QR_Code,Test_Time,Data_Num,KELVIN_VIN,EDGE_HI,EDGE_LO,FIXED_EQ,\n'
    + 'Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,ohm,Unit,Unit,Unit,\n'
    + 'Min,Min,Min,Min,Min,Min,Min,Min,Min,Min,Min,0,0,0,1,\n'
    + 'Max,Max,Max,Max,Max,Max,Max,Max,Max,Max,Max,2,2,2,1,\n'
    + '1,1,1,1,TRUE,1,0,0,None,4.1,10,1.0,2,0,1,\n'
    + '2,1,2,1,TRUE,5,0,0,None,4.1,10,3.0,1,1,1,\n'
    + '3,1,2,2,TRUE,1,0,0,None,4.2,10,1.5,0,2,1,\n'
    + '4,1,3,1,TRUE,1,0,0,None,4.1,10,0.5,1,1,1,\n'
    + '5,1,3,3,TRUE,7,0,0,None,4.1,10,5000.0,0,0,1,\n'
    + '6,1,4,2,TRUE,5,0,0,None,4.1,10,2.5,2,0,1,\n'
    + '7,1,5,1,TRUE,5,0,0,None,4.1,10,1.0,2,0,1,\n'
    + '8,1,6,3,TRUE,5,0,0,None,4.3,10,,2,0,1,\n'
)


class BrowseApiTests(TestCase):
    """API 层：/browse/ 响应契约（查看数据页数据源）。"""

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.tmpdir = tempfile.mkdtemp(prefix='browse_api_test_')

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmpdir, ignore_errors=True)
        super().tearDownClass()

    def setUp(self):
        self.user = User.objects.create_user('browse_tester', 'bt@localhost', PASSWORD)
        self.client = APIClient()
        self.client.force_authenticate(user=self.user)
        path = os.path.join(self.tmpdir, f'browse_{self._testMethodName}.csv')
        with open(path, 'w', encoding='utf-8') as f:
            f.write(FAIL_CSV)
        self.datafile = DataFile.objects.create(
            owner=self.user,
            filename=os.path.basename(path),
            file_path=path,
            file_size=os.path.getsize(path),
            format_type='CTA8280F',
            status='ready',
        )

    def _browse(self, **params):
        """本文件里的 ``page_size=99999`` 读作「一次取全量」。

        执行域上界会与账号设置域同源后被钳到 ``PAGE_SIZE_MAX``（500），
        而夹具只有 8 行 < 500，所以「取全量」的语义不变；只有回显字段会带钳后值。
        """
        params.setdefault('datafile_id', self.datafile.id)
        return self.client.get('/api/v1/browse/', params)

    def _rewrite_fixture(self, table: str, format_type: str = 'CTA8280F') -> None:
        """用给定表体覆盖 setUp 写好的那份文件，并把 datafile 指过去。

        覆盖同一路径（而不是新建）与 ``test_system_columns_not_name_based`` 一致：
        filename 不参与本次判定，而解析缓存 key 含文件 mtime，覆盖即失效。
        """
        path = os.path.join(self.tmpdir, f'browse_{self._testMethodName}.csv')
        with open(path, 'w', encoding='utf-8') as f:
            f.write(META_HEADER + '[Data]\n' + table)
        self.datafile.file_path = path
        self.datafile.format_type = format_type
        self.datafile.save(update_fields=['file_path', 'format_type'])

    @staticmethod
    def _zip(body):
        """把新契约 headers+data+fail_cells+borderline_cells 还原为行对象（前端 zip 逻辑镜像）。"""
        cols = body['headers']
        return [
            {
                **{cols[j]: vals[j] for j in range(len(cols))},
                '__fail_cells__': body['fail_cells'][i],
                '__borderline_cells__': body.get('borderline_cells', [[]] * len(body['data']))[i],
            }
            for i, vals in enumerate(body['data'])
        ]

    def test_response_structure(self):
        resp = self._browse(page_size=99999, include_counts=1)
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body['total'], 8)
        self.assertEqual(body['page'], 1)
        # 回显的是**钳位后**的执行域块大小：上界与账号设置域同源
        # （apps/common/constants.PAGE_SIZE_MAX），详见 test_page_size_bounds.py。
        self.assertEqual(body['page_size'], PAGE_SIZE_MAX)
        self.assertEqual(body['total_pages'], 1)
        self.assertEqual(body['bin_column'], 'SW_Bin')
        self.assertEqual(body['fail_row_count'], 5)
        self.assertIn('KELVIN_VIN', body['headers'])
        # 传输格式：data 是 array-of-arrays、fail_cells 与之并行（等长）
        self.assertIsInstance(body['data'], list)
        self.assertIsInstance(body['data'][0], list)
        self.assertIsInstance(body['fail_cells'], list)
        self.assertEqual(len(body['data']), len(body['fail_cells']), 'fail_cells 必须与 data 行并行')
        self.assertIsInstance(body['borderline_cells'], list)
        self.assertEqual(
            len(body['data']), len(body['borderline_cells']),
            'borderline_cells 必须与 data 行并行',
        )
        self.assertEqual(len(body['data']), 8)
        # headers 不含内部 fail 列
        self.assertNotIn('__fail_cells__', body['headers'])
        # col_meta 契约（include_counts=1 的首包追加普查计数，见 test_page1_col_meta_carries_census）
        self.assertEqual(
            body['col_meta']['KELVIN_VIN'],
            {
                'unit': 'ohm', 'min': '0', 'max': '2',
                'valid_count': 6, 'only_item_fail_count': 3, 'total_fail_count': 3,
            },
        )
        # 死键 fail_mask 已移除
        self.assertNotIn('fail_mask', body)
        # 行序保持文件顺序（Index_No 是 headers 第 0 列）
        self.assertEqual(body['data'][0][0], 1)
        self.assertEqual(body['data'][-1][0], 8)

    def test_fail_cells_are_native_arrays(self):
        """zip 后 __fail_cells__ 为原生 list（非 JSON 字符串），且每个行都携带。"""
        resp = self._browse(page_size=99999)
        body = resp.json()
        rows = self._zip(body)
        bin_col = body['bin_column']
        by_idx = {r['Index_No']: r for r in rows}
        # pass 行：[]（恒存在）
        self.assertEqual(by_idx[1]['__fail_cells__'], [])
        self.assertIsInstance(by_idx[1]['__fail_cells__'], list)
        # 超限 fail 行：测试列在前、bin 列最后
        self.assertEqual(by_idx[2]['__fail_cells__'], ['KELVIN_VIN', bin_col])
        self.assertEqual(by_idx[5]['__fail_cells__'], ['KELVIN_VIN', bin_col])
        self.assertEqual(by_idx[6]['__fail_cells__'], ['KELVIN_VIN', bin_col])
        # 仅 bin fail（值在限内 / 空值）：只列 bin 列
        self.assertEqual(by_idx[7]['__fail_cells__'], [bin_col])
        self.assertEqual(by_idx[8]['__fail_cells__'], [bin_col])

    def test_borderline_cells_are_parallel_and_window_only(self):
        """临界单元格：只标 bin!=1 且值恰好等于 min/max 的「真规格窗」列。

        - pass 行即使值等于 limit 也不标（row1 EDGE_HI=2 / EDGE_LO=0，row3 反向）；
        - min==max 的 FIXED_EQ 在 fail 行等值也不标（等值是固定值测试的通过态）；
        - fail 行 5/6/7/8 的 EDGE_HI/EDGE_LO 边界值标橙；
        - Bin 列本身永远不进临界列表。
        """
        body = self._browse(page_size=99999).json()
        self.assertEqual(len(body['borderline_cells']), len(body['data']))
        rows = self._zip(body)
        by_idx = {r['Index_No']: r for r in rows}
        bin_col = body['bin_column']
        # pass 行：边界等值不算临界
        self.assertEqual(by_idx[1]['__borderline_cells__'], [])
        self.assertEqual(by_idx[3]['__borderline_cells__'], [])
        # 严格越限行（row2 的 KELVIN_VIN）没有边界等值
        self.assertEqual(by_idx[2]['__borderline_cells__'], [])
        # fail 行边界等值 → 橙色候选，且保持文件列序
        for idx in (5, 6, 7, 8):
            self.assertEqual(by_idx[idx]['__borderline_cells__'], ['EDGE_HI', 'EDGE_LO'])
            self.assertNotIn('FIXED_EQ', by_idx[idx]['__borderline_cells__'])
            self.assertNotIn(bin_col, by_idx[idx]['__borderline_cells__'])
        # 临界列表不改变 fail_cells 语义
        self.assertEqual(by_idx[7]['__fail_cells__'], [bin_col])
        self.assertEqual(by_idx[8]['__fail_cells__'], [bin_col])

    def test_borderline_cells_present_on_page_gt1(self):
        """IRM 翻页也要拿到与 data 并行的临界数组（不能只给 page==1）。"""
        body = self._browse(page=3, page_size=3).json()
        self.assertIn('borderline_cells', body)
        self.assertEqual(len(body['borderline_cells']), len(body['data']))

    def test_empty_value_serializes_as_null(self):
        """row8 KELVIN_VIN 为空 → data 中 null（pandas to_json 与旧 replace 语义一致）。"""
        resp = self._browse(page_size=99999)
        body = resp.json()
        vin_idx = body['headers'].index('KELVIN_VIN')
        row8 = next(vals for vals in body['data'] if vals[0] == 8)
        self.assertIsNone(row8[vin_idx])

    def test_pass_filter(self):
        resp = self._browse(page_size=99999, pass_filter='PASS')
        self.assertEqual(resp.json()['total'], 3)
        self.assertEqual(len(resp.json()['data']), 3)
        resp = self._browse(page_size=99999, pass_filter='FAIL')
        self.assertEqual(resp.json()['total'], 5)

    def test_search_param_rejected(self):
        """``search`` 全文过滤已从本端点删除（2026-10-17 P1-5）。

        删它的原因：275MB 文件上实测 16.2s，且全仓没有调用方——查看数据的真实
        筛选走 ag-grid IRM 的 ``filter_model``（逐列，实测 152ms/块）。
        必须回 400 而不是静默忽略：静默会让直连调用方以为筛过了，实际拿到的是全表。
        """
        resp = self._browse(page_size=99999, search='5000')
        self.assertEqual(resp.status_code, 400)
        self.assertEqual(resp.json()['code'], 'unsupported_param')

    def test_empty_search_param_also_rejected(self):
        """判据是「参数存在」而不是「参数非空」：``?search=`` 同样 400。

        钉住这条是因为两种写法都能让上一条绿，但语义不同 —— 按存在拒绝才是
        「这个参数在本端点上不存在」；前端 ``cleanParams`` 会剥掉空串，所以
        真正的 UI 调用方不受这条规则影响。
        """
        resp = self._browse(page_size=99999, search='')
        self.assertEqual(resp.status_code, 400)

    def test_pagination_slice(self):
        resp = self._browse(page=2, page_size=3)
        body = resp.json()
        self.assertEqual(body['total'], 8)
        self.assertEqual(body['total_pages'], 3)
        self.assertEqual([vals[0] for vals in body['data']], [4, 5, 6])
        self.assertEqual(len(body['data']), len(body['fail_cells']))

    def test_pagination_beyond_end_returns_empty_rows(self):
        resp = self._browse(page=99, page_size=3)
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body['data'], [])
        self.assertEqual(body['fail_cells'], [])
        self.assertEqual(body['total'], 8)

    def test_ownership_isolation(self):
        other = User.objects.create_user('browse_other', 'bo@localhost', PASSWORD)
        self.client.force_authenticate(user=other)
        resp = self._browse(page_size=99999)
        self.assertEqual(resp.status_code, 404)

    def test_missing_datafile_id_400(self):
        resp = self.client.get('/api/v1/browse/', {})
        self.assertEqual(resp.status_code, 400)

    # ── 服务端分页新增契约（2026-08-12，IRM） ──

    def test_site_filter(self):
        resp = self._browse(page_size=99999, site_filter='2')
        body = resp.json()
        self.assertEqual(body['total'], 2)
        site_idx = body['headers'].index('Site_No')
        self.assertTrue(all(str(vals[site_idx]) == '2' for vals in body['data']))
        resp = self._browse(page_size=99999, site_filter='99')
        self.assertEqual(resp.json()['total'], 0)
        self.assertEqual(resp.json()['data'], [])

    def test_sort_model_asc_nan_last(self):
        resp = self._browse(page_size=99999, sort_model='[{"colId":"KELVIN_VIN","sort":"asc"}]')
        body = resp.json()
        vin_idx = body['headers'].index('KELVIN_VIN')
        values = [vals[vin_idx] for vals in body['data']]
        # NaN 恒排最后（row8 空值）
        self.assertIsNone(values[-1], 'NaN 必须排最后')
        num = [v for v in values[:-1] if v is not None]
        self.assertEqual(num, sorted(num))

    def test_sort_model_desc_nan_last(self):
        resp = self._browse(page_size=99999, sort_model='[{"colId":"KELVIN_VIN","sort":"desc"}]')
        body = resp.json()
        vin_idx = body['headers'].index('KELVIN_VIN')
        values = [vals[vin_idx] for vals in body['data']]
        self.assertIsNone(values[-1])
        num = [v for v in values[:-1] if v is not None]
        self.assertEqual(num, sorted(num, reverse=True))

    def test_sort_model_multi_column(self):
        resp = self._browse(
            page_size=99999,
            sort_model='[{"colId":"SW_Bin","sort":"asc"},{"colId":"KELVIN_VIN","sort":"desc"}]',
        )
        body = resp.json()
        bin_idx = body['headers'].index('SW_Bin')
        vin_idx = body['headers'].index('KELVIN_VIN')
        pairs = [(vals[bin_idx], vals[vin_idx] or 0) for vals in body['data']]
        # 组间 bin 升序、组内 KELVIN_VIN 降序
        self.assertEqual(pairs, sorted(pairs, key=lambda p: (p[0], -p[1])))

    def test_sort_model_unknown_column_ignored(self):
        resp = self._browse(page_size=99999, sort_model='[{"colId":"NOPE","sort":"asc"}]')
        self.assertEqual(resp.status_code, 200)
        self.assertEqual([vals[0] for vals in resp.json()['data']], [1, 2, 3, 4, 5, 6, 7, 8])

    def test_sort_model_malformed_400(self):
        resp = self._browse(page_size=99999, sort_model='not-json')
        self.assertEqual(resp.status_code, 400)

    def test_fail_row_count_is_filtered_semantics(self):
        base = {'page_size': 99999}
        self.assertEqual(self._browse(**base).json()['fail_row_count'], 5)
        # Site 2 的 fail 行：row6（SW_Bin=5 超限）—— row3 是 pass
        self.assertEqual(self._browse(**base, site_filter='2').json()['fail_row_count'], 1)
        self.assertEqual(self._browse(**base, pass_filter='PASS').json()['fail_row_count'], 0)
        self.assertEqual(self._browse(**base, pass_filter='FAIL').json()['fail_row_count'], 5)
        # 原第五条用 ``search='5000'`` 表达「fail_row_count 在筛选集内算」，
        # search 删除后这三条组合已足够表达同一语义，不再另加素材。

    def test_page1_carries_site_options_and_numeric_columns(self):
        body = self._browse(page_size=100).json()
        self.assertEqual(set(body['site_options']), {'1', '2', '3'})
        num = body['numeric_columns']
        self.assertIn('KELVIN_VIN', num)
        self.assertIn('Index_No', num)
        self.assertIn('SW_Bin', num, '数字字符串 object 列必须值级判定为数值')
        self.assertNotIn('QR_Code', num, '全 NaN 列（解析后 float64）无实际数值')
        self.assertNotIn('Dut_Pass', num, 'bool 列非数值（TRUE/FALSE 旧前端判定非数值）')

    def test_page1_carries_system_columns(self):
        """记录级列（系统列）按格式权威列表下发：完整记录块 + 测试列排除。
        CTA8280F 的 SYSTEM_COLUMNS 中 Start_Time/Handler_Time/Alarm 不在本
        fixture 头部 → 相交后按文件列序输出；KELVIN_VIN 是测试列，不得混入。
        """
        body = self._browse(page_size=100).json()
        self.assertEqual(
            body['system_columns'],
            ['Index_No', 'Dut_No', 'Serial_No', 'Site_No', 'Dut_Pass', 'SW_Bin',
             'X_COORD', 'Y_COORD', 'QR_Code', 'Test_Time', 'Data_Num'],
        )
        self.assertNotIn('KELVIN_VIN', body['system_columns'])

    def test_system_columns_not_name_based(self):
        """回归（2026-08-25 用户 BPD87500 报告）：以 device_/site_ 等前缀命名的
        测试项（Device_Fused_Flag1/2、SITE_CHECK）不得被误判为系统列——
        系统列判定必须来自按格式权威列表，不能是列名前缀启发式。"""
        path = os.path.join(self.tmpdir, f'browse_{self._testMethodName}.csv')
        with open(path, 'w', encoding='utf-8') as f:
            f.write(
                'CTA8290D\n'
                + '[Data]\n'
                + 'Serial_No,Part_No,Dut_No,Site_No,Dut_Pass,SW_Bin,X_COORD,Y_COORD,'
                + 'QR_Code,Start_T,Test_Time,Alarm,Data_Cnt,TRIM_Read,Device_Fused_Flag1\n'
                + 'Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,bit,bit\n'
                + 'Min,Min,Min,Min,Min,Min,Min,Min,Min,Min,Min,Min,Min,0,0\n'
                + 'Max,Max,Max,Max,Max,Max,Max,Max,Max,Max,Max,Max,Max,1,1\n'
                + '1,1,1,1,TRUE,1,0,0,None,1.0,1.0,None,1,0.5,1\n'
            )
        df = self.datafile
        df.file_path = path
        df.format_type = 'CTA8290D'
        df.save(update_fields=['file_path', 'format_type'])
        body = self._browse(page_size=100).json()
        self.assertEqual(
            body['system_columns'],
            ['Serial_No', 'Part_No', 'Dut_No', 'Site_No', 'Dut_Pass', 'SW_Bin',
             'X_COORD', 'Y_COORD', 'QR_Code', 'Start_T', 'Test_Time', 'Alarm', 'Data_Cnt'],
        )
        self.assertNotIn('Device_Fused_Flag1', body['system_columns'])
        # Device_Fused_Flag1 与 TRIM_Read 一样是测试列（显示测试列可选择集）
        self.assertIn('Device_Fused_Flag1', [c for c in body['headers'] if c not in body['system_columns']])

    def test_page_gt1_omits_meta_only_fields(self):
        body = self._browse(page=2, page_size=3).json()
        self.assertNotIn('site_options', body)
        self.assertNotIn('numeric_columns', body)
        self.assertNotIn('system_columns', body)
        self.assertNotIn('serial_column', body)
        self.assertEqual([vals[0] for vals in body['data']], [4, 5, 6])

    # ── 表头普查计数（2026-11-26，排除规则批次） ──
    # 计数口径见 docs/superpowers/specs/2026-11-26-analysis-exclusions-only-item-fail-design.md §4.2：
    # 「到达」要求该行不是「仅 Bin!=1」（fail_cells 去掉 Bin 列后为空），且更早的测试项没红；
    # 「有效」在「到达」之上再要求当前值有限。
    # 本 fixture（8 行）：测试项序 KELVIN_VIN → EDGE_HI → EDGE_LO → FIXED_EQ。
    #   row2/5/6（KELVIN_VIN 越限）、row1/3/4（pass）、row7/8（仅 SW_Bin!=1）——
    #   row7 的 KELVIN_VIN=1.0 虽在限内、row8 为空值，但两行都是 bin-only fail，
    #   按 §4.2 一律不计入任何测试项的到达/有效，于是 KELVIN_VIN 有效 = 8-2 = 6（不是 7）。
    #   仅本项 fail：row2/5/6 的测试项失败集合恰为 {KELVIN_VIN} → 3。
    # EDGE_HI 在 KELVIN_VIN 之后：只有 row1/3/4 三行 pass 行到达它（row2/5/6 前面已红，
    # row7/8 bin-only），无行仅 EDGE_HI 失败 → 3 / 0。

    def test_page1_col_meta_carries_census(self):
        body = self._browse(page_size=99999, include_counts=1).json()
        for name, expected in (('KELVIN_VIN', (6, 3, 3)), ('EDGE_HI', (3, 0, 0))):
            meta = body['col_meta'][name]
            self.assertEqual((meta['valid_count'], meta['only_item_fail_count'],
                              meta['total_fail_count']), expected)
        # 非测试项（无 Min/Max 的列）不得挂计数键
        self.assertNotIn('valid_count', body['col_meta']['SW_Bin'])
        self.assertNotIn('valid_count', body['col_meta']['Serial_No'])

    def test_page_gt1_omits_census_fields(self):
        body = self._browse(page=2, page_size=3).json()
        for meta in body['col_meta'].values():
            self.assertFalse({'valid_count', 'only_item_fail_count', 'total_fail_count'} & set(meta))
        # 同一请求链上先要一次首包：缓存条目里的 col_meta 不得被就地改写，
        # 否则 page>1（以及后续所有文件）都会带出上一次的计数。
        self._browse(page_size=10)
        body = self._browse(page=2, page_size=3).json()
        self.assertNotIn('valid_count', body['col_meta']['KELVIN_VIN'],
                         '首包普查就地改了缓存的 col_meta')

    def test_display_filters_do_not_change_census(self):
        all_body = self._browse(page_size=99999, include_counts=1).json()
        fail_body = self._browse(page_size=99999, pass_filter='FAIL', include_counts=1).json()
        site_body = self._browse(page_size=99999, site_filter='1', include_counts=1).json()
        for body in (all_body, fail_body, site_body):
            self.assertEqual(body['col_meta']['KELVIN_VIN']['valid_count'], 6)
            self.assertEqual((body['col_meta']['KELVIN_VIN']['only_item_fail_count'],
                              body['col_meta']['KELVIN_VIN']['total_fail_count']), (3, 3))

    # ── 序列列下发（2026-10-17 固定列支持 serial） ──

    def test_page1_carries_serial_column_by_priority_not_column_order(self):
        """serial_column 必须走 get_serial_column 的优先级，不能按列序取第一个。

        本 fixture 的列序是 Index_No, Dut_No, Serial_No —— 按列序会返回 Dut_No。
        四种格式的序列列名各不相同（CTA8290D/8280F=Serial_No、ETS88='Serial #'、
        STS8200=PART_ID），前端固定列要直接拿到权威答案，不许再按名称猜。
        """
        body = self._browse(page_size=100).json()
        self.assertEqual(body['serial_column'], 'Serial_No')

    def test_page1_serial_column_null_when_no_candidate(self):
        """无序列列时下发 null（不是缺键、不是空串）——前端按 falsy 判断，
        拿到 '' 与 null 的行为不同，契约必须钉死。"""
        self._rewrite_fixture(
            'Index_No,Site_No,Dut_Pass,SW_Bin,KELVIN_VIN,\n'
            'Unit,Unit,Unit,Unit,ohm,\n'
            'Min,Min,Min,Min,0,\n'
            'Max,Max,Max,Max,2,\n'
            '1,1,TRUE,1,1.0,\n'
        )
        body = self._browse(page_size=100).json()
        self.assertIsNone(body['serial_column'])

    def test_page1_serial_column_prefers_dut_over_part_id(self):
        """没有 Serial_* 时按优先级回退：dut 分词精确匹配排在 part_id 之前。

        列序故意把 PART_ID 放前面 —— 按列序会返回 PART_ID，按优先级必须返回 Dut_No。
        （Dut_Pass 不能当序列列：_dut_column_match 显式排除 pass/fail 布尔列。）
        """
        self._rewrite_fixture(
            'PART_ID,Dut_No,Dut_Pass,Site_No,SW_Bin,KELVIN_VIN,\n'
            'Unit,Unit,Unit,Unit,Unit,ohm,\n'
            'Min,Min,Min,Min,Min,0,\n'
            'Max,Max,Max,Max,Max,2,\n'
            '9001,7,TRUE,1,1,1.0,\n'
        )
        body = self._browse(page_size=100).json()
        self.assertEqual(body['serial_column'], 'Dut_No')

    def test_page1_serial_column_falls_back_to_part_id(self):
        """既无 Serial_* 也无 Dut_No 时，按 part+id 双子串回退（STS8200 的形状）。"""
        self._rewrite_fixture(
            'SITE_NUM,PART_ID,PASSFG,SOFT_BIN,KELVIN_VIN,\n'
            'Unit,Unit,Unit,Unit,ohm,\n'
            'Min,Min,Min,Min,0,\n'
            'Max,Max,Max,Max,2,\n'
            '1,9001,1,1,1.0,\n'
        )
        body = self._browse(page_size=100).json()
        self.assertEqual(body['serial_column'], 'PART_ID')

    # ── 服务端列过滤（2026-08-12，方案 A：filter_model 白名单算子） ──

    def test_filter_number_equals(self):
        body = self._browse(
            page_size=99999,
            filter_model='{"KELVIN_VIN":{"filterType":"number","type":"equals","filter":1.0}}',
        ).json()
        self.assertEqual(body['total'], 2)  # row1、row7 为 1.0

    def test_filter_number_less_than(self):
        body = self._browse(
            page_size=99999,
            filter_model='{"KELVIN_VIN":{"filterType":"number","type":"lessThan","filter":1.0}}',
        ).json()
        self.assertEqual(body['total'], 1)  # row4 = 0.5

    def test_filter_number_in_range(self):
        body = self._browse(
            page_size=99999,
            filter_model='{"KELVIN_VIN":{"filterType":"number","type":"inRange","filter":1.0,"filterTo":2.0}}',
        ).json()
        self.assertEqual(body['total'], 3)  # 1.0(row1) 1.5(row3) 1.0(row7)

    def test_filter_text_contains_case_insensitive(self):
        body = self._browse(
            page_size=99999,
            filter_model='{"Serial_No":{"filterType":"text","type":"contains","filter":"SER"}}',
        ).json()
        # 无匹配（Serial_No 是数字串）——用真实文本断言：contains '2' 命中 row2/row3
        body2 = self._browse(
            page_size=99999,
            filter_model='{"Serial_No":{"filterType":"text","type":"contains","filter":"2"}}',
        ).json()
        self.assertEqual(body['total'], 0)
        self.assertEqual(body2['total'], 2)

    def test_filter_text_starts_with(self):
        body = self._browse(
            page_size=99999,
            filter_model='{"Serial_No":{"filterType":"text","type":"startsWith","filter":"3"}}',
        ).json()
        self.assertEqual(body['total'], 2)  # Serial_No 3 的行：row4、row5

    def test_filter_multi_column_and(self):
        body = self._browse(
            page_size=99999,
            filter_model=(
                '{"SW_Bin":{"filterType":"number","type":"equals","filter":5},'
                '"KELVIN_VIN":{"filterType":"number","type":"lessThan","filter":3.0}}'
            ),
        ).json()
        # SW_Bin=5 的行：row2(3.0 不小于3 排除)、row6(2.5)、row7(1.0)、row8(NaN 排除) → 2
        self.assertEqual(body['total'], 2)

    def test_filter_empty_blank_semantics(self):
        body = self._browse(
            page_size=99999,
            filter_model='{"KELVIN_VIN":{"filterType":"number","type":"empty"}}',
        ).json()
        self.assertEqual(body['total'], 1)  # row8 KELVIN_VIN 为空

    def test_filter_unknown_column_ignored(self):
        body = self._browse(
            page_size=99999,
            filter_model='{"NOPE":{"filterType":"number","type":"equals","filter":1}}',
        ).json()
        self.assertEqual(body['total'], 8)

    def test_filter_malformed_400(self):
        resp = self._browse(page_size=99999, filter_model='not-json')
        self.assertEqual(resp.status_code, 400)

    def test_filter_affects_fail_row_count(self):
        body = self._browse(
            page_size=99999,
            filter_model='{"KELVIN_VIN":{"filterType":"number","type":"greaterThan","filter":2.0}}',
        ).json()
        # KELVIN_VIN > 2：row2(3.0 fail)、row5(5000 fail)、row6(2.5 fail) → 3 行全 fail
        self.assertEqual(body['total'], 3)
        self.assertEqual(body['fail_row_count'], 3)

    def test_filter_set_values(self):
        body = self._browse(
            page_size=99999,
            filter_model='{"SW_Bin":{"filterType":"set","values":["1","7"]}}',
        ).json()
        # SW_Bin 1 或 7：row1/3/4（bin1）+ row5（bin7）→ 4
        self.assertEqual(body['total'], 4)


if __name__ == '__main__':
    # Isolated test DB (never touches dev db.sqlite3) + transaction rollback.
    from django.test.runner import DiscoverRunner
    runner = DiscoverRunner(verbosity=1)
    failures = runner.run_tests(['test.backend.test_browse_api'])
    sys.exit(1 if failures else 0)
