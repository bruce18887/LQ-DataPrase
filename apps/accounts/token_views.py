"""``/auth/refresh/`` 的 last_login 节流接线。

必须在调用父类之前解析 refresh token：本仓开启了 ROTATE_REFRESH_TOKENS +
BLACKLIST_AFTER_ROTATION，父类成功后旧 token 已被拉黑，事后再构造
``RefreshToken(old)`` 会因黑名单校验抛 TokenError。
"""
from rest_framework_simplejwt.exceptions import TokenError
from rest_framework_simplejwt.tokens import RefreshToken
from rest_framework_simplejwt.views import TokenRefreshView

from apps.common.errors import error_response

from .last_login import touch_last_login_if_stale
from .lifecycle import account_gate_reason
from .models import User


def _user_id_from_refresh(raw):
    if not isinstance(raw, str) or not raw:
        return None
    try:
        return RefreshToken(raw).payload.get('user_id')
    except TokenError:
        return None


class LastLoginTokenRefreshView(TokenRefreshView):
    def post(self, request, *args, **kwargs):
        # 先取 user_id，再让父类做轮换/黑名单。失败的刷新不碰 last_login。
        raw = request.data.get('refresh') if hasattr(request.data, 'get') else None
        user_id = _user_id_from_refresh(raw)

        # 过期账号在这里拒，而不是靠认证类：`TokenRefreshView` 的
        # `authentication_classes` 是空的（刷新本就发生在 access 已失效之后），
        # 全局默认认证类根本不会被调用。改密门**不**拦 refresh —— 强制改密页
        # 需要续签，否则页面开到一半 access 到期就卡住。
        if user_id:
            user = User.objects.filter(pk=user_id).first()
            if user is not None and account_gate_reason(user) is not None:
                return error_response(
                    'account_expired', '账号已过期，请联系管理员延长有效期', 403)

        response = super().post(request, *args, **kwargs)
        if response.status_code == 200 and user_id:
            touch_last_login_if_stale(user_id)
        return response
