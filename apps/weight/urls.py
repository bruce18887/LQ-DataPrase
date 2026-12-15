from django.urls import path

from .views_workspace import (
    WeightWorkspaceExportCsvView,
    WeightWorkspaceExportReportView,
    WeightWorkspaceExportTrimTableView,
    WeightWorkspaceExportXlsxView,
    WeightWorkspaceParseView,
)

urlpatterns = [
    path('weight/workspace/parse/', WeightWorkspaceParseView.as_view(),
         name='weight-workspace-parse'),
    path('weight/workspace/export/xlsx/', WeightWorkspaceExportXlsxView.as_view(),
         name='weight-workspace-export-xlsx'),
    path('weight/workspace/export/trimtable/', WeightWorkspaceExportTrimTableView.as_view(),
         name='weight-workspace-export-trimtable'),
    path('weight/workspace/export/csv/', WeightWorkspaceExportCsvView.as_view(),
         name='weight-workspace-export-csv'),
    path('weight/workspace/export/report/', WeightWorkspaceExportReportView.as_view(),
         name='weight-workspace-export-report'),
]
