"""启动清扫：回收上次异常退出留下的 staging 残留（白名单，``.bak-*`` 只报告不删）。

为什么需要它：本仓的写盘纪律是「先写暂存名、再原子改名」—— ``.upload-*.tmp``
（上传发布）、``.avatar-*.tmp``（头像原子写）、``*.part``（SFTP / 作业产物）、
``lqdp_export_*.xlsx``（excelize 中转）都只在**正常路径**上被清掉。进程被强杀
（Electron 强退、任务管理器结束进程、崩溃）时暂存名留在盘上：最终名侧没有半截文件
（OPS-6 已解决的那一半），但残片会一轮轮累积 —— ``.part`` 每轮都被 ``backup_media``
tar 走，``mpl_*``（matplotlib 的 ``MPLCONFIGDIR``，见 ``apps/export/chart_workers.py``）
在 spawn 的 worker 被杀时整目录留下。启动清扫是这个累积面的兜底。

规则（**白名单**，只认这些名字；其余一律不动）：

=================================  ==========================================
位置                               条件 → 动作
=================================  ==========================================
``MEDIA_ROOT/data/**``             ``*.part`` / ``.upload-*.tmp`` 超龄 → 删
``MEDIA_ROOT/data/**``             名字含 ``.bak-`` → **不删**，进 ``backups``
``MEDIA_ROOT/avatars/*``           ``.avatar-*.tmp`` 超龄 → 删
``temp_root``（只扫顶层）          ``mpl_*`` 目录 / ``lqdp_export_*.xlsx`` 超龄 → 删
=================================  ==========================================

``.bak-*`` 永远不删：它是 ``upload_publish`` 补偿路径上的**旧内容完整副本**，删掉就再
没有回滚路径（见 ``apps/datafiles/views/upload_publish.py`` 模块头）。``temp_root`` 是
系统共享目录，所以那里更只认两个自家前缀 —— 清扫器不是「清空 temp 目录」。

锁纪律：删除段整块落在 ``with media_guard(timeout=5, context='staging sweep')`` 内
（模块头规则 3：持锁只覆盖删除本身）。``dry_run=True`` 与「没有候选」都不取锁 ——
启动路径每次都会调它，无事可做时不该去和备份抢锁。两处删除调用（循环内一个
``os.remove``、一个 ``shutil.rmtree``）刻意**不藏进 helper**：
``test/backend/test_media_guard_sites.py`` 是按词法认这两个原语的。

诚实边界：清扫是 best-effort —— 单个失败的路径进 ``errors`` + ``logger.warning``
后继续下一个；取不到锁同样只记一条。两个启动入口（``standalone._bootstrap``、
影子 ``runserver``）因此都不会因为清扫失败而拒启。跨进程的staging 残片若被另一个
进程同时持有（例如正在写的 ``.part``），龄限（默认 24h）是唯一的保护 —— 别把它调小
到比一次长导出还短。不跟随目录符号链接，也不扫描 ``media_root`` / ``temp_root``
之外的任何路径。

测试隔离：``test/backend/test_server_settings_profile.py`` 的子进程探针会真调
``standalone._bootstrap`` ⇒ ``sweep_stale_staging_from_settings()``，而它的 ``temp_root``
是**宿主机的** ``tempfile.gettempdir()``。所以那个入口认 ``LQDP_SKIP_STAGING_SWEEP``
（``1/true/yes/on``）：置位即零值摘要，不收集、不上锁、不删除 —— 测试不许真删本机 temp。
"""

import logging
import os
import shutil
import tempfile
import time

from django.conf import settings

from apps.common.media_coordinator import (
    MediaLockPathError,
    MediaLockTimeout,
    media_guard,
)

logger = logging.getLogger(__name__)

#: 暂存件命名常量 —— 与产出方的字面量同源（改一处必须两处同改）。
PART_SUFFIX = '.part'
UPLOAD_PREFIX = '.upload-'
UPLOAD_SUFFIX = '.tmp'
AVATAR_PREFIX = '.avatar-'
AVATAR_SUFFIX = '.tmp'
BACKUP_INFIX = '.bak-'
MPL_PREFIX = 'mpl_'
EXPORT_PREFIX = 'lqdp_export_'
EXPORT_SUFFIX = '.xlsx'

#: 默认龄限：比任何一次导出/上传都长得多，够挡住「正在写的那一个」。
DEFAULT_MAX_AGE_HOURS = 24.0

#: 跳过开关：置为 ``SKIP_ENV_TRUTHY`` 任一真值（不区分大小写）时，
#: ``sweep_stale_staging_from_settings`` 只返回零值摘要 —— 不收集、不上锁、不删除。
#:
#: 为什么需要它：``standalone._bootstrap`` 的测试探针跑在子进程里（``test/backend/
#: test_server_settings_profile.py``），读的是**宿主机**的 ``tempfile.gettempdir()``。
#: 没有这个开关时，跑一次后端套件就会顺手把本机超龄的 ``mpl_*`` / ``lqdp_export_*.xlsx``
#: 真删掉 —— 测试不许有这种真实副作用。它只挂在「从 settings 取根」这个入口上；
#: ``sweep_stale_staging`` 仍按调用者的显式参数工作（要真扫的运维/单测不受它影响）。
SKIP_ENV = 'LQDP_SKIP_STAGING_SWEEP'
SKIP_ENV_TRUTHY = frozenset({'1', 'true', 'yes', 'on'})


def _is_link(path):
    """判符号链接；判不了当链接处理（宁可不碰，也不越界）。"""
    try:
        return os.path.islink(path)
    except OSError:                                   # pragma: no cover - 罕见
        return True


def _stat_no_follow(path):
    """不跟随链接的 stat：目录和文件的 mtime 都从这里取。"""
    return os.stat(path, follow_symlinks=False)


def _collect(media_root, temp_root, cutoff, record_error):
    """把候选分成 ``(files, dirs, backups)``；``files`` 元素是 ``(路径, 字节数)``。

    只读遍历，不删任何东西 —— ``dry_run`` 因此与真跑共用同一份判定。
    """
    files = []
    dirs = []
    backups = []
    seen = set()

    def _remember(path):
        key = os.path.normcase(os.path.abspath(path))
        if key in seen:
            return False
        seen.add(key)
        return True

    def stale_size(path):
        """超龄文件的字节数；太新或 stat 失败（已记 errors）返回 ``None``。"""
        try:
            stat = _stat_no_follow(path)
        except OSError as exc:
            record_error(f'stat 失败：{path}（{exc}）')
            return None
        return stat.st_size if stat.st_mtime <= cutoff else None

    def stale_dir(path):
        try:
            stat = _stat_no_follow(path)
        except OSError as exc:
            record_error(f'stat 失败：{path}（{exc}）')
            return False
        return stat.st_mtime <= cutoff

    def scan_error(exc):
        record_error(f'扫描失败：{exc.filename}（{exc}）')

    data_root = os.path.join(os.fspath(media_root), 'data')
    if os.path.isdir(data_root) and not _is_link(data_root):
        for dirpath, dirnames, filenames in os.walk(data_root, onerror=scan_error):
            # 不跟随目录符号链接：整棵子树既不进也不删（rule：不越出 MEDIA_ROOT）。
            dirnames[:] = sorted(
                name for name in dirnames
                if not _is_link(os.path.join(dirpath, name)))
            for name in sorted(filenames):
                path = os.path.join(dirpath, name)
                if _is_link(path):
                    continue
                if BACKUP_INFIX in name:
                    # 先认补偿副本：即便它的后缀恰好也命中下面的模式，也绝不删。
                    backups.append(path)
                    continue
                staging = name.endswith(PART_SUFFIX) or (
                    name.startswith(UPLOAD_PREFIX) and name.endswith(UPLOAD_SUFFIX))
                if not staging:
                    continue
                size = stale_size(path)
                if size is not None and _remember(path):
                    files.append((path, size))

    # 头像的原子写把临时件放在**同目录**（``views_avatar._atomic_write``），
    # 而 ``avatar_relative_path`` 是 ``avatars/<pk>.jpg`` ⇒ 只有顶层一层。
    avatars_root = os.path.join(os.fspath(media_root), 'avatars')
    if os.path.isdir(avatars_root) and not _is_link(avatars_root):
        try:
            entries = sorted(os.scandir(avatars_root), key=lambda e: e.name)
        except OSError as exc:
            record_error(f'扫描失败：{avatars_root}（{exc}）')
            entries = []
        for entry in entries:
            name = entry.name
            if not (name.startswith(AVATAR_PREFIX) and name.endswith(AVATAR_SUFFIX)):
                continue
            if entry.is_symlink() or not entry.is_file(follow_symlinks=False):
                continue
            size = stale_size(entry.path)
            if size is not None and _remember(entry.path):
                files.append((entry.path, size))

    if temp_root:
        temp_dir = os.fspath(temp_root)
        if os.path.isdir(temp_dir) and not _is_link(temp_dir):
            try:
                entries = sorted(os.scandir(temp_dir), key=lambda e: e.name)
            except OSError as exc:
                record_error(f'扫描失败：{temp_dir}（{exc}）')
                entries = []
            for entry in entries:
                if entry.is_symlink():
                    continue
                name = entry.name
                if entry.is_dir(follow_symlinks=False) and name.startswith(MPL_PREFIX):
                    if stale_dir(entry.path) and _remember(entry.path):
                        dirs.append(entry.path)
                    continue
                if not entry.is_file(follow_symlinks=False):
                    continue
                if name.startswith(EXPORT_PREFIX) and name.endswith(EXPORT_SUFFIX):
                    size = stale_size(entry.path)
                    if size is not None and _remember(entry.path):
                        files.append((entry.path, size))

    return files, dirs, backups


def sweep_stale_staging(*, media_root, temp_root, max_age_hours=DEFAULT_MAX_AGE_HOURS,
                        now=None, dry_run=False):
    """清扫一层 staging 残片，返回固定形状的摘要字典（见模块头）。

    ``media_root`` / ``temp_root`` 之外的路径一概不碰；``.bak-*`` 只报告。
    ``dry_run=True`` 时不上锁、不删除，但计数与真跑一致（都是候选数）。
    """
    now_ts = time.time() if now is None else float(now)
    cutoff = now_ts - float(max_age_hours) * 3600.0
    errors = []

    def record_error(message):
        errors.append(message)
        logger.warning('[staging-sweep] %s', message)

    files, dirs, backups = _collect(media_root, temp_root, cutoff, record_error)
    summary = {
        'removed_files': 0,
        'removed_dirs': 0,
        'reclaimed_bytes': 0,
        'backups': backups,
        'errors': errors,
    }
    if backups:
        shown = ', '.join(backups[:5])
        more = '' if len(backups) <= 5 else f' …（共 {len(backups)} 个）'
        logger.warning('[staging-sweep] %d 个 .bak-* 补偿副本留在盘上（只报告不删）：%s%s',
                       len(backups), shown, more)

    if dry_run:
        summary['removed_files'] = len(files)
        summary['removed_dirs'] = len(dirs)
        summary['reclaimed_bytes'] = sum(size for _path, size in files)
        return summary
    if not files and not dirs:
        return summary

    try:
        # 持锁只覆盖删除本身（media_coordinator 模块头规则 2/3）。
        with media_guard(timeout=5, context='staging sweep'):
            for path, size in files:
                try:
                    os.remove(path)
                except FileNotFoundError:
                    # 已被另一个清扫者/正常路径收走：不是错误。
                    continue
                except OSError as exc:
                    record_error(f'删除失败：{path}（{exc}）')
                    continue
                summary['removed_files'] += 1
                summary['reclaimed_bytes'] += size
            for path in dirs:
                try:
                    shutil.rmtree(path)
                except FileNotFoundError:
                    continue
                except OSError as exc:
                    record_error(f'删除目录失败：{path}（{exc}）')
                    continue
                summary['removed_dirs'] += 1
    except (MediaLockTimeout, MediaLockPathError) as exc:
        record_error(f'未取到 media 锁，本次跳过清扫：{exc}')
    return summary


def staging_sweep_is_disabled():
    """``LQDP_SKIP_STAGING_SWEEP`` 是否置为真值（``1/true/yes/on``，不区分大小写）。"""
    return os.environ.get(SKIP_ENV, '').strip().lower() in SKIP_ENV_TRUTHY


def empty_summary():
    """零值摘要：键与 ``sweep_stale_staging`` 的返回值完全一致，且每次新建（调用方可改）。"""
    return {
        'removed_files': 0,
        'removed_dirs': 0,
        'reclaimed_bytes': 0,
        'backups': [],
        'errors': [],
    }


def sweep_stale_staging_from_settings(*, max_age_hours=DEFAULT_MAX_AGE_HOURS,
                                      dry_run=False):
    """两个根取 ``settings.MEDIA_ROOT`` 与 ``tempfile.gettempdir()``，规则仍是同一份。

    ``LQDP_SKIP_STAGING_SWEEP`` 置为真值时直接返回零值摘要，**连候选都不收集**：子进程
    探针会真的走到这里，而它们读的是宿主机的 temp 目录 —— 见 ``SKIP_ENV`` 的注释。
    """
    if staging_sweep_is_disabled():
        logger.info('[staging-sweep] %s 已置位：本次不扫描、不上锁、不删除', SKIP_ENV)
        return empty_summary()
    return sweep_stale_staging(
        media_root=settings.MEDIA_ROOT,
        temp_root=tempfile.gettempdir(),
        max_age_hours=max_age_hours,
        dry_run=dry_run,
    )
