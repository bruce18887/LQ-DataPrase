"""GET /api/v1/admin/files/stats/?owner_id= —— 管理员文件统计（只读）。

格式分布来自 DataFile.format_type，与 usage.by_type 的磁盘目录口径不是同一件事。
"""
from django.db.models import Count
from rest_framework.exceptions import ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.permissions import FeaturePermission
from apps.datafiles.models import DataFile


class AdminFileStatsView(APIView):
    permission_classes = [IsAuthenticated, FeaturePermission]
    required_feature = 'data_view_all'

    def get(self, request):
        raw = (request.query_params.get('owner_id') or '').strip()
        if not raw:
            raise ValidationError({'owner_id': '必须提供整数 owner_id'})
        try:
            owner_id = int(raw)
        except (TypeError, ValueError):
            raise ValidationError({'owner_id': '必须是整数'})
        queryset = DataFile.objects.filter(owner_id=owner_id)
        by_format = {
            row['format_type']: row['count']
            for row in queryset.values('format_type').annotate(count=Count('id')).order_by('format_type')
        }
        return Response({
            'file_count': queryset.count(),
            'hidden_count': queryset.filter(is_hidden=True).count(),
            'by_format': by_format,
        })
