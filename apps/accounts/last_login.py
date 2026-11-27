"""``last_login`` 的 24 小时节流刷新。

产品口径（2026-11-28）：登录后一直不退出的用户，「最后登录」也要在有操作时
最多每 24 小时刷新一次。刷新端点 ``/auth/refresh/`` 是现成的活动信号；纯挂机
没有请求时不写库。
"""
import logging
from datetime import timedelta

from django.db import DatabaseError
from django.db.models import Q
from django.utils import timezone

from .models import User

LAST_LOGIN_REFRESH_INTERVAL = timedelta(hours=24)

logger = logging.getLogger(__name__)


def touch_last_login_if_stale(user_id, *, now=None,
                              interval=LAST_LOGIN_REFRESH_INTERVAL):
    """把 ``last_login`` 刷新到 ``now``，但最多每 ``interval`` 写一次。

    用条件 UPDATE 而不是「先读后写」：并发刷新只会有一个请求命中，
    也不需要把 User 行拉回 Python。返回是否真的写了库。

    写库失败只记日志、不影响调用方 —— 登录时间不是刷新令牌的必要条件，
    为它让一次正常的 token 刷新返回 500 是本末倒置。
    """
    now = now or timezone.now()
    threshold = now - interval
    try:
        updated = User.objects.filter(pk=user_id).filter(
            Q(last_login__isnull=True) | Q(last_login__lte=threshold)
        ).update(last_login=now)
    except DatabaseError:
        logger.warning('last_login 24h 刷新失败 user_id=%s', user_id, exc_info=True)
        return False
    return bool(updated)
