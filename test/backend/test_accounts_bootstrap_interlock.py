"""bootstrap 的两条启动期 fail-closed 互锁（1.0 审查风险 A2 / A3）。

单独成文件而不是塞进 ``test_accounts_bootstrap.py``：这里的判据是**启动策略**，与那份的
「角色同步 / 同名不撞车」是两件事；两份合起来也才 566 行（``test_accounts_bootstrap.py``
467 + 本文件 99），离 600 行硬门槛还有 34 行，拆分的理由是内聚而不是行数——`scripts/
line-limit.mjs:194-207` 的「多一行即红」只作用在那五个 EXEMPT 文件，本文件与那份都不在账上。
产品口径见 ``docs/tasks/todo.md``「1.0 审查风险总修复」Wave 0 决策 A2/A3；A3 的范围按
2026-11-30 第二轮拍板收窄到「网络可见 / 服务器档」。

覆盖的两条：

  * ``standalone._refuse_default_password_admins`` —— ``_requires_explicit_password`` 为真
    （服务器档旗标或非回环绑定）时，库里**已有**仍在用内置默认口令的启用管理员必须拒启，
    且必须排在「已有启用管理员 → 直接返回」的早退之前；
  * ``standalone._ensure_bootstrap_admin`` —— 无启用管理员时，与 bootstrap 同名的普通账号
    只在网络可见 / 服务器档要求显式 ``LQDP_ALLOW_BOOTSTRAP_PROMOTE_EXISTING=1``；回环单
    用户桌面仍原地提升、口令不变（2026-11-30 拍板 A3 的收窄方向）。两条激活路径
    （非回环 bind / ``REQUIRE_BOOTSTRAP_ADMIN_PASSWORD`` 旗标）各由一条用例钉住。

运行：``manage.py test test.backend.test_accounts_bootstrap_interlock``
（隔离测试库，绝不碰开发用 db.sqlite3。）
"""
import os
import sys
from unittest import mock

# test/backend/ → 项目根（为了 `import config` / `from apps...`）
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings.unit')

import django  # noqa: E402

django.setup()

from django.test import TestCase, override_settings  # noqa: E402

from apps.accounts.models import User  # noqa: E402
from standalone import (  # noqa: E402
    _DEFAULT_BOOTSTRAP_PASSWORD,
    _ensure_bootstrap_admin,
)

PASSWORD = 'x-pass-12345678'


class BootstrapInterlockTests(TestCase):
    """启动期两条 fail-closed 互锁（1.0 审查风险 A2 / A3，2026-11-30 两轮拍板）。

    * **A2**：``_requires_explicit_password`` 为真（``REQUIRE_BOOTSTRAP_ADMIN_PASSWORD``
      或非回环 bind）时，库里**已经存在**仍在用内置默认口令的启用管理员必须拒启。
      旧互锁只挡「本次新建」那条支路，于是「先用桌面档首启（默认口令建号）→ 同一份库
      换服务器档部署」整条绕过它。扫描必须跑在「已有启用管理员 → 直接返回」之前，
      否则那个管理员恰好是被早退放过去的一行 —— 本类第一条用例就是这条顺序的钉子。
    * **A3**（第二轮收窄）：只在 ``_requires_explicit_password`` 为真时要求
      ``LQDP_ALLOW_BOOTSTRAP_PROMOTE_EXISTING=1``；回环单用户桌面照旧原地提升、口令不变
      （Electron 恒以 `--host 127.0.0.1` 起后端，无条件闸门会让「最后一个管理员被降级」
      的装机黑启动 —— 拒启走 stderr、`startupOutput` 只收 stdout）。三条用例合起来
      钉住这个判据：``test_network_visible_colliding_user_requires_promote_opt_in``
      （非回环 bind → 要 opt-in）、
      ``test_server_profile_flag_also_requires_promote_opt_in_on_loopback``
      （``REQUIRE_BOOTSTRAP_ADMIN_PASSWORD`` 旗标 → 也要 opt-in）、
      ``test_loopback_desktop_promotes_colliding_user_without_opt_in``
      （回环桌面 → 不要 opt-in，原地提升且不动口令）。少任一条都会静默放开一侧。
    """

    ENV = {
        'LQDP_BOOTSTRAP_ADMIN_USER': 'admin',
        'LQDP_BOOTSTRAP_ADMIN_PASSWORD': PASSWORD,
    }

    @override_settings(REQUIRE_BOOTSTRAP_ADMIN_PASSWORD=True)
    def test_server_profile_refuses_existing_default_password_admins(self):
        """库里已有默认口令管理员（桌面档首启留下的形状）→ 服务器档必须拒启。

        顺序判据：本例造的账号本身就是**启用管理员**，所以「已有管理员就返回」的
        早退一定先命中。互锁若写在早退之后，这里根本走不到，用例会以「没抛 SystemExit」
        红 —— 也就是说这条钉的不只是拒启，还钉住拒启排在早退前面。
        """
        User.objects.create_user(
            'admin', 'admin@localhost', _DEFAULT_BOOTSTRAP_PASSWORD,
            role='administrator', is_superuser=True, is_staff=True,
        )
        with mock.patch.dict(os.environ, {}, clear=True):
            with self.assertRaises(SystemExit) as caught:
                _ensure_bootstrap_admin('127.0.0.1')
        message = str(caught.exception)
        # 拒启文案得能自证「为什么拒 + 怎么恢复」：bind host 与 changepassword
        # 都是操作者下一步要用的字面量（A2 复审订正：旧文案只提「服务器档」，
        # 桌面档绑 0.0.0.0 也走这一路，那句就成了假话）。
        self.assertIn('built-in default password', message)
        self.assertIn('127.0.0.1', message)
        self.assertIn('manage.py changepassword admin', message)

    def test_loopback_desktop_does_not_refuse_preexisting_default_password_admin(self):
        """回环 + 桌面档 + 库里躺着默认口令管理员：不早退拒启、也不改口令（A2 半边）。

        A2 的扫描按 `_requires_explicit_password` 才生效 —— 回环单用户桌面下这是
        **有意的**（用户还没联网、也不打算联网，逼他改口令只是把他关在门外）。
        「早退」本身就在 `has_active_admin` 那里，本例证明这条早退没被无条件
        拒启污染；「换服务器档 / 绑非回环即拒」由下一条与文件顶部的两条服务器档用例合起来钉。
        """
        admin = User.objects.create_user(
            'admin', 'admin@localhost', _DEFAULT_BOOTSTRAP_PASSWORD,
            role='administrator', is_superuser=True, is_staff=True,
        )
        with mock.patch.dict(os.environ, {}, clear=True):
            self.assertIsNone(_ensure_bootstrap_admin('127.0.0.1'))
        admin.refresh_from_db()
        self.assertTrue(admin.check_password(_DEFAULT_BOOTSTRAP_PASSWORD))
        self.assertTrue(admin.is_active)
        self.assertEqual(admin.role, 'administrator')

    def test_non_loopback_refuses_preexisting_default_password_admin(self):
        """0.0.0.0 + 桌面档 + 默认口令管理员：拒启，且报错点名 bind host 与 changepassword。

        桌面档绑非回环（用户自己改 `--host` 或反代指过来）也走 A2 的扫描，
        `standalone.py:120` 的拒启文案因此必须同时给出 bind host 和恢复命令 —— 
        旧文案那句「Change it before starting the server profile」在这条形态下是假话。
        """
        admin = User.objects.create_user(
            'lan_admin', 'lan@localhost', _DEFAULT_BOOTSTRAP_PASSWORD,
            role='administrator', is_superuser=True, is_staff=True,
        )
        with mock.patch.dict(os.environ, {}, clear=True):
            with self.assertRaises(SystemExit) as caught:
                _ensure_bootstrap_admin('0.0.0.0')
        message = str(caught.exception)
        self.assertIn('built-in default password', message)
        self.assertIn('0.0.0.0', message)
        self.assertIn('manage.py changepassword lan_admin', message)
        admin.refresh_from_db()
        self.assertTrue(admin.check_password(_DEFAULT_BOOTSTRAP_PASSWORD))

    @override_settings(REQUIRE_BOOTSTRAP_ADMIN_PASSWORD=True)
    def test_server_profile_allows_admin_with_real_password(self):
        """上一条换成真实口令就得放行 —— 否则「无条件拒启」也能让上一条绿。

        同名旁观账号留在原地：已有启用管理员时「提升」支路不可达，A3 闸门不该
        在这里误伤（也证明拒启扫描是按**口令**筛管理员，而不是按有没有管理员筛）。
        """
        admin = User.objects.create_user(
            'ops_admin', 'ops@localhost', PASSWORD,
            role='administrator', is_superuser=True, is_staff=True)
        bystander = User.objects.create_user(
            'admin', 'admin@localhost', 'old-pass-9999')

        with mock.patch.dict(os.environ, self.ENV, clear=True):
            self.assertIsNone(_ensure_bootstrap_admin('127.0.0.1'))

        bystander.refresh_from_db()
        self.assertEqual(bystander.role, 'user')
        self.assertFalse(bystander.is_superuser)
        admin.refresh_from_db()
        self.assertTrue(admin.check_password(PASSWORD))

    def test_network_visible_colliding_user_requires_promote_opt_in(self):
        """网络可见（0.0.0.0） + 同名普通账号：默认不提升，报错要指名那个变量。

        这条与下一条 ``test_loopback_desktop_promotes_colliding_user_without_opt_in``
        是 A3 收窄后的两向钉子：非回环必须显式 opt-in；回环不要求。删掉任一条，
        都会静默放开 LAN/公网形态。
        """
        colliding = User.objects.create_user(
            'admin', 'admin@localhost', 'old-pass-9999')
        with mock.patch.dict(os.environ, self.ENV, clear=True):
            with self.assertRaises(SystemExit) as caught:
                _ensure_bootstrap_admin('0.0.0.0')
        self.assertIn('LQDP_ALLOW_BOOTSTRAP_PROMOTE_EXISTING', str(caught.exception))
        colliding.refresh_from_db()
        self.assertEqual(colliding.role, 'user')
        self.assertFalse(colliding.is_superuser)

    @override_settings(REQUIRE_BOOTSTRAP_ADMIN_PASSWORD=True)
    def test_server_profile_flag_also_requires_promote_opt_in_on_loopback(self):
        """服务器档旗标 + 回环 bind + 同名普通账号：仍要显式 opt-in（A3 的另一激活路径）。

        ``_requires_explicit_password`` 是「旗标 OR 非回环」两条件的合并，1.0 拓扑
        把后端固定绑回环（指南 §9）—— 只按 bind host 判会让 A3 在服务器档永不触发。
        本条钉住「旗标路径」也走收窄后的闸门；如果实施只按 bind host 判、丢了旗标，
        这条就会红。
        """
        colliding = User.objects.create_user(
            'admin', 'admin@localhost', 'old-pass-9999')
        with mock.patch.dict(os.environ, self.ENV, clear=True):
            with self.assertRaises(SystemExit) as caught:
                _ensure_bootstrap_admin('127.0.0.1')
        self.assertIn('LQDP_ALLOW_BOOTSTRAP_PROMOTE_EXISTING', str(caught.exception))
        colliding.refresh_from_db()
        self.assertEqual(colliding.role, 'user')
        self.assertFalse(colliding.is_superuser)

    def test_loopback_desktop_promotes_colliding_user_without_opt_in(self):
        """回环 + 桌面档 + 同名普通账号 + 无 opt-in：原地提升、口令不动（A3 镜像）。

        这条就是 2026-11-30 收窄判据的正向半边 —— Electron 恒以 `--host 127.0.0.1`
        起后端；若闸门仍无条件生效，「最后一个管理员被降级」的装机就会黑启动。
        """
        colliding = User.objects.create_user(
            'admin', 'admin@localhost', 'old-pass-9999')
        with mock.patch.dict(os.environ, self.ENV, clear=True):
            self.assertEqual(_ensure_bootstrap_admin('127.0.0.1'), 'admin')
        colliding.refresh_from_db()
        self.assertEqual(colliding.role, 'administrator')
        self.assertTrue(colliding.is_superuser)
        self.assertTrue(colliding.is_staff)
        self.assertTrue(colliding.is_active)
        self.assertTrue(colliding.check_password('old-pass-9999'))
        self.assertFalse(colliding.check_password(PASSWORD))

    def test_colliding_user_promotes_only_with_explicit_opt_in(self):
        """显式 opt-in 后提升照旧，且沿用「不动既有口令」的语义。"""
        colliding = User.objects.create_user(
            'admin', 'admin@localhost', 'old-pass-9999')
        env = {**self.ENV, 'LQDP_ALLOW_BOOTSTRAP_PROMOTE_EXISTING': '1'}
        with mock.patch.dict(os.environ, env, clear=True):
            self.assertEqual(_ensure_bootstrap_admin('127.0.0.1'), 'admin')
        colliding.refresh_from_db()
        self.assertTrue(colliding.is_superuser)
        self.assertTrue(colliding.check_password('old-pass-9999'))
        self.assertFalse(colliding.check_password(PASSWORD))

    def test_promote_opt_in_does_not_waive_default_password_refusal(self):
        """opt-in 只确认「该当管理员」，不能顺手放行公开已知的内置口令。

        这条**不**是「口令互锁排在 opt-in 之前」的顺序判据：本例把 opt-in 也设上了，
        两道互锁无论谁先都会报「built-in default password」那句，红绿同形。真正的
        顺序判据在 ``test_accounts_bootstrap.py:EnsureBootstrapAdminTests`` 的
        ``test_refuses_promoting_default_password_when_not_loopback``，靠
        ``assertIn('0.0.0.0', message)`` 分辨 —— 只有默认口令那句带 bind host，
        换成 opt-in 那句就没有 '0.0.0.0'，那条才会红。
        """
        colliding = User.objects.create_user(
            'admin', 'admin@localhost', _DEFAULT_BOOTSTRAP_PASSWORD)
        env = {**self.ENV, 'LQDP_ALLOW_BOOTSTRAP_PROMOTE_EXISTING': '1'}
        with mock.patch.dict(os.environ, env, clear=True):
            with self.assertRaises(SystemExit) as caught:
                _ensure_bootstrap_admin('0.0.0.0')
        message = str(caught.exception)
        self.assertIn('built-in default password', message)
        self.assertNotIn('LQDP_ALLOW_BOOTSTRAP_PROMOTE_EXISTING', message)
        colliding.refresh_from_db()
        self.assertEqual(colliding.role, 'user')
        self.assertFalse(colliding.is_superuser)


if __name__ == '__main__':
    from django.test.runner import DiscoverRunner
    runner = DiscoverRunner(verbosity=1)
    sys.exit(1 if runner.run_tests(
        ['test.backend.test_accounts_bootstrap_interlock']) else 0)
