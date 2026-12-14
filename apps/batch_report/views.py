from rest_framework import viewsets
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated
from django.db.models import Count
from django.http import Http404
from django.utils import timezone
import excelize

from apps.export.excelize_helpers import make_header_style, make_data_style, save_excelize
from apps.export.user_prefs import get_export_dpi
from apps.export.html_report import build_batch_html_report
from apps.common.admission import HeavyActionMixin
from apps.common.errors import error_response
from apps.common.export_naming import base_export_context, render_export_filename
# 活动留痕与产物登记共用同一服务层（T2/T3）：留痕 best-effort、落盘失败回退内存流，
# 两条都不上升为业务失败。模块级 import 无循环 —— personal.services 的依赖面只有
# models/media_coordinator/datafiles.utils。
from apps.personal import services as personal_services
from apps.personal.services import artifact_file_response, persist_artifact
# 共享存储配额（spec 2026-12-08 §5，T6）：同步导出在重计算前过闸，超限 413。
from apps.personal.quota import quota_exceeded_response

from apps.datafiles.lookup import owned_files_by_pk
from apps.datafiles.models import DataFile
from apps.datafiles.services import get_cached_parsed_file
from apps.analysis.services.statistics import (
    calculate_fail_bin_statistics, compute_pass_yield,
)
from apps.batch_report.services import (
    compute_batch_yield_data, BatchNotAvailableError,
)


class BatchReportViewSet(HeavyActionMixin, viewsets.GenericViewSet):
    permission_classes = [IsAuthenticated]

    # 重活登记（内存治理 spec §6.1）。`list_batches` 是单条聚合查询、`batch_yield_data`
    # 读的是已算好的批级汇总，两者都刻意不登记 —— 它们是列表页的常客。
    heavy_actions = frozenset({'batch_html_report', 'generate_report'})

    @action(detail=False, methods=['get'])
    def list_batches(self, request):
        # 单条聚合查询代替逐 batch 循环 count()（N+1 → 1）
        batches = (
            DataFile.objects.filter(owner=request.user, file_type='batch')
            .exclude(batch_name='')
            .values('batch_name')
            .annotate(count=Count('id'))
            .order_by('-batch_name')
        )
        result = [
            {'batch_name': b['batch_name'], 'count': b['count']}
            for b in batches
        ]
        return Response({'batches': result})

    @action(detail=False, methods=['get'])
    def batch_yield_data(self, request):
        """Return computed yield data for a batch of imported files."""
        batch_name = request.query_params.get('batch_name', '')
        if not batch_name:
            return error_response('param_required', 'batch_name required')

        try:
            # 默认 ``for_html_report=False``：JSON 分支不凑趋势/Bin 分布/Bin×Site 交叉表的
            # **计算** ——前端一个都不读（判据与核对口径见
            # ``test/backend/test_batch_report_payload.py`` 模块 docstring）。
            # 但**键**照 D3 之前那 14 把全带：响应键集合属契约，删键要前端同批改，而那批没改
            # ⇒ 这五把是类型正确的空占位（``trend_data={}``、其余 ``[]``），不是旧数据。
            payload = compute_batch_yield_data(request.user, batch_name)
        except BatchNotAvailableError as e:
            return error_response('batch_not_available', str(e), 404)
        # 活动留痕（spec 2026-12-08 §3）：这里才是「按批次请求」的真实入口——仪表板
        # 批次页签每选一批发一次这个 GET，前端从不给 `/files/?batch_name=` 传参。
        # 记账排在成功算出 payload 之后：404 与缺参数都不是用户看到了批次数据。
        # best-effort（record_activity 自己吞异常）。
        personal_services.record_activity(
            request.user, 'batch', subject_type='batch',
            subject_key=f'batch:{batch_name}', subject_name=batch_name)
        return Response(payload)

    @action(detail=False, methods=['post'])
    def batch_html_report(self, request):
        """批次良率的自包含 HTML 报告（含内联 base64 图表）。"""
        batch_name = request.data.get('batch_name', '')
        if not batch_name:
            return error_response('param_required', 'batch_name required')

        # 共享存储配额（spec §5）：参数校验之后、批次聚合与出表之前。
        resp = quota_exceeded_response(request.user)
        if resp:
            return resp

        try:
            # HTML 是这四段分区（趋势 / Bin 分布 / Bin×Site 批级交叉表）唯一的读方，
            # 所以只有这条分支付它们的账 —— 付的是**那四把 key 的构造与体积**。
            # 「每文件第二趟全量 bin 统计」与「整批 DataFrame 驻留」不在这笔账里：
            # 趋势输入带的是算好的 bin_stats，两个分支都已经不付（判据见
            # test/backend/test_batch_report_payload.py 的三条绊线）。
            payload = compute_batch_yield_data(
                request.user, batch_name, for_html_report=True)
        except BatchNotAvailableError as e:
            return error_response('batch_not_available', str(e), 404)

        html = build_batch_html_report(
            payload,
            dpi=get_export_dpi(request.user),
            generated_at=timezone.localtime(timezone.now()).strftime('%Y-%m-%d %H:%M:%S'),
        )
        # 命名复用既有 batch_report 模板 key（不新增 key，守 accounts 契约）
        fname = render_export_filename(
            request.user, 'batch_report', 'html',
            {**base_export_context(request.user),
             'batch_name': batch_name,
             'file_count': (payload.get('kpi') or {}).get('file_count', 0)},
        )
        html_bytes = html.encode('utf-8')
        # 个人中心产物登记（spec §4）：source_label = 批次名。
        artifact = persist_artifact(
            request.user, 'batch_report_html', fname, html_bytes,
            source_label=batch_name)
        return artifact_file_response(
            artifact, fname, 'text/html; charset=utf-8', html_bytes)

    @action(detail=False, methods=['post'])
    def generate_report(self, request):
        file_ids = request.data.get('file_ids', [])
        if not file_ids:
            return error_response('no_files')

        # fid 非整数 → 400（原实现 int(fid) 抛 ValueError → 500）；
        # 文件不存在 / 不属于当前用户 → 404（原实现 objects.get 抛
        # DoesNotExist → 500）。与 buyoff / gage 等同类端点的
        # get_object_or_404 口径对齐：同一类参数不得一处 404 一处 500。
        normalized_ids = []
        for fid in file_ids:
            try:
                normalized_ids.append(int(fid))
            except (TypeError, ValueError):
                return error_response(
                    'invalid_file_id', f'file_id 必须为整数: {fid!r}')

        # 一次取全（取数口径在 ``apps/datafiles/lookup.py`` 的 ``owned_files_by_pk``，
        # analysis 那边共用它），缺失者在下一次解析**之前**按输入顺序判 404：
        # 改前 SELECT 与解析在循环里交错，``[有效, 缺失]`` 会先把有效那个解析掉（挤解析
        # 缓存）再抛 404。抛的话术与 ``get_object_or_404`` 逐字一致，信封不变。
        # 「坏 id ⇒ 404」是**本视图**的语义（那边 analysis 是静默跳过）⇒ 这句判断留在
        # 调用点，不下沉进公共取数。
        found = owned_files_by_pk(request.user, normalized_ids)
        for fid in normalized_ids:
            if fid not in found:
                raise Http404(
                    f'No {DataFile._meta.object_name} matches the given query.')

        # 共享存储配额（spec §5）：id 归属校验之后、逐文件解析/出表之前。
        resp = quota_exceeded_response(request.user)
        if resp:
            return resp

        phases = []
        # 按输入顺序回放**含重复**：``[a, a]`` 出两行，去重就是改产物。
        for fid in normalized_ids:
            df_obj = found[fid]
            df, metadata, fmt = get_cached_parsed_file(fid, request.user.pk, df_obj)
            if df is None:
                continue

            total_rows = df.shape[0]
            bin_stats = calculate_fail_bin_statistics(df, metadata)
            yield_result = compute_pass_yield(bin_stats, total_rows)

            phases.append({
                'filename': df_obj.filename,
                'program_name': df_obj.program_name,
                'format': df_obj.format_type,
                'total': total_rows,
                'pass_count': yield_result['pass_count'],
                'fail_count': yield_result['fail_count'],
                'yield_pct': yield_result['yield_pct'],
            })

        f = excelize.new_file()
        f.set_sheet_name("Sheet1", "Batch Report")
        header_style = make_header_style(f, 11)
        data_style = make_data_style(f)

        headers = ['文件名', '程序', '格式', '总数', 'Pass', 'Fail', '良率']
        f.set_sheet_row("Batch Report", "A1", headers)
        f.set_cell_style("Batch Report", "A1", "G1", header_style)

        for r, p in enumerate(phases, 2):
            row_vals = [
                p['filename'], p['program_name'], p['format'], p['total'],
                p['pass_count'], p['fail_count'], f"{p['yield_pct']}%",
            ]
            f.set_sheet_row("Batch Report", f"A{r}", row_vals)
        if phases:
            f.set_cell_style("Batch Report", "A2", f"G{len(phases) + 1}", data_style)

        fname = render_export_filename(
            request.user, 'batch_report', 'xlsx',
            {**base_export_context(request.user),
             'batch_name': request.data.get('batch_name', ''),
             'file_count': len(phases)},
        )
        excel_bytes = save_excelize(f)
        # 个人中心产物登记（spec §4）：source_label = 请求里的批次名（可为空）。
        artifact = persist_artifact(
            request.user, 'batch_report_excel', fname, excel_bytes,
            source_label=request.data.get('batch_name', ''))
        return artifact_file_response(
            artifact, fname,
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            excel_bytes)
