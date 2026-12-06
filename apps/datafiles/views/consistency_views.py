"""Database and disk consistency checks and repairs."""

import logging
import os

from django.db import transaction
from django.utils import timezone
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.permissions import role_can
from apps.common.errors import error_response
from apps.datafiles.combination_service import ensure_batch_combination, normalize_batch_name
from apps.datafiles.models import DataFile
from apps.datafiles.services import evict_parse_cache_for_paths
from apps.datafiles.utils import extract_product_code, resolve_file_path

from ._duplicate_files import InvalidKeepSelection, _delete_duplicate_files, _find_duplicate_groups
from ._helpers import _resolve_product_code, _scan_orphaned_disk, _user_upload_dir
from .import_coordinator import register_import_row
from .media_publish import delete_orphaned_disk_files

logger = logging.getLogger(__name__)


# Consistency-check write actions. Delete is destructive, so it is gated by
# FEATURE_PERMISSIONS['data_delete']; import/fix only add or repair rows and are
# gated by ['data_repair_mutate']. The role sets live in that table, not here.
# GET stays IsAuthenticated: reading the report is not a mutation.
_DELETE_ACTIONS = ('delete_orphaned_db', 'delete_orphaned_disk', 'delete_duplicates')
_MUTATE_ACTIONS = ('import_orphaned_disk', 'fix_product_codes')
_ALL_ACTIONS = _DELETE_ACTIONS + _MUTATE_ACTIONS


class DataConsistencyCheckView(APIView):
    """Check and fix data consistency between database and disk."""
    permission_classes = [IsAuthenticated]

    def get(self, request):
        """Check consistency: orphaned DB records, orphaned disk files,
        files whose product_code could not be extracted at registration,
        and duplicate files (same filename + size)."""
        user = request.user

        # Orphaned DB records: rows of any file_type whose disk file is gone.
        # file_path is dual-format (relative since 2026-08-21, absolute for
        # legacy rows) — must resolve before the existence check, otherwise
        # every relative-path row is falsely reported as orphaned.
        db_files = DataFile.objects.filter(
            owner=user
        ).values_list('id', 'file_path', 'filename', 'batch_name', 'sub_batch', 'file_type')

        orphaned_db = []
        for f_id, f_path, f_name, f_batch, f_sub, f_type in db_files:
            if not os.path.exists(resolve_file_path(f_path)):
                orphaned_db.append({
                    'id': f_id,
                    'filename': f_name,
                    'batch_name': f_batch,
                    'sub_batch': f_sub,
                    'file_type': f_type,
                    'file_path': f_path,
                })

        # Orphaned disk files: CSVs on disk with no registered DataFile row.
        # Shared scanner so GET/POST agree on the exact set.
        orphaned_disk = [
            {
                'path': fp,
                'filename': os.path.basename(fp),
                'batch_name': batch_name,
                'sub_batch': sub_batch,
            }
            for fp, batch_name, sub_batch in _scan_orphaned_disk(user)
        ]

        # Files missing a product_code (all file_types). GET only previews from
        # the stored program_name — reparsing happens on the fix action.
        missing = []
        for df in (
            DataFile.objects.filter(owner=user, product_code='')
            .order_by('id')
            .values('id', 'filename', 'file_path', 'program_name',
                    'batch_name', 'sub_batch', 'file_type')
        ):
            preview_code = extract_product_code(df['filename'], df['program_name'])
            file_missing = not os.path.exists(resolve_file_path(df['file_path']))
            missing.append({
                'id': df['id'],
                'filename': df['filename'],
                'batch_name': df['batch_name'],
                'sub_batch': df['sub_batch'],
                'file_type': df['file_type'],
                'preview_code': preview_code,
                'reparse_needed': not preview_code and not file_missing,
                'file_missing': file_missing,
            })

        # Duplicate files: same filename + size (all file_types).
        duplicate_groups, duplicate_group_count = _find_duplicate_groups(user)

        return Response({
            'orphaned_db_count': len(orphaned_db),
            'orphaned_disk_count': len(orphaned_disk),
            'missing_product_code_count': len(missing),
            'duplicate_group_count': duplicate_group_count,
            'orphaned_db': orphaned_db[:50],  # Limit to 50 for display
            'orphaned_disk': orphaned_disk[:50],
            'missing_product_code': missing[:50],
            'duplicate_groups': duplicate_groups,
        })

    def post(self, request):
        """Fix consistency issues.

        ``delete_orphaned_db`` / ``delete_orphaned_disk`` / ``import_orphaned_disk``
        / ``fix_product_codes`` still recompute the full affected set server-side.

        ``delete_duplicates`` deliberately does **not**: it acts on the same first
        ``DUPLICATE_DISPLAY_LIMIT`` groups the GET handed to the UI, because a file
        the user never saw is a file they cannot be asked to consent about
        (spec §5.4, 2026-11-14 用户拍板「只删已展示的组」). Both sides read the
        slice out of one function, so no constant pair can drift apart.
        """
        action = request.data.get('action')
        if action not in _ALL_ACTIONS:
            return error_response(
                'invalid_action', 'action must be one of: ' + ', '.join(_ALL_ACTIONS))

        user = request.user
        role = getattr(user, 'role', '')
        if action in _DELETE_ACTIONS and not role_can(role, 'data_delete'):
            return error_response('forbidden', '仅管理员可执行删除操作', 403)
        if action in _MUTATE_ACTIONS and not role_can(role, 'data_repair_mutate'):
            return error_response('forbidden', '当前角色无权执行该操作', 403)

        if action == 'delete_orphaned_db':
            return self._delete_orphaned_db(user, action)
        elif action == 'delete_orphaned_disk':
            return self._delete_orphaned_disk(user, action)
        elif action == 'delete_duplicates':
            keep_ids = request.data.get('keep_ids') or []
            if not isinstance(keep_ids, list):
                # 数组形状在这里挡：进 `_resolve_keep_selection` 之前它是别的类型，
                # 里面只逐条判元素，不判容器。
                return error_response('invalid_keep_id', 'keep_ids 必须是数组')
            try:
                deleted_count, remaining_groups = _delete_duplicate_files(user, keep_ids)
            except InvalidKeepSelection as exc:
                # detail 是中文 ⇒ apps/common/errors.py:29 会把它复制进 message，
                # 前端 pickMessage 优先读 message，所以不需要给 ERROR_CODE_MAP 加条目
                # （先例见 test/backend/test_login_throttle.py:68）。
                return error_response('invalid_keep_id', str(exc))
            return Response({
                'status': 'ok',
                'action': action,
                'deleted_count': deleted_count,
                'remaining_groups': remaining_groups,
            })
        elif action == 'import_orphaned_disk':
            return self._import_orphaned_disk(user, action)
        return self._fix_product_codes(user, action)

    def _delete_orphaned_db(self, user, action):
        # Delete DB records with missing disk files (any file_type; paths
        # must be resolved — see GET above — or relative rows get wiped).
        db_files = DataFile.objects.filter(
            owner=user
        ).values_list('id', 'file_path')

        deleted_ids = []
        deleted_paths = []
        for f_id, f_path in db_files:
            abs_path = resolve_file_path(f_path)
            if not os.path.exists(abs_path):
                deleted_ids.append(f_id)
                deleted_paths.append(abs_path)

        deleted_count = DataFile.objects.filter(id__in=deleted_ids).delete()[0]
        # 键的第一元就是上面那个 resolve 结果：孤儿行有哪些就淘汰哪些，
        # 还活着的行（包括别的用户的）不该为这次清理重解析。
        evict_parse_cache_for_paths(deleted_paths)

        return Response({
            'status': 'ok',
            'action': action,
            'deleted_count': deleted_count,
        })

    def _delete_orphaned_disk(self, user, action):
        # Delete disk files not in database (scanner = same set as GET).
        # OPS-6：删除 + 空目录扫尾整段是一个 media 临界区（实现见
        # .media_publish.delete_orphaned_disk_files，本文件 594 行贴 600 闸，
        # 临界区内联写法会撞行数闸——先外移再接线）。
        batch_base = _user_upload_dir(user, 'batch')
        deleted_count = delete_orphaned_disk_files(
            [fp for fp, _batch_name, _sub_batch in _scan_orphaned_disk(user)],
            batch_base,
        )

        return Response({
            'status': 'ok',
            'action': action,
            'deleted_count': deleted_count,
        })

    def _import_orphaned_disk(self, user, action):
        """Register every orphaned disk CSV as a batch DataFile. Per-file
        transaction so one failure (e.g. file deleted since the GET) never
        rolls back the rest; failures are counted in skipped_count."""
        imported_count = 0
        skipped_count = 0
        combos = {}
        for fp, raw_name, sub_batch in _scan_orphaned_disk(user):
            # 批次组合自动挂接（与 BatchDirImportView 同语义），每个批次只 ensure 一次；
            # 磁盘目录名不可信：先规范化，行与组合都用同一个键；规范化失败只放弃挂接，
            # 不影响逐文件注册（行仍按磁盘名登记，修复中心可见）。
            try:
                batch_name = normalize_batch_name(raw_name)
            except ValueError:
                logger.warning(
                    '_import_orphaned_disk: invalid batch name %r, '
                    'files keep no combination', raw_name)
                batch_name = raw_name
                combos.setdefault(batch_name, None)
            if batch_name not in combos:
                combos[batch_name] = ensure_batch_combination(user, batch_name)
            try:
                register_import_row(
                    user, fp, 'batch', batch_name, sub_batch,
                    combination=combos[batch_name])
                imported_count += 1
            except Exception:
                logger.warning(
                    '_import_orphaned_disk: failed to register %s', fp,
                    exc_info=True,
                )
                skipped_count += 1

        return Response({
            'status': 'ok',
            'action': action,
            'imported_count': imported_count,
            'skipped_count': skipped_count,
        })

    def _fix_product_codes(self, user, action):
        """Re-extract product_code for rows where it is empty. Uses the stored
        program_name first, then reparses the file header for a fresher
        program name. No ParseHistory row is created — that table is a parse
        audit, not a product-code audit. file_path never changes, so the parse
        cache stays valid.

        The write is a conditional update on ``product_code=''``: a manual
        PATCH that lands between the scan and the save wins (the row is
        silently skipped, not reported as fixed), matching the「手动优先，
        修复只填空」contract instead of overwriting the fresh manual value.

        Each row commits in its own transaction (like _import_orphaned_disk):
        the action is idempotent, so a mid-way failure is recoverable by
        re-running, and a single long write transaction would hold the
        SQLite write lock for the whole scan — two parallel repair runs
        (e.g. two Playwright workers) would deadlock each other."""
        results = []
        fixed_count = 0
        missing_qs = DataFile.objects.filter(owner=user, product_code='')
        for df in missing_qs.iterator():
            code, refreshed = _resolve_product_code(
                df.filename, resolve_file_path(df.file_path), df.program_name
            )
            if code:
                # .update() bypasses auto_now, hence the explicit updated_at.
                updates = {'product_code': code, 'updated_at': timezone.now()}
                if refreshed and refreshed != df.program_name:
                    updates['program_name'] = refreshed
                with transaction.atomic():
                    updated = DataFile.objects.filter(
                        pk=df.pk, owner=user, product_code=''
                    ).update(**updates)
                # updated == 0 ⇒ 扫描后被手动填值：静默跳过，不报 fixed、不覆盖。
                if updated == 1:
                    fixed_count += 1
                    results.append({
                        'id': df.id,
                        'filename': df.filename,
                        'product_code': code,
                        'status': 'fixed',
                        'reason': '',
                    })
            else:
                    reason = 'file_missing' if not os.path.exists(resolve_file_path(df.file_path)) else 'no_match'
                    results.append({
                        'id': df.id,
                        'filename': df.filename,
                        'product_code': '',
                        'status': 'still_missing',
                        'reason': reason,
                    })

        return Response({
            'status': 'ok',
            'action': action,
            'fixed_count': fixed_count,
            'still_missing_count': len(results) - fixed_count,
            'results': results,
        })
