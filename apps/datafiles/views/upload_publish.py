"""单文件上传的「发布 → 落库」补偿序列（DATA-2，风险 D2 / D6-adjacent）。

`FileUploadView` 必须**先**把新内容落到最终文件名、**再**写 DB 行：OPS-6 锁序纪律 2
禁止 ``media_guard`` 与 ``transaction.atomic()`` 相套（本仓 SQLite 全档 IMMEDIATE 起手，
见 ``apps/common/media_coordinator.py``），所以「一个事务里既改文件又改行」做不到。
两步之间一旦失败（注入的 DatabaseError、SQLite busy、Ctrl+C），盘上就是新内容而库里
描述的是旧文件 —— 行数/列数/格式全停在上一版，读侧按行取到的却是另一份字节。本模块把
那**唯一一次**最终名改名包进补偿序列：

    staging（锁外）→ media 锁内一次 os.replace 发布 → 短事务落库 → 删补偿件
                                  ↑ 失败 ⇒ 锁内把 ``.bak-*`` 换回最终名
                                    （首发没有旧文件时删掉的只是本次发布的那一份）

四条取舍（都有判据点名，别在改动时顺手破掉）：

* **备份是复制，不是改名**（``shutil.copyfile``）：happy path 因此仍然只有一次
  ``os.replace(temp→final)``，``test_combination_integrity`` 里
  ``test_single_reupload_replaces_final_path_atomically_after_parsing`` 钉的形状
  （parse → 恰好一次 replace、改名前最终名下仍是旧字节）原样成立。代价是重传时把旧
  文件多读多写一遍，且这趟 IO **只在锁外**发生，不占 media 锁时长。
* 复制与清理都在锁外，锁只盖住最终名那一次改名（``media_coordinator`` 规则 3）；
  补偿换回时再取一次锁，锁序仍是 owner→path→media，段内没有任何 DB 调用。
* **补偿自身失败不掩盖原始异常**：``.bak-*`` 留在盘上就是旧内容的完整副本，宁可留一个
  待人工/一致性检查处理的文件，也绝不 auto-delete 真实数据（这条由
  ``test_upload_atomic_publish.test_failed_compensation_keeps_the_backup_and_the_original_error``
  钉住）。清理暂存/补偿件走 ``media_publish.discard_media_part``（不取锁的那条既有原语）——
  清理绝不能被锁超时挡住，否则一次成功的上传会因为「删不掉备份」答成 503。
* 崩溃边界（诚实交代）：进程在「已发布、未提交」之间被杀，补偿代码根本没机会跑 ——
  那种半程状态留下的是「盘=新、库=旧」+ 一个 ``.bak-*`` 副本，与 media_coordinator
  模块头已声明为**允许**的「move 失败但已提交」「孤儿磁盘文件」同族，由一致性检查/人工
  按备份件收敛；本模块消除的是**能观测到失败**的那一类（异常与 None）。

``.bak-*`` 与 ``.upload-*.tmp`` 都不以 ``.csv`` 结尾 ⇒ ``_scan_orphaned_disk`` 与一致性
检查的孤儿集合认不出它们，不会被当成未登记数据导入，也不会污染批次清单。

单独成模块而不是写进 ``_helpers.py``：后者已 572/600 行（lessons 2026-11-29
「先外移等量代码再接线」；先例 ``apps/sftp/staging.py``），且「发布顺序」是上传入口的
策略，不属于 ``media_publish`` 那层通用文件原语。
"""

import logging
import os
import shutil
import uuid

from ._helpers import _stage_single_upload
from .import_coordinator import RegistrationLostError
from .media_publish import (
    discard_media_part, publish_media_part, remove_media_files,
)

logger = logging.getLogger(__name__)

#: 发布段与补偿段的 ``media_guard`` context 标签（进 503 的 ``detail.operation``，
#: 也是判据识别「这一次改名是回滚而不是发布」的接缝）。
PUBLISH_CONTEXT = 'upload publish'
ROLLBACK_CONTEXT = 'upload rollback'
#: 补偿件中缀：``<最终名>.bak-<hex>``。刻意不以 ``.csv`` 结尾（见模块头）。
BACKUP_INFIX = '.bak-'


def _snapshot_final(final_path):
    """把发布前的最终名内容复制到 ``.bak-<hex>``；最终名不存在时返回 ``None``。

    复制留在锁外：读到的永远是**完整**文件（改最终名只有锁内那一次 ``os.replace``），
    而复制耗时不该算进持锁时长。复制中途失败（盘满/权限）当场抛，此时最终名还没被动过。
    """
    if not os.path.exists(final_path):
        return None
    backup = f'{final_path}{BACKUP_INFIX}{uuid.uuid4().hex}'
    try:
        shutil.copyfile(final_path, backup)
    except OSError:
        discard_media_part(backup)
        raise
    return backup


def _compensate_publish(final_path, backup):
    """把最终名换回发布前的内容：有备份 ⇒ 锁内一次改名；无备份 ⇒ 锁内删掉本次发布。

    任何失败都只记 ERROR 并**保留备份**（旧字节仍有副本），绝不把原始异常换成清理异常。
    ``remove_media_files`` 走的是删除侧那把受锁原语，因此无备份分支删掉的也只是本次
    刚发布、库里没有任何行描述它的那一份。
    """
    try:
        if backup:
            publish_media_part(backup, final_path, context=ROLLBACK_CONTEXT)
        else:
            remove_media_files([final_path])
    except Exception:
        logger.error(
            'upload rollback failed for %s; keeping backup %s for manual recovery',
            final_path, backup, exc_info=True,
        )


def publish_staged_upload(uploaded_file, file_path, write_row):
    """staging → 锁内原子发布 → ``write_row(parsed)`` 落库 → 清理补偿件。

    ``write_row`` 返回 ``None``（既有行在刷新前被删掉）与抛异常同等对待：都算「库没落地」
    ⇒ 回滚发布后向上抛 ``RegistrationLostError``，调用方答 409。落库真异常则原样上抛，
    锁超时（``MediaLockTimeout``）因此仍走全局处理器答 503。

    返回落库的那行；``temp`` 与 ``.bak-*`` 在所有路径上都不留在盘上（补偿失败的
    那一种例外 —— 备份件是刻意留下的恢复把手）。
    """
    temp_path, parsed = _stage_single_upload(uploaded_file, file_path)
    backup = None
    published = False
    try:
        try:
            backup = _snapshot_final(file_path)
            publish_media_part(temp_path, file_path, context=PUBLISH_CONTEXT)
            published = True
            row = write_row(parsed)
            if row is None:
                raise RegistrationLostError(f'登记未落地：{file_path}')
        except BaseException:
            # 最终名还没被改过 → 备份只是多余副本；已经改过 → 必须把它换回去。
            if published:
                _compensate_publish(file_path, backup)
            else:
                discard_media_part(backup)
            raise
    finally:
        discard_media_part(temp_path)
    discard_media_part(backup)  # 只有落库成功才走到这里
    return row
