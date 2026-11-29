"""备份 MEDIA_ROOT（浏览器上传、SFTP 取回、作业产物）为 tar.gz。

    python manage.py backup_media                     # 备到 <BASE_DIR>/backups
    python manage.py backup_media --dest /srv/bak --keep 7
    python manage.py backup_media --dry-run           # 只打印目标路径

保留份数优先级：``--keep`` > ``LQDP_BACKUP_MEDIA_KEEP`` > 7。
只轮转本命令命名的 ``media-*.tar.gz``，不碰 ``backup_db`` 的三件套。
``media/temp/`` 是导出中间物，排除；``media/data/`` 与 ``media/jobs/`` 全量入包。

归档先写同目录 ``<名>.tmp``、校验后 ``os.replace`` 定稿，失败清 tmp：中途失败留下的
半成品能正常 ``tarfile.open``（``TarFile.__exit__`` 仍会写 EOF 块），按名字轮转又永远
认不出它坏了，于是坏档会一直占 ``keep`` 槽位——与 ``backup.vacuum_into`` 同一条纪律。
"""

import hashlib
import os
import tarfile
from datetime import datetime, timezone
from pathlib import Path

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError


DEFAULT_KEEP = 7


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open('rb') as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b''):
            digest.update(chunk)
    return digest.hexdigest()


def _stamp() -> str:
    return datetime.now(timezone.utc).strftime('%Y%m%d%H%M%S')


def _resolve_keep(raw) -> int:
    """把 ``--keep`` / ``LQDP_BACKUP_MEDIA_KEEP`` 解析成 >=1 的整数。

    坏值报 ``CommandError`` 而不是回落默认：运维敲错时静默按默认份数保留比一句人话
    更意外。``0``/负数按 1 处理——绝不删到一份不剩（含刚写的那一份）。
    """
    try:
        keep = int(raw)
    except (TypeError, ValueError):
        raise CommandError(f'--keep 需要正整数：{raw}')
    return max(1, keep)


def _next_archive_path(dest: Path, stamp: str) -> Path:
    """给这一轮挑一个没被占用的名字：同一秒的第二次运行让位（``-1``/``-2``…）。

    直接写同名文件 = 静默吃掉上一份备份，而「以为有两份其实只有一份」是备份最坏的
    失败（同 ``backup.next_snapshot_path`` 的判据）。让出来的名字仍匹配轮转 glob。
    """
    candidate = dest / f'media-{stamp}.tar.gz'
    suffix = 0
    while candidate.exists():
        suffix += 1
        candidate = dest / f'media-{stamp}-{suffix}.tar.gz'
    return candidate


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
        keep = _resolve_keep(options['keep'] or os.environ.get(
            'LQDP_BACKUP_MEDIA_KEEP', DEFAULT_KEEP))
        stamp = _stamp()

        if options['dry_run']:
            self.stdout.write(
                f'[backup_media] dry-run: {dest / f"media-{stamp}.tar.gz"}')
            return
        try:
            dest.mkdir(parents=True, exist_ok=True)
        except OSError as exc:
            raise CommandError(f'备份目录创建失败（{dest}）：{exc}')

        archive = _next_archive_path(dest, stamp)
        tmp = archive.with_name(archive.name + '.tmp')

        def _filter(info):
            parts = Path(info.name).parts
            if len(parts) >= 2 and parts[1] == 'temp':
                return None
            return info

        try:
            with tarfile.open(tmp, 'w:gz') as tar:
                tar.add(str(media), arcname='media', filter=_filter)
            digest = _sha256(tmp)
            os.replace(tmp, archive)
        except (OSError, tarfile.TarError) as exc:
            try:
                tmp.unlink(missing_ok=True)
            except OSError:
                pass
            raise CommandError(f'media 备份失败（上一份备份保持不动）：{exc}')

        candidates = [p for p in dest.glob('media-*.tar.gz')
                      if p != archive and p.is_file()]
        candidates.sort(key=lambda p: (p.stat().st_mtime, p.name))
        deleted = []
        for old in candidates[:max(0, len(candidates) + 1 - keep)]:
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
