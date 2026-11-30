"""ANALYSIS-5（S8/S9）：严格数值与文件 ID 解析。

三层判据，逐层收紧「是哪道防线给出的判决」：

1. **纯函数形状矩阵** —— ``parse_positive_int`` / ``get_param_float`` 每格单独断言
   判决（str / float / bool / None / list / dict / 超大 int / 负数 / 零 / NaN / ±Inf），
   不接受「反正都是拒绝」。
2. **三个 file_id 解析面** —— ``_load_df_from_request``（analysis 全族）、
   ``load_user_file``（export 全族）、``JobSubmitView._submit_wafer_maps``（多片导出）
   对同一批形状给出同一判决，并用 ``assertNumQueries(0)`` 钉住
   「判决出自形状守卫，不是出自 DB 查不到这行」——同一条件两套防线是历史上
   「测试绿但闸门没跑」的根因（lessons 2026-11-15）。``True → pk 1`` 是这一族最阴的
   形状：``isinstance(True, int)`` 且 ``hash(True) == hash(1)``，闸门一删就会被
   「主键 1 恰好不存在」这道旁路防线接住，同一个 404 掩盖两种行为。
3. **数值增强参数不回退即拒收** —— ``iqr_multiplier=False`` / ``custom_low=±Infinity``
   必须回落到默认值，且端点响应与**根本不传该参数**逐字相同（= 没进计算）。

runner: ``python -X utf8 manage.py test test.backend.test_strict_request_params``
"""
import types
from tempfile import TemporaryDirectory
from unittest.mock import patch
from urllib.parse import urlencode

import pandas as pd
from django.contrib.auth import get_user_model
from django.test import SimpleTestCase, TestCase
from rest_framework.test import (
    APIClient, APIRequestFactory, force_authenticate)
from rest_framework.views import APIView

from apps.analysis.views import AnalysisViewSet, _helpers
from apps.common import params as P
from apps.common.file_loading import FileLoadError, load_user_file
from apps.datafiles.models import DataFile

HUGE = 10 ** 1000
INF = float('inf')
NAN = float('nan')

#: 必须被 file_id 守卫拒收的形状 —— (判别名, 入参)。
#: ``float-1.9`` / ``bool-True`` / ``huge-int`` 是计划 Step-1 点名的三格（第四格
#: ``Infinity`` 见 ``RAW_JSON_BODIES``：它**进不了 JSON body 的编码器**，见那里）。
#: 其余是本族既有旁路各占一格（真值闸 / ``int()`` 抛不抛 / 主键范围），用来证明
#: 「同一类形状同一个码」。全部走 JSON body 时都是可编码形状。
REJECTED_FILE_IDS = (
    ('float-1.9', 1.9),
    ('bool-True', True),
    ('huge-int', HUGE),
    ('huge-digit-string', str(HUGE)),
    ('negative-int', -5),
    ('negative-float', -1.9),
    ('numeric-string-with-underscore', '1_000'),
    ('scientific-notation-string', '1e3'),
    ('non-numeric-string', 'abc'),
    ('superscript-digit', '²'),
    ('infinity-string', 'Infinity'),
    ('negative-infinity-string', '-Infinity'),
    ('nan-string', 'NaN'),
    ('list', [1]),
    ('dict', {'id': 1}),
)

#: 计划 Step-1 点名的四格（1.9 / True / Infinity / 10**1000）中，能经 JSON body
#: 送达的那三格 + 超大整数串。Infinity 字面量另走 ``RAW_JSON_BODIES``。
PLAN_SHAPES = ('float-1.9', 'bool-True', 'huge-int', 'huge-digit-string',
               'infinity-string')

#: 非有限数的**可达**通路。计划 Step-1 把 ``Infinity`` 写成参数化 ``file_id`` 的一格，
#: 按字面（JSON 数字 ``Infinity``）发不出去也解不出来：DRF 的 ``JSONRenderer`` 与
#: ``JSONParser`` 都走 ``strict``（``utils/json.py::strict_constant`` 抛
#: ``Out of range float values are not JSON compliant``），**两个方向都拦**。
#: 真实可达的是表单/query string —— 值以字符串进来，而 ``float('Infinity')`` 是合法
#: 转换，这才是 S8 的实际攻击面（``get_param_float`` 旧写法只挡 ``isnan`` ⇒ inf 进计算）。
NON_FINITE_STRINGS = ('Infinity', '-Infinity', 'NaN', 'inf', '-inf', 'nan')

#: query string 通路（R3③：GET 端点参数一律走 ``request.query_params``）。
QUERY_STRING_FILE_IDS = (
    ('infinity', 'Infinity'),
    ('negative-infinity', '-Infinity'),
    ('nan', 'NaN'),
    ('float', '1.9'),
    ('huge', str(HUGE)),
    ('scientific', '1e3'),
)

#: 真值但「没给 id」的形状 —— 沿用既有契约 ``file_id_required``（不得顺手改成
#: ``file_id_invalid``：``test_analysis_load_db_count`` 已把 0/''/None 钉在那一边）。
ABSENT_FILE_IDS = (None, '', 0, False, {}, [])


def _raw(payload, *, url='/api/v1/analysis/histogram/', method='post'):
    factory = APIRequestFactory()
    if method == 'post':
        return factory.post(url, payload, format='json')
    return factory.get(url, payload)


def _form_raw(payload, *, url='/api/v1/analysis/histogram/'):
    """``application/x-www-form-urlencoded``：``request.data`` 拿到的是**字符串**。

    请求体必须自己 URL 编码后再交出去 —— 传 dict 时 DRF 的 RequestFactory 不会按
    这个 content_type 编码，``request.data`` 会是空的（实测：判决退化成
    ``file_id_required``，把整格测成空判据）。
    """
    return APIRequestFactory().post(
        url, data=urlencode(payload),
        content_type='application/x-www-form-urlencoded')


def _drf_request(payload, user=None):
    """给 helper 层用的 DRF Request（``request.data`` / ``request.user`` 都要在）。"""
    request = APIView().initialize_request(_raw(payload))
    request.user = user
    return request


class ParsePositiveIntTests(SimpleTestCase):
    """``parse_positive_int``：正整数是唯一收下的形状。"""

    def test_accepts_only_exact_positive_integers(self):
        for value in (1, 42, P._MAX_DB_PK, '1', ' 42 ', '7', 3.0, 2.0):
            with self.subTest(value=value):
                self.assertIsInstance(P.parse_positive_int(value), int)
                self.assertGreater(P.parse_positive_int(value), 0)

    def test_rejects_bool_even_though_it_is_an_int(self):
        """闸门必须在 ``isinstance(value, int)`` **之前**：删掉它就退化成「True 当 1」。

        断言写「返回 None」而不是「不等于 1」——旁路（真值闸 / DB 查不到）都不在
        这一层，任何回退都会让这一格变红。
        """
        for value in (True, False):
            with self.subTest(value=value):
                self.assertIsNone(P.parse_positive_int(value))

    def test_rejects_truncating_float(self):
        self.assertIsNone(P.parse_positive_int(1.9))
        self.assertIsNone(P.parse_positive_int(-1.9))

    def test_rejects_non_finite_float(self):
        """``int(inf)`` 抛 OverflowError —— 旧写法没接，会以 500 收场（实测）。"""
        for value in (INF, -INF, NAN):
            with self.subTest(value=value):
                self.assertIsNone(P.parse_positive_int(value))

    def test_rejects_out_of_range_int_without_raising(self):
        """超大 int 本身合法，但进 ``pk__in`` 会让整条 SELECT 抛 OverflowError。

        计划 Step-3 给的参考实现只判 ``value > 0``，`10**1000` 会被**原样放行**，
        于是计划 Step-1 自己要求的「10**1000 → 400」落不了地；这里按 BigAutoField
        的 ±2^63 上界补一刀（同 apps/datafiles/lookup.py 的 run_validators 口径）。
        """
        for value in (HUGE, str(HUGE), P._MAX_DB_PK + 1, 2 ** 64):
            with self.subTest(value=value):
                self.assertIsNone(P.parse_positive_int(value))

    def test_rejects_non_positive_and_non_numeric(self):
        """``'²'`` 是 ``isdigit()`` 为真而 ``int()`` 抛 ValueError 的那一格 —— 没有
        那层 try/except，它会以 500 而不是 None 收场。"""
        for value in (0, -1, -1000, None, [1], (1,), {'id': 1}, '', '   ',
                      '1.0', '1.5', '1e3', 'abc', '²', '1_000'):
            with self.subTest(value=value):
                self.assertIsNone(P.parse_positive_int(value))


class GetParamFloatTests(SimpleTestCase):
    """``get_param_float``：bool 与非有限数都回退默认（S8）。"""

    @staticmethod
    def _req(body=None, query=None):
        return types.SimpleNamespace(
            data=body if body is not None else {},
            query_params=types.SimpleNamespace(get=lambda k, d=None: (query or {}).get(k, d)),
        )

    def test_bool_falls_back_to_default(self):
        for value, expected in ((True, 1.5), (False, 1.5)):
            with self.subTest(value=value):
                req = self._req({'k': value})
                self.assertEqual(P.get_param_float(req, 'k', 1.5), expected)

    def test_infinity_and_nan_fall_back_to_default(self):
        for value in (INF, -INF, NAN, 'Infinity', '-Infinity', 'NaN'):
            with self.subTest(value=value):
                self.assertEqual(P.get_param_float(self._req({'k': value}), 'k', 1.5), 1.5)

    def test_huge_int_falls_back_instead_of_raising(self):
        """``float(10**1000)`` 抛 OverflowError —— 旧写法只接 TypeError/ValueError → 500。"""
        self.assertEqual(P.get_param_float(self._req({'k': HUGE}), 'k', 1.5), 1.5)

    def test_zero_and_negative_are_values_not_absent(self):
        """0 / -3 是**合法数值**（custom_low=0 是真实用例），不得被真值闸吞掉。"""
        for value in (0, '0', -3, -0.5):
            with self.subTest(value=value):
                self.assertEqual(P.get_param_float(self._req({'k': value}), 'k', 1.5),
                                 float(value))

    def test_plain_numbers_still_parse(self):
        for value, expected in ((1.5, 1.5), ('2.25', 2.25), (2, 2.0), (' 2 ', 2.0)):
            with self.subTest(value=value):
                self.assertEqual(P.get_param_float(self._req({'k': value}), 'k', 1.5),
                                 expected)

    def test_absent_key_returns_default(self):
        """R3③：``request.data.get(k, default)`` 的 default 只在键**缺失**时生效。

        传空串与完全不传都必须回默认，否则 GET 端点会把 '' 当 0.0 用。
        """
        for req in (self._req({}), self._req({'k': ''}), self._req({'k': None})):
            self.assertEqual(P.get_param_float(req, 'k', 1.5), 1.5)

    def test_query_params_fallback_is_also_strict(self):
        req = self._req(body={}, query={'k': True})
        self.assertEqual(P.get_param_float(req, 'k', 1.5), 1.5)


class LoadDfFileIdShapeTests(TestCase):
    """``_load_df_from_request``：analysis 全族共用的那一道 file_id 闸。"""

    @classmethod
    def setUpTestData(cls):
        cls.user = get_user_model().objects.create_user(username='a5_owner')

    def setUp(self):
        folder = TemporaryDirectory(prefix='a5-fileid-')
        self.addCleanup(folder.cleanup)
        path = f'{folder.name}/a5.csv'
        with open(path, 'w', encoding='utf-8') as fh:
            fh.write('x')
        self.datafile = DataFile.objects.create(
            owner=self.user, filename='a5.csv', file_path=path, file_size=1,
            format_type='CTA8290D', status='ready')

    def _load(self, file_id):
        return _helpers._load_df_from_request(_drf_request({'file_id': file_id},
                                                           user=self.user))

    def test_valid_int_id_still_loads(self):
        """控制格：形状对了就**真的能取到**，于是下面的拒绝只能是形状造成的。"""
        with patch.object(_helpers, 'get_cached_parsed_file',
                          return_value=(pd.DataFrame({'P': [1.0]}), {'format': 'CTA8290D'}, 'CTA8290D')):
            df, datafile, _md, err = self._load(self.datafile.pk)
        self.assertIsNone(err)
        self.assertEqual(datafile, self.datafile)

    def test_lossless_float_id_still_loads(self):
        """``float(pk)`` 无损 ⇒ 仍当同一个 id（计划口径），不是被拒的模糊形状。"""
        with patch.object(_helpers, 'get_cached_parsed_file',
                          return_value=(pd.DataFrame({'P': [1.0]}), {'format': 'CTA8290D'}, 'CTA8290D')):
            _df, datafile, _md, err = self._load(float(self.datafile.pk))
        self.assertIsNone(err)
        self.assertEqual(datafile, self.datafile)

    def test_ambiguous_ids_are_invalid_before_any_query(self):
        for name, value in REJECTED_FILE_IDS:
            with self.subTest(shape=name):
                with self.assertNumQueries(0):
                    self.assertEqual(self._load(value),
                                     (None, None, None, 'file_id_invalid'))

    def test_non_finite_file_id_via_form_body_is_invalid(self):
        """``application/x-www-form-urlencoded`` 的 ``file_id=Infinity``（S8 可达面）。

        计划 Step-1 写的 JSON 字面量 ``Infinity`` 两个方向都被 DRF 的 strict JSON
        拦掉（见 ``NON_FINITE_STRINGS`` 上方注释），表单/query string 才是真通路：
        值是字符串，旧写法 ``int('Infinity')`` 抛 ValueError 恰好也报 invalid，
        这一格钉的是「换成严格解析后判决不变」，不是回归。
        """
        for value in NON_FINITE_STRINGS:
            with self.subTest(value=value):
                request = APIView().initialize_request(_form_raw({'file_id': value}))
                request.user = self.user
                with self.assertNumQueries(0):
                    self.assertEqual(_helpers._load_df_from_request(request),
                                     (None, None, None, 'file_id_invalid'))

    def test_non_finite_file_id_via_query_string_is_invalid(self):
        """R3③：GET 面走 ``request.query_params``，字符串 ``'Infinity'`` 也要拒收。"""
        for name, value in QUERY_STRING_FILE_IDS:
            with self.subTest(shape=name):
                request = APIView().initialize_request(
                    _raw({'file_id': value}, method='get'))
                request.user = self.user
                with self.assertNumQueries(0):
                    self.assertEqual(_helpers._load_df_from_request(request),
                                     (None, None, None, 'file_id_invalid'))

    def test_falsy_ids_keep_the_required_contract(self):
        """既有契约（``test_analysis_load_db_count`` 钉住）：真值为假 ⇒ ``file_id_required``。"""
        for value in ABSENT_FILE_IDS:
            with self.subTest(value=value):
                with self.assertNumQueries(0):
                    self.assertEqual(self._load(value),
                                     (None, None, None, 'file_id_required'))

    def test_endpoint_reports_400_file_id_invalid_for_plan_shapes(self):
        """计划 Step-1：点名的形状全部 400 + ``file_id_invalid``（不是 500、不是 200 截断）。"""
        for name, value in REJECTED_FILE_IDS:
            if name not in PLAN_SHAPES:
                continue
            with self.subTest(shape=name):
                request = _raw({'file_id': value, 'params': ['P']})
                force_authenticate(request, user=self.user)
                response = AnalysisViewSet.as_view({'post': 'histogram'})(request)
                response.render()
                self.assertEqual(response.status_code, 400, response.content)
                self.assertEqual(response.data['code'], 'file_id_invalid')

    def test_spc_endpoint_keeps_its_mapped_code(self):
        """SPC 有自己的错误码表（``validation_error``），形状修好也不能改它的码。"""
        for name, value in REJECTED_FILE_IDS:
            with self.subTest(shape=name):
                request = _raw({'file_id': value, 'param': 'P'},
                               url='/api/v1/analysis/spc/imr/')
                force_authenticate(request, user=self.user)
                response = AnalysisViewSet.as_view({'post': 'spc_imr'})(request)
                response.render()
                self.assertEqual(response.status_code, 400, response.content)
                self.assertEqual(response.data['code'], 'validation_error')


class LoadUserFileIdShapeTests(TestCase):
    """``apps/common/file_loading.load_user_file``：export 全族的同一道闸。"""

    @classmethod
    def setUpTestData(cls):
        cls.user = get_user_model().objects.create_user(username='a5_export_owner')

    def setUp(self):
        folder = TemporaryDirectory(prefix='a5-loading-')
        self.addCleanup(folder.cleanup)
        path = f'{folder.name}/a5.csv'
        with open(path, 'w', encoding='utf-8') as fh:
            fh.write('x')
        self.datafile = DataFile.objects.create(
            owner=self.user, filename='a5.csv', file_path=path, file_size=1,
            format_type='CTA8290D', status='ready')

    def test_ambiguous_ids_raise_file_id_invalid_without_a_query(self):
        for name, value in REJECTED_FILE_IDS:
            with self.subTest(shape=name):
                request = _drf_request({'file_id': value}, user=self.user)
                with self.assertNumQueries(0):
                    with self.assertRaises(FileLoadError) as ctx:
                        load_user_file(request)
                self.assertEqual(ctx.exception.error_code, 'file_id_invalid')

    def test_falsy_ids_still_raise_required(self):
        for value in (None, '', 0, False, [], {}):
            with self.subTest(value=value):
                request = _drf_request({'file_id': value}, user=self.user)
                with self.assertRaises(FileLoadError) as ctx:
                    load_user_file(request)
                self.assertEqual(ctx.exception.error_code, 'file_id_required')

    def test_valid_id_still_loads(self):
        frame = pd.DataFrame({'P': [1.0, 2.0]})
        with patch('apps.common.file_loading.get_cached_parsed_file',
                   return_value=(frame, {'format': 'CTA8290D'}, 'CTA8290D')):
            request = _drf_request({'file_id': self.datafile.pk}, user=self.user)
            df, datafile, _md = load_user_file(request)
        self.assertIs(df, frame)
        self.assertEqual(datafile, self.datafile)


class JobSubmitExportFileIdShapeTests(TestCase):
    """``JobSubmitView._submit_export``：第四个 file_id 解析面（计划未点名，同一家族）。

    旧写法把请求里的原始值直接交给 ``get_object_or_404(pk=...)``：``'abc'`` / ``'1.9'``
    / ``[1]`` 在 Django 的 ``IntegerField.to_python`` 里抛 ValueError → 500，
    ``10**1000`` 撞 SQLite 的整型范围。计划 Step-1 的判决（400）在这里同样成立。
    """

    URL = '/api/v1/jobs/export_excel/'

    @classmethod
    def setUpTestData(cls):
        cls.user = get_user_model().objects.create_user(username='a5_jobs_owner')
        cls.other = get_user_model().objects.create_user(username='a5_jobs_other')

    def setUp(self):
        self.client = APIClient()
        self.client.force_authenticate(user=self.user)
        folder = TemporaryDirectory(prefix='a5-jobs-')
        self.addCleanup(folder.cleanup)
        self.folder = folder.name

    def _file(self, owner, name):
        path = f'{self.folder}/{name}'
        with open(path, 'w', encoding='utf-8') as fh:
            fh.write('x')
        return DataFile.objects.create(
            owner=owner, filename=name, file_path=path, file_size=1,
            format_type='CTA8290D', status='ready')

    def test_ambiguous_ids_are_400_file_id_invalid(self):
        for name, value in REJECTED_FILE_IDS:
            with self.subTest(shape=name):
                resp = self.client.post(self.URL, {'file_id': value}, format='json')
                self.assertEqual(resp.status_code, 400, name)
                self.assertEqual(resp.json()['code'], 'file_id_invalid', name)

    def test_valid_int_still_reaches_the_ownership_filter(self):
        """控制格：形状对了就穿到 owner 过滤 —— 越权者拿 404，不是被形状闸拦成 400。"""
        foreign = self._file(self.other, 'foreign.csv')
        resp = self.client.post(self.URL, {'file_id': foreign.pk}, format='json')
        self.assertEqual(resp.status_code, 404, resp.content)
        self.assertEqual(resp.json()['code'], 'not_found')


class AmbiguousNumbersDoNotEnterComputationTests(SimpleTestCase):
    """计划 Step-1 后半：``iqr_multiplier=False`` / ``custom_low=-Infinity`` 不进计算。

    判据是「与**根本不传**逐字相同」，而不是「状态码还是 200」——后者在 inf 穿到
    序列化时才炸，等于把 500 当成功路径放过。
    """

    def setUp(self):
        self.df = pd.DataFrame({
            'Serial_No': [f'S{i}' for i in range(40)],
            'SW_Bin': [1] * 40,
            'P': [float(i % 17) for i in range(40)],
        })
        self.md = {'format': 'CTA8290D', 'mins': {'P': '0'}, 'maxs': {'P': '20'}}
        self.restore = _patch_loader(self.df, self.md)
        self.addCleanup(self.restore)

    def _get(self, params):
        request = APIRequestFactory().get('/api/v1/analysis/qqplot/', params)
        force_authenticate(request, user=_stub_user())
        response = AnalysisViewSet.as_view({'get': 'qqplot'})(request)
        response.render()
        return response

    def _post(self, payload):
        request = APIRequestFactory().post('/api/v1/analysis/qqplot/', payload,
                                           format='json')
        force_authenticate(request, user=_stub_user())
        response = AnalysisViewSet.as_view({'post': 'qqplot'})(request)
        response.render()
        return response

    def _form(self, payload):
        request = _form_raw(payload, url='/api/v1/analysis/qqplot/')
        force_authenticate(request, user=_stub_user())
        response = AnalysisViewSet.as_view({'post': 'qqplot'})(request)
        response.render()
        return response

    def test_bool_iqr_multiplier_equals_default(self):
        base = self._post({'file_id': 1, 'param': 'P'}).data
        for value in (True, False):
            with self.subTest(value=value):
                out = self._post({'file_id': 1, 'param': 'P', 'iqr_multiplier': value})
                self.assertEqual(out.status_code, 200, out.content)
                self.assertEqual(out.data, base)

    def test_infinite_iqr_multiplier_via_query_string_equals_default(self):
        """``?iqr_multiplier=Infinity``：GET 面的 ``float('Infinity')`` 是真 inf。

        旧写法只挡 ``isnan`` ⇒ inf 进 ``compute_qqplot`` 当敏感度用（IQR×inf ⇒
        离群点恒空），响应与默认值**不等**却不报错 —— 静默错数，比 500 更难发现。
        """
        base = self._get({'file_id': 1, 'param': 'P'}).data
        for value in ('Infinity', '-Infinity', 'inf', '-inf', 'nan', str(HUGE),
                      '1e400'):
            with self.subTest(value=value):
                out = self._get({'file_id': 1, 'param': 'P', 'iqr_multiplier': value})
                self.assertEqual(out.status_code, 200, out.content)
                self.assertEqual(out.data, base)

    def test_non_finite_iqr_multiplier_via_form_body_equals_default(self):
        """同一批字符串经 **form body** 进来（``request.data`` 那一侧的通路）。"""
        base = self._post({'file_id': 1, 'param': 'P'}).data
        for value in NON_FINITE_STRINGS:
            with self.subTest(value=value):
                out = self._form({'file_id': '1', 'param': 'P', 'iqr_multiplier': value})
                self.assertEqual(out.status_code, 200, out.content)
                self.assertEqual(out.data, base)

    def test_huge_int_iqr_multiplier_equals_default(self):
        """``float(10**1000)`` 抛 OverflowError —— 旧写法只接 TypeError/ValueError → 500。"""
        base = self._post({'file_id': 1, 'param': 'P'}).data
        for value in (HUGE, str(HUGE)):
            with self.subTest(value=repr(value)[:20]):
                out = self._post({'file_id': 1, 'param': 'P', 'iqr_multiplier': value})
                self.assertEqual(out.status_code, 200, out.content)
                self.assertEqual(out.data, base)


# ── 夹具 ────────────────────────────────────────────────────────────

def _stub_user():
    return types.SimpleNamespace(
        pk=1, is_authenticated=True, is_active=True, is_anonymous=False,
        is_staff=False, is_superuser=False, settings=None)


def _patch_loader(df, metadata):
    from apps.analysis.test_support import fake_datafile, patch_df_loader
    return patch_df_loader(df, fake_datafile(), metadata)
