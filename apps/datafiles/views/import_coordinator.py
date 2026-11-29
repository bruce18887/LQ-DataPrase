"""Cross-process import coordination and transactional path registration."""

import hashlib
import os
import time
from contextlib import contextmanager, nullcontext

from django.conf import settings
from django.db import transaction
from django.utils import timezone

from apps.datafiles.combination_service import resolve_batch_no
from apps.datafiles.models import DataFile
from apps.datafiles.serializers import normalize_tags
from apps.datafiles.utils import resolve_file_path


def import_path_key(file_path):
    """Canonical OS-aware key for matching disk and stored import paths."""
    return os.path.normcase(os.path.normpath(resolve_file_path(file_path)))


def import_lock_key(owner, target_path):
    """Stable owner + normalized target key, shared by file and batch imports."""
    target = os.path.normcase(os.path.normpath(target_path))
    digest = hashlib.sha256(f'{owner.pk}\0{target}'.encode('utf-8')).hexdigest()
    lock_dir = os.path.join(settings.MEDIA_ROOT, '.import-locks', str(owner.pk))
    os.makedirs(lock_dir, exist_ok=True)
    return os.path.join(lock_dir, digest + '.lock')


@contextmanager
def import_path_lock(owner, target_path):
    """Serialize an import target across threads and processes.

    Lock files deliberately persist: unlinking a locked file creates inode races
    where two waiters can hold locks on different files for the same target.
    """
    with open(import_lock_key(owner, target_path), 'a+b') as lock_file:
        lock_file.seek(0, os.SEEK_END)
        if lock_file.tell() == 0:
            lock_file.write(b'0')
            lock_file.flush()
        lock_file.seek(0)
        while True:
            try:
                msvcrt.locking(lock_file.fileno(), msvcrt.LK_NBLCK, 1)
                break
            except OSError:
                time.sleep(0.02)
        try:
            yield
        finally:
            lock_file.seek(0)
            msvcrt.locking(lock_file.fileno(), msvcrt.LK_UNLCK, 1)


# Keep platform primitives separate so each OS imports only its own module.
if os.name == 'nt':
    import msvcrt
else:
    import fcntl

    @contextmanager
    def import_path_lock(owner, target_path):
        with open(import_lock_key(owner, target_path), 'a+b') as lock_file:
            fcntl.flock(lock_file.fileno(), fcntl.LOCK_EX)
            try:
                yield
            finally:
                fcntl.flock(lock_file.fileno(), fcntl.LOCK_UN)


@contextmanager
def import_owner_lock(owner):
    """Serialize all import writes for one owner (SQLite has a single writer)."""
    with import_path_lock(owner, os.path.join(settings.MEDIA_ROOT, '.owner-import')):
        yield


def register_import_row(user, file_path, file_type='single', batch_name='',
                        sub_batch='', source_mtime=None, parsed=None,
                        combination=None, batch_no_override='', tags=None):
    """Parse outside the lock, then register one row under the owner lock."""
    from ._helpers import parse_file_meta, _register_file

    if parsed is None:
        parsed = parse_file_meta(file_path)
    with import_owner_lock(user):
        with transaction.atomic():
            return _register_file(
                user, file_path, file_type, batch_name, sub_batch,
                source_mtime=source_mtime, parsed=parsed, combination=combination,
                batch_no_override=batch_no_override, tags=tags,
            )


def find_existing_import_row(owner, file_path, file_type, batch_name='', for_update=False):
    """Find an owner/type/batch row with the same normalized disk path."""
    target = import_path_key(file_path)
    rows = DataFile.objects.filter(
        owner=owner, file_type=file_type, batch_name=batch_name,
    )
    if for_update:
        rows = rows.select_for_update()
    return next((row for row in rows if import_path_key(row.file_path) == target), None)


def _refresh_in_transaction(row, combination, batch_no_override, tags, parsed):
    """Refresh a freshly re-read row using conditional updates, never stale save."""
    updates = {}
    if combination is not None and row.combination_id != combination.id:
        updates['combination_id'] = combination.id
    # 批次号只属于批次语境：单文件刷新不解析、不回填 LotID。
    if row.file_type == 'batch':
        resolved = resolve_batch_no(batch_no_override, parsed[2])
        if (batch_no_override or (resolved and not row.batch_no)) and row.batch_no != resolved:
            updates['batch_no'] = resolved
    if tags:
        existing = {str(tag).strip().lower() for tag in (row.tags or [])}
        merged = list(row.tags or [])
        for tag in normalize_tags(tags):
            if tag.lower() not in existing:
                merged.append(tag)
                existing.add(tag.lower())
        if merged != row.tags:
            updates['tags'] = normalize_tags(merged)
    # 同路径重传/批次重导意味着磁盘内容已变：解析结果必须跟着刷新，否则
    # 行数、列数与表头计数会一直停在首次导入值（旧实现只更新组合/批次号/标签，
    # 且「没有其它变化就 return」的短路会把这些更新整段挡掉）。
    # 只刷新计数三列：整份 parser metadata（units/mins/maxs，宽表上千列）不落库，
    # 与创建路径 `_register_file` 的形状保持一致（它同样只把 metadata 写进解析缓存）。
    #
    # `format_type` 是**解析分派键**：读侧按 `datafile.format_type` 选 parser
    # （`services` 的解析缓存包装 → `get_parser`），不刷新就会用旧格式的
    # 列集合去解一份换了格式的文件。Unknown 的口径与创建路径对齐：不写 'Unknown'
    # （那会让读侧 `get_parser` 抛），回落到旧值；但行必须标红 —— 解不开的内容
    # 已经不该显示 ready。`program_name` 同理是内容属性，新解析拿不到就留旧值。
    format_type = parsed[0]
    refreshed = {
        'format_type': format_type if format_type != 'Unknown' else row.format_type,
        'status': 'ready' if format_type != 'Unknown' else 'error',
        'program_name': parsed[5] or row.program_name,
    }
    df = parsed[1]
    if df is not None:
        refreshed.update({
            'row_count': int(df.shape[0]),
            'col_count': int(df.shape[1]),
            'declared_row_count': (parsed[2] or {}).get('declared_total'),
        })
    if any(getattr(row, field) != value for field, value in refreshed.items()):
        updates.update(refreshed)
    if not updates:
        return row
    updates['updated_at'] = timezone.now()
    count = DataFile.objects.filter(pk=row.pk, owner=row.owner_id).update(**updates)
    if count != 1:
        return None
    row.refresh_from_db()
    return row


def refresh_existing_import_row(row, combination, batch_no_override, tags, parsed):
    """Re-read by owner/pk in a short transaction; deleted rows are skipped."""
    with transaction.atomic():
        current = DataFile.objects.select_for_update().filter(
            pk=row.pk, owner_id=row.owner_id,
        ).first()
        if current is None:
            return False
        return _refresh_in_transaction(
            current, combination, batch_no_override, tags, parsed,
        ) is not None


def import_or_refresh_file(user, file_path, file_type='single', batch_name='',
                           sub_batch='', source_mtime=None, parsed=None,
                           combination=None, batch_no_override='', tags=None,
                           register_file=None, lock_target=True):
    """Parse outside a transaction, then lock/re-read/create one normalized path."""
    from ._helpers import parse_file_meta, _register_file

    register_file = register_file or _register_file
    if parsed is None:
        parsed = parse_file_meta(file_path)
    with import_path_lock(user, file_path) if lock_target else nullcontext():
        with transaction.atomic():
            existing = find_existing_import_row(
                user, file_path, file_type, batch_name, for_update=True,
            )
            if existing is not None:
                refreshed = _refresh_in_transaction(
                    existing, combination, batch_no_override, tags, parsed,
                )
                if refreshed is not None:
                    refreshed._import_created = False
                return refreshed
            created = register_file(
                user, file_path, file_type, batch_name, sub_batch,
                source_mtime=source_mtime, parsed=parsed, combination=combination,
                batch_no_override=batch_no_override, tags=tags,
            )
            created._import_created = True
            return created
