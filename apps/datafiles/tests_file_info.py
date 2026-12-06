"""B4 Task 1：文件信息手动编辑（`display_name` / `product_code` / `stage_override`）。

这批字段的验收面全部是后端契约（T1），共五条：

1. 三个手动列可经 PATCH 写入，`stage` 有效值 = `stage_override or extract_stage(...)`；
2. 详情 / 列表 / `/files/options/` / `header_meta` 都读得到它们；
3. 搜索与 `filename__icontains` 覆盖 `display_name`，搜索也覆盖 `stage_override`；
4. 同路径重传（refresh 路径）只刷新解析列，三个手动列原样保留；
5. `fix_product_codes` 只填空（扫描集就是 `product_code=''`），手动非空产品码与
   其它手动列都不被改写；扫描与 save 之间的竞态（用户手动填值）也不覆盖。

夹具只落本模块自己的临时 `MEDIA_ROOT`，绝不碰仓库 `Data/` 树。
"""
import shutil
import tempfile
from unittest import mock

from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from rest_framework.test import APITestCase

from apps.datafiles.models import DataFile
from apps.datafiles.utils import extract_stage
from apps.datafiles.views import consistency_views

MIN_CSV = (
    b'[GENERAL],\nTester_Type,CTA8290DPlus,\n[Data]\n'
    b'col1,col2\nu1,u2\nmin1,min2\nmax1,max2\n1,2\n'
)

FILES_URL = '/api/v1/files/'


class FileInfoManualFieldsTests(APITestCase):
    def setUp(self):
        self.media = tempfile.mkdtemp(prefix='b4-file-info-')
        self.addCleanup(shutil.rmtree, self.media, ignore_errors=True)
        override = override_settings(MEDIA_ROOT=self.media)
        override.enable()
        self.addCleanup(override.disable)
        User = get_user_model()
        self.owner = User.objects.create_user('file_info_owner', password='x')
        self.client.force_authenticate(self.owner)

    def upload(self, name='BPD12345_FT.csv'):
        resp = self.client.post('/api/v1/upload/', {
            'file': SimpleUploadedFile(name, MIN_CSV),
        }, format='multipart')
        self.assertEqual(resp.status_code, 201, resp.data)
        return resp

    def patch(self, row_id, payload):
        resp = self.client.patch(
            f'{FILES_URL}{row_id}/', payload, format='json')
        self.assertEqual(resp.status_code, 200, resp.data)
        return resp

    def listed_ids(self, **params):
        resp = self.client.get(FILES_URL, {'page_size': 100, **params})
        self.assertEqual(resp.status_code, 200, resp.content)
        return [row['id'] for row in resp.data['results']]

    def test_display_name_product_stage_persist_and_render(self):
        row_id = self.upload().data[0]['id']
        # 前置自证：上传即由解析器写下自动阶段与产品码，PATCH 才有覆盖对象。
        row = DataFile.objects.get(pk=row_id)
        self.assertEqual(extract_stage(row.filename, row.program_name), 'FT')
        self.assertEqual(row.product_code, 'BPD12345')

        self.patch(row_id, {
            'display_name': ' 我的文件 ',
            'product_code': ' MANUAL01 ',
            'stage_override': 'qa1',
        })
        row.refresh_from_db()
        self.assertEqual(row.display_name, '我的文件')
        self.assertEqual(row.product_code, 'MANUAL01')
        self.assertEqual(row.stage_override, 'QA1')

        detail = self.client.get(f'{FILES_URL}{row_id}/')
        self.assertEqual(detail.status_code, 200, detail.data)
        self.assertEqual(detail.data['display_name'], '我的文件')
        self.assertEqual(detail.data['product_code'], 'MANUAL01')
        self.assertEqual(detail.data['stage_override'], 'QA1')
        self.assertEqual(detail.data['stage'], 'QA1')

        listing = self.client.get(FILES_URL, {'page_size': 100}).data['results'][0]
        self.assertEqual(listing['display_name'], '我的文件')
        self.assertEqual(listing['stage_override'], 'QA1')
        self.assertEqual(listing['stage'], 'QA1')

        options = self.client.get(f'{FILES_URL}options/').data['results']
        self.assertEqual(len(options), 1)
        self.assertEqual(options[0]['display_name'], '我的文件')

        meta = self.client.get(f'{FILES_URL}{row_id}/header_meta/')
        self.assertEqual(meta.status_code, 200, meta.data)
        self.assertEqual(meta.data['display_name'], '我的文件')

    def test_search_and_filename_filter_include_display_name(self):
        row_id = self.upload().data[0]['id']
        self.patch(row_id, {'display_name': '我的批次名', 'stage_override': 'QA9'})

        self.assertEqual(self.listed_ids(search='我的'), [row_id])
        self.assertEqual(self.listed_ids(filename__icontains='我的'), [row_id])
        # QA9 只存在于 stage_override：原名只有 FT，程序名为空。
        self.assertEqual(self.listed_ids(search='qa9'), [row_id])
        # 负向对照：清空覆盖后同一个 token 必须不再命中（否则上面那条是瞎的）。
        self.patch(row_id, {'stage_override': ''})
        self.assertEqual(self.listed_ids(search='qa9'), [])

    def test_reupload_preserves_manual_info(self):
        row_id = self.upload().data[0]['id']
        self.patch(row_id, {
            'display_name': '手工名',
            'product_code': 'MANUAL01',
            'stage_override': 'QA9',
        })

        again = self.upload()
        # 同路径同内容 ⇒ 走 refresh：行不变（不是新建一行）。
        self.assertEqual(again.data[0]['id'], row_id)
        self.assertEqual(DataFile.objects.count(), 1)

        row = DataFile.objects.get(pk=row_id)
        self.assertEqual(row.display_name, '手工名')
        self.assertEqual(row.product_code, 'MANUAL01')
        self.assertEqual(row.stage_override, 'QA9')
        # 刷新路径真的跑过：解析列是本次解析结果（不是被整行跳过）。
        self.assertEqual(row.status, 'ready')
        self.assertEqual(row.format_type, 'CTA8290D')
        # 上传响应直接喂给页面，同样要带手动值。
        self.assertEqual(again.data[0]['display_name'], '手工名')
        self.assertEqual(again.data[0]['stage'], 'QA9')

    def test_repair_only_fills_empty_product_code(self):
        filled_id = self.upload('BPD12345_FT.csv').data[0]['id']
        manual_id = self.upload('manual.csv').data[0]['id']
        self.patch(filled_id, {'display_name': 'X', 'stage_override': 'QA9'})
        self.patch(manual_id, {'product_code': 'MANUAL01'})
        # 把待修行摆成「解析器当初没认出」的存量形状。
        DataFile.objects.filter(pk=filled_id).update(product_code='')

        resp = self.client.post('/api/v1/consistency-check/', {
            'action': 'fix_product_codes',
        }, format='json')
        self.assertEqual(resp.status_code, 200, resp.data)
        results = {item['id']: item for item in resp.data['results']}

        # 只扫空值：手动非空行不进扫描集，结果里也不该出现它。
        self.assertNotIn(manual_id, results)
        self.assertEqual(
            DataFile.objects.get(pk=manual_id).product_code, 'MANUAL01')

        # 空值行按文件名补回产品码，且不碰其它手动列。
        self.assertEqual(results[filled_id]['status'], 'fixed')
        self.assertEqual(results[filled_id]['product_code'], 'BPD12345')
        filled = DataFile.objects.get(pk=filled_id)
        self.assertEqual(filled.product_code, 'BPD12345')
        self.assertEqual(filled.display_name, 'X')
        self.assertEqual(filled.stage_override, 'QA9')

    def test_stage_override_clears_back_to_auto(self):
        row_id = self.upload().data[0]['id']
        self.patch(row_id, {'stage_override': 'QA9'})
        self.assertEqual(
            self.client.get(f'{FILES_URL}{row_id}/').data['stage'], 'QA9')

        resp = self.patch(row_id, {'stage_override': ''})
        row = DataFile.objects.get(pk=row_id)
        expected = extract_stage(row.filename, row.program_name)
        self.assertEqual(expected, 'FT')
        self.assertEqual(resp.data['stage_override'], '')
        self.assertEqual(resp.data['stage'], expected)

    def test_fix_product_codes_race_does_not_overwrite_manual_value(self):
        """扫描命中空值后、save 之前用户手动 PATCH 填了值：修复必须静默跳过。

        用 mock 在 `_resolve_product_code` 的调用点上插入手动 PATCH，精确
        复现「扫描集读到 product_code='' → 手动写入 → 修复 save」的竞态；
        若 save 仍是整行赋值，手动值会被覆盖回解析结果。
        """
        row_id = self.upload('BPD12345_FT.csv').data[0]['id']
        DataFile.objects.filter(pk=row_id).update(product_code='')

        def resolve_then_manual_patch(filename, file_path, program_name):
            DataFile.objects.filter(pk=row_id).update(product_code='MANUAL02')
            return 'BPD12345', ''

        with mock.patch.object(
                consistency_views, '_resolve_product_code',
                side_effect=resolve_then_manual_patch):
            resp = self.client.post('/api/v1/consistency-check/', {
                'action': 'fix_product_codes',
            }, format='json')

        self.assertEqual(resp.status_code, 200, resp.data)
        # 条件更新命中 0 行：既不报 fixed，也不覆盖手动值。
        self.assertEqual(resp.data['fixed_count'], 0)
        self.assertNotIn(row_id, [r['id'] for r in resp.data['results']])
        self.assertEqual(
            DataFile.objects.get(pk=row_id).product_code, 'MANUAL02')
