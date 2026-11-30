"""DATA-1（risk D1）：`/api/v1/files/<id>/` 写侧字段白名单。

`DataFileSerializer` 此前只把 `filename/file_type/batch_name/sub_batch/batch_no`
锁成只读，**解析链路独占**的派生列（行数、列数、格式、程序名、产品码、源 mtime、
metadata、status）仍能被手搓的 PATCH 改写：库里就此与盘上文件不一致，
而下游分析、仪表板、gage 全部读的是库里那一份。

本模块把「客户端只能改展示性字段」钉成契约：
1. 走真实上传拿到**解析器写下的**那些值，再整份伪造 PATCH，断库断响应体；
2. `tags` / `is_hidden` 这两条合法 PATCH 仍可写（防止过度上锁把功能锁死）；
3. 两个序列化器的可写字段集合（`field.read_only` 这个事实，而非 Meta 里那句声明）
   不含任何派生列——`DataFileListSerializer` 今天只服务 GET，锁它就是防将来复用。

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

MIN_CSV = (
    b'[GENERAL],\nTester_Type,CTA8290DPlus,\n[Data]\n'
    b'col1,col2\nu1,u2\nmin1,min2\nmax1,max2\n1,2\n'
)

# 只有解析链路（_register_file / import_coordinator 的 QuerySet.update）能写这些列。
PARSER_OWNED_FIELDS = (
    'file_size', 'format_type', 'row_count', 'col_count',
    'declared_row_count', 'program_name', 'product_code',
    'source_mtime', 'metadata', 'status',
)

FORGED_PAYLOAD = {
    'file_size': 999999999,
    'format_type': 'ETS88',
    'row_count': 999999,
    'col_count': 999999,
    'declared_row_count': 999999,
    'program_name': 'FORGED',
    'product_code': 'FORGED',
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
        for serializer_cls in (DataFileSerializer, DataFileListSerializer):
            with self.subTest(serializer=serializer_cls.__name__):
                writable = {
                    name for name, field in serializer_cls().fields.items()
                    if not field.read_only
                }
                self.assertFalse(
                    set(PARSER_OWNED_FIELDS) & writable,
                    f'{serializer_cls.__name__} 仍可写派生列',
                )
                # 白名单的另一半：这两列必须仍可写，否则文件管理页的
                # 隐藏开关与标签编辑会一起被锁死。
                self.assertTrue({'tags', 'is_hidden'} <= writable)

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
