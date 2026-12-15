from django.urls import path

from .views import WeightExportView, WeightParseView
from .views_workspace import WeightWorkspaceParseView

urlpatterns = [
    path('weight/parse/', WeightParseView.as_view(), name='weight-parse'),
    path('weight/export/', WeightExportView.as_view(), name='weight-export'),
    path('weight/workspace/parse/', WeightWorkspaceParseView.as_view(),
         name='weight-workspace-parse'),
]
