"""个人中心 API（spec 2026-12-08 §4）：活动历史、产物列表与下载，管理员跨用户视图。

路由挂载在 ``config/urls.py`` 的 ``/api/v1/`` 下，本文件提供 ``personal/...`` 前缀
（接口契约见 spec §4；前端 ``api/personal.ts`` 按同一前缀调用）。

两条纪律：

* **他人一律 404**：下载时 owner 不匹配且不是管理员（``FeaturePermission`` 的
  ``user_management`` 判据）返回 ``not_found``，不泄露「这条产物存在」这一事实
  （与作业下载同口径，spec §4）。
* **下载围栏**：``resolve_file_path(rel_path)`` 规范化 + ``os.path.normcase`` 后必须
  位于 ``MEDIA_ROOT/jobs/<owner_id>/`` 之内，且带 ``os.sep`` 路径边界
  （``jobs/12`` 不得放行 ``jobs/123``）。该前缀覆盖同步产物的 ``artifacts/`` 子树与
  作业类产物的 ``jobs/<owner_id>/<job_pk>/`` 目录；越界与文件缺失同码
  ``result_missing``。

列表分页用 count + 简单切片（不引入 DRF 分页器）：``page_size`` 默认 50、钳 1–200。
"""

import os
from datetime import timedelta

from django.conf import settings
from django.contrib.auth import get_user_model
from django.http import FileResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework.exceptions import ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.models import UserSetting
from apps.accounts.permissions import FeaturePermission, role_can
from apps.accounts.services import get_user_setting
from apps.common.errors import error_response
from apps.datafiles.storage_usage import get_user_usage
from apps.datafiles.utils import resolve_file_path

from .models import ACTION_CHOICES, Artifact, FileActivity
from .services import artifact_payload

User = get_user_model()

ACTIVITY_DEFAULT_DAYS = 30
ACTIVITY_MAX_DAYS = 30
ACTIVITY_LIMIT = 1000
PAGE_DEFAULT = 1
PAGE_SIZE_DEFAULT = 50
PAGE_SIZE_MAX = 200

# 词表只有模型一处（与前端标签表 T2 双向钉死）；这里只做成员判定，不复制标签。
VALID_ACTIONS = {code for code, _label in ACTION_CHOICES}
VALID_KINDS = {code for code, _label in Artifact.KINDS}

_MISSING = object()


def _clamped_int(params, name, default, low, high=None):
    """查询参数 → 整数并钳区间；非数字回落默认值（同 ``browse_views`` 的宽容口径）。"""
    try:
        value = int(params.get(name, default))
    except (TypeError, ValueError):
        value = default
    if high is not None:
        value = min(value, high)
    return max(low, value)


def _activity_results(user, params):
    """活动行 + ``truncated``：按 ``day DESC, created_at DESC``，上限 1000 行。"""
    action = (params.get('action') or '').strip()
    if action and action not in VALID_ACTIONS:
        # 静默忽略会让调用方以为筛过了，实际拿到全量（同 R3③ 的守卫口径）。
        raise ValidationError(f'未知的活动类型: {action}')
    days = _clamped_int(params, 'days', ACTIVITY_DEFAULT_DAYS, 1,
                        ACTIVITY_MAX_DAYS)
    start_day = timezone.localdate() - timedelta(days=days - 1)

    queryset = FileActivity.objects.filter(user=user, day__gte=start_day)
    if action:
        queryset = queryset.filter(action=action)
    # 多取一行判截断：省掉一条 COUNT，也比「先 count 再切」少一次全表扫描。
    rows = list(
        queryset.order_by('-day', '-created_at').values(
            'id', 'action', 'subject_type', 'subject_name', 'datafile_id',
            'day', 'created_at',
        )[:ACTIVITY_LIMIT + 1]
    )
    truncated = len(rows) > ACTIVITY_LIMIT
    results = [
        {
            'id': row['id'],
            'action': row['action'],
            'subject_type': row['subject_type'],
            'subject_name': row['subject_name'],
            'datafile_id': row['datafile_id'],
            'day': row['day'].isoformat(),
            'created_at': (
                row['created_at'].isoformat() if row['created_at'] else None),
        }
        for row in rows[:ACTIVITY_LIMIT]
    ]
    return results, truncated


def _artifact_page(user, params):
    """产物列表分页（按 ``created_at DESC``）：``{count, page, page_size, results}``。"""
    kind = (params.get('kind') or '').strip()
    if kind and kind not in VALID_KINDS:
        raise ValidationError(f'未知的产物类型: {kind}')
    page = _clamped_int(params, 'page', PAGE_DEFAULT, 1)
    page_size = _clamped_int(params, 'page_size', PAGE_SIZE_DEFAULT, 1,
                             PAGE_SIZE_MAX)

    queryset = Artifact.objects.filter(owner=user)
    if kind:
        queryset = queryset.filter(kind=kind)
    # 显式排序（不依赖 Meta.ordering）：id 作为同秒写入的稳定次序。
    queryset = queryset.order_by('-created_at', '-id')
    start = (page - 1) * page_size
    results = [
        artifact_payload(artifact)
        for artifact in queryset[start:start + page_size]
    ]
    return {
        'count': queryset.count(),
        'page': page,
        'page_size': page_size,
        'results': results,
    }


def _fenced_path(artifact):
    """产物 → 围栏内的绝对路径；越界返回 ``None``（语义与「文件缺失」同码）。"""
    abs_path = resolve_file_path(artifact.rel_path)
    if not abs_path:
        return None
    normalized = os.path.normcase(os.path.normpath(abs_path))
    root = os.path.normcase(os.path.normpath(os.path.join(
        str(settings.MEDIA_ROOT), 'jobs', str(artifact.owner_id))))
    # 带 os.sep 的边界判定：裸 startswith 会让 jobs/12 放行 jobs/123（同
    # config/urls.py 的 frontend_dist 守卫注释记的那类前缀陷阱）。
    if not normalized.startswith(root + os.sep):
        return None
    return normalized


class MyActivityView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        # 跨天惰性清理（计划 Task 7）：只在**本人**读取入口触发，进程内按
        # (user, localdate) 去重；管理员跨用户端点刻意不挂（不替别人删文件）。
        from .pruning import maybe_lazy_sweep
        maybe_lazy_sweep(request.user)
        results, truncated = _activity_results(request.user,
                                               request.query_params)
        return Response({'results': results, 'truncated': truncated})


class MyArtifactsView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        from .pruning import maybe_lazy_sweep
        maybe_lazy_sweep(request.user)
        return Response(_artifact_page(request.user, request.query_params))


class ArtifactDownloadView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, pk):
        artifact = Artifact.objects.filter(pk=pk).first()
        if artifact is None:
            return error_response('not_found', '产物不存在', 404)
        if (artifact.owner_id != request.user.pk
                and not role_can(request.user.role, 'user_management')):
            # 不是 403：他人（非管理员）连「这条产物存在」都不该知道。
            return error_response('not_found', '产物不存在', 404)
        abs_path = _fenced_path(artifact)
        if abs_path is None or not os.path.isfile(abs_path):
            return error_response('result_missing', '结果文件已不在磁盘上', 404)
        return FileResponse(open(abs_path, 'rb'),
                            filename=artifact.display_name, as_attachment=True)


class _AdminUserView(APIView):
    """管理员跨用户只读端点的共同门禁（目标用户的取法与 404 由子类完成）。"""

    permission_classes = [IsAuthenticated, FeaturePermission]
    required_feature = 'user_management'


class AdminUserActivityView(_AdminUserView):
    def get(self, request, user_id):
        target = get_object_or_404(User, pk=user_id)
        results, truncated = _activity_results(target, request.query_params)
        return Response({'results': results, 'truncated': truncated})


class AdminUserArtifactsView(_AdminUserView):
    def get(self, request, user_id):
        target = get_object_or_404(User, pk=user_id)
        return Response(_artifact_page(target, request.query_params))


class AdminUserSummaryView(_AdminUserView):
    def get(self, request, user_id):
        target = get_object_or_404(User, pk=user_id)
        # 只读通路：缺行回默认值，绝不在这里建行（同 get_user_setting 的契约）。
        setting = get_user_setting(target)
        retention_default = UserSetting._meta.get_field(
            'artifact_retention_days').default
        try:
            usage = get_user_usage(target)
        except ValueError:
            # 用户名拼不成安全目录名：该账号 usage 报 null，不拖垮整个摘要。
            usage = None
        return Response({
            'username': target.username,
            'display_name': target.display_name,
            'usage': usage,
            'artifact_retention_days': (
                setting.artifact_retention_days
                if setting is not None else retention_default),
            'storage_quota_bytes': (
                setting.storage_quota_bytes if setting is not None else None),
        })


def _valid_quota(value):
    """配额入参：null 或非负整数；JSON ``true`` 是 bool，不算整数。"""
    if value is None:
        return True
    if isinstance(value, bool):
        return False
    return isinstance(value, int) and value >= 0


class AdminUserQuotaView(_AdminUserView):
    def put(self, request, user_id):
        target = get_object_or_404(User, pk=user_id)
        data = request.data if isinstance(request.data, dict) else {}
        value = data.get('storage_quota_bytes', _MISSING)
        if value is _MISSING or not _valid_quota(value):
            raise ValidationError('storage_quota_bytes 必须是非负整数或 null')
        setting = get_user_setting(target, create=True)
        setting.storage_quota_bytes = value
        setting.save(update_fields=['storage_quota_bytes'])
        return Response({'storage_quota_bytes': value})
