"""Private helper functions for datafiles views."""

import logging
import os
import re
import shutil
import tempfile
import time
import zipfile

from django.conf import settings
from django.db import transaction
from django.utils import timezone

from apps.common import active_temp
from apps.common.exceptions import UnsafeUsernameError
from apps.common.media_coordinator import media_guard
from apps.common.usernames import is_safe_username
from apps.datafiles.combination_service import (
    ensure_batch_combination,
    normalize_batch_name,
    resolve_batch_no,
)
from apps.datafiles.models import DataFile, ParseHistory
from apps.datafiles.parsers import BaseATEParser, get_parser
from apps.datafiles.serializers import normalize_tags
from apps.datafiles.services import put_cached_parsed_file
from apps.datafiles.utils import extract_product_code, resolve_file_path, store_file_path
from .import_coordinator import import_owner_lock, import_path_key, import_path_lock
from .media_publish import discard_media_part

logger = logging.getLogger(__name__)


# Windows-illegal + path-separator + control characters. Mirrors the blacklist
# already used by ``CombineFilesView.post`` (``combine_views.py``) and
# ``_zip_base_name`` below, so every name that becomes a directory goes
# through the same character rule.
_UNSAFE_NAME_CHARS = re.compile(r'[<>:"/\\|?*\x00-\x1f]')


def _safe_batch_dir(base, name):
    """Resolve ``name`` under ``base``, refusing anything that escapes it.

    Returns the resolved absolute path, or ``None`` when ``name`` is not a
    safe single path segment or resolves outside ``base``.

    ``BatchDirDeleteView`` / ``SubBatchDeleteView`` feed the result straight
    into ``shutil.rmtree``, and ``BatchDirImportView`` takes ``dir_name`` from
    the *request body* — where no ``<str:>`` URL converter strips slashes. A
    bare ``..`` therefore used to resolve to the parent (wiping the whole
    upload root, batch and single dirs alike), and ``../../<other-user>`` on
    the import path walked another user's tree and registered their CSVs as
    the caller's own. Same guard shape as ``_safe_extract_zip`` (Zip-Slip).
    """
    if not isinstance(name, str):
        return None
    name = name.strip()
    if not name or name in ('.', '..'):
        return None
    if _UNSAFE_NAME_CHARS.search(name):
        return None
    try:
        real_base = os.path.realpath(base)
        target = os.path.realpath(os.path.join(base, name))
        # Reject the base itself: rmtree(base) would delete every batch.
        if target == real_base:
            return None
        if os.path.commonpath([real_base, target]) != real_base:
            return None
    except (OSError, ValueError):
        return None  # different drive / unreadable → treat as outside
    return target


def _is_summary_csv(filename):
    """Return True for tester summary/aggregate dumps (``Sum_093518.csv``).

    These files sit alongside the per-unit test data in a lot directory but
    parse to zero data rows — they carry no test-program name and pollute the
    dashboard's "latest ready file" pick. We never register or count them as
    batch data. Single-file uploads/downloads are unaffected (an explicit
    user action), so this predicate is only consulted on batch flows.
    """
    return os.path.basename(filename).lower().startswith('sum_')


def _is_data_csv(filename):
    """A CSV that holds real ATE data (i.e. a non-summary ``.csv``)."""
    return filename.lower().endswith('.csv') and not _is_summary_csv(filename)


def parse_file_meta(file_path):
    """解析文件，返回 (format_type, df, metadata, row_count, col_count, program_name)。

    纯计算、不碰数据库——调用方可以在事务外先跑它，再进短事务落库。
    解析失败不抛异常（与 _register_file 既有语义一致）：返回 'Unknown' 与 0/''。
    """
    format_type = 'Unknown'
    program_name = ''
    row_count, col_count = 0, 0
    df, metadata = None, None

    try:
        with open(file_path, 'r', encoding='utf-8', errors='ignore') as f:
            head = f.read(4096)
        format_type = BaseATEParser.identify_format(head)
        if format_type != 'Unknown':
            parser = get_parser(format_type)
            df, metadata = parser.parse(file_path)
            if df is not None:
                row_count = df.shape[0]
                col_count = df.shape[1]
                program_name = metadata.get('program_name', '')
    except Exception:
        logger.warning(
            '_register_file: parse failed for %s, recording as error',
            file_path, exc_info=True,
        )

    return format_type, df, metadata, row_count, col_count, program_name


def _stage_single_upload(uploaded_file, file_path):
    """把上传体写进最终名旁边的 temp 并解析，返回 ``(temp_path, parsed)``。

    OPS-6：staging 写与解析都在 media 锁外（大文件解析要数秒）。DATA-2 起本函数
    **只暂存不发布**：让最终名「一步到位」的那次 ``os.replace``，连同它的 ``.bak-*``
    补偿与回滚，一起交给 ``upload_publish.publish_staged_upload``（本文件已贴 600 行
    闸）。temp 的所有权随返回值交给调用方。
    暂存件一落盘就登记进 ``active_temp``（进程强杀时关停/启动清扫的兜底面）；
    正常出册收敛在调用方用的发布/丢弃原语，本函数的异常分支在这里自行注销。
    调用方（``FileUploadView``）已持 owner/path 导入锁，media 只做最内层，
    锁序见 ``apps/common/media_coordinator.py``。
    """
    fd, temp_path = tempfile.mkstemp(
        prefix='.upload-', suffix='.tmp', dir=os.path.dirname(file_path),
    )
    os.close(fd)
    active_temp.register(temp_path)
    try:
        with open(temp_path, 'wb') as dest:
            for chunk in uploaded_file.chunks():
                dest.write(chunk)
        return temp_path, parse_file_meta(temp_path)
    except BaseException:
        if os.path.exists(temp_path):
            os.unlink(temp_path)
        active_temp.unregister(temp_path)
        raise


def _register_file(user, file_path, file_type='single', batch_name='', sub_batch='',
                   source_mtime=None, parsed=None, combination=None,
                   batch_no_override='', tags=None):
    """Parse a file and create DataFile + ParseHistory records.

    source_mtime: optional aware datetime of the original source file's
    modification time. When None for archive-extracted/disk files, the
    on-disk mtime is used; for direct uploads it stays None unless provided.
    sub_batch: optional sub-batch name (subdirectory name within the batch).
    parsed: 可选的 parse_file_meta() 结果。批量导入在事务外先解析好再传进来，
    避免全量解析期间持有 SQLite 全局写锁；为 None 时自行解析（单文件上传路径）。
    combination/batch_no_override/tags 均为可选，保持 SFTP 等既有调用兼容。
    """
    filename = os.path.basename(file_path)
    file_size = os.path.getsize(file_path)

    if parsed is None:
        parsed = parse_file_meta(file_path)
    format_type, df, metadata, row_count, col_count, program_name = parsed

    # 相对化存储：MEDIA_ROOT 之下存相对路径，数据目录迁移时无需重写 DB。
    stored_path = store_file_path(file_path)

    datafile = DataFile.objects.create(
        owner=user,
        filename=filename,
        file_path=stored_path,
        file_size=file_size,
        format_type=format_type if format_type != 'Unknown' else 'CTA8290D',
        file_type=file_type,
        batch_name=batch_name,
        sub_batch=sub_batch,
        row_count=row_count,
        col_count=col_count,
        # 表头声明的数据行数（CTA/STS 的 Total 行）；无该行或解析失败时为空。
        declared_row_count=(metadata or {}).get('declared_total'),
        program_name=program_name,
        # Prefer the CSV test-program name (PTS/PGS/PDS) over filename regex
        # for product_code: the same product always reuses the same program,
        # while data filenames may carry unrelated prefixes.
        product_code=extract_product_code(filename, program_name),
        source_mtime=source_mtime,
        combination=combination,
        # 批次号只属于批次语境：单文件恒为空（LotID 仅在批次导入时落库）。
        batch_no=(
            resolve_batch_no(batch_no_override, metadata)
            if file_type == 'batch' else ''
        ),
        tags=normalize_tags(tags or []),
        status='ready' if format_type != 'Unknown' else 'error',
    )

    # 上传这次已经解析过一次，把结果写透进缓存：否则用户首次打开该文件会
    # 再解析一遍。必须在 create 之后调用——此时 file_path 已是入库后的
    # 相对路径，resolve_file_path 解析出的绝对路径才与后续读侧完全一致。
    # fmt 用 datafile.format_type（而非局部 format_type），与读侧返回值同源。
    put_cached_parsed_file(datafile.id, user.pk, datafile, df, metadata,
                           datafile.format_type)

    ParseHistory.objects.create(
        user=user,
        datafile=datafile,
        filename=filename,
        filepath=stored_path,
        format_type=datafile.format_type,
        rows=row_count,
        cols=col_count,
    )

    return datafile


def _merge_tags(existing, incoming):
    merged = list(existing or [])
    seen = {str(tag).lower() for tag in merged}
    for tag in normalize_tags(incoming or []):
        if tag.lower() not in seen:
            merged.append(tag)
            seen.add(tag.lower())
    return normalize_tags(merged)


def _refresh_existing_import_row(row, combination, batch_no_override, tags, parsed):
    """Refresh an existing import row only if it still exists for this owner."""
    from .import_coordinator import refresh_existing_import_row
    return refresh_existing_import_row(
        row, combination, batch_no_override, tags, parsed,
    )


def _user_upload_dir(user, file_type='single'):
    """Return per-user upload directory: media/data/<username>/<file_type>/

    The directory is named after the user's login name (not the numeric id) so
    that paths are stable across id changes and human-readable in shell
    listings.  Usernames that cannot be a single directory name (``''`` /
    ``'.'`` / ``'..'`` / separators) are rejected by ``is_safe_username``;
    raising ``UnsafeUsernameError`` keeps that failure a 400, not a 500.
    """
    if user is None:
        raise ValueError('_user_upload_dir requires a user instance')
    if not is_safe_username(user.username):
        raise UnsafeUsernameError()
    path = os.path.join(settings.MEDIA_ROOT, 'data', str(user.username), file_type)
    os.makedirs(path, exist_ok=True)
    return path


def _parse_last_modified(value):
    """Parse a browser-provided last_modified epoch-ms value into a datetime.

    Returns an aware datetime, or None if the value is absent/invalid.
    """
    if value in (None, ''):
        return None
    try:
        seconds = float(value) / 1000.0
        return timezone.make_aware(
            timezone.datetime.fromtimestamp(seconds),
            timezone.get_current_timezone(),
        )
    except (TypeError, ValueError, OverflowError, OSError):
        return None


def _delete_datafile_file_only(datafile):
    """Remove only the file backing a DataFile — never the batch directory.

    This is the single-file delete path for BOTH single and batch rows (the
    historical ``_delete_datafile_on_disk`` rmtree'd the whole batch dir for
    batch rows, which would mistakenly wipe non-duplicate files sharing the
    same batch). Whole-batch deletion goes through ``BatchDirDeleteView``
    (``/batch-dirs/<name>/``) which owns the rmtree semantics. Empty parent
    directories are cleaned upward, stopping at MEDIA_ROOT; ``_user_upload_dir``
    recreates its own dirs on demand, so this is safe.

    OPS-6：删除与向上摘空整段在 ``media_guard`` 里跑（见
    ``media_publish.remove_media_files``），备份因此拍不到「删一半」的树。
    调用方**不得**在开着的 ``transaction.atomic()`` 里调本函数（IMMEDIATE 写锁 +
    等 media = 把全库写者钉进排队）；``_delete_duplicate_files`` 已按
    「先删文件再开短事务删行」重排。跨文件的半程状态由一致性检查收敛。

    Returns the ``resolve_file_path`` result **only when this call really
    unlinked the file**, otherwise ``None`` (file already gone, or ``os.remove``
    raised and the ``OSError`` was swallowed). Callers feed that value straight
    into ``evict_parse_cache_for_paths`` instead of re-deriving the path
    themselves: the eviction set is then "what was actually deleted" and never
    claims a deletion that did not happen. ``None`` is dropped by that
    function's ``if p`` filter, and not evicting it is safe for the same reason
    argument ② there gives — with no file on disk ``_disk_mtime_ns`` reads 0,
    so no read can rebuild the stale key any more.
    """
    from .media_publish import remove_media_files
    file_path = resolve_file_path(datafile.file_path)
    unlinked = remove_media_files([file_path])
    return unlinked[0] if unlinked else None


def _remove_empty_dirs_up_to(start_dir, root):
    """Best-effort remove empty dirs from ``start_dir`` upward (root exclusive).

    Used after moving files out of a batch (uncombine): the sub-batch dir, and
    the batch dir itself when emptied, are removed so an emptied batch
    disappears from the batch listing instead of lingering as a husk.
    """
    parent = os.path.normpath(start_dir)
    root_n = os.path.normpath(root)
    while parent and parent != root_n:
        try:
            if os.path.isdir(parent) and not os.listdir(parent):
                os.rmdir(parent)
            else:
                break
        except OSError:
            break
        parent = os.path.dirname(parent)


def _validated_move_ids(raw):
    """Return the id list shared by combine/uncombine, or None when invalid."""
    ids = raw or []
    if not isinstance(ids, list) or not ids or not all(
        isinstance(i, int) and not isinstance(i, bool) for i in ids
    ):
        return None
    return ids


def _plan_file_moves(files, target_dir, action):
    """Plan moves into ``target_dir`` without touching any file.

    Returns ``[(df, src, target, new_filename, src_dirname), ...]``. Missing
    files and unsafe names are skipped. A collision with the disk or with an
    earlier plan gets a ``_<ts>_<pk>`` suffix; ``action`` only shapes the log
    message so combine/uncombine keep their existing warnings.
    """
    plans = []
    used_targets = set()
    for df in files:
        src = resolve_file_path(df.file_path)
        if not os.path.exists(src):
            continue
        safe_name = os.path.basename(df.filename)
        if not safe_name or _UNSAFE_NAME_CHARS.search(safe_name):
            logger.warning(
                '%s: skipping df id=%s with unsafe filename %r',
                action, df.pk, df.filename,
            )
            continue
        target = os.path.join(target_dir, safe_name)
        while target in used_targets or os.path.exists(target):
            ts = int(time.time())
            name, ext = os.path.splitext(safe_name)
            safe_name = f'{name}_{ts}_{df.pk}{ext}'
            target = os.path.join(target_dir, safe_name)
        used_targets.add(target)
        plans.append((df, src, target, safe_name, os.path.dirname(src)))
    return plans


def _batch_ctx(file_path, batch_base):
    """Derive (batch_name, sub_batch) for a file under the batch base dir.

    Semantics match ``BatchDirImportView.post``: batch_name is the first path
    segment below ``batch_base``, sub_batch is everything in between (multi-level
    subdirectories joined with os.sep). A file sitting directly in ``batch_base``
    yields an empty batch_name (edge case, tolerated by the UI as "—").
    """
    rel = os.path.relpath(file_path, batch_base)
    parts = rel.split(os.sep)
    batch_name = parts[0] if len(parts) >= 2 else ''
    sub_batch = os.sep.join(parts[1:-1]) if len(parts) >= 3 else ''
    return batch_name, sub_batch


def _zip_base_name(filename):
    """Strip a trailing ``.zip`` (case-insensitive) and clean Windows-illegal
    filename characters so the name is safe as a batch directory name.

    ``.zip`` / ``..zip`` reduce to a bare ``.``/``..``, which must not be used as
    a directory name (it resolves to the batch root itself) — both fall back to
    ``archive`` instead.
    """
    base = re.sub(r'\.zip$', '', filename, flags=re.IGNORECASE)
    base = re.sub(r'[<>:"/\\|?*]', '_', base).strip()
    return 'archive' if base in ('', '.', '..') else base


def _safe_extract_zip(zip_file, dest_dir):
    """Extract a zip archive into ``dest_dir`` with Zip-Slip protection.

    Returns the list of successfully extracted file paths. Archive members
    that would escape ``dest_dir`` (absolute paths, ``..`` segments, drive
    letters) and members that fail to write (bad encoding, IO errors) are
    skipped individually rather than failing the whole archive.

    Every member is copied to ``<target>.part`` and published with
    ``os.replace`` only after a complete copy, so a process killed mid-copy
    leaves a ``.part`` (swept later) instead of a truncated ``.csv`` that the
    orphan scanner could import as real data.

    ``zip_file`` may be a file-like object (e.g. Django's UploadedFile)
    or a path; the archive is streamed, never written to disk first.
    """
    extracted = []
    with zipfile.ZipFile(zip_file) as zf:
        for member in zf.infolist():
            if member.is_dir() or not member.filename:
                continue
            # Normalize separators, strip leading slashes, reject drive letters
            # and any ``..`` path segment (Zip-Slip).
            name = member.filename.replace('\\', '/')
            name = name.lstrip('/')
            if re.match(r'^[a-zA-Z]:', name) or any(seg == '..' for seg in name.split('/')):
                continue
            target = os.path.join(dest_dir, name)
            real_dest = os.path.realpath(dest_dir)
            try:
                if os.path.commonpath([real_dest, os.path.realpath(target)]) != real_dest:
                    continue
            except ValueError:
                continue  # different drive → outside dest_dir
            part = target + '.part'
            try:
                os.makedirs(os.path.dirname(target), exist_ok=True)
                with zf.open(member) as src, open(part, 'wb') as dst:
                    shutil.copyfileobj(src, dst)
                os.replace(part, target)
                extracted.append(target)
            except (OSError, ValueError, RuntimeError):
                # Part-only cleanup: the final name never appears on failure.
                discard_media_part(part)
                continue
    return extracted


def _register_zip_batch(user, zip_file, filename,
                        batch_no_override='', tags=None, failed_paths=None):
    """Serialize ZIP extraction/registration by owner and batch directory."""
    try:
        # Same boundary as BatchDirImportView: every row/ensure/combo key below
        # must be the normalized name, never the raw archive-derived one.
        batch_name = normalize_batch_name(_zip_base_name(filename))
    except ValueError:
        return [], f'压缩包 {filename} 的名称不能作为批次名'
    dest_dir = os.path.join(_user_upload_dir(user, 'batch'), batch_name)
    with import_owner_lock(user), import_path_lock(user, dest_dir):
        return _register_zip_batch_locked(
            user, zip_file, filename, batch_no_override, tags, failed_paths,
        )


def _register_zip_batch_locked(user, zip_file, filename,
                               batch_no_override='', tags=None, failed_paths=None):
    """Extract ``filename``'s zip and register every CSV inside as batch data.

    Returns ``(created, error_message)``:
    - success: ``(list[DataFile], None)`` — CSVs registered under the batch
      named after the zip (minus ``.zip``), sub-batches from zip sub-directories;
    - corrupt archive: ``([], '压缩包 {filename} 已损坏，无法解压')``;
    - no CSV found: ``([], '压缩包 {filename} 内未找到 CSV 数据文件')`` —
      only a freshly-created destination directory is removed, never an
      existing batch directory.

    Mirrors ``BatchDirImportView.post`` registration semantics: already
    registered paths are skipped, ``Sum_*`` summary dumps are ignored, and
    every registered row is linked to the batch combination created/reused
    from the archive-derived batch name (``ensure_batch_combination``).
    """
    batch_name = normalize_batch_name(_zip_base_name(filename))
    dest_dir = os.path.join(_user_upload_dir(user, 'batch'), batch_name)
    dir_existed = os.path.isdir(dest_dir)
    os.makedirs(dest_dir, exist_ok=True)

    try:
        # OPS-6：解压是把最终名文件逐个写进批次目录的「发布」段，整段持 media 锁
        # （外层 owner/path 导入锁已持有，方向合规）；每个 CSV 的解析/登记留在
        # 锁外——持锁时长只覆盖解压 IO，不覆盖逐文件 parse。
        with media_guard(context='zip extract'):
            extracted = _safe_extract_zip(zip_file, dest_dir)
    except zipfile.BadZipFile:
        return [], f'压缩包 {filename} 已损坏，无法解压'

    csv_paths = [p for p in extracted if _is_data_csv(os.path.basename(p))]
    if not csv_paths:
        if not dir_existed:
            with media_guard(context='zip cleanup'):
                shutil.rmtree(dest_dir, ignore_errors=True)
        return [], f'压缩包 {filename} 内未找到 CSV 数据文件'

    from .import_coordinator import import_or_refresh_file
    batch_base = _user_upload_dir(user, 'batch')
    combination = ensure_batch_combination(user, batch_name)
    created = []
    failed_paths = [] if failed_paths is None else failed_paths
    for fp in csv_paths:
        _, sub_batch = _batch_ctx(fp, batch_base)
        try:
            row = import_or_refresh_file(
                user, fp, 'batch', batch_name, sub_batch,
                parsed=parse_file_meta(fp), combination=combination,
                batch_no_override=batch_no_override, tags=tags,
            )
            if row is None:
                failed_paths.append(fp)
            elif getattr(row, '_import_created', False):
                created.append(row)
        except Exception:
            logger.warning(
                '_register_zip_batch: failed to register %s', fp,
                exc_info=True,
            )
            failed_paths.append(fp)
    return created, None


def _resolve_product_code(filename, file_path, program_name):
    """Full product-code extraction chain: DB program_name first, reparse fallback.

    Returns ``(code, refreshed_program_name)``. ``code`` is ``''`` when neither
    source yields a match. ``refreshed_program_name`` is the program name
    recovered by reparsing the file header (``''`` when not reparsed or nothing
    found) — callers may persist it so future fixes start from a warmer cache.
    """
    code = extract_product_code(filename, program_name)
    if code:
        return code, ''
    if not os.path.exists(file_path):
        return '', ''
    # Reparse the file header for its test-program name (mirrors _register_file).
    refreshed = ''
    try:
        with open(file_path, 'r', encoding='utf-8', errors='ignore') as f:
            head = f.read(4096)
        format_type = BaseATEParser.identify_format(head)
        if format_type != 'Unknown':
            df, metadata = get_parser(format_type).parse(file_path)
            if df is not None:
                refreshed = metadata.get('program_name', '')
    except Exception:
        logger.warning(
            '_resolve_product_code: reparse failed for %s', file_path,
            exc_info=True,
        )
    return extract_product_code(filename, refreshed), refreshed


def _scan_orphaned_disk(user):
    """Scan the user's batch dir for disk CSVs with no registered DataFile.

    Returns a sorted list of ``(file_path, batch_name, sub_batch)`` tuples —
    the single source of truth for the "orphaned disk file" set, shared by the
    consistency check's GET (listing) and POST (import / delete) actions so the
    set definition cannot drift.
    """
    batch_base = _user_upload_dir(user, 'batch')
    registered_paths = set(
        os.path.normpath(resolve_file_path(p)) for p in
        DataFile.objects.filter(
            owner=user, file_type='batch'
        ).values_list('file_path', flat=True)
    )
    orphans = []
    if os.path.isdir(batch_base):
        for root, _dirs, files in os.walk(batch_base):
            for f in files:
                if not _is_data_csv(f):
                    continue
                fp = os.path.normpath(os.path.join(root, f))
                if fp in registered_paths:
                    continue
                batch_name, sub_batch = _batch_ctx(fp, batch_base)
                orphans.append((fp, batch_name, sub_batch))
    orphans.sort(key=lambda item: (item[1], item[0]))
    return orphans
