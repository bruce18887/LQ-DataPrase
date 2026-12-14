"""SFTP 下载 SSE 生成器（单文件 / 目录批量共用）。

背景：旧实现 ``download`` 用 ``sftp.get()`` 一次性下载完整个文件后才返回 JSON。
大文件（GB 级）在前端 30s 的 axios timeout 下必然超时报错；即使放宽 timeout，
前端也看不到任何进度。

本模块把下载改为「分块读取 + SSE 进度事件」：
- 客户端通过 fetch 读流（无 axios 超时）；
- 服务端设置 SFTP channel 的 socket 超时（可配置，默认 600s），传输停滞即抛
  socket.timeout；同时用整体 deadline 兜底（channel 超时对传输期间有数据流动
  的慢速下载不生效，deadline 才能覆盖「永远差一点下完」的场景）；
- 单文件（``download_file_events``）与目录批量（``download_dir_events``）
  进度都基于**实际累计下载字节 / 远端总字节**，分块到达即实时更新
  （0.1s 节流），大文件下载期间进度条不再卡在低百分比。
"""

import json
import logging
import os
import re
import time
from contextlib import contextmanager

from apps.accounts.services import provision_user_setting
from apps.datafiles.combination_service import (
    ensure_batch_combination,
    normalize_batch_name,
)
from apps.datafiles.views._helpers import _safe_batch_dir, _user_upload_dir
from apps.datafiles.views.import_coordinator import register_import_row
from apps.datafiles.views.media_publish import (
    discard_media_part,
    publish_media_part,
)
from apps.common import active_temp
from apps.common.media_coordinator import MediaLockPathError, MediaLockTimeout

from . import pool
from .local_paths import remove_partial as _remove_partial

logger = logging.getLogger(__name__)

CSV_EXTENSIONS = {'.csv'}


def is_csv(filename):
    """远端路径是不是 CSV。视图的下载入口与作业入口共用这一个判据。"""
    return os.path.splitext(filename)[1].lower() in CSV_EXTENSIONS


def batch_import_dir(user, raw_name):
    """Normalize a remote-derived batch name and resolve its local directory.

    Remote names are untrusted: the batch rows and the combination must key off
    the *normalized* name (the same key BatchDirImportView stores), and the
    directory must stay inside the user's batch root. Raises ``ValueError``
    with a user-facing message for a name no flow may register — callers turn
    that into a 400 ``validation_error``. Every caller uses the returned name
    for its directory, its rows and ``ensure_batch_combination``.
    """
    name = normalize_batch_name(raw_name)
    local_dir = _safe_batch_dir(_user_upload_dir(user, 'batch'), name)
    if local_dir is None:
        raise ValueError(f'批次名 {name!r} 包含非法字符')
    return name, local_dir


def batch_download_dir(user, remote_path):
    """``batch_import_dir`` for an SFTP *directory* download (last segment)."""
    return batch_import_dir(
        user, os.path.basename(remote_path.rstrip('/')) or 'download')


# 远端目录递归深度上限：异常/恶意结构不能让 collect_files 无限递归。
MAX_REMOTE_DEPTH = 32

_WINDOWS_DRIVE = re.compile(r'^[A-Za-z]:')


def is_safe_rel_name(name: str) -> bool:
    """单个远端路径分段是否可安全落盘。

    拒绝 ``.``/``..``、空名、绝对路径、Windows 盘符、正/反斜杠与 NUL。
    远端用 ``/`` 作分隔符，因此任何分段内的 ``/`` 或 ``\\`` 都是异常输入。
    """
    if not name or name in ('.', '..'):
        return False
    if '\x00' in name:
        return False
    if name.startswith('/') or name.startswith('\\'):
        return False
    if _WINDOWS_DRIVE.match(name):
        return False
    if '/' in name or '\\' in name:
        return False
    return True


def safe_local_file_path(local_dir: str, rel_path: str):
    """把不可信 ``rel_path`` 落到 ``local_dir`` 内；非法返回 ``None``。

    第一道按分段拒绝非法名；第二道用 ``realpath`` + ``commonpath`` 兜住
    符号链接等真实路径逃逸。Windows 跨盘时 ``commonpath`` 抛 ``ValueError``，
    与越界同判。

    返回已解析的真实路径；调用方做前缀比较前须先 realpath。
    """
    parts = rel_path.split('/')
    if not parts or any(not is_safe_rel_name(part) for part in parts):
        return None
    root = os.path.realpath(local_dir)
    target = os.path.realpath(os.path.join(root, *parts))
    try:
        common = os.path.commonpath([root, target])
    except ValueError:
        return None
    if os.path.normcase(common) != os.path.normcase(root):
        return None
    # 严格位于目录「内」：Windows 会把尾部点/空格折叠到 root 自身
    # （``'...'``、``'.. '``），而 root 是目录不是文件路径。
    if os.path.normcase(target) == os.path.normcase(root):
        return None
    return target


def collect_files(sftp, remote_dir, result, rel_prefix, only_data, depth=0):
    """递归收集远端文件（原地 append 到 `result`）。

    从 `SftpViewSet._collect_files` 搬成模块函数：SSE 端点与 SFTP 下载作业
    （`apps/jobs/sftp_job.py`）要用同一份「什么算可下载的数据文件」判定，
    抄第二份必然漂移。跳过规则一条没动：
    隐藏文件、非 `.csv`、以及 `Sum_*.csv` 这类汇总导出（不是逐件 ATE 数据）。

    远端列目录失败只 warn 后跳过该层（与既有语义一致）—— 一层读不到不该让整次下载失败。
    """
    from stat import S_ISDIR                      # 局部导入：与 views 原实现一致
    from apps.datafiles.views import _is_summary_csv

    remote_dir = remote_dir.rstrip('/')
    if depth > MAX_REMOTE_DEPTH:
        logger.warning(
            "SFTP listdir depth limit %s reached at %s",
            MAX_REMOTE_DEPTH, remote_dir)
        return
    try:
        attrs = sftp.listdir_attr(remote_dir)
    except Exception as e:
        logger.warning(f"SFTP listdir failed for {remote_dir}: {e}")
        return

    for attr in attrs:
        name = attr.filename
        if name.startswith('.'):
            continue
        if not is_safe_rel_name(name):
            logger.warning(
                "SFTP listing rejected unsafe name %r under %s",
                name, remote_dir)
            continue
        remote_path = f"{remote_dir}/{name}"
        rel_path = f"{rel_prefix}{name}" if rel_prefix else name

        if S_ISDIR(attr.st_mode):
            collect_files(sftp, remote_path, result, f"{rel_path}/", only_data, depth + 1)
        else:
            ext = os.path.splitext(name)[1].lower()
            if only_data and (ext != '.csv' or _is_summary_csv(name)):
                continue
            result.append((remote_path, rel_path, attr.st_size, attr.st_mtime))

# 分块大小：256KB —— 与 paramiko 内部读缓冲兼容，SSE 事件节流到 ~10/s，避免
# 小文件催出一堆 99% 的事件（见下方 PROGRESS_EVENT_INTERVAL）。
DOWNLOAD_CHUNK_SIZE = 256 * 1024
PROGRESS_EVENT_INTERVAL = 0.1  # 秒：两次 progress 事件的最小间隔

DEFAULT_TIMEOUT_SEC = 600
MIN_TIMEOUT_SEC = 30
MAX_TIMEOUT_SEC = 3600


class DirDownloadTimeout(TimeoutError):
    """目录下载整体超时：中止整个 SSE 流（不再逐文件重试）。"""


# OPS-6：SFTP 传输写 ``<最终名>.part``，完成后在 media 锁内一次 ``os.replace``
# 发布。传输（网络、可达分钟级）留在锁外，备份拍到的最终名下永远是完整文件；
# 中途失败/断开清理的是 part（既有 *_partial 断言语义不变——最终名从头到尾没出现
# 过半截文件）。``download_dir_events`` 把 MediaLockTimeout 当**全局中止**处理：
# 备份能占锁到分钟级，逐文件各等 30s 只会把一次目录下载拖成挂死。
PART_SUFFIX = '.part'


def _publish_part(part_path, final_path, context):
    """锁内发布 + 失败清理。成功返回 ``None``；失败返回异常对象（part 已清理）。

    I2（OPS-6 复核）：catch 的集合必须是 ``media_guard`` 的**全部**契约异常加一般
    ``OSError``——只 catch ``MediaLockTimeout`` 时，Windows 上最常见的「目标 CSV 正被
    Excel 打开」（``PermissionError``）会穿出单文件生成器：SSE 断流、无 ``error`` 事件，
    并把 ``.part`` 漏在 ``MEDIA_ROOT``（``_scan_orphaned_disk`` 因 ``x.csv.part`` 过不了
    ``_is_data_csv`` 而看不见它，于是每一轮 ``backup_media`` 的 tar 都会带走它）。
    调用方**必须**检查返回值：这里不静默吞异常，也不在失败时保留 part。
    """
    try:
        publish_media_part(part_path, final_path, context=context)
    except (MediaLockTimeout, MediaLockPathError, OSError) as exc:
        discard_media_part(part_path)
        return exc
    return None


def _publish_error_detail(exc):
    """发布失败 → ``(稳定 code, 可渲染中文 message)``。

    code 给前端/日志做分支；message 自解释——SSE 消费端（``frontend/src/api/sftp.ts``）
    只读 ``data.message``，所以两条都必备，缺 message 就只剩一条死掉的进度条。
    """
    if isinstance(exc, MediaLockTimeout):
        return ('media_busy',
                '数据备份/批量写入占用 media 协调锁，发布超时，请稍后重试')
    if isinstance(exc, MediaLockPathError):
        return ('media_lock_unavailable',
                f'media 协调锁不可用（部署配置或磁盘异常），发布失败，'
                f'请联系管理员：{exc}')
    return ('publish_failed',
            '文件已下载但无法改名到最终文件（目标文件可能正被其他程序（如 Excel）'
            f'占用），请关闭后重试：{exc}')


def clamp_timeout(value):
    """钳位用户传入的超时（秒）到 [30, 3600]，非法输入回退默认 600。"""
    try:
        seconds = int(value)
    except (TypeError, ValueError):
        seconds = DEFAULT_TIMEOUT_SEC
    return min(MAX_TIMEOUT_SEC, max(MIN_TIMEOUT_SEC, seconds))


def resolve_download_timeout(user, payload):
    """下载超时（秒）：请求显式值优先，缺省取账号设置，统一钳位。"""
    raw = (payload or {}).get('timeout')
    if raw is None:
        setting, _ = provision_user_setting(user)
        raw = setting.sftp_download_timeout
    return clamp_timeout(raw)


@contextmanager
def channel_timeout(sftp, seconds):
    """临时把 SFTP channel 的 socket 超时设为 ``seconds``，退出时恢复原值。

    pool 里的连接会被复用（pool._Entry），若不恢复，后续 listdir 等操作会继承
    这个宽松超时。contextmanager 保证异常路径也恢复。
    """
    try:
        channel = sftp.get_channel()
    except Exception:
        # 测试替身或异常连接没有 channel：交给下游处理
        yield
        return
    try:
        old = channel.gettimeout()
        channel.settimeout(seconds)
    except Exception:
        old = None
    try:
        yield
    finally:
        try:
            if old is not None:
                channel.settimeout(old)
        except Exception:
            logger.warning('Failed to restore SFTP channel timeout', exc_info=True)


def iter_remote_chunks(sftp, remote_path, chunk_size=DOWNLOAD_CHUNK_SIZE):
    """逐块读取单个远端文件（256KB），单文件与目录下载共用。

    ``SFTPFile.read`` 内部会按 paramiko 的请求上限拆小请求，返回恰好
    ``chunk_size`` 的首个缓冲区（不足时返回剩余字节），耗尽后返回 b''。
    """
    remote = sftp.open(remote_path, 'rb')
    try:
        while True:
            chunk = remote.read(chunk_size)
            if not chunk:
                return
            yield chunk
    finally:
        remote.close()


def _progress_ratio(done, total):
    """进度百分比（0–100）：total 为 0（远端未报大小）时视为已完成。"""
    if not total:
        return 100
    return min(100, round(done * 100 / total))


def download_file_events(sftp, user, remote_path, file_path, timeout_sec):
    """生成单文件下载的 SSE 事件（dict 序列，由调用方 json.dumps 组装）。

    Events:
    - ``{'event': 'progress', 'percent', 'speed', 'eta', 'filename',
        'bytes_done', 'total_bytes'}``
    - ``{'event': 'done', 'filename', 'size', 'datafile_id'}``
    - ``{'event': 'error', 'code'?, 'message'}`` —— 发布段失败额外带稳定 ``code``
      （``media_busy``/``media_lock_unavailable``/``publish_failed``，见
      :func:`_publish_error_detail`；传输失败分支只给异常文本）

    失败/超时/客户端断开时清理半截文件；客户端断开（GeneratorExit）时还要
    invalidate 池里可能已失效的连接。
    """
    filename = os.path.basename(remote_path)
    part_path = file_path + PART_SUFFIX
    active_temp.register(part_path)   # 强杀时由关停清理/启动清扫收它；注销在原语里
    start = time.time()
    deadline = start + timeout_sec
    bytes_done = 0
    last_event = 0.0

    # 目标目录：视图层经 _user_upload_dir 已创建；此处兜底保证生成器独立可用
    try:
        os.makedirs(os.path.dirname(file_path), exist_ok=True)
    except OSError:
        pass

    try:
        # 远端大小：一次 stat（进度百分比/秒速/ETA 的基准）
        total_bytes = sftp.stat(remote_path).st_size or 0

        with channel_timeout(sftp, timeout_sec):
            with open(part_path, 'wb') as local:
                chunk_iter = iter_remote_chunks(sftp, remote_path)
                while True:
                    # 先查 deadline 再读：传输停滞（一次 read 即超时）也要先
                    # 发出进度事件（最后一次 read 后发的进度不会被吞掉）
                    now = time.time()
                    if now > deadline:
                        raise TimeoutError(
                            f'下载超时（超过 {timeout_sec} 秒）')
                    try:
                        chunk = next(chunk_iter)
                    except StopIteration:
                        break
                    local.write(chunk)
                    bytes_done += len(chunk)
                    now = time.time()
                    elapsed = now - start
                    # 节流：0.1s 内不重复发 progress；最后一块强制发（100%）
                    if now - last_event < PROGRESS_EVENT_INTERVAL and bytes_done < total_bytes:
                        continue
                    last_event = now
                    speed = bytes_done / elapsed if elapsed > 0 else 0
                    eta = (total_bytes - bytes_done) / speed if speed > 0 else 0
                    yield {
                        'event': 'progress',
                        'percent': _progress_ratio(bytes_done, total_bytes),
                        'speed': round(speed / 1048576, 2),
                        'eta': round(eta),
                        'filename': filename,
                        'bytes_done': bytes_done,
                        'total_bytes': total_bytes,
                    }
    except GeneratorExit:
        # 客户端中途断开：连接状态不可靠，重建连接
        pool.invalidate(user.id)
        _remove_partial(part_path)
        raise
    except Exception as e:
        pool.invalidate(user.id)
        _remove_partial(part_path)
        yield {
            'event': 'error',
            'message': str(e) or e.__class__.__name__,
        }
        return

    # OPS-6：传输只写 part，成功后在 media 锁内原子发布（备份拍不到半截最终名文件）。
    # I2：这次发布**在大 try/except 之外**，所以 _publish_part 必须把失败全部接住并
    # 变成 error 事件（异常穿出这里 = 断流 + 漏 part）。
    failure = _publish_part(part_path, file_path, 'sftp publish')
    if failure is not None:
        code, message = _publish_error_detail(failure)
        logger.warning('SFTP publish failed for %s: %s', file_path, failure,
                       exc_info=failure)
        yield {'event': 'error', 'code': code, 'message': message}
        return

    # 下载完成 → 注册（与 download / download_batch 同语义：下载即注册）
    try:
        datafile = register_import_row(user, file_path, 'single')
    except Exception as e:
        pool.invalidate(user.id)
        _remove_partial(file_path)
        yield {'event': 'error', 'message': str(e) or e.__class__.__name__}
        return

    yield {
        'event': 'done',
        'filename': os.path.basename(file_path),
        'size': datafile.file_size,
        'datafile_id': datafile.id,
    }


def download_dir_events(sftp, user, file_list, local_dir, dir_name, timeout_sec):
    """目录批量下载的 SSE 事件生成器（进度按**总下载字节数**计算）。

    ``file_list`` 由视图层 ``_collect_files`` 预收集：
    ``(remote_path, rel_path, remote_size, mtime)``（与旧实现同构）。

    Events：
    - ``{'event': 'progress', 'current', 'total', 'filename', 'rel_path',
        'percent', 'speed', 'eta', 'bytes_done', 'total_bytes'}``
      —— percent = 实际累计下载字节 / 远端文件大小总和；**分块到达即更新**
      （0.1s 节流 + 每文件至少一次补偿事件），大文件下载期间进度条实时前进，
      不会再卡在低百分比。
    - ``{'event': 'error', 'filename', 'code'?, 'message'}`` —— 单文件失败：清理半截
      文件后继续下一个文件（与旧行为一致）；发布段失败带 ``code``（同单文件下载）。
    - ``{'event': 'done', 'dir_name', 'file_count', 'total', 'saved_dir'}``

    超时（``DirDownloadTimeout``）是全局性的：中止整个目录下载并清理当前
    半截文件；客户端断开（GeneratorExit）时同样清理并 invalidate 连接。
    """
    total_bytes = sum(size for _, _, size, _ in file_list)
    total_files = len(file_list)
    bytes_done = 0
    success_count = 0
    start_time = time.time()
    deadline = start_time + timeout_sec
    last_event = 0.0
    current_partial = None

    # 批次组合自动挂接（与 BatchDirImportView 同语义）。远端目录名不可信：
    # 行与组合都用规范化后的名字；规范化失败时行退到安全的 ``'download'``，
    # 但绝不中止流（与单文件失败「清理后继续」同语义）。
    try:
        batch_name = normalize_batch_name(dir_name)
        combination = ensure_batch_combination(user, batch_name)
    except ValueError:
        logger.warning(
            'SFTP dir download: invalid batch name %r, rows fall back to '
            '"download"', dir_name)
        batch_name, combination = 'download', None

    def progress_event(index, rel_path):
        elapsed = time.time() - start_time
        speed = bytes_done / elapsed if elapsed > 0 else 0
        eta = (total_bytes - bytes_done) / speed if speed > 0 else 0
        return {
            'event': 'progress',
            'current': index + 1,
            'total': total_files,
            'filename': os.path.basename(rel_path),
            'rel_path': rel_path,
            'percent': _progress_ratio(bytes_done, total_bytes),
            'speed': round(speed / 1048576, 2),
            'eta': round(eta),
            'bytes_done': bytes_done,
            'total_bytes': total_bytes,
        }

    try:
        with channel_timeout(sftp, timeout_sec):
            for index, (remote_fp, rel_path, _size, _mtime) in enumerate(file_list):
                local_file_path = safe_local_file_path(local_dir, rel_path)
                if local_file_path is None:
                    logger.warning(
                        'SFTP download rejected unsafe rel_path %r under %s',
                        rel_path, local_dir)
                    yield {
                        'event': 'error',
                        'filename': os.path.basename(rel_path.replace('\\', '/')),
                        'message': '目录条目包含非法路径，已拒绝',
                    }
                    continue
                os.makedirs(os.path.dirname(local_file_path), exist_ok=True)
                # OPS-6：写 part、锁内发布（同 download_file_events，见 PART_SUFFIX）
                part_path = local_file_path + PART_SUFFIX
                active_temp.register(part_path)  # 注销在发布/丢弃原语里
                current_partial = part_path
                pending = False
                try:
                    if time.time() > deadline:
                        raise DirDownloadTimeout(
                            f'目录下载超时（超过 {timeout_sec} 秒）')
                    with open(part_path, 'wb') as local:
                        chunk_iter = iter_remote_chunks(sftp, remote_fp)
                        while True:
                            # 先查 deadline 再读（与单文件下载一致）
                            if time.time() > deadline:
                                raise DirDownloadTimeout(
                                    f'目录下载超时（超过 {timeout_sec} 秒）')
                            try:
                                chunk = next(chunk_iter)
                            except StopIteration:
                                break
                            local.write(chunk)
                            bytes_done += len(chunk)
                            pending = True
                            now = time.time()
                            if now - last_event >= PROGRESS_EVENT_INTERVAL:
                                yield progress_event(index, rel_path)
                                pending = False
                                last_event = now
                    # 注意：这里**不能**提前清空 current_partial。part 虽已写完，
                    # 但此刻尚未发布——下一行补偿事件就是一个 yield，客户端在这里
                    # 断开时文件仍是「完整但未发布的 .part」；提前清空会让外层
                    # GeneratorExit handler 跳过清理，把一个完整残片永久留在
                    # 用户目录（远端列出的大小大于实际字节时最后一块会被节流，
                    # 最常命中这条路径）。
                    # 清空保留到本轮收尾（发布成功=part 已改名；发布失败=已丢弃）。
                    # 小文件整体读完可能不足 0.1s：补偿发最后一个事件，
                    # 保证「每文件至少一次」更新（文件计数/百分比的最终值）
                    if pending:
                        yield progress_event(index, rel_path)
                    # OPS-6：media 锁内原子发布 part→最终名。锁被备份占用是
                    # **全局中止**（逐文件各撞 30s 会把一次目录下载拖成挂死），
                    # 与 DirDownloadTimeout 同形：报错后 return，不发 done。
                    # 其余发布失败（I2 那族，如 Windows 目标被 Excel 占用）仍按
                    # 「单文件失败：清理 + 报错 + 继续下一文件」处理，不牵连整批。
                    failure = _publish_part(
                        part_path, local_file_path, 'sftp dir publish')
                    if failure is not None:
                        code, message = _publish_error_detail(failure)
                        logger.warning(
                            'SFTP dir publish failed for %s: %s',
                            local_file_path, failure, exc_info=failure)
                        if isinstance(failure, MediaLockTimeout):
                            yield {'event': 'error', 'filename': '',
                                   'code': code, 'message': message}
                            return
                        yield {'event': 'error',
                               'filename': os.path.basename(rel_path),
                               'code': code, 'message': message}
                        continue
                    # 下载即注册（与单文件/旧目录下载同语义），且**注册成功才
                    # 算一只**（G7）：没登记的文件在应用里不存在、还会被修复
                    # 中心报成孤儿，把它计进 file_count 等于让进度说谎。
                    # 文件留在原地不删（与单文件下载不同）：整批里删成功落盘的
                    # 数据比留一只待登记的孤儿更危险，孤儿由修复中心/DATA-6 收。
                    try:
                        register_import_row(
                            user, local_file_path, 'batch', batch_name,
                            combination=combination)
                    except Exception as exc:
                        logger.warning(
                            'Auto-register failed for %s: %s',
                            local_file_path, exc, exc_info=True)
                        yield {
                            'event': 'error',
                            'filename': os.path.basename(rel_path),
                            'message': f'下载完成但登记失败：{exc}',
                        }
                    else:
                        success_count += 1
                except DirDownloadTimeout:
                    raise
                except Exception as e:
                    # 单文件失败：清理半截 part + 报错，继续下一文件
                    logger.warning(f"SFTP download failed for {remote_fp}: {e}")
                    _remove_partial(part_path)
                    yield {
                        'event': 'error',
                        'filename': os.path.basename(rel_path),
                        'message': str(e),
                    }
                # 本文件已收尾（成功或单文件错误已处理）：清除残留引用
                current_partial = None
    except DirDownloadTimeout as e:
        if current_partial is not None:
            _remove_partial(current_partial)
        pool.invalidate(user.id)
        yield {'event': 'error', 'filename': '', 'message': str(e)}
        return
    except GeneratorExit:
        # 客户端中途断开：连接状态不可靠，重建连接并清理半截文件
        if current_partial is not None:
            _remove_partial(current_partial)
        pool.invalidate(user.id)
        raise
    except Exception:
        if current_partial is not None:
            _remove_partial(current_partial)
        pool.invalidate(user.id)
        raise

    yield {
        'event': 'done',
        'dir_name': dir_name,
        'file_count': success_count,
        'total': total_files,
        'saved_dir': local_dir,
    }


def download_events_to_sse(events):
    """把事件 dict 生成器包装成 ``data: {json}\\n\\n`` 的 SSE 字节流。"""
    for event in events:
        yield f"data: {json.dumps(event)}\n\n"
