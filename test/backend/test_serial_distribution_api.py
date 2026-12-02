"""Tests for analysis API bare-200 error paths → 400 migration.

Pins the fix for "缺列时图表静默空白无报错"（serial_distribution +
wafer_map）：之前缺 Serial_No / 坐标列时后端以 HTTP 200 返回
``{'error': '...'}``，前端把它当正常数据渲染出空图/空白（无任何提示）。
修复后这些错误必须走 400 + detail，前端 axios 错误路径才能弹出提示。
（统一错误形态后机器码在 ``code`` 键：``{code, message, detail}``。）

Run directly:  python test/backend/test_serial_distribution_api.py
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
from apps.datafiles.models import DataFile  # noqa: E402

PASSWORD = 'x-pass-12345678'

META_HEADER = 'CTA8280F\nDevice Name,TEST_DEVICE\nTestFileName,C:\\x\\prog.dll\n'


def _write_csv(dirpath, name, content):
    path = os.path.join(dirpath, name)
    with open(path, 'w', encoding='utf-8') as f:
        f.write(content)
    return path


def _no_serial_csv():
    """CTA8280F 最小文件：serial/dut/part 候选列全无（连 Dut_No 都没有）。"""
    return (
        META_HEADER
        + '[Data]\n'
        + 'Site_No,SW_Bin,KELVIN_VIN,\n'
        + 'Unit,Unit,ohm,\n'
        + 'Min,Min,0,\n'
        + 'Max,Max,2,\n'
        + '1,1,0.5,\n'
        + '1,1,0.7,\n'
    )


def _dut_only_csv():
    """真实机台导出形态：无 Serial_No，唯一标识是 Dut_No（每 site 内序号）。"""
    return (
        META_HEADER
        + '[Data]\n'
        + 'Dut_No,Site_No,Dut_Pass,SW_Bin,X_COORD,Y_COORD,QR_CODE,Test_Time,Data_Num,KELVIN_VIN,\n'
        + 'Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,ohm,\n'
        + 'Min,Min,Min,Min,Min,Min,Min,Min,Min,Min,0,\n'
        + 'Max,Max,Max,Max,Max,Max,Max,Max,Max,Max,2,\n'
        + ' 1,1,TRUE,1,0,0,None,4.1,10,0.5,\n'
        + ' 2,1,TRUE,1,0,0,None,4.2,10,0.7,\n'
    )


def _with_serial_csv():
    """标准 CTA8280F 最小文件：含 Index_No / Serial_No / 坐标列。"""
    return (
        META_HEADER
        + '[Data]\n'
        + 'Index_No,Dut_No,Serial_No,Site_No,Dut_Pass,SW_Bin,X_COORD,Y_COORD,QR_Code,Test_Time,Data_Num,KELVIN_VIN,\n'
        + 'Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,ohm,\n'
        + 'Min,Min,Min,Min,Min,Min,Min,Min,Min,Min,Min,Min,0,\n'
        + 'Max,Max,Max,Max,Max,Max,Max,Max,Max,Max,Max,Max,2,\n'
        + '1,1,1,1,TRUE,1,0,0,None,4.1,10,0.5,\n'
        + '2,1,2,1,TRUE,1,0,0,None,4.2,10,0.7,\n'
    )


def _serial_limits_csv(values, kelvin_min='0', kelvin_max='2'):
    """含 Index_No / Serial_No 的最小文件，KELVIN_VIN 的 Min/Max 行可定制。

    ``kelvin_max='n/a'`` 用来造「单边 RDL」；``values`` 直接决定 mean/std
    （序列 x 轴的 S3 范围线由它们推出）。
    """
    rows = ''.join(
        f'{i},{i},{i},1,TRUE,1,0,0,None,4.1,10,{v},\n'
        for i, v in enumerate(values, start=1)
    )
    return (
        META_HEADER
        + '[Data]\n'
        + 'Index_No,Dut_No,Serial_No,Site_No,Dut_Pass,SW_Bin,X_COORD,Y_COORD,QR_Code,Test_Time,Data_Num,KELVIN_VIN,\n'
        + 'Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,ohm,\n'
        + f'Min,Min,Min,Min,Min,Min,Min,Min,Min,Min,Min,{kelvin_min},\n'
        + f'Max,Max,Max,Max,Max,Max,Max,Max,Max,Max,Max,{kelvin_max},\n'
        + rows
    )


def _no_coord_csv():
    """CTA8280F 最小文件：无 X_COORD/Y_COORD 坐标列（晶圆图缺陷形态）。"""
    return (
        META_HEADER
        + '[Data]\n'
        + 'Index_No,Dut_No,Serial_No,Site_No,Dut_Pass,SW_Bin,QR_Code,Test_Time,Data_Num,KELVIN_VIN,\n'
        + 'Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,ohm,\n'
        + 'Min,Min,Min,Min,Min,Min,Min,Min,Min,Min,0,\n'
        + 'Max,Max,Max,Max,Max,Max,Max,Max,Max,Max,2,\n'
        + '1,1,1,1,TRUE,1,None,4.1,10,0.5,\n'
        + '2,1,2,1,TRUE,1,None,4.2,10,0.7,\n'
    )


class SerialDistributionApiTests(TestCase):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.tmpdir = tempfile.mkdtemp(prefix='serial_dist_test_')

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmpdir, ignore_errors=True)
        super().tearDownClass()

    def setUp(self):
        self.user = User.objects.create_user('serial_tester', 'st@localhost', PASSWORD)
        self.client = APIClient()
        self.client.force_authenticate(user=self.user)

    def _register_file(self, name, content):
        path = _write_csv(self.tmpdir, name, content)
        return DataFile.objects.create(
            owner=self.user,
            filename=name,
            file_path=path,
            file_size=os.path.getsize(path),
            format_type='CTA8280F',
            status='ready',
        )

    def _post(self, datafile, param='KELVIN_VIN'):
        return self.client.post(
            '/api/v1/analysis/serial_distribution/',
            {'file_id': datafile.id, 'param': param},
            format='json',
        )

    def test_no_serial_column_returns_400_with_detail(self):
        """回归钉：serial/dut/part 候选全无必须 400 + 中文 detail（此前 200 静默空白）。"""
        df_row = self._register_file('no_serial.csv', _no_serial_csv())
        resp = self._post(df_row)
        self.assertEqual(resp.status_code, 400)
        self.assertEqual(resp.data['code'], 'no_serial_column')
        self.assertTrue(resp.data.get('detail'))

    def test_dut_only_column_falls_back_to_dut_no(self):
        """回归钉：无 Serial_No 但有 Dut_No（真实机台导出）→ 200 回退 Dut_No。

        Dut_No 是每 site 内序号（与 STS8200 的 PART_ID 同语义），此前
        ``get_serial_column`` 只匹配 serial / part+id → 400 序列图不可用。
        """
        df_row = self._register_file('dut_only.csv', _dut_only_csv())
        resp = self._post(df_row)
        self.assertEqual(resp.status_code, 200, resp.content)
        body = resp.data
        self.assertEqual(body['serial_col'], 'Dut_No')
        self.assertEqual(body['serial_candidates'], ['Dut_No'])
        self.assertEqual(body['continuous_serials'], [1, 2])
        total = sum(len(s['data']) for s in body['series_data'])
        self.assertEqual(total, 2, '每行一个序列点')

    def test_with_serial_column_returns_points(self):
        df_row = self._register_file('with_serial.csv', _with_serial_csv())
        resp = self._post(df_row)
        self.assertEqual(resp.status_code, 200)
        body = resp.data
        self.assertEqual(body['serial_col'], 'Serial_No')
        self.assertEqual(body['continuous_serials'], [1, 2])
        total = sum(len(s['data']) for s in body['series_data'])
        self.assertEqual(total, 2, '每行一个 serial 点')

    def test_missing_file_id_400(self):
        resp = self.client.post(
            '/api/v1/analysis/serial_distribution/',
            {'param': 'KELVIN_VIN'},
            format='json',
        )
        self.assertEqual(resp.status_code, 400)
        self.assertEqual(resp.data['code'], 'file_id_required')


class SerialDistributionRangeLimitTests(TestCase):
    """B2 需求 5：序列分布「规格限」恒为 RDL 原限，另叠加当前档位范围线。

    契约（Task 4a）：
    * ``lower_limit/upper_limit`` 恢复为 ``stats['rdl']``（切档不再改动 LSL/USL）；
    * 新增 ``range_lower/range_upper/range_type``——当前档位的那一对限值；
      CL 单边/无 custom 一律 None（数据极值不是用户限，不画幻影范围线）；
    * ``marks`` 里「规格限」标签恒为 LSL/USL（@RDL），「范围限」（紫
      ``#AB47BC``）承载当前档位、恒在最后；RDL 档不重复画；
    * ``y_min/y_max`` 取两对限值的并集 + 10% padding（双值才加）。
    """

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.tmpdir = tempfile.mkdtemp(prefix='serial_range_test_')

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmpdir, ignore_errors=True)
        super().tearDownClass()

    def setUp(self):
        self.user = User.objects.create_user('serial_range_tester', 'sr@localhost', PASSWORD)
        self.client = APIClient()
        self.client.force_authenticate(user=self.user)

    def _register_file(self, name, content):
        path = _write_csv(self.tmpdir, name, content)
        return DataFile.objects.create(
            owner=self.user,
            filename=name,
            file_path=path,
            file_size=os.path.getsize(path),
            format_type='CTA8280F',
            status='ready',
        )

    def _post_range(self, datafile, range_type='RDL', chart_config=None, **extra):
        payload = {
            'file_id': datafile.id,
            'param': 'KELVIN_VIN',
            'range_type': range_type,
            'chart_config': chart_config or ['limit'],
        }
        payload.update(extra)
        return self.client.post(
            '/api/v1/analysis/serial_distribution/', payload, format='json')

    def _marks_by_name(self, body):
        return {m['name']: m for m in body['marks']}

    def test_rdl_limits_and_axis_stay_original(self):
        """RDL 档行为不变：LSL/USL = RDL，Y 轴 RDL ±10%，无范围线。"""
        df_row = self._register_file(
            'range_rdl.csv', _serial_limits_csv([0.5, 1.5]))
        resp = self._post_range(df_row, 'RDL')
        self.assertEqual(resp.status_code, 200, resp.content)
        body = resp.data
        self.assertEqual(body['lower_limit'], 0.0)
        self.assertEqual(body['upper_limit'], 2.0)
        self.assertEqual(body['range_type'], 'RDL')
        self.assertEqual(body['range_lower'], 0.0)
        self.assertEqual(body['range_upper'], 2.0)
        self.assertEqual([m['name'] for m in body['marks']], ['规格限'])
        self.assertAlmostEqual(body['y_min'], -0.2)
        self.assertAlmostEqual(body['y_max'], 2.2)

    def test_s3_keeps_rdl_spec_lines_and_adds_range_line(self):
        """S3：LSL/USL 仍 @RDL，(mean∓3σ) 以紫「范围限」叠加且恒在最后。"""
        # values 0.5/1.5 → mean=1.0, std=0.5 → S3=(-0.5, 2.5)，比 RDL(0,2) 更宽
        df_row = self._register_file(
            'range_s3.csv', _serial_limits_csv([0.5, 1.5]))
        resp = self._post_range(df_row, 'S3', ['limit', 's3'])
        self.assertEqual(resp.status_code, 200, resp.content)
        body = resp.data
        self.assertEqual(body['lower_limit'], 0.0)
        self.assertEqual(body['upper_limit'], 2.0)
        self.assertAlmostEqual(body['range_lower'], -0.5)
        self.assertAlmostEqual(body['range_upper'], 2.5)
        self.assertEqual(body['range_type'], 'S3')

        # 顺序钉：规格限 → σ 组（未改动）→ 范围组最后（后画在上）
        self.assertEqual(
            [m['name'] for m in body['marks']], ['规格限', '3σ范围', '范围限'])

        marks = self._marks_by_name(body)
        spec = marks['规格限']['markLine']['data']
        self.assertEqual([d['yAxis'] for d in spec], [0.0, 2.0])
        self.assertEqual(
            [d['label']['formatter'] for d in spec], ['LSL', 'USL'])

        rng = marks['范围限']['markLine']['data']
        self.assertAlmostEqual(rng[0]['yAxis'], -0.5)
        self.assertAlmostEqual(rng[1]['yAxis'], 2.5)
        self.assertEqual(
            [d['label']['formatter'] for d in rng], ['S3下限', 'S3上限'])
        for item in rng:
            self.assertEqual(item['lineStyle']['color'], '#AB47BC')
            self.assertEqual(item['lineStyle']['type'], 'dashed')
            self.assertEqual(item['lineStyle']['width'], 3)
            # 范围线标签贴下侧：与 σ 组（insideEndTop）错开，避免互相叠字
            self.assertEqual(item['label']['position'], 'insideEndBottom')

        # σ 组标签位置保持不动（范围组下移是为了给 σ 组让位）
        for item in marks['3σ范围']['markLine']['data']:
            self.assertEqual(item['label']['position'], 'insideEndTop')

        # Y 轴并集：S3 比 RDL 宽 → (-0.5, 2.5) ± 10%
        self.assertLessEqual(body['y_min'], 0.0)
        self.assertGreaterEqual(body['y_max'], 2.0)
        self.assertAlmostEqual(body['y_min'], -0.8)
        self.assertAlmostEqual(body['y_max'], 2.8)

    def test_cl_double_custom_draws_cl_range_line(self):
        """CL 双 custom：范围线取用户自定义限，标签 `CL下限/上限`。"""
        df_row = self._register_file(
            'range_cl_double.csv', _serial_limits_csv([0.5, 1.5]))
        resp = self._post_range(
            df_row, 'CL', ['limit'], custom_low=0.4, custom_high=0.8)
        self.assertEqual(resp.status_code, 200, resp.content)
        body = resp.data
        self.assertEqual(body['lower_limit'], 0.0)
        self.assertEqual(body['upper_limit'], 2.0)
        self.assertEqual(body['range_lower'], 0.4)
        self.assertEqual(body['range_upper'], 0.8)
        rng = self._marks_by_name(body)['范围限']['markLine']['data']
        self.assertEqual([d['yAxis'] for d in rng], [0.4, 0.8])
        self.assertEqual(
            [d['label']['formatter'] for d in rng], ['CL下限', 'CL上限'])
        # 窄范围不缩轴：custom(0.4,0.8) 被 RDL(0,2) 并集吸收，
        # Y 轴仍是 RDL ±10% pad（否则 LSL/USL 线会被裁出可视区）
        self.assertAlmostEqual(body['y_min'], -0.2)
        self.assertAlmostEqual(body['y_max'], 2.2)

    def test_cl_single_side_custom_has_no_range_line(self):
        """CL 单边 custom：范围对为 None，不画半截范围线；LSL/USL 仍 @RDL。"""
        df_row = self._register_file(
            'range_cl_single.csv', _serial_limits_csv([0.5, 1.5]))
        resp = self._post_range(
            df_row, 'CL', ['limit'], custom_low=0.4)
        self.assertEqual(resp.status_code, 200, resp.content)
        body = resp.data
        self.assertIsNone(body['range_lower'])
        self.assertIsNone(body['range_upper'])
        self.assertEqual([m['name'] for m in body['marks']], ['规格限'])
        spec = body['marks'][0]['markLine']['data']
        self.assertEqual([d['yAxis'] for d in spec], [0.0, 2.0])
        self.assertAlmostEqual(body['y_min'], -0.2)
        self.assertAlmostEqual(body['y_max'], 2.2)

    def test_cl_without_custom_has_no_phantom_range_line(self):
        """CL 无 custom：不得用数据极值画幻影范围线（旧口径已下线）。"""
        df_row = self._register_file(
            'range_cl_none.csv', _serial_limits_csv([0.5, 1.5]))
        resp = self._post_range(df_row, 'CL', ['limit'])
        self.assertEqual(resp.status_code, 200, resp.content)
        body = resp.data
        self.assertIsNone(body['range_lower'])
        self.assertIsNone(body['range_upper'])
        self.assertNotIn('范围限', self._marks_by_name(body))

    def test_zero_std_s3_range_line_still_single_group(self):
        """std=0：S3 双值相等仍属双值 → 只画一条范围组，不崩不重复。"""
        df_row = self._register_file(
            'range_zero_std.csv', _serial_limits_csv([0.5, 0.5]))
        resp = self._post_range(df_row, 'S3', ['limit'])
        self.assertEqual(resp.status_code, 200, resp.content)
        body = resp.data
        self.assertEqual(body['std'], 0.0)
        self.assertEqual(body['range_lower'], 0.5)
        self.assertEqual(body['range_upper'], 0.5)
        self.assertEqual(
            [m['name'] for m in body['marks']], ['规格限', '范围限'])

    def test_single_sided_rdl_does_not_crash(self):
        """单边 RDL（上侧缺失）：不崩、不画规格限，Y 轴保留存在的一侧。"""
        df_row = self._register_file(
            'range_rdl_single.csv',
            _serial_limits_csv([0.5, 1.5], kelvin_max='n/a'))
        resp = self._post_range(df_row, 'RDL')
        self.assertEqual(resp.status_code, 200, resp.content)
        body = resp.data
        self.assertEqual(body['lower_limit'], 0.0)
        self.assertIsNone(body['upper_limit'])
        self.assertEqual([m['name'] for m in body['marks']], [])
        self.assertEqual(body['y_min'], 0.0)
        self.assertIsNone(body['y_max'])


class WaferMapApiTests(TestCase):
    """回归钉：无坐标列必须 400 + detail（此前裸 200 导致晶圆图静默空白）。"""

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.tmpdir = tempfile.mkdtemp(prefix='wafer_map_test_')

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmpdir, ignore_errors=True)
        super().tearDownClass()

    def setUp(self):
        self.user = User.objects.create_user('wafer_tester', 'wt@localhost', PASSWORD)
        self.client = APIClient()
        self.client.force_authenticate(user=self.user)

    def _register_file(self, name, content):
        path = _write_csv(self.tmpdir, name, content)
        return DataFile.objects.create(
            owner=self.user,
            filename=name,
            file_path=path,
            file_size=os.path.getsize(path),
            format_type='CTA8280F',
            status='ready',
        )

    def _post(self, datafile):
        return self.client.post(
            '/api/v1/analysis/wafer_map/',
            {'file_id': datafile.id},
            format='json',
        )

    def test_no_coord_columns_returns_400_with_detail(self):
        df_row = self._register_file('no_coord.csv', _no_coord_csv())
        resp = self._post(df_row)
        self.assertEqual(resp.status_code, 400)
        self.assertEqual(resp.data['code'], 'no_coord_columns')
        self.assertTrue(resp.data.get('detail'))

    def test_with_coord_columns_returns_points(self):
        df_row = self._register_file('with_coord.csv', _with_serial_csv())
        resp = self._post(df_row)
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.data['x_col'], 'X_COORD')
        self.assertEqual(resp.data['y_col'], 'Y_COORD')
        self.assertEqual(len(resp.data['points']), 2)


if __name__ == '__main__':
    # Isolated test DB (never touches dev db.sqlite3) + transaction rollback.
    from django.test.runner import DiscoverRunner
    runner = DiscoverRunner(verbosity=1)
    failures = runner.run_tests(['test.backend.test_serial_distribution_api'])
    sys.exit(1 if failures else 0)
