"""账号生命周期判定（spec 2026-11-28 §3.2）。

纯函数：只读用户对象字段与 ``settings``，不查库、不写库、不产生审计。
认证门（``authentication.py``）、登录视图、profile 接口与管理员 API 共用
这一份判据，避免「登录放行但随后每个请求 403」这类口径漂移。

管理员（``role == 'administrator'`` 或 ``is_superuser``）两个 gate 恒为 None：
有效期与强制改密是运维约束普通账号的手段，不能反过来把管理员锁在门外。
"""

from datetime import timedelta

from django.conf import settings
from django.utils import timezone


def is_admin(user) -> bool:
    # getattr 兜底：AnonymousUser 没有 ``role``（那是本 app 的字段），
    # 匿名请求一旦进 gate 就会 AttributeError。这里是判据不是契约，
    # 缺属性一律按「非管理员」处理，让下游继续走普通账号的判定。
    return (
        getattr(user, 'role', None) == 'administrator'
        or bool(getattr(user, 'is_superuser', False))
    )


def password_gate_reason(user, now=None):
    if is_admin(user):
        return None
    if user.must_change_password:
        return 'first_login'
    changed = user.password_changed_at
    if changed is None:
        return None
    now = now or timezone.now()
    if now - changed >= timedelta(days=settings.ACCOUNT_PASSWORD_MAX_AGE_DAYS):
        return 'expired'
    return None


def account_gate_reason(user, now=None):
    if is_admin(user):
        return None
    if user.valid_until is None:
        return None
    now = now or timezone.now()
    if now >= user.valid_until:
        return 'expired'
    return None


def days_remaining(until, now=None):
    if until is None:
        return None
    now = now or timezone.now()
    delta = until - now
    return max(0, (delta.days + (1 if delta.seconds else 0)))
