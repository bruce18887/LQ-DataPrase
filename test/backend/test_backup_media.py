"""media 备份命令（OPS-02）：全量 media、排除 temp、轮转、dry-run。

runner: ``manage.py test test.backend.test_backup_media``
"""

import hashlib
import io
import os
import re
import shutil
import tarfile
import tempfile
from pathlib import Path
from unittest import mock

from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import SimpleTestCase, override_settings


class BackupMediaTests(SimpleTestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix='backup-media-')
        self.addCleanup(shutil.rmtree, self.root, True)
        self.media = Path(self.root) / 'media'
        (self.media / 'data').mkdir(parents=True)
        (self.media / 'jobs' / '1').mkdir(parents=True)
        (self.media / 'temp').mkdir(parents=True)
        (self.media / 'data' / 'a.csv').write_text('a', encoding='utf-8')
        (self.media / 'jobs' / '1' / 'x.xlsx').write_bytes(b'x')
        (self.media / 'temp' / 'scratch.bin').write_bytes(b's')
        self.dest = Path(self.root) / 'backups'
        override = override_settings(
            MEDIA_ROOT=str(self.media), BASE_DIR=self.root)
        override.enable()
        self.addCleanup(override.disable)

    def _run(self, **kwargs):
        out = io.StringIO()
        call_command('backup_media', dest=str(self.dest), stdout=out, **kwargs)
        return out.getvalue()

    def _archives(self):
        return sorted(self.dest.glob('media-*.tar.gz'))

    def test_archive_contains_media_but_not_temp(self):
        out = self._run()
        archives = self._archives()
        self.assertEqual(len(archives), 1)
        digests = re.findall(r'sha256=([0-9a-f]{64})', out)
        self.assertEqual(len(digests), 1)
        self.assertEqual(
            digests[0], hashlib.sha256(archives[0].read_bytes()).hexdigest())
        with tarfile.open(archives[0], 'r:gz') as tar:
            names = set(tar.getnames())
        self.assertIn('media/data/a.csv', names)
        self.assertIn('media/jobs/1/x.xlsx', names)
        self.assertFalse(any('temp/scratch.bin' in n for n in names))

    def test_rotation_keeps_the_newest_archives(self):
        self.dest.mkdir(parents=True)
        for stamp in ('20260101000000', '20260102000000'):
            (self.dest / f'media-{stamp}.tar.gz').write_bytes(b'old')
        self._run(keep='1')
        archives = [p.name for p in self._archives()]
        self.assertEqual(len(archives), 1)
        self.assertGreater(archives[0], 'media-20260102000000.tar.gz')

    def test_rotation_leaves_foreign_files_alone(self):
        """只轮转自己命名的 media-*.tar.gz，不碰 backup_db 的产物与手工归档。"""
        self.dest.mkdir(parents=True)
        (self.dest / 'lqdp-db.sqlite3').write_bytes(b'db')
        (self.dest / 'manual-20260101000000.tar.gz').write_bytes(b'manual')
        (self.dest / 'media-20260101000000.tar.gz').write_bytes(b'old')
        self._run(keep='1')
        self.assertTrue((self.dest / 'lqdp-db.sqlite3').is_file())
        self.assertTrue((self.dest / 'manual-20260101000000.tar.gz').is_file())
        archives = [p.name for p in self._archives()]
        self.assertEqual(len(archives), 1)
        self.assertNotEqual(archives[0], 'media-20260101000000.tar.gz')

    def test_dry_run_creates_nothing(self):
        out = self._run(dry_run=True)
        self.assertIn('dry-run', out)
        self.assertEqual(self._archives(), [])

    def test_dry_run_does_not_rotate(self):
        self.dest.mkdir(parents=True)
        for stamp in ('20260101000000', '20260102000000'):
            (self.dest / f'media-{stamp}.tar.gz').write_bytes(b'old')
        out = self._run(dry_run=True, keep='1')
        self.assertIn('dry-run', out)
        self.assertEqual(
            {p.name for p in self._archives()},
            {'media-20260101000000.tar.gz', 'media-20260102000000.tar.gz'})

    def test_non_numeric_keep_is_a_command_error(self):
        with self.assertRaisesMessage(CommandError, '--keep 需要正整数：seven'):
            self._run(keep='seven')
        with mock.patch.dict(os.environ, {'LQDP_BACKUP_MEDIA_KEEP': 'seven'}):
            with self.assertRaisesMessage(CommandError, '--keep 需要正整数：seven'):
                self._run()
        self.assertEqual(self._archives(), [])

    def test_keep_zero_still_keeps_one_archive(self):
        self.dest.mkdir(parents=True)
        (self.dest / 'media-20260101000000.tar.gz').write_bytes(b'old')
        self._run(keep='0')
        archives = [p.name for p in self._archives()]
        self.assertEqual(len(archives), 1)
        self.assertNotEqual(archives[0], 'media-20260101000000.tar.gz')

    def test_a_failed_archive_leaves_nothing_behind(self):
        """半成品不进备份链：失败后 dest 里没有 media-*.tar.gz、也没有 .tmp 残留。"""
        with mock.patch('apps.common.management.commands.backup_media._sha256',
                        side_effect=OSError('disk full')):
            with self.assertRaises(CommandError):
                self._run()
        self.assertEqual(list(self.dest.glob('media-*.tar.gz')), [])
        self.assertEqual(list(self.dest.glob('*.tmp')), [])

    def test_rotation_spares_the_current_archive(self):
        """未来时间戳的旧档不能把本轮新档挤掉（否则随后 stat 直接炸）。"""
        self.dest.mkdir(parents=True)
        future = self.dest / 'media-29990101000000.tar.gz'
        future.write_bytes(b'future')
        os.utime(future, (1_000_000_000, 1_000_000_000))
        out = self._run(keep='1')
        self.assertFalse(future.exists())
        archives = self._archives()
        self.assertEqual(len(archives), 1)
        self.assertIn(f'[backup_media] {archives[0]}', out)

    def test_rotation_orders_by_mtime_not_by_name(self):
        """保留顺序看 mtime：名字排在后面但更旧的那份先删。"""
        self.dest.mkdir(parents=True)
        future = self.dest / 'media-29990101000000.tar.gz'
        future.write_bytes(b'future')
        os.utime(future, (1_000_000_000, 1_000_000_000))
        newer = self.dest / 'media-20250101000000.tar.gz'
        newer.write_bytes(b'newer')
        os.utime(newer, (1_500_000_000, 1_500_000_000))
        self._run(keep='2')
        self.assertFalse(future.exists())
        self.assertTrue(newer.is_file())
        self.assertEqual(len(self._archives()), 2)

    def test_same_second_rerun_does_not_overwrite(self):
        with mock.patch('apps.common.management.commands.backup_media._stamp',
                        return_value='20260101000000'):
            self._run()
            self._run()
        archives = self._archives()
        self.assertEqual([p.name for p in archives],
                         ['media-20260101000000-1.tar.gz',
                          'media-20260101000000.tar.gz'])
        for archive in archives:
            with tarfile.open(archive, 'r:gz') as tar:
                self.assertIn('media/data/a.csv', tar.getnames())

    def test_backup_media_is_an_offline_command(self):
        from apps.jobs.apps import _is_offline_command
        self.assertTrue(_is_offline_command(['manage.py', 'backup_media']))
