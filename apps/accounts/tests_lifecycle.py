from datetime import timedelta

from django.contrib.auth.models import AnonymousUser
from django.test import TestCase
from django.utils import timezone

from apps.accounts.lifecycle import (
    account_gate_reason, days_remaining, is_admin, password_gate_reason,
)
from apps.accounts.models import User


class LifecycleGateTests(TestCase):
    def make(self, **kwargs):
        defaults = dict(username='u_life', password='x')
        defaults.update(kwargs)
        return User.objects.create_user(**defaults)

    def test_admin_exempt_from_both_gates(self):
        admin = self.make(role='administrator', must_change_password=True,
                          valid_until=timezone.now() - timedelta(days=1))
        self.assertIsNone(password_gate_reason(admin))
        self.assertIsNone(account_gate_reason(admin))

    def test_superuser_with_user_role_exempt_from_both_gates(self):
        """is_superuser 分支：role 仍是 user 也必须豁免（两条 gate 都走 is_admin）。

        前提断言不可省：若 role 被别处同步成 administrator，用例会悄悄改由
        role 分支通过，is_superuser 分支依旧零覆盖。
        """
        now = timezone.now()
        u = self.make(role='user', is_superuser=True,
                      must_change_password=True,
                      valid_until=now - timedelta(days=1))
        self.assertEqual(u.role, 'user')
        self.assertTrue(u.is_superuser)
        self.assertIsNone(password_gate_reason(u, now=now))
        self.assertIsNone(account_gate_reason(u, now=now))

    def test_is_admin_handles_anonymous_user(self):
        self.assertFalse(is_admin(AnonymousUser()))

    def test_first_login_flag(self):
        u = self.make(must_change_password=True)
        self.assertEqual(password_gate_reason(u), 'first_login')

    def test_password_age_boundaries(self):
        now = timezone.now()
        u = self.make(password_changed_at=now - timedelta(days=179, hours=23))
        self.assertIsNone(password_gate_reason(u, now=now))
        u.password_changed_at = now - timedelta(days=180)
        self.assertEqual(password_gate_reason(u, now=now), 'expired')

    def test_password_changed_at_none_is_not_expired(self):
        u = self.make()
        User.objects.filter(pk=u.pk).update(password_changed_at=None)
        u.refresh_from_db()
        self.assertIsNone(password_gate_reason(u))

    def test_validity_boundaries(self):
        now = timezone.now()
        u = self.make(valid_until=now + timedelta(seconds=1))
        self.assertIsNone(account_gate_reason(u, now=now))
        u.valid_until = now
        self.assertEqual(account_gate_reason(u, now=now), 'expired')

    def test_validity_null_means_unlimited(self):
        self.assertIsNone(account_gate_reason(self.make(valid_until=None)))

    def test_days_remaining_rounding(self):
        now = timezone.now()
        self.assertEqual(days_remaining(now + timedelta(days=2, hours=1), now=now), 3)
        self.assertIsNone(days_remaining(None, now=now))

    def test_days_remaining_clamps_expired_to_zero(self):
        """已过期（含恰好在 now）一律 0，绝不给负数——UI 拿它直接显示天数。"""
        now = timezone.now()
        self.assertEqual(days_remaining(now - timedelta(days=1), now=now), 0)
        self.assertEqual(days_remaining(now, now=now), 0)
