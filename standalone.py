"""Entry point for PyInstaller standalone build.

When frozen (packaged by PyInstaller), this script:

1. Sets ``DJANGO_SETTINGS_MODULE`` to ``config.settings.standalone``
2. Ensures ``media/`` directory exists next to the executable
3. Runs database migrations automatically
4. Creates a default admin user if none exists
5. Collects static files (frontend SPA + Django admin assets)
6. Installs graceful-shutdown handlers (see apps/common/shutdown.py)
7. Starts the Django development server

Usage:
    LQ-DataPrase.exe                     # default port 8000
    LQ-DataPrase.exe --port 9000         # custom port
    LQ-DataPrase.exe --ready-fd 3        # write 'ready\\n' to fd 3 when server is up

Electron integration:
    When ``--ready-fd`` is provided, the script writes a JSON line to stdout
    after the server starts listening:  {"event":"ready","port":<port>}
    This allows the Electron host process to detect when the backend is ready.
"""

import argparse
import os
import sys
from pathlib import Path

# Loopback bind targets. Anything else means the API is reachable from the
# network, which the built-in default credential cannot survive. The server
# profile adds REQUIRE_BOOTSTRAP_ADMIN_PASSWORD on top, so the check is
# profile-based as well (see ``_requires_explicit_password``).
_LOOPBACK_HOSTS = ('127.0.0.1', 'localhost', '::1')

# Built-in first-run credential. Kept because the desktop UX assumes a
# one-click first login; ``_bootstrap`` refuses to use it whenever the process
# is network-visible or the settings profile forbids it.
_DEFAULT_BOOTSTRAP_PASSWORD = 'admin123'


def _requires_explicit_password(bind_host):
    """True when the built-in first-run credential must not be used.

    Two independent reasons: the process is reachable from the network
    (non-loopback ``--host``), or the settings profile says so. The server
    profile (``config.settings.server``) sets
    ``REQUIRE_BOOTSTRAP_ADMIN_PASSWORD`` because the 1.0 topology binds only to
    loopback behind nginx — a host check alone would never fire there.
    """
    from django.conf import settings

    return (
        getattr(settings, 'REQUIRE_BOOTSTRAP_ADMIN_PASSWORD', False)
        or bind_host not in _LOOPBACK_HOSTS
    )


def _setup_path():
    """Ensure the frozen bundle's root is on sys.path.

    PyInstaller extracts the collected packages into ``sys._MEIPASS``
    (the ``_internal/`` directory next to the exe).  Both the ``apps``
    and ``config`` packages live there, so we prepend it to ``sys.path``.
    """
    if getattr(sys, 'frozen', False):
        meipass = sys._MEIPASS
        if meipass not in sys.path:
            sys.path.insert(0, meipass)


def _setup_django():
    """Configure Django settings and run bootstrap."""
    os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings.standalone')

    import django
    django.setup()


def _promote_superusers():
    """Upgrade every superuser to the ``administrator`` role.

    The app's permissions check the custom ``role`` field only — never
    ``is_superuser`` — so a legacy superuser with role='user' (created by
    the stock ``create_superuser`` before the UserManager fix) is treated
    as a regular user. Returns the list of promoted usernames (for tests).
    """
    from django.contrib.auth import get_user_model
    User = get_user_model()
    promoted = []
    for user in User.objects.filter(is_superuser=True).exclude(role='administrator'):
        user.role = 'administrator'
        user.is_staff = True
        user.save(update_fields=['role', 'is_staff'])
        promoted.append(user.username)
    if promoted:
        print(f'[bootstrap] Promoted superuser(s) to administrator role: {", ".join(promoted)}', flush=True)
    return promoted


def _refuse_default_password_admins(bind_host='127.0.0.1') -> None:
    """Refuse to start while an *enabled* administrator still uses the built-in password.

    The create-branch interlock in ``_ensure_bootstrap_admin`` only guards the
    password it is about to set. A database that was first booted by the desktop
    profile already contains an ``admin`` row built with
    ``_DEFAULT_BOOTSTRAP_PASSWORD`` — that credential is public, so switching
    the same database to the server profile used to start a network-reachable
    superuser without ever hitting the interlock. Checked before the
    "an administrator exists, nothing to do" early return for exactly that reason.

    ``bind_host`` is only used in the refusal message: the scan fires whenever
    ``_requires_explicit_password(bind_host)`` is true, which covers BOTH the
    server profile and a desktop profile bound to a non-loopback host. Naming
    the host (and the concrete ``manage.py changepassword`` recovery) keeps the
    message truthful on either path (1.0 review A2 correction).
    """
    from django.contrib.auth import get_user_model
    from django.db.models import Q

    User = get_user_model()
    admins = User.objects.filter(is_active=True).filter(
        Q(role='administrator') | Q(is_superuser=True)
    )
    for admin in admins:
        if admin.check_password(_DEFAULT_BOOTSTRAP_PASSWORD):
            raise SystemExit(
                f'[bootstrap] Refusing to start (bind {bind_host}): enabled '
                f'administrator {admin.username!r} still uses the built-in '
                f'default password. Run "manage.py changepassword '
                f'{admin.username}" before starting again.'
            )


def _ensure_bootstrap_admin(bind_host='127.0.0.1'):
    """Make sure an active administrator exists without colliding on a username.

    ``views_users._revoke_superuser_on_demotion`` clears ``is_superuser`` /
    ``is_staff`` from the account being demoted. If the last administrator was
    named like the bootstrap username (``admin`` by default), the old
    "create a superuser when none exists" branch then called
    ``create_superuser('admin')`` on the existing row's username and died on
    the unique constraint — the packaged app refused to start.

    Rules:
      * the profile or bind host requires an explicit password and an enabled
        administrator still uses the built-in default one -> refuse to start;
      * an enabled administrator (``is_active`` and role='administrator' or
        ``is_superuser``) already exists -> do nothing;
      * the configured username exists AND the boot is network-visible / server
        profile -> only promote that row in place (and keep its password: the
        operator already owns that credential) when the operator confirmed it
        via ``LQDP_ALLOW_BOOTSTRAP_PROMOTE_EXISTING=1``; the same explicit-
        password interlock as the create branch still applies on top of that
        confirmation. On a loopback desktop boot the promote self-heals without
        opt-in (2026-11-30 ruling narrowing A3 to keep the packaged app from
        black-booting after the last administrator was demoted);
      * the username is free -> create the superuser, keeping the explicit-
        password interlock.

    Returns the created/promoted username, or None when nothing was needed.
    """
    from django.conf import settings
    from django.contrib.auth import get_user_model
    from django.db.models import Q

    User = get_user_model()
    requires_explicit = _requires_explicit_password(bind_host)
    if requires_explicit:
        # 顺序判据：必须跑在下面「已有启用管理员 → 直接返回」之前。桌面档首启建出来的
        # 那个默认口令管理员本身就是「已有启用管理员」，写在早退之后等于永远不咬人
        # （1.0 审查风险 A2；判据见 test_accounts_bootstrap_interlock）。
        _refuse_default_password_admins(bind_host)

    has_active_admin = User.objects.filter(is_active=True).filter(
        Q(role='administrator') | Q(is_superuser=True)
    ).exists()
    if has_active_admin:
        return None

    password = os.environ.get('LQDP_BOOTSTRAP_ADMIN_PASSWORD') or _DEFAULT_BOOTSTRAP_PASSWORD
    username = os.environ.get('LQDP_BOOTSTRAP_ADMIN_USER') or 'admin'

    existing = User.objects.filter(username=username).first()
    if existing is not None:
        if requires_explicit and existing.check_password(
            _DEFAULT_BOOTSTRAP_PASSWORD
        ):
            # Same interlock as the create branch below, applied to the row we
            # are about to promote: a first-run account built with the shipped
            # default password must not become a network-visible superuser
            # with a publicly known credential. Promotion never sets a
            # password, so this is the last chance to refuse. Ordered ahead of
            # the opt-in gate: confirming that an account *should* be an
            # administrator does not waive a known credential.
            raise SystemExit(
                f'[bootstrap] Refusing to promote existing user {username!r} with '
                f'built-in default password while binding {bind_host}. Change that '
                f'account password, or bind one of {", ".join(_LOOPBACK_HOSTS)}.'
            )
        if (
            requires_explicit
            and os.environ.get('LQDP_ALLOW_BOOTSTRAP_PROMOTE_EXISTING') != '1'
        ):
            # 1.0 审查风险 A3（2026-11-30 第二轮拍板收窄）：把一个已经存在的账号
            # 升成超管，等于把数据交给一个我们并不认识其归属的凭据。**只在网络可
            # 见 / 服务器档**要求显式确认 —— 回环单用户桌面照旧原地提升、口令不变，
            # 否则 Electron 打包版「最后一个管理员被降级」会黑启动（拒启走 stderr、
            # startupOutput 只收 stdout，弹窗看不到原因）。
            # 文案刻意**不**写 bind host：`test_refuses_promoting_default_password_when_not_loopback`
            # 那句 `assertIn('0.0.0.0', message)` 是「默认口令互锁排在 opt-in 之前」
            # 的顺序判据，写进来两道文案就同形、顺序判据失效。
            raise SystemExit(
                f'[bootstrap] Refusing to promote existing user {username!r} '
                'without explicit operator confirmation. Set '
                'LQDP_ALLOW_BOOTSTRAP_PROMOTE_EXISTING=1 only after verifying '
                'that this account should become administrator.'
            )
        existing.role = 'administrator'
        existing.is_superuser = True
        existing.is_staff = True
        existing.is_active = True
        existing.save(update_fields=['role', 'is_superuser', 'is_staff', 'is_active'])
        print(
            f"[bootstrap] WARNING: promoted existing user '{username}' to "
            'administrator (password unchanged)',
            flush=True,
        )
        return username

    if password == _DEFAULT_BOOTSTRAP_PASSWORD and requires_explicit:
        # Hard interlock: a network-visible service, or the server profile
        # behind nginx, must not ship with the publicly known first-run credential.
        hint = (
            '' if getattr(settings, 'REQUIRE_BOOTSTRAP_ADMIN_PASSWORD', False)
            else f', or bind one of {", ".join(_LOOPBACK_HOSTS)}'
        )
        raise SystemExit(
            f'[bootstrap] Refusing to start with the built-in default admin '
            f'credential (host {bind_host}). Set LQDP_BOOTSTRAP_ADMIN_PASSWORD '
            f'to a real password for this install{hint}.'
        )
    print(f'[bootstrap] Creating default admin user ({username})...', flush=True)
    User.objects.create_superuser(
        username=username,
        password=password,
        email='admin@localhost',
    )
    if password == _DEFAULT_BOOTSTRAP_PASSWORD:
        print(
            '[bootstrap] WARNING: using the built-in default password. This is only '
            'safe because the server is bound to loopback. Change it after first '
            'login, and set LQDP_BOOTSTRAP_ADMIN_PASSWORD before ever binding a '
            'non-loopback --host.',
            flush=True,
        )
    return username


def _bootstrap(bind_host='127.0.0.1'):
    """Run migrations, create superuser, collect static files."""
    from django.conf import settings
    from django.core.management import call_command

    base = settings.BASE_DIR

    # Ensure media and staticfiles directories exist
    media = settings.MEDIA_ROOT
    os.makedirs(media, exist_ok=True)
    os.makedirs(settings.STATIC_ROOT, exist_ok=True)

    # Run migrations
    print('[bootstrap] Running database migrations...', flush=True)
    call_command('migrate', '--run-syncdb', verbosity=0)

    # Ensure an administrator exists. A colliding username is promoted in
    # place instead of passed to create_superuser (which used to raise
    # IntegrityError after the last administrator was demoted).
    _ensure_bootstrap_admin(bind_host)

    # Repair legacy installs: older bootstraps used Django's stock
    # create_superuser, which never set the custom ``role`` field — those
    # admin accounts fell back to role='user' and the app's role-based
    # permission system treated them as regular users. Upgrade them so an
    # affected machine recovers on next start without any manual DB work.
    _promote_superusers()

    # Collect static files (only when the frontend dist is present)
    # In the standalone build we use WhiteNoise's finders to serve static files
    # directly from each app's static/ directory and from STATICFILES_DIRS. This
    # avoids a lengthy ``collectstatic`` pass on first run, which was the main
    # cause of the "cannot connect to server" startup timeout.
    if getattr(settings, 'WHITENOISE_USE_FINDERS', False):
        print('[bootstrap] Serving static files via WhiteNoise finders, skipping collectstatic.', flush=True)
    else:
        static_root = settings.STATIC_ROOT
        # In frozen builds, frontend_dist lives in sys._MEIPASS, not BASE_DIR.
        if getattr(sys, 'frozen', False):
            frontend_dist = Path(sys._MEIPASS) / 'frontend_dist'
        else:
            frontend_dist = base / 'frontend_dist'
        if frontend_dist.is_dir():
            # Skip collectstatic if the output directory already exists and is
            # non-empty. The frontend assets bundled with PyInstaller never change
            # at runtime, so re-collecting on every start only wastes time.
            static_root_path = Path(static_root)
            if static_root_path.is_dir() and any(static_root_path.iterdir()):
                print('[bootstrap] Static files already collected, skipping collectstatic.', flush=True)
            else:
                print('[bootstrap] Collecting static files...', flush=True)
                import time as _time
                _cs_start = _time.time()
                call_command('collectstatic', '--noinput', verbosity=0)
                print(f'[bootstrap] collectstatic finished in {_time.time() - _cs_start:.2f}s', flush=True)

    print(f'[bootstrap] Database : {settings.DATABASES["default"]["NAME"]}', flush=True)
    print(f'[bootstrap] Media dir: {media}', flush=True)
    print(f'[bootstrap] Static   : {settings.STATIC_ROOT}', flush=True)


def main():
    parser = argparse.ArgumentParser(description='LQ-DataPrase Standalone Server')
    parser.add_argument('--port', type=int, default=8000, help='Port to listen on (default: 8000)')
    parser.add_argument('--host', default='127.0.0.1',
                        help='Host to bind (default: 127.0.0.1 — loopback only. This is a '
                             'desktop app; binding 0.0.0.0 exposes the API, /admin/ and every '
                             'uploaded test file to the whole subnet.)')
    parser.add_argument('--ready-fd', type=int, default=None,
                        help='File descriptor to write "ready\\n" when server is up (Electron integration)')
    args = parser.parse_args()

    # Allow Electron to override the base directory (points to userData)
    lqdp_base = os.environ.get('LQDP_BASE_DIR')
    if lqdp_base:
        os.environ.setdefault('LQDP_OVERRIDE_BASE_DIR', lqdp_base)

    _setup_path()
    _setup_django()
    _bootstrap(args.host)

    # Install graceful-shutdown handlers *before* serving. Without this the
    # process is killed without ever closing its database connection. On
    # Windows the SIGTERM that Electron sends does not arrive as a signal at
    # all (Node implements child.kill with TerminateProcess), which is why
    # apps/common/shutdown.py also exposes an HTTP shutdown endpoint — Electron
    # posts to that first and only falls back to a force-kill.
    from apps.common.shutdown import install_signal_handlers
    install_signal_handlers()

    # Resolve --port 0 to a real port before starting runserver. Django's
    # runserver does bind to a real port when given 0, but our startup banner
    # would still print port 0 — and the Electron parent parses that banner
    # line with a regex to discover where the backend is listening.
    #
    # (This used to be written twice: the first block assigned args.port, which
    # made the second `if port == 0` unreachable dead code.)
    port = args.port
    if port == 0:
        import socket
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
            sock.bind((args.host, 0))
            port = sock.getsockname()[1]

    from django.core.management import call_command

    print(f'\n[server] Starting LQ-DataPrase on http://{args.host}:{port}', flush=True)
    print('[server] Press Ctrl+C to stop.\n', flush=True)

    # Signal readiness to Electron via ready-fd
    if args.ready_fd is not None:
        import json
        ready_msg = json.dumps({'event': 'ready', 'port': port, 'pid': os.getpid()})
        try:
            with open(args.ready_fd, 'w', encoding='utf-8') as f:
                f.write(f'{ready_msg}\n')
                f.flush()
            print(f'[server] Ready signal written to fd {args.ready_fd}', flush=True)
        except OSError as e:
            print(f'[server] Warning: could not write ready-fd {args.ready_fd}: {e}', flush=True)

    call_command('runserver', f'{args.host}:{port}', '--noreload')


if __name__ == '__main__':
    main()
