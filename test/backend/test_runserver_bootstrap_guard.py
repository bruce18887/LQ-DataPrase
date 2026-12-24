"""``manage.py runserver`` 这条入口上的 bootstrap 互锁（1.0 审查风险 AUTH-6）。

**为什么单独成文件**：``test_accounts_bootstrap_interlock.py`` 钉的是「互锁本身的判据」
（``_ensure_bootstrap_admin`` 里那两条支路的顺序与收窄方向），本文件钉的是「**第二个入口**
接上没有」—— 2026-11-30 复审查出的缺口是 ``_bootstrap`` 只有 ``standalone.py:319``
（``main()``）一个调用方，所以现网 LAN/公网那台机器（``start_backend.sh 18000 127.0.0.1``
+ nginx）与每个开发者的 ``manage.py runserver`` 从来没评估过任何一条互锁。用户拍板本批补上。

判据与 ``standalone.py`` **共用一份实现**（``apps/common/bootstrap_guard.py``），本文件因此
分三类钉子：

  * **接线**（``RunserverCommandResolutionTests``）：``get_commands()['runserver']`` 必须解析到
    ``apps.common`` 的影子类，且该类仍继承 ``django.contrib.staticfiles`` 那份 Command
    （否则 ``--nostatic`` 与 DEBUG 下的静态服务随影子类一起消失）；
  * **同源**（``SharedImplementationTests``）：``standalone`` 与命令用的是同一个函数对象，
    且全仓不存在第二份回环主机清单（grep 结构钉是本仓既有取向，见
    ``test_bin_column_single_source.py`` / ``test_false_mask_single_source.py``）；
  * **行为矩阵**（``BootstrapGuardMatrixTests`` / ``ProfileProbeTests``）：绑定形状 ×
    ``REQUIRE_BOOTSTRAP_ADMIN_PASSWORD`` × 管理员状态 ⇒ 拒启 / 放行，两个入口逐格一致。

**「拒启」怎么测而不真开端口**：钩子挂在 ``run()``（``handle()`` 解析完 addrport 之后、
``run_with_reloader``/``inner_run`` 之前），用例把**基类**的 ``run`` 换成哨兵，于是「会去监听」
与「拒绝启动」两种结局在同一层都能观察到，且不会在这台局域网机器上真开一个对外端口
（与 AUTH-1 那条「只调 ``_bootstrap``、不实际监听」的探针同一取向）。

``ProfileProbeTests`` 走**子进程**：``REQUIRE_BOOTSTRAP_ADMIN_PASSWORD`` 是
``config/settings/server.py`` 在导入期给的，``override_settings`` 测不到真档位；形状取自
``test_server_settings_profile.py``（含「探针必须自证读的是哪份库」那条 lessons 判据）。

运行：``manage.py test test.backend.test_runserver_bootstrap_guard``
（隔离测试库，绝不碰开发用 db.sqlite3。）
"""
import importlib
import inspect
import json
import os
import re
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

# test/backend/ → 项目根（为了 `import config` / `from apps...` / `import standalone`）
REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, REPO)
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings.unit')

import django  # noqa: E402

django.setup()

from django.core.management import call_command, get_commands, load_command_class  # noqa: E402
from django.core.management.commands.runserver import Command as CoreRunserverCommand  # noqa: E402
from django.db import connections  # noqa: E402
from django.db.utils import OperationalError  # noqa: E402
from django.test import TestCase, override_settings  # noqa: E402
from django.test.utils import CaptureQueriesContext, captured_stdout  # noqa: E402

from apps.accounts.models import User  # noqa: E402
from standalone import (  # noqa: E402  —— 入口点一致性要引用它自己的绑定，不能只比 guard
    _DEFAULT_BOOTSTRAP_PASSWORD,
    _ensure_bootstrap_admin,
)

PASSWORD = 'x-pass-12345678'
GUARD_MODULE = 'apps.common.bootstrap_guard'
COMMAND_MODULE = 'apps.common.management.commands.runserver'

# runserver 的 option 面（正常路径由 Django 的 add_arguments 填；addrport 逐例给）。
RUNSERVER_BASE_OPTIONS = {
    'use_ipv6': False,
    'use_reloader': False,
    'use_threading': True,
    'use_static_handler': True,   # staticfiles 那份 Command 的 get_handler 会读它
    'insecure_serving': False,
}


class _Served(Exception):
    """哨兵：基类 ``run()`` 被调用 == 真的会去监听端口。消息带解析出的 bind host。"""


def resolved_runserver():
    """返回 (提供命令的 app, 命令类) —— 即 ``manage.py runserver`` 实际执行的那一份。

    刻意走 ``get_commands()`` 而不是直接 import 我们的模块：本文件第一条判据就是
    「Django 到底解析到哪一份」，写死 import 会让「影子没生效」也照样绿。
    """
    app = get_commands().get('runserver')
    if app is None:
        raise AssertionError('get_commands() 里没有 runserver')
    return app, type(load_command_class(app, 'runserver'))


def drive_runserver(addrport, **option_overrides):
    """跑一次 runserver 的启动序列（不监听），返回 ``('refuse', 消息)`` 或 ``('serve', host)``。"""
    _, command_cls = resolved_runserver()
    options = dict(RUNSERVER_BASE_OPTIONS)
    options.update(option_overrides)

    def _sentinel_run(self, **_kwargs):
        raise _Served(str(getattr(self, 'addr', '')))

    with mock.patch.object(CoreRunserverCommand, 'run', _sentinel_run):
        try:
            command_cls().handle(addrport=addrport, **options)
        except SystemExit as exc:
            return 'refuse', str(exc)
        except _Served as exc:
            return 'serve', str(exc)
    raise AssertionError(f'handle() 既没拒启也没走到监听：addrport={addrport!r}')


class RunserverCommandResolutionTests(unittest.TestCase):
    """影子命令必须真的被 Django 解析到 —— 2026-11-30 实测推翻了一处计划假设。

    ``get_commands()`` 按 **INSTALLED_APPS 逆序**逐个 ``update``，赢的是列表里**最靠前**的
    那个带同名命令的 app。本仓此前赢的是 ``django.contrib.staticfiles``（它自带的
    runserver 加了 ``--nostatic``/``--insecure`` 与 StaticFilesHandler），而 ``apps.common``
    原本排在它**后面** ⇒ 只把文件放进 ``apps/common/management/commands/`` 完全不生效。
    ``config/settings/base.py`` 因此把 ``apps.common`` 挪到 staticfiles 之前（改前的实测值
    就是本类第一条用例的第一个断言）。
    """

    def test_runserver_resolves_to_the_apps_common_shadow(self):
        app, command_cls = resolved_runserver()
        self.assertEqual('apps.common', app,
                         'manage.py runserver 没解析到影子类 ⇒ AUTH-6 的钩子根本不会执行')
        self.assertEqual(COMMAND_MODULE, command_cls.__module__, command_cls)

    def test_shadow_still_extends_the_staticfiles_command(self):
        """继承 core 那份就把 ``--nostatic`` 与 DEBUG 下的静态服务丢了（开发直接坏）。"""
        from django.contrib.staticfiles.management.commands.runserver import (
            Command as StaticfilesCommand,
        )
        _, command_cls = resolved_runserver()
        self.assertTrue(issubclass(command_cls, StaticfilesCommand), command_cls.__mro__)

    def test_help_still_lists_the_staticfile_options(self):
        """``--help`` 是「操作者看到的还是同一个命令」最直接的判据。"""
        with captured_stdout() as out:
            try:
                call_command('runserver', '--help')
            except SystemExit:      # argparse 打完帮助就 exit(0)
                pass
        text = out.getvalue()
        for needle in ('--nostatic', '--insecure', '--noreload', 'addrport'):
            self.assertIn(needle, text, f'--help 少了 {needle}：影子类改变了 runserver 的界面')

    def test_the_hook_sits_before_serving_and_not_in_inner_run(self):
        """钩子只在 ``run()`` 里：``handle`` 没被覆写（addrport 解析仍归 Django，不出现第二个
        解析器），``inner_run`` 没被覆写（autoreload 每次热重载都会重跑 inner_run ⇒ 同进程
        反复扫描就是这一步挡掉的）。
        """
        _, command_cls = resolved_runserver()
        self.assertNotIn('handle', command_cls.__dict__, '覆写 handle 会自带一份 addrport 解析')
        self.assertNotIn('inner_run', command_cls.__dict__,
                         'inner_run 在 autoreload 每次热重载都会再跑一遍 ⇒ 会重复扫描')
        source = inspect.getsource(command_cls.run)
        self.assertIn('enforce_bootstrap_interlocks', source)
        self.assertIn('super().run', source, '钩子必须在扫描之后把命令交回 Django')

    def test_runserver_installs_graceful_shutdown_handlers_before_serving(self):
        """ad-hoc runserver 也要在监听前装停机处理器，否则 SetReloader 重启/停服会漏收作业池。"""
        _, command_cls = resolved_runserver()
        events = []

        def _install():
            events.append('install_shutdown')

        def _sentinel(self, **_kwargs):
            events.append('serve')

        with mock.patch('apps.common.shutdown.install_signal_handlers', side_effect=_install):
            with mock.patch.object(CoreRunserverCommand, 'run', _sentinel):
                command_cls().run(addrport='127.0.0.1:8000', **RUNSERVER_BASE_OPTIONS)
        self.assertEqual(events, ['install_shutdown', 'serve'],
                         'install_signal_handlers 必须在 super().run() 之前调用')


class SharedImplementationTests(unittest.TestCase):
    """两个入口共用一份实现（任务硬性要求：不许复制判据）。"""

    def test_standalone_and_the_guard_are_the_same_objects(self):
        guard = importlib.import_module(GUARD_MODULE)
        import standalone

        for standalone_name, guard_name in (
            ('_requires_explicit_password', 'requires_explicit_password'),
            ('_enforce_bootstrap_interlocks', 'enforce_bootstrap_interlocks'),
            ('_refuse_default_password_admins', 'refuse_default_password_admins'),
        ):
            self.assertIs(getattr(standalone, standalone_name), getattr(guard, guard_name),
                          f'standalone.{standalone_name} 不是 guard.{guard_name} ⇒ 两份实现')
        self.assertEqual(standalone._DEFAULT_BOOTSTRAP_PASSWORD,
                         guard.DEFAULT_BOOTSTRAP_PASSWORD, '内置默认口令常量出现第二份')
        self.assertEqual(standalone._LOOPBACK_HOSTS, tuple(guard.LOOPBACK_HOSTS),
                         '回环集合出现第二份')

    def test_the_shadow_command_delegates_to_the_shared_guard(self):
        """命令文件里不许出现第二个回环清单、第二条口令扫描、第二次旗标读取。"""
        module = importlib.import_module(COMMAND_MODULE)
        src = Path(module.__file__).read_text(encoding='utf-8')
        self.assertIn('bootstrap_guard', src)
        self.assertNotIn('check_password', src, '命令里自己写扫描 = 第二份实现')
        self.assertNotIn('REQUIRE_BOOTSTRAP_ADMIN_PASSWORD', src, '命令里自己读旗标 = 第二份判据')
        self.assertNotIn('LOOPBACK', src, '命令里自带回环清单 = 第二份判据')

    def test_no_second_loopback_host_list_anywhere(self):
        """结构钉：全仓只允许 ``bootstrap_guard.py`` 里那一份回环主机清单。

        判据形状是「去掉空白后三条主机名相邻出现」，因此注释/文档里的散提法不会被误抓；
        本文件自己不含那条字面量（清单从 guard 模块拼出来），不会自己抓自己。
        """
        guard = importlib.import_module(GUARD_MODULE)
        needle = ','.join(f"'{h}'" for h in guard.LOOPBACK_HOSTS)
        offenders = []
        for root in ('apps', 'config', 'test', 'scripts'):
            for dirpath, dirnames, filenames in os.walk(os.path.join(REPO, root)):
                dirnames[:] = [d for d in dirnames if d != '__pycache__']
                for name in filenames:
                    if not name.endswith('.py'):
                        continue
                    path = os.path.join(dirpath, name)
                    flat = re.sub(r'\s+', '', Path(path).read_text(encoding='utf-8'))
                    if needle in flat:
                        offenders.append(os.path.relpath(path, REPO).replace('\\', '/'))
        offenders = [o for o in offenders if not o.endswith('test_runserver_bootstrap_guard.py')]
        self.assertEqual(['apps/common/bootstrap_guard.py'], sorted(offenders),
                         f'出现第二份回环主机清单：{offenders}')


class BindHostNormalizationTests(unittest.TestCase):
    """绑定主机名的读法只有一份，且必须认得 runserver 会给出的每一种形状。"""

    NORMALIZATION_CASES = {
        '裸端口时 handle 已填 default_addr': ('127.0.0.1', '127.0.0.1'),
        'ipv4 带端口': ('0.0.0.0:8000', '0.0.0.0'),
        '回环带端口': ('127.0.0.1:8000', '127.0.0.1'),
        'fqdn 带端口': ('lqdp.example.internal:8000', 'lqdp.example.internal'),
        '方括号 ipv6': ('[::1]:8000', '::1'),
        '裸 ipv6 不许被当成 host:port 剥掉': ('::1', '::1'),
        '大小写': ('LocalHost:8000', 'localhost'),
    }

    def test_normalization_table(self):
        guard = importlib.import_module(GUARD_MODULE)
        for label, (raw, expected) in self.NORMALIZATION_CASES.items():
            self.assertEqual(expected, guard.normalize_bind_host(raw), label)

    def test_loopback_shapes_are_not_network_visible(self):
        guard = importlib.import_module(GUARD_MODULE)
        for raw in ('127.0.0.1', 'localhost', '::1', '[::1]:8000', 'localhost:8000'):
            self.assertFalse(guard.requires_explicit_password(raw), raw)

    def test_everything_else_is_network_visible(self):
        """``0.0.0.0``/``::``/内网 IP/FQDN 一律算网络可见；拿不准的写法也按可见处理。"""
        guard = importlib.import_module(GUARD_MODULE)
        for raw in ('0.0.0.0', '::', '10.0.0.9', 'lqdp.example.internal',
                    '[::ffff:127.0.0.1]', ''):
            self.assertTrue(guard.requires_explicit_password(raw), repr(raw))


class BootstrapGuardMatrixTests(TestCase):
    """行为矩阵（runserver 半边）：绑定形状 × 旗标 × 管理员状态。

    口令一律取 ``_DEFAULT_BOOTSTRAP_PASSWORD``，不写第二份字面量。
    """

    def _seed_admin(self, password, *, is_active=True):
        return User.objects.create_user(
            'admin', 'admin@localhost', password,
            role='administrator', is_superuser=True, is_staff=True, is_active=is_active,
        )

    @override_settings(REQUIRE_BOOTSTRAP_ADMIN_PASSWORD=False)
    def test_network_visible_bind_refuses_default_password_admin(self):
        """``runserver 0.0.0.0:8000`` + 库里躺着默认口令管理员 ⇒ 拒启（A2 的原形）。

        这就是缺口本身：改之前这条形状下 ``manage.py runserver`` 什么都不评估，
        公开已知的凭据直接对整段子网可达。
        """
        self._seed_admin(_DEFAULT_BOOTSTRAP_PASSWORD)
        verdict, message = drive_runserver('0.0.0.0:8000')
        self.assertEqual('refuse', verdict, message)
        self.assertIn('built-in default password', message)
        self.assertIn('0.0.0.0', message, '报错必须点名绑定地址，否则操作者不知道为什么起不来')
        self.assertIn('manage.py changepassword admin', message)

    @override_settings(REQUIRE_BOOTSTRAP_ADMIN_PASSWORD=False)
    def test_network_visible_bind_passes_with_real_password_admin(self):
        """上一条换成真实口令 ⇒ 放行且真的走到监听（否则「无条件拒启」也能让上一条绿）。"""
        self._seed_admin(PASSWORD)
        verdict, detail = drive_runserver('0.0.0.0:8000')
        self.assertEqual('serve', verdict, detail)
        self.assertEqual('0.0.0.0', detail)

    @override_settings(REQUIRE_BOOTSTRAP_ADMIN_PASSWORD=False)
    def test_loopback_binds_never_refuse_regardless_of_password(self):
        """回环一律不拒（2026-11-30 拍板 A3 的同一判据）。

        这条钉的是「接线没有把 runserver 变得比 ``standalone.py`` 更严」：
        ``manage.py runserver 8000``（裸端口，Playwright 的 webServer 正是这个形状）
        与 ``[::1]:8000`` 都必须照旧起得来。
        """
        self._seed_admin(_DEFAULT_BOOTSTRAP_PASSWORD)
        for addrport in ('8000', '127.0.0.1:8000', 'localhost:8000', '[::1]:8000'):
            with self.subTest(addrport=addrport):
                verdict, detail = drive_runserver(addrport)
                self.assertEqual('serve', verdict, f'{addrport} 被拒了：{detail}')

    @override_settings(REQUIRE_BOOTSTRAP_ADMIN_PASSWORD=False)
    def test_ipv6_default_addrport_shape_is_loopback(self):
        """``--ipv6`` 不给地址时 Django 自己填 ``::1`` ⇒ 仍算回环，别把它当网络可见。"""
        self._seed_admin(_DEFAULT_BOOTSTRAP_PASSWORD)
        verdict, detail = drive_runserver('', use_ipv6=True)
        self.assertEqual('serve', verdict, detail)
        self.assertEqual('::1', detail)

    @override_settings(REQUIRE_BOOTSTRAP_ADMIN_PASSWORD=True)
    def test_server_profile_flag_refuses_on_loopback(self):
        """1.0 拓扑：后端恒绑回环、外面是 nginx ⇒ 旗标路径自己就得能拒（A2 的服务器半边）。

        这一格是现网那台机器的真实形状（``start_backend.sh 18000 127.0.0.1`` + systemd 同款），
        而它在本次改动前是**空转**的：``_bootstrap`` 从不被 runserver 调用。
        """
        self._seed_admin(_DEFAULT_BOOTSTRAP_PASSWORD)
        verdict, message = drive_runserver('127.0.0.1:18000')
        self.assertEqual('refuse', verdict, message)
        self.assertIn('built-in default password', message)
        self.assertIn('127.0.0.1', message)

    @override_settings(REQUIRE_BOOTSTRAP_ADMIN_PASSWORD=True)
    def test_server_profile_flag_passes_with_real_password_on_loopback(self):
        self._seed_admin(PASSWORD)
        verdict, detail = drive_runserver('127.0.0.1:18000')
        self.assertEqual('serve', verdict, detail)

    @override_settings(REQUIRE_BOOTSTRAP_ADMIN_PASSWORD=False)
    def test_disabled_default_password_admin_does_not_refuse(self):
        """扫描按「**启用**的管理员」筛（与 ``standalone.py`` 的 A2 同形）。"""
        self._seed_admin(_DEFAULT_BOOTSTRAP_PASSWORD, is_active=False)
        verdict, detail = drive_runserver('0.0.0.0:8000')
        self.assertEqual('serve', verdict, detail)

    @override_settings(REQUIRE_BOOTSTRAP_ADMIN_PASSWORD=False)
    def test_plain_user_with_default_password_does_not_refuse(self):
        """非管理员、非 superuser 的账号用着默认口令 ⇒ 不是启动期拒启的对象（A2 只管管理员）。"""
        User.objects.create_user('bob', 'bob@localhost', _DEFAULT_BOOTSTRAP_PASSWORD)
        verdict, detail = drive_runserver('0.0.0.0:8000')
        self.assertEqual('serve', verdict, detail)

    def test_entry_points_agree_cell_by_cell(self):
        """**本任务的存在理由**：同一种启动，两个入口给出同一个结论。

        比的是 ``standalone._ensure_bootstrap_admin``（打包/桌面入口唯一的调用通路）与
        ``drive_runserver``。只取「库里已有启用管理员」那两种状态 —— 没有启用管理员时
        ``_ensure_bootstrap_admin`` 还要走 A3 提升闸与建号闸，而 runserver 既不建号也不提升，
        那两格在 runserver 侧没有对应物（语义本身不可比，不是接漏）。
        """
        hosts = ('127.0.0.1:8000', 'localhost:8000', '[::1]:8000', '0.0.0.0:8000')
        for flag in (False, True):
            for password in (_DEFAULT_BOOTSTRAP_PASSWORD, PASSWORD):
                for addrport in hosts:
                    with self.subTest(flag=flag, default_password=(password is
                                                                   _DEFAULT_BOOTSTRAP_PASSWORD),
                                      addrport=addrport):
                        User.objects.all().delete()
                        self._seed_admin(password)
                        standalone_host = ('::1' if addrport.startswith('[')
                                           else addrport.rpartition(':')[0])
                        with override_settings(REQUIRE_BOOTSTRAP_ADMIN_PASSWORD=flag):
                            with mock.patch.dict(os.environ, {}, clear=True):
                                runserver_verdict = drive_runserver(addrport)[0]
                                try:
                                    _ensure_bootstrap_admin(standalone_host)
                                    standalone_verdict = 'serve'
                                except SystemExit:
                                    standalone_verdict = 'refuse'
                        self.assertEqual(runserver_verdict, standalone_verdict,
                                         f'{addrport} flag={flag} 两个入口不一致')

    @override_settings(REQUIRE_BOOTSTRAP_ADMIN_PASSWORD=False)
    def test_scan_happens_once_and_prints_nothing_when_passing(self):
        """一次 ``run()`` 只扫一遍；放行路径零输出 ⇒ autoreload 的两个进程各扫一次也不会
        打两条日志（拒启路径下父进程先退出，子进程根本不会被拉起）。
        """
        self._seed_admin(PASSWORD)
        with CaptureQueriesContext(connections['default']) as ctx:
            verdict, _ = drive_runserver('0.0.0.0:8000')
        self.assertEqual('serve', verdict)
        admin_queries = [q['sql'] for q in ctx.captured_queries
                         if re.search(rf'FROM ["\']?{User._meta.db_table}\b', q['sql'])]
        self.assertEqual(1, len(admin_queries), admin_queries)

    @override_settings(REQUIRE_BOOTSTRAP_ADMIN_PASSWORD=False)
    def test_loopback_pass_does_not_touch_the_user_table_at_all(self):
        """回环 + 桌面档 ⇒ 连查询都不发（开发/测试形态的「惰性」不是靠吞异常实现的）。"""
        self._seed_admin(_DEFAULT_BOOTSTRAP_PASSWORD)
        with CaptureQueriesContext(connections['default']) as ctx:
            drive_runserver('127.0.0.1:8000')
        tables = [q['sql'] for q in ctx.captured_queries if User._meta.db_table in q['sql']]
        self.assertEqual([], tables, tables)


class SchemaToleranceTests(TestCase):
    """runserver 不会自己 migrate ⇒ 扫描撞上「还没有表」时不能把开发栈带崩。"""

    @staticmethod
    def _model_raising(message):
        class _Exploding:
            class objects:  # noqa: N801
                @staticmethod
                def filter(*_a, **_kw):
                    raise OperationalError(message)
        return _Exploding

    def test_missing_table_is_neither_a_crash_nor_a_refusal(self):
        """表不存在 == 库里没有任何账号 == 无默认口令管理员可拒，放行且不改判据方向。"""
        guard = importlib.import_module(GUARD_MODULE)
        with mock.patch('django.contrib.auth.get_user_model',
                        return_value=self._model_raising('no such table: accounts_user')):
            guard.refuse_default_password_admins('0.0.0.0')   # 不抛 == 本条判据

    def test_other_database_errors_still_propagate(self):
        """「表不存在」之外的情形照原样炸 —— 一并吞掉等于把闸门改成 fail-open。"""
        guard = importlib.import_module(GUARD_MODULE)
        with mock.patch('django.contrib.auth.get_user_model',
                        return_value=self._model_raising('database is locked')):
            with self.assertRaises(OperationalError):
                guard.refuse_default_password_admins('0.0.0.0')

    def test_refusal_survives_the_schema_tolerance(self):
        """加了容错也不能把 A2 弄没：真有默认口令管理员时照旧拒。"""
        User.objects.create_user('admin', 'admin@localhost', _DEFAULT_BOOTSTRAP_PASSWORD,
                                 role='administrator', is_superuser=True, is_staff=True)
        guard = importlib.import_module(GUARD_MODULE)
        with self.assertRaises(SystemExit) as caught:
            guard.enforce_bootstrap_interlocks('0.0.0.0')
        self.assertIn('built-in default password', str(caught.exception))


# ---------------------------------------------------------------------------
# 真档位探针（子进程）
# ---------------------------------------------------------------------------

_PROBE = (
    'import django, sys\n'
    'django.setup()\n'
    'from django.conf import settings as s\n'
    'print("DBPATH", s.DATABASES["default"]["NAME"])\n'
    'from django.core.management import call_command\n'
    "call_command('migrate', '--run-syncdb', verbosity=0)\n"
    'from apps.accounts.models import User\n'
    'import standalone\n'
    'User.objects.create_user("admin", "admin@localhost",\n'
    '    standalone._DEFAULT_BOOTSTRAP_PASSWORD,\n'
    "    role='administrator', is_superuser=True, is_staff=True)\n"
    'import django.core.management.commands.runserver as core\n'
    'from test.backend.test_runserver_bootstrap_guard import (\n'
    '    resolved_runserver, RUNSERVER_BASE_OPTIONS)\n'
    'def _sentinel(self, **_kw):\n'
    "    print('SERVED', getattr(self, 'addr', ''))\n"
    'core.Command.run = _sentinel\n'
    'app, cls = resolved_runserver()\n'
    'print("PROVIDER", app)\n'
    'try:\n'
    '    cls().handle(addrport=sys.argv[1], **RUNSERVER_BASE_OPTIONS)\n'
    'except SystemExit as exc:\n'
    "    print('REFUSED', exc)\n"
    '    sys.exit(0)\n'
)


class ProfileProbeTests(unittest.TestCase):
    """导入期定档的旗标只有子进程测得到：``server`` 档回环必须拒，``e2e_slot``/``unit`` 不响。

    形状取自 ``test_server_settings_profile.py``：探针必须自证读的是哪份库，否则红绿会跟着
    本机 ``~/LQ-DataPrase`` 里真实账号数漂移，还会写进真实数据目录（ lessons 2026-10-14）。
    """

    def _env(self, data_dir, **overrides):
        env = dict(os.environ)
        env.update({
            'PYTHONPATH': REPO,
            'PYTHONUNBUFFERED': '1',
            # 子进程 stdio 编码必须由探针钉死：父进程带 PYTHONIOENCODING 而这里按 locale 解，
            # 中文拒启文案会被读取线程吞成 None（2026-10-16 实测的假红根因）。
            'PYTHONIOENCODING': 'utf-8',
        })
        for key in ('LQDP_UNIT_DATA_DIR', 'LQDP_E2E_SLOT_DIR', 'LQDP_SERVER_BASE_DIR',
                    'LQDP_SYSTEM_CONFIG_FILE', 'LQDP_BASE_DIR', 'LQDP_BOOTSTRAP_ADMIN_PASSWORD',
                    'LQDP_ALLOW_BOOTSTRAP_PROMOTE_EXISTING', 'DJANGO_SETTINGS_MODULE'):
            env.pop(key, None)
        env.update({
            'LQDP_SERVER_BASE_DIR': data_dir,
            'LQDP_E2E_SLOT_DIR': data_dir,
            'LQDP_UNIT_DATA_DIR': data_dir,
            'LQDP_SYSTEM_CONFIG_FILE': os.path.join(data_dir, 'system_config.json'),
            'SECRET_KEY': 'runserver-probe-key-not-for-production-0000000',
            'SFTP_CONFIG_KEY': 'M' * 43 + '=',
            'DJANGO_ALLOWED_HOSTS': '127.0.0.1,server01',
        })
        env.update({k: v for k, v in overrides.items() if v is not None})
        for key, value in overrides.items():
            if value is None:
                env.pop(key, None)
        return env

    def _run(self, addrport, **overrides):
        data_dir = tempfile.mkdtemp(prefix='lqdp_runserver_probe_')
        env = self._env(data_dir, **overrides)
        with open(env['LQDP_SYSTEM_CONFIG_FILE'], 'w', encoding='utf-8') as fh:
            json.dump({'data_dir': data_dir.replace('\\', '\\\\')}, fh)
        out = subprocess.run([sys.executable, '-X', 'utf8', '-c', _PROBE, addrport],
                             cwd=REPO, env=env, capture_output=True, text=True,
                             encoding='utf-8', errors='replace')
        text = (out.stdout or '') + (out.stderr or '')
        for line in text.splitlines():
            if line.startswith('DBPATH '):
                resolved = line.split(' ', 1)[1].strip()
                self.assertTrue(
                    os.path.realpath(resolved).lower()
                    .startswith(os.path.realpath(data_dir).lower()),
                    f'探针跑到了临时目录之外的库上：{resolved}')
        return out.returncode, text

    def test_server_profile_loopback_runserver_refuses(self):
        """``config.settings.server`` + ``runserver 127.0.0.1:8000`` ⇒ 拒启（本次补的正题）。

        ``deploy/lqdp.service`` 跑的就是这一条命令；改之前它一道互锁都不评估。
        """
        code, text = self._run('127.0.0.1:8000',
                               DJANGO_SETTINGS_MODULE='config.settings.server')
        self.assertEqual(0, code, f'探针非零退出：\n{text}')
        self.assertIn('PROVIDER apps.common', text, text)
        self.assertIn('REFUSED', text)
        self.assertIn('built-in default password', text)
        self.assertNotIn('SERVED', text)

    def test_e2e_slot_profile_bare_port_runserver_passes(self):
        """``config.settings.e2e_slot`` + 裸端口（Playwright webServer 的形状）⇒ 照旧起服务。

        slot 库里正是 ``seed_users`` 那对公开口令的账号 —— 这条钉住「e2e 没被接线波及」。
        """
        code, text = self._run('8123', DJANGO_SETTINGS_MODULE='config.settings.e2e_slot')
        self.assertEqual(0, code, f'探针非零退出：\n{text}')
        self.assertIn('SERVED 127.0.0.1', text, text)
        self.assertNotIn('REFUSED', text)

    def test_unit_profile_bare_port_runserver_passes(self):
        """``config.settings.unit``（``manage.py test`` 那一档）+ 裸端口 ⇒ 不拒启。

        开发栈不能被这道闸门带崩：runner 自己不会调 runserver，而直跑 ``manage.py runserver``
        时数据根落在 ``LQDP_UNIT_DATA_DIR``、绑的也是回环。
        """
        code, text = self._run('8000', DJANGO_SETTINGS_MODULE='config.settings.unit')
        self.assertEqual(0, code, f'探针非零退出：\n{text}')
        self.assertIn('SERVED 127.0.0.1', text, text)
        self.assertNotIn('REFUSED', text)


if __name__ == '__main__':
    unittest.main(verbosity=2)
