"""「记住我」：登录签发 30 天 refresh，且落库到期时间同步。"""

from django.urls import reverse
from django.utils import timezone
from rest_framework import status
from rest_framework.test import APITestCase
from rest_framework_simplejwt.token_blacklist.models import OutstandingToken
from rest_framework_simplejwt.tokens import RefreshToken

from apps.accounts.models import User

DAY = 24 * 60 * 60
DEFAULT_DAYS = 7
REMEMBER_DAYS = 30


def lifetime_seconds(raw_token):
    payload = RefreshToken(raw_token).payload
    return payload['exp'] - payload['iat']


class RememberMeLoginTests(APITestCase):
    def setUp(self):
        self.user = User.objects.create_user(
            username='carol', password='strong-pass-123'
        )
        self.url = reverse('login')
        self.payload = {'username': 'carol', 'password': 'strong-pass-123'}

    def test_login_without_remember_keeps_default_lifetime(self):
        resp = self.client.post(self.url, self.payload, format='json')
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        token = RefreshToken(resp.data['refresh'])
        self.assertNotIn('remember', token.payload)
        self.assertAlmostEqual(
            lifetime_seconds(resp.data['refresh']), DEFAULT_DAYS * DAY, delta=5
        )
        row = OutstandingToken.objects.get(jti=token.payload['jti'])
        self.assertAlmostEqual(
            (row.expires_at - timezone.now()).total_seconds(),
            DEFAULT_DAYS * DAY,
            delta=60,
        )

    def test_login_with_remember_extends_to_30_days(self):
        resp = self.client.post(
            self.url, {**self.payload, 'remember': True}, format='json'
        )
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        token = RefreshToken(resp.data['refresh'])
        self.assertIs(token.payload['remember'], True)
        self.assertAlmostEqual(
            lifetime_seconds(resp.data['refresh']), REMEMBER_DAYS * DAY, delta=5
        )
        row = OutstandingToken.objects.get(jti=token.payload['jti'])
        self.assertAlmostEqual(
            (row.expires_at - timezone.now()).total_seconds(),
            REMEMBER_DAYS * DAY,
            delta=60,
        )


class RememberMeRefreshTests(APITestCase):
    def setUp(self):
        self.user = User.objects.create_user(
            username='dave', password='strong-pass-123'
        )
        self.login_url = reverse('login')
        self.refresh_url = reverse('token-refresh')

    def _login(self, remember):
        body = {'username': 'dave', 'password': 'strong-pass-123'}
        if remember:
            body['remember'] = True
        return self.client.post(self.login_url, body, format='json')

    def test_rotation_preserves_remember_claim_and_30_day_lifetime(self):
        login = self._login(remember=True)
        resp = self.client.post(
            self.refresh_url, {'refresh': login.data['refresh']}, format='json'
        )
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        rotated = RefreshToken(resp.data['refresh'])
        self.assertIs(rotated.payload['remember'], True)
        self.assertAlmostEqual(
            lifetime_seconds(resp.data['refresh']), REMEMBER_DAYS * DAY, delta=5
        )
        row = OutstandingToken.objects.get(jti=rotated.payload['jti'])
        self.assertAlmostEqual(
            (row.expires_at - timezone.now()).total_seconds(),
            REMEMBER_DAYS * DAY,
            delta=60,
        )

    def test_rotation_without_remember_stays_default(self):
        login = self._login(remember=False)
        resp = self.client.post(
            self.refresh_url, {'refresh': login.data['refresh']}, format='json'
        )
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        rotated = RefreshToken(resp.data['refresh'])
        self.assertNotIn('remember', rotated.payload)
        self.assertAlmostEqual(
            lifetime_seconds(resp.data['refresh']), DEFAULT_DAYS * DAY, delta=5
        )
