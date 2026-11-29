from django.urls import include, path
from rest_framework.routers import DefaultRouter

from .serializers import RememberAwareTokenRefreshSerializer
from .audit_summary_views import AuditEventSummaryView
from .token_views import LastLoginTokenRefreshView
from .views import (
    AuditEventListView,
    ChangePasswordView,
    LoginView,
    LogoutView,
    UserProfileView,
    UserSettingsView,
)
from .views_users import UserManagementViewSet
from .views_avatar import AvatarView

router = DefaultRouter()
router.register(r'users', UserManagementViewSet, basename='user-management')

urlpatterns = [
    path('login/', LoginView.as_view(), name='login'),
    path('logout/', LogoutView.as_view(), name='logout'),
    # POST { "refresh": "<token>" } -> { "access": "<new>", "refresh": "<new>" }.
    # Token rotation + blacklist are governed by SIMPLE_JWT in
    # config/settings/base.py (ROTATE_REFRESH_TOKENS / BLACKLIST_AFTER_ROTATION).
    path(
        'refresh/',
        LastLoginTokenRefreshView.as_view(
            serializer_class=RememberAwareTokenRefreshSerializer
        ),
        name='token-refresh',
    ),
    path('profile/', UserProfileView.as_view(), name='profile'),
    # POST multipart file → {avatar: dataURL}；DELETE → {avatar: null}。
    # 只作用于自己，且不开公开 media 路由（spec 2026-11-28 §3.6）。
    path('avatar/', AvatarView.as_view(), name='avatar'),
    path('change-password/', ChangePasswordView.as_view(), name='change-password'),
    path('settings/', UserSettingsView.as_view(), name='settings'),
    # 只读端点：没有 detail 路由、没有任何写方法（spec §6「该端点只读」）。
    path('audit-events/summary/', AuditEventSummaryView.as_view(),
         name='audit-events-summary'),
    path('audit-events/', AuditEventListView.as_view(), name='audit-events'),
    path('', include(router.urls)),
]
