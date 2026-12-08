"""SFTP 非流式下载的落盘原子性（OPS-6 C2 同族：``*.part`` + 锁内发布）。

``apps/sftp/views.py`` 的四个直接落盘端点（``download`` / ``download_batch`` /
``_single_download_parse`` / ``_batch_download_parse``）此前把 ``sftp.get`` 直接写到
**最终文件名**：整个传输窗口里 ``MEDIA_ROOT`` 下摆着一份半截 CSV，``backup_media``
一拍就把它 tar 进归档 —— 正是 OPS-6 为上传侧消掉的那个缺陷类。这里改用与
``downloads.py``（SSE 路径）同一对原语：传输写 ``<最终名>.part``，写完在 media 锁内
一次 ``os.replace`` 发布。**最终文件的名字与字节一字不变**（碰撞后缀仍由调用方的
``resolve_local_path`` 决定，本函数只负责「写哪儿、怎么落到最终名」）。

为什么不直接复用 ``downloads.py`` 里的 ``_publish_part``：那条是流式生成器的收尾，
失败要翻成 SSE ``error`` 事件；这里的调用方是普通 JSON 端点，失败就该照原样向上
抛（视图已有的 400/逐文件 warning 语义不变），只需要「不留 part」这一条保证。

锁序仍按 DATA-4 定的方向：本函数的 media 临界区在 ``register_import_row`` **之前**
就结束了（调用方先 ``fetch_media_file``、再注册），绝不出现 media→import 的嵌套。

单独成模块是因为 ``apps/sftp/views.py`` 已贴 600 行闸（598），按 lessons
2026-11-29「先外移等量代码再接线」把写盘临界区整块放进来，调用点只剩一行。
"""

from apps.common import active_temp
from apps.datafiles.views.media_publish import (
    discard_media_part,
    publish_media_part,
)

from .downloads import PART_SUFFIX


def fetch_media_file(sftp, remote_path, final_path, context):
    """``sftp.get`` 落到 ``<final>.part``，再在 media 锁内发布为 ``final``。

    任何失败都先清掉 part 再向上抛：传输断在半路、发布撞 ``PermissionError``
    （Windows 上目标 CSV 正被 Excel 打开是常态）、``media_guard`` 超时或锁路径坏掉，
    都走这一条；用 ``finally`` 而不是 ``except Exception``，所以 ``KeyboardInterrupt``
    同样不会把 part 漏在盘上。调用方沿用既有的 400 / 逐文件 warning 语义。

    part 在传输前注册进 ``active_temp``（进程被强杀时关停/启动清扫才有人收它）；
    注销由发布/丢弃原语完成，本函数不再重复接线。
    """
    part_path = final_path + PART_SUFFIX
    active_temp.register(part_path)
    published = False
    try:
        sftp.get(remote_path, part_path)
        publish_media_part(part_path, final_path, context=context)
        published = True
    finally:
        if not published:
            discard_media_part(part_path)
