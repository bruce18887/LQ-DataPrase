"""``/auth/refresh/`` 的 last_login 节流接线。

必须在调用父类之前解析 refresh token：本仓开启了 ROTATE_REFRESH_TOKENS +
BLACKLIST_AFTER_ROTATION，父类成功后旧 token 已被拉黑，事后再构造
``RefreshToken(old)`` 会因黑名单校验抛 TokenError。
"""
from rest_framework_simplejwt.exceptions import TokenError
from rest_framework_simplejwt.tokens import RefreshToken
from rest_framework_simplejwt.views import TokenRefreshView

from .last_login import touch_last_login_if_stale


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

        response = super().post(request, *args, **kwargs)
        if response.status_code == 200 and user_id:
            touch_last_login_if_stale(user_id)
        return response
