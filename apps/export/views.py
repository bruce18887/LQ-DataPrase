import logging
import os
import tempfile

from django.http import FileResponse
from django.shortcuts import get_object_or_404
from rest_framework import viewsets
from rest_framework.decorators import action
from rest_framework.permissions import IsAuthenticated
import excelize

from apps.common.errors import error_response
from apps.common.file_loading import load_user_file, FileLoadError
from apps.datafiles.models import DataFile
from apps.datafiles.utils import resolve_file_path
from apps.common.export_naming import base_export_context, render_export_filename
# 产物落盘登记（个人中心 spec §4）：同步流回的导出分支统一走这里，失败自动回退
# 内存流（artifact_file_response），导出语义不变。作业提交分支（to_excel 一族）不在此列。
from apps.personal.services import artifact_file_response, persist_artifact
# 共享存储配额（spec 2026-12-08 §5，T6）：两条同步导出在重计算前过闸，超限 413。
from apps.personal.quota import quota_exceeded_response
from apps.analysis.services.statistics import filter_bin1_rows
from .filters import apply_export_filters
from .excelize_helpers import save_excelize
from .excel_builders import (
    build_sigma_limit_sheet,
)
from .user_prefs import get_export_dpi
from apps.common.user_settings import get_cpk_thresholds
from .export_csv import export_to_csv_file
from apps.dashboard.services import compute_dashboard_summary
from apps.analysis.services.statistics import compute_uph
from django.utils import timezone
from .html_report import build_single_html_report
# HTML 报告样式已移到 html_report/styles.py；此处 re-export 保持
# `apps.export.views.ATE_REPORT_CSS` 的历史导入路径（test_export_fonts 依赖）。
from .html_report.styles import REPORT_CSS as ATE_REPORT_CSS  # noqa: F401

# σ 档位合法区间：前端只提供 3/4/6，给个宽裕的上下界拦住 0 / 负数 / 99
MIN_SIGMA_LEVEL = 1
MAX_SIGMA_LEVEL = 10
DEFAULT_SIGMA_LEVEL = 3

logger = logging.getLogger(__name__)

# to_csv 的临时文件前缀：便于测试与运维识别残留（正常路径由 OS 在句柄关闭时删除）
CSV_TEMP_PREFIX = 'lqdp_export_'


def parse_sigma_level(raw):
    """请求里的 σ 档位 → ``int``；缺失/非法 → ``None``（调用方据此返回 400）。

    缺陷 #7：旧代码 ``request.data.get('sigma', 3)`` 不做类型转换，表单编码
    把 ``6`` 变成 ``'6'``，下游 ``mean_val - sigma_level * std_val`` 抛
    ``TypeError: can only concatenate str`` → 500。bool 是 int 的子类，但
    ``True`` 不是合法档位，显式排除；``3.5`` / ``'abc'`` / ``[3]`` 同样非法。
    """
    if raw is None or isinstance(raw, bool):
        return None
    try:
        as_float = float(raw)
    except (TypeError, ValueError):
        return None
    if not as_float.is_integer():
        return None
    level = int(as_float)
    return level if MIN_SIGMA_LEVEL <= level <= MAX_SIGMA_LEVEL else None


class ExportViewSet(viewsets.GenericViewSet):
    permission_classes = [IsAuthenticated]

    # ── to_csv ──────────────────────────────────────────────────────

    @action(detail=False, methods=['post'])
    def to_csv(self, request):
        file_id = request.data.get('file_id')

        try:
            df, datafile, metadata = load_user_file(request, file_id)
        except FileLoadError as e:
            return error_response(e.error_code)

        # 与表格一致：passfail/site/sort/filter_model 全量应用
        # （此前走 bin==1 语义，与表格 detect_fail_data 不一致，一并对齐）。
        export_df = apply_export_filters(df, metadata, request.data)

        fname = render_export_filename(
            request.user, 'to_csv', 'csv',
            {**base_export_context(request.user),
             'filename': datafile.filename.rsplit('.', 1)[0]},
        )
        # 直下改临时文件：旧实现 to_csv().encode() + BytesIO 会让整份 CSV
        # 以 str / bytes / BytesIO 三份同时驻留。文件名模板先渲染，避免它抛错
        # 时临时文件已创建却没人清理。
        #
        # Windows 事实：TemporaryFile 用 O_TEMPORARY 打开，句柄一关就由 OS
        # 删除（进程崩溃同样回收），所以既没有「先关句柄再 unlink」的竞态，
        # 也不需要记录/清理路径；FileResponse 把 close 登记为 resource closer。
        handle = tempfile.TemporaryFile(prefix=CSV_TEMP_PREFIX, suffix='.csv')
        try:
            export_to_csv_file(export_df, metadata, handle)
            handle.seek(0)
            return FileResponse(handle, as_attachment=True, filename=fname,
                                content_type='text/csv')
        except BaseException:
            # 关闭失败只记 warning，绝不让它盖住原始异常。
            try:
                handle.close()
            except Exception:
                logger.warning('临时 CSV 句柄关闭失败', exc_info=True)
            raise

    # ── to_source ───────────────────────────────────────────────────

    @action(detail=False, methods=['get'])
    def to_source(self, request):
        """原样下载上传时的源文件（字节级）。

        与 ``to_csv`` 的分工：那条按 passfail/site/sort/filter_model 重算一份
        规范 CSV；这条只服务「我要上传时那份文件」——原始列序、原始行、含表头
        注释行，用于回溯/对账。因此**不加载 DataFrame**（不碰解析缓存），只做
        所有者校验 → 磁盘定位 → 流式字节输出。

        所有者口径与 ``load_user_file`` 一致（``owner=request.user``）：他人的
        文件走 404 而非 403，不泄露「这个 id 存在」。
        """
        file_id = request.query_params.get('file_id')
        if not file_id:
            return error_response('file_id_required')
        try:
            file_id = int(file_id)
        except (TypeError, ValueError):
            return error_response('file_id_invalid')
        datafile = get_object_or_404(DataFile, pk=file_id, owner=request.user)
        abs_path = resolve_file_path(datafile.file_path)
        if not abs_path or not os.path.exists(abs_path):
            return error_response('file_not_found', '源文件不存在', 404)
        # FileResponse 把文件句柄的 close 登记为 resource closer；中文文件名由它
        # 按 RFC 5987 输出（手写 Content-Disposition 会在 latin-1 处炸，见 html_report）。
        return FileResponse(open(abs_path, 'rb'), as_attachment=True,
                            filename=datafile.filename, content_type='text/csv')

    # ── sigma_limit ─────────────────────────────────────────────────

    @action(detail=False, methods=['post'])
    def sigma_limit(self, request):
        file_id = request.data.get('file_id')
        # 缺陷 #7：必须转 int 并校验范围——非法值返回 400，而不是让下游
        # 算 sigma 区间时抛 TypeError 变成 500
        sigma_level = parse_sigma_level(request.data.get('sigma', DEFAULT_SIGMA_LEVEL))
        if sigma_level is None:
            return error_response(
                'invalid_sigma',
                f'sigma 必须是 {MIN_SIGMA_LEVEL}~{MAX_SIGMA_LEVEL} 的整数')
        only_valid = request.data.get('only_valid_limits', False)

        try:
            df, datafile, metadata = load_user_file(request, file_id)
        except FileLoadError as e:
            return error_response(e.error_code)

        # 共享存储配额（spec §5）：文件归属/加载校验之后、出表之前。
        resp = quota_exceeded_response(request.user)
        if resp:
            return resp

        # data_only_bin1: export only pass-bin rows (chart-config switch)
        if request.data.get('data_only_bin1', False):
            df = filter_bin1_rows(df, metadata)

        f = excelize.new_file()
        build_sigma_limit_sheet(f, df, metadata, sigma_level, only_valid)
        buffer = save_excelize(f)

        fname = render_export_filename(
            request.user, 'sigma_limit', 'xlsx',
            {**base_export_context(request.user),
             'filename': datafile.filename.rsplit('.', 1)[0],
             'sigma': sigma_level},
        )
        # 个人中心产物登记（spec §4）：kind 复用作业 Excel 词条，source_label = 源文件名。
        artifact = persist_artifact(
            request.user, 'export_excel', fname, buffer,
            source_label=datafile.filename)
        return artifact_file_response(
            artifact, fname,
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            buffer)

    # ── html_report ─────────────────────────────────────────────────

    @action(detail=False, methods=['post'])
    def html_report(self, request):
        file_id = request.data.get('file_id')
        try:
            df, datafile, metadata = load_user_file(request, file_id)
        except FileLoadError as e:
            return error_response(e.error_code)

        # 共享存储配额（spec §5）：文件归属/加载校验之后、报表计算之前。
        resp = quota_exceeded_response(request.user)
        if resp:
            return resp

        # data_only_bin1：与 sigma_limit / batch_charts 分支同口径（缺陷 #8）。
        # 此前 HTML 报告不应用该开关，良率与 xlsx 图表对不上。
        if request.data.get('data_only_bin1', False):
            df = filter_bin1_rows(df, metadata)

        # 报表 = 仪表板单文件 Tab 的静态快照：复用同一份 compute_dashboard_summary
        # （与 /summary/ 同源，杜绝数字漂移），并内联 base64 图表成自包含单文件。
        fmt = datafile.format_type
        thresholds = get_cpk_thresholds(request.user)
        payload = compute_dashboard_summary(df, datafile, fmt, metadata, thresholds=thresholds)
        uph = compute_uph(df, metadata)
        html = build_single_html_report(
            payload, metadata, uph,
            dpi=get_export_dpi(request.user),
            generated_at=timezone.localtime(timezone.now()).strftime('%Y-%m-%d %H:%M:%S'),
        )
        # FileResponse (not Response + hand-written header): Django wsgi response
        # headers are latin-1 only — a hand-written Content-Disposition with a
        # Chinese source filename raises UnicodeEncodeError. FileResponse emits
        # RFC 5987 filename*=UTF-8''... encoding automatically.
        fname = render_export_filename(
            request.user, 'html_report', 'html',
            {**base_export_context(request.user),
             'filename': datafile.filename.rsplit('.', 1)[0]},
        )
        html_bytes = html.encode('utf-8')
        # 个人中心产物登记（spec §4）：source_label = 源文件名。
        artifact = persist_artifact(
            request.user, 'export_html_report', fname, html_bytes,
            source_label=datafile.filename)
        return artifact_file_response(
            artifact, fname, 'text/html; charset=utf-8', html_bytes)
