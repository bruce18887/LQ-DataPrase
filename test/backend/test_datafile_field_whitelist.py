"""DATA-1（risk D1）：`/api/v1/files/<id>/` 写侧字段白名单。

`DataFileSerializer` 此前只把 `filename/file_type/batch_name/sub_batch/batch_no`
锁成只读，**解析链路独占**的派生列（行数、列数、格式、程序名、源 mtime、
metadata、status）仍能被手搓的 PATCH 改写：库里就此与盘上文件不一致，
而下游分析、仪表板、gage 全部读的是库里那一份。

本模块把「客户端只能改展示性字段」钉成契约：
1. 走真实上传拿到**解析器写下的**那些值，再整份伪造 PATCH，断库断响应体；
2. `tags` / `is_hidden` 这两条合法 PATCH 仍可写（防止过度上锁把功能锁死）；
3. 两个序列化器的可写字段集合（`field.read_only` 这个事实，而非 Meta 里那句声明）
   各自**恰好等于**一个精确集合——详情是
   `{display_name, product_code, stage_override, tags, is_hidden}`，
   列表仍是 `{tags, is_hidden}`（list 类今天只服务 GET，锁它是防将来复用；
   DATA-1 follow-up 2：补齐 list 类的对称只读集）；
4. 路由半边（DATA-1 follow-up 1）：`/api/v1/files/` 上 POST/PUT 一律 405，
   合法动词与三个 POST @action 不受波及（见 `DataFileMethodWhitelistTests`）；
5. B4 起 `product_code` **不再是解析器独占列**：它是「解析器默认值 + 手动覆盖」列，
   手动非空值由 `fix_product_codes`（只认空值）与重传刷新共同保证不被覆盖。

单独建模块而不是塞进 `test_combination_integrity.py`：那个文件已 524 行，
DATA-2 还要往里加用例，600 行闸（`frontend/test/unit/lineLimit.spec.ts` 逐文件数）
不允许两份用途不同的用例挤在同一处。
"""

import os
import shutil
import tempfile

from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from rest_framework.test import APITestCase

from apps.datafiles.models import DataFile
from apps.datafiles.serializers import DataFileListSerializer, DataFileSerializer
from apps.datafiles.utils import extract_stage

MIN_CSV = (
    b'[GENERAL],\nTester_Type,CTA8290DPlus,\n[Data]\n'
    b'col1,col2\nu1,u2\nmin1,min2\nmax1,max2\n1,2\n'
)

# 只有解析链路（_register_file / import_coordinator 的 QuerySet.update）能写这些列。
# B4 起 `product_code` 不在此列：它改由「解析器默认值 + 手动覆盖」两方共用，
# 手动值不被 `fix_product_codes`（只认空值）与重传刷新覆盖（契约见 tests_file_info）。
PARSER_OWNED_FIELDS = (
    'file_size', 'format_type', 'row_count', 'col_count',
    'declared_row_count', 'program_name',
    'source_mtime', 'metadata', 'status',
)

FORGED_PAYLOAD = {
    'file_size': 999999999,
    'format_type': 'ETS88',
    'row_count': 999999,
    'col_count': 999999,
    'declared_row_count': 999999,
    'program_name': 'FORGED',
    'source_mtime': '2000-01-01T00:00:00Z',
    'metadata': {'forged': True},
    'status': 'ready',
}


class DataFileDerivedFieldWhitelistTests(APITestCase):
    def setUp(self):
        # 夹具文件只落进本用例自己的临时 MEDIA_ROOT，绝不碰仓库 Data/ 树。
        self.media = tempfile.mkdtemp(prefix='data1-field-whitelist-')
        self.addCleanup(shutil.rmtree, self.media, ignore_errors=True)
        override = override_settings(MEDIA_ROOT=self.media)
        override.enable()
        self.addCleanup(override.disable)
        User = get_user_model()
        self.owner = User.objects.create_user('whitelist_owner', password='x')
        self.client.force_authenticate(self.owner)

    def upload(self, name='a.csv', **fields):
        return self.client.post('/api/v1/upload/', {
            'file': SimpleUploadedFile(name, MIN_CSV), **fields,
        }, format='multipart')

    def _uploaded_row(self):
        """上传一份真文件，并把 status 摆成与伪造值**不同**的状态。

        上传成功即 `status='ready'`，直接拿计划里的 `status: 'ready'` 当伪造值
        断言会空过（原值已等于伪造值）。这里用 ORM 把行改成解析失败的
        `error`（内部路径有权写 status，正是序列化器不该给客户端的那道口子），
        这样「客户端把 error 行翻成 ready」这条真实攻击才有牙齿。
        """
        self.assertEqual(self.upload('a.csv').status_code, 201)
        row = DataFile.objects.get(filename='a.csv')
        DataFile.objects.filter(pk=row.pk).update(status='error')
        row.refresh_from_db()
        self.assertEqual(row.status, 'error')
        return row

    def test_patch_cannot_mutate_parser_owned_fields(self):
        row = self._uploaded_row()
        original = {field: getattr(row, field) for field in PARSER_OWNED_FIELDS}
        # 前置条件：伪造值必须与真值不同，否则断言没有牙齿。
        for field in PARSER_OWNED_FIELDS:
            self.assertNotEqual(original[field], FORGED_PAYLOAD[field], field)

        resp = self.client.patch(
            f'/api/v1/files/{row.id}/', FORGED_PAYLOAD, format='json')
        self.assertEqual(resp.status_code, 200, resp.data)

        # 读侧真相：PATCH 之后库里的每个派生列仍是解析器写下的那份。
        row.refresh_from_db()
        for field in PARSER_OWNED_FIELDS:
            with self.subTest(check='db', field=field):
                self.assertEqual(getattr(row, field), original[field])

        # 响应体真相：200 不能顺带把伪造值回显成「已保存」。
        # 期望值取「**PATCH 之前**那份真值经同一序列化器渲染出来的样子」——
        # 拿刷新后的行去渲染会自证（伪造已入库，两边都成了伪造值，2026-11-30 实测
        # 那样写这条断言在红态是空过的）；序列化器负责时间列的表示形式，
        # 所以比对的是同一种形状，不用手搓 ISO 串。
        probe = DataFileSerializer()
        for field in PARSER_OWNED_FIELDS:
            value = original[field]
            # 镜像 `Serializer.to_representation` 的 None 短路：列值为空时响应里
            # 就是 null，字段自己的 `to_representation`（IntegerField 会 int(None)）
            # 根本不会被调用。
            expected = None if value is None else (
                probe.fields[field].to_representation(value))
            with self.subTest(check='body', field=field):
                self.assertEqual(resp.data[field], expected)

    def test_tags_and_is_hidden_remain_writable(self):
        row = self._uploaded_row()
        resp = self.client.patch(f'/api/v1/files/{row.id}/', {
            'tags': ['keep-me'], 'is_hidden': True,
        }, format='json')
        self.assertEqual(resp.status_code, 200, resp.data)
        row.refresh_from_db()
        self.assertEqual(row.tags, ['keep-me'])
        self.assertTrue(row.is_hidden)
        # 正向对照：白名单内的列**确实**会落库并回显。没有这条，上一用例的
        # 「没回显伪造值」可能只是端点根本不回显任何东西。
        self.assertTrue(resp.data['is_hidden'])
        self.assertEqual(resp.data['tags'], ['keep-me'])

    def test_serializers_expose_no_parser_owned_field_as_writable(self):
        # 精确集合而非「包含」：list 类没有任何写路由（follow-up 1 之后连 POST/PUT
        # 都是 405），这条内省断言是它唯一的防线——只写「不含派生列」的话，
        # filename/file_type/batch_name 之类重新变可写也不会红（DATA-1 follow-up 2）。
        # B4 起两个类不再同集合：详情多出三个手动列（含从只读集移出的 product_code）。
        detail = DataFileSerializer()
        detail_writable = {
            name for name, field in detail.fields.items() if not field.read_only
        }
        self.assertEqual(
            detail_writable,
            {'display_name', 'product_code', 'stage_override', 'tags', 'is_hidden'},
            f'DataFileSerializer 的可写集合变了：多出 '
            f'{sorted(detail_writable - {"display_name", "product_code", "stage_override", "tags", "is_hidden"})}',
        )
        list_writable = {
            name for name, field in DataFileListSerializer().fields.items()
            if not field.read_only
        }
        self.assertEqual(
            list_writable, {'tags', 'is_hidden'},
            f'DataFileListSerializer 的可写集合不再恰好是 {{tags, is_hidden}}：'
            f'多出了 {sorted(list_writable - {"tags", "is_hidden"})}',
        )
        # 派生列在两侧仍一个都不能写（集合相等之外再正向排除，读语义不靠猜）。
        self.assertFalse(set(PARSER_OWNED_FIELDS) & detail_writable)
        self.assertFalse(set(PARSER_OWNED_FIELDS) & list_writable)

    def test_patch_can_set_manual_fields(self):
        """B4：显示名 / 产品码 / 阶段覆盖可经 PATCH 落库并回显。

        `product_code` 移出只读集的判据就一条：它是「解析器默认值 + 手动覆盖」列，
        而修复动作只认空值（`fix_product_codes` 的扫描集是 `product_code=''`），
        重传刷新也不写它 —— 手动非空值不会被任何解析链路覆盖。
        """
        self.assertEqual(self.upload('BPD12345_FT.csv').status_code, 201)
        row = DataFile.objects.get(filename='BPD12345_FT.csv')
        resp = self.client.patch(f'/api/v1/files/{row.id}/', {
            'display_name': ' 我的文件 ',
            'product_code': ' MANUAL01 ',
            'stage_override': 'qa1',
        }, format='json')
        self.assertEqual(resp.status_code, 200, resp.data)
        row.refresh_from_db()
        self.assertEqual(row.display_name, '我的文件')
        self.assertEqual(row.product_code, 'MANUAL01')
        self.assertEqual(row.stage_override, 'QA1')
        # 响应体的 `stage` 是**有效值**：覆盖优先于文件名/程序名解析。
        self.assertEqual(resp.data['stage'], 'QA1')

        # 清空覆盖 ⇒ `stage` 回落到 `extract_stage(filename, program_name)`。
        resp = self.client.patch(
            f'/api/v1/files/{row.id}/', {'stage_override': ''}, format='json')
        self.assertEqual(resp.status_code, 200, resp.data)
        row.refresh_from_db()
        self.assertEqual(row.stage_override, '')
        expected = extract_stage(row.filename, row.program_name)
        self.assertEqual(expected, 'FT')
        self.assertEqual(resp.data['stage'], expected)

    def test_forged_derived_values_do_not_reach_the_listing_endpoint(self):
        """清单读的是同一批列：PATCH 之后 /files/ 的行仍与盘上文件一致。

        这条扣的是「写侧被拦、但响应被客户端拿去回填列表」的间接污染，
        顺带把临时目录真的落成那份上传文件（大小与 file_size 同源）。
        """
        row = self._uploaded_row()
        disk_path = os.path.join(
            self.media, 'data', self.owner.username, 'single', 'a.csv')
        self.assertEqual(os.path.getsize(disk_path), row.file_size)

        self.assertEqual(
            self.client.patch(
                f'/api/v1/files/{row.id}/', FORGED_PAYLOAD, format='json'
            ).status_code, 200)

        listing = self.client.get('/api/v1/files/').data['results'][0]
        # 只挑清单 payload 里**与模型同形**的标量列逐列比对：list 序列化器不带
        # metadata，source_mtime 在那儿是序列化后的字符串（这两列由第一条用例负责）。
        self.assertEqual(listing['file_size'], row.file_size)
        self.assertEqual(listing['row_count'], row.row_count)
        self.assertEqual(listing['col_count'], row.col_count)
        self.assertEqual(listing['product_code'], row.product_code)
        self.assertEqual(listing['format_type'], row.format_type)
        self.assertEqual(listing['program_name'], row.program_name)
        self.assertEqual(listing['declared_row_count'], row.declared_row_count)
        self.assertEqual(listing['status'], 'error')


class DataFileMethodWhitelistTests(APITestCase):
    """DATA-1 follow-up 1：`/api/v1/files/` 不再接受手搓建行（POST/PUT → 405）。

    十列只读化之后，裸 POST 已填不进 `file_size`（null=False 且无模型默认值），
    `perform_create` 会 IntegrityError → 500：真正的行伪造面一直在 create 这半边，
    D1 原文只关了 PATCH。修法必须是**路由层**撤掉 create/update 绑定
    （ViewSet 不再提供 `create`/`update` 属性 ⇒ `SimpleRouter.get_method_map`
    按 hasattr 过滤后不绑 POST/PUT ⇒ dispatch 落 `http_method_not_allowed`），
    而**不是** brief 设想的 `http_method_names` 砍 post：DRF 3.18.3 的
    `APIView.dispatch`（views.py:517）在查 @action 映射**之前**先按
    http_method_names 拦，本 viewset 还挂着三个合法 POST @action
    （bulk_delete/list_tags/set_tags，前端 datafiles.ts:230/297/300 在用），
    照 brief 抄会让它们一起 405 —— `test_post_actions_stay_alive` 就是这条的绊线。
    """

    def setUp(self):
        # 与字段白名单类同规：夹具只落本用例自己的临时 MEDIA_ROOT，绝不碰 Data/。
        self.media = tempfile.mkdtemp(prefix='data1-method-whitelist-')
        self.addCleanup(shutil.rmtree, self.media, ignore_errors=True)
        override = override_settings(MEDIA_ROOT=self.media)
        override.enable()
        self.addCleanup(override.disable)
        User = get_user_model()
        self.owner = User.objects.create_user('method_owner', password='x')
        self.client.force_authenticate(self.owner)

    def _row(self, name='method.csv', **overrides):
        """内部 ORM 种一行（派生列只有解析链路/内部路径有权写）。"""
        fields = dict(
            owner=self.owner, filename=name,
            file_path=f'data/{self.owner.username}/single/{name}',
            file_size=1234, format_type='CTA8290D', status='ready',
            row_count=9, col_count=3, product_code='BPDREAL',
        )
        fields.update(overrides)
        return DataFile.objects.create(**fields)

    def test_post_collection_is_method_not_allowed_and_creates_no_row(self):
        before = DataFile.objects.count()
        resp = self.client.post('/api/v1/files/', {
            'filename': 'forged.csv', **FORGED_PAYLOAD,
        }, format='json')
        self.assertEqual(resp.status_code, 405, resp.content)
        self.assertEqual(resp.data['code'], 'method_not_allowed')
        # 405 必须是「一行都没落」而不是「先落行再报错」。
        self.assertEqual(DataFile.objects.count(), before)
        self.assertFalse(DataFile.objects.filter(filename='forged.csv').exists())

    def test_put_single_field_is_method_not_allowed(self):
        # R6④ 形态一：PUT 单字段。
        row = self._row()
        resp = self.client.put(
            f'/api/v1/files/{row.id}/', {'is_hidden': True}, format='json')
        self.assertEqual(resp.status_code, 405, resp.content)
        row.refresh_from_db()
        self.assertFalse(row.is_hidden)

    def test_put_full_payload_is_method_not_allowed(self):
        # R6④ 形态三：PUT 全字段——写侧白名单关不掉整行覆盖，路由层才关得掉。
        row = self._row()
        body = {
            'filename': 'rewritten.csv', 'file_type': 'batch',
            'batch_name': 'B', 'sub_batch': 'S', 'batch_no': 'N7',
            'tags': ['evil'], 'is_hidden': True, **FORGED_PAYLOAD,
        }
        resp = self.client.put(f'/api/v1/files/{row.id}/', body, format='json')
        self.assertEqual(resp.status_code, 405, resp.content)
        row.refresh_from_db()
        self.assertEqual(row.filename, 'method.csv')
        self.assertEqual(row.tags or [], [])
        self.assertFalse(row.is_hidden)

    def test_put_missing_id_is_method_not_allowed(self):
        # R6④ 形态四：PUT 不存在 id——动词被绑定期就拒，先于 get_object，
        # 所以形状是 405 而不是 404。哪天有人把 update 挂回来，这条会先红。
        resp = self.client.put(
            '/api/v1/files/99999999/', {'is_hidden': True}, format='json')
        self.assertEqual(resp.status_code, 405, resp.content)

    def test_legitimate_verbs_still_behave(self):
        # R6④ 形态二（PATCH 单字段）+ 放行动词逐条实测：收动词不能顺手收窄合法面。
        row = self._row()
        listing = self.client.get('/api/v1/files/')
        self.assertEqual(listing.status_code, 200, listing.content)
        self.assertEqual(listing.data['count'], 1)
        detail = self.client.get(f'/api/v1/files/{row.id}/')
        self.assertEqual(detail.status_code, 200, detail.data)
        self.assertEqual(detail.data['filename'], 'method.csv')
        # 前端唯一的 PATCH 写流（datafiles.ts setHidden）。
        resp = self.client.patch(
            f'/api/v1/files/{row.id}/', {'is_hidden': True}, format='json')
        self.assertEqual(resp.status_code, 200, resp.data)
        row.refresh_from_db()
        self.assertTrue(row.is_hidden)
        # tags 经 PATCH 仍可写，且走 normalize_tags。
        resp = self.client.patch(
            f'/api/v1/files/{row.id}/', {'tags': [' keep ']}, format='json')
        self.assertEqual(resp.status_code, 200, resp.data)
        row.refresh_from_db()
        self.assertEqual(row.tags, ['keep'])
        resp = self.client.delete(f'/api/v1/files/{row.id}/')
        self.assertEqual(resp.status_code, 204, resp.content)
        self.assertFalse(DataFile.objects.filter(pk=row.pk).exists())

    def test_post_actions_stay_alive(self):
        """三个 POST @action 是连带损伤判据（http_method_names 方案的绊线）。"""
        row = self._row('tags.csv')
        victim = self._row('victim.csv')
        resp = self.client.post(
            f'/api/v1/files/{row.id}/set_tags/',
            {'tags': ['a', 'a ', ' b']}, format='json')
        self.assertEqual(resp.status_code, 200, resp.data)
        row.refresh_from_db()
        self.assertEqual(row.tags, ['a', 'b'])
        resp = self.client.post('/api/v1/files/list_tags/', {}, format='json')
        self.assertEqual(resp.status_code, 200, resp.data)
        self.assertIn('a', resp.data['tags'])
        resp = self.client.post(
            '/api/v1/files/bulk_delete/', {'ids': [victim.id]}, format='json')
        self.assertEqual(resp.status_code, 200, resp.data)
        self.assertEqual(resp.data['deleted'], 1)
        self.assertFalse(DataFile.objects.filter(pk=victim.pk).exists())

    def test_upload_path_still_creates_rows(self):
        """「行只能由上传链路建」的正面半边：POST /upload/ 仍 201 并真落行。"""
        resp = self.client.post('/api/v1/upload/', {
            'file': SimpleUploadedFile('upload_still_works.csv', MIN_CSV),
        }, format='multipart')
        self.assertEqual(resp.status_code, 201, resp.data)
        self.assertTrue(
            DataFile.objects.filter(filename='upload_still_works.csv').exists())
