"""账号生命周期门与登录/改密/重置接线（spec 2026-11-28 §3.3–3.5）。

**为什么用真实 JWT 而不是 `force_authenticate`**：后者直接替换 `request.user`，
**绕过认证类**，而本批的两道门就长在认证类里（`apps/accounts/authentication.py`）。
既有 3000+ 用例依赖 `force_authenticate` 的绕过语义，因此门必须只作用在真实
token 路径上；本文件是那条路径的判据，别为了省事改回 force_authenticate ——
那样门根本不会被调用，用例会「全绿」却什么都没验。

断言的稳定码一律读 `resp.json()['code']`：403 只说明「被拒」，`code` 才是前端
分支处理（强制改密页 / 过期跳登录）所依赖的契约。
"""
from datetime import timedelta

from django.db import connection
from django.test import TestCase
from django.test.utils import CaptureQueriesContext
from django.urls import reverse
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import RefreshToken

from apps.accounts.lifecycle import account_gate_reason, password_gate_reason
from apps.accounts.models import AuditEvent, User

FILES_URL = '/api/v1/files/'
PROFILE_URL = '/api/v1/auth/profile/'
LOGIN_URL = reverse('login')
REFRESH_URL = reverse('token-refresh')
CHANGE_URL = '/api/v1/auth/change-password/'
SETTINGS_URL = '/api/v1/auth/settings/'
USERS_URL = '/api/v1/auth/users/'

PASSWORD = 'x-lifecycle-pass-123'
NEW_PASSWORD = 'x-lifecycle-new-pass-456'


def _access_token(user):
    return str(RefreshToken.for_user(user).access_token)


def _client(user):
    """带真实 Bearer token 的客户端：认证类会被真正执行，门才有机会生效。"""
    client = APIClient()
    client.credentials(HTTP_AUTHORIZATION=f'Bearer {_access_token(user)}')
    return client


class PasswordChangeGateTests(TestCase):
    """强制改密：业务端点 403 `password_change_required`，profile 必须放行。"""

    def setUp(self):
        self.user = User.objects.create_user(
            username='pwd-gate', password=PASSWORD, must_change_password=True,
        )

    def test_business_endpoint_is_blocked_with_stable_code(self):
        resp = _client(self.user).get(FILES_URL)
        self.assertEqual(resp.status_code, 403, resp.content)
        self.assertEqual(resp.json()['code'], 'password_change_required')

    def test_profile_stays_reachable_so_the_forced_page_can_render(self):
        resp = _client(self.user).get(PROFILE_URL)
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertTrue(resp.json()['password_change_required'])
        self.assertEqual(resp.json()['password_change_reason'], 'first_login')

    def test_aged_password_uses_the_same_code(self):
        """`expired` 分支（180 天）与 `first_login` 走同一道门、同一个码。"""
        aged = User.objects.create_user(
            username='pwd-aged', password=PASSWORD,
        )
        User.objects.filter(pk=aged.pk).update(
            password_changed_at=timezone.now() - timedelta(days=181))
        resp = _client(aged).get(FILES_URL)
        self.assertEqual(resp.status_code, 403, resp.content)
        self.assertEqual(resp.json()['code'], 'password_change_required')

    def test_change_password_endpoint_is_exempt(self):
        """不改密就永远出不去 —— 所以这道门必须给改密端点留路。"""
        resp = _client(self.user).post(CHANGE_URL, {
            'old_password': PASSWORD,
            'new_password': NEW_PASSWORD,
            'confirm_password': NEW_PASSWORD,
        }, format='json')
        self.assertEqual(resp.status_code, 200, resp.content)

    def test_sibling_endpoint_sharing_a_prefix_is_not_exempt(self):
        """豁免是**精确路径**而不是前缀：`settings/` 与任何豁免项都不同名，必须 403。

        前缀匹配时这条是「碰巧通过」——名单里没有能匹配 `settings/` 的项。真正
        被前缀放行的是 `profile/xxx`、`avatar/xxx` 这类同前缀的其它 URL；本用例
        钉住的是「名单只认这五条完整路径」这个口径本身，名单一改成 `startswith`
        就得先解释它为什么不覆盖同前缀兄弟端点。
        """
        resp = _client(self.user).get(SETTINGS_URL)
        self.assertEqual(resp.status_code, 403, resp.content)
        self.assertEqual(resp.json()['code'], 'password_change_required')


class GatePrecedenceTests(TestCase):
    """两道门同时成立时先报「过期」（spec §3.3）：它需要管理员介入。"""

    def test_expiry_wins_over_pending_password_change(self):
        user = User.objects.create_user(
            username='both-gates', password=PASSWORD,
            must_change_password=True,
            valid_until=timezone.now() - timedelta(minutes=5),
        )
        resp = _client(user).get(FILES_URL)
        self.assertEqual(resp.status_code, 403, resp.content)
        self.assertEqual(resp.json()['code'], 'account_expired')

        # 两道门都成立的账号，profile 也一样：过期是账号级状态，没有任何豁免路径。
        resp = _client(user).get(PROFILE_URL)
        self.assertEqual(resp.status_code, 403, resp.content)
        self.assertEqual(resp.json()['code'], 'account_expired')


class AccountExpiryGateTests(TestCase):
    """账号有效期：登录、已有 JWT、refresh 三条入口都必须拒绝。"""

    def setUp(self):
        self.user = User.objects.create_user(
            username='expired-user', password=PASSWORD,
            valid_until=timezone.now() - timedelta(minutes=5),
        )

    def test_login_is_rejected_and_audited(self):
        resp = self.client.post(LOGIN_URL, {
            'username': 'expired-user', 'password': PASSWORD,
        }, format='json')
        self.assertEqual(resp.status_code, 403, resp.content)
        self.assertEqual(resp.json()['code'], 'account_expired')
        row = AuditEvent.objects.get(event='login_failure')
        self.assertEqual(row.detail['reason'], 'account_expired')
        self.assertNotIn('token', resp.json())
        self.user.refresh_from_db()
        self.assertIsNone(self.user.last_login)

    def test_existing_jwt_is_rejected(self):
        resp = _client(self.user).get(FILES_URL)
        self.assertEqual(resp.status_code, 403, resp.content)
        self.assertEqual(resp.json()['code'], 'account_expired')

    def test_refresh_is_rejected(self):
        raw = str(RefreshToken.for_user(self.user))
        resp = APIClient().post(REFRESH_URL, {'refresh': raw}, format='json')
        self.assertEqual(resp.status_code, 403, resp.content)
        self.assertEqual(resp.json()['code'], 'account_expired')

    def test_refresh_is_not_blocked_by_the_password_gate(self):
        """强制改密页要用 refresh 续签 —— 改密门不能拦 refresh。"""
        must_change = User.objects.create_user(
            username='refresh-must-change', password=PASSWORD,
            must_change_password=True,
        )
        raw = str(RefreshToken.for_user(must_change))
        resp = APIClient().post(REFRESH_URL, {'refresh': raw}, format='json')
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertIn('access', resp.json())


class AdminExemptionTests(TestCase):
    """管理员两个门都豁免：运维约束不能把管理员自己锁在门外。"""

    def test_admin_passes_with_both_flags_set(self):
        admin = User.objects.create_user(
            username='gate-admin', password=PASSWORD, role='administrator',
            must_change_password=True,
            valid_until=timezone.now() - timedelta(days=1),
        )
        resp = _client(admin).get(FILES_URL)
        self.assertEqual(resp.status_code, 200, resp.content)

        resp = _client(admin).get(PROFILE_URL)
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertFalse(resp.json()['password_change_required'])
        self.assertIsNone(resp.json()['password_change_reason'])


class LoginResponseFieldsTests(TestCase):
    """登录成功响应必须带上生命周期三字段，前端据此决定跳不跳强制改密页。"""

    def test_plain_user_reports_no_change_required(self):
        valid_until = timezone.now() + timedelta(days=10)
        User.objects.create_user(
            username='login-plain', password=PASSWORD, valid_until=valid_until,
        )
        resp = self.client.post(LOGIN_URL, {
            'username': 'login-plain', 'password': PASSWORD,
        }, format='json')
        self.assertEqual(resp.status_code, 200, resp.content)
        body = resp.json()
        self.assertIs(body['password_change_required'], False)
        self.assertIsNone(body['password_change_reason'])
        self.assertEqual(body['valid_until'], valid_until.isoformat())

    def test_must_change_user_reports_first_login(self):
        User.objects.create_user(
            username='login-must-change', password=PASSWORD,
            must_change_password=True,
        )
        resp = self.client.post(LOGIN_URL, {
            'username': 'login-must-change', 'password': PASSWORD,
        }, format='json')
        self.assertEqual(resp.status_code, 200, resp.content)
        body = resp.json()
        self.assertIs(body['password_change_required'], True)
        self.assertEqual(body['password_change_reason'], 'first_login')
        self.assertIsNone(body['valid_until'])

    def test_aged_password_reports_expired(self):
        aged = User.objects.create_user(
            username='login-aged', password=PASSWORD,
        )
        User.objects.filter(pk=aged.pk).update(
            password_changed_at=timezone.now() - timedelta(days=181))
        resp = self.client.post(LOGIN_URL, {
            'username': 'login-aged', 'password': PASSWORD,
        }, format='json')
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual(resp.json()['password_change_reason'], 'expired')


class ProfileLifecycleFieldsTests(TestCase):
    def test_profile_exposes_validity_and_days_remaining(self):
        # 30 天 12 小时：整 31 天（`days_remaining` 对残余秒数向上取整），
        # 留半天余量避开「测试跑到一半跨秒」的边界抖动。
        valid_until = timezone.now() + timedelta(days=30, hours=12)
        user = User.objects.create_user(
            username='profile-life', password=PASSWORD, valid_until=valid_until,
        )
        resp = _client(user).get(PROFILE_URL)
        self.assertEqual(resp.status_code, 200, resp.content)
        body = resp.json()
        # 只比**时刻**：DRF 的 DateTimeField 按当前时区（Asia/Shanghai）渲染，而
        # `timezone.now()` 是 UTC —— 两个字符串偏移不同、指的是同一瞬间。
        # 展示侧因此要 `new Date(...)` 解析，不能切字符串前 10 位当日期。
        self.assertEqual(parse_datetime(body['valid_until']), valid_until)
        self.assertEqual(body['days_remaining'], 31)
        self.assertIs(body['password_change_required'], False)


class ChangePasswordTests(TestCase):
    def test_same_password_is_rejected_with_stable_code(self):
        user = User.objects.create_user(
            username='same-pwd', password=PASSWORD, must_change_password=True,
        )
        resp = _client(user).post(CHANGE_URL, {
            'old_password': PASSWORD,
            'new_password': PASSWORD,
            'confirm_password': PASSWORD,
        }, format='json')
        self.assertEqual(resp.status_code, 400, resp.content)
        self.assertEqual(resp.json()['code'], 'same_password')
        user.refresh_from_db()
        self.assertTrue(user.must_change_password)
        self.assertTrue(user.check_password(PASSWORD))

    def test_success_clears_flag_and_stamps_the_change(self):
        old_changed_at = timezone.now() - timedelta(days=100)
        user = User.objects.create_user(
            username='pwd-success', password=PASSWORD, must_change_password=True,
        )
        User.objects.filter(pk=user.pk).update(password_changed_at=old_changed_at)

        before = timezone.now()
        resp = _client(user).post(CHANGE_URL, {
            'old_password': PASSWORD,
            'new_password': NEW_PASSWORD,
            'confirm_password': NEW_PASSWORD,
        }, format='json')
        after = timezone.now()
        self.assertEqual(resp.status_code, 200, resp.content)

        user.refresh_from_db()
        self.assertFalse(user.must_change_password)
        self.assertGreaterEqual(user.password_changed_at, before)
        self.assertLessEqual(user.password_changed_at, after)
        # 门确实跟着放开：换一枚新 token（旧 access 已因口径指纹失效）再进业务端点。
        resp = _client(user).get(FILES_URL)
        self.assertEqual(resp.status_code, 200, resp.content)


class AdminResetPasswordTests(TestCase):
    def test_reset_forces_change_on_next_login(self):
        admin = User.objects.create_user(
            username='reset-admin', password=PASSWORD, role='administrator',
        )
        target = User.objects.create_user(
            username='reset-target', password=PASSWORD,
        )
        User.objects.filter(pk=target.pk).update(
            password_changed_at=timezone.now() - timedelta(days=100))

        before = timezone.now()
        resp = _client(admin).post(
            f'{USERS_URL}{target.pk}/reset_password/',
            {'new_password': NEW_PASSWORD}, format='json',
        )
        after = timezone.now()
        self.assertEqual(resp.status_code, 200, resp.content)

        target.refresh_from_db()
        self.assertTrue(target.must_change_password)
        self.assertGreaterEqual(target.password_changed_at, before)
        self.assertLessEqual(target.password_changed_at, after)


class AdminValidityUpdateAuditTests(TestCase):
    """`valid_until` 进了 `AUDITABLE_FIELDS`，写入器却不兜 datetime。

    不转 iso 的后果不是 500，而是这条审计**静默消失**（写入器 best-effort 咽掉
    TypeError，只留 warning）—— 所以只能断言「行在，且值是字符串」，
    断言状态码是抓不住这个故障的。
    """

    def test_deferred_validity_is_recorded_as_iso_string(self):
        admin = User.objects.create_user(
            username='validity-admin', password=PASSWORD, role='administrator',
        )
        target = User.objects.create_user(
            username='validity-target', password=PASSWORD,
        )
        new_until = timezone.now() + timedelta(days=180)

        resp = _client(admin).put(
            f'{USERS_URL}{target.pk}/',
            {'valid_until': new_until.isoformat()}, format='json',
        )
        self.assertEqual(resp.status_code, 200, resp.content)

        row = AuditEvent.objects.get(event='user_updated')
        self.assertEqual(row.detail['changed_fields'], ['valid_until'])
        recorded = row.detail['values']['valid_until']
        # 断言是**字符串**才是这条用例的目的：datetime 交进去会让整行丢失。
        self.assertIsInstance(recorded, str)
        self.assertEqual(parse_datetime(recorded), new_until)


class CreateUserDefaultsTests(TestCase):
    def test_api_created_user_gets_default_validity_and_forced_change(self):
        admin = User.objects.create_user(
            username='create-admin', password=PASSWORD, role='administrator',
        )
        before = timezone.now()
        resp = _client(admin).post(USERS_URL, {
            'username': 'create-target', 'password': PASSWORD, 'role': 'user',
        }, format='json')
        after = timezone.now()
        self.assertEqual(resp.status_code, 201, resp.content)

        created = User.objects.get(username='create-target')
        self.assertTrue(created.must_change_password)
        # 缺省有效期 = now + 90 天（settings.ACCOUNT_DEFAULT_VALIDITY_DAYS）；
        # 用「请求前后各加 90 天」夹住，而不是断言恰好等于某个 now。
        self.assertGreaterEqual(created.valid_until, before + timedelta(days=90))
        self.assertLessEqual(created.valid_until, after + timedelta(days=90))
        self.assertEqual(parse_datetime(resp.json()['valid_until']),
                         created.valid_until)

    def test_api_created_admin_gets_neither_validity_nor_forced_change(self):
        """管理员豁免两个门，所以这两项默认值也得跟着不落：

        给管理员写 +90 天会造出一个**永不生效**的到期日（gate 因 role 放行），
        列表上 `days_remaining` 却照常倒数到 0 —— 运维会以为期限生效了；
        `must_change_password=True` 同理，永远不会触发强制改密页。
        """
        admin = User.objects.create_user(
            username='create-admin-peer', password=PASSWORD, role='administrator',
        )
        resp = _client(admin).post(USERS_URL, {
            'username': 'create-second-admin', 'password': PASSWORD,
            'role': 'administrator',
        }, format='json')
        self.assertEqual(resp.status_code, 201, resp.content)

        created = User.objects.get(username='create-second-admin')
        self.assertIsNone(created.valid_until)
        self.assertFalse(created.must_change_password)

        # 读形（UserSerializer）同样不能露出一个「看起来在倒数」的期限。
        listed = _client(admin).get(f'{USERS_URL}{created.pk}/')
        self.assertEqual(listed.status_code, 200, listed.content)
        body = listed.json()
        self.assertIsNone(body['valid_until'])
        self.assertIsNone(body['days_remaining'])
        self.assertIs(body['password_change_required'], False)

    def test_past_validity_is_rejected_instead_of_building_a_dead_account(self):
        """创建路径与编辑路径共用同一条校验：过去时间必须 400，不能 201 即锁死。"""
        admin = User.objects.create_user(
            username='create-past-admin', password=PASSWORD, role='administrator',
        )
        resp = _client(admin).post(USERS_URL, {
            'username': 'create-past-target', 'password': PASSWORD,
            'role': 'user',
            'valid_until': (timezone.now() - timedelta(days=1)).isoformat(),
        }, format='json')
        self.assertEqual(resp.status_code, 400, resp.content)
        self.assertFalse(
            User.objects.filter(username='create-past-target').exists())


class PromoteToAdminClearsExemptFieldsTests(TestCase):
    """编辑路径提升为管理员时，两个「永不生效」的约束必须一并清掉。

    与创建路径（``UserCreateSerializer.create``）同口径：管理员两个 gate 恒放行
    （``lifecycle.is_admin``），所以给管理员留 ``valid_until`` 只会在列表上红字
    倒数到 0、到期也不拦 —— 运维会以为期限生效了；留 ``must_change_password``
    则永远不会出现强制改密页。角色判据只看 ``role``：``UserManager`` 建
    superuser 时已强制写成 ``administrator``，不存在「superuser 但角色是 user」
    的合法行。
    """

    def setUp(self):
        self.admin = User.objects.create_user(
            username='promote-admin', password=PASSWORD, role='administrator',
        )
        self.target = User.objects.create_user(
            username='promote-target', password=PASSWORD,
            valid_until=timezone.now() + timedelta(days=45),
            must_change_password=True,
        )
        self.client = _client(self.admin)

    def _assert_cleared(self, resp):
        self.assertEqual(resp.status_code, 200, resp.content)
        self.target.refresh_from_db()
        self.assertEqual(self.target.role, 'administrator')
        self.assertIsNone(self.target.valid_until)
        self.assertFalse(self.target.must_change_password)
        # 读形必须同步：否则列表与个人资料弹窗上仍是一个「看起来在倒数」的期限。
        body = resp.json()
        self.assertIsNone(body['valid_until'])
        self.assertIsNone(body['days_remaining'])
        self.assertIs(body['password_change_required'], False)

    def test_put_promotion_clears_both(self):
        self._assert_cleared(self.client.put(
            f'{USERS_URL}{self.target.pk}/',
            {'role': 'administrator'}, format='json',
        ))

    def test_patch_promotion_clears_both(self):
        self._assert_cleared(self.client.patch(
            f'{USERS_URL}{self.target.pk}/',
            {'role': 'administrator'}, format='json',
        ))

    def test_demotion_does_not_backfill_a_date(self):
        """降回 user 不自动补日期：编辑路径不替人猜期限（创建路径才补 +90 天）。"""
        self.client.put(
            f'{USERS_URL}{self.target.pk}/',
            {'role': 'administrator'}, format='json',
        )
        resp = self.client.put(
            f'{USERS_URL}{self.target.pk}/',
            {'role': 'user'}, format='json',
        )
        self.assertEqual(resp.status_code, 200, resp.content)
        self.target.refresh_from_db()
        self.assertEqual(self.target.role, 'user')
        self.assertIsNone(self.target.valid_until)
        self.assertFalse(self.target.must_change_password)
        self.assertIsNone(resp.json()['valid_until'])


class DemoteAdminRevokesSuperuserTests(TestCase):
    """降级必须**真的**降级：``lifecycle.is_admin`` 认 ``role`` **或** ``is_superuser``。

    只把 ``role`` 改成 user 时，两道 gate 仍按管理员恒放行（``password_gate_reason``
    / ``account_gate_reason`` 直接返回 None），``_clear_admin_exempt_fields`` 也照旧
    在下次编辑时把约束清掉；更糟的是 ``standalone._promote_superusers`` 每次启动都
    把 ``is_superuser`` 的行升回 administrator —— 库里写着 user，重启一次又变管理员。
    所以降级必须在同一次保存里把这两个标志一起落成 False。
    """

    def setUp(self):
        self.actor = User.objects.create_user(
            username='demote-actor', password=PASSWORD, role='administrator',
        )
        # create_superuser 就是「装库时那个默认管理员」的形态：UserManager 强制
        # role='administrator'，并置 is_superuser/is_staff。
        self.target = User.objects.create_superuser(
            username='demote-target', password=PASSWORD,
        )
        self.client = _client(self.actor)
        self.url = f'{USERS_URL}{self.target.pk}/'

    def test_demotion_clears_superuser_and_staff(self):
        self.assertTrue(self.target.is_superuser)
        self.assertTrue(self.target.is_staff)
        resp = self.client.put(self.url, {'role': 'user'}, format='json')
        self.assertEqual(resp.status_code, 200, resp.content)
        self.target.refresh_from_db()
        self.assertEqual(self.target.role, 'user')
        self.assertFalse(self.target.is_superuser)
        self.assertFalse(self.target.is_staff)

    def test_demotion_writes_the_flags_in_a_single_update(self):
        """「同一次保存」是硬要求：多一条 UPDATE 就多一个失败面、多一份半写状态。"""
        with CaptureQueriesContext(connection) as captured:
            resp = self.client.put(self.url, {'role': 'user'}, format='json')
        self.assertEqual(resp.status_code, 200, resp.content)
        updates = [
            query['sql'] for query in captured.captured_queries
            if query['sql'].upper().startswith('UPDATE')
        ]
        self.assertEqual(len(updates), 1, updates)
        self.assertIn('is_superuser', updates[0])

    def test_demoted_account_is_no_longer_exempt_from_the_gates(self):
        """两个约束在管理员身上恒放行；降级之后它们必须当场生效（含读形）。"""
        User.objects.filter(pk=self.target.pk).update(
            must_change_password=True,
            valid_until=timezone.now() - timedelta(minutes=5),
        )
        resp = self.client.put(self.url, {'role': 'user'}, format='json')
        self.assertEqual(resp.status_code, 200, resp.content)
        self.target.refresh_from_db()
        self.assertEqual(password_gate_reason(self.target), 'first_login')
        self.assertEqual(account_gate_reason(self.target), 'expired')
        body = resp.json()
        self.assertIs(body['password_change_required'], True)
        self.assertEqual(body['password_change_reason'], 'first_login')
        self.assertEqual(body['days_remaining'], 0)
