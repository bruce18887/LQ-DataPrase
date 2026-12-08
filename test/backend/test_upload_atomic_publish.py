"""DATA-2：单文件上传「发布 → 落库」的原子性与失败补偿（风险 D2 / D6-adjacent）。

`FileUploadView` 把最终文件写到盘上**早于**写 DB 行：两步之间失败 ⇒ 盘上是新内容、
库里描述的是旧文件（行计数/格式/标签全都停在上一版）。本文件钉的是补偿路径，不是
顺序偏好 —— 顺序仍是「staging → 锁内发布 → 短事务落库」（OPS-6 锁序纪律 2 禁止
``media_guard`` 与 ``transaction.atomic()`` 相套，见 ``apps/common/media_coordinator.py``）。

钉住六条：
1. 落库抛异常 ⇒ 最终名回到**发布前的字节**，行仍是旧值，且目录里既没有 ``.bak-*``
   也没有 ``.upload-*.tmp``（补偿不留残片）；
2. 首发（最终名原本不存在）落库失败 ⇒ 只回收本次发布的那一份，盘上不多一个孤儿 CSV；
3. 成功重传 ⇒ 备份在事务提交后被删掉，`os.replace` 只发生一次且发生在落库**之前**；
4. 拿不到 media 锁（备份在跑）⇒ 503 ``server_busy``/``media_lock``，DB 一次都没被调用，
   最终名与目录内容一字不变（发布失败绝不留下补偿件）；
5. 补偿自身失败 ⇒ 原始异常照样答出去，``.bak-*`` **留在盘上**（宁可留件也绝不 auto-delete
   真实数据），旧字节仍可人工恢复。
6. staging 的 ``.upload-*.tmp`` 在解析时已进活动临时文件注册表，落库失败收尾后出册
   （观察点必须放在 ``parse_file_meta``：发布原语在 ``write_row`` 之前就已注销）。

隔离面：整个用例组跑在 ``override_settings(BASE_DIR=..., MEDIA_ROOT=临时目录)`` 内 ——
``media_publish.remove_media_files`` 会「向上摘空目录到 MEDIA_ROOT」，路径不在
MEDIA_ROOT 之下时它会往数据根之外摘目录（本仓有过该事故），``BASE_DIR`` 一起指掉还让
``.media-coordinator.lock`` 落在临时目录、不碰仓库根。绝不碰 ``Data/``。

跑法：
    LQDP_UNIT_DATA_DIR=/tmp/lqdp-data2 python -X utf8 manage.py test \\
        test.backend.test_upload_atomic_publish
"""

import os
import shutil
import tempfile
import threading
from glob import glob
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import DatabaseError
from django.test import TransactionTestCase, override_settings
from rest_framework.test import APIClient

from apps.common import active_temp
from apps.common.media_coordinator import media_guard
from apps.datafiles.models import DataFile
from apps.datafiles.views import _helpers

MIN_CSV = (
    b'[GENERAL],\nTester_Type,CTA8290DPlus,\n[Data]\n'
    b'col1,col2\nu1,u2\nmin1,min2\nmax1,max2\n1,2\n'
)
EXTRA_ROW = MIN_CSV + b'9,10\n'


class UploadAtomicPublishTests(TransactionTestCase):
    client_class = APIClient

    def setUp(self):
        self.root = tempfile.mkdtemp(prefix='upload-publish-')
        self.addCleanup(shutil.rmtree, self.root, True)
        self.media = os.path.join(self.root, 'media')
        os.makedirs(self.media, exist_ok=True)
        override = override_settings(
            BASE_DIR=self.root, MEDIA_ROOT=self.media, MEDIA_LOCK_TIMEOUT=5)
        override.enable()
        self.addCleanup(override.disable)
        self.owner = get_user_model().objects.create_user(
            'publish_owner', password='x')
        self.client.force_authenticate(self.owner)
        # 错误契约测试要的是响应码，不是客户端把异常重抛出来。
        self.client.raise_request_exception = False
        # 活动临时文件注册表是进程级全局的：先清空，避免前序用例的残留路径污染快照断言。
        active_temp.discard_all()
        self.addCleanup(active_temp.discard_all)

    # ------------------------------------------------------------------ 夹具

    def upload(self, name='a.csv', content=MIN_CSV, **fields):
        return self.client.post('/api/v1/upload/', {
            'file': SimpleUploadedFile(name, content), **fields,
        }, format='multipart')

    def path_of(self, filename='a.csv'):
        row = DataFile.objects.get(filename=filename)
        return _helpers.resolve_file_path(row.file_path)

    def seed(self, filename='a.csv'):
        """先跑一次成功上传，拿到「行 + 盘上旧字节」的基线状态。"""
        self.assertEqual(self.upload(filename).status_code, 201)
        path = self.path_of(filename)
        with open(path, 'rb') as fh:
            old_bytes = fh.read()
        row = DataFile.objects.get(filename=filename)
        return path, old_bytes, (row.row_count, row.col_count, row.format_type)

    def dir_entries(self, path):
        return sorted(os.listdir(os.path.dirname(path)))

    def leftovers(self, path):
        """补偿/暂存残件（``.bak-*`` 与 ``.upload-*.tmp``），不含最终名本身。"""
        base = os.path.dirname(path)
        return [n for n in os.listdir(base) if n != os.path.basename(path)]

    # ------------------------------------------------------- 1. 落库失败必须回滚

    def test_reupload_db_failure_restores_old_file_and_row(self):
        path, old_bytes, old_counts = self.seed()
        self.assertEqual(
            DataFile.objects.get(filename='a.csv').tags, [])
        DataFile.objects.filter(filename='a.csv').update(tags=['old'])

        with patch(
            'apps.datafiles.views.file_views.import_or_refresh_file',
            side_effect=DatabaseError('injected after replace'),
        ):
            resp = self.upload('a.csv', content=EXTRA_ROW)

        self.assertGreaterEqual(resp.status_code, 400)
        with open(path, 'rb') as fh:
            self.assertEqual(
                fh.read(), old_bytes,
                '落库失败后盘上仍是**本次上传的新内容**，而库里描述的是旧文件（D2）')
        row = DataFile.objects.get(filename='a.csv')
        self.assertEqual(
            (row.row_count, row.col_count, row.format_type), old_counts)
        self.assertEqual(row.tags, ['old'])
        self.assertEqual(DataFile.objects.count(), 1)
        self.assertEqual(
            self.leftovers(path), [],
            '回滚后 .bak-*/.upload-*.tmp 没人收（下一轮 backup_media 会把它们 tar 走）')

    def test_first_upload_db_failure_removes_only_the_published_copy(self):
        path = os.path.join(
            _helpers._user_upload_dir(self.owner, 'single'), 'fresh.csv')
        with patch(
            'apps.datafiles.views.file_views.import_or_refresh_file',
            side_effect=DatabaseError('injected after replace'),
        ):
            resp = self.upload('fresh.csv')

        self.assertGreaterEqual(resp.status_code, 400)
        self.assertFalse(DataFile.objects.exists())
        self.assertFalse(
            os.path.exists(path),
            '首发失败留下一个没有行描述它的孤儿 CSV（一致性检查之外的第三种落盘）')
        self.assertEqual(
            os.listdir(os.path.dirname(path)) if os.path.isdir(os.path.dirname(path)) else [],
            [])

    def test_registration_returning_none_also_rolls_the_publish_back(self):
        """``import_or_refresh_file`` 返回 None（既有行在刷新前被删）不是异常，
        但同样是「盘已发布、库没落地」——必须走同一条补偿。"""
        path, old_bytes, _old = self.seed()
        from apps.datafiles.views import file_views

        with patch.object(file_views, 'import_or_refresh_file', return_value=None) as spy:
            resp = self.upload('a.csv', content=EXTRA_ROW)
        self.assertEqual(spy.call_count, 2, '重试环仍跑两次')
        self.assertEqual(resp.status_code, 409, resp.data)
        self.assertEqual(resp.data['code'], 'file_registration_failed')
        with open(path, 'rb') as fh:
            self.assertEqual(fh.read(), old_bytes)
        self.assertEqual(self.leftovers(path), [])

    # ---------------------------------------- 2. 成功路径：一次改名 + 清补偿件

    def test_successful_reupload_publishes_once_before_the_db_transaction(self):
        from apps.datafiles.views import file_views, upload_publish

        path, old_bytes, _old = self.seed()
        events = []
        real_publish = upload_publish.publish_media_part
        real_write = file_views.import_or_refresh_file

        def spy_publish(part, final, context=''):
            events.append(('rename', os.path.basename(part), context))
            return real_publish(part, final, context=context)

        def spy_write(*args, **kwargs):
            with open(path, 'rb') as fh:
                events.append(('db', fh.read()))
            return real_write(*args, **kwargs)

        with patch.object(upload_publish, 'publish_media_part', side_effect=spy_publish), \
                patch.object(file_views, 'import_or_refresh_file', side_effect=spy_write):
            resp = self.upload('a.csv', content=EXTRA_ROW)

        self.assertEqual(resp.status_code, 201, resp.data)
        kinds = [e[0] for e in events]
        self.assertEqual(
            kinds, ['rename', 'db'],
            f'发布/落库顺序被改动：{events}（media 锁段内不许有事务，事务也不许套在锁里）')
        self.assertEqual(events[1][1], EXTRA_ROW, '落库时盘上必须已是新内容')
        self.assertNotEqual(events[0][1], 'a.csv', '发布源必须是暂存名，不是最终名')
        self.assertEqual(events[0][2], upload_publish.PUBLISH_CONTEXT)
        with open(path, 'rb') as fh:
            self.assertEqual(fh.read(), EXTRA_ROW)
        self.assertEqual(
            self.leftovers(path), [], '成功后 .bak-* 没被清掉（旧内容被永久复制了一份）')
        self.assertEqual(DataFile.objects.count(), 1)
        row = DataFile.objects.get(filename='a.csv')
        self.assertEqual(row.row_count, _helpers.parse_file_meta(path)[3])

    # ------------------------------------ 3. 锁：拿不到就不碰库、不留补偿件

    def test_locked_out_publish_answers_503_without_touching_db_or_disk(self):
        path, old_bytes, old_counts = self.seed()
        held, release = threading.Event(), threading.Event()

        def holder():
            with media_guard(timeout=15, context='test holder'):
                held.set()
                release.wait(15)

        thread = threading.Thread(target=holder, daemon=True)
        thread.start()
        self.assertTrue(held.wait(10), 'holder 没拿到锁')
        from apps.datafiles.views import file_views
        try:
            with override_settings(MEDIA_LOCK_TIMEOUT=0.4), patch.object(
                    file_views, 'import_or_refresh_file',
                    side_effect=AssertionError('锁没拿到就写了库')) as spy:
                resp = self.upload('a.csv', content=EXTRA_ROW)
        finally:
            release.set()
            thread.join(15)

        self.assertEqual(resp.status_code, 503, resp.data)
        self.assertEqual(resp.data['code'], 'server_busy')
        self.assertEqual(resp.data['detail']['reason'], 'media_lock')
        self.assertEqual(spy.call_count, 0)
        with open(path, 'rb') as fh:
            self.assertEqual(fh.read(), old_bytes)
        row = DataFile.objects.get(filename='a.csv')
        self.assertEqual((row.row_count, row.col_count, row.format_type), old_counts)
        self.assertEqual(
            self.leftovers(path), [],
            '被锁挡掉的那次留下了 .bak-*/.upload-*.tmp')

    # -------------------------------- 4. 补偿自身失败：留件，绝不被盖掉原始错误

    def test_failed_compensation_keeps_the_backup_and_the_original_error(self):
        from apps.datafiles.views import file_views, upload_publish

        path, old_bytes, _old = self.seed()
        real_publish = upload_publish.publish_media_part

        def selective_publish(part, final, context=''):
            if context == upload_publish.ROLLBACK_CONTEXT:
                raise OSError('simulated rollback failure')
            return real_publish(part, final, context=context)

        with patch(
            'apps.datafiles.views.file_views.import_or_refresh_file',
            side_effect=DatabaseError('injected after replace'),
        ), patch.object(upload_publish, 'publish_media_part',
                        side_effect=selective_publish):
            resp = self.upload('a.csv', content=EXTRA_ROW)

        self.assertGreaterEqual(resp.status_code, 400)
        backups = glob(path + '.bak-*')
        self.assertEqual(
            len(backups), 1,
            f'补偿失败后 .bak-* 被删掉了（旧字节再无副本）：{self.dir_entries(path)}')
        with open(backups[0], 'rb') as fh:
            self.assertEqual(fh.read(), old_bytes)
        self.assertFalse(
            backups[0].lower().endswith('.csv'),
            '备份件若以 .csv 结尾就会被孤儿导入当成未登记数据')
        self.assertEqual(DataFile.objects.count(), 1)

    # ------------------- 5. 活动临时文件注册表：解析时在册、失败收尾后出册

    def test_staging_temp_is_registered_during_parse_and_released_on_failure(self):
        """``.upload-*.tmp`` 一落盘就要进注册表，落库失败收尾后必须出册。

        观察点只能是 ``parse_file_meta``：发布原语（``publish_media_part``）在
        ``write_row`` 之前就已把暂存件改名并注销，进到 ``write_row`` 时注册表里
        本就看不到它——把断言放在那里必然假红。
        """
        from apps.datafiles.views import upload_publish

        file_path = os.path.join(
            _helpers._user_upload_dir(self.owner, 'single'), 'a.csv')
        observed = []

        def observing_parse(temp_path):
            names = [os.path.basename(p) for p in active_temp.snapshot()]
            observed.append(names)
            self.assertTrue(
                any(n.startswith('.upload-') and n.endswith('.tmp') for n in names),
                f'解析时活动注册表里看不到 staging 暂存件：{names}')
            return ('Unknown', None, {}, 0, 0, '')

        def failing_write(_parsed):
            raise DatabaseError('injected after publish')

        with patch.object(_helpers, 'parse_file_meta', side_effect=observing_parse):
            with self.assertRaises(DatabaseError):
                upload_publish.publish_staged_upload(
                    SimpleUploadedFile('a.csv', MIN_CSV), file_path, failing_write)

        self.assertTrue(observed, 'parse_file_meta 没被调用（观察点失效）')
        self.assertEqual(
            frozenset(), active_temp.snapshot(), '收尾后 staging 暂存件仍在册')
        # 清理会把空掉的 single 目录一并摘掉，用 glob 判「有没有 .upload-*.tmp」。
        self.assertEqual(
            glob(os.path.join(os.path.dirname(file_path), '.upload-*.tmp')), [],
            '落库失败后目录里仍有 .upload-*.tmp 残片')
