import os

from django.db import IntegrityError, transaction
from django.db.models import Count, Q
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import status
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework.viewsets import ModelViewSet

from apps.common.errors import error_response
from apps.datafiles.combination_service import normalize_batch_name
from apps.datafiles.models import DataCombination, DataFile
from apps.datafiles.serializers import DataCombinationSerializer, DataFileSerializer
from apps.datafiles.views._helpers import _safe_batch_dir, _user_upload_dir


class DataCombinationViewSet(ModelViewSet):
    serializer_class = DataCombinationSerializer
    permission_classes = [IsAuthenticated]
    pagination_class = None

    def get_queryset(self):
        return DataCombination.objects.filter(owner=self.request.user).annotate(
            file_count=Count('files'),
            batched_file_count=Count('files', filter=~Q(files__batch_no='')),
            unbatched_file_count=Count('files', filter=Q(files__batch_no='')),
        ).order_by('name')

    def _name_taken(self, name, exclude_pk=None):
        queryset = DataCombination.objects.filter(
            owner=self.request.user, name_key=name.strip().casefold(),
        )
        if exclude_pk is not None:
            queryset = queryset.exclude(pk=exclude_pk)
        return queryset.exists()

    def create(self, request, *args, **kwargs):
        kind = request.data.get('kind', 'lab')
        if kind not in ('batch', 'lab'):
            return error_response('validation_error', 'kind 必须是 batch 或 lab')
        if kind == 'lab':
            return self._create_lab(request)
        return self._create_batch(request)

    def _create_lab(self, request):
        if request.data.get('batch_name'):
            return error_response('validation_error', '普通组合不能指定 batch_name')
        name = request.data.get('name', '')
        if not isinstance(name, str) or not name.strip():
            return error_response('combination_name_required', '组合名必填')
        if self._name_taken(name):
            return error_response('duplicate_combination', '组合名已存在')
        serializer = self.get_serializer(
            data={**request.data, 'kind': 'lab', 'batch_name': ''})
        serializer.is_valid(raise_exception=True)
        try:
            with transaction.atomic():
                combination = serializer.save(owner=request.user)
        except IntegrityError:
            return error_response('duplicate_combination', '组合名已存在')
        return Response(
            self.get_serializer(combination).data, status=status.HTTP_201_CREATED)

    def _create_batch(self, request):
        raw_batch_name = request.data.get('batch_name')
        if not isinstance(raw_batch_name, str) or not raw_batch_name.strip():
            return error_response('validation_error', 'batch_name 必填')
        try:
            batch_name = normalize_batch_name(raw_batch_name)
        except ValueError as exc:
            return error_response('validation_error', str(exc))
        batch_dir = _safe_batch_dir(
            _user_upload_dir(request.user, 'batch'), batch_name)
        if batch_dir is None or not os.path.isdir(batch_dir):
            return error_response('batch_not_found', '批次目录不存在', 404)
        if DataCombination.objects.filter(
            owner=request.user, kind='batch', batch_name=batch_name,
        ).exists():
            return error_response('duplicate_batch_combination', '该批次已有批次组合')

        name = request.data.get('name') or batch_name
        if not isinstance(name, str) or not name.strip():
            return error_response('combination_name_required', '组合名必填')
        if self._name_taken(name):
            return error_response('duplicate_combination', '组合名已存在')
        serializer = self.get_serializer(data={
            'name': name,
            'kind': 'batch',
            'batch_name': batch_name,
            'description': request.data.get('description', ''),
        })
        serializer.is_valid(raise_exception=True)
        try:
            with transaction.atomic():
                combination = serializer.save(owner=request.user)
                DataFile.objects.filter(
                    owner=request.user, file_type='batch', batch_name=batch_name,
                ).update(combination=combination)
        except IntegrityError:
            # 并发创建绕过上面的预检查后，两个唯一约束都可能命中：
            # `(owner, batch_name)` 说明别的请求先为同一批次建了组合，必须先报
            # `duplicate_batch_combination`；否则才是组合名 `name_key` 冲突。
            if DataCombination.objects.filter(
                owner=request.user, kind='batch', batch_name=batch_name,
            ).exists():
                return error_response(
                    'duplicate_batch_combination', '该批次已有批次组合')
            return error_response('duplicate_combination', '组合名已存在')
        return Response(
            self.get_serializer(combination).data, status=status.HTTP_201_CREATED)

    def update(self, request, *args, **kwargs):
        instance = self.get_object()
        for field in ('kind', 'batch_name'):
            if field in request.data and request.data.get(field) != getattr(instance, field):
                return error_response('validation_error', f'{field} 只读')
        name = request.data.get('name', instance.name)
        if not isinstance(name, str) or not name.strip():
            return error_response('combination_name_required', '组合名必填')
        if self._name_taken(name, exclude_pk=instance.pk):
            return error_response('duplicate_combination', '组合名已存在')
        try:
            with transaction.atomic():
                return super().update(request, *args, **kwargs)
        except IntegrityError:
            return error_response('duplicate_combination', '组合名已存在')


class AssignCombinationView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        raw_ids = request.data.get('file_ids')
        if not isinstance(raw_ids, list) or not raw_ids or not all(
            isinstance(i, int) and not isinstance(i, bool) for i in raw_ids
        ):
            return error_response('file_ids_required', 'file_ids 必须是非空整数列表')

        if 'combination_id' not in request.data:
            return error_response('combination_id_required', 'combination_id 必填')
        combination_id = request.data.get('combination_id')
        combination = None
        if combination_id is not None:
            if (not isinstance(combination_id, int) or isinstance(combination_id, bool)
                    or combination_id <= 0):
                return error_response('validation_error', 'combination_id 必须是正整数')
            combination = get_object_or_404(
                DataCombination, pk=combination_id, owner=request.user)
        if combination is not None and combination.kind != 'lab':
            return error_response(
                'combination_kind_mismatch', '批次文件请使用批次组合', 400)
        if 'batch_no' in request.data:
            return error_response(
                'validation_error', '普通组合不支持批次号，批次号只在批次导入时生效')

        try:
            with transaction.atomic():
                if combination is not None:
                    combination = DataCombination.objects.select_for_update().filter(
                        pk=combination_id, owner=request.user,
                    ).first()
                    if combination is None:
                        return error_response('combination_not_found', '组合不存在', 404)
                rows = list(DataFile.objects.select_for_update().filter(
                    owner=request.user, id__in=raw_ids,
                ))
                if len(rows) != len(set(raw_ids)):
                    return error_response(
                        'file_not_found_or_not_owned', '部分文件不存在或不属于当前用户', 404)
                if any(row.file_type != 'single' for row in rows):
                    return error_response(
                        'combination_kind_mismatch', '普通组合只能包含单文件', 400)
                updates = {'combination_id': combination.pk if combination else None,
                           'updated_at': timezone.now()}
                changed = DataFile.objects.filter(
                    owner=request.user, id__in=raw_ids,
                ).update(**updates)
                if changed != len(raw_ids):
                    transaction.set_rollback(True)
                    return error_response(
                        'file_not_found_or_not_owned', '部分文件不存在或不属于当前用户', 404)
                rows = list(DataFile.objects.filter(
                    owner=request.user, id__in=raw_ids,
                ).order_by('id'))
        except IntegrityError:
            return error_response('combination_not_found', '组合不存在', 404)

        return Response(DataFileSerializer(rows, many=True).data)
