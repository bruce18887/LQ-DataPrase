# apps/weight/views_workspace.py
"""权重工作台 v2 端点（workspace 路由）。守卫口径与旧 views 同源：detail=None、extra 带 field。"""
from __future__ import annotations

import json

from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.common.errors import error_response
from apps.personal import services as personal_services

from .parser import WeightError
from .workspace import MAX_SOURCES, SourceRequest, parse_workspace

FILENAME_MAX = 120


def bad_input(**extra):
    return error_response('param_required', None, **extra)


def weight_error_response(exc: WeightError):
    return error_response(exc.code, exc.fields or None, **exc.fields)


def parse_envelope(request):
    data = request.data
    raw = data.get('payload') if hasattr(data, 'get') else None
    if not isinstance(raw, str) or not raw:
        return bad_input(field='payload'), None
    try:
        payload = json.loads(raw)
    except (ValueError, TypeError):
        return bad_input(field='payload'), None
    if not isinstance(payload, dict):
        return bad_input(field='payload'), None
    raw_sources = payload.get('sources')
    if not isinstance(raw_sources, list) or not raw_sources:
        return bad_input(field='sources'), None
    if len(raw_sources) > MAX_SOURCES:
        return error_response('weight_workspace_too_large', None, which='sources',
                              limit=MAX_SOURCES, actual=len(raw_sources)), None
    files = request.FILES.getlist('files') if hasattr(request, 'FILES') else []
    if len(raw_sources) != len(files):
        return bad_input(field='files'), None
    requests = []
    for entry in raw_sources:
        if not isinstance(entry, dict):
            return bad_input(field='sources'), None
        sid, filename, group = entry.get('id'), entry.get('filename'), entry.get('group')
        if not isinstance(sid, str) or not sid or len(sid) > 64:
            return bad_input(field='sources'), None
        if not isinstance(filename, str) or not filename:
            return bad_input(field='filename'), None
        if group not in (1, 2):
            return bad_input(field='group'), None
        requests.append(SourceRequest(id=sid, filename=filename[:FILENAME_MAX], group=group))
    if len({r.id for r in requests}) != len(requests):
        return bad_input(field='sources'), None
    options = payload.get('options') or {}
    if not isinstance(options, dict):
        return bad_input(field='options'), None
    exclude_outliers = options.get('exclude_outliers', False)
    if not isinstance(exclude_outliers, bool):
        return bad_input(field='exclude_outliers'), None
    blobs = [f.read() for f in files]
    return None, {
        'requests': requests, 'blobs': blobs, 'payload': payload,
        'exclude_outliers': exclude_outliers,
    }


def workspace_label(requests) -> str:
    names = [r.filename for r in requests]
    shown = names[0] if len(names) == 1 else f'{names[0]} 等 {len(names)} 份'
    return shown[:FILENAME_MAX]


class WeightWorkspaceParseView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        err, ctx = parse_envelope(request)
        if err is not None:
            return err
        try:
            doc = parse_workspace(ctx['requests'], ctx['blobs'],
                                  exclude_outliers=ctx['exclude_outliers'])
        except WeightError as exc:
            return weight_error_response(exc)
        label = workspace_label(ctx['requests'])
        personal_services.record_activity(
            request.user, 'weight', subject_type='weight',
            subject_key=f'weight:{label}', subject_name=label)
        return Response(doc)
