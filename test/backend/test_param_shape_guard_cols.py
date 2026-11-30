"""B 项：``serial_col`` / ``test_time_col`` / ``manual_test_time_sec`` 的形状闸。

ANALYSIS-5 第二笔（``1aaa83e9``）给七个单参数端点的 ``param`` 上了
``_guards.guard_param``，但同族的三处仍开着（todo.md 记的「同族未关的两条」）：

* ``param_actions.serial_distribution`` 的 ``serial_col``：``['Serial_No']``
  在 ``serial_col_req not in df.columns`` 处 ``TypeError: unhashable type`` → 500；
  ``1`` / ``True`` 则从「指定的序列列 … 不存在」那条分支拿到 400，但文案指向
  另一个原因。
* ``param_actions.uph`` 的 ``test_time_col``：``['Test_Time']`` 在
  ``_detect_test_time_col`` 的 ``preferred in df.columns`` 处同样 500。
* ``param_actions.uph`` 的 ``manual_test_time_sec``：**不是 500**（旧前提被实测
  否证，2026-11-30）：``float([...])`` 的 TypeError 被服务层的降级 catch 吞掉，
  返回 200 + 「手动测试时间无效」告警；``True`` 会被 ``float(True) == 1.0`` 当成
  1 秒（与 get_param_float 的 bool 闸同形）；更隐蔽的是 query 里的字符串
  ``"Infinity"`` —— 形状是字符串、服务层 ``float()`` 却得到 inf，平均测试时间变
  无限、UPH 静默归零。原始 JSON 的 ``Infinity`` 字面量则被 DRF 解析层挡成 400
  ``bad_request``（视图收不到），两层都要钉。

判据（参照 ``test_param_shape_guard.py`` 的三件套：状态码 + code + **守卫自己的
文案**；只钉状态码/码会被旁路防线蒙过去）：

* 列名参数（``serial_col`` / ``test_time_col``）：非字符串 → 400
  ``param_not_found`` + ``'<key> 必须是字符串（列名）'``。
* 时长参数（``manual_test_time_sec``）：**合法形态包括数值**（API 文档示例就是
  ``8.5``，前端 ``getUph(..., manualTestTimeSec?: number)`` 也是 number）——
  把 ``guard_param`` 的 str-only 规则原样套上去会把合法值 400 掉。这里用同一
  闸门的 ``allow_numbers=True`` 档：字符串与**有限**数值放行，容器 / bool /
  NaN / ±inf → 400 ``param_not_found`` + ``'manual_test_time_sec 必须是字符串
  或有限数值'``。
* 反向对照：合法字符串/数值仍是 200；``serial_col`` 的「字符串但不存在」仍走
  既有 ``serial_col_not_found``（不是形状闸）；``'abc'`` 仍按服务层降级 200；
  未指定 ``serial_col`` 仍自动检测。

runner: ``python -X utf8 manage.py test test.backend.test_param_shape_guard_cols``
"""
import os
import shutil
import tempfile

from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework.test import APIClient

from apps.datafiles.models import DataFile

PASSWORD = 'x-paramcols-12345678'
SERIAL_GUARD_DETAIL = 'serial_col 必须是字符串（列名）'
TIME_COL_GUARD_DETAIL = 'test_time_col 必须是字符串（列名）'
MANUAL_GUARD_DETAIL = 'manual_test_time_sec 必须是字符串或有限数值'

_HEADER = ('CTA8280F\n'
           'Device Name,TEST_DEVICE\n'
           'TestFileName,C:\\x\\prog.dll\n')
_COLS = ('Index_No,Dut_No,Serial_No,Site_No,Dut_Pass,SW_Bin,X_COORD,Y_COORD,'
         'QR_Code,Test_Time,Data_Num,P')
_UNITS = 'Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,ohm'
_MINS = 'Min,Min,Min,Min,Min,Min,Min,Min,Min,Min,Min,0'
_MAXS = 'Max,Max,Max,Max,Max,Max,Max,Max,Max,Max,Max,20'


def build_csv(rows: int = 40) -> str:
    body = []
    for i in range(rows):
        p = round((i * 7) % 21 + (i % 4) * 0.25, 3)
        body.append(
            f'{i + 1},{i + 1},S{i:04d},{(i % 4) + 1},TRUE,'
            f'{5 if i % 5 == 0 else 1},{i % 6},{(i * 3) % 7},QR{i},{4.0 + i % 3},'
            f'{i},{p},')
    return (_HEADER + '[Data]\n' + _COLS + ',\n' + _UNITS + ',\n' + _MINS + ',\n'
            + _MAXS + ',\n' + '\n'.join(body) + '\n')


SERIAL_URL = '/api/v1/analysis/serial_distribution/'
UPH_URL = '/api/v1/analysis/uph/'

#: 列名参数的非字符串形状（与 test_param_shape_guard 的九形一致的精简版）
NON_STRING_NAMES = (
    ('list', ['Serial_No']),
    ('empty-list', []),
    ('dict', {'a': 1}),
    ('int', 1),
    ('float', 1.5),
    ('bool-true', True),
    ('bool-false', False),
    ('nested-list', [['Serial_No']]),
)

#: 时长参数的非字符串/非有限形状（数值是合法形态，不在此列）。
#: inf / -inf / nan 走 :meth:`_post_raw`：DRF 测试客户端的 JSON **编码器**是严格的
#: （``allow_nan=False``），但真实客户端可以发 ``Infinity`` / ``NaN`` 字面量，服务端
#: ``json.loads`` 默认接受 —— 用原始文本才测得到这条入口。
NON_NUMERIC_MANUAL = (
    ('list', ['8.5']),
    ('dict', {'a': 8.5}),
    ('bool-true', True),
    ('bool-false', False),
    ('nested-list', [[8.5]]),
)


def _post_raw(client, url, json_text):
    """发原始 JSON 文本（跳过 DRF 测试客户端的严格编码器）。"""
    return client.post(url, data=json_text, content_type='application/json')


class ColParamShapeGuardTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.user = get_user_model().objects.create_user(
            'pcs_owner', 'p@l', PASSWORD)
        cls.tmp = tempfile.mkdtemp(prefix='lqdp-paramcols-')
        path = os.path.join(cls.tmp, 'cols.csv')
        with open(path, 'w', encoding='utf-8') as fh:
            fh.write(build_csv())
        cls.file_id = DataFile.objects.create(
            owner=cls.user, filename='cols.csv', file_path=path,
            file_size=os.path.getsize(path), format_type='CTA8280F',
            status='ready').id

    @classmethod
    def tearDownClass(cls):
        shutil.rmtree(cls.tmp, ignore_errors=True)
        super().tearDownClass()

    def setUp(self):
        from apps.datafiles import services
        services._parse_cache.clear()
        self.addCleanup(services._parse_cache.clear)
        self.client = APIClient()
        self.client.force_authenticate(user=self.user)

    # ── 判据 1：列名参数非字符串 ⇒ 400 + param_not_found + 闸门句子 ──

    def test_serial_col_rejects_every_non_string_shape(self):
        for shape, value in NON_STRING_NAMES:
            with self.subTest(shape=shape):
                resp = self.client.post(SERIAL_URL, {
                    'file_id': self.file_id, 'param': 'P', 'serial_col': value,
                }, format='json')
                self.assertEqual(resp.status_code, 400,
                                 f'serial_col/{shape} -> {resp.status_code}')
                self.assertEqual(resp.json().get('code'), 'param_not_found',
                                 f'serial_col/{shape}')
                self.assertEqual(resp.json().get('detail'),
                                 SERIAL_GUARD_DETAIL, f'serial_col/{shape}')

    def test_test_time_col_rejects_every_non_string_shape(self):
        for shape, value in NON_STRING_NAMES:
            with self.subTest(shape=shape):
                resp = self.client.post(UPH_URL, {
                    'file_id': self.file_id, 'test_time_col': value,
                }, format='json')
                self.assertEqual(resp.status_code, 400,
                                 f'test_time_col/{shape} -> {resp.status_code}')
                self.assertEqual(resp.json().get('code'), 'param_not_found',
                                 f'test_time_col/{shape}')
                self.assertEqual(resp.json().get('detail'),
                                 TIME_COL_GUARD_DETAIL, f'test_time_col/{shape}')

    def test_manual_test_time_rejects_containers_bool_and_nonfinite(self):
        for shape, value in NON_NUMERIC_MANUAL:
            with self.subTest(shape=shape):
                resp = self.client.post(UPH_URL, {
                    'file_id': self.file_id, 'manual_test_time_sec': value,
                }, format='json')
                self.assertEqual(resp.status_code, 400,
                                 f'manual/{shape} -> {resp.status_code}')
                self.assertEqual(resp.json().get('code'), 'param_not_found',
                                 f'manual/{shape}')
                self.assertEqual(resp.json().get('detail'),
                                 MANUAL_GUARD_DETAIL, f'manual/{shape}')

    # ── 判据 2：反向对照 —— 闸门不得吞掉合法值或既有分支 ──

    def test_valid_string_serial_col_still_computes(self):
        resp = self.client.post(SERIAL_URL, {
            'file_id': self.file_id, 'param': 'P',
            'serial_col': 'Serial_No',
        }, format='json')
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertNotIn('code', resp.json())

    def test_absent_serial_col_still_auto_detects(self):
        resp = self.client.post(SERIAL_URL, {
            'file_id': self.file_id, 'param': 'P'}, format='json')
        self.assertEqual(resp.status_code, 200, resp.content)

    def test_unknown_string_serial_col_keeps_its_own_verdict(self):
        """「字符串但不在列里」是另一档：400 serial_col_not_found，不是形状闸。"""
        resp = self.client.post(SERIAL_URL, {
            'file_id': self.file_id, 'param': 'P',
            'serial_col': '__bogus__',
        }, format='json')
        self.assertEqual(resp.status_code, 400, resp.content)
        body = resp.json()
        self.assertEqual(body.get('code'), 'serial_col_not_found', body)
        self.assertNotEqual(body.get('detail'), SERIAL_GUARD_DETAIL, body)

    def test_valid_string_test_time_col_still_computes(self):
        resp = self.client.post(UPH_URL, {
            'file_id': self.file_id, 'test_time_col': 'Test_Time',
        }, format='json')
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertGreater(resp.json()['uph'], 0)

    def test_unknown_string_test_time_col_still_falls_back(self):
        """字符串但不在列里：既有语义是按已知候选回退，仍 200。"""
        resp = self.client.post(UPH_URL, {
            'file_id': self.file_id, 'test_time_col': '__bogus__',
        }, format='json')
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual(resp.json()['source'], 'Test_Time')

    def test_manual_time_accepts_numbers_and_numeric_strings(self):
        """API 文档示例是数值 8.5；前端签名也是 number —— 不得被 str-only 闸 400。"""
        for value in (8.5, '8.5', 12):
            with self.subTest(value=value):
                resp = self.client.post(UPH_URL, {
                    'file_id': self.file_id,
                    'manual_test_time_sec': value,
                }, format='json')
                self.assertEqual(resp.status_code, 200,
                                 f'{value!r} -> {resp.status_code} {resp.content}')
                body = resp.json()
                self.assertTrue(body['source'].startswith('manual'),
                                body['source'])
                self.assertGreater(body['uph'], 0)

    def test_manual_time_invalid_string_still_degrades(self):
        """既有契约（tests_batch4_contract）：'abc' 降级告警，不 500、不 400。"""
        resp = self.client.post(UPH_URL, {
            'file_id': self.file_id, 'manual_test_time_sec': 'abc',
        }, format='json')
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual(resp.json()['source'], 'Test_Time')
        self.assertIn('手动测试时间无效，已忽略', resp.json()['warnings'])

    def test_nonfinite_numeric_strings_are_rejected(self):
        """真正的穿透面是 query 里的字符串 ``Infinity``（实测 2026-11-30）。

        原始 JSON 的 ``Infinity`` 字面量会被 DRF 的 JSONParser 在解析层挡成 400
        ``bad_request``（见下一条用例），但 ``?manual_test_time_sec=Infinity``
        走 query 是**字符串**：形状闸放行后服务层 ``float('inf')`` 得到无限平均
        时间、UPH 静默归零。``allow_numbers`` 档因此对「能解析成非有限数」的字符串
        也判 400；``'abc'`` 不在此列（解析失败 ⇒ 仍交服务层降级 200）。
        """
        for literal in ('Infinity', '-Infinity', 'inf', 'nan', '1e999'):
            with self.subTest(literal=literal):
                resp = self.client.get(UPH_URL, {
                    'file_id': self.file_id,
                    'manual_test_time_sec': literal,
                })
                self.assertEqual(resp.status_code, 400,
                                 f'{literal} -> {resp.status_code}')
                self.assertEqual(resp.json().get('code'), 'param_not_found')
                self.assertEqual(resp.json().get('detail'), MANUAL_GUARD_DETAIL)

    def test_nonfinite_json_literal_never_reaches_the_view(self):
        """原始 JSON 的 ``Infinity`` 是解析层的 400，不是 param 闸的判决。

        这条钉的是「纵深防线」：真客户端发 ``{"manual_test_time_sec": Infinity}``
        时 DRF 的 ``parse_constant`` 直接拒收（code ``bad_request``），所以视图
        根本收不到非有限 float。param 闸只对「能过解析层」的形状负责。
        """
        resp = _post_raw(
            self.client, UPH_URL,
            '{"file_id": %d, "manual_test_time_sec": Infinity}'
            % self.file_id)
        self.assertEqual(resp.status_code, 400, resp.content)
        self.assertEqual(resp.json().get('code'), 'bad_request', resp.json())
