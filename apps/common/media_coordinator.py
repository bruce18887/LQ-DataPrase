"""跨进程 media 写入协调锁（OPS-6，风险 D14/J4/J18/M3 的收口点）。

`MEDIA_ROOT` 树同时被上传发布、ZIP 解压、SFTP 落盘、combine 移动、删除清理和
`backup_media` 打包改写。没有这把锁时备份能拍到半写状态（truncated 文件、挪一半
的 move、删一半的 rmtree），`backup_db` + `backup_media` 又出自两个时间点。
本模块提供唯一一把跨进程排他锁：``media_guard()``。

**覆盖面（OPS-6 C2 订正，别把上面那句读成「所有写者都在锁上排队」）**：上面列的六类
都在 **Django 进程内**，因而都真在这把锁上排队。上面没列、而**取不到这把锁**的写者是
作业产物写入（``apps/jobs/runner.py::_write_out``）—— 它跑在 ``ProcessPoolExecutor`` 的 spawn 子进程里，
那里没有 ``django.setup()``，而本模块的 import 链
（``media_coordinator → apps.common.exceptions → rest_framework.views → …auth.models``）
在子进程里当场抛 ``AppRegistryNotReady``（本机 2026-11-30 实测）。所以那一路的**发布**
只能靠「先写 ``<最终名>.part``、再一次同目录 ``os.replace``」兜住本锁要挡的那一族状态里
唯一没有收敛路径的形态（tar 拍到半截文件）：最终名下只可能出现「还没有」与「完整」两种
状态。仍未覆盖的是**顺序**——池子进程的发布与持锁侧的删除/移动之间没有互斥，
那半句「备份拍不到半写树」只在内容完整性意义上成立，目录级的半程状态照旧由一致性检查收敛。
同一条 ``_write_out`` 在 Django 进程里（同步降级 ``_sync_fallback``、单测）走的是
``media_publish.publish_media_part``，即真在这把锁上排队 —— 两侧形状同一个判据文件钉
（``test/backend/test_jobs_artifact_publish.py``）。补齐子进程那一侧的顺序要先让本模块的
锁核心变成 Django-free（单独工单，勿在 DATA-2/3/5/7 里顺手做）。锁之外的其它写者见下面
「诚实边界」一节 —— 那不是「唯一例外」。

锁文件固定在 ``settings.BASE_DIR/.media-coordinator.lock``（不是 MEDIA_ROOT）：
* BASE_DIR 在三种部署档都可写（``system_config`` 已在同目录维护 ``.lqdp_startup.lock``，
  ``backup_db`` 的默认 dest 也在 ``BASE_DIR/backups``），而 data_dir 迁移会把
  MEDIA_ROOT 整个搬走——锁必须留在不随数据搬的位置才一直是同一把。
* 锁文件在 MEDIA_ROOT 之外，`backup_media` 的 tar 永远不会把锁本身拍进归档。

平台原语（本机 2026-11-30 实测；当时的探针输出只留在 gitignored 的 tasks/ 日志里，
按 ``docs/reference/testing-gates.md`` §4 的取证判据改由入库测试现证——跨进程互斥与
「持有者被杀即释放」见 ``test/backend/test_media_coordinator.py`` 的
``test_lock_released_when_holding_process_dies``，锁序形状见
``test/backend/test_media_guard_sites.py``。跑法
``python -X utf8 manage.py test test.backend.test_media_coordinator test.backend.test_media_guard_sites``）：
* Windows：``msvcrt.locking(LK_NBLCK)`` 只试一次，被占用抛 ``OSError``(errno 13)。
  锁随句柄关闭释放——**进程崩溃/被杀后 OS 自动放锁**（实测 kill 持有进程后立即可取），
  所以不存在“死进程永久占锁”。锁零字节文件的第 0 字节实测可行，但仍沿用
  ``import_coordinator`` 的先写一字节纪律（见该模块 39-43 行），对怪异文件系统免疫。
* POSIX：``fcntl.flock(LOCK_EX|LOCK_NB)``，同样随 fd 关闭（含进程死亡）释放。
* 同进程不同线程用**不同 fd**，Windows/POSIX 都会互斥（两条都实测/有据）——这是
  刻意行为：备份线程持锁时上传线程必须等待，同进程互斥与跨进程互斥同样必要。

重入按线程计（``threading.local`` 深度）：同线程嵌套 ``media_guard`` 不重复取 OS 锁。
``backup_all`` 持外层锁再调 ``backup_media``（自身也取锁）靠这一点不成自锁。

**锁序纪律（Wave 2 的 DATA-2/3/5/7 复用本锁时必须遵守；形状由
``test/backend/test_media_guard_sites.py`` 对 ``apps/**/*.py`` 逐站点静态审计钉住——
``with media_guard`` 站点账本、guard↔atomic 双向嵌套、guard 段内的导入锁、
最终名写操作必须在锁内或登记带理由的白名单；行为面由
``test/backend/test_media_coordinator.py`` 现证）：**
1. ``media_guard`` 段内**绝不获取** ``import_owner_lock``/``import_path_lock``
   （已持有的可以继续持有——上传路径是 owner→path→media 的嵌套方向；反方向
   media→owner 与它构成死锁环）。
2. ``media_guard`` 与 ``transaction.atomic()`` **永不相套**（两个方向都不行）。
   本仓 SQLite 全档跑 ``transaction_mode='IMMEDIATE'``（``config/settings/base.py``），
   ``transaction.atomic()`` 一进来就抢写锁：
   * media→txn：「持 media 等写锁」×「持写锁等 media」= ABBA 死锁；
   * txn→media：不构环，但一次备份能把**全库写者**钉进 busy 队列。
   所以本锁只当**文件动作的屏障**：持锁段里只放 ``os.replace`` / ``os.remove`` /
   ``shutil.move`` / ``rmtree``。OPS-6 已把 ``_delete_duplicate_files`` 从
   「atomic 内删文件」重排为「先删文件、再短事务删行」就是为了守住这条——
   新增入口别把它加回去。
   推论：备份拍到「文件已发布、行还没提交」这类半程状态是**允许**的——那与
   既有的「move 失败但已提交」「孤儿磁盘文件」是同一族状态，由一致性检查收敛，
   而「tar 拍到半截文件」没有任何收敛路径，才是本锁真正要挡的。
   唯一在 media 段内碰 DB 的是 ``backup_all``→``backup_db`` 的 ``VACUUM INTO``：
   它是 WAL 下的**只读快照**，不取写锁，因此不构成环（这是第 2 条的边界，不是豁免）。
3. 持锁时间只覆盖发布/删除/移动本身。解析、staging 写临时文件、网络传输一律放锁外
   （SFTP 下载因此改为 ``*.part`` 暂存 + 锁内 ``os.replace`` 原子发布）。
4. 备份命令持锁期间从不取导入锁，只取 media + 文件 IO + 只读快照 —— 这是第 1 条
   成立的前提，新增入口时别破坏它。

   诚实边界（别让判据的「绿」被读成「全保」）：**未接锁的写者今天仍然存在**——
   ``consolidate_uploads``/``migrate_user_paths`` 的删/移（手动维护命令，约定停服窗口执行），
   以及上面「覆盖面」一节说的 pool 子进程发布（无锁的原子改名）。OPS-6 C2（2026-11-30）
   已收口两条：``prune_jobs`` 的 rmtree 现在 ``media_guard`` 内，作业产物不再直写最终路径。
   剩余条目逐条登记在 ``test/backend/test_media_guard_sites.py`` 的 UNGUARDED_WRITES 账本里
   （「已知未接锁」）；接锁后账本必须同步缩条。静态审计也看不见 guard 段所调 helper **内部**的
   atomic/裸写（跨过程盲区，同文件模块头有清单）。

超时契约：等待超过 ``timeout`` 抛 :class:`MediaLockTimeout`——它是 ``ServerBusy``
的子类，DRF 全局处理器据此答 **503 / code ``server_busy`` / detail.reason
``media_lock``**（复用 admission 那套 503+Retry-After 形状，前端无需新码）。
管理命令里由命令自己翻成 ``CommandError``（非零退出、journalctl 一句话原因）；
SSE 生成器 catch 后发 ``error`` 事件。绝不静默降级成“没拿到锁也继续写”。
"""

import logging
import os
import threading
import time
from contextlib import contextmanager
from pathlib import Path

from django.conf import settings

from apps.common.exceptions import ServerBusy

logger = logging.getLogger(__name__)

#: 锁文件名（固定在 BASE_DIR 根下，随 .gitignore 排除，不进任何备份归档）。
LOCK_FILENAME = '.media-coordinator.lock'

#: 交互写入路径的默认等待上限（秒）。计划正文写的是 300，实测取舍后收紧：一次
#: 上传 HTTP 请求挂 5 分钟会占住 worker 连接、用户以为界面死了；30s 拿不到锁
#: 答 503 让用户稍后重试更符合「备份是凌晨跑」的真实节奏。backup 命令显式传
#: 更长的 timeout（backup_media=600 / backup_all=600）。可用
#: ``settings.MEDIA_LOCK_TIMEOUT`` 或构造参数覆盖。
DEFAULT_TIMEOUT = 30.0

_PATIENCE = 0.05  # 轮询间隔（秒）：与 import_coordinator 的 0.02 同量级，足够让
                  # 30s 窗口里产生 ~600 次尝试而不烧 CPU。

# EACCES/EPERM（13）与 EDEADLK/EDEADLOCK（Windows 锁冲突 36）都是「被别人占着」；
# EAGAIN/EWOULDBLOCK（11，POSIX flock 的占用）同列。其余 errno 是硬故障（坏 fd、
# ENOLCK……），轮询不会让它变好，立刻出声而不是伪装成等待超时。
_RETRYABLE_LOCK_ERRNOS = frozenset({13, 11, 36})

_state = threading.local()

if os.name == 'nt':
    import msvcrt

    def _acquire(fh):
        fh.seek(0)
        msvcrt.locking(fh.fileno(), msvcrt.LK_NBLCK, 1)

    def _release(fh):
        fh.seek(0)
        msvcrt.locking(fh.fileno(), msvcrt.LK_UNLCK, 1)
else:
    import fcntl

    def _acquire(fh):
        fcntl.flock(fh.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)

    def _release(fh):
        fcntl.flock(fh.fileno(), fcntl.LOCK_UN)


class MediaLockTimeout(ServerBusy):
    """等待 media 协调锁超时。

    继承 ``ServerBusy`` 是有意的：``custom_exception_handler`` 对 ``_KNOWN_EXCEPTIONS``
    里注册过的 ``ServerBusy`` 答 503 + ``server_busy`` + ``Retry-After: 5``，并用
    ``detail['reason']`` 区分瓶颈（该类的既有契约）。这里 reason 固定为
    ``'media_lock'``，运维/用例据此区分「备份占用」与「队列/内存」。
    """

    def __init__(self, timeout, lock_path, context=''):
        self.timeout = timeout
        self.lock_path = str(lock_path)
        self.context = context
        detail = {
            'reason': 'media_lock',
            'timeout': timeout,
            'operation': context or 'media write',
            'message': '服务器正在进行数据备份或批量写入，请稍后重试',
        }
        # 继承 ServerBusy：命中 _KNOWN_EXCEPTIONS 里注册的 ServerBusy → 503 +
        # code 'server_busy' + Retry-After:5；detail.reason 区分「备份占用」。
        super().__init__(reason='media_lock', detail=detail, code=None)


class MediaLockPathError(RuntimeError):
    """锁路径本身不可用（被目录占了、建不出来）。这是部署配置坏了，不是并发冲突：
    重试没有意义，所以**不**做成 503——让它 500 + ERROR 日志把配置问题炸出来。"""


def lock_path():
    """当前配置下的锁文件路径（settings 读取放函数内，测试可 override BASE_DIR）。"""
    return Path(settings.BASE_DIR) / LOCK_FILENAME


def _open_lock_file(path):
    """打开（必要时创建）锁文件并保证至少一字节可锁字节。

    占位目录 / 无权限 / 只读盘 → ``MediaLockPathError``（带路径的清楚消息），
    绝不进轮询循环把配置错误伪装成「等待超时」。
    """
    try:
        if path.exists() and path.is_dir():
            raise MediaLockPathError(
                f'media 协调锁路径被目录占用：{path}（删除该目录后重启服务）')
        fh = open(path, 'a+b')
    except OSError as exc:
        raise MediaLockPathError(
            f'media 协调锁文件不可用：{path}（{exc}）') from exc
    try:
        if fh.seek(0, os.SEEK_END) == 0:
            # 沿用 import_coordinator 的「空文件先写一字节」纪律（其 39-43 行）：
            # 本机实测零字节文件也能锁（当初的探针输出只留在 gitignored 的
            # tasks/ 日志、不入库；锁文件的创建与占用/释放行为现由
            # ``test/backend/test_media_coordinator.py`` 现证），一字节让
            # 两平台的 LK_NBLCK/flock 都锁在真实字节上，对怪异文件系统免疫。
            #
            # **但把这次首字节写入包进 try**：并发首次创建时，若另一进程已抢先写完
            # 并锁住 byte 0，本进程的 ``flush()`` 会撞 PermissionError(13)——这正是
            # import_coordinator.import_path_lock 的既有 flaky 点（两个线程同锁文件
            # 起手，本机实测可复现）。media_guard 绝不能继承这个坑：写字节失败
            # 说明文件已在被初始化，直接进锁循环即可（空文件锁已验证可行）。
            try:
                fh.write(b'0')
                fh.flush()
            except OSError:
                logger.debug('media coordinator lock first-byte write skipped '
                             '(concurrent init): %s', path)
        fh.seek(0)
    except OSError as exc:
        fh.close()
        raise MediaLockPathError(
            f'media 协调锁文件初始化失败：{path}（{exc}）') from exc
    return fh


@contextmanager
def media_guard(timeout=None, context=''):
    """跨进程排他地执行一段 media 树变更（可同线程重入，见模块 docstring 的锁序纪律）。

    ``timeout=None`` 时用 ``settings.MEDIA_LOCK_TIMEOUT``（缺省 :data:`DEFAULT_TIMEOUT`）。
    等待超时抛 :class:`MediaLockTimeout`；锁路径坏掉抛 :class:`MediaLockPathError`。
    """
    if timeout is None:
        timeout = float(getattr(settings, 'MEDIA_LOCK_TIMEOUT', DEFAULT_TIMEOUT))

    if getattr(_state, 'depth', 0) > 0:
        # 同线程重入（如 backup_all 持外层锁再进 backup_media）：不重复碰 OS 锁。
        _state.depth += 1
        try:
            yield
        finally:
            _state.depth -= 1
        return

    path = lock_path()
    fh = _open_lock_file(path)
    deadline = time.monotonic() + timeout
    try:
        while True:
            try:
                _acquire(fh)
                break
            except OSError as exc:
                if exc.errno not in _RETRYABLE_LOCK_ERRNOS:
                    raise MediaLockPathError(
                        f'media 协调锁获取失败（非并发冲突）：{path}（{exc}）') from exc
                if time.monotonic() >= deadline:
                    raise MediaLockTimeout(timeout, path, context) from exc
                time.sleep(_PATIENCE)
        _state.depth = 1
        try:
            yield
        finally:
            _state.depth = 0
            try:
                _release(fh)
            except OSError:
                # 释放失败（句柄已坏等）只记日志：fd 关闭本身就会让 OS 放锁。
                logger.error('media coordinator lock release failed for %s',
                             path, exc_info=True)
    finally:
        fh.close()
