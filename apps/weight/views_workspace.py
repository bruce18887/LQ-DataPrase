# apps/weight/views_workspace.py
"""权重工作台 v2 端点（workspace 路由）。守卫口径与旧 views 同源：detail=None、extra 带 field。"""
from __future__ import annotations

import json

from django.utils import timezone
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.common.errors import error_response
from apps.common.export_naming import base_export_context, render_export_filename
from apps.personal import services as personal_services
from apps.personal.quota import quota_exceeded_response
from apps.personal.services import artifact_file_response, persist_artifact

from .export_csv import build_compare_csv, build_datalog_weight_csv
from .export_trimtable import build_trim_table
from .parser import WeightError
from .workspace import MAX_SOURCES, SourceRequest, parse_workspace
from .xlsx_workspace import build_workspace_workbook

FILENAME_MAX = 120
PALETTE_LEN = 8
TOOL_VERSION = '2.0.0'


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


def _str_list(value, expected):
    if not isinstance(value, list) or len(value) != expected:
        return None
    return [v if isinstance(v, str) else '' for v in value]


def _group_names(payload) -> dict:
    raw = payload.get('group_names')
    if not isinstance(raw, dict):
        raw = {}

    def one(g):
        v = raw.get(str(g), raw.get(g, ''))
        return str(v).strip() if isinstance(v, str) else ''

    return {1: one(1), 2: one(2)}


def _export_meta() -> dict:
    return {'generated_at': timezone.now().isoformat(timespec='seconds'),
            'tool_version': TOOL_VERSION}


def _first_stem(requests) -> str:
    name = requests[0].filename
    stem = name.rsplit('.', 1)[0] if '.' in name else name
    return (stem or name)[:FILENAME_MAX]


class WeightWorkspaceExportXlsxView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        err, ctx = parse_envelope(request)
        if err is not None:
            return err
        payload = ctx['payload']
        visible_items = payload.get('visible_items')
        if visible_items is not None and not isinstance(visible_items, list):
            return bad_input(field='visible_items')
        visible_batches = payload.get('visible_batches')
        if visible_batches is not None and not isinstance(visible_batches, list):
            return bad_input(field='visible_batches')
        palette = _str_list(payload.get('palette'), PALETTE_LEN)
        if palette is None:
            return bad_input(field='palette')
        mean_color = payload.get('mean_color', '')
        if not isinstance(mean_color, str):
            return bad_input(field='mean_color')
        show_mean = payload.get('show_mean', False)
        if not isinstance(show_mean, bool):
            return bad_input(field='show_mean')
        resp = quota_exceeded_response(request.user)
        if resp:
            return resp
        try:
            doc = parse_workspace(ctx['requests'], ctx['blobs'],
                                  exclude_outliers=ctx['exclude_outliers'])
            content = build_workspace_workbook(
                doc, palette=palette, visible_items=visible_items,
                visible_batches=visible_batches, show_mean=show_mean,
                mean_color=mean_color, group_names=_group_names(payload))
        except WeightError as exc:
            return weight_error_response(exc)
        fname = render_export_filename(
            request.user, 'weight_plot', 'xlsx',
            {**base_export_context(request.user), 'filename': _first_stem(ctx['requests'])})
        artifact = persist_artifact(request.user, 'weight_export', fname, content,
                                    source_label=workspace_label(ctx['requests']))
        return artifact_file_response(
            artifact, fname,
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', content)


class WeightWorkspaceExportTrimTableView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        err, ctx = parse_envelope(request)
        if err is not None:
            return err
        payload = ctx['payload']
        scope = payload.get('scope', 'all')
        if (isinstance(scope, bool) or not isinstance(scope, (int, str))
                or scope not in ('all', 1, 2, '1', '2')):
            return bad_input(field='scope')
        scope = str(scope)
        allow_missing = payload.get('allow_missing', False)
        if not isinstance(allow_missing, bool):
            return bad_input(field='allow_missing')
        resp = quota_exceeded_response(request.user)
        if resp:
            return resp
        try:
            doc = parse_workspace(ctx['requests'], ctx['blobs'],
                                  exclude_outliers=ctx['exclude_outliers'])
            names = _group_names(payload)
            basis = ('全部曲线' if scope == 'all'
                     else (names[1 if scope == '1' else 2] or f'组{scope}'))
            content = build_trim_table(
                doc, scope=scope, allow_missing=allow_missing,
                meta={**_export_meta(), 'basis': basis})
        except WeightError as exc:
            return weight_error_response(exc)
        data = content.encode('utf-8')
        fname = render_export_filename(
            request.user, 'weight_trimtable', 'txt',
            {**base_export_context(request.user), 'filename': _first_stem(ctx['requests'])})
        artifact = persist_artifact(request.user, 'weight_export', fname, data,
                                    source_label=workspace_label(ctx['requests']))
        return artifact_file_response(artifact, fname, 'text/plain; charset=utf-8', data)


class WeightWorkspaceExportCsvView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        err, ctx = parse_envelope(request)
        if err is not None:
            return err
        payload = ctx['payload']
        kind = payload.get('kind')
        if kind not in ('compare', 'datalog_weight'):
            return bad_input(field='kind')
        resp = quota_exceeded_response(request.user)
        if resp:
            return resp
        try:
            doc = parse_workspace(ctx['requests'], ctx['blobs'],
                                  exclude_outliers=ctx['exclude_outliers'])
            if kind == 'compare':
                has1 = any(s['group'] == 1 for it in doc['items'] for s in it['series'])
                has2 = any(s['group'] == 2 for it in doc['items'] for s in it['series'])
                if not (has1 and has2):
                    raise WeightError('param_required', field='kind')
                content = build_compare_csv(doc, group_names=_group_names(payload),
                                            meta=_export_meta())
            else:
                content = build_datalog_weight_csv(doc, meta=_export_meta())
        except WeightError as exc:
            return weight_error_response(exc)
        data = content.encode('utf-8')
        export_type = 'weight_compare_csv' if kind == 'compare' else 'weight_datalog_csv'
        fname = render_export_filename(
            request.user, export_type, 'csv',
            {**base_export_context(request.user), 'filename': _first_stem(ctx['requests'])})
        artifact = persist_artifact(request.user, 'weight_export', fname, data,
                                    source_label=workspace_label(ctx['requests']))
        return artifact_file_response(artifact, fname, 'text/csv; charset=utf-8', data)


MAX_REPORT_HTML = 30 * 1024 * 1024


class WeightWorkspaceExportReportView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        err, ctx = parse_envelope(request)
        if err is not None:
            return err
        payload = ctx['payload']
        report_file = request.FILES.get('report') if hasattr(request, 'FILES') else None
        if report_file is not None:
            if report_file.size is not None and report_file.size > MAX_REPORT_HTML:
                return error_response('weight_workspace_too_large', None, which='report_html',
                                      limit=MAX_REPORT_HTML, actual=report_file.size)
            try:
                html = report_file.read().decode('utf-8')
            except UnicodeDecodeError:
                return bad_input(field='report_html')
        else:
            html = payload.get('report_html')
        if not isinstance(html, str) or not html or '<html' not in html.lower():
            return bad_input(field='report_html')
        if len(html) > MAX_REPORT_HTML:
            return error_response('weight_workspace_too_large', None, which='report_html',
                                  limit=MAX_REPORT_HTML, actual=len(html))
        title = payload.get('title', '')
        if not isinstance(title, str):
            return bad_input(field='title')
        resp = quota_exceeded_response(request.user)
        if resp:
            return resp
        try:
            parse_workspace(ctx['requests'], ctx['blobs'],
                            exclude_outliers=ctx['exclude_outliers'])
        except WeightError as exc:
            return weight_error_response(exc)
        data = html.encode('utf-8')
        fname = render_export_filename(
            request.user, 'weight_report', 'html',
            {**base_export_context(request.user), 'filename': _first_stem(ctx['requests'])})
        artifact = persist_artifact(request.user, 'weight_export', fname, data,
                                    source_label=workspace_label(ctx['requests']))
        return artifact_file_response(artifact, fname, 'text/html; charset=utf-8', data)
