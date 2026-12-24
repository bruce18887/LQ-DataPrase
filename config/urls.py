from datetime import datetime, timezone as dt_timezone
from pathlib import Path

from django.conf import settings
from django.contrib import admin
from django.http import FileResponse, Http404
from django.urls import include, path, re_path
from django.views.decorators.http import condition
from django.views.generic import RedirectView, TemplateView
from drf_spectacular.views import SpectacularAPIView, SpectacularSwaggerView

_spa_index = TemplateView.as_view(template_name='index.html')

urlpatterns = [
    # 前端管理页与 Django admin 同前缀：/admin/users、/admin/audit、/admin/files
    # 是前端路由（2026-11-05 账号审计 spec、2026-11-22 跨用户只读文件页），必须有
    # 精确路径在 admin 挂载之前交给 SPA catch-all。否则整页加载 / 刷新 / 分享链接会被
    # admin 的 catch-all 302 到 /admin/login/（2026-11-11 部署实测）；e2e 跑的是 Vite，
    # 自带 history fallback，覆盖不到单端口形态（判据：test/backend/test_admin_files_api.py
    # 的 AdminFilesSpaRouteTests 直接断 resolve().route 是这条正则本身）。
    # 其余 /admin/**（含 /admin/ 本身）仍归 Django admin。
    re_path(r'^admin/(?:users|audit|files)/?$', _spa_index),
    path('admin/', admin.site.urls),
    path('api/v1/auth/', include('apps.accounts.urls')),
    path('api/v1/', include('apps.datafiles.urls')),
    path('api/v1/', include('apps.analysis.urls')),
    path('api/v1/', include('apps.dashboard.urls')),
    path('api/v1/', include('apps.batch_report.urls')),
    path('api/v1/', include('apps.buyoff.urls')),
    path('api/v1/', include('apps.gage.urls')),
    path('api/v1/', include('apps.export.urls')),
    path('api/v1/', include('apps.sftp.urls')),
    path('api/v1/', include('apps.weight.urls')),
    path('api/v1/jobs/', include('apps.jobs.urls')),
    path('api/v1/', include('apps.personal.urls')),
    path('api/v1/', include('apps.common.urls')),
]

# API 文档只是开发期便利。drf-spectacular 的两个视图默认 AllowAny，而
# SPECTACULAR_SETTINGS 未设 SERVE_PERMISSIONS —— 打包版一旦暴露，外人
# 可匿名下载完整端点/参数结构。故用开关控制：开发态（config.settings.
# development）保留，standalone 关闭。注意健康检查不依赖这个开关：
# 探针走 /api/v1/health/（apps/common/health.py），各档都挂着。
if getattr(settings, 'API_DOCS_ENABLED', True):
    urlpatterns += [
        path('api/schema/', SpectacularAPIView.as_view(), name='schema'),
        path('api/schema/swagger/', SpectacularSwaggerView.as_view(url_name='schema'), name='swagger-ui'),
    ]

# ---------------------------------------------------------------------------
# Frontend SPA static assets
# ---------------------------------------------------------------------------
# Vite builds index.html with absolute URLs (``/assets/...``, ``/favicon.svg``,
# ``/icons.svg``) — NOT prefixed with ``STATIC_URL``.  In dev mode the Vite
# dev server serves them; in standalone/production mode we must serve them
# ourselves.  WhiteNoise only serves files under ``STATIC_URL`` (``/static/``),
# so we mount explicit views that stream the files directly from the
# ``frontend_dist`` directory (registered as a template dir in standalone.py).
#
# These patterns MUST come before the SPA catch-all below, otherwise the
# catch-all would return index.html for every asset request and the Vue app
# would never mount (browser receives HTML where it expects JS/CSS).


def _frontend_dist() -> Path | None:
    """Return the frontend_dist directory if configured, else None."""
    dirs = getattr(settings, 'TEMPLATES', [{}])[0].get('DIRS', [])
    return Path(dirs[0]) if dirs else None


def _serve_frontend_file(rel_path: str):
    """Return a view that serves a file from frontend_dist/<rel_path>.

    For directory mounts (e.g. ``assets/``), the trailing portion of the URL
    path is appended to ``rel_path`` so that ``/assets/foo.js`` resolves to
    ``frontend_dist/assets/foo.js``.

    Vite 的 ``/assets/**`` 文件名带内容哈希，按 immutable 长缓存并支持 304；
    其余（介绍书/intro、favicon）只给 ``no-cache`` + 条件校验，发布后可即时刷新。
    """

    def _resolve_file(path: str = '') -> Path:
        dist = _frontend_dist()
        if not dist:
            raise Http404('frontend_dist not configured')
        # Combine the mount-relative path with the captured sub-path.
        target_rel = f'{rel_path}/{path}' if path else rel_path
        dist_root = dist.resolve()
        file_path = (dist / target_rel).resolve()
        # Prevent path traversal: ensure the resolved path stays inside dist.
        # ``str.startswith`` was too weak -- a sibling directory sharing the
        # prefix (``frontend_dist_evil``) would pass the check.
        if not file_path.is_relative_to(dist_root):
            raise Http404('invalid path')
        if not file_path.is_file():
            raise Http404('file not found')
        return file_path

    def _etag(request, path: str = ''):
        try:
            st = _resolve_file(path).stat()
        except Http404:
            return None
        return f'"{st.st_size:x}-{st.st_mtime_ns:x}"'

    def _last_modified(request, path: str = ''):
        try:
            st = _resolve_file(path).stat()
        except Http404:
            return None
        return datetime.fromtimestamp(st.st_mtime, tz=dt_timezone.utc)

    @condition(etag_func=_etag, last_modified_func=_last_modified)
    def view(request, path: str = ''):
        file_path = _resolve_file(path)
        response = FileResponse(open(file_path, 'rb'))
        response['Cache-Control'] = (
            'public, max-age=31536000, immutable' if rel_path == 'assets'
            else 'no-cache')
        return response

    return view


# Serve the Vite-built assets (JS/CSS chunks) and top-level static files
# referenced by index.html with absolute paths.
urlpatterns += [
    re_path(r'^assets/(?P<path>.+)$', _serve_frontend_file('assets')),
    # 产品介绍书（docs/intro 构建期拷入 dist/intro）：必须挂在 SPA catch-all 之前，
    # 否则 /intro/index.html 会被 catch-all 返回应用 index.html。
    re_path(r'^intro/(?P<path>.+)$', _serve_frontend_file('intro')),
    path('intro/', _serve_frontend_file('intro/index.html')),
    path('intro', _serve_frontend_file('intro/index.html')),
    path('favicon.svg', _serve_frontend_file('favicon.svg')),
    # 浏览器的无条件兜底请求是 /favicon.ico：介绍书 HTML 已声明 link→/favicon.svg，
    # 常规加载不会再走到这里，但历史书签、部分代理/爬虫与未吃 <link> 的消费方仍直接要
    # 这个路径——这条路由的目的是让该路径返回**可用的 SVG 字节**，而不是落进下面那个
    # catch-all 拿到 200 + text/html 的 SPA 壳（修复前实测就是那个形状，并非 404）。
    # web 根下没有 .ico 资产（打包期 build/icon.ico 只给 Windows 外壳用），故复用同一份 favicon.svg。
    # 实测 Content-Type：FileResponse 按**文件名**猜 MIME ⇒ 本 URL 回 image/svg+xml
    # （不是 image/x-icon），已由 test/backend/test_intro_serving.py ② 钉死；
    # Chromium/Firefox 对声明图标与兜底请求都按内容识别 SVG，2026-11-14 e2e 实测无告警。
    path('favicon.ico', _serve_frontend_file('favicon.svg')),
    path('icons.svg', _serve_frontend_file('icons.svg')),
]

# SPA catch-all: serve index.html for any non-API, non-static route so that
# Vue Router handles client-side navigation (e.g. /login, /dashboard).
# This only takes effect when the ``frontend_dist`` template directory is
# registered (i.e. in standalone mode); in dev mode the Vite dev server
# handles routing.
urlpatterns += [
    re_path(r'^(?!api/|assets/|intro/|intro$|favicon\.svg|icons\.svg).*$', _spa_index),
]
