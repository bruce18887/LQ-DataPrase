"""ANALYSIS-5 第二笔（R3①）：七个单参数端点的 param 形状守卫对齐。

ANALYSIS-2（``f887fa12``）只给 ``/analysis/correlation/`` 的 ``param_x``/``param_y``
加了 ``isinstance(str)`` 闸，同族其余七个端点传**非字符串** ``param`` 时仍是 500
（``TypeError: unhashable type: 'list'``），而 ``1`` / ``True`` 这类「不是字符串但可
哈希」的形状会穿到下一分支报 ``param_not_found`` —— 同一类「参数形状不对」的失败
三套结果（lessons R3①②，2026-11-30 复审点名）。

本文件的判据（``apps/analysis/views/_guards.guard_param`` 是唯一实现）：

* 七个端点 × 九种非字符串 → **400 + ``param_not_found`` + 闸门自己的句子**。
  断言钉 detail 而不是只钉状态码/码：去掉闸门后 ``1``/``True`` 会从**另一条**分支拿到
  同样 400 同样 code（``参数 1 不在该文件中``），只比 code 就看不出是哪道防线出的判决。
* 合法字符串 param → 仍 200。
* 「字符串但不在列里」按端点分两档，且**两档都不是形状闸出的判决**（新闸门不得把既有
  档位吞掉）：五个单文件端点有 ``param not in df.columns`` 那道分支 ⇒ 400
  ``param_not_found`` + 自己的文案；``param_trend`` / ``multi_lot`` 逐片跳过缺列的文件、
  全跳完回空信封 ⇒ 本来就是 200（实测 2026-11-30，不是本批改出来的）。
* 「没传 param」的分档不动：required 端点 400 ``param_required``，optional 端点
  （zonal_yield / wafer_map / multi_lot 的「全局判定」）仍 200。

夹具是**盘上真实的 CTA8280F 文本 + 真实解析器**（不打桩 loader）：``param_trend`` 与
``multi_lot`` 根本不走 ``_load_df_from_request``，``test_support.patch_df_loader``
覆盖不到它们。

runner: ``python -X utf8 manage.py test test.backend.test_param_shape_guard``
"""
import os
import shutil
import tempfile

from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework.test import APIClient

from apps.datafiles.models import DataFile

PASSWORD = 'x-paramshape-12345678'
PARAM_GUARD_DETAIL = 'param 必须是字符串（列名）'

_HEADER = ('CTA8280F\n'
           'Device Name,TEST_DEVICE\n'
           'TestFileName,C:\\x\\prog.dll\n')
_COLS = ('Index_No,Dut_No,Serial_No,Site_No,Dut_Pass,SW_Bin,X_COORD,Y_COORD,'
         'QR_Code,Test_Time,Data_Num,P')
_UNITS = 'Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,ohm'
_MINS = 'Min,Min,Min,Min,Min,Min,Min,Min,Min,Min,Min,0'
_MAXS = 'Max,Max,Max,Max,Max,Max,Max,Max,Max,Max,Max,20'


def build_csv(rows: int = 40, offset: int = 0) -> str:
    """``P`` 在规格限 [0, 20] 内铺开；每 5 行一颗 fail bin；4 个 Site；坐标铺开。"""
    body = []
    for i in range(rows):
        p = round((i * 7 + offset) % 21 + (i % 4) * 0.25, 3)
        body.append(
            f'{i + 1},{i + 1},S{i + offset:04d},{(i % 4) + 1},TRUE,'
            f'{5 if i % 5 == 0 else 1},{i % 6},{(i * 3) % 7},QR{i},{4.0 + i % 3},'
            f'{i},{p},')
    return (_HEADER + '[Data]\n' + _COLS + ',\n' + _UNITS + ',\n' + _MINS + ',\n'
            + _MAXS + ',\n' + '\n'.join(body) + '\n')


#: (判别名, viewset 键, action, url, 该端点「没传 param」时的既有语义,
#:  该端点「字符串但不在列里」是否有 ``param not in df.columns`` 那道分支)
#: ``required=True`` ⇒ 400 ``param_required``；``False`` ⇒ 200（全局判定）。
#: ``has_missing_branch=True`` ⇒ 400 ``param_not_found`` + 端点自己的文案；
#: ``False`` ⇒ 200 + 空信封（``param_trend`` / ``multi_lot`` 逐片跳过缺列的文件，
#: 两片都缺就回 ``trend_data: []`` / ``global_mean: None``；实测 2026-11-30）。
ENDPOINTS = (
    ('serial_distribution', 'Analysis', 'serial_distribution',
     '/api/v1/analysis/serial_distribution/', True, True),
    ('qqplot', 'Analysis', 'qqplot', '/api/v1/analysis/qqplot/', True, True),
    ('site_stats', 'Statistics', 'site_stats', '/api/v1/statistics/site_stats/',
     True, True),
    ('zonal_yield', 'Statistics', 'zonal_yield',
     '/api/v1/statistics/zonal_yield/', False, True),
    ('param_trend', 'Statistics', 'param_trend',
     '/api/v1/statistics/param_trend/', True, False),
    ('wafer_map', 'Analysis', 'wafer_map', '/api/v1/analysis/wafer_map/', False,
     True),
    ('multi_lot', 'Analysis', 'multi_lot', '/api/v1/analysis/multi_lot/', False,
     False),
)

#: 非字符串形状。``[]`` / ``{}`` / ``False`` 也是其中一员：它们今天从
#: ``if not param`` 那条真值闸溜过去（报 ``param_required``，或在 optional 端点被当
#: 「未提供」静默出一张按全局判定着色的晶圆图），但「传了个不能用的东西」和
#: 「没传」不是一回事 —— 这正是本项要收的口。
NON_STRING_PARAMS = (
    ('list', ['P']),
    ('empty-list', []),
    ('dict', {'a': 1}),
    ('empty-dict', {}),
    ('int', 1),
    ('float', 1.5),
    ('bool-true', True),
    ('bool-false', False),
    ('nested-list', [['P']]),
)


class ParamShapeGuardTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.user = get_user_model().objects.create_user('ps_owner', 'p@l', PASSWORD)
        cls.tmp = tempfile.mkdtemp(prefix='lqdp-paramshape-')
        cls.file_ids = []
        for slot in range(2):          # multi_lot 至少要两片
            path = os.path.join(cls.tmp, f'ps{slot}.csv')
            with open(path, 'w', encoding='utf-8') as fh:
                fh.write(build_csv(offset=slot * 100))
            row = DataFile.objects.create(
                owner=cls.user, filename=f'ps{slot}.csv', file_path=path,
                file_size=os.path.getsize(path), format_type='CTA8280F',
                status='ready')
            cls.file_ids.append(row.id)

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

    # ── 判据 1：非字符串 param ⇒ 七处同码同句 ──

    def test_non_string_param_is_400_with_the_guard_sentence_everywhere(self):
        for name, view_key, action, url, _required, _missing in ENDPOINTS:
            for shape, value in NON_STRING_PARAMS:
                with self.subTest(endpoint=name, shape=shape):
                    resp = _post(self.client, url, {'param': value}, self.file_ids)
                    self.assertEqual(resp.status_code, 400,
                                     f'{name}/{shape} -> {resp.status_code}')
                    self.assertEqual(resp.json().get('code'), 'param_not_found',
                                     f'{name}/{shape}')
                    # 钉闸门自己的句子：去掉守卫后 int/bool 会从「不在列中」那条分支
                    # 拿到同一个 code，只比 code 就分不清是哪道防线出的判决。
                    self.assertEqual(resp.json().get('detail'), PARAM_GUARD_DETAIL,
                                     f'{name}/{shape}')

    def test_unhashable_param_never_becomes_a_500(self):
        """``list`` / ``dict`` 在守卫缺失时是 ``TypeError: unhashable type`` → 500。

        这一格单独存在（计划 S10 的原始症状）：500 与「400 但码不对」是两种回归，
        第一条判据只覆盖后者。
        """
        for name, _vk, _ac, url, _req, _missing in ENDPOINTS:
            for value in (['P'], {'P': 1}, [['P']]):
                with self.subTest(endpoint=name, value=repr(value)):
                    resp = _post(self.client, url, {'param': value}, self.file_ids)
                    self.assertEqual(resp.status_code, 400,
                                     f'{name} -> {resp.status_code} 不是 500')
                    self.assertNotEqual(resp.json().get('code'), 'internal_error')

    # ── 判据 2：既有分支一律不动 ──

    def test_valid_string_param_still_computes(self):
        for name, _vk, _ac, url, _req, _missing in ENDPOINTS:
            with self.subTest(endpoint=name):
                resp = _post(self.client, url, {'param': 'P'}, self.file_ids)
                self.assertEqual(resp.status_code, 200,
                                 f'{name} -> {resp.status_code} {resp.json()}')

    def test_unknown_string_param_keeps_its_own_verdict(self):
        """「字符串但不在列里」是**另一档**，不得被形状闸并走。

        这一档在七个端点上本来就不齐（本批改的是形状，不是这一档，故逐项钉现状）：
        五个单文件端点有 ``param not in df.columns`` 那道分支 ⇒ 400 ``param_not_found``；
        ``param_trend`` / ``multi_lot`` 逐片跳过缺列的文件、全跳完回空信封 ⇒ 200。
        两侧共同的判据是「判决不是出自形状闸」：状态码/码按各自档位钉死，句子必须
        不是 ``PARAM_GUARD_DETAIL``，成功信封里不得出现 ``code``。把形状闸挪到
        ``isinstance(str)`` 之外（例如改成「非空且必须在列里」）会同时红在这里和
        ``test_absent_param_keeps_the_per_endpoint_policy`` 上。
        """
        for name, _vk, _ac, url, _req, has_missing_branch in ENDPOINTS:
            with self.subTest(endpoint=name):
                resp = _post(self.client, url, {'param': '__bogus__'}, self.file_ids)
                body = resp.json()
                if has_missing_branch:
                    self.assertEqual(resp.status_code, 400,
                                     f'{name} -> {resp.status_code} {body}')
                    self.assertEqual(body.get('code'), 'param_not_found', name)
                else:
                    self.assertEqual(resp.status_code, 200,
                                     f'{name} -> {resp.status_code} {body}')
                    self.assertNotIn('code', body,
                                     f'{name} 的成功信封里冒出错误码：{body}')
                self.assertNotEqual(body.get('detail'), PARAM_GUARD_DETAIL,
                                    f'{name} 的形状闸吞掉了「列不存在」那档')

    def test_absent_param_keeps_the_per_endpoint_policy(self):
        for name, _vk, _ac, url, required, _missing in ENDPOINTS:
            for payload in ({}, {'param': ''}):
                with self.subTest(endpoint=name, payload=repr(payload)):
                    resp = _post(self.client, url, payload, self.file_ids)
                    if required:
                        self.assertEqual(resp.status_code, 400, name)
                        self.assertEqual(resp.json().get('code'), 'param_required',
                                         f'{name} {payload} -> {resp.json()}')
                    else:
                        self.assertEqual(resp.status_code, 200,
                                         f'{name} {payload} -> {resp.json()}')

    def test_multi_file_endpoints_reject_before_loading_any_file(self):
        """``param_trend`` / ``multi_lot`` 的 param 是在**取文件之后**才用的。

        守卫必须排在 ``_load_files_from_request`` 之前：否则一个坏 param 仍会把两片
        文件全解析一遍才 500。判据是 ``assertNumQueries(0)`` —— file_ids 是合法整数，
        所以「一条 SELECT 都没发」只能由 param 闸解释。
        """
        for name in ('param_trend', 'multi_lot'):
            url = next(e[3] for e in ENDPOINTS if e[0] == name)
            with self.subTest(endpoint=name):
                with self.assertNumQueries(0):
                    resp = _post(self.client, url, {'param': ['P']}, self.file_ids)
                self.assertEqual(resp.status_code, 400, name)
                self.assertEqual(resp.json().get('detail'), PARAM_GUARD_DETAIL)


def _post(client, url, extra, file_ids):
    """两个 id 键一起给：单文件端点读 ``file_id``，多文件端点读 ``file_ids``。

    多给的那个键对这些端点都是无害的（各读各的），省掉一张分支表。
    """
    payload = {'file_id': file_ids[0], 'file_ids': file_ids}
    payload.update(extra)
    return client.post(url, payload, format='json')
