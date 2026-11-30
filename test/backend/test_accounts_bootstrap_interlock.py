"""bootstrap 的两条启动期 fail-closed 互锁（1.0 审查风险 A2 / A3）。

单独成文件而不是塞进 ``test_accounts_bootstrap.py``：那份已经 460 行，再加 100 行就贴着
600 行硬约束（``frontend/test/unit/lineLimit.spec.ts`` 按 ``git ls-files`` 逐文件数，
多一行即红，且不许加豁免），而这里的判据是**启动策略**，与那份的「角色同步/同名不撞车」
是两件事。产品口径见 ``docs/tasks/todo.md``「1.0 审查风险总修复」Wave 0 决策 A2/A3。

覆盖的两条：

  * ``standalone._refuse_default_password_admins`` —— 服务器档下，库里**已有**仍在用内置
    默认口令的启用管理员时必须拒启，且必须排在「已有启用管理员 → 直接返回」的早退之前；
  * ``standalone._ensure_bootstrap_admin`` —— 无启用管理员时，同名普通账号只有显式
    ``LQDP_ALLOW_BOOTSTRAP_PROMOTE_EXISTING=1`` 才提升，提升不动其口令。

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
    """启动期两条 fail-closed 互锁（1.0 审查风险 A2 / A3，2026-11-30 拍板）。

    * **A2**：服务器档（``REQUIRE_BOOTSTRAP_ADMIN_PASSWORD``）下，库里**已经存在**仍在
      用内置默认口令的启用管理员时必须拒启。旧互锁只挡「本次新建」那条支路，于是
      「先用桌面档首启（默认口令建号）→ 同一份库换服务器档部署」整条绕过它。
      扫描必须跑在「已有启用管理员 → 直接返回」之前，否则那个管理员恰好是被早退
      放过去的一行 —— 本类第一条用例就是这条顺序的钉子。
    * **A3**：没有启用管理员时，与 bootstrap 同名的普通账号不得被静默提升为超管，
      必须显式 ``LQDP_ALLOW_BOOTSTRAP_PROMOTE_EXISTING=1``；提升仍然不动其既有口令。
      该开关只确认「这个账号该当管理员」，不放行内置默认口令那道互锁。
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
        self.assertIn('built-in default password', str(caught.exception))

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

    def test_colliding_user_requires_explicit_promote_opt_in(self):
        """无启用管理员 + 同名普通账号：默认不提升，报错要指名那个变量。"""
        colliding = User.objects.create_user(
            'admin', 'admin@localhost', 'old-pass-9999')
        with mock.patch.dict(os.environ, self.ENV, clear=True):
            with self.assertRaises(SystemExit) as caught:
                _ensure_bootstrap_admin('127.0.0.1')
        self.assertIn('LQDP_ALLOW_BOOTSTRAP_PROMOTE_EXISTING', str(caught.exception))
        colliding.refresh_from_db()
        self.assertEqual(colliding.role, 'user')
        self.assertFalse(colliding.is_superuser)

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

        同一条支路上两道互锁的先后判据：口令那道必须排在前面，所以报错文案里
        出现的还是默认口令那句，而不是提升确认那句。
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
