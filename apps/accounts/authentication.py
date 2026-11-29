"""带账号生命周期的 JWT 认证（spec 2026-11-28 §3.3）。

替代 `SIMPLE_JWT` 默认的 `JWTAuthentication` 挂在
`REST_FRAMEWORK['DEFAULT_AUTHENTICATION_CLASSES']`，因此**所有** DRF 视图
（认证类为默认值的那些）都会先过这两道门。

顺序是规格的一部分：先有效期（账号整体失效）再改密（局部动作未完成）。
两条都拒绝时先报「过期」——它需要管理员介入，而改密用户自己就能做，
报错顺序决定用户被推去哪个页面。

豁免路径的理由：
* `change-password/` —— 不改密就永远出不去，必须留路；
* `profile/` —— 强制改密页要读自己的账号信息；
* `refresh/` —— 强制改密页到期要续签（refresh 也无 authentication_classes，
  这里只是兜住「请求顺手带了 Authorization 头」的形状）；
* `logout/` / `avatar/` —— 收拾会话与维护头像，都与「改没改密」无关。

名单按**精确路径**比较（`request.path` 去掉结尾斜杠后落在 `_EXEMPT_PATHS`
里才算豁免），不是前缀：前缀匹配会把 `profile/` 之后任何自带该前缀的地址
一并放行，豁免面随 URL 增长悄悄变大。判据
`tests_lifecycle_api.py::test_sibling_endpoint_sharing_a_prefix_is_not_exempt`
钉住「同前缀的兄弟端点仍 403」。

`force_authenticate` 直接替换 `request.user`，**不经过**这里 —— 既有 3000+
用例依赖那层绕过，因此本文件对它们的唯一要求是「默认认证类换掉后仍然全绿」。
"""

from rest_framework_simplejwt.authentication import JWTAuthentication

from .lifecycle import account_gate_reason, password_gate_reason

_EXEMPT_PATHS = frozenset({
    '/api/v1/auth/change-password',
    '/api/v1/auth/profile',
    '/api/v1/auth/refresh',
    '/api/v1/auth/logout',
    '/api/v1/auth/avatar',
})


def _normalized_path(request):
    """比较用的路径：去掉全部结尾斜杠（归一后两侧都不带斜杠）。

    URLconf 写的是带斜杠的形状，但 `APPEND_SLASH` 与代理改写都可能让
    `request.path` 少一个；按规范形状对齐后再做**精确**比较。
    """
    return (getattr(request, 'path', '') or '').rstrip('/')


class LifecycleJWTAuthentication(JWTAuthentication):
    def authenticate(self, request):
        # 异常类**不能**在模块顶层导入：本模块由 `REST_FRAMEWORK` 的字符串配置
        # 在 DRF 初始化期间导入，而 `apps.common.exceptions` 会
        # `from rest_framework.views import exception_handler` —— 那一刻
        # `rest_framework.views` 还没执行完，导入会炸成「circular import」。
        # 放到方法里（首次请求时才解析）就没有这个先后问题。
        from apps.common.exceptions import AccountExpired, PasswordChangeRequired

        result = super().authenticate(request)
        if result is None:
            return None
        user, _token = result
        if account_gate_reason(user) is not None:
            raise AccountExpired()
        if password_gate_reason(user) is not None:
            if _normalized_path(request) not in _EXEMPT_PATHS:
                raise PasswordChangeRequired()
        return result
