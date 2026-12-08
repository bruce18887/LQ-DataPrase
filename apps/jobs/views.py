"""`/api/v1/jobs/` —— 提交、轮询、下载、取消。

三条硬口径：

* **提交只拿号**：202 + `job_id`，请求线程不碰计算（这是本片存在的唯一理由）。
* **越权一律 404**，不是 403 —— 作业 id 是自增的，403 等于告诉别人「这个 id 真的存在」。
* **进程池建不起来时降级成今天的同步导出**（200 + 文件流 + `X-Job-Fallback: 1`），
  而不是 500、也不是排队等一个永远不会有 worker 来领的作业。
"""

import os

from django.conf import settings
from django.db.models import Q
from django.http import FileResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import status as http_status
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.services import provision_user_setting
from apps.common.admission import heavy_slot
from apps.common.errors import error_response
from apps.common.exceptions import ServerBusy
from apps.common.export_naming import base_export_context, render_export_filename
from apps.common.params import parse_positive_int
from apps.datafiles.models import DataFile
from apps.datafiles.utils import resolve_file_path
from apps.jobs import executor
from apps.jobs.models import TERMINAL_STATUSES, Job
# 共享存储配额（spec 2026-12-08 §5，T6）：提交前的最后一道闸，在参数/文件校验之后、
# 建 Job 行之前 —— 超限请求不落一个永远产不出文件的 pending 行。
from apps.personal.quota import quota_exceeded_response
from apps.sftp.downloads import batch_download_dir, clamp_timeout as sftp_clamp_timeout

LIST_LIMIT = 50
# 一次晶圆图导出的片数上限：每片 1–2 万格，100 片已是分钟级产物；再大就拆两本。
MAX_WAFER_FILES = 100

# kind → (export_naming 的类型键, 扩展名)。文件名的模板与占位符全走
# `apps/common/export_naming.py` 那一套（用户可在系统设置里改模板），这里只给键。
KIND_EXPORT_TYPE = {
    'export_excel': ('to_excel', 'xlsx'),
    'export_batch_charts': ('batch_charts', 'xlsx'),
    'export_html_report': ('html_report', 'html'),
}


ACTIVE_JOB_STATUSES = ('pending', 'running')


def _active_job_limit_error(user):
    """提交前的队列准入：单用户上限 → 429，全局上限 → 503。

    在**建 Job 行之前**判定：超限请求不该留下没人会领取的 pending 行。
    这是**软上限**：count 与 create 之间没有事务锁，并发提交的窗口内可能短暂
    超出上限，下一次提交即收敛；要做硬上限需事务级计数（`select_for_update`
    或单独计数表），代价与收益不成比例（桌面形态单进程单用户）。
    """
    per_user = settings.JOBS_MAX_ACTIVE_PER_USER
    mine = Job.objects.filter(
        owner=user, status__in=ACTIVE_JOB_STATUSES).count()
    if mine >= per_user:
        return error_response(
            'job_quota_exceeded',
            f'当前账号排队/运行中的作业已达上限（{per_user}），请等待完成后再提交',
            429)
    total_limit = settings.JOBS_MAX_ACTIVE_TOTAL
    total = Job.objects.filter(status__in=ACTIVE_JOB_STATUSES).count()
    if total >= total_limit:
        return error_response('server_busy', '服务器作业队列已满，请稍后重试', 503)
    return None


def _timeout_seconds(job: Job):
    """这条作业的超时（秒）。唯一事实源是 `executor.KIND_RUNNERS`，别在这里抄数字。

    遗留行可能带着早已下线的 kind：取不到就回 None —— 轮询页不该因为一条考古行
    500，前端把 None 当「不显示等待上限」。同理用 `get('timeout')` 而不是下标：
    kind 还在表里、但那张表没登记 timeout 时，同样只能回 None。
    """
    spec = executor.KIND_RUNNERS.get(job.kind)
    return spec.get('timeout') if spec else None


def _queue_position(job: Job) -> int:
    """同 owner、仍在排队的作业里，**比我早**的条数（0 = 下一个就轮到我）。

    「早」= `created_at` 更早；同刻按 `id` 更小 —— `auto_now_add` 只到微秒，批量
    建行撞同刻是常态，少了这道次序就会把同刻的几条算成并列或漏计。
    terminal 行恒 0：已经收场的作业没有队列可言，也不该让前端把 0 当成「排第一」。
    """
    if job.status in TERMINAL_STATUSES:
        return 0
    ahead = Q(created_at__lt=job.created_at) | (
        Q(created_at=job.created_at) & Q(pk__lt=job.pk))
    return Job.objects.filter(
        ahead, owner_id=job.owner_id,
        status__in=ACTIVE_JOB_STATUSES).count()


def _job_payload(job: Job, *, with_queue: bool = False) -> dict:
    """轮询契约。`timeout_seconds` 恒出现；`queue_position` 只在 `with_queue` 时出现。

    提交 202 返回的就是这一份（外加一个 `job_id`），与详情同形；两者每条都只算一次
    `count()`。列表页也走这里但**不**查队列：逐条 `count()` 就是 N+1，前端不需要按
    队列排序，字段缺席即「不显示」。
    """
    payload = {
        'id': job.id,
        'kind': job.kind,
        'status': job.status,
        'progress': job.progress,
        'error': job.error,
        'result_name': job.result_name,
        'created_at': job.created_at.isoformat() if job.created_at else None,
        'timeout_seconds': _timeout_seconds(job),
    }
    if with_queue:
        payload['queue_position'] = _queue_position(job)
    return payload


def _flatten_prefs(user, params, datafile, kind) -> dict:
    """把只有主进程才读得到的东西压成纯标量：文件名、DPI、CPK 阈值、隐藏列、时间戳。

    worker 禁 Django ⇒ 拿不到 `request.user.settings`。这些值必须在**提交那一刻**定死：
    用户排队期间改了 DPI 或阈值，作业不该据此出一份他没要求的产物
    （这也是 `params` 存快照而不是引用的同一个理由）。
    """
    from apps.common.user_settings import get_cpk_thresholds
    from apps.export.user_prefs import get_export_dpi
    from django.utils import timezone

    export_type, ext = KIND_EXPORT_TYPE[kind]
    # pptx 是 batch_charts 的一种 format：产物扩展名跟着走
    if kind == 'export_batch_charts' and str(params.get('format', 'xlsx')) == 'pptx':
        ext = 'pptx'
    settings_obj = getattr(user, 'settings', None)

    prefs = {
        'result_name': render_export_filename(
            user, export_type, ext,
            {**base_export_context(user),
             'filename': datafile.filename.rsplit('.', 1)[0]}),
        'hidden_columns': list(settings_obj.default_hidden_columns or [])
        if settings_obj else [],
    }
    if kind in ('export_batch_charts', 'export_html_report'):
        prefs['dpi'] = get_export_dpi(user)
        prefs['cpk_thresholds'] = tuple(get_cpk_thresholds(user))
    if kind == 'export_html_report':
        # 报告上的时间戳钉在提交那一刻，不随队列长度漂移
        prefs['generated_at'] = timezone.localtime(timezone.now()).strftime(
            '%Y-%m-%d %H:%M:%S')
    return prefs


def _build_task(kind, *, params, abs_path, fmt, job_id, owner_id, datafile, prefs):
    """按类型拼 task。只吃 `params` + `prefs`，不碰 request。"""
    if kind == 'export_excel':
        return executor.build_export_excel_task(
            params={**params, 'result_name': prefs['result_name']},
            abs_path=abs_path, fmt=fmt, hidden_columns=prefs['hidden_columns'],
            job_id=job_id, owner_id=owner_id)
    if kind == 'export_batch_charts':
        return executor.build_batch_charts_task(
            params={**params, 'result_name': prefs['result_name']},
            abs_path=abs_path, fmt=fmt,
            job_id=job_id, owner_id=owner_id,
            dpi=prefs['dpi'], cpk_thresholds=prefs['cpk_thresholds'],
            chart_format='pptx' if str(params.get('format', 'xlsx')) == 'pptx' else 'xlsx',
            groups=params.get('groups'),
            max_items_per_sheet=params.get('max_items_per_sheet'))
    return executor.build_html_report_task(
        params={**params, 'result_name': prefs['result_name']},
        abs_path=abs_path, fmt=fmt, job_id=job_id, owner_id=owner_id,
        dpi=prefs['dpi'], cpk_thresholds=prefs['cpk_thresholds'],
        datafile=datafile, generated_at=prefs['generated_at'])


class JobSubmitView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, kind):
        spec = executor.KIND_RUNNERS.get(kind)
        if not spec:
            return error_response('unsupported_kind',
                                  f'{kind} 还不是可提交的作业类型', 400)
        if kind == 'export_wafer_maps':
            return self._submit_wafer_maps(request)
        if kind == 'sftp_download':
            return self._submit_sftp(request, spec)
        return self._submit_export(request, kind)

    # ── 晶圆图（输入是多片 CP 文件）────────────────────────────────
    def _submit_wafer_maps(self, request):
        """多片导出：`file_ids` 一次定死路径快照，worker 侧不再碰 ORM。

        `merge=true` 时 worker 把可解析的文件按 `created_at` 升序拼成**一片**
        （同坐标 keep last），要求至少 2 个文件；`created_at` 与 `merge` 都必须
        随快照进 task —— worker 读不到 DB，合并顺序只能由提交那一刻定死。

        无坐标列的文件在 worker 里跳过（此处不解析文件 —— 那正是作业化要避免的）；
        全都没有坐标时作业以「无坐标」失败。
        """
        raw = request.data.get('file_ids')
        if not isinstance(raw, list) or not raw:
            return error_response('param_required', '缺少 file_ids 参数')
        ids = []
        for value in raw:
            # 同一道严格解析闸门（ANALYSIS-5/S9，与 analysis 侧 `_load_df_from_request`
            # 共用 `parse_positive_int`）。旧的 `isinstance(value, bool)` + 裸 `int()`
            # 只挡住了 bool：`1.9` 被截成主键 1 静默导出别的片，`inf` 抛
            # OverflowError（不在 except 里）→ 500，`10**1000` 是合法 int 却把
            # 下面那条 `pk__in` 整条 SELECT 打成 OverflowError → 500（实测）。
            # 句子保持原样 —— 判据钉的就是这句，换成「也是 400」会被旁路防线蒙过。
            fid = parse_positive_int(value)
            if fid is None:
                return error_response('invalid_file_ids', 'file_ids 必须是文件 id 列表')
            if fid not in ids:
                ids.append(fid)
        if len(ids) > MAX_WAFER_FILES:
            return error_response('too_many_files', f'一次最多导出 {MAX_WAFER_FILES} 片')
        # merge 是「把所选文件按 created_at 拼成一片」，一片以下没有可拼的对象：
        # 闸在取文件之前（同本模块「非法请求不落 pending 行」的口径）。
        merge = str(request.data.get('merge', '')).lower() in {'1', 'true', 'yes'}
        if merge and len(ids) < 2:
            return error_response('need_at_least_2_files', '合并导出至少选择 2 个文件')

        rows = DataFile.objects.filter(pk__in=ids, owner=request.user).in_bulk()
        file_specs = []
        for fid in ids:
            df = rows.get(fid)
            if df is None:
                # 越权与不存在同码 404：不告诉别人「这个 id 真的存在」（同本模块头口径）
                return error_response('file_not_found', '文件不存在或无权访问', 404)
            abs_path = resolve_file_path(df.file_path)
            if not os.path.exists(abs_path):
                return error_response('file_not_found', f'{df.filename} 已不在磁盘上', 404)
            file_specs.append({'file_id': df.id, 'abs_path': abs_path,
                               'fmt': df.format_type, 'filename': df.filename,
                               # ISO 串进 task：worker 读不到 DB，合并顺序只能由快照定死
                               'created_at': df.created_at.isoformat()
                               if df.created_at else ''})

        resp = quota_exceeded_response(request.user)
        if resp:
            return resp
        limit_error = _active_job_limit_error(request.user)
        if limit_error is not None:
            return limit_error
        stamp = timezone.localtime(timezone.now()).strftime('%Y%m%d_%H%M%S')
        result_name = f'Wafer_Map_{stamp}.xlsx'
        job = Job.objects.create(
            owner=request.user, kind='export_wafer_maps', status='pending',
            params={'file_ids': ids, 'file_count': len(ids), 'merge': merge})
        task = executor.build_wafer_maps_task(
            file_specs=file_specs, result_name=result_name,
            job_id=job.id, owner_id=request.user.pk, merge=merge)
        return self._dispatch(job, task)

    # ── 导出类（输入是本库里的一个文件）────────────────────────────
    def _submit_export(self, request, kind):
        # 同一道严格解析（ANALYSIS-5/S9 的同族第四处，计划只点了 `_submit_wafer_maps`）：
        # 原始值直接进 `get_object_or_404(pk=...)` 时，`'abc'` / `'1.9'` / `[1]` 在
        # Django 的 `IntegerField.to_python` 里抛 ValueError → 500，`10**1000` 撞
        # SQLite 的整型范围，而 `1.9` / `True` 会被静默折成主键 1 —— 导出用户没选的那份数据。
        file_id = parse_positive_int(request.data.get('file_id'))
        if file_id is None:
            return error_response('file_id_invalid', 'file_id 必须是文件 id（正整数）')
        datafile = get_object_or_404(DataFile, pk=file_id, owner=request.user)
        abs_path = resolve_file_path(datafile.file_path)
        if not os.path.exists(abs_path):
            return error_response('file_not_found', '源文件已不在磁盘上', 404)

        # params 存**用户的请求参数**本身（除分组归一化外：groups /
        # max_items_per_sheet 会被校验后的值覆盖）；文件名/DPI/阈值等主进程偏好走
        # prefs，不进快照 —— 否则 GET /jobs/ 会把内部钳位值当作用户意图回显出去。
        params = {k: v for k, v in request.data.items() if k != 'result_name'}
        if kind == 'export_batch_charts':
            # 分组校验必须发生在**建作业行之前**：非法请求若先落一条 pending，
            # 用户拿到的就是一个永远跑不出产物的号。合法时把归一化结果写回
            # params，作业快照与 worker 收到的是同一份；没有分组则摘掉两个键，
            # 保持接线前的 payload 形状。
            from apps.export.grouping import GroupingError, normalize_batch_grouping
            try:
                groups, max_items = normalize_batch_grouping(
                    params.get('groups'), params.get('max_items_per_sheet'),
                    params.get('params') or [], str(params.get('format', 'xlsx')))
            except GroupingError as exc:
                return error_response(exc.code, None, 400, field=exc.field)
            if groups:
                params['groups'] = groups
                params['max_items_per_sheet'] = max_items
            else:
                params.pop('groups', None)
                params.pop('max_items_per_sheet', None)
        resp = quota_exceeded_response(request.user)
        if resp:
            return resp
        limit_error = _active_job_limit_error(request.user)
        if limit_error is not None:
            return limit_error
        prefs = _flatten_prefs(request.user, params, datafile, kind)
        job = Job.objects.create(owner=request.user, kind=kind,
                                 status='pending', params=params)
        task = _build_task(kind, params=params, abs_path=abs_path,
                           fmt=datafile.format_type, job_id=job.id,
                           owner_id=request.user.pk, datafile=datafile, prefs=prefs)
        return self._dispatch(job, task)

    # ── SFTP 批量下载（输入是远端一个目录）─────────────────────────
    def _submit_sftp(self, request, spec):
        from apps.jobs import sftp_job

        remote_path = request.data.get('path')
        if not remote_path:
            return error_response('param_required', '缺少 path 参数')

        limit_error = _active_job_limit_error(request.user)
        if limit_error is not None:
            return limit_error

        timeout_sec = request.data.get('timeout')
        if timeout_sec is None:
            # 「缺失即建」走 provision_user_setting（与 sftp 下载端点同一入口）：
            # 建行仍是模型默认值，只是把行钉回 request.user 的反向缓存。
            # created 可丢：defaults=None 时没有值要往那一行收敛。
            setting, _ = provision_user_setting(request.user)
            timeout_sec = setting.sftp_download_timeout
        timeout_sec = sftp_clamp_timeout(timeout_sec)

        # 「没连接」和「目录是空的」都是提交那一刻就能知道的事 —— 建一行 pending
        # 再让它在几分钟后 error，等于把即时错误伪装成异步进度。
        try:
            sftp = sftp_job._open_temp_sftp(request.user.pk)
        except sftp_job.SftpJobError as exc:
            return error_response(exc.code, 'SFTP 未连接，无法提交下载作业', 400)
        try:
            file_list = sftp_job.collect_remote_files(sftp, remote_path)
        finally:
            sftp.close()
        if not file_list:
            return error_response('no_data', '该目录下没有可下载的数据 CSV')

        try:
            # 与 SSE 端点同一份批次名规范化：remote_path 的末段不可信，
            # '..' / 分隔符 / 控制字符必须在建 Job 行之前拒绝。
            dir_name, _ = batch_download_dir(request.user, remote_path)
        except ValueError as exc:
            return error_response('validation_error', str(exc))
        resp = quota_exceeded_response(request.user)
        if resp:
            return resp
        job = Job.objects.create(
            owner=request.user, kind='sftp_download', status='pending',
            params={'path': remote_path, 'dir_name': dir_name,
                    'file_count': len(file_list), 'timeout_sec': timeout_sec})
        task = sftp_job.build_sftp_task(
            job_id=job.id, owner_id=request.user.pk, remote_path=remote_path,
            dir_name=dir_name, file_list=file_list, timeout_sec=timeout_sec)
        return self._dispatch(job, task)

    def _dispatch(self, job: Job, task: dict):
        if not executor.executor_available():
            return self._sync_fallback(job, task)
        try:
            executor.submit(job, task)
        except executor.PoolBroken:
            # `executor_available()` 判的是「池建不建得起来」，看不见「池里的子进程
            # 刚刚死掉」。少这一条，一次崩池会让此后每次提交都 500（2026-10-21 e2e
            # 现场实测），而进程活着 ⇒ systemd 的 Restart=always 也救不回来。
            return self._sync_fallback(job, task)
        except Exception:
            # 派发抛了非 PoolBroken 的异常：行已经建出来了（调用方先落 pending 再
            # 派发），留一个永远没人领的 pending 会永久占用用户的队列配额，而
            # `prune_jobs` 只收终态行 —— 先结算成 error 再上抛，交给统一 500 信封。
            Job.objects.filter(pk=job.pk, status='pending').update(
                status='error', error='作业派发失败，请重试',
                finished_at=timezone.now())
            raise
        job.refresh_from_db()
        # 202 就是**首份轮询 payload**：提交方拿号即能显示「前面还有几条」与「最多等多久」，
        # 不必等第一次轮询。`job_id` 额外保留一个 —— 前端 `classifySubmit` 只认这个键，
        # 直接返回整份 `_job_payload` 会把它挤掉。
        payload = _job_payload(job, with_queue=True)
        payload['job_id'] = job.id
        return Response(payload, status=http_status.HTTP_202_ACCEPTED)

    def _sync_fallback(self, job: Job, task: dict):
        """池建不起来时同步跑完 —— 行为退回作业化之前的今天，别 500。

        同步降级是**在请求线程里跑重活**，作业池不可用时它是唯一没被准入挡住的那条路
        （`executor_available()` 判 False 时连 `_dispatch` 都绕过去了），所以这里自己取
        同一个信号量：作业池一坏就被几十倍的重活压垮，正是准入要防的那件事。
        """
        entry = executor.KIND_RUNNERS[job.kind]['entry']
        try:
            with heavy_slot('sync_fallback'):
                result = entry(task)
        except ServerBusy:
            # 拒绝必须**先**把行结算掉再上抛：这条作业已经建出来了（`_submit_export`
            # 先落 pending 再派发），留一个永远没人领的 pending 行等于让用户对着
            # 「排队中」等一个不存在的 worker。上抛是为了拿到统一 503 信封。
            job.status, job.error = 'error', '服务器繁忙，请稍后重试'
            job.finished_at = timezone.now()
            job.save(update_fields=['status', 'error', 'finished_at'])
            raise
        except Exception as exc:
            job.refresh_from_db()
            if job.status in ('done', 'error'):
                # entry 自己已经把终态与人话写好了（下载类就是这样）：别覆盖
                return error_response('download_failed', str(exc), 500)
            job.status, job.error, job.finished_at = 'error', str(exc), timezone.now()
            job.save(update_fields=['status', 'error', 'finished_at'])
            return error_response('export_failed', f'导出失败：{exc}', 500)
        if result.get('downloadable') is False:
            # 下载类没有「一个可回传的文件」：同步跑完就报统计。
            # entry 不靠异常表达失败（全失败时它把「哪几只失败」写进了 error 字段），
            # 所以这里读行里的终态，别把它当成功返回。
            job.refresh_from_db()
            if job.status == 'error':
                return error_response('download_failed', job.error, 500)
            return Response({'job_id': job.id, 'status': job.status,
                             'file_count': result.get('file_count', 0),
                             'result_name': job.result_name,
                             'fallback': True})
        job.status, job.progress = 'done', 100
        job.result_path = executor._relativize(result['out_path'])
        job.result_name = os.path.basename(result['out_path'])
        job.started_at = job.finished_at = timezone.now()
        job.save(update_fields=['status', 'progress', 'result_path',
                                'result_name', 'started_at', 'finished_at'])
        # 产物登记（spec §4，T4）：降级是唯一**不经** `executor._write_back` 的完成
        # 通路（池建不起来时连 `submit()` 都绕过去了），少了这一句，降级导出的产物
        # 要等人工回填才出现在产物页。登记自己吞异常（best-effort 契约），这条
        # 200 文件流的语义不因它改变；函数内 import 保持服务层与本模块的解耦方向。
        from apps.personal.services import register_job_artifact
        register_job_artifact(job, result['out_path'])
        response = FileResponse(open(result['out_path'], 'rb'),
                                filename=job.result_name, as_attachment=True)
        response['X-Job-Fallback'] = '1'
        return response


class JobDetailView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, pk):
        job = get_object_or_404(Job, pk=pk, owner=request.user)
        return Response(_job_payload(job, with_queue=True))


class JobDownloadView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request, pk):
        job = get_object_or_404(Job, pk=pk, owner=request.user)
        if job.status != 'done' or not job.result_path:
            return error_response('job_not_ready', '作业还没产出结果', 404)
        if job.kind == 'sftp_download':
            # 批量下载的产物已经**当场注册进用户库**了，没有「一个可再下载的文件」。
            # 这里返回 409 而不是伪造一个 zip：那只是把刚落盘的东西再打包一遍。
            return error_response('not_a_file_result',
                                  '该作业的产物已注册进数据库，请到批次数据查看', 409)
        abs_path = resolve_file_path(job.result_path)
        if not os.path.exists(abs_path):
            return error_response('result_missing', '结果文件已不在磁盘上', 404)
        return FileResponse(open(abs_path, 'rb'), filename=job.result_name,
                            as_attachment=True)


class JobCancelView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request, pk):
        job = get_object_or_404(Job, pk=pk, owner=request.user)
        if job.status == 'running':
            # 「排队中」在库里就是 running（`submit()` 在同一次请求里推的状态），
            # 所以旧那版只认 pending 的口径等于「凡走 API 提交的作业都取消不了」。
            # 可取消判据在 executor 那边，而且**窗口很窄**，别在注释里把它写成「排队中
            # 一律可取消」：`ProcessPoolExecutor` 在把工作项推进 bounded call queue
            # （容量 `MAX_POOL_WORKERS + EXTRA_QUEUED_CALLS`，本机 4+1=5）那一刻就把父
            # future 翻成 RUNNING，而 RUNNING 不可取消 ⇒ 并发 ≤5 条时这里仍是恒 409，
            # 只有排在第 6 条以后的（future 仍 PENDING、从未进过任何 worker）才走 200。
            # 判 False / 缺席就 409 不许改：那两种形态里作业要么已进 worker（杀掉留半个
            # 文件），要么压根不在本进程的池里（同步降级、别的机器）—— 提前判死是骗用户。
            if executor.cancel_queued(job.pk):
                job.refresh_from_db()
                return Response(_job_payload(job))
        elif job.status == 'pending':
            # 没进过池的行（别的进程建的、或建完还没提交）：直接终态，不看 `_in_flight`。
            job.status, job.finished_at = 'cancelled', timezone.now()
            job.save(update_fields=['status', 'finished_at'])
            return Response(_job_payload(job))
        # 409 只这一处：`cancel_queued` 判 False 与「行已是终态」说的是同一句话，
        # 写两份就会有一份漂移（文案取自库里那行，不落库、不改状态）。
        return error_response('not_cancellable',
                              f'{job.status} 的作业不能取消', 409)


class JobListView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        rows = Job.objects.filter(owner=request.user)[:LIST_LIMIT]
        return Response({'results': [_job_payload(job) for job in rows]})
