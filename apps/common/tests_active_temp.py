"""T1：进程级「活动临时文件」注册表（``apps/common/active_temp.py``）与关停接线。

要解决的问题：``*.part`` / ``.upload-*.tmp`` 这类暂存名只在发布成功或失败清理时
消失；进程被强杀（Electron ``taskkill /F``、崩溃）时它们留在盘上。启动清扫
（``staging_cleanup``）按 mtime 龄限兜底，但**正常关停**没有理由等 24h ——
``shutdown._cleanup`` 直接删掉仍在册的路径。

本文件钉两半：

* 行为面 —— 归一化（``normcase(abspath())``）、``unregister`` 生效、文件本就不存在
  不报错、删除失败只进返回值不抛、``discard_all`` 清空注册表；
* 接线面 —— ``_cleanup`` 在 ``_close_job_pools()`` 之后、``_close_database_connections()``
  之前调用一次 ``discard_all``。

注册表是**进程级全局**的：每个用例先 ``discard_all()`` 清空，结束时再清一次，
避免跨用例污染（``discard_all`` 只删在册路径，删不到就是 no-op）。

运行：``manage.py test apps.common.tests_active_temp``
"""
import os
import tempfile
from unittest import mock

from django.test import SimpleTestCase, override_settings

from apps.common import active_temp, shutdown


def _key(path):
    """注册表内部归一化口径：大小写折叠 + 绝对路径。"""
    return os.path.normcase(os.path.abspath(str(path)))


class RegistryTests(SimpleTestCase):
    """注册 / 注销 / 快照 / 批量丢弃的行为契约。"""

    def setUp(self):
        # 全局注册表：先清空（前序用例可能留下已删除路径），结束时再清一次。
        active_temp.discard_all()
        self.addCleanup(active_temp.discard_all)
        self._dir = tempfile.TemporaryDirectory()
        self.addCleanup(self._dir.cleanup)
        self.root = self._dir.name

    def _file(self, name='a.csv.part', content=b'x'):
        path = os.path.join(self.root, name)
        with open(path, 'wb') as fh:
            fh.write(content)
        return path

    def test_register_then_discard_all_deletes_and_clears(self):
        path = self._file()

        active_temp.register(path)

        self.assertEqual(frozenset({_key(path)}), active_temp.snapshot())
        failed = active_temp.discard_all()
        self.assertEqual([], failed)
        self.assertFalse(os.path.exists(path), '在册暂存件必须被关停清理真删掉')
        self.assertEqual(frozenset(), active_temp.snapshot(), 'discard_all 之后注册表必须清空')

    def test_unregister_prevents_deletion(self):
        path = self._file()

        active_temp.register(path)
        active_temp.unregister(path)
        self.assertEqual(frozenset(), active_temp.snapshot())

        self.assertEqual([], active_temp.discard_all())
        self.assertTrue(os.path.exists(path), '注销后的路径不归关停清理管')

    def test_missing_path_is_tolerated_and_not_reported(self):
        missing = os.path.join(self.root, 'never-written.csv.part')

        active_temp.register(missing)

        failed = active_temp.discard_all()

        self.assertEqual([], failed, '文件本就不存在不算清理失败')
        self.assertEqual(frozenset(), active_temp.snapshot())

    def test_removal_failure_is_reported_and_never_raises(self):
        path = self._file('busy.csv.part')
        active_temp.register(path)

        with mock.patch.object(active_temp.os, 'remove',
                               side_effect=PermissionError('in use')):
            with self.assertLogs(active_temp.__name__, level='WARNING') as logs:
                failed = active_temp.discard_all()

        self.assertEqual([_key(path)], failed, '删不掉的路径必须回给调用方（关停侧只记日志）')
        self.assertTrue(os.path.exists(path))
        self.assertEqual(frozenset(), active_temp.snapshot(),
                         '失败路径同样出册：关停只试一次，留着只会误导下一次快照')
        self.assertTrue(any('busy.csv.part' in line for line in logs.output), logs.output)


class PrimitiveUnregisterTests(SimpleTestCase):
    """注销收敛在发布/丢弃原语：调用方（各生成器分支）不必自己接线。

    这两条同时钉住「失败时保留在册」——删不掉的 part 只能留给关停清理，
    提前出册等于让它永远留在盘上。
    """

    def setUp(self):
        from apps.datafiles.views import media_publish

        self.media_publish = media_publish
        active_temp.discard_all()
        self.addCleanup(active_temp.discard_all)
        self._dir = tempfile.TemporaryDirectory()
        self.addCleanup(self._dir.cleanup)
        self.root = self._dir.name
        # 发布原语走真 media_guard：锁文件固定在 ``settings.BASE_DIR`` 下
        # （``media_coordinator.lock_path``，不随 MEDIA_ROOT 搬）。不指走 BASE_DIR
        # 就会把 ``.media-coordinator.lock`` 落在仓库根、污染工作树 —— 与
        # ``test_upload_atomic_publish`` 的隔离面同一理由。还原先于临时目录删除
        # （addCleanup 后进先出）。
        base_dir_override = override_settings(BASE_DIR=self.root)
        base_dir_override.enable()
        self.addCleanup(base_dir_override.disable)

    def _file(self, name='a.csv.part'):
        path = os.path.join(self.root, name)
        with open(path, 'wb') as fh:
            fh.write(b'x')
        return path

    def test_publish_success_unregisters_part(self):
        part = self._file()
        final = os.path.join(self.root, 'a.csv')
        active_temp.register(part)

        self.media_publish.publish_media_part(part, final)

        self.assertTrue(os.path.exists(final))
        self.assertFalse(os.path.exists(part))
        self.assertEqual(frozenset(), active_temp.snapshot())

    def test_discard_unregisters_but_a_failed_remove_keeps_it_registered(self):
        gone = self._file('gone.csv.part')
        active_temp.register(gone)
        self.media_publish.discard_media_part(gone)
        self.assertEqual(frozenset(), active_temp.snapshot(), '删成功/本就不存在都要出册')

        busy = self._file('busy.csv.part')
        active_temp.register(busy)
        with mock.patch.object(self.media_publish.os, 'remove',
                               side_effect=PermissionError('in use')):
            with self.assertLogs(self.media_publish.__name__, level='WARNING'):
                self.media_publish.discard_media_part(busy)
        self.assertEqual(frozenset({_key(busy)}), active_temp.snapshot(),
                         '删除失败必须保留在册，交给关停清理')


class ShutdownWiringTests(SimpleTestCase):
    """``_cleanup`` 的接线：关池之后、关 DB 之前丢弃活动临时文件，且恰好一次。"""

    def setUp(self):
        shutdown._shutdown_started = False
        self.addCleanup(setattr, shutdown, '_shutdown_started', False)

    def test_cleanup_discards_active_temp_once_between_pools_and_db(self):
        order = []

        def record(step):
            def _run(*_args, **_kwargs):
                order.append(step)
                return []
            return _run

        with mock.patch.object(shutdown, '_close_job_pools',
                               side_effect=record('pools')), \
                mock.patch.object(shutdown, '_close_database_connections',
                                  side_effect=record('db')), \
                mock.patch.object(shutdown, '_flush_output',
                                  side_effect=record('flush')), \
                mock.patch('apps.common.shutdown.active_temp.discard_all',
                          side_effect=record('temp')) as discard:
            shutdown._cleanup('unit')

        self.assertEqual(['pools', 'temp', 'db', 'flush'], order,
                         '关停清理顺序：关池 → 丢临时文件 → 关 DB（关池收尸要先写库）')
        discard.assert_called_once_with()

    def test_temp_discard_failure_does_not_block_the_exit(self):
        seen = []

        with mock.patch.object(shutdown, '_close_job_pools'), \
                mock.patch.object(shutdown, '_close_database_connections',
                                  side_effect=lambda: seen.append('db')), \
                mock.patch.object(shutdown, '_flush_output'), \
                mock.patch('apps.common.shutdown.active_temp.discard_all',
                          side_effect=RuntimeError('boom')):
            with self.assertLogs(shutdown.__name__, level='WARNING') as logs:
                shutdown._cleanup('unit')

        self.assertEqual(['db'], seen, '临时文件清理失败不许把关 DB 这一步跳过')
        self.assertTrue(any('boom' in line for line in logs.output), logs.output)
