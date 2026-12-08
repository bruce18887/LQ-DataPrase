"""Physical combine/uncombine views (single <-> batch file moves)."""

import logging
import os
import shutil

from django.db import transaction
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.common.errors import error_response
from apps.common.media_coordinator import media_guard
from apps.datafiles.combination_service import (
    ensure_batch_combination,
    normalize_batch_name,
    remove_empty_batch_combination,
)
from apps.datafiles.models import DataFile
from apps.datafiles.serializers import DataFileSerializer
from apps.datafiles.services import evict_parse_cache_for_paths
from apps.datafiles.utils import store_file_path
# 共享存储配额（spec 2026-12-08 §5，T6）：合并只搬动既有字节，但它是「上传侧」的
# 写入口（新建批次目录），超限时与上传同一道 413 闸。
from apps.personal.quota import quota_exceeded_response

from ._helpers import (
    _plan_file_moves,
    _remove_empty_dirs_up_to,
    _safe_batch_dir,
    _user_upload_dir,
    _validated_move_ids,
)
from .import_options import parse_combine_options

logger = logging.getLogger(__name__)


class CombineFilesView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        ids = _validated_move_ids(request.data.get('ids'))
        batch_name = (request.data.get('batch_name') or '').strip()
        if ids is None:
            return error_response(
                'file_ids_required', 'ids must be a non-empty list of integers')
        if not batch_name:
            return error_response('param_required', 'batch_name is required')
        batch_base = _user_upload_dir(request.user, 'batch')
        batch_dir = _safe_batch_dir(batch_base, batch_name)
        if batch_dir is None:
            return error_response('invalid_name_chars', 'batch_name 包含非法字符')
        try:
            batch_name = normalize_batch_name(batch_name)
        except ValueError as exc:
            return error_response('validation_error', str(exc))
        metadata_updates, options_error = parse_combine_options(request)
        if options_error is not None:
            return options_error

        queryset = DataFile.objects.filter(
            owner=request.user, id__in=ids, file_type='single',
        )
        if queryset.count() != len(ids):
            return error_response(
                'file_not_found_or_not_single',
                '部分文件不存在、不属于当前用户或不是单文件（仅支持组合单文件）',
                404,
            )

        # 共享存储配额（spec §5）：参数与归属校验之后、目录/搬动之前。
        resp = quota_exceeded_response(request.user)
        if resp:
            return resp

        os.makedirs(batch_dir, exist_ok=True)
        plans = _plan_file_moves(queryset.order_by('id'), batch_dir, 'combine')
        if not plans:
            return Response({
                'combined': 0, 'batch_name': batch_name, 'files': [],
            })

        # OPS-6：物理移动整段持 media 锁（DB 事务已在锁外提交——本仓 atomic()
        # 是 IMMEDIATE 起手，把事务包进 media 段会与「持写锁等 media」的调用点
        # 构成 ABBA 死锁，见 media_coordinator 模块头）。备份因此只会拍到
        # 「全未动」或「全动完」两种树状态。
        updated = []
        with transaction.atomic():
            try:
                combination = ensure_batch_combination(request.user, batch_name)
            except ValueError as exc:
                return error_response('validation_error', str(exc))
            for datafile, _src, target, new_filename, _src_dir in plans:
                datafile.filename = new_filename
                datafile.file_path = store_file_path(target)
                datafile.file_type = 'batch'
                datafile.batch_name = batch_name
                datafile.sub_batch = ''
                datafile.combination = combination
                for field, value in metadata_updates.items():
                    setattr(datafile, field, value)
                datafile.save(update_fields=[
                    'filename', 'file_path', 'file_type', 'batch_name',
                    'sub_batch', 'combination', *metadata_updates, 'updated_at',
                ])
                updated.append(datafile)

        with media_guard(context='combine move'):
            for datafile, src, target, _name, _src_dir in plans:
                try:
                    shutil.move(src, target)
                except OSError:
                    logger.warning(
                        'combine: file move failed after DB commit, df id=%s src=%s target=%s',
                        datafile.pk, src, target, exc_info=True,
                    )

        if updated:
            evict_parse_cache_for_paths(
                [p for _df, src, target, _name, _dir in plans for p in (src, target)])

        return Response({
            'combined': len(updated),
            'batch_name': batch_name,
            'files': DataFileSerializer(updated, many=True).data,
        })


class UncombineFilesView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        ids = _validated_move_ids(request.data.get('ids'))
        if ids is None:
            return error_response(
                'file_ids_required', 'ids must be a non-empty list of integers')

        queryset = DataFile.objects.filter(
            owner=request.user, id__in=ids, file_type='batch',
        )
        if queryset.count() != len(ids):
            return error_response(
                'file_not_found_or_not_batch',
                '部分文件不存在、不属于当前用户或不是批次文件（仅支持批次文件）',
                404,
            )

        batch_names = set(queryset.values_list('batch_name', flat=True))
        single_dir = _user_upload_dir(request.user, 'single')
        batch_base = _user_upload_dir(request.user, 'batch')
        plans = _plan_file_moves(queryset.order_by('id'), single_dir, 'uncombine')
        if not plans:
            return Response({'moved': 0, 'files': []})

        moved = []
        with transaction.atomic():
            for datafile, _src, target, new_filename, _src_dir in plans:
                datafile.filename = new_filename
                datafile.file_path = store_file_path(target)
                datafile.file_type = 'single'
                datafile.batch_name = ''
                datafile.sub_batch = ''
                datafile.combination = None
                # 批次号只属于批次语境：回到单文件即清空（2026-11-26 口径）。
                datafile.batch_no = ''
                datafile.save(update_fields=[
                    'filename', 'file_path', 'file_type', 'batch_name',
                    'sub_batch', 'combination', 'batch_no', 'updated_at',
                ])
                moved.append(datafile)
            for batch_name in batch_names:
                remove_empty_batch_combination(request.user, batch_name)

        # OPS-6：同 combine——移动 + 空目录摘除整段进 media 锁，事务留在锁外。
        with media_guard(context='uncombine move'):
            for datafile, src, target, _name, src_dirname in plans:
                try:
                    shutil.move(src, target)
                    _remove_empty_dirs_up_to(src_dirname, batch_base)
                except OSError:
                    logger.warning(
                        'uncombine: file move failed after DB commit, df id=%s src=%s target=%s',
                        datafile.pk, src, target, exc_info=True,
                    )

        if moved:
            evict_parse_cache_for_paths(
                [p for _df, src, target, _name, _dir in plans for p in (src, target)])

        return Response({
            'moved': len(moved),
            'files': DataFileSerializer(moved, many=True).data,
        })
