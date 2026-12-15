"""共享存储配额的唯一判定（spec 2026-12-08 §5，计划 Task 6）。

一只池子：上传数据（``MEDIA_ROOT/data/<username>/``）与作业/导出产物
（``MEDIA_ROOT/jobs/<user_id>/``）在 ``get_user_usage`` 的 ``total_bytes`` 里加总，
所以「作业产物占满空间」同样会拦住新的上传，反过来也一样。

判定是**软上限**语义（spec §5）：只看「当前占用 ≥ 配额」，不按本次请求的大小预测。
超限 ⇒ HTTP 413 + 稳定码 ``storage_quota_exceeded``，``used`` / ``quota`` 平铺进
响应体（``error_response`` 的 extra 契约，前端与 e2e 按名读取）。

三个口径必须明说：

* ``storage_quota_bytes is None``（或根本没有设置行）= 不限 —— 直接放行，连盘都不扫。
* ``fresh=True`` 清整表缓存：写路径低频，代价是一次扫描（十毫秒级），换来刚写完的
  占用立刻进判定；不带 fresh 的话同桶内可能读到写前值（``storage_usage`` 模块头）。
* 用户名不是安全路径段时 ``get_user_usage`` 会抛 ``ValueError``。这类账号的上传/合并
  入口本来就会以 400 拒绝（``_user_upload_dir`` 的 ``UnsafeUsernameError``），闸在这里
  **先判** ``is_safe_username`` 再放行，而不是把扫描包进宽 ``except ValueError`` —— 后者
  会把扫描层的其它 ValueError 也变成静默放行 —— 判据不靠这次扫描兜底。
"""

import functools

from apps.common.errors import error_response
from apps.common.usernames import is_safe_username
from apps.datafiles.storage_usage import get_user_usage

QUOTA_EXCEEDED_CODE = 'storage_quota_exceeded'


def quota_exceeded_response(user):
    """超配额 ⇒ 413 响应；未超/未设 ⇒ ``None``（调用方原样继续）。

    调用位置分两种形态，共 **21 处**强制点：

    * **内联闸 16 处**，统一形状 ``resp = quota_exceeded_response(request.user);
      if resp: return resp``，放在参数校验之后、重活/落库之前：单文件上传
      （``file_views.FileUploadView``）、合并（``combine_views.CombineFilesView``）、
      批次目录导入（``batch_views.BatchDirImportView``）、三个作业提交分支
      （``jobs.JobSubmitView`` 的 ``_submit_wafer_maps`` / ``_submit_export`` /
      ``_submit_sftp``），以及 10 处同步导出（``export.ExportViewSet`` 的
      ``sigma_limit`` 与 ``html_report``、``batch_report.BatchReportViewSet`` 的
      ``batch_html_report`` 与 ``generate_report``、``gage``、``buyoff``、
      ``weight.views_workspace`` 的三个导出视图、``file_correlation`` 的
      ``file_correlation_export``）。
    * **``@reject_over_quota`` 装饰器 5 处**，全部是 SFTP 的写盘端点（``download`` /
      ``download_file_stream`` / ``download_dir`` / ``download_batch`` /
      ``download_and_parse``）。装饰器只能看到请求入口，闸因此排在视图的参数校验
      之前 —— 超配额账号的坏参数请求拿到 413 而不是 400（取舍见下）。
    """
    setting = getattr(user, 'settings', None)
    if setting is None:
        return None
    quota = setting.storage_quota_bytes
    if quota is None:
        return None
    # best-effort 只覆盖**已知**分支：用户名不能安全拼进数据目录（'' / '.' / '..' /
    # 分隔符）时 ``get_user_usage`` 必抛，而这类账号在 ``_user_upload_dir`` 那一层
    # 已被 400 拦住 —— 这里放行，保住那条既有语义。先判再扫，扫描层其它 ValueError
    # 不再被吞（宽 ``except ValueError`` 会把它变成静默放行）。
    if not is_safe_username(user.username):
        return None
    usage = get_user_usage(user, fresh=True)
    used = usage['total_bytes']
    if used >= quota:
        return error_response(QUOTA_EXCEEDED_CODE, None, 413, used=used, quota=quota)
    return None


def reject_over_quota(view_method):
    """视图入口闸（DRF ``@action`` 之下）：超配额先返 413，否则原样调用。

    用在「落 ``data/<username>/`` 并注册 DataFile」的写盘视图上，替代每个视图里
    重复的 ``resp = quota_exceeded_response(...); if resp: return resp``。

    ``functools.wraps`` 是承重件：``@action`` 用 ``func.__name__`` 推导
    ``url_path`` / ``url_name`` 与 ``mapping`` 的处理器名，包装器不自报原名就会
    把多个端点挤到同一路径（``/sftp/wrapper/``）。

    与内联闸的位置差异：装饰器只能看到请求入口，参数校验因此排在闸**之后** ——
    超配额账号的坏参数请求拿到 413 而不是 400。这是五处统一形态的取舍（视图文件
    贴 600 行红线，内联复制不划算）；未设配额/未超限的请求顺序不受影响。
    """
    @functools.wraps(view_method)
    def wrapper(self, request, *args, **kwargs):
        resp = quota_exceeded_response(request.user)
        if resp:
            return resp
        return view_method(self, request, *args, **kwargs)

    return wrapper
