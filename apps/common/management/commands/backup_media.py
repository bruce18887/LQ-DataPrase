"""备份 MEDIA_ROOT（浏览器上传、SFTP 取回、作业产物）为 tar.gz。

    python manage.py backup_media                     # 备到 <BASE_DIR>/backups
    python manage.py backup_media --dest /srv/bak --keep 7
    python manage.py backup_media --dry-run           # 只打印目标路径

保留份数优先级：``--keep`` > ``LQDP_BACKUP_MEDIA_KEEP`` > 7。
只轮转本命令命名的 ``media-*.tar.gz``，不碰 ``backup_db`` 的三件套。
``media/temp/`` 是导出中间物，排除；``media/data/`` 与 ``media/jobs/`` 全量入包。
"""

import hashlib
import os
import tarfile
from datetime import datetime, timezone
from pathlib import Path

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open('rb') as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b''):
            digest.update(chunk)
    return digest.hexdigest()


class Command(BaseCommand):
    help = '把 MEDIA_ROOT 打包为 tar.gz（排除 temp/），并轮转保留份数'

    def add_arguments(self, parser):
        parser.add_argument('--dest', default=None,
                            help='备份目录，默认 <BASE_DIR>/backups（必须是本地盘）')
        parser.add_argument('--keep', default=None,
                            help='保留最近几份，默认 7（或 LQDP_BACKUP_MEDIA_KEEP）')
        parser.add_argument('--dry-run', action='store_true',
                            help='只打印目标路径，不写文件、不轮转')

    def handle(self, *args, **options):
        media = Path(settings.MEDIA_ROOT)
        if not media.is_dir():
            raise CommandError(f'MEDIA_ROOT 不存在或不是目录：{media}')
        dest = Path(options['dest'] or (Path(settings.BASE_DIR) / 'backups'))
        keep = max(1, int(options['keep'] or os.environ.get(
            'LQDP_BACKUP_MEDIA_KEEP', '7')))
        stamp = datetime.now(timezone.utc).strftime('%Y%m%d%H%M%S')
        archive = dest / f'media-{stamp}.tar.gz'

        if options['dry_run']:
            self.stdout.write(f'[backup_media] dry-run: {archive}')
            return
        try:
            dest.mkdir(parents=True, exist_ok=True)
        except OSError as exc:
            raise CommandError(f'备份目录创建失败（{dest}）：{exc}')

        def _filter(info):
            parts = Path(info.name).parts
            if len(parts) >= 2 and parts[1] == 'temp':
                return None
            return info

        try:
            with tarfile.open(archive, 'w:gz') as tar:
                tar.add(str(media), arcname='media', filter=_filter)
            digest = _sha256(archive)
        except (OSError, tarfile.TarError) as exc:
            raise CommandError(f'media 备份失败（上一份备份保持不动）：{exc}')

        deleted = []
        for old in sorted(dest.glob('media-*.tar.gz'))[:-keep]:
            try:
                old.unlink()
                deleted.append(old)
            except OSError as exc:
                raise CommandError(f'轮转删除失败（{old}）：{exc}')

        self.stdout.write(self.style.SUCCESS(
            f'[backup_media] {archive}（{archive.stat().st_size // 1024} KB）'
            f' sha256={digest}'))
        self.stdout.write(f'[backup_media] 保留最近 {keep} 份，本次删除 {len(deleted)} 份')
        for old in deleted:
            self.stdout.write(f'[backup_media]   删 {old.name}')
