"""Tests for the superuser → administrator role bootstrap.

The app's permission system (FeaturePermission, the JWT ``role`` claim,
frontend admin checks) reads the custom ``role`` field exclusively —
never ``is_superuser``. Django's stock ``create_superuser`` doesn't set
that field, so a packaged-app first run used to create an admin account
with role='user' that silently logged in as a regular user. These tests
pin the three fixes:

  * ``UserManager.create_superuser`` forces role='administrator';
  * ``standalone._promote_superusers`` upgrades legacy superusers (self-heal);
  * ``standalone._ensure_bootstrap_admin`` promotes a user whose name collides
    with the bootstrap username instead of crashing on ``create_superuser``;
  * ``seed_users`` repairs mismatched role/flags/activation on existing users
    and never resets their passwords.

  启动期的两条 fail-closed 互锁（A2 已有默认口令管理员 / A3 同名普通账号静默提升）
  在 ``test.backend.test_accounts_bootstrap_interlock`` —— 拆出去是按**启动策略**
  与「角色同步 / 同名不撞车」分主题（本文件 467 行 + 那份 99 行 = 566 行，两份都没
  贴到 600 行硬门槛；``scripts/line-limit.mjs:194-207`` 的「多一行即红」只作用于
  五个 EXEMPT 文件，本文件不在账上），不是为了绕开行数绊线。

Run directly:  python test/backend/test_accounts_bootstrap.py
(Runs against an isolated test DB via DiscoverRunner — dev db.sqlite3 is
never touched.)
"""
import io
import os
import re
import sys
from unittest import mock

# test/backend/ → project root (for `import config` / `from apps...`)
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings.unit')

import django  # noqa: E402

django.setup()

from django.core.management import call_command  # noqa: E402
from django.test import TestCase, override_settings  # noqa: E402

from apps.accounts.models import User, UserSetting  # noqa: E402
from standalone import (  # noqa: E402
    _DEFAULT_BOOTSTRAP_PASSWORD,
    _ensure_bootstrap_admin,
    _promote_superusers,
)

PASSWORD = 'x-pass-12345678'


class UserManagerRoleTests(TestCase):
    def test_create_superuser_forces_administrator_role(self):
        user = User.objects.create_superuser('boss', 'boss@localhost', PASSWORD)
        self.assertEqual(user.role, 'administrator')
        self.assertTrue(user.is_superuser)
        self.assertTrue(user.is_staff)

    def test_create_superuser_ignores_callersupplied_role(self):
        # An explicitly supplied role must not produce a superuser that the
        # role-based checks treat as a regular user. The literal is deliberately
        # not a valid choice: 'user' is also the field default, so only an
        # invalid value proves the manager overrode the caller instead of the
        # value simply being ignored/validated away.
        user = User.objects.create_superuser(
            'boss2', 'boss2@localhost', PASSWORD, role='not_a_role'
        )
        self.assertEqual(user.role, 'administrator')

    def test_create_user_keeps_default_role(self):
        user = User.objects.create_user('worker', 'worker@localhost', PASSWORD)
        self.assertEqual(user.role, 'user')
        self.assertFalse(user.is_superuser)
        self.assertFalse(user.is_staff)


class PromoteSuperusersTests(TestCase):
    def _legacy_superuser(self, username):
        """Simulate an install bootstrapped before the manager fix: stock
        create_superuser never set ``role``, so it fell back to 'user'."""
        user = User.objects.create_superuser(username, f'{username}@localhost', PASSWORD)
        user.role = 'user'
        user.is_staff = False
        user.save(update_fields=['role', 'is_staff'])
        return user

    def test_legacy_superuser_is_promoted(self):
        legacy = self._legacy_superuser('legacy_admin')

        promoted = _promote_superusers()

        self.assertEqual(promoted, ['legacy_admin'])
        legacy.refresh_from_db()
        self.assertEqual(legacy.role, 'administrator')
        self.assertTrue(legacy.is_staff)

    def test_healthy_users_untouched(self):
        ok = User.objects.create_superuser('ok_admin', 'ok@localhost', PASSWORD)
        normal = User.objects.create_user('normal_user', 'n@localhost', PASSWORD)

        self.assertEqual(_promote_superusers(), [])

        ok.refresh_from_db()
        normal.refresh_from_db()
        self.assertEqual(ok.role, 'administrator')
        self.assertEqual(normal.role, 'user')


class EnsureBootstrapAdminTests(TestCase):
    """启动期「确保存在一个管理员」不得与已存在的同名账号撞车。

    ``views_users._revoke_superuser_on_demotion`` 会把最后一个管理员的
    ``is_superuser`` 清掉；若该账号恰好叫 ``admin``，旧实现「没有 superuser 就
    ``create_superuser('admin')``」会撞同名唯一约束，打包版直接起不来。判据按
    产品口径走：有**启用管理员**就什么都不做；同名账号已存在就提升它且不动口令。
    """

    ENV = {
        'LQDP_BOOTSTRAP_ADMIN_USER': 'admin',
        'LQDP_BOOTSTRAP_ADMIN_PASSWORD': PASSWORD,
    }

    def test_creates_superuser_when_no_admin_and_username_free(self):
        env = {
            'LQDP_BOOTSTRAP_ADMIN_USER': 'fresh_admin',
            'LQDP_BOOTSTRAP_ADMIN_PASSWORD': PASSWORD,
        }
        with mock.patch.dict(os.environ, env):
            created = _ensure_bootstrap_admin('127.0.0.1')

        self.assertEqual(created, 'fresh_admin')
        user = User.objects.get(username='fresh_admin')
        self.assertEqual(user.role, 'administrator')
        self.assertTrue(user.is_superuser)
        self.assertTrue(user.is_staff)
        self.assertTrue(user.is_active)
        self.assertTrue(user.check_password(PASSWORD))

    def test_existing_administrator_short_circuits_username_collision(self):
        """已有启用管理员（role='administrator'，非 superuser）时直接返回。

        默认用户名 ``admin`` 被一个普通账号占用也只是旁观者：不建号、不提升、
        不算 smash —— 旧实现这一形态本来也不建号（有 superuser 时不会进来），
        新实现的判据必须同样以「管理员存在」为准，而不是先看用户名。
        """
        User.objects.create_user('ops_admin', 'ops@localhost', PASSWORD,
                                 role='administrator')
        bystander = User.objects.create_user(
            'admin', 'admin@localhost', 'old-pass-9999')

        with mock.patch.dict(os.environ, self.ENV):
            created = _ensure_bootstrap_admin('127.0.0.1')

        self.assertIsNone(created)
        bystander.refresh_from_db()
        self.assertEqual(bystander.role, 'user')
        self.assertFalse(bystander.is_superuser)
        self.assertFalse(bystander.is_staff)
        self.assertTrue(bystander.check_password('old-pass-9999'))
        self.assertEqual(User.objects.filter(username='admin').count(), 1)

    def test_promotes_colliding_username_without_resetting_password(self):
        """无启用管理员、默认用户名已被普通账号占用：提升而非撞名。

        旧实现这里直接 ``create_superuser('admin')`` → IntegrityError，
        打包版首次启动就死。口令是既有账号的，不得被环境变量里的占位口令覆盖；
        否则「提升」等于给这个账号换了个已知口令的后门。
        提升本身要操作者显式确认（``LQDP_ALLOW_BOOTSTRAP_PROMOTE_EXISTING=1``，
        判据在 ``test_accounts_bootstrap_interlock.BootstrapInterlockTests``）。
        """
        colliding = User.objects.create_user(
            'admin', 'admin@localhost', 'old-pass-9999')

        env = {**self.ENV, 'LQDP_ALLOW_BOOTSTRAP_PROMOTE_EXISTING': '1'}
        with mock.patch.dict(os.environ, env):
            promoted = _ensure_bootstrap_admin('127.0.0.1')

        self.assertEqual(promoted, 'admin')
        colliding.refresh_from_db()
        self.assertEqual(colliding.role, 'administrator')
        self.assertTrue(colliding.is_superuser)
        self.assertTrue(colliding.is_staff)
        self.assertTrue(colliding.is_active)
        self.assertTrue(colliding.check_password('old-pass-9999'))
        self.assertFalse(colliding.check_password(PASSWORD))
        self.assertEqual(User.objects.filter(username='admin').count(), 1)

    def test_refuses_promoting_default_password_when_not_loopback(self):
        """非回环绑定下，同名账号若还是内置默认口令，提升等于公开一个已知口令超管。

        「建号」分支早有互锁：非回环 + 默认口令 → 拒绝启动。但「同名提升」分支
        曾经绕过它——旧账号恰是用默认口令建的（这正是打包版首次启动的形态），
        一经提升就变成网络可见、口令人人皆知的超管。
        """
        colliding = User.objects.create_user(
            'admin', 'admin@localhost', _DEFAULT_BOOTSTRAP_PASSWORD)

        with mock.patch.dict(os.environ, self.ENV):
            with self.assertRaises(SystemExit) as caught:
                _ensure_bootstrap_admin('0.0.0.0')

        message = str(caught.exception)
        self.assertIn('promote', message)
        self.assertIn('0.0.0.0', message)
        colliding.refresh_from_db()
        self.assertEqual(colliding.role, 'user', '拒绝时不得留下半提升的账号')
        self.assertFalse(colliding.is_superuser)
        self.assertFalse(colliding.is_staff)
        self.assertTrue(colliding.check_password(_DEFAULT_BOOTSTRAP_PASSWORD))

    @override_settings(REQUIRE_BOOTSTRAP_ADMIN_PASSWORD=True)
    def test_server_profile_refuses_default_password_on_loopback(self):
        """server 档绑回环时也必须拒绝内置默认口令。

        1.0 拓扑由 nginx 反代、后端只绑 127.0.0.1；只按 bind host 判断会让互锁
        永不触发。``_requires_explicit_password`` 同时读
        ``REQUIRE_BOOTSTRAP_ADMIN_PASSWORD``，本条钉住合并后的这条路径。
        """
        env = {
            'LQDP_BOOTSTRAP_ADMIN_USER': 'admin',
            'LQDP_BOOTSTRAP_ADMIN_PASSWORD': _DEFAULT_BOOTSTRAP_PASSWORD,
        }
        with mock.patch.dict(os.environ, env):
            with self.assertRaises(SystemExit) as caught:
                _ensure_bootstrap_admin('127.0.0.1')

        message = str(caught.exception)
        self.assertIn('127.0.0.1', message)
        self.assertIn('real password', message)
        self.assertFalse(User.objects.filter(username='admin').exists())

    def test_promotes_colliding_username_with_custom_password_when_not_loopback(self):
        """非回环 + 同名账号已改用真实口令：互锁不该误伤，提升照旧且不动其口令。

        仍需显式 opt-in：这里放行的是「口令不是公开已知的」那一道，不是提升确认。
        """
        colliding = User.objects.create_user(
            'admin', 'admin@localhost', 'old-pass-9999')

        env = {**self.ENV, 'LQDP_ALLOW_BOOTSTRAP_PROMOTE_EXISTING': '1'}
        with mock.patch.dict(os.environ, env):
            promoted = _ensure_bootstrap_admin('0.0.0.0')

        self.assertEqual(promoted, 'admin')
        colliding.refresh_from_db()
        self.assertEqual(colliding.role, 'administrator')
        self.assertTrue(colliding.is_superuser)
        self.assertTrue(colliding.is_staff)
        self.assertTrue(colliding.is_active)
        self.assertTrue(colliding.check_password('old-pass-9999'))
        self.assertFalse(colliding.check_password(_DEFAULT_BOOTSTRAP_PASSWORD))

    def test_inactive_administrator_does_not_block_bootstrap(self):
        """判据是**启用**管理员：被停用的 administrator 行不算数。

        少了 ``is_active=True`` 这一半，锁死现场（账号全被停用）就再也回不来：
        启动时看见一行 role='administrator' 便判定「已有管理员」，实际无人能登录。
        """
        dormant = User.objects.create_user(
            'dormant_admin', 'd@localhost', PASSWORD, role='administrator')
        User.objects.filter(pk=dormant.pk).update(is_active=False)

        env = {
            'LQDP_BOOTSTRAP_ADMIN_USER': 'fresh_admin',
            'LQDP_BOOTSTRAP_ADMIN_PASSWORD': PASSWORD,
        }
        with mock.patch.dict(os.environ, env):
            created = _ensure_bootstrap_admin('127.0.0.1')

        self.assertEqual(created, 'fresh_admin')
        self.assertTrue(User.objects.get(username='fresh_admin').is_superuser)
        dormant.refresh_from_db()
        self.assertFalse(dormant.is_active, '停用的旧管理员不该被顺手启用')


class SeedUsersRepairTests(TestCase):
    """seed_users 的「修复既有账号」语义：补 role/flags，但绝不重置口令。

    显式放行弱口令闸门：``seed_users`` 在非开发档会拒执（``seed_users.py`` 的
    ``_refuse_weak_seed_outside_dev``），而 **Django 测试运行器强制 DEBUG=False**
    （``django.test.utils.setup_test_environment``），所以本类若不放行就会全红。
    闸门自身的行为由 ``test.backend.test_seed_users_guard`` 负责，这里不是被测对象。
    """

    def setUp(self):
        patcher = mock.patch.dict(os.environ, {'LQDP_ALLOW_WEAK_SEED': '1'})
        patcher.start()
        self.addCleanup(patcher.stop)
    def test_repairs_existing_user_role_without_resetting_password(self):
        legacy = User.objects.create_superuser('admin', 'admin@localhost', 'original-pass-9999')
        legacy.role = 'user'
        legacy.display_name = 'old'
        legacy.is_staff = False
        legacy.save(update_fields=['role', 'display_name', 'is_staff'])

        call_command('seed_users')

        legacy.refresh_from_db()
        self.assertEqual(legacy.role, 'administrator')
        self.assertEqual(legacy.display_name, '管理员')
        self.assertTrue(legacy.is_staff)
        self.assertTrue(legacy.is_superuser)
        # Password of an existing user must never be reset.
        self.assertTrue(legacy.check_password('original-pass-9999'))
        # Settings row is created for repaired users too (legacy bootstraps
        # never made one).
        self.assertTrue(UserSetting.objects.filter(user=legacy).exists())

    def test_creates_all_default_users(self):
        call_command('seed_users')

        passwords = {
            'admin': 'admin123', 'user': 'user123',
        }
        for username, role in (('admin', 'administrator'), ('user', 'user')):
            user = User.objects.get(username=username)
            self.assertEqual(user.role, role)
            self.assertEqual(user.is_superuser, role == 'administrator')
            self.assertEqual(user.is_staff, role == 'administrator')
            self.assertTrue(user.check_password(passwords[username]))
            self.assertTrue(UserSetting.objects.filter(user=user).exists())

    def test_reactivates_disabled_seed_accounts_without_resetting_password(self):
        """``seed_users`` 必须把两个种子账号钉回可用态，含 ``is_active``。

        它们是 dev/e2e 的夹具账号（``frontend/e2e/fixtures/auth.setup.ts`` 实时以
        ``user``/``user123`` 登录取 storageState），一旦被停用，setup 前置红 → 依赖它的
        用例全部报错；而修复集原先只有 role/display_name/is_staff/is_superuser，重跑
        seed 只打印「User already exists」，停用状态永久留下（2026-11-09 实测）。
        """
        call_command('seed_users')
        User.objects.filter(username__in=('admin', 'user')).update(is_active=False)

        call_command('seed_users')

        for username, password in (('admin', 'admin123'), ('user', 'user123')):
            user = User.objects.get(username=username)
            self.assertTrue(user.is_active, f'{username} 应被重新启用')
            self.assertTrue(
                user.check_password(password),
                '恢复启用不得顺带重置口令（否则等于给停用账号开后门）',
            )

    def test_does_not_reactivate_non_seed_users(self):
        """只管两个夹具账号：管理员主动停用的真实账号不能被 seed 悄悄放回来。"""
        call_command('seed_users')
        real = User.objects.create_user('ops_zhang', 'z@localhost', PASSWORD, role='user')
        real.is_active = False
        real.save(update_fields=['is_active'])

        call_command('seed_users')

        real.refresh_from_db()
        self.assertFalse(real.is_active)

    def test_seed_users_falls_back_to_role_normalization(self):
        """seed_users 必须接上归并兜底（spec §4「幂等兜底」），且三类计数都出声。

        夹具造两条 API 走不到的历史行，各钉一支计数器：
        * `role='viewer'` 的普通行 —— ORM 直写不经 choices 校验，正是 choices 收敛
          前库里会残留的形状（`create_user` 也不校验，所以不必绕过什么）；
        * `is_superuser=True` 而 `role='user'` 的行 —— `create_superuser` 会强制
          `role='administrator'`（见本文件 `UserManagerRoleTests`），所以只能像
          `test_role_normalization._mk` 那样用 `queryset.update()` 绕开它。
        第二条只有 `superuser_promoted` 这一支能修。承重实测：把
        `normalize_roles(User)` 换成不再触碰内核的等价空计数，本用例红在第一条
        断言（viewer 行原样留在库里）；整行删掉则连累所有跑 seed 的用例一起报错
        （`merged` 未定义），红得更响却不指向这条兜底。
        """
        stale = User.objects.create_user('legacy_v', 'lv@localhost', PASSWORD, role='viewer')
        promoted = User.objects.create_superuser('legacy_su', 'ls@localhost', PASSWORD)
        User.objects.filter(pk=promoted.pk).update(role='user', is_staff=False)

        printed = io.StringIO()
        call_command('seed_users', stdout=printed)

        stale.refresh_from_db()
        promoted.refresh_from_db()
        self.assertEqual(stale.role, 'user', 'viewer 行未被归并 —— seed 没接上兜底')
        self.assertEqual((promoted.role, promoted.is_staff), ('administrator', True))
        text = printed.getvalue()
        # 逐支钉「数值」而不只是名字：只查名字的话，把出声的字典换成
        # `dict.fromkeys(merged, 0)`（全 0 的谎报）本用例照样绿。
        self._assert_counter(text, 'viewer_to_user', 1)
        self._assert_counter(text, 'superuser_promoted', 1)
        self._assert_counter(text, 'viewer_to_administrator', 0)

        # 幂等：第二次跑三项全 0 ⇒ 不该再出声。内核那句「e2e 预跑不会重复出声」原本
        # 没有哨兵（把出声条件写成 `if True:` 全绿），这一条就是它的判据。先确认
        # SUCCESS 行在，才让「没有计数」这句断言不是空话。
        again = io.StringIO()
        call_command('seed_users', stdout=again)
        again_text = again.getvalue()
        self.assertIn('Seed users completed.', again_text)
        self.assertNotIn('viewer_to_user', again_text, f'第二次仍在出声：{again_text!r}')

    def _assert_counter(self, text, name, value):
        """钉计数的「值」，打印形态允许 dict repr 或 JSON（键两侧引号不挑）。

        值右侧要收尾（`(?![0-9])`）：不写的话 `12` / `100` 都满足「等于 1」，
        那条「谎报全 0」的坏法之外还会放过把计数写成别的数字。
        """
        pattern = r"['\"]%s['\"]\s*:\s*%d(?![0-9])" % (name, value)
        if not re.search(pattern, text):
            self.fail(f'期望 stdout 里 {name}={value}，实得：{text!r}')

    def test_seed_users_writes_clean_under_non_cjk_codepage(self):
        """整条命令的每一行 stdout 都必须能在 cp1252 下写通 —— 判机制，不判某行文案。

        上一版判据只 `lines[0].encode('ascii')`，是双向放行的替代理：实测把与归并
        无关的 SUCCESS 行换成中文，全绿，而同一命令在 cp1252 stdout 下真的抛
        `UnicodeEncodeError`（位置在数据已改、种子已建之后 —— 手动跑的
        `manage.py seed_users` 因此退 1）。这里拿 cp1252 的流连跑三条分支：建号支
        （`Created user:`）、修复支（`Updated user:`）、幂等支（`User already exists:`），
        外加归并出声与 SUCCESS。末尾逐条要求这五种哨兵都真的出现过 —— 少一种就说明
        那一支的中文行没人判，「任何一行」那句话就又是空话。改文案措辞不误报。
        """
        stale = User.objects.create_user('cp1252_v', 'cv@localhost', PASSWORD, role='viewer')

        raw = io.BytesIO()
        stream = io.TextIOWrapper(raw, encoding='cp1252')
        try:
            call_command('seed_users', stdout=stream)
            User.objects.filter(username='admin').update(is_active=False)
            call_command('seed_users', stdout=stream)
            call_command('seed_users', stdout=stream)
        except UnicodeEncodeError as exc:
            self.fail(f'非 CJK 码页上 seed 写不出 stdout（命令会退 1）：{exc}')
        stream.flush()
        stale.refresh_from_db()
        self.assertEqual(stale.role, 'user', 'cp1252 之路上兜底仍要真的归并')
        data = raw.getvalue()
        for marker in (b'Created user:', b'Updated user:', b'User already exists:',
                       b'viewer_to_user', b'Seed users completed.'):
            self.assertIn(marker, data, f'这一支没走到，cp1252 判据覆盖不到它：{data!r}')

    def test_seed_users_prints_when_only_superuser_promoted(self):
        """库里没有 viewer、只有一条遗留 superuser 时也必须出声。

        出声条件写成「只挑两类 viewer 计数」的话，这一形态会静默改数据：本用例
        刻意不建任何 viewer 行，让 `viewer_to_user` 与 `viewer_to_administrator`
        双双为 0，只有 `superuser_promoted` 非零。与 0012 迁移通路上的同名判据
        （`test_role_normalization.NormalizeRolesTests.
        test_migration_prints_when_only_superuser_promoted`）成对，差别只在通路。
        """
        stale_su = User.objects.create_superuser('only_su', 'o@localhost', PASSWORD)
        User.objects.filter(pk=stale_su.pk).update(role='user', is_staff=False)

        printed = io.StringIO()
        call_command('seed_users', stdout=printed)

        stale_su.refresh_from_db()
        self.assertEqual(stale_su.role, 'administrator')
        text = printed.getvalue()
        self._assert_counter(text, 'superuser_promoted', 1)
        lines = [line for line in text.splitlines() if 'superuser_promoted' in line]
        self.assertEqual(len(lines), 1, text)
        # 出声行的可编码性不在这里判（只查一行的判据会放过别的中文行）——
        # 由 test_seed_users_writes_clean_under_non_cjk_codepage 拿 cp1252 的流
        # 跑整条命令。


if __name__ == '__main__':
    # Isolated test DB (never touches dev db.sqlite3) + transaction rollback.
    from django.test.runner import DiscoverRunner
    runner = DiscoverRunner(verbosity=1)
    failures = runner.run_tests(['test.backend.test_accounts_bootstrap'])
    sys.exit(1 if failures else 0)
