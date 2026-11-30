"""Cross-process import coordination and transactional path registration."""

import hashlib
import os
import threading
import time
from contextlib import contextmanager, nullcontext

from django.conf import settings
from django.db import transaction
from django.utils import timezone

from apps.datafiles.combination_service import resolve_batch_no
from apps.datafiles.models import DataFile
from apps.datafiles.serializers import normalize_tags
from apps.datafiles.utils import resolve_file_path

# ``import_owner_lock`` 的线程内重入状态（按 owner.pk 记已持有的锁）。
_owner_lock_local = threading.local()


class RegistrationLostError(RuntimeError):
    """守卫找到既有行、但刷新时那行已不在 —— 调用方必须当成注册失败。"""


class DuplicateImportRowError(RuntimeError):
    """同一路径已存在另一行：注册被拒绝，本次写入随事务回滚。"""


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
    """Serialize all import writes for one owner (SQLite has a single writer).

    同线程重入是免费的（写法对齐 ``apps.common.media_coordinator.media_guard``）：
    ``import_path_lock`` 落到 ``msvcrt.locking`` / ``flock``，两者都**按 fd**
    生效，同一线程对同一目标再开一个 fd 会永远排队 —— 2026-11-30 实测嵌套
    ``import_owner_lock`` 直接把跑测试的进程挂死（不是报错）。``register_import_row``
    现在自己取这把锁，而外层调用点（上传 / ZIP / 目录导入）本来就持锁，
    没有重入就会当场死锁。按 owner 分键：换账号仍然真去取自己的锁。
    """
    held = getattr(_owner_lock_local, 'owners', None)
    if held is None:
        held = set()
        _owner_lock_local.owners = held
    key = owner.pk
    if key in held:
        yield
        return
    held.add(key)
    try:
        with import_path_lock(owner, os.path.join(settings.MEDIA_ROOT, '.owner-import')):
            yield
    finally:
        held.discard(key)


def register_import_row(user, file_path, file_type='single', batch_name='',
                        sub_batch='', source_mtime=None, parsed=None,
                        combination=None, batch_no_override='', tags=None):
    """登记（或刷新）``file_path`` 的一行 —— 所有非上传入口的共用出口。

    SFTP 单文件/目录下载、修复中心孤儿导入与上传 / ZIP / 目录导入走**同一条**
    幂等守卫（:func:`import_or_refresh_file`）。语义是**刷新**而不是 no-op：
    同一 ``import_path_key`` 已有行 ⇒ 只 UPDATE 计数/格式列并回既有行
    （``_import_created=False``）；没有 ⇒ 建一行（``_import_created=True``）。
    返回值恒为非 ``None``：既有行在刷新前被删掉这种竞态改成抛错，因为调用方
    （``datafile.id`` / ``datafile.file_size``）没有 None 分支。

    锁在本函数内部取：现存六个调用点（``apps/sftp/downloads.py`` ×2、
    ``apps/sftp/views.py`` ×4、``apps/datafiles/views/browse_views.py`` ×1）
    一个都不持导入锁 —— 计划正文「owner 锁由调用方持有」那句对这些入口不成立，
    照它写 ``lock_target=False`` 会让登记完全无锁，竞态只会更坏。解析留在锁外
    （持锁段只有一个短事务，与 OPS-6 的 media 锁纪律同形）。
    """
    from ._helpers import parse_file_meta

    if parsed is None:
        parsed = parse_file_meta(file_path)
    with import_owner_lock(user):
        with import_path_lock(user, file_path):
            row = import_or_refresh_file(
                user, file_path, file_type, batch_name, sub_batch,
                source_mtime=source_mtime, parsed=parsed, combination=combination,
                batch_no_override=batch_no_override, tags=tags, lock_target=False,
            )
    if row is None:
        raise RegistrationLostError(
            f'登记未落地（既有行在刷新前被删除）：{file_path}')
    return row


def _assert_one_row_per_stored_path(owner, row):
    """同一个入库路径串只能有一行：以库里的实际行数兜底。

    ``find_existing_import_row`` 是「先读后写」，两条写者可以读到同一个空集。
    owner + 目标路径那两把文件锁把这段窗关掉了，但**锁只在所有人都会取它时
    才成立**（新增入口、绕过守卫的旧代码）。所以建完之后在同一个事务里回读
    一次：真出现第二行就抛 ⇒ ``transaction.atomic()`` 回滚这次 create，
    宁可注册失败也不留两行指向同一个物理文件（DATA-5 的删除保护正是冲着
    那种行来的）。

    判据用**入库串相等**（``store_file_path`` 已经 normpath + 相对化，是
    机器无关的规范形），不是 ``import_path_key``：后者含 ``os.path.normcase``，
    在 Windows 上会把大小写不同、在 POSIX 上确实是两只的合法文件误判成重复。
    大小写层的重复仍由前置的 ``import_path_key`` 扫描负责（顺序场景）。
    """
    duplicate = DataFile.objects.filter(
        owner=owner, file_type=row.file_type,
        batch_name=row.batch_name, file_path=row.file_path,
    ).exclude(pk=row.pk).values_list('pk', flat=True).first()
    if duplicate is not None:
        raise DuplicateImportRowError(
            f'同路径重复注册被拒：{row.file_path!r} 已有行 {duplicate}，'
            f'本次 {row.pk} 已回滚')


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
            _assert_one_row_per_stored_path(user, created)
            created._import_created = True
            return created
