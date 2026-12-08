"""个人中心 API 路由（挂载在 ``config/urls.py`` 的 ``/api/v1/`` 下）。"""

from django.urls import path

from . import views

urlpatterns = [
    path('personal/activity/', views.MyActivityView.as_view()),
    path('personal/artifacts/', views.MyArtifactsView.as_view()),
    path('personal/artifacts/<int:pk>/download/',
         views.ArtifactDownloadView.as_view()),
    path('personal/admin/users/<int:user_id>/activity/',
         views.AdminUserActivityView.as_view()),
    path('personal/admin/users/<int:user_id>/artifacts/',
         views.AdminUserArtifactsView.as_view()),
    path('personal/admin/users/<int:user_id>/summary/',
         views.AdminUserSummaryView.as_view()),
    path('personal/admin/users/<int:user_id>/quota/',
         views.AdminUserQuotaView.as_view()),
]
