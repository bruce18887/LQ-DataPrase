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

from apps.common.errors import error_response
from apps.common.usernames import is_safe_username
from apps.datafiles.storage_usage import get_user_usage

QUOTA_EXCEEDED_CODE = 'storage_quota_exceeded'


def quota_exceeded_response(user):
    """超配额 ⇒ 413 响应；未超/未设 ⇒ ``None``（调用方原样继续）。

    调用位置有统一形状（六个强制点）：``resp = quota_exceeded_response(request.user);
    if resp: return resp`` —— 放在参数校验之后、重活/落库之前。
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
