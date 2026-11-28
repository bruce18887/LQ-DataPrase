"""media 备份命令（OPS-02）：全量 media、排除 temp、轮转、dry-run。

runner: ``manage.py test test.backend.test_backup_media``
"""

import io
import shutil
import tarfile
import tempfile
from pathlib import Path

from django.core.management import call_command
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
        self.assertIn('sha256=', out)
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

    def test_dry_run_creates_nothing(self):
        out = self._run(dry_run=True)
        self.assertIn('dry-run', out)
        self.assertEqual(self._archives(), [])

    def test_backup_media_is_an_offline_command(self):
        from apps.jobs.apps import _is_offline_command
        self.assertTrue(_is_offline_command(['manage.py', 'backup_media']))
