"""晶圆图多文件：并排 / 合并（T1 契约，B5 Task 1）。

判据对齐计划 Task 1 的 7 条，外加「合并时一片可用文件都没有」那一条
（它单独覆盖 ``no_coord_columns`` 的 400 分支）：

1. 并排：每个含坐标列的文件各出一张图、各自独立（**不**跨文件去重），无坐标列的
   文件进 ``skipped``（``no_coord_columns``）。
2. 合并：按 ``created_at`` 升序拼接、同一坐标 keep last ⇒ 较晚文件的最新测量胜出；
   ``dedupe.removed`` 按合并后的重复计、``stats.total`` 按合并后计。
3. 合并顺序只认 ``created_at``，不认请求里 ``file_ids`` 的顺序。
4. 合并要求所有可用文件的 X/Y 列名**逐字相同**，否则 400 ``coord_columns_mismatch``；
   并排模式不受此限。
5. ``param`` 不支持（400 ``param_not_supported_multi``）；``color_by`` 白名单外 400
   （**含非字符串**：``['result']`` 这种列表形状不能被 hash 成 set 成员而炸成 500）。
6. 上限 9 / 下限 2（按**去重后的文件数**计），且两道闸都在取文件**之前**
   （``assertNumQueries(0)``）。
7. 别人的 file_id 静默跳过；全被跳过 ⇒ 400（不是 200 + 空 maps）。
8. 合并绕过单图的占位坐标比值闸：6 片完全重叠（``unique/valid = 2/12 < 0.2``）仍须
   去重、``removed == 10``、存活点来自最后一片 —— 拼帧会把「真实复测网格」的占比
   除小，不绕过就整表 no-op、复测口径静默失效（「至少 2 个唯一坐标」那条兜底仍在）。
9. ``file_ids`` 按首次出现去重（保序）**先于** min/cap：``[a, a, b]`` 是 2 片，
   并排不出重复 map、合并 ``files`` 唯一；``[a, a]`` 不够 2 片。
10. 合并模式下 ``skipped`` 照常下发（无坐标 / 半坐标文件被跳过，不 500、不混入拼接）。

两处与 brief 字面不同，都是为了判据本身成立（brief 那两份夹具/断言在该口径下不可达）：

* **``value`` 不能当合并胜出的证据**：多图模式禁用 ``param``，而
  ``compute_wafer_map_data`` 只在有 param 时才下发 ``value``。所以改断同坐标存活点
  的 ``serial`` / ``bin`` / ``status`` —— 它们逐字来自 keep last 留下来的那一行，
  比 ``value`` 更直接（``value`` 只是那一行的参数读数）。
* **``X`` / ``Y`` 不是本仓认可的坐标列名**：``get_coord_columns`` 要求列名同时含
  ``x``/``y`` 与 ``coord``，拿 ``X``/``Y`` 做「列名不一致」只会让该文件被判无坐标列
  而跳过（于是合并只剩一片、直接 200）。改用 ``X_COORD_B``/``Y_COORD_B``，语义同一格。

解析层不属于本文件的判据：``get_cached_parsed_file`` 按 file_id 直接给帧（它的
真解析路径由 ``tests_wafer_map_points`` 与各 parser 用例覆盖），这样 created_at、
坐标列名、行值三样都能精确摆布。

跑法：``.venv/Scripts/python.exe -X utf8 manage.py test apps.analysis.tests_wafer_map_multi``
"""
import os
import shutil
import tempfile
from datetime import datetime, timedelta, timezone as dt_timezone
from unittest import mock

import pandas as pd
from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework.test import APIClient

from apps.datafiles.models import DataFile

PASSWORD = 'x-wafermulti-87654321'
URL = '/api/v1/analysis/wafer_map_multi/'
#: 消费方绑定（R6③）：``_load_files_from_request`` 的函数体读的是 ``_helpers`` 里的这个名字。
PARSE_TARGET = 'apps.analysis.views._helpers.get_cached_parsed_file'
#: 每张 map / 合并 map 必须带齐的单图字段（与 ``/wafer_map/`` 同源）。
MAP_FIELDS = ('points', 'stats', 'wafer', 'dedupe')


def _meta():
    return {'format': 'CTA8290D', 'units': {'P1': 'mV'},
            'mins': {'P1': '0'}, 'maxs': {'P1': '10'}}


def _frame(rows, x_col='X_COORD', y_col='Y_COORD'):
    """rows: ``(x, y, serial, bin, site, p1)``；P1 规格限 [0, 10]。"""
    return pd.DataFrame({
        x_col: [r[0] for r in rows],
        y_col: [r[1] for r in rows],
        'Serial_No': [r[2] for r in rows],
        'SW_Bin': [r[3] for r in rows],
        'Site': [r[4] for r in rows],
        'P1': [r[5] for r in rows],
    })


def _frame_a():
    """较早的文件：坐标 (1,1) 是**通过**读数。"""
    return _frame([(1.0, 1.0, 'A1', '1', '1', 10.0),
                   (2.0, 2.0, 'A2', '1', '1', 1.0)])


def _frame_b():
    """较晚的文件：同坐标 (1,1) 是重测后的**失败**读数（bin 5 / P1 越上限）。"""
    return _frame([(1.0, 1.0, 'B1', '5', '1', 20.0),
                   (3.0, 3.0, 'B2', '1', '1', 2.0)])


def _frame_alt():
    """另一族坐标列名：同样含 x/y 与 coord，但与 A 不逐字相同。"""
    return _frame([(1.0, 1.0, 'C1', '1', '1', 3.0)], 'X_COORD_B', 'Y_COORD_B')


def _frame_overlap(tag):
    """同一组 2 个坐标的整片帧；serial 带 ``tag``，便于断言「最后一片胜出」。"""
    return _frame([(1.0, 1.0, f'{tag}1', '1', '1', 1.0),
                   (2.0, 2.0, f'{tag}2', '1', '1', 1.0)])


def _frame_no_coord():
    return pd.DataFrame({'Serial_No': ['N1', 'N2'], 'P1': [1.0, 2.0]})


def _frame_half_coord():
    """只有 X 没有 Y：不是可画图的两轴（不得进合并、更不得 500）。"""
    return pd.DataFrame({'X_COORD': [1.0, 2.0],
                         'Serial_No': ['H1', 'H2'], 'P1': [1.0, 2.0]})


def _stub(frames):
    """按 file_id 直接给 (df, metadata, format)；缺 key 即「解析不出来」。"""
    def _loader(file_id, owner_id, datafile):
        if file_id not in frames:
            return None, None, None
        return frames[file_id], _meta(), 'CTA8290D'
    return _loader


class WaferMapMultiTests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user('wm_owner', 'wm@l', PASSWORD)
        self.other = get_user_model().objects.create_user('wm_other', 'wmo@l', PASSWORD)
        self.tmp = tempfile.mkdtemp(prefix='lqdp-wafer-multi-')
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.client = APIClient()
        self.client.force_authenticate(user=self.user)
        self.base = datetime(2026, 1, 1, 8, 0, tzinfo=dt_timezone.utc)

    # ── 夹具 ──

    def _row(self, name, owner=None, created_at=None):
        row = DataFile.objects.create(
            owner=owner or self.user, filename=name,
            file_path=os.path.join(self.tmp, name),
            file_size=1, format_type='CTA8290D', status='ready')
        if created_at is not None:
            # auto_now_add 会把值钉在插入时刻；创建后再 update 才摆得动顺序。
            DataFile.objects.filter(pk=row.pk).update(created_at=created_at)
            row.refresh_from_db()
        return row

    def _post(self, frames, payload):
        with mock.patch(PARSE_TARGET, _stub(frames)):
            return self.client.post(URL, payload, format='json')

    def _merged(self, frames, request_ids):
        resp = self._post(frames, {'file_ids': request_ids, 'merge': True})
        self.assertEqual(resp.status_code, 200, resp.content)
        return resp.json()

    @staticmethod
    def _point_at(points, coord):
        found = [p for p in points if (p['x'], p['y']) == coord]
        assert len(found) == 1, f'坐标 {coord} 的点数为 {len(found)}'
        return found[0]

    # ── 判据 1：并排 ──

    def test_separate_returns_one_map_per_file(self):
        a, b = self._row('a.csv'), self._row('b.csv')
        no_coord, half = self._row('n.csv'), self._row('h.csv')
        frames = {a.id: _frame_a(), b.id: _frame_b(),
                  no_coord.id: _frame_no_coord(), half.id: _frame_half_coord()}

        resp = self._post(frames, {'file_ids': [a.id, b.id, no_coord.id, half.id]})

        self.assertEqual(resp.status_code, 200, resp.content)
        body = resp.json()
        self.assertEqual(body['mode'], 'separate')
        self.assertEqual([m['file_id'] for m in body['maps']], [a.id, b.id])
        for m in body['maps']:
            self.assertEqual((m['x_col'], m['y_col']), ('X_COORD', 'Y_COORD'))
            for key in MAP_FIELDS:
                self.assertIn(key, m)
        # 并排 = 各画各的：同一坐标在两张图里各留自己那行，不跨文件去重
        self.assertEqual([p['serial'] for p in body['maps'][0]['points']], ['A1', 'A2'])
        self.assertEqual([p['serial'] for p in body['maps'][1]['points']], ['B1', 'B2'])
        self.assertEqual([m['dedupe']['removed'] for m in body['maps']], [0, 0])
        self.assertEqual([m['filename'] for m in body['maps']], ['a.csv', 'b.csv'])
        # 无坐标 / 半坐标都在取文件之后被判跳过，而不是让整条请求 400 或 500
        self.assertEqual([s['file_id'] for s in body['skipped']],
                         [no_coord.id, half.id])
        self.assertEqual({s['reason'] for s in body['skipped']},
                         {'no_coord_columns'})

    # ── 判据 2 / 3：合并取最后一次测量，顺序只认 created_at ──

    def test_merge_keeps_last_measurement_across_files(self):
        a = self._row('a.csv', created_at=self.base)
        b = self._row('b.csv', created_at=self.base + timedelta(minutes=5))

        body = self._merged({a.id: _frame_a(), b.id: _frame_b()}, [a.id, b.id])

        self.assertEqual(body['mode'], 'merged')
        self.assertEqual(body['file_ids'], [a.id, b.id])
        self.assertEqual([f['file_id'] for f in body['files']], [a.id, b.id])
        self.assertEqual([f['filename'] for f in body['files']], ['a.csv', 'b.csv'])
        # created_at 逐片下发且升序（前端「合并了哪几片」的那条信息）
        stamps = [f['created_at'] for f in body['files']]
        self.assertTrue(all(stamps), stamps)
        self.assertLess(stamps[0], stamps[1])
        m = body['map']
        self.assertEqual((m['x_col'], m['y_col']), ('X_COORD', 'Y_COORD'))
        # 4 行拼接 → 同坐标 (1,1) 并成一条 ⇒ 3 个 die、removed 1
        self.assertEqual(len(m['points']), 3)
        self.assertEqual(m['dedupe']['removed'], 1)
        self.assertEqual(m['stats']['total'], 3)
        self.assertEqual(m['stats']['fail_count'], 1)
        # 存活点必须来自较晚的 B（keep last），而不是较早的 A
        survived = self._point_at(m['points'], (1.0, 1.0))
        self.assertEqual(survived['serial'], 'B1')
        self.assertEqual(survived['bin'], '5')
        self.assertEqual(survived['status'], 'Fail')

    def test_merge_order_is_created_at_not_request_order(self):
        a = self._row('a.csv', created_at=self.base)
        b = self._row('b.csv', created_at=self.base + timedelta(minutes=5))

        body = self._merged({a.id: _frame_a(), b.id: _frame_b()}, [b.id, a.id])

        self.assertEqual(body['file_ids'], [a.id, b.id],
                         '合并顺序按 created_at 升序，不按请求里的 file_ids')
        self.assertEqual([f['file_id'] for f in body['files']], [a.id, b.id])
        survived = self._point_at(body['map']['points'], (1.0, 1.0))
        self.assertEqual(survived['serial'], 'B1')
        self.assertEqual(body['map']['dedupe']['removed'], 1)

    # ── 判据 8：合并绕过占位坐标比值闸（6 片完全重叠仍去重）──

    def test_merge_dedupes_even_when_overlap_ratio_is_low(self):
        """6 片共 12 行 / 2 个坐标 = 1/6 < 0.2：单图守卫会整表 no-op，合并不行。"""
        rows = [self._row(f'r{n}.csv', created_at=self.base + timedelta(minutes=n))
                for n in range(6)]
        frames = {row.id: _frame_overlap(f'F{n}') for n, row in enumerate(rows)}

        body = self._merged(frames, [row.id for row in rows])

        m = body['map']
        self.assertEqual(body['file_ids'], [row.id for row in rows])
        self.assertEqual(len(m['points']), 2, m['points'])
        self.assertEqual(m['dedupe'], {'applied': True, 'rows_before': 12,
                                       'rows_after': 2, 'removed': 10,
                                       'duplicate_coords': 2})
        self.assertEqual(m['stats']['total'], 2)
        # 存活点来自 created_at 最大的第 6 片（F5），而不是任一片都行
        self.assertEqual(self._point_at(m['points'], (1.0, 1.0))['serial'], 'F51')
        self.assertEqual(self._point_at(m['points'], (2.0, 2.0))['serial'], 'F52')

    # ── 判据 4：列名必须一致（只约束合并）──

    def test_merge_requires_same_coord_columns(self):
        a, alt = self._row('a.csv'), self._row('alt.csv')
        frames = {a.id: _frame_a(), alt.id: _frame_alt()}

        resp = self._post(frames, {'file_ids': [a.id, alt.id], 'merge': True})

        self.assertEqual(resp.status_code, 400, resp.content)
        self.assertEqual(resp.json()['code'], 'coord_columns_mismatch')
        # 同一对文件并排仍允许：各画各的轴名，没有「必须先对齐」这条要求
        resp = self._post(frames, {'file_ids': [a.id, alt.id]})
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual([(m['x_col'], m['y_col']) for m in resp.json()['maps']],
                         [('X_COORD', 'Y_COORD'), ('X_COORD_B', 'Y_COORD_B')])

    # ── 判据 5：param 不支持、color_by 白名单 ──

    def test_multi_rejects_param_and_bad_color_by(self):
        a, b = self._row('a.csv'), self._row('b.csv')
        frames = {a.id: _frame_a(), b.id: _frame_b()}

        # param 闸排在取文件之前：一个坏档不再把两片都解析一遍
        with self.assertNumQueries(0):
            resp = self._post(frames, {'file_ids': [a.id, b.id], 'param': 'P1'})
        self.assertEqual(resp.status_code, 400, resp.content)
        self.assertEqual(resp.json()['code'], 'param_not_supported_multi')

        resp = self._post(frames, {'file_ids': [a.id, b.id], 'merge': True,
                                   'color_by': 'nope'})
        self.assertEqual(resp.status_code, 400, resp.content)
        self.assertEqual(resp.json()['code'], 'invalid_color_by')

        # 非字符串形状（JSON 列表）不是 set 成员，旧写法 ``color_by not in {...}``
        # 直接 TypeError → 500；它必须与「不在白名单」同一个 400。
        for bad in (['result'], {'by': 'result'}, 1, True):
            with self.subTest(color_by=bad):
                with self.assertNumQueries(0):
                    resp = self._post(frames, {'file_ids': [a.id, b.id],
                                               'color_by': bad})
                self.assertEqual(resp.status_code, 400, resp.content)
                self.assertEqual(resp.json()['code'], 'invalid_color_by')

        # 三个合法着色档都放行（result / bin / site）
        for color_by in ('result', 'bin', 'site'):
            with self.subTest(color_by=color_by):
                resp = self._post(frames, {'file_ids': [a.id, b.id],
                                           'color_by': color_by})
                self.assertEqual(resp.status_code, 200, resp.content)
                self.assertEqual(resp.json()['mode'], 'separate')

    # ── 判据 6：下限 2 / 上限 9 ──

    def test_multi_cap_and_min(self):
        a = self._row('a.csv')

        with self.assertNumQueries(0):
            resp = self._post({}, {'file_ids': [a.id]})
        self.assertEqual(resp.status_code, 400, resp.content)
        self.assertEqual(resp.json()['code'], 'need_at_least_2_files')

        # 10 个**互不相同**的 id 才踩上限：重复 id 先去重（判据 9）
        with self.assertNumQueries(0):
            resp = self._post({}, {'file_ids': list(range(2000, 2010))})
        self.assertEqual(resp.status_code, 400, resp.content)
        self.assertEqual(resp.json()['code'], 'too_many_files')

        # 9 片是允许的一侧边界：过了上限闸才去取文件，取不到即 parse/not-found
        resp = self._post({}, {'file_ids': list(range(1000, 1009))})
        self.assertEqual(resp.status_code, 400, resp.content)
        self.assertEqual(resp.json()['code'], 'file_not_found_or_parse_failed')

    def test_duplicate_file_ids_collapse_before_min_and_cap(self):
        a, b = self._row('a.csv'), self._row('b.csv')
        frames = {a.id: _frame_a(), b.id: _frame_b()}

        resp = self._post(frames, {'file_ids': [a.id, a.id, b.id]})
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual([m['file_id'] for m in resp.json()['maps']], [a.id, b.id],
                         '重复 file_id 只出一张图，不得复制 map')

        body = self._merged(frames, [a.id, a.id, b.id])
        self.assertEqual(body['file_ids'], [a.id, b.id])
        self.assertEqual([f['file_id'] for f in body['files']], [a.id, b.id],
                         '合并 files 唯一，同一片不得出现两次')

        # 去重发生在下限闸之前：[a, a] 只是 1 片
        with self.assertNumQueries(0):
            resp = self._post(frames, {'file_ids': [a.id, a.id]})
        self.assertEqual(resp.status_code, 400, resp.content)
        self.assertEqual(resp.json()['code'], 'need_at_least_2_files')

    # ── 判据 7：owner 作用域 ──

    def test_owner_scope(self):
        mine = self._row('mine.csv')
        foreign1, foreign2 = self._row('f1.csv', owner=self.other), \
            self._row('f2.csv', owner=self.other)
        frames = {mine.id: _frame_a(), foreign1.id: _frame_b(),
                  foreign2.id: _frame_b()}

        resp = self._post(frames, {'file_ids': [mine.id, foreign1.id]})

        self.assertEqual(resp.status_code, 200, resp.content)
        body = resp.json()
        self.assertEqual([m['file_id'] for m in body['maps']], [mine.id],
                         '别人的 file_id 必须静默跳过')
        self.assertEqual(body['skipped'], [], '跳过发生在取数层，不是「无坐标列」')

        # 全被跳过 ⇒ 400；200 + 空 maps 会让前端画出一片空白而无提示
        resp = self._post(frames, {'file_ids': [foreign1.id, foreign2.id]})
        self.assertEqual(resp.status_code, 400, resp.content)
        self.assertEqual(resp.json()['code'], 'file_not_found_or_parse_failed')

    # ── 附加：一片可用文件都没有时的 400（两个分支各一条） ──

    def test_no_usable_coord_columns_is_400_in_both_modes(self):
        c1, c2 = self._row('c1.csv'), self._row('c2.csv')
        frames = {c1.id: _frame_no_coord(), c2.id: _frame_no_coord()}

        for payload in ({'file_ids': [c1.id, c2.id]},
                        {'file_ids': [c1.id, c2.id], 'merge': True}):
            with self.subTest(merge=payload.get('merge', False)):
                resp = self._post(frames, payload)
                self.assertEqual(resp.status_code, 400, resp.content)
                self.assertEqual(resp.json()['code'], 'no_coord_columns')

    # ── 判据 10：合并也照常下发 skipped（无坐标 / 半坐标不混进拼接）──

    def test_merge_reports_skipped_and_ignores_half_coord(self):
        a = self._row('a.csv', created_at=self.base)
        b = self._row('b.csv', created_at=self.base + timedelta(minutes=5))
        no_coord = self._row('n.csv')
        half = self._row('h.csv')
        frames = {a.id: _frame_a(), b.id: _frame_b(),
                  no_coord.id: _frame_no_coord(), half.id: _frame_half_coord()}

        body = self._merged(frames, [a.id, b.id, no_coord.id, half.id])

        self.assertEqual(body['file_ids'], [a.id, b.id])
        self.assertEqual([f['file_id'] for f in body['files']], [a.id, b.id])
        self.assertEqual([s['file_id'] for s in body['skipped']],
                         [no_coord.id, half.id])
        self.assertEqual({s['reason'] for s in body['skipped']},
                         {'no_coord_columns'})
        # 只有 X 没有 Y 的档没有进拼接：否则 coordinate_axes 拿 None 取列即 500
        self.assertEqual(len(body['map']['points']), 3,
                         '拼接后只应是 A/B 的 4 行去重成 3 个 die')
