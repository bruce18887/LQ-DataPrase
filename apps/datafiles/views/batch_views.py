"""Batch directory management views."""

import logging
import os

from django.db import transaction
from rest_framework import status
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.common.errors import error_response
from apps.datafiles.combination_service import (
    ensure_batch_combination,
    managed_tags_for,
    remove_empty_batch_combination,
)
from apps.datafiles.models import DataCombination, DataFile
from apps.datafiles.serializers import DataFileSerializer
from apps.datafiles.services import evict_parse_cache_for_paths
from apps.datafiles.utils import extract_data_date, extract_stage, resolve_file_path
# 共享存储配额（spec 2026-12-08 §5，T6）：批次导入不新拷字节（目录已在盘上），
# 但它是「上传数据」的注册入口，与上传共用同一道 413 闸。
from apps.personal.quota import quota_exceeded_response

from ._helpers import (
    _is_data_csv,
    _safe_batch_dir,
    _user_upload_dir,
    parse_file_meta,
)
from .import_coordinator import import_or_refresh_file, import_owner_lock, import_path_lock
from .import_options import parse_import_options
from .media_publish import remove_media_dir

logger = logging.getLogger(__name__)

# 每批明细封顶（2026-11-01 拍板）：超出部分不进响应，`files_truncated` 报省略条数。
BATCH_FILES_LIMIT = 500


class BatchDirListView(APIView):
    """List batch directories on disk that may or may not have DataFile records."""
    permission_classes = [IsAuthenticated]

    def get(self, request):
        batch_base = _user_upload_dir(request.user, 'batch')
        if not os.path.isdir(batch_base):
            return Response([])

        # Get all batch_names that already have DataFile records. Keys are
        # stripped: import/ensure store normalized names, while a legacy row may
        # still carry padding — both sides must group under the same key.
        registered = {
            (name or '').strip()
            for name in DataFile.objects.filter(
                owner=request.user, file_type='batch'
            ).values_list('batch_name', flat=True)
        }

        # One batch-combination map per owner (no per-directory N+1). Keyed by
        # the stored ``batch_name`` — the stripped physical dir name the import
        # flow wrote — and looked up with the same stripped key as the file
        # grouping below, so both levels agree on which batch a combo owns.
        batch_combos = {
            combo.batch_name.strip(): combo
            for combo in DataCombination.objects.filter(
                owner=request.user, kind='batch')
        }

        # Get registered file paths per batch for partial-import detection.
        # Normalize separators: SFTP folder downloads historically stored
        # mixed-separator paths (``...\batch\dir\sub/file.csv``) while os.walk
        # below yields all-OS-separator paths — without normpath the set diff
        # never matches and a fully-imported batch shows as "unregistered".
        registered_files = {}
        # Per-batch DataFile rows for the frontend's "已导入批次" list, so the
        # batch grouping no longer depends on the paginated /files/ page (which
        # dropped older batches once newer files filled page 1).
        batch_file_rows = {}
        for df in DataFile.objects.filter(
            owner=request.user, file_type='batch',
        ).order_by('-created_at', '-id').values(
            'id', 'filename', 'tags', 'batch_name', 'sub_batch', 'file_path',
            'format_type', 'row_count', 'col_count', 'program_name',
            'file_size', 'product_code', 'status', 'created_at',
            'combination_id', 'combination__name', 'combination__kind',
            'batch_no',
        ):
            df_key = (df['batch_name'] or '').strip()
            registered_files.setdefault(df_key, set()).add(
                os.path.normpath(resolve_file_path(df['file_path']))
            )
            batch_file_rows.setdefault(df_key, []).append({
                'id': df['id'],
                'filename': df['filename'],
                'tags': df['tags'] or [],
                'format_type': df['format_type'],
                'row_count': df['row_count'],
                'col_count': df['col_count'],
                'program_name': df['program_name'],
                'file_size': df['file_size'],
                'product_code': df['product_code'],
                'file_type': 'batch',
                'batch_name': df_key,
                'sub_batch': df['sub_batch'] or '',
                'combination_id': df['combination_id'],
                'combination_name': df['combination__name'] or '',
                'combination_kind': df['combination__kind'],
                'batch_no': df['batch_no'] or '',
                'managed_tags': managed_tags_for(
                    df['combination__name'], df['batch_no'] or '',
                    df['combination__kind'] or ''),
                'status': df['status'],
                'stage': extract_stage(df['filename'], df['program_name']),
                'data_date': extract_data_date(df['filename']),
                'created_at': df['created_at'].isoformat() if df['created_at'] else '',
            })

        result = []
        for entry in os.scandir(batch_base):
            if not entry.is_dir():
                continue
            dir_name = entry.name
            # DB keys are the stripped batch names written by the import/combine
            # flows (`normalize_batch_name`), so every lookup below uses the same
            # stripped key. Raw ``name``/``path`` still drive the display and the
            # disk scan; a legacy padded physical dir therefore lists as
            # registered instead of a phantom unregistered duplicate.
            batch_key = dir_name.strip()
            # Count CSV files and total size
            file_count = 0
            total_size = 0
            disk_paths = set()
            preview = []  # (filename, size) 预览，未导入目录导入前确认用
            for root, _dirs, files in os.walk(entry.path):
                for f in files:
                    if not _is_data_csv(f):
                        continue
                    fp = os.path.join(root, f)
                    disk_paths.add(os.path.normpath(fp))
                    file_count += 1
                    try:
                        size = os.path.getsize(fp)
                        total_size += size
                    except OSError:
                        size = 0
                    preview.append((f, size))
            # Skip directories with no CSV files
            if file_count == 0:
                continue
            # 预览列表最多 200 条（防止超大目录挤爆响应），数量以 file_count 为准
            preview.sort(key=lambda item: (item[0].lower(), item[1]))
            preview_files = [
                {'name': name, 'size': size} for name, size in preview[:200]
            ]
            # Check registration: fully registered when all disk files are in DB
            batch_registered_paths = registered_files.get(batch_key, set())
            unregistered_count = len(disk_paths - batch_registered_paths)
            is_fully_registered = batch_key in registered and unregistered_count == 0
            all_files = batch_file_rows.get(batch_key, [])
            files = all_files[:BATCH_FILES_LIMIT]
            combo = batch_combos.get(batch_key)
            result.append({
                'name': dir_name,
                'path': entry.path,
                'file_count': file_count,
                'total_size': total_size,
                'registered': is_fully_registered,
                'combination_id': combo.id if combo else None,
                'combination_name': combo.name if combo else '',
                'combination_kind': 'batch' if combo else None,
                'files': files,
                # 被省略的条数（0 = 全量）；前端计数用 len(files) + files_truncated
                'files_truncated': len(all_files) - len(files),
                'preview_files': preview_files,
            })

        # Sort: unregistered first, then by name
        result.sort(key=lambda x: (x['registered'], x['name']))
        return Response(result)


class BatchDirImportView(APIView):
    """Import all files from a batch directory into DataFile records."""
    permission_classes = [IsAuthenticated]

    def post(self, request):
        dir_name = request.data.get('dir_name')
        if not dir_name:
            return error_response('param_required', 'dir_name is required')
        if isinstance(dir_name, str):
            dir_name = dir_name.strip()
        combination, batch_no, manual_tags, options_error = parse_import_options(
            request, allow_combination=False)
        if options_error is not None:
            return options_error

        batch_base = _user_upload_dir(request.user, 'batch')
        # dir_name arrives in the request body, so it is not constrained by the
        # URL converter: without this guard ``../../<other-user>`` walked and
        # registered another user's CSVs as the caller's own.
        dir_path = _safe_batch_dir(batch_base, dir_name)
        if dir_path is None:
            return error_response('invalid_name_chars', 'dir_name 包含非法字符')
        if not os.path.isdir(dir_path):
            return error_response(
                'batch_dir_not_found', f'目录 "{dir_name}" 不存在', 404)

        # 共享存储配额（spec §5）：目录/参数校验之后、注册循环之前。
        resp = quota_exceeded_response(request.user)
        if resp:
            return resp

        created = []
        failed_paths = []
        # Owner lock serializes imports for the same user; the directory lock
        # narrows it to this batch. Parsing stays outside each short DB transaction.
        with import_owner_lock(request.user), import_path_lock(request.user, dir_path):
            # Create/reuse the batch combination under the owner lock, before
            # the loop: the same stripped dir_name feeds dir validation, each
            # row's batch_name and this key, and two concurrent imports of the
            # same batch must not race the INSERT.
            try:
                combination = ensure_batch_combination(request.user, dir_name)
            except ValueError as exc:
                return error_response('validation_error', str(exc))
            for root, _dirs, files in os.walk(dir_path):
                for f in files:
                    if not _is_data_csv(f):
                        continue
                    fp = os.path.join(root, f)
                    rel_path = os.path.relpath(root, dir_path)
                    sub_batch = rel_path if rel_path != '.' else ''
                    try:
                        df = import_or_refresh_file(
                            request.user, fp, 'batch', dir_name, sub_batch,
                            parsed=parse_file_meta(fp), combination=combination,
                            batch_no_override=batch_no, tags=manual_tags,
                        )
                        if df is None:
                            failed_paths.append(fp)
                        elif getattr(df, '_import_created', False):
                            created.append(df)
                    except Exception:
                        logger.warning(
                            'BatchDirImportView: failed to register %s', fp,
                            exc_info=True,
                        )
                        failed_paths.append(fp)

        if failed_paths:
            return error_response(
                'batch_import_incomplete', '部分文件注册失败', 409,
                failed_paths=failed_paths,
            )
        return Response(
            DataFileSerializer(created, many=True).data,
            status=status.HTTP_201_CREATED,
        )


class BatchDirDeleteView(APIView):
    """Delete a batch directory from disk and its DataFile records."""
    permission_classes = [IsAuthenticated]

    def delete(self, request, dir_name):
        batch_base = _user_upload_dir(request.user, 'batch')
        # A bare ``..`` segment passes the ``<str:>`` converter and used to make
        # the rmtree below delete the whole per-user upload root (batch + single).
        # ``_safe_batch_dir`` strips the path segment; the row/combo keys must be
        # stripped the same way, or a padded name leaves every row behind while
        # rmtree still wipes the directory (``deleted_files: 0`` + gone files).
        batch_name = dir_name.strip()
        dir_path = _safe_batch_dir(batch_base, dir_name)
        if dir_path is None:
            return error_response('invalid_name_chars', 'dir_name 包含非法字符')
        if not os.path.isdir(dir_path):
            return error_response(
                'batch_dir_not_found', f'目录 "{dir_name}" 不存在', 404)

        # Use transaction to ensure consistency
        rows = DataFile.objects.filter(
            owner=request.user, file_type='batch', batch_name=batch_name
        )
        # The batch combination belongs to this directory: delete it inside the
        # same transaction as the rows, so a failure cannot leave a combo whose
        # batch rows are already gone. Resolved first only for the response flag.
        combination = DataCombination.objects.filter(
            owner=request.user, kind='batch', batch_name=batch_name).first()
        # 先按**同一个 filter** 取一遍路径：行删掉就拿不到 file_path 了，
        # 而淘汰要的正是这些行解析出来的绝对路径（缓存键的第一元）。
        # 同一档残留：`values_list` 那一遍之后才匹配上的行会被 `rows.delete()` 删掉（它重新
        # SELECT 一遍），却没人替它淘汰 —— 后果与理由见 `file_views.py` 的 `bulk_delete`
        # 注释，本处与下面的子批删除（SubBatchDeleteView）同形，两处都刻意不防。
        touched_paths = [resolve_file_path(p)
                         for p in rows.values_list('file_path', flat=True)]
        with transaction.atomic():
            deleted_count, _ = rows.delete()
            if combination is not None:
                combination.delete()

        # Delete directory from disk (outside transaction to avoid long locks;
        # OPS-6: rmtree itself runs inside media_guard so a backup can never
        # catch the batch directory half-deleted).
        remove_media_dir(dir_path, context='batch dir delete')
        evict_parse_cache_for_paths(touched_paths)

        return Response({
            'status': 'ok',
            'deleted_files': deleted_count,
            'dir_name': dir_name,
            'deleted_combination': combination is not None,
        })


class SubBatchDeleteView(APIView):
    """Delete a sub-batch (subdirectory) from a batch directory."""
    permission_classes = [IsAuthenticated]

    def delete(self, request, batch_name, sub_batch_name):
        batch_base = _user_upload_dir(request.user, 'batch')
        # Same strip asymmetry as BatchDirDeleteView: ``_safe_batch_dir`` strips
        # the path segments, so the row/combo keys must be stripped too.
        batch_name = batch_name.strip()
        sub_batch_name = sub_batch_name.strip()
        # ``..`` as sub_batch_name resolves to batch_dir itself, which the
        # rmtree below would then delete wholesale.
        batch_dir = _safe_batch_dir(batch_base, batch_name)
        if batch_dir is None:
            return error_response('invalid_name_chars', 'batch_name 包含非法字符')
        sub_batch_dir = _safe_batch_dir(batch_dir, sub_batch_name)
        if sub_batch_dir is None:
            return error_response('invalid_name_chars', 'sub_batch_name 包含非法字符')

        if not os.path.isdir(batch_dir):
            return error_response(
                'batch_dir_not_found', f'批次目录 "{batch_name}" 不存在', 404)

        if not os.path.isdir(sub_batch_dir):
            return error_response(
                'sub_batch_dir_not_found', f'子批次目录 "{sub_batch_name}" 不存在', 404)

        # Use transaction to ensure consistency
        rows = DataFile.objects.filter(
            owner=request.user,
            file_type='batch',
            batch_name=batch_name,
            sub_batch=sub_batch_name,
        )
        # 同上：淘汰集合来自**这个 filter 命中的那些行**，不是 rmtree 的那个目录
        # （目录路径与入库路径可能因 realpath 不同写法而对不上键）。
        touched_paths = [resolve_file_path(p)
                         for p in rows.values_list('file_path', flat=True)]
        with transaction.atomic():
            deleted_count, _ = rows.delete()
            deleted_combination = remove_empty_batch_combination(
                request.user, batch_name)

        # Delete sub-batch directory from disk (OPS-6: guarded rmtree, 同批删)
        remove_media_dir(sub_batch_dir, context='sub-batch dir delete')
        evict_parse_cache_for_paths(touched_paths)

        return Response({
            'status': 'ok',
            'deleted_files': deleted_count,
            'batch_name': batch_name,
            'sub_batch_name': sub_batch_name,
            'deleted_combination': deleted_combination,
        })
