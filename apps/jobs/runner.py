"""作业 worker 的入口函数（**禁止 import Django**）。

本模块被 `ProcessPoolExecutor` 的 spawn 子进程导入，子进程里没有 `django.setup()`，
任何 Django 依赖都会让它起不来。`apps/jobs/tests_jobs.py` 的
`WorkerModuleIsolationTests` 钉的就是这条约束 —— 它不是风格偏好，是这片设计的前提。

唯一被允许的例外是**函数体内**、且以 app registry 就绪为闸的那一次 import
（`_app_registry_ready` → `media_publish.publish_media_part`，OPS-6 C2 的原子发布）：
模块顶层的 Django 面仍是零，子进程里那道闸判 False，走无锁的同目录 `os.replace` 发布。
两侧都有判据（`test.backend.test_jobs_artifact_publish`），不是「import 不动就算没依赖」。

因此任务参数只允许纯数据（绝对路径字符串、格式名、标量、可 pickle 的 dict/list），
 DataFrame 由 worker 自己解析：275MB 的帧跨进程边界序列化比渲染本身还贵，
 而「主进程一次都不解析」正是作业化想要的效果。
"""

import gc
import logging
import os
import time
from types import SimpleNamespace

import pandas as pd

logger = logging.getLogger(__name__)

from apps.analysis.services.statistics import (
    compute_uph, filter_bin1_rows, get_coord_columns, get_site_column)
from apps.common.user_settings import CpkThresholds
from apps.dashboard.services import compute_dashboard_summary
from apps.datafiles.parsers import get_parser
# 具体模块导入（不用 data_services 包）：包 __init__ 会把 correlation/multi_lot
# 一族一起拉进来，worker 的 Django-free 面越小越安全（同上方 export 门面的理由）。
from apps.analysis.services.data_services.wafer_map import compute_wafer_map_data
from apps.export.wafer_map_export import build_wafer_map_workbook
from apps.datafiles.parsers.base import SYSTEM_COLUMNS
# 刻意**不**走 `apps.export.export_complete` 那个门面：它会带上
# export_batch_charts_xlsx → apps.common.user_settings → apps.accounts.models，
# 于是 worker 在子进程里 import 期就撞上未配置的 Django（这条由
# `tests_jobs.WorkerModuleIsolationTests` 钉住，它就是从这里第一次抓到违规的）。
# 直接导入具体模块是唯一 Django-free 的通路。
from apps.export.columns import DEFAULT_CHART_PARAMS, measurable_numeric_columns
from apps.export.export_batch_charts_xlsx import build_batch_charts_xlsx_with_charts
from apps.export.export_ppt import build_batch_charts_pptx
from apps.export.export_xlsx_optimized import export_to_xlsx_optimized
from apps.export.filters import apply_export_filters
from apps.export.grouping import DEFAULT_MAX_ITEMS_PER_SHEET
from apps.export.html_report import build_single_html_report

# 进度侧车：worker 没有 Django、写不了 DB，就把百分比落进作业目录里一个小文件，
# 主进程轮询器读它再写回 Job.progress。比 multiprocessing.Manager 便宜得多
# （不必为每个池再起一个 manager 进程），且 worker 崩了文件还在 —— 天然是「最后已知进度」。
PROGRESS_FILENAME = '.progress'

#: 产物 staging 的中缀（OPS-6 C2）：`export.xlsx` 先写成 `export.xlsx.part`，
#: 再由一次 `os.replace` 发布成最终名。备份 tar 期间能拍到的只有 `.part`。
ARTIFACT_PART_SUFFIX = '.part'

#: 发布改名撞上「目标被尚未释放的句柄占着」时的重试预算（只针对 Windows 的
#: `PermissionError`，理由见 `_publish_part`；累计 0.05+0.1+0.2+0.4 = 0.75s 睡眠）。
PUBLISH_RETRY_ATTEMPTS = 5
PUBLISH_RETRY_BASE_DELAY = 0.05


def progress_path_for(out_path: str) -> str:
    return os.path.join(os.path.dirname(out_path), PROGRESS_FILENAME)


def write_progress(path: str, done: int, total: int) -> int:
    """把 `done/total` 折成 1–100 写进侧车文件，返回写入的百分比。

    两条都是被 e2e 逼出来的，不是预防性铺陈：
    * **目录得自己建** —— 作业目录原本只在写结果时才创建，而进度从第一秒就要写，
      于是第一次写就 FileNotFoundError ⇒ worker 死掉、前端永远等不到下载事件。
    * **写失败要吞掉** —— 进度是装饰性的，只读盘/被锁这类故障不该让一次导出失败。
    """
    percent = max(1, min(100, int(round(done * 100 / max(1, total)))))
    try:
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, 'w', encoding='utf-8') as fh:
            fh.write(str(percent))
    except OSError:
        logger.warning('jobs progress write failed: %s', path, exc_info=True)
    return percent


def read_progress(path: str) -> int:
    """读侧车文件。读不到就当 0 —— 进度缺失不该让作业看起来失败。"""
    try:
        with open(path, encoding='utf-8') as fh:
            return max(0, min(100, int((fh.read() or '0').strip())))
    except (OSError, ValueError):
        return 0


def _parse_and_filter(task: dict):
    """解析 + 可选 bin==1 过滤（与同步端点同口径，顺序也一致）。"""
    df, metadata = get_parser(task['fmt']).parse(task['abs_path'])
    if task.get('data_only_bin1'):
        df = filter_bin1_rows(df, metadata)
    return df, metadata


def _datafile_proxy(task: dict):
    """compute_dashboard_summary / pptx 只要 id / filename / program_name 三个字段。

    主进程把它们塞进 task，worker 这里重组成属性对象 —— 于是 worker 不必 import
    DataFile（那是 Django 模型），而报表里出现的文件号与名字仍与提交时一致。
    """
    d = task.get('datafile') or {}
    return SimpleNamespace(id=d.get('id', 0), filename=d.get('filename', ''),
                           program_name=d.get('program_name', ''))


def warmup_imports() -> int:
    """进程池建好后立刻跑一次：在本进程里 import pandas/matplotlib。

    收益是亚秒级（`ProcessPoolExecutor(8)` 冷启实测 0.64–1.15s，见
    `docs/reference/perf-baseline-2026-10-17.md` §4），留着是因为免费，
    且它把第一次真实导出的尾延迟抹平。别把它写成 P3 的主要收益。
    """
    import matplotlib  # noqa: F401
    import pandas  # noqa: F401
    matplotlib.use('Agg')
    return 1


def _write_out(payload: bytes, out_path: str) -> int:
    """把产物落到 `out_path`：**先写兄弟 `*.part`，再一次 `os.replace` 发布**（OPS-6 C2）。

    直写最终名的形状是「open(最终名,'wb') → 写一半 → 异常/被杀」，于是最终名下能长期躺着
    一个截断的 xlsx/png，而 `backup_media` 把 `media/jobs/` 整层 tar 走 —— 按
    `apps/common/media_coordinator.py` 模块头的话说，「tar 拍到半截文件」是那一族状态里
    **唯一没有收敛路径**的（孤儿文件/删一半的行都由一致性检查收，半截归档不会）。改成
    staging + 一次改名之后，最终名下只可能出现「还没有」与「完整」两种状态。

    两条契约被判据钉住（`test.backend.test_jobs_artifact_publish`）：
    * **文件名与字节逐字不变** —— 产物是按名字被 `JobDownloadView` 回传给用户的；
    * 失败时 `*.part` 一定被清掉，绝不把 staging 留在最终名旁边。

    锁：本进程有 app registry 时发布走 `media_publish.publish_media_part`（`media_guard`
    内一次 `os.replace`）；池子进程里没有那把锁可取（见 `_app_registry_ready`），但同目录
    `os.replace` 本身就是一次原子改名，「拍到半截」这条不变式照样成立，缺的只是与删除/移动
    的交错顺序（已记为工单，见该函数 docstring）。
    """
    out_dir = os.path.dirname(out_path) or '.'
    os.makedirs(out_dir, exist_ok=True)
    part_path = os.path.join(out_dir, os.path.basename(out_path) + ARTIFACT_PART_SUFFIX)
    try:
        with open(part_path, 'wb') as fh:
            fh.write(payload)
        _publish_part(part_path, out_path)
    except BaseException:
        _discard_part(part_path)
        raise
    return os.path.getsize(out_path)


def _publish_part(part_path: str, out_path: str) -> None:
    """把 staging 的 `*.part` 发布成最终名 —— 有界重试的那一次改名。

    两条通路做的是同一件事，区别只在有没有那把 media 锁（见 `_app_registry_ready`）：
    Django 侧走 `media_publish.publish_media_part`（`media_guard` 内一次 `os.replace`），
    池子进程走裸 `os.replace`。**调用点写成字面模块属性**（不是拿回来的函数变量），
    静态审计 `test.backend.test_media_guard_sites` 才认得出这是一个受锁原语站点。
    **重试放在锁外面**：每趟重新取锁，睡眠期间不占着备份/删除路径。

    为什么要重试：Windows 上 `MoveFileEx(REPLACE_EXISTING)` 在目标文件被**另一个尚未释放
    的句柄**占着时报 `PermissionError [WinError 5]`（同一个文件用 `open(path,'wb')` 却写得
    动 —— 改名要的是 DELETE 访问权，本机实测 2026-11-30），而「刚写完还没落定」的句柄
    （防病毒实时扫描、本进程里还没被代际回收的响应对象）通常在一两趟内就消失。这不是新
    形状：`prune_jobs` 的模块 docstring 记的就是同一族平台不对称（Windows 上打开的句柄让
    `os.unlink` 失败）。**POSIX 上覆盖一个正被打开的文件是允许的**，Linux 部署档因此
    永远走不到这条重试。

    重试只治「占用」，不治「别的故障」：目标名根本不存在时 `PermissionError` 一定是别的
    问题（权限/只读盘），当场 raise，别把睡眠烧在没用的重试上。
    """
    delay = PUBLISH_RETRY_BASE_DELAY
    for attempt in range(PUBLISH_RETRY_ATTEMPTS):
        try:
            if _app_registry_ready():
                from apps.datafiles.views import media_publish
                media_publish.publish_media_part(part_path, out_path,
                                                 context='jobs artifact publish')
            else:
                os.replace(part_path, out_path)      # 同目录改名 = 原子发布（无锁，理由同上）
            return
        except PermissionError as exc:
            if not os.path.exists(out_path):
                raise
            if attempt == PUBLISH_RETRY_ATTEMPTS - 1:
                raise
            if attempt == 0:
                # 第一趟先做一次代际回收再睡：Windows 上最常见的那个「别的句柄」是本进程
                # 里还在循环引用中的 `FileResponse`（`_resource_closers` 要等对象被回收才
                # close，实测 2026-11-30 的 `apps/jobs/views.py::_sync_fallback` 就是它），
                # 只 `time.sleep` 不分配对象 ⇒ gc 根本不会跑 ⇒ 重试全程都在等一个不会来的
                # 释放。回收失败/没用都不影响后面的退避。
                gc.collect()
            logger.warning('jobs artifact publish retry %s (%s): %s',
                           attempt + 1, out_path, exc)
            time.sleep(delay)
            delay *= 2


def _discard_part(part_path: str) -> None:
    """发布失败/中断后清掉 `*.part`（best-effort：清理失败不许盖掉原始异常）。

    Django 侧的等价物是 `media_publish.discard_media_part`；这里不 import 它，因为它所在
    的包在 pool 子进程里 import 不起来（app registry 未就绪），而本函数主要服务的正是
    那个子进程。语义逐字一致（`os.path.exists` → `os.remove` → 吞 `OSError`）。
    """
    try:
        if os.path.exists(part_path):
            os.remove(part_path)
    except OSError:
        logger.warning('jobs staging part cleanup failed: %s', part_path, exc_info=True)


def _app_registry_ready() -> bool:
    """本进程能不能 import `apps.datafiles.views`（≈ Django 已 setup 完）？

    `apps.common.media_coordinator` 的 import 链是
    ``media_coordinator → apps.common.exceptions → rest_framework.views →
    api_settings.DEFAULT_AUTHENTICATION_CLASSES → apps.accounts.authentication →
    django.contrib.auth.models``，2026-11-30 本机实测：在没有 `django.setup()` 的 spawn
    子进程里走这条链 import 就抛 `AppRegistryNotReady`。于是「worker 侧接 media 锁」不是
    一个接线问题而是**前提不成立** —— 硬接的代价是每一次池内导出都失败。

    本函数因此只在 Django 已就绪的进程里给出加锁通路（同步降级
    `apps/jobs/views.py::_sync_fallback`、单测、任何 Django 侧调用），并把子进程的无锁
    原子发布明写在 `_write_out`/`_publish_part` 的 docstring 里，而不是留一句「已接锁」的
    假完整声明。判据：`test_jobs_artifact_publish.PoolChildPublishTests`（子进程仍原子发布、
    仍不留残片）、`WriteOutAtomicPublishTests.test_media_guard_holder_blocks_the_publish_with
    _typed_timeout` 与 `..._waits_for_the_holder_and_then_completes`（Django 侧真的排在锁上）。

    取向：只读 `settings.configured` / `apps.ready` 两个布尔属性，**不**用 try/except 把
    import 包住（那会把「协调器本身坏了」也一起吞成静默无锁，正是 OPS-6 禁止的「没拿到锁
    也继续写」的另一种形状）；`media_guard` 本身从不经过变量间接调用（静态审计
    `test.backend.test_media_guard_sites` 只认字面站点，间接调用等于把锁藏起来）。
    """
    try:
        from django.apps import apps
        from django.conf import settings
    except ImportError:
        return False
    return bool(settings.configured and apps.ready)


def run_export_excel(task: dict) -> dict:
    """解析 → 应用与表格一致的网格筛选 → 写 xlsx。返回 `{out_path, bytes_written}`。

    `task` 的字段由主进程 `apps/jobs/executor.build_export_excel_task` 拼，
    那里才能读 Django（settings / DataFile / 用户设置）。
    """
    progress = task.get('progress_path') or progress_path_for(task['out_path'])
    write_progress(progress, 1, 3)
    df, metadata = _parse_and_filter(task)
    write_progress(progress, 2, 3)
    export_df = apply_export_filters(df, metadata, task['filters'])
    payload = export_to_xlsx_optimized(
        export_df, metadata, hidden_columns=task['hidden_columns'],
        collapse_stats=True)
    size = _write_out(payload, task['out_path'])
    write_progress(progress, 3, 3)
    return {'out_path': task['out_path'], 'bytes_written': size,
            'progress_percent': 100}


def run_export_batch_charts(task: dict) -> dict:
    """批量图表：xlsx 与 pptx 两种产物，参数缺省时在 worker 侧算默认列表。

    `workers=1` 是硬要求：本函数已经跑在常驻作业池的子进程里，
    builder 里那一层渲染池若照默认开 8，就是 4×8=32 个 Python 进程（每个常驻
    150–250MB）。并行度只在作业池那一层给，这里串行渲染。
    """
    progress = task.get('progress_path') or progress_path_for(task['out_path'])
    df, metadata = _parse_and_filter(task)
    fmt = metadata.get('format', task['fmt'])

    params = list(task.get('params') or [])
    if not params:
        # 与同步端点同一条默认口径（views 里那段是同一个函数、同一个 exclude）
        params = measurable_numeric_columns(
            df, exclude=SYSTEM_COLUMNS.get(fmt, []))[:DEFAULT_CHART_PARAMS]

    thresholds = CpkThresholds(*task['cpk_thresholds'])
    show = {k: task[k] for k in ('show_limit', 'show_3sigma', 'show_4sigma',
                                 'show_6sigma', 'show_normal', 'show_kde')}
    write_progress(progress, 1, 3)

    total = max(1, len(params))

    def _cb(done: int, _total=total, _p=progress):
        write_progress(_p, done, _total)

    if task.get('chart_format') == 'pptx':
        payload = build_batch_charts_pptx(
            _datafile_proxy(task), df, metadata, params, **show,
            dpi=task['dpi'], cpk_thresholds=thresholds,
            progress_cb=_cb)
    else:
        payload = build_batch_charts_xlsx_with_charts(
            df, metadata, params, site_col=get_site_column(df), **show,
            dpi=task['dpi'], cpk_thresholds=thresholds,
            workers=1, progress_cb=_cb,
            groups=task.get('groups'),
            max_items_per_sheet=task.get('max_items_per_sheet', DEFAULT_MAX_ITEMS_PER_SHEET))

    size = _write_out(payload, task['out_path'])
    write_progress(progress, 3, 3)
    return {'out_path': task['out_path'], 'bytes_written': size,
            'progress_percent': 100}


def run_export_wafer_maps(task: dict) -> dict:
    """多片晶圆图 Summary xlsx：逐文件解析 → 取有效坐标点 → 统一排版。

    无坐标列的文件跳过（CP 以外格式混进来是常态）；**全部**没有坐标时抛错，
    让作业以一句人话失败，而不是产出一本只有表头的空工作簿。

    `task['merge']` 为真时走 :func:`_run_merged_wafer_map`（多文件拼成一片）。
    """
    progress = task.get('progress_path') or progress_path_for(task['out_path'])
    specs = task.get('file_specs') or []
    if task.get('merge'):
        return _run_merged_wafer_map(task, specs, progress)
    total_units = max(1, len(specs)) * 2     # 解析一半、排版一半
    records, skipped = [], []
    for i, spec in enumerate(specs, 1):
        df, metadata = get_parser(spec['fmt']).parse(spec['abs_path'])
        x_col, y_col = get_coord_columns(df)
        if not x_col or not y_col:
            skipped.append(spec.get('filename') or os.path.basename(spec['abs_path']))
            write_progress(progress, i, total_units)
            continue
        wm = compute_wafer_map_data(df, metadata, None, 'result', x_col, y_col)
        records.append({
            'wafer_id': os.path.splitext(
                spec.get('filename') or os.path.basename(spec['abs_path']))[0],
            'device_name': metadata.get('device_name', ''),
            'lot_id': metadata.get('lot_id', ''),
            'points': wm['points'],
            'stats': wm['stats'],
        })
        write_progress(progress, i, total_units)

    if not records:
        detail = f'（已跳过 {len(skipped)} 个无坐标文件）' if skipped else ''
        raise ValueError('所选文件都不含坐标列（X_COORD/Y_COORD），无法导出晶圆图' + detail)

    base = max(1, len(specs))

    def _cb(done_cells: int, total_cells: int):
        write_progress(progress, base + int(done_cells * base / max(1, total_cells)), total_units)

    payload = build_wafer_map_workbook(records, progress_cb=_cb)
    size = _write_out(payload, task['out_path'])
    write_progress(progress, total_units, total_units)
    return {'out_path': task['out_path'], 'bytes_written': size,
            'progress_percent': 100}


def _run_merged_wafer_map(task: dict, specs, progress) -> dict:
    """合并模式：可解析文件按 `created_at` 升序拼接 → 同坐标 keep last → 一片。

    口径与 `apps/analysis/views/wafer_multi_views.py` 的合并分支同源：
    * 顺序只认 `created_at`（iso 串，缺失当空串排最前），**不认请求顺序**；
    * 同一坐标由 ``compute_wafer_map_data`` 内部的 ``dedupe_by_coordinate``
      按拼接后行序 ``keep='last'`` 取较晚文件的最新测量；
    * 显式传 ``dedupe_min_ratio=0.0``：N 份共用同一网格时唯一坐标占比约 1/N，
      单图的 0.2 比例闸会把真实复测整表 no-op（「至少 2 个唯一坐标」仍兜底）。
    * X/Y 列名必须逐字相同（不同名硬拼会把两个坐标系叠成一张假图）；不同名与
      「全无坐标」都抛一句人话，作业以 error 收场而不是产出错图。
    """
    total_units = max(1, len(specs) + 1)     # 解析 N 份 + 排版 1 份
    parsed, skipped = [], []
    for i, spec in enumerate(specs, 1):
        df, metadata = get_parser(spec['fmt']).parse(spec['abs_path'])
        x_col, y_col = get_coord_columns(df)
        write_progress(progress, i, total_units)
        if not x_col or not y_col:
            skipped.append(spec.get('filename') or os.path.basename(spec['abs_path']))
            continue
        parsed.append((spec, df, metadata, x_col, y_col))

    if not parsed:
        detail = f'（已跳过 {len(skipped)} 个无坐标文件）' if skipped else ''
        raise ValueError('所选文件都不含坐标列（X_COORD/Y_COORD），无法导出晶圆图' + detail)
    cols = {(x_col, y_col) for _spec, _df, _meta, x_col, y_col in parsed}
    if len(cols) != 1:
        raise ValueError('合并导出要求所有文件使用相同的 X/Y 列名')
    x_col, y_col = cols.pop()

    ordered = sorted(parsed, key=lambda item: item[0].get('created_at') or '')
    merged = pd.concat([item[1] for item in ordered], ignore_index=True)
    wm = compute_wafer_map_data(merged, ordered[-1][2], None, 'result',
                                x_col, y_col, dedupe_min_ratio=0.0)
    first = ordered[0][0]
    first_stem = os.path.splitext(
        first.get('filename') or os.path.basename(first['abs_path']))[0]
    latest = ordered[-1][2]
    records = [{
        'wafer_id': f'{first_stem}_merged',
        'device_name': latest.get('device_name', ''),
        'lot_id': latest.get('lot_id', ''),
        'points': wm['points'],
        'stats': wm['stats'],
    }]
    payload = build_wafer_map_workbook(records)
    size = _write_out(payload, task['out_path'])
    write_progress(progress, total_units, total_units)
    return {'out_path': task['out_path'], 'bytes_written': size,
            'progress_percent': 100}


def run_export_html_report(task: dict) -> dict:
    """HTML 报告：复用 `/summary/` 同一份 `compute_dashboard_summary`，杜绝数字漂移。

    `generated_at` 由主进程算好传进来 —— 报告上的时间戳必须钉在**提交那一刻**，
    否则用户看到的生成时间会随队列长度漂移。
    """
    progress = task.get('progress_path') or progress_path_for(task['out_path'])
    df, metadata = _parse_and_filter(task)
    write_progress(progress, 1, 3)
    thresholds = CpkThresholds(*task['cpk_thresholds'])
    payload = compute_dashboard_summary(
        df, _datafile_proxy(task), task['fmt'], metadata, thresholds=thresholds)
    uph = compute_uph(df, metadata)
    write_progress(progress, 2, 3)
    html = build_single_html_report(
        payload, metadata, uph, dpi=task['dpi'],
        generated_at=task['generated_at'])
    size = _write_out(html.encode('utf-8'), task['out_path'])
    write_progress(progress, 3, 3)
    return {'out_path': task['out_path'], 'bytes_written': size,
            'progress_percent': 100}
