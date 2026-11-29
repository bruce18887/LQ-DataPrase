"""SFTP 目录下载的本地路径围栏（SEC-01）。

远端目录名/条目名不可信：``listdir_attr()`` 的 ``attr.filename`` 由服务端给定，
包含 ``..``、绝对路径、Windows 盘符或反斜杠时，旧实现会把它拼进本地路径并
``makedirs``/``open``，可写出本次下载目录。

runner: ``manage.py test apps.sftp.tests_download_fence``
"""

import os
import shutil
import stat
import tempfile
import unittest

from django.conf import settings
from django.contrib.auth import get_user_model
from django.test import SimpleTestCase, TestCase, override_settings

from apps.sftp import downloads as dl

User = get_user_model()


class RemoteNameFenceTests(SimpleTestCase):
    def test_rejects_traversal_absolute_drive_and_separators(self):
        bad = [
            '', '.', '..', '../evil.csv', 'a/../../evil.csv',
            '/etc/passwd', '\\evil.csv', 'C:evil.csv', 'C:\\evil.csv',
            'a\\b.csv', 'a/b.csv', '..\\evil.csv', 'sub/..\\evil.csv',
            '//server/share/a.csv', '\\\\server\\share\\a.csv',
            'nul\x00byte.csv',
        ]
        for name in bad:
            self.assertFalse(dl.is_safe_rel_name(name), repr(name))

    def test_accepts_normal_components(self):
        for name in ['a.csv', 'FT1-1.csv', '中文.csv', 'a..b.csv', '...']:
            self.assertTrue(dl.is_safe_rel_name(name), repr(name))


class SafeLocalPathTests(SimpleTestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix='sftp-fence-')
        self.addCleanup(shutil.rmtree, self.root, True)

    def test_returns_path_inside_root(self):
        p = dl.safe_local_file_path(self.root, 'sub/a.csv')
        self.assertIsNotNone(p)
        self.assertEqual(
            os.path.realpath(p),
            os.path.realpath(os.path.join(self.root, 'sub', 'a.csv')))
        self.assertTrue(
            os.path.realpath(p).startswith(os.path.realpath(self.root) + os.sep))

    def test_rejects_unsafe_paths_without_creating_anything(self):
        before = set(os.listdir(self.root))
        for rel in ['../evil.csv', 'sub/../../evil.csv', '/abs.csv',
                    'C:\\evil.csv', 'a\\b.csv', '..\\evil.csv', '']:
            self.assertIsNone(dl.safe_local_file_path(self.root, rel), rel)
        self.assertEqual(set(os.listdir(self.root)), before)

    def test_rejects_symlink_escape(self):
        outside = tempfile.mkdtemp(prefix='sftp-outside-')
        self.addCleanup(shutil.rmtree, outside, True)
        link = os.path.join(self.root, 'link')
        try:
            os.symlink(outside, link, target_is_directory=True)
        except (OSError, NotImplementedError):
            self.skipTest('symlink unavailable')
        self.assertIsNone(dl.safe_local_file_path(self.root, 'link/evil.csv'))

    def test_rejects_paths_that_resolve_to_the_root_itself(self):
        if os.name != 'nt':
            self.skipTest('Windows 才会把尾部点/空格折叠到目录自身')
        # 严格位于目录「内」：命中目录本体也算非法（否则 open(root, 'wb')
        # 会拿目录当文件路径）。
        self.assertIsNone(dl.safe_local_file_path(self.root, '...'))
        self.assertIsNone(dl.safe_local_file_path(self.root, '.. '))


class DownloadDirFenceTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(username='fence_user', password='pw')
        self.tmp = tempfile.mkdtemp(prefix='sftp-dl-fence-')
        self.addCleanup(shutil.rmtree, self.tmp, True)
        override = override_settings(MEDIA_ROOT=os.path.join(self.tmp, 'media'))
        override.enable()
        self.addCleanup(override.disable)
        self.local_dir = os.path.join(
            self.tmp, 'media', 'data', self.user.username, 'batch', 'bat')
        os.makedirs(self.local_dir)

    def _fl(self, entries):
        return [(remote, rel, len(data), 0) for remote, rel, data in entries]

    def test_malicious_entries_are_rejected_and_never_written(self):
        from apps.sftp.tests_download_dir import FakeSftp
        files = {
            '/r/ok.csv': b'a,b\n1,2\n',
            # 合法嵌套样本：围栏不能把正常的子目录一起误伤
            '/r/sub/nested.csv': b'a,b\n1,2\n',
            '/r/bad.csv': b'evil',
        }
        fl = self._fl([
            ('/r/ok.csv', 'ok.csv', files['/r/ok.csv']),
            ('/r/sub/nested.csv', 'sub/nested.csv', files['/r/sub/nested.csv']),
            ('/r/bad.csv', '../evil.csv', files['/r/bad.csv']),
            ('/r/bad.csv', 'C:\\evil.csv', files['/r/bad.csv']),
            ('/r/bad.csv', 'a\\b.csv', files['/r/bad.csv']),
            ('/r/bad.csv', 'sub/../../evil.csv', files['/r/bad.csv']),
        ])
        events = list(dl.download_dir_events(
            FakeSftp(files), self.user, fl, self.local_dir, 'bat', 600))

        errors = [e for e in events if e['event'] == 'error']
        self.assertEqual(len(errors), 4)
        done = events[-1]
        self.assertEqual(done['event'], 'done')
        self.assertEqual(done['file_count'], 2)
        self.assertTrue(os.path.isfile(os.path.join(self.local_dir, 'ok.csv')))
        self.assertTrue(os.path.isfile(
            os.path.join(self.local_dir, 'sub', 'nested.csv')))
        # 旧实现里 '../evil.csv' 与 'sub/../../evil.csv' 的落点都是
        # local_dir 的上一级（批次目录），必须按真实落点断言。
        escape = os.path.realpath(
            os.path.join(self.local_dir, '..', 'evil.csv'))
        self.assertFalse(os.path.exists(escape), escape)
        # walk 根提到 self.tmp：local_dir 之外的任何落盘都会被抓到。
        # 唯一豁免是导入锁目录——``register_import_row`` 的正常基础设施写盘
        # （``MEDIA_ROOT/.import-locks/<owner>/<digest>.lock``），不是下载产物。
        real_local = os.path.realpath(self.local_dir) + os.sep
        lock_root = os.path.join(
            os.path.realpath(settings.MEDIA_ROOT), '.import-locks') + os.sep
        for root, _dirs, names in os.walk(self.tmp):
            for name in names:
                real = os.path.realpath(os.path.join(root, name))
                self.assertTrue(
                    real.startswith(real_local) or real.startswith(lock_root),
                    real)


class CollectFilesFenceTests(SimpleTestCase):
    class _Attr:
        def __init__(self, filename, mode=stat.S_IFREG | 0o644):
            self.filename = filename
            self.st_mode = mode
            self.st_size = 1
            self.st_mtime = 0

    class _ListingSftp:
        def __init__(self, tree):
            self.tree = tree
            self.calls = []

        def listdir_attr(self, path):
            self.calls.append(path)
            return self.tree.get(path, [])

    def test_collect_skips_unsafe_names(self):
        sftp = self._ListingSftp({
            '/r': [
                self._Attr('ok.csv'),
                self._Attr('..'),
                self._Attr('/abs.csv'),
                self._Attr('a\\b.csv'),
                self._Attr('dir', stat.S_IFDIR | 0o755),
            ],
            '/r/dir': [self._Attr('inner.csv')],
        })
        out = []
        dl.collect_files(sftp, '/r', out, '', True)
        self.assertEqual([rel for _, rel, _, _ in out], ['ok.csv', 'dir/inner.csv'])

    def test_depth_is_capped(self):
        tree = {}
        for i in range(40):
            tree[f'/d{i}'] = [
                self._Attr(f'd{i + 1}', stat.S_IFDIR | 0o755)]
        sftp = self._ListingSftp(tree)
        out = []
        dl.collect_files(sftp, '/d0', out, '', True)
        self.assertEqual(out, [])
        self.assertLessEqual(len(sftp.calls), dl.MAX_REMOTE_DEPTH + 1)
