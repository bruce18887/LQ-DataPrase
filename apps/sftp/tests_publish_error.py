"""SFTP 发布段（``_publish_part``）的错误路径回归 —— OPS-6 复核 I2。

缺陷形状：OPS-6 把 SFTP 下载改成「传输写 ``*.part``、media 锁内一次 ``os.replace``
发布」之后，``_publish_part`` 只 catch ``MediaLockTimeout``。而单文件路径里那次发布
调用**在生成器的大 try/except 之外**，于是 ``os.replace`` 因任何其他原因失败时：

1. 异常一路穿出 ``download_file_events`` → ``download_events_to_sse`` 没有守卫 →
   SSE 响应**断流**（既没有 ``error`` 事件也没有 ``done``，前端只看到流死了）；
2. ``.part`` 不会被清理，永久漏在 ``MEDIA_ROOT`` 里 —— 且
   ``_scan_orphaned_disk`` 看不见它（``x.csv.part`` 过不了 ``_is_data_csv``），
   于是每一轮 ``backup_media`` 的 tar 都会把它带走。

Windows 上最常见触发是**目标 CSV 正被 Excel 打开** ⇒ ``PermissionError``。
``download_dir_events`` 一直是对的（发布在逐文件 try 之内），本模块同时钉住它那条
「锁忙=全局中止 / 其他失败=逐文件报错并继续」的形状不许被顺手改掉。

runner: ``manage.py test apps.sftp.tests_publish_error``
"""

import os
import shutil
import tempfile
from unittest import mock

from django.contrib.auth import get_user_model
from django.test import override_settings

from rest_framework.test import APITestCase

from apps.common import active_temp
from apps.common.media_coordinator import MediaLockPathError, MediaLockTimeout
from apps.datafiles.models import DataFile
from apps.sftp import downloads as dl
from apps.sftp.staging import fetch_media_file
from apps.sftp.tests_download_dir import FakeSftp as DirFakeSftp
from apps.sftp.tests_download_stream import FakeSftp

User = get_user_model()


def replace_raising(exc):
    """``os.replace`` 替身：只拦 ``*.part`` 的发布并抛出 ``exc``，其余照放。

    打在共享的 ``os`` 模块对象上（``media_publish`` 的 docstring 已说明这是既有用法），
    但用「仅 part 后缀」做闸，避免把无关的仓库内部 rename 一起劫持掉。
    """
    real = os.replace

    def spy(src, dst, *args, **kwargs):
        if str(src).endswith(dl.PART_SUFFIX):
            raise exc
        return real(src, dst, *args, **kwargs)

    return spy


class _PublishFixture(APITestCase):
    """落盘整体隔离在 ``override_settings(MEDIA_ROOT=tempdir)`` 之内（含清理）。"""

    def setUp(self):
        self.user = User.objects.create_user(
            username='pub_err', password='pw')
        self._tmp = tempfile.mkdtemp(prefix='sftp_publish_test_')
        self.addCleanup(lambda: shutil.rmtree(self._tmp, ignore_errors=True))
        media = override_settings(MEDIA_ROOT=os.path.join(self._tmp, 'media'))
        media.enable()
        self.addCleanup(media.disable)
        self.media_root = os.path.join(self._tmp, 'media')

    def _single_path(self, name='x.csv'):
        return os.path.join(self.media_root, 'data', self.user.username,
                            'single', name)

    def _batch_dir(self):
        d = os.path.join(self.media_root, 'data', self.user.username,
                         'batch', 'bat')
        os.makedirs(d, exist_ok=True)
        return d

    def _parts_on_disk(self):
        """MEDIA_ROOT 树下任何 ``*.part``（备份每一轮都会 tar 走它们）。"""
        found = []
        for root, _dirs, names in os.walk(self.media_root):
            found.extend(os.path.join(root, n) for n in names
                         if n.endswith(dl.PART_SUFFIX))
        return found


class SingleFilePublishFailureTests(_PublishFixture):
    """``download_file_events`` 的发布段：三类失败都必须「发声 + 清 part」。"""

    def _drain(self, failure):
        """返回 (事件列表, 逃逸的异常或 None)。"""
        file_path = self._single_path()
        sftp = FakeSftp(b'a,b\n1,2\n')
        events = []
        escaped = None
        with mock.patch('os.replace', side_effect=replace_raising(failure)):
            try:
                events = list(dl.download_file_events(
                    sftp, self.user, '/r/x.csv', file_path, 600))
            except BaseException as exc:      # noqa: BLE001 - 红色症状就是要抓到
                escaped = exc
        return events, file_path, escaped

    def _assert_clean_error_termination(self, failure, expected_code):
        events, file_path, escaped = self._drain(failure)
        self.assertIsNone(
            escaped,
            f'发布失败逃逸出流（SSE 断流、无 error 事件）：{escaped!r}')
        self.assertTrue(events, '流必须至少产出一个事件')
        self.assertEqual(events[-1]['event'], 'error', events[-1])
        self.assertNotIn('done', [e['event'] for e in events])
        self.assertEqual(events[-1].get('code'), expected_code, events[-1])
        self.assertTrue(events[-1].get('message'),
                        'error 事件必须带可渲染的中文文案（前端读 message）')
        # part 与最终名都不许留下，且绝不注册任何行
        self.assertFalse(os.path.exists(file_path))
        self.assertEqual(self._parts_on_disk(), [],
                         '.part 漏在 MEDIA_ROOT 里会被每轮备份 tar 走，且孤儿扫描看不见')
        self.assertEqual(DataFile.objects.count(), 0)

    def test_lock_timeout_reports_error_event(self):
        self._assert_clean_error_termination(
            MediaLockTimeout(timeout=30, lock_path='/x/.media-coordinator.lock',
                             context='sftp publish'),
            'media_busy')

    def test_permission_error_reports_error_event(self):
        """Windows 真实形态：目标 CSV 正被 Excel 打开 → PermissionError。"""
        self._assert_clean_error_termination(
            PermissionError(13, 'Permission denied'), 'publish_failed')

    def test_oserror_reports_error_event(self):
        self._assert_clean_error_termination(
            OSError('replace failed: disk on fire'), 'publish_failed')

    def test_lock_path_error_reports_error_event(self):
        """配置坏了（锁路径被目录占）：不重试、必须出声而不是断流。"""
        self._assert_clean_error_termination(
            MediaLockPathError('media 协调锁路径被目录占用'),
            'media_lock_unavailable')

    def test_part_does_not_survive_publish_failure(self):
        """单独钉「漏 .part」这一条：修复前逃逸断言先炸，磁盘状态要能直接看见。"""
        for failure in (PermissionError(13, 'Permission denied'),
                        MediaLockPathError('media 协调锁路径被目录占用')):
            with self.subTest(kind=type(failure).__name__):
                self._drain(failure)
                self.assertEqual(self._parts_on_disk(), [],
                                 '.part 漏在 MEDIA_ROOT ⇒ 每轮 backup_media 都 tar 走它')

    def test_publish_failure_is_logged(self):
        """失败要留栈（缺陷 #12 同族：静默 continue 让排查无从下手）。"""
        with self.assertLogs('apps.sftp.downloads', level='WARNING') as cm:
            self._drain(PermissionError(13, 'Permission denied'))
        self.assertTrue(any('x.csv' in line for line in cm.output), cm.output)
        self.assertTrue(
            any('Traceback' in line for line in cm.output), cm.output)

    def test_success_path_unchanged(self):
        """正向对照：没有注入失败时仍是 progress → done 且落最终名 + 注册一行。"""
        file_path = self._single_path('good.csv')
        events = list(dl.download_file_events(
            FakeSftp(b'a,b\n1,2\n'), self.user, '/r/good.csv', file_path, 600))
        self.assertEqual([e['event'] for e in events], ['progress', 'done'])
        self.assertTrue(os.path.isfile(file_path))
        self.assertEqual(self._parts_on_disk(), [])
        self.assertEqual(DataFile.objects.count(), 1)


class DirPublishFailureTests(_PublishFixture):
    """``download_dir_events`` 的形状不许被这次修复顺手改掉。

    锁忙 = **全局中止**（逐文件各撞 30s 会把一次目录下载拖成挂死）；
    其他发布失败 = 逐文件报错、清 part、继续下一文件。
    """

    def _drain(self, failure, files):
        fl = [(r, rel, len(data), 0) for r, rel, data in files]
        events = []
        escaped = None
        with mock.patch('os.replace', side_effect=replace_raising(failure)):
            try:
                events = list(dl.download_dir_events(
                    DirFakeSftp({r: data for r, _rel, data in files}),
                    self.user, fl, self._batch_dir(), 'bat', 600))
            except BaseException as exc:      # noqa: BLE001
                escaped = exc
        return events, escaped

    def test_lock_timeout_aborts_whole_stream(self):
        events, escaped = self._drain(
            MediaLockTimeout(timeout=30, lock_path='/x/.media.lock',
                             context='sftp dir publish'),
            [('/r/a.csv', 'a.csv', b'a' * 10),
             ('/r/b.csv', 'b.csv', b'b' * 10)])
        self.assertIsNone(escaped, repr(escaped))
        self.assertEqual(events[-1]['event'], 'error', events[-1])
        self.assertEqual(events[-1].get('code'), 'media_busy')
        self.assertNotIn('done', [e['event'] for e in events])
        self.assertEqual(self._parts_on_disk(), [])
        self.assertEqual(DataFile.objects.count(), 0)

    def test_permission_error_is_per_file_and_continues(self):
        events, escaped = self._drain(
            PermissionError(13, 'Permission denied'),
            [('/r/a.csv', 'a.csv', b'a' * 10),
             ('/r/b.csv', 'b.csv', b'b' * 10)])
        self.assertIsNone(escaped, repr(escaped))
        errors = [e for e in events if e['event'] == 'error']
        self.assertEqual([e['filename'] for e in errors], ['a.csv', 'b.csv'])
        self.assertEqual(errors[0].get('code'), 'publish_failed')
        # 逐文件失败仍走完两个文件并出 done（一只都没成功 ⇒ file_count 0）
        self.assertEqual(events[-1]['event'], 'done', events[-1])
        self.assertEqual(events[-1]['file_count'], 0)
        self.assertEqual(self._parts_on_disk(), [])
        self.assertEqual(DataFile.objects.count(), 0)


class FetchMediaFileRegistryTests(_PublishFixture):
    """非 SSE 落盘（``staging.fetch_media_file``）：part 传输期间在册、收尾即出册。

    这条生产者只在 ``fetch_media_file`` 里注册；注销交给发布/丢弃原语。没有它，
    「进程在传输中被杀」的非 SSE 路径就没有人收那只 part。
    """

    def setUp(self):
        super().setUp()
        active_temp.discard_all()
        self.addCleanup(active_temp.discard_all)

    def test_part_is_registered_during_transfer_then_cleared(self):
        seen = []

        class RecordingSftp:
            def get(self, remote, local):
                seen.append(active_temp.snapshot())
                with open(local, 'wb') as fh:
                    fh.write(b'a,b\n1,2\n')

        final = self._single_path()
        os.makedirs(os.path.dirname(final))

        fetch_media_file(RecordingSftp(), '/r/a.csv', final, 'unit fetch')

        part_key = os.path.normcase(os.path.abspath(final + dl.PART_SUFFIX))
        self.assertEqual(frozenset({part_key}), seen[0], '传输期间 part 必须在册')
        self.assertEqual(frozenset(), active_temp.snapshot(), '发布成功后必须出册')
        self.assertTrue(os.path.isfile(final))

    def test_failed_transfer_clears_registry(self):
        class BrokenSftp:
            def get(self, remote, local):
                raise OSError('connection reset by peer')

        final = self._single_path()
        os.makedirs(os.path.dirname(final))

        with self.assertRaises(OSError):
            fetch_media_file(BrokenSftp(), '/r/a.csv', final, 'unit fetch')

        self.assertEqual(frozenset(), active_temp.snapshot(), '失败丢弃后必须出册')
        self.assertFalse(os.path.exists(final + dl.PART_SUFFIX))


class PublishPrimitiveContractTests(_PublishFixture):
    """``_publish_part`` 的返回值契约：成功 None，失败返回异常且 part 已清。"""

    def test_returns_none_on_success(self):
        final = self._single_path()
        os.makedirs(os.path.dirname(final))
        part = final + dl.PART_SUFFIX
        with open(part, 'wb') as fh:
            fh.write(b'a,b\n1,2\n')
        self.assertIsNone(dl._publish_part(part, final, 'unit publish'))
        self.assertTrue(os.path.isfile(final))
        self.assertFalse(os.path.exists(part))

    def test_returns_exception_and_discards_part(self):
        final = self._single_path()
        os.makedirs(os.path.dirname(final))
        part = final + dl.PART_SUFFIX
        with open(part, 'wb') as fh:
            fh.write(b'a,b\n1,2\n')
        injected = PermissionError(13, 'Permission denied')
        with mock.patch('os.replace', side_effect=replace_raising(injected)):
            outcome = dl._publish_part(part, final, 'unit publish')
        self.assertIs(outcome, injected)
        self.assertFalse(os.path.exists(part))
        self.assertFalse(os.path.exists(final))

    def test_discards_part_even_when_os_replace_is_not_the_guard(self):
        """media_guard 自身报错（非 os.replace）同样不许把 part 漏下去。"""
        final = self._single_path()
        os.makedirs(os.path.dirname(final))
        part = final + dl.PART_SUFFIX
        with open(part, 'wb') as fh:
            fh.write(b'x')
        # R6③：patch 消费模块的绑定（downloads 是 from-import 出来的独立绑定，
        # patch 来源模块不生效）。
        with mock.patch.object(
                dl, 'publish_media_part', side_effect=OSError('guard blew up')):
            outcome = dl._publish_part(part, final, 'unit publish')
        self.assertIsInstance(outcome, OSError)
        self.assertFalse(os.path.exists(part))
