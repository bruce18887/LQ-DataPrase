"""按用户保留期清理**同步产物**与活动历史（spec 2026-12-08 §5，计划 Task 7）。

保留期口径只有一处：``effective_retention_days`` = 
``min(UserSetting.artifact_retention_days（默认 7，钳 1–30）, cap_days)``。
``cap_days`` 是运维给的**全局上限**（``prune_personal --days`` / ``prune_jobs --days``），
允许 0（测试与运维的全清口径）；用户设置只能**缩短**保留期，不能越过上限延长。

清理范围（三条边界都在判据里点名）：

* 只清 ``job__isnull=True`` 的 ``Artifact``：作业类产物行的删除归 ``prune_jobs``
  的行索引（``jobs/<owner>/<id>/`` 目录由它自己的行删，见该命令的模块 docstring）。
* 只清 ``created_at < now - effective`` 的产物行与 ``day < today - effective`` 的活动行；
  活动口径用 ``localdate``，与活动列表（``views._activity_results``）同源。
* 删除目标围栏在 ``jobs/<owner>/artifacts/`` 之内（同步产物的唯一写入面，
  ``services.persist_artifact`` 的布局）。库里的 ``rel_path`` 是自由字符串，
  越界（含指向别人 owner 子树、绝对路径、``..``）一律 **fail-closed**：行与文件
  都留着并计入 ``kept``，绝不把「删一行」变成「删别处一个文件」。

KEPT 语义（照 ``prune_jobs``）：文件删不掉（``OSError``）⇒ **行保留**并计入
``kept``，下一轮按同一个 ``rel_path`` 再试 —— 行是路径的唯一索引，行一没就再没有
东西能推出那个文件。文件本就不在 ⇒ 行照删（「本来就没有」不是失败）。
``media_guard(context='prune_personal')`` 只包住落盘的那一步（``os.remove`` + 空父目录
``rmdir`` 到 ``artifacts_root`` 的**下一层**为止 —— 根目录本身永不删，见
``_remove_empty_dirs`` 的 docstring）；等锁超时（``MediaLockTimeout``）不是 ``OSError``，
会冒到调用方（命令翻成 ``CommandError``、惰性清理只 warning），此刻一次删除都还没开始，
行与文件原样留着。

惰性清理: ``maybe_lazy_sweep`` 由本人 activity/artifacts 的 GET 入口各调一次：进程内
``(user_id → 已扫日期)`` + 锁去重，同一天只扫一次；失败也记日期（否则每个请求都会重试
同一件失败的事，形成请求风暴）。它走**独立的短锁窗口**（``LAZY_SWEEP_LOCK_TIMEOUT``：
备份持锁时 GET 不该被挂住半分钟，超时只 warning + 记当天，不重试）。管理员跨用户读取
**不**触发（不能在别人的浏览里删别人的文件）。进程重启后内存态清零 ⇒ 当天首个请求重扫
一次，代价有界（只扫当前用户）。
"""

import logging
import os
import threading
from datetime import date, timedelta

from django.contrib.auth import get_user_model
from django.utils import timezone

from apps.common.media_coordinator import media_guard
from apps.datafiles.utils import resolve_file_path

from .models import Artifact, FileActivity
from .services import artifacts_root

logger = logging.getLogger(__name__)

#: 用户设置缺行/为空的回落值；与 ``UserSetting.artifact_retention_days`` 的默认同值。
RETENTION_DEFAULT = 7
#: 用户设置的合法区间（序列化层钳同一段；这里再钳一次是防库里的脏值）。
RETENTION_MIN = 1
RETENTION_MAX = 30
#: 惰性清理的全局上限（与部署模板的 ``prune_personal --days=30`` 同口径）。
LAZY_SWEEP_CAP_DAYS = 30
#: 惰性清理等 media 锁的上限（秒）：这里在用户 GET 的请求线程上，默认 30s 会让页面
#: 在备份持锁期间挂住；2s 拿不到就放弃（只 warning、当天不再试），下一次请求再按
#: 同一套去重逻辑等第二天。命令层仍用默认 30s（批处理可以等）。
LAZY_SWEEP_LOCK_TIMEOUT = 2.0

#: 进程内「用户 → 已扫日期」；值得跨请求保留，所以是模块级而非 request 级。
_sweep_state: 'dict[int, date]' = {}
_sweep_lock = threading.Lock()


def effective_retention_days(user, cap_days):
    """用户有效保留期（天）：``min(用户设置, 全局上限)``，用户设置先钳 1–30。

    缺设置行 / 空值回 ``RETENTION_DEFAULT``；``cap_days=0`` 合法（全清）。
    """
    setting = getattr(user, 'settings', None)
    days = getattr(setting, 'artifact_retention_days', RETENTION_DEFAULT) or RETENTION_DEFAULT
    try:
        days = int(days)
    except (TypeError, ValueError):
        days = RETENTION_DEFAULT
    days = max(RETENTION_MIN, min(RETENTION_MAX, days))
    return min(days, max(0, int(cap_days)))


def _norm(path):
    return os.path.normcase(os.path.realpath(path))


def _within_artifacts_root(abs_path, root):
    """``abs_path`` 是否落在该用户的 ``artifacts_root`` 之内（带 ``os.sep`` 边界）。"""
    if not abs_path:
        return False
    real = _norm(abs_path)
    base = _norm(root)
    return real == base or real.startswith(base + os.sep)


def _remove_empty_dirs(start_dir, stop_dir):
    """从 ``start_dir`` 逐级 ``rmdir`` 空目录，**停在** ``stop_dir`` 之内（根永不删）。

    每个产物独占一个 ``<stamp>-<uuid8>`` 子目录，文件删掉后那一层就是空壳；留着只会
    让目录数随导出次数线性增长。失败（非空：有别的残留；或权限）静默停下即可 ——
    文件已删，目录残留不承载任何行索引。

    **``stop_dir``（= 该用户的 ``artifacts_root``）本身永不 ``rmdir``**：并发的一次
    ``services.persist_artifact`` 可能刚在这个根下 ``makedirs`` 出新 stamped 目录，
    两句之间把根删掉就是「建了又被删」的窄竞态（那一发导出静默丢失，且盘上留下
    一条指向不存在文件的产物行）。根目录空着不花什么代价，交给下次导出复用。
    """
    stop = _norm(stop_dir)
    cur = os.path.normpath(start_dir or '')
    while cur:
        if _norm(cur) == stop:
            return
        try:
            os.rmdir(cur)
        except OSError:
            return
        parent = os.path.dirname(cur)
        if parent == cur:
            return
        cur = parent


def _prune_artifacts(user, cutoff, dry_run=False, lock_timeout=None):
    """删该用户过期的同步产物，返回 ``(removed_rows, kept_rows)``。"""
    root = artifacts_root(user.pk)
    removed = kept = 0
    rows = Artifact.objects.filter(
        owner=user, job__isnull=True, created_at__lt=cutoff)
    for artifact in rows.iterator():
        abs_path = resolve_file_path(artifact.rel_path)
        if not _within_artifacts_root(abs_path, root):
            # 库里的自由字符串，围栏只验归属 —— 越界一律不动（fail-closed）。
            logger.warning(
                '保留期清理跳过越界产物（artifact=%s, rel_path=%s）',
                artifact.pk, artifact.rel_path)
            kept += 1
            continue
        if dry_run:
            removed += 1
            continue
        if os.path.exists(abs_path):
            try:
                with media_guard(context='prune_personal',
                                 timeout=lock_timeout):
                    os.remove(abs_path)
                    _remove_empty_dirs(os.path.dirname(abs_path), root)
            except OSError:
                logger.warning(
                    '保留期清理未能删掉产物文件（artifact=%s）：%s',
                    artifact.pk, abs_path, exc_info=True)
                kept += 1
                continue
        artifact.delete()
        removed += 1
    return removed, kept


def prune_user(user, cap_days, now=None, dry_run=False, lock_timeout=None):
    """清一个用户的过期同步产物与活动行。

    返回 ``{'artifacts': 删掉的产物行数, 'kept': 文件没删掉而留下的行数, 'activities': 删掉的活动行数}``。
    ``dry_run=True`` 只统计（产物行数按「过期且在围栏内」计，活动行数按 queryset 计数），
    不动盘也不动库。

    ``lock_timeout`` 透传给 ``media_guard``（秒；``None`` = 模块默认 30s）：惰性清理走
    2s 的短窗口，命令层保持默认 —— 见 ``LAZY_SWEEP_LOCK_TIMEOUT`` 的注释。
    """
    if user is None or getattr(user, 'pk', None) is None:
        return {'artifacts': 0, 'kept': 0, 'activities': 0}
    now = now or timezone.now()
    effective = effective_retention_days(user, cap_days)
    artifacts, kept = _prune_artifacts(
        user, now - timedelta(days=effective), dry_run=dry_run,
        lock_timeout=lock_timeout)
    stale_activities = FileActivity.objects.filter(
        user=user, day__lt=timezone.localdate() - timedelta(days=effective))
    activities = (stale_activities.count() if dry_run
                  else stale_activities.delete()[0])
    return {'artifacts': artifacts, 'kept': kept, 'activities': activities}


def prune_all(cap_days, dry_run=False):
    """对「有同步产物或有活动行」的全部用户各跑一次 ``prune_user``。

    目标集合是两表的并集（不是只看产物 owner）：只有活动历史的用户也要被清到。
    返回逐用户汇总（含 ``username`` / ``user_id``），按用户名排序保证输出稳定。
    """
    owner_ids = set(
        Artifact.objects.filter(job__isnull=True)
        .values_list('owner_id', flat=True).distinct())
    user_ids = set(
        FileActivity.objects.values_list('user_id', flat=True).distinct())
    ids = owner_ids | user_ids
    if not ids:
        return []
    results = []
    for user in get_user_model().objects.filter(pk__in=ids).order_by('username'):
        stats = prune_user(user, cap_days, dry_run=dry_run)
        stats['username'] = user.username
        stats['user_id'] = user.pk
        results.append(stats)
    return results


def maybe_lazy_sweep(user):
    """跨天首次请求时对该用户跑一次 ``prune_user(user, 30)``；当天已扫直接返回。

    失败只 warning（本人页面不该因清理失败 500），但**日期照记**：同一天不再重试。
    等 media 锁只给 ``LAZY_SWEEP_LOCK_TIMEOUT``（2s）—— 备份持锁时 GET 不该被挂住；
    超时同属失败分支（warning + 记当天），不重试。
    返回 ``prune_user`` 的统计（当天已扫/失败时为 ``None``），供判据与日志使用。
    """
    uid = getattr(user, 'pk', None)
    if uid is None:
        return None
    today = timezone.localdate()
    with _sweep_lock:
        if _sweep_state.get(uid) == today:
            return None
        # 先记日期再扫：并发/失败都只允许同一天扫一次（失败重试风暴的反面）。
        _sweep_state[uid] = today
    try:
        return prune_user(user, LAZY_SWEEP_CAP_DAYS,
                          lock_timeout=LAZY_SWEEP_LOCK_TIMEOUT)
    except Exception:
        logger.warning('惰性保留期清理失败（user=%s）', uid, exc_info=True)
        return None
