"""审计统计带端点：固定近 7 个自然日，与列表筛选解耦。

窗口下界按 TIME_ZONE 的整日零点独立重算（不引视图常量），三种错实现各被钉死一条：
多退一天的自然日数、`now - 7*24h` 滚动窗、UTC 零点。
"""
import os
import sys
from datetime import datetime, time, timedelta
from unittest import mock

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings.unit')

import django  # noqa: E402

django.setup()

from django.test import RequestFactory, TestCase  # noqa: E402
from django.utils import timezone  # noqa: E402
from rest_framework.test import APIClient  # noqa: E402

from apps.accounts import audit, audit_summary_views  # noqa: E402
from apps.accounts.audit_summary_views import ACCOUNT_CHANGE_EVENTS  # noqa: E402
from apps.accounts.models import AuditEvent, User  # noqa: E402

SUMMARY_URL = '/api/v1/auth/audit-events/summary/'
PASSWORD = 'x-pass-12345678'


class AuditSummaryTests(TestCase):
    def setUp(self):
        self.admin = User.objects.create_user(
            'sum_admin', 'sa@localhost', PASSWORD, role='administrator')
        self.plain = User.objects.create_user('sum_plain', 'sp@localhost', PASSWORD)
        self.ip = '10.0.0.9'

    def _seed_at(self, event, created_at):
        """按绝对时间戳种一条事件：窗口边界只能这样钉，相对天数太粗。"""
        request = RequestFactory().get('/api/v1/auth/login/', REMOTE_ADDR=self.ip)
        audit.record(request, event)
        row = AuditEvent.objects.order_by('-id').first()
        self.assertIsNotNone(row, 'audit.record() 没有落行')
        AuditEvent.objects.filter(pk=row.pk).update(created_at=created_at)
        return row.pk

    def _seed(self, event, days_ago):
        return self._seed_at(event, timezone.now() - timedelta(days=days_ago))

    def _client(self, user=None):
        client = APIClient()
        if user is not None:
            client.force_authenticate(user=user)
        return client

    def test_counts_seven_day_window_and_zero_fills_events(self):
        self._seed('login_success', 0)
        self._seed('login_failure', 1)
        self._seed('account_locked', 2)
        self._seed('user_created', 3)
        self._seed('password_reset', 8)
        resp = self._client(self.admin).get(SUMMARY_URL)
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual(set(resp.data), {
            'window_days', 'total', 'login_failures', 'account_locks',
            'account_changes', 'by_event',
        })
        self.assertEqual(resp.data['window_days'], 7)
        self.assertEqual(resp.data['total'], 4)
        self.assertEqual(resp.data['login_failures'], 1)
        self.assertEqual(resp.data['account_locks'], 1)
        self.assertEqual(resp.data['account_changes'], 1)
        self.assertEqual(resp.data['by_event']['password_reset'], 0)
        self.assertEqual(len(resp.data['by_event']), 10)

    def test_window_lower_bound_is_local_midnight_of_day_six_days_ago(self):
        """下界承重：恰好落在零点那一秒计入，早一秒不计入。

        三种错实现至少各红一次：`timedelta(days=WINDOW_DAYS)`（多退一天）与
        `now - 7*24h`（滚动窗下界恒早于整日零点，除零点那一秒外）都会把「早一秒」
        那条收进窗口；UTC 零点（= 本地 08:00）则漏掉零点那条。
        """
        start = timezone.make_aware(datetime.combine(
            timezone.localdate() - timedelta(days=6), time.min))
        self._seed_at('login_failure', start)
        self._seed_at('login_failure', start - timedelta(seconds=1))
        resp = self._client(self.admin).get(SUMMARY_URL)
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual(resp.data['total'], 1)
        self.assertEqual(resp.data['login_failures'], 1)
        self.assertEqual(resp.data['by_event']['login_failure'], 1)

    def test_account_changes_counts_each_of_the_five_codes(self):
        """五个账号类码各计一次 = 5；手抄子集少抄一个码这里就少一。"""
        for code in ACCOUNT_CHANGE_EVENTS:
            self._seed(code, 0)
        resp = self._client(self.admin).get(SUMMARY_URL)
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual(resp.data['account_changes'], 5)
        for code in ACCOUNT_CHANGE_EVENTS:
            self.assertEqual(resp.data['by_event'][code], 1, code)

    def test_account_change_codes_are_registered_audit_events(self):
        """手抄子集必须仍被唯一清单覆盖：多出来的码在 `by_event` 里查不到。"""
        self.assertLessEqual(
            set(ACCOUNT_CHANGE_EVENTS), set(audit.AUDIT_EVENTS),
            'ACCOUNT_CHANGE_EVENTS 里有 audit.AUDIT_EVENTS 未登记的码')

    def test_unregistered_change_code_counts_zero_instead_of_500(self):
        """子集多出一个未登记码时统计带仍要 200 并计 0，不是 KeyError/500。"""
        with mock.patch.object(
                audit_summary_views, 'ACCOUNT_CHANGE_EVENTS',
                ACCOUNT_CHANGE_EVENTS + ('user_anonymized',)):
            resp = self._client(self.admin).get(SUMMARY_URL)
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual(resp.data['account_changes'], 0)

    def test_permissions(self):
        self.assertEqual(self._client(self.plain).get(SUMMARY_URL).status_code, 403)
        self.assertEqual(self._client().get(SUMMARY_URL).status_code, 401)

    def test_empty_db_returns_zero_values(self):
        resp = self._client(self.admin).get(SUMMARY_URL)
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual(resp.data['total'], 0)
        self.assertEqual(resp.data['by_event']['login_failure'], 0)
