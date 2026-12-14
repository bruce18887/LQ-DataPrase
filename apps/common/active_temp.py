"""进程级「活动临时文件」注册表：关停时 best-effort 删掉仍在写的暂存件。

要解决的问题（2026-12-08 临时文件残留审查）：``*.part`` / ``.upload-*.tmp`` 这类
暂存名只在发布成功、或失败清理跑到时消失。进程被**强杀**（Electron
``taskkill /F``、崩溃、断电）时它们留在盘上，而启动清扫
（``apps.common.staging_cleanup``）按 mtime 龄限兜底（24h）——正常关停没有理由再等
一个龄限周期：``shutdown._cleanup`` 直接删掉仍在册的路径。

三条纪律，改这里之前先读：

1. **纯 stdlib，不 import Django。** 关停路径要在 app registry 已被拆开/进程即将
   退出的时刻仍能用（同 ``media_coordinator`` 锁核心的理由）；这里 import 任何
   Django 组件都会让最需要它的时候先炸。
2. **生产者只 ``register``，注销收敛在发布/丢弃原语。** 现有发布原语
   （``media_publish.publish_media_part`` / ``media_publish.discard_media_part`` /
   ``sftp.local_paths.remove_partial``）是每条下载路径的唯一收尾点，在它们里面
   ``unregister`` 就不会有「某个生成器分支忘了注销」的缺口。
3. **``discard_all`` 绝不抛。** 它是退出通路的最后一站：单个文件删不掉只记
   warning 并回给调用方，不能反过来拦住关 DB / 刷日志。

``.bak-*`` 永不注册也永不在这里删除：它是发布补偿的唯一回滚副本。
"""
import logging
import os
import threading

logger = logging.getLogger(__name__)

#: 归一化后的在册路径。归一化口径必须与「同一个文件」的判据一致：Windows 上
#: 大小写不敏感、相对路径随 cwd 漂移，所以 ``normcase(abspath(...))``。
_lock = threading.Lock()
_active = set()


def _key(path):
    """路径 → 注册表键（大小写折叠 + 绝对路径）。"""
    return os.path.normcase(os.path.abspath(str(path)))


def register(path):
    """把 ``path`` 记入在册集合（重复注册是幂等的）。"""
    with _lock:
        _active.add(_key(path))


def unregister(path):
    """出册。未在册的路径是 no-op（发布原语对「本就没登记」的调用同样安全）。"""
    with _lock:
        _active.discard(_key(path))


def snapshot():
    """当前在册路径的快照（``frozenset``：调用方拿到的不是可变引用）。"""
    with _lock:
        return frozenset(_active)


def discard_all():
    """取快照并清空，逐个 ``os.remove``；返回删除失败的路径（绝不抛）。

    先清空再删：关停只给一次机会，删除失败的路径留在册只会让「快照非空」变成
    一个永远说不清的信号；失败由 warning 与返回值表达，运维从日志里看。
    """
    with _lock:
        paths = sorted(_active)
        _active.clear()
    failed = []
    for path in paths:
        try:
            os.remove(path)
        except FileNotFoundError:
            pass                      # 已被发布/丢弃原语删掉：不算失败
        except OSError:
            logger.warning('Could not remove active temp file %s (left on disk)',
                           path, exc_info=True)
            failed.append(path)
    return failed
