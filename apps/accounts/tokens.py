"""JWT issuance and refresh-token revocation helpers.

``CHECK_REVOKE_TOKEN`` already makes every access/refresh token issued before
a password change fail authentication. Blacklisting the outstanding rows as
well makes ``/auth/refresh/`` itself return 401 instead of minting an access
token that the API will reject.
"""

from datetime import timedelta

from django.utils import timezone
from rest_framework_simplejwt.token_blacklist.models import (
    BlacklistedToken,
    OutstandingToken,
)
from rest_framework_simplejwt.tokens import RefreshToken
from rest_framework_simplejwt.utils import datetime_from_epoch

REMEMBER_CLAIM = 'remember'
REMEMBER_REFRESH_LIFETIME = timedelta(days=30)


def sync_outstanding_expiry(token):
    """把已在库的 OutstandingToken 行同步成 ``token`` 当前的串与到期时刻。

    ``for_user()``／SimpleJWT 轮换都按默认 7 天写过 ``expires_at``；只改内存里
    的 exp 而不同步这一行的话，改密吊销会漏掉第 8–30 天的 remember token。
    调用前提：``token`` 的 exp 已是目标寿命（``set_exp`` 之后）。
    """
    OutstandingToken.objects.filter(jti=token.payload['jti']).update(
        token=str(token),
        expires_at=datetime_from_epoch(token.payload['exp']),
    )


def get_tokens_for_user(user, *, remember=False):
    refresh = RefreshToken.for_user(user)
    if remember:
        refresh[REMEMBER_CLAIM] = True
        refresh.set_exp(lifetime=REMEMBER_REFRESH_LIFETIME)
        # for_user() 已按默认 7 天写过 OutstandingToken.expires_at；不同步的话，
        # 改密吊销会漏掉第 8–30 天的 remember token。
        sync_outstanding_expiry(refresh)
    return {
        'refresh': str(refresh),
        'access': str(refresh.access_token),
    }


def revoke_refresh_tokens(user):
    tokens = OutstandingToken.objects.filter(
        user=user, expires_at__gt=timezone.now()
    )
    for token in tokens:
        BlacklistedToken.objects.get_or_create(token=token)
