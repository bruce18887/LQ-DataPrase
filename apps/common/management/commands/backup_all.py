"""同代备份单一入口（OPS-6，风险 D14「backup_db + backup_media 出自不同时间点」）。

    python manage.py backup_all                     # 两件套+media 备到 <BASE_DIR>/backups
    python manage.py backup_all --dest D:\\bak      # 与两条子命令共用 dest

在一把 ``media_guard(timeout=600)`` 里依次跑 ``backup_db`` → ``backup_media``，
再写 ``backup-all-latest.json``：DB 快照与 media 归档出自**同一个持锁世代**，
期间没有任何发布/删除/移动能插进两者之间。两条子命令自身也取同一把锁
（同线程重入，见 apps/common/media_coordinator.py），单独运行时的互斥语义不变。

**对 DATA-9 的依赖（如实报告，不静默造字段）**：manifest 的
``db_snapshot``/``db_manifest_sha256`` 首选 ``backup-db-latest.json``——该文件由
DATA-9（docs/superpowers/plans/2026-11-30-1.0-data-integrity-remediation.md
Task DATA-9 Step 3）落地，**今天的 backup_db 还写不出它**。DATA-9 之前本命令按
「调用 backup_db 前后各扫一遍 dest 的 ``lqdp-*``」取得唯一新增快照名，并把
``db_manifest_sha256`` 落成 ``null`` + ``db_manifest_source='filesystem-diff'``，
让缺口在 manifest 里可见、可 grep，而不是凭空哈希一个不存在的 manifest.json。
DATA-9 落地后本命令自动切到 latest.json 分支，无需改动。

锁内只碰文件系统与 SQLite **只读快照**（VACUUM INTO，WAL 下不取写锁）——
media 段内开写事务会构成 ABBA 死锁，见 media_coordinator 规则 2。
"""

import json
import os
from datetime import datetime, timezone
from pathlib import Path

from django.conf import settings
from django.core.management import call_command
from django.core.management.base import BaseCommand, CommandError

from apps.common import backup
from apps.common.management.commands.backup_media import BACKUP_LOCK_TIMEOUT
from apps.common.media_coordinator import MediaLockTimeout, media_guard

MANIFEST_NAME = 'backup-all-latest.json'


def _db_artifact_names(dest: Path):
    """dest 里当前属于 backup_db 产物的名字（平铺 sqlite3 与 DATA-9 目录同形）。"""
    return {p.name for p in dest.glob(backup.BACKUP_PREFIX + '*')
            if not p.name.endswith('.tmp') and '.staging' not in p.name}


def build_manifest(dest: Path, db_before: set, db_after: set,
                   db_latest: dict | None) -> dict:
    """把两条子命令的产物名绑成一个世代（拆成纯函数便于单测）。"""
    created_at = datetime.now(timezone.utc).isoformat()
    media_latest_path = dest / 'backup-media-latest.json'
    if not media_latest_path.is_file():
        raise CommandError(
            'backup_media 未产出 backup-media-latest.json，无法建立同代 manifest')
    media_latest = json.loads(
        media_latest_path.read_text(encoding='utf-8'))

    if db_latest is not None:
        db_snapshot = db_latest['snapshot_name']
        db_manifest_sha256 = db_latest.get('manifest_sha256')
        db_source = 'backup-db-latest.json'
    else:
        # DATA-9 之前 backup_db 没有 latest.json：锁内前后差集应恰有一个新快照。
        added = sorted(db_after - db_before)
        if len(added) != 1:
            raise CommandError(
                f'无法确定本轮 DB 快照（新增 {len(added)} 个：{added}）——'
                '请检查 backup_db 是否被并发运行，或等 DATA-9 的 '
                'backup-db-latest.json 落地')
        db_snapshot = added[0]
        db_manifest_sha256 = None
        db_source = 'filesystem-diff (pending DATA-9)'

    return {
        'generation': created_at,
        'db_snapshot': db_snapshot,
        'db_manifest_sha256': db_manifest_sha256,
        'db_manifest_source': db_source,
        'media_archive': media_latest['archive_name'],
        'media_archive_sha256': media_latest['archive_sha256'],
        'created_at': created_at,
    }


class Command(BaseCommand):
    help = ('在同一把 media 协调锁里跑 backup_db + backup_media，'
            '并写 backup-all-latest.json 把两个产物绑成同一代')

    def add_arguments(self, parser):
        parser.add_argument('--dest', default=None,
                            help='备份目录，默认 <BASE_DIR>/backups（必须是本地盘）')
        parser.add_argument('--keep-db', default=None,
                            help='传给 backup_db 的 --keep（默认走其自身优先级）')
        parser.add_argument('--keep-media', default=None,
                            help='传给 backup_media 的 --keep（默认走其自身优先级）')

    def handle(self, *args, **options):
        dest = Path(options['dest'] or (Path(settings.BASE_DIR) / 'backups'))
        try:
            dest.mkdir(parents=True, exist_ok=True)
        except OSError as exc:
            raise CommandError(f'备份目录创建失败（{dest}）：{exc}')

        try:
            with media_guard(timeout=BACKUP_LOCK_TIMEOUT, context='backup_all'):
                self._run(dest, options)
        except MediaLockTimeout as exc:
            raise CommandError(
                f'media 协调锁等待超时（{exc.timeout:.0f}s，写入/另一轮备份占用中）：'
                f'{exc.lock_path}')

    def _run(self, dest: Path, options):
        out = self.stdout
        db_before = _db_artifact_names(dest)
        db_kwargs = {'dest': str(dest)}
        if options['keep_db']:
            db_kwargs['keep'] = options['keep_db']
        call_command('backup_db', **db_kwargs, stdout=out)

        db_latest_path = dest / 'backup-db-latest.json'
        db_latest = (json.loads(db_latest_path.read_text(encoding='utf-8'))
                     if db_latest_path.is_file() else None)

        media_kwargs = {'dest': str(dest)}
        if options['keep_media']:
            media_kwargs['keep'] = options['keep_media']
        call_command('backup_media', **media_kwargs, stdout=out)

        manifest = build_manifest(dest, db_before, _db_artifact_names(dest),
                                  db_latest)
        target = dest / MANIFEST_NAME
        tmp = target.with_name(target.name + '.tmp')
        tmp.write_text(json.dumps(manifest, indent=2, ensure_ascii=False),
                       encoding='utf-8')
        os.replace(tmp, target)

        if manifest['db_manifest_sha256'] is None:
            self.stdout.write(self.style.WARNING(
                '[backup_all] db_manifest_sha256=null：backup_db 尚无 '
                'backup-db-latest.json（DATA-9 落地后自动补齐）'))
        self.stdout.write(self.style.SUCCESS(
            f'[backup_all] 同代备份完成 generation={manifest["generation"]} '
            f'db={manifest["db_snapshot"]} media={manifest["media_archive"]}'))
