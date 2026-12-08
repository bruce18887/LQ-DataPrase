"""带 media 协调锁的最小文件动作原语（OPS-6）。

两个存在理由：
1. **单一事实源**：「删文件 + 向上摘空目录到 MEDIA_ROOT」「原子发布」「整目录
   删除」「孤儿批量清理」原来散在 ``_helpers``/``file_views``/``browse_views``
   各写一份；收拢到这里，media 锁的持锁段只在这些入口取一次。
2. **600 行红线**：``apps/datafiles/views/browse_views.py``（594 行）与
   ``apps/sftp/views.py``（598 行）已贴闸（lessons 2026-11-29
   「先外移等量代码再接线」），把临界区整块搬进来后调用点只剩一行。

持锁纪律见 ``apps/common/media_coordinator.py`` 模块头。要点：media 锁只做**文件
动作的屏障**——持锁段内不放 DB 事务、不新取导入锁；``transaction.atomic()`` 在本仓
是 IMMEDIATE 起手（进来就抢写锁），包进 media 段会与「持写锁等 media」的调用点构成
ABBA 死锁。函数在同线程已持锁时是免费的（重入深度计数），所以入口外层已包一把锁时
这里不会二次触碰 OS 锁。

``os.replace``/``os.remove`` 在本模块顶层 ``import os`` 后直调——既有用例用
``patch('apps.datafiles.views._helpers.os.replace')`` 拦补丁，那是打在共享的
``os`` 模块对象上的，对本模块同样生效（全局生效，不是模块隔离）。
"""

import logging
import os
import shutil

from django.conf import settings

from apps.common import active_temp
from apps.common.media_coordinator import media_guard

logger = logging.getLogger(__name__)


def remove_media_files(file_paths):
    """一个临界区内删除 ``file_paths`` 并把空父目录摘到 MEDIA_ROOT 之下。

    返回**真正 unlink 成功**的路径列表——调用方直接喂
    ``evict_parse_cache_for_paths``，淘汰集合恒等于「这次真删了什么」（与
    ``_delete_datafile_file_only`` 的原契约一致；``None``/空串输入被过滤）。
    单文件删除失败只记日志：占用/权限失败的残留由下一轮一致性检查报孤儿。

    向上摘空的边界是 ``settings.MEDIA_ROOT`` 本身（exclusive）——传入路径必须
    落在 MEDIA_ROOT 内，否则会从数据根之外往上摘目录（测试必须整体跑在
    ``override_settings(MEDIA_ROOT=tempdir)`` 内，lessons 已两次记录该坑）。
    """
    root = os.path.normpath(str(settings.MEDIA_ROOT))
    unlinked = []
    with media_guard(context='media delete'):
        for file_path in file_paths:
            if not file_path:
                continue
            try:
                if os.path.exists(file_path):
                    os.remove(file_path)
                    unlinked.append(file_path)
                _prune_empty_dirs_up_to(os.path.dirname(file_path), root)
            except OSError:
                logger.warning('media delete failed for %s', file_path, exc_info=True)
    return unlinked


def _prune_empty_dirs_up_to(start_dir, root):
    """从 ``start_dir`` 向上摘空目录，``root`` 本身不动（exclusive）。"""
    parent = os.path.normpath(start_dir or '')
    while parent and parent != root:
        try:
            if os.path.isdir(parent) and not os.listdir(parent):
                os.rmdir(parent)
            else:
                break
        except OSError:
            break
        parent = os.path.dirname(parent)


def prune_empty_tree(base_dir):
    """``base_dir`` 下整棵空目录清理（deep-first，``base_dir`` 本身不动）。

    一致性检查「清理孤立磁盘文件」删完文件后原本在 ``browse_views`` 里内联
    ``os.walk(topdown=False)`` 扫一遍；语义原样搬进 media 锁内。
    """
    if not base_dir:
        return
    base_dir = os.path.normpath(base_dir)
    paths = []
    for root, dirs, _files in os.walk(base_dir):
        paths.extend(os.path.normpath(os.path.join(root, d)) for d in dirs)
    # deep-first：先子后父，链式变空的目录一次走到位（等价于 topdown=False）。
    for dir_path in sorted(paths, key=lambda p: (-p.count(os.sep), p)):
        try:
            if os.path.isdir(dir_path) and not os.listdir(dir_path):
                os.rmdir(dir_path)
        except OSError:
            break


def delete_orphaned_disk_files(file_paths, sweep_root):
    """孤儿磁盘文件清理：删除 + 空目录扫尾，整体一个 media 临界区。"""
    deleted = 0
    with media_guard(context='orphan disk delete'):
        for fp in file_paths:
            try:
                if os.path.exists(fp):
                    os.remove(fp)
                    deleted += 1
            except OSError:
                pass
        prune_empty_tree(sweep_root)
    return deleted


def remove_media_dir(dir_path, context='media rmtree'):
    """一个临界区内整目录删除（批次/子批次删除的唯一落盘形态）。

    ``ignore_errors=True`` 沿用既有语义：清不干净不报错，残留由一致性检查下一轮
    处理。路径围栏（``_safe_batch_dir``，SEC-01）由调用方负责，本函数不校验。
    """
    with media_guard(context=context):
        shutil.rmtree(dir_path, ignore_errors=True)


def publish_media_part(part_path, final_path, context='media publish'):
    """临界区内把 staging 的 ``*.part`` 原子发布为最终文件名。

    SFTP 下载因此改为「传输写 part、锁内一次 ``os.replace``」：备份持锁期间最多
    拍到一个 ``.part``（不是最终名下的半截 CSV）；传输（网络）本身留在锁外。

    发布成功后出册活动临时文件注册表（``apps.common.active_temp``）：part 已不存在，
    关停清理不该再去删它。``os.replace`` 抛错时**保留在册**——失败分支自己
    ``discard_media_part`` 能删就删，删不掉（占用/权限）由关停清理兜底。
    """
    with media_guard(context=context):
        os.replace(part_path, final_path)
    active_temp.unregister(part_path)


def discard_media_part(part_path):
    """发布失败/放弃时清理 ``*.part``（best-effort，绝不掩盖原始异常）。

    删除成功、或文件本就不存在 ⇒ 出册；删除抛其它 ``OSError``（Windows 上被占用
    是常态）⇒ **保留在册**，留给 ``active_temp.discard_all`` 在关停时再试一次。
    """
    if not part_path:
        return
    try:
        os.remove(part_path)
    except FileNotFoundError:
        pass                          # 已被别处删掉：同样可以出册
    except OSError:
        logger.warning('Failed to remove staging part: %s', part_path, exc_info=True)
        return
    active_temp.unregister(part_path)
