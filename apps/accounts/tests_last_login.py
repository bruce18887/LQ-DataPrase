"""令牌刷新时的 last_login 24 小时节流。

产品口径（2026-11-28）：用户登录后一直不退出时，「最后登录」也要在**有操作**时
最多每 24 小时刷新一次。前端 401 拦截器会定期调用 ``/auth/refresh/``，因此刷新
端点就是那条活动信号；纯挂机无请求时不写库。
"""
from datetime import timedelta

from django.test import TestCase
from django.urls import reverse
from django.utils import timezone
from rest_framework import status
from rest_framework_simplejwt.tokens import RefreshToken

from apps.accounts.models import User


class LastLoginRefreshTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(
            username='carol', password='strong-pass-123'
        )
        self.url = reverse('token-refresh')

    def _refresh(self):
        refresh = str(RefreshToken.for_user(self.user))
        return self.client.post(self.url, {'refresh': refresh}, format='json')

    def _set_last_login(self, value):
        User.objects.filter(pk=self.user.pk).update(last_login=value)

    def test_refresh_updates_stale_last_login(self):
        old = timezone.now() - timedelta(hours=25)
        self._set_last_login(old)

        resp = self._refresh()

        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.user.refresh_from_db()
        self.assertGreater(self.user.last_login, old)
        self.assertLess(
            timezone.now() - self.user.last_login, timedelta(minutes=1)
        )

    def test_refresh_keeps_recent_last_login(self):
        recent = timezone.now() - timedelta(hours=1)
        self._set_last_login(recent)

        resp = self._refresh()

        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.user.refresh_from_db()
        self.assertEqual(self.user.last_login, recent)

    def test_refresh_sets_last_login_when_null(self):
        self._set_last_login(None)

        resp = self._refresh()

        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.user.refresh_from_db()
        self.assertIsNotNone(self.user.last_login)

    def test_failed_refresh_does_not_touch_last_login(self):
        old = timezone.now() - timedelta(hours=25)
        self._set_last_login(old)

        resp = self.client.post(
            self.url, {'refresh': 'not-a-real-token'}, format='json'
        )

        self.assertEqual(resp.status_code, status.HTTP_401_UNAUTHORIZED)
        self.user.refresh_from_db()
        self.assertEqual(self.user.last_login, old)
