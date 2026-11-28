"""GET /api/v1/auth/audit-events/summary/ —— 审计页统计带（只读）。

固定近 7 个自然日窗口，与列表筛选解耦；边界按 TIME_ZONE 的整日零点。
"""
from datetime import datetime, time, timedelta

from django.db.models import Count
from django.utils import timezone
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts import audit
from apps.accounts.models import AuditEvent
from apps.accounts.permissions import FeaturePermission

WINDOW_DAYS = 7
ACCOUNT_CHANGE_EVENTS = (
    'password_changed',
    'password_reset',
    'user_created',
    'user_updated',
    'user_deleted',
)


class AuditEventSummaryView(APIView):
    permission_classes = [IsAuthenticated, FeaturePermission]
    required_feature = 'audit_log_view'

    def get(self, request):
        start_day = timezone.localdate() - timedelta(days=WINDOW_DAYS - 1)
        start = timezone.make_aware(datetime.combine(start_day, time.min))
        queryset = AuditEvent.objects.filter(created_at__gte=start)
        counts = {
            row['event']: row['count']
            for row in queryset.values('event').annotate(count=Count('id'))
        }
        by_event = {code: counts.get(code, 0) for code in audit.AUDIT_EVENTS}
        return Response({
            'window_days': WINDOW_DAYS,
            'total': queryset.count(),
            'login_failures': by_event['login_failure'],
            'account_locks': by_event['account_locked'],
            'account_changes': sum(
                by_event.get(code, 0) for code in ACCOUNT_CHANGE_EVENTS),
            'by_event': by_event,
        })
