"""Regression guard: self-service profile writes must not grant privileges.

``PUT /api/v1/auth/profile/`` only requires ``IsAuthenticated``, while
``FeaturePermission`` re-reads ``user.role`` from the DB on *every* request.
When the endpoint shared the admin-facing ``UserSerializer`` (whose ``role`` /
``is_active`` / ``username`` are writable), any regular user could promote itself
with a single request body and immediately reach user management, data delete
and system config. ``UserProfileSerializer`` now makes those read-only.

DRF silently ignores read-only fields in the payload, so the assertions are
"200 + DB unchanged" rather than "400".

The last test is the over-fix guard: administrators must still be able to
change roles through ``UserManagementViewSet``.
"""
import re
from datetime import timedelta

from django.db import connection
from django.test import TestCase
from django.test.utils import CaptureQueriesContext
from django.utils import timezone
from rest_framework import serializers
from rest_framework import status
from rest_framework.test import APIClient

from apps.accounts import views as accounts_views
from apps.accounts.models import User
from apps.accounts.serializers import UserProfileSerializer

PROFILE_URL = '/api/v1/auth/profile/'


class ProfilePrivilegeEscalationTests(TestCase):
    def setUp(self):
        self.plain = User.objects.create_user(
            username='plain-joe', password='strong-pass-123', role='user',
            email='joe@example.com', display_name='Joe',
        )
        self.client = APIClient()
        self.client.force_authenticate(user=self.plain)

    def test_put_cannot_promote_own_role(self):
        """The exact escalation payload must leave the DB role untouched."""
        resp = self.client.put(
            PROFILE_URL, {'role': 'administrator'}, format='json',
        )
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.plain.refresh_from_db()
        self.assertEqual(self.plain.role, 'user')
        self.assertFalse(self.plain.is_superuser)

    def test_patch_is_not_a_supported_write_path(self):
        """``UserProfileView`` only implements GET/PUT; PATCH stays 405."""
        resp = self.client.patch(
            PROFILE_URL, {'role': 'administrator'}, format='json',
        )
        self.assertEqual(
            resp.status_code, status.HTTP_405_METHOD_NOT_ALLOWED)
        self.plain.refresh_from_db()
        self.assertEqual(self.plain.role, 'user')

    def test_put_cannot_deactivate_or_reactivate_self(self):
        """A writable ``is_active`` allowed self-unlock after a lockout."""
        resp = self.client.put(PROFILE_URL, {'is_active': False}, format='json')
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.plain.refresh_from_db()
        self.assertTrue(self.plain.is_active)

    def test_put_cannot_rename_own_username(self):
        """Renaming the login identity is an admin action, not self-service."""
        resp = self.client.put(
            PROFILE_URL, {'username': 'someone-else'}, format='json',
        )
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.plain.refresh_from_db()
        self.assertEqual(self.plain.username, 'plain-joe')

    def test_put_still_updates_own_display_fields(self):
        """The legitimate self-service surface must keep working."""
        resp = self.client.put(
            PROFILE_URL,
            {'display_name': 'Joseph', 'email': 'joseph@example.com'},
            format='json',
        )
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.plain.refresh_from_db()
        self.assertEqual(self.plain.display_name, 'Joseph')
        self.assertEqual(self.plain.email, 'joseph@example.com')

    def test_profile_update_only_writes_display_fields(self):
        """AUTH-2 写形判据：profile PUT 的 UPDATE 只许带展示列。

        ``serializer.save()`` 走的是**全行** UPDATE——SET 里连 ``password`` /
        ``is_active`` / ``valid_until`` / ``must_change_password`` / ``role`` 都
        在写：一个陈旧的内存 user 会把管理员并发的停用/改期悄悄盖回去（风险 A1）。
        收窄成 ``save(update_fields=...)`` 后 SET 只剩本次变更的展示列。
        """
        resp = self.client.put(
            PROFILE_URL,
            {'display_name': 'Joseph', 'email': 'joseph@example.com'},
            format='json',
        )
        self.assertEqual(resp.status_code, 200)
        # 重新认证后请求，确保捕获到的是 profile PUT 的 UPDATE。
        self.client.force_authenticate(user=self.plain)
        with CaptureQueriesContext(connection) as queries:
            resp = self.client.put(
                PROFILE_URL,
                {'display_name': 'Joseph 2'},
                format='json',
            )
        self.assertEqual(resp.status_code, 200)
        update_sql = [
            q['sql'] for q in queries.captured_queries
            if q['sql'].lstrip().upper().startswith('UPDATE')
        ]
        self.assertEqual(len(update_sql), 1)
        sql = update_sql[0].lower()
        self.assertIn('"display_name" =', sql)
        self.assertNotIn('"password" =', sql)
        self.assertNotIn('"is_active" =', sql)
        self.assertNotIn('"valid_until" =', sql)
        self.assertNotIn('"must_change_password" =', sql)
        self.assertNotIn('"role" =', sql)
        # 规格复审 Finding 1（本条原先的盲区）：上面那一组 assertIn/assertNotIn 钉的是
        # 「SET 里有展示列」+「恰好一条 UPDATE」+ 五个安全列的**点名排除**，钉不住列**集合**。
        # 评审者把视图改成
        # `save(update_fields=list(validated_data) + ['last_login', 'login_attempts',
        # 'password_changed_at'])` 之后本条仍 `Ran 1 / OK`
        # （tasks/w1/auth2-review-blindspot.log 末行 `BLINDSPOT_RESULT … failures=0`）——
        # 那三个都是安全/生命周期列，不在点名名单里，于是全行写的老毛病可以换个列名回来。
        # 下面把 SET 的列集合逐列钉死：本次请求只送 display_name ⇒ 只许写这一列。
        set_clause = sql.split(' set ', 1)[1].split(' where ', 1)[0]
        self.assertEqual(sorted(re.findall(r'"(\w+)" =', set_clause)),
                         ['display_name'], update_sql[0])
        # 两个字段一起送 ⇒ 列集合恰好这两列（多一列少一列都红）。
        with CaptureQueriesContext(connection) as both:
            resp = self.client.put(
                PROFILE_URL,
                {'display_name': 'Joseph 3', 'email': 'joseph3@example.com'},
                format='json',
            )
        self.assertEqual(resp.status_code, 200)
        both_updates = [
            q['sql'] for q in both.captured_queries
            if q['sql'].lstrip().upper().startswith('UPDATE')
        ]
        self.assertEqual(len(both_updates), 1, both_updates)
        both_set = (both_updates[0].lower().split(' set ', 1)[1]
                    .split(' where ', 1)[0])
        self.assertEqual(sorted(re.findall(r'"(\w+)" =', both_set)),
                         ['display_name', 'email'], both_updates[0])

    def test_profile_update_does_not_resurrect_concurrent_security_changes(self):
        """并发回归（A1 本体）：拿着陈旧内存 user 的 profile 写不许复活安全字段。

        钉的是视图收窄后那套「setattr + save(update_fields=...)」写形的语义：
        改期/停用先落库，随后的展示列写只碰展示列。换回全行 ``save()`` 时
        ``is_active``/``valid_until``/``must_change_password`` 会被陈旧值盖回去，
        这里三条断言一起红。
        """
        stale_user = User.objects.get(pk=self.plain.pk)
        past = timezone.now() - timedelta(days=1)
        User.objects.filter(pk=self.plain.pk).update(
            is_active=False, valid_until=past, must_change_password=True,
        )
        serializer = UserProfileSerializer(
            stale_user, data={'display_name': 'Joseph'}, partial=True,
        )
        serializer.is_valid(raise_exception=True)
        for attr, value in serializer.validated_data.items():
            setattr(stale_user, attr, value)
        stale_user.save(update_fields=list(serializer.validated_data))
        self.plain.refresh_from_db()
        self.assertFalse(self.plain.is_active)
        self.assertEqual(self.plain.valid_until, past)
        self.assertTrue(self.plain.must_change_password)

    def test_stale_request_user_put_keeps_concurrent_security_changes(self):
        """AUTH-2 复审 Item 2：端到端形状 —— `request.user` 陈旧时 profile PUT 也不许复活安全列。

        与上一条的分工：`test_profile_update_does_not_resurrect_concurrent_security_changes`
        跑的是**视图里那套写形**（本地陈旧实例 + setattr + 窄 `save`），不经 `PUT`、不经
        响应通路；本条把同一份陈旧实例交给 `force_authenticate`（本模块 setUp 既有的用法），
        请求真走 `UserProfileView.put`，钉的是「视图写的就是 request.user 手里那份陈旧对象」
        这个端到端前提 —— 换回 `serializer.save()`（ModelSerializer.update 末尾是不带
        update_fields 的全行写）时这里三条安全列断言一起红。

        **能复现什么**：一个已经陈旧的 `request.user`。`User.objects.get()` 先把行读进内存，
        随后 queryset `.update()` 落管理员那次写 —— 它不碰那个 Python 对象，快照因此保持陈旧，
        之后的 PUT 才发生。这与「认证类把行读进内存」和「视图写回」之间两个连接交错一次
        在语义上等价。
        **不能复现什么**：一个真在那两次 SQL 之间提交的并发 socket。`TestCase` 把用例包在
        外层原子块里、SQLite 又是单连接，别的连接看不见本事务、本事务也排不出两个连接的
        交错。所以本条钉的是**窄写这道防御**（SET 里只有展示列 ⇒ 复活不了任何安全列），
        不是「并发调度本身被挡住了」。
        """
        stale_user = User.objects.get(pk=self.plain.pk)
        past = timezone.now() - timedelta(days=1)
        self.client.force_authenticate(user=stale_user)
        User.objects.filter(pk=self.plain.pk).update(
            is_active=False, valid_until=past, must_change_password=True,
        )
        # 前提自证：管理员那次写没碰到内存快照，快照确实是陈旧的（否则本条空转）。
        self.assertTrue(stale_user.is_active, '陈旧前提不成立：queryset.update 刷到了实例')
        resp = self.client.put(PROFILE_URL, {'display_name': 'Joseph'}, format='json')
        self.assertEqual(resp.status_code, status.HTTP_200_OK, resp.data)
        self.plain.refresh_from_db()
        # 该写的照写：展示列必须落库，否则「窄写」会退化成「什么都不写」。
        self.assertEqual(self.plain.display_name, 'Joseph')
        # 不该碰的一律不许复活。
        self.assertFalse(self.plain.is_active,
                         '陈旧 request.user 的全行写会把管理员的停用盖回 is_active=True')
        self.assertEqual(self.plain.valid_until, past,
                         '同上：valid_until 被盖回 None（过期账号变回不限期）')
        self.assertTrue(self.plain.must_change_password,
                        '同上：强制改密标记不许被 profile 写盖掉')

    def test_get_still_returns_role_for_frontend_menus(self):
        """Response contract unchanged: the SPA re-fetches profile on refresh
        to rebuild role-dependent admin menus (``router/index.ts``)."""
        resp = self.client.get(PROFILE_URL)
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.assertEqual(resp.data['role'], 'user')
        for field in ('id', 'username', 'email', 'display_name', 'role',
                      'is_active', 'date_joined', 'last_login'):
            self.assertIn(field, resp.data)


class ProfileConcreteFieldGuardTests(TestCase):
    """规格复审 Finding 3：``update_fields`` 只接受**具体模型列**。

    ``save(update_fields=list(serializer.validated_data))`` 今天的两个键恰好都是列，
    但这层「键名 == 列名」的前提没有判据：Django 6.0.9 的 ``Model.save`` 拿
    ``_meta._non_pk_concrete_field_names`` 比对 ``update_fields``，多出来的键直接
    ``raise ValueError`` ⇒ 将来只要有人给 ``UserProfileSerializer`` 加一个可写的
    非具体字段（注解 / property / write-only 方法字段），自服务 profile 整条路由
    就从「写两列」变成 HTTP 500。
    视图现在用 ``_concrete_update_fields`` 把非具体键挡在 ``update_fields`` 之外，
    并对被挡掉的键记 WARNING（不静默丢）。本类钉这两件事。
    同文件 ``UserSettingsView.put`` 是同一个写形（同一条前提），修在那边属于另一次改动。
    """

    def setUp(self):
        # 本类只走 force_authenticate，用不上口令 ⇒ 刻意不给 create_user 传 password
        # （少一处凭据字面量，也少一条「测试口令像真口令」的误读）。
        self.plain = User.objects.create_user(
            username='guard-joe', role='user', display_name='Joe',
        )
        self.client = APIClient()
        self.client.force_authenticate(user=self.plain)

    def _put_with_non_concrete_field(self):
        """演一次「将来给序列化器加了个非具体可写字段」的 profile PUT。

        patch 的是消费模块的绑定 ``apps.accounts.views.UserProfileSerializer``
        （视图 ``from .serializers import`` 建的是独立绑定，patch 序列化器模块不生效 ——
        lessons R6③）。字段做成 ``write_only``：否则响应序列化 ``serializer.data``
        会去读那个根本不存在的属性，红的就不是写形而是载荷了。
        """
        class GhostProfileSerializer(UserProfileSerializer):
            ghost = serializers.CharField(required=False, write_only=True)

            # DRF 要求显式声明的字段必须出现在 Meta.fields 里，否则序列化器构造期就
            # AssertionError（500 的来源会变成「测试自己的声明写错了」，不是 Finding 3）。
            class Meta(UserProfileSerializer.Meta):
                fields = UserProfileSerializer.Meta.fields + ['ghost']

        original = accounts_views.UserProfileSerializer
        accounts_views.UserProfileSerializer = GhostProfileSerializer
        self.addCleanup(setattr, accounts_views, 'UserProfileSerializer', original)
        with CaptureQueriesContext(connection) as queries:
            resp = self.client.put(
                PROFILE_URL,
                {'display_name': 'Ghosted', 'ghost': 'never-a-column'},
                format='json',
            )
        return resp, queries

    def test_helper_keeps_only_columns_the_table_has(self):
        """``display_name`` 是列、``settings`` 是反向关系、``ghost`` 根本不存在。"""
        kept = accounts_views._concrete_update_fields(
            self.plain,
            {'display_name': 'A', 'settings': 'B', 'ghost': 'C'},
        )
        self.assertEqual(kept, ['display_name'])

    def test_put_with_non_concrete_writable_field_does_not_500(self):
        """加了非具体可写字段之后，profile PUT 仍 200，且 UPDATE 仍只写那一列。"""
        resp, queries = self._put_with_non_concrete_field()
        self.assertEqual(resp.status_code, status.HTTP_200_OK, resp.data)
        updates = [
            q['sql'] for q in queries.captured_queries
            if q['sql'].lstrip().upper().startswith('UPDATE')
        ]
        self.assertEqual(len(updates), 1, updates)
        set_clause = (updates[0].lower().split(' set ', 1)[1]
                      .split(' where ', 1)[0])
        self.assertEqual(sorted(re.findall(r'"(\w+)" =', set_clause)),
                         ['display_name'], updates[0])
        self.plain.refresh_from_db()
        self.assertEqual(self.plain.display_name, 'Ghosted')

    def test_filtered_non_concrete_field_is_logged_not_dropped_silently(self):
        """被过滤掉的键必须留一行 WARNING —— 否则将来的人只看到「它从来没落库」。"""
        with self.assertLogs('apps.accounts.views', level='WARNING') as logs:
            resp, _ = self._put_with_non_concrete_field()
        self.assertEqual(resp.status_code, status.HTTP_200_OK, resp.data)
        self.assertTrue(any('ghost' in line for line in logs.output), logs.output)

    def test_real_profile_serializer_writable_keys_are_all_columns(self):
        """AUTH-2 复审 Item 1：绊线要挂在**真**序列化器上，不能只挂注入的 Ghost 形状。

        `_concrete_update_fields` 存在的全部理由是「将来的可写字段可能不是模型列」，
        可今天它只被上面注入的 `GhostProfileSerializer` 演到，列集合那条判据也只送
        `display_name`/`email`。往真 `UserProfileSerializer` 上加一个非具体的可写字段，
        仓里每一份**已提交**的用例都照样绿：视图把那个键过滤掉、只记一行 WARNING，
        值从此不落库。本条就是补上的那根绊线 —— 加字段的当场红。

        口径取 `field.source` 而不是 `field.field_name`：视图喂给 helper 的是
        `serializer.validated_data` 的键，而 DRF 的 `to_internal_value()` 用
        `set_value(ret, field.source_attrs, value)` 落键 ⇒ 键是 source（默认同字段名，
        今天两个可写字段都走默认）。按字段名判会让 `full_name = CharField(source=
        'display_name')` 这种**真能落库**的写法假红，故不走字段名。
        带点的 source 另钉一条：那样会落成一个嵌套 dict，视图那边
        `setattr(request.user, 顶层键, dict)`，列口径根本救不回来。
        """
        columns = {
            name
            for field in User._meta.concrete_fields
            if not field.primary_key
            # 两个口径都收（FK 的 user / user_id），与 helper、与 Django 自己的
            # `f.name in update_fields or f.attname in update_fields` 一致。
            # `User` 上没有外键 ⇒ 今天这两维重合，attname 那一维由
            # `test_helper_keeps_only_columns_the_table_has` 与 helper 本体负责。
            for name in (field.name, field.attname)
        }
        writable = [
            field for field in UserProfileSerializer().fields.values()
            if not field.read_only
        ]
        keys = {field.source for field in writable}
        # 前提自证（lessons R2⑥ 同一形状）：若哪天全部字段都 read_only，空集恒为子集，
        # 本条就成了恒真判据。今天可写的恰好是 email / display_name 两个展示列。
        self.assertTrue(keys, '真序列化器一个可写字段都没有 ⇒ 本条判据会空转')
        self.assertEqual(
            [f.field_name for f in writable if '.' in f.source], [],
            '带点的 source 会让 validated_data 落成一个 dict，视图按顶层键 setattr 救不回')
        self.assertEqual(
            sorted(keys - columns), [],
            f'这些可写字段的键在 accounts_user 里没有对应的列，视图会静默过滤掉：'
            f'{sorted(keys - columns)} ⊄ 具体非主键列')
        # 同一条判据再过一遍 helper 本体：两边口径不许漂（喂进去的键必须一个都不被过滤）。
        self.assertEqual(
            accounts_views._concrete_update_fields(User(), {k: None for k in keys}),
            list(keys), 'helper 与本条的列口径不一致：有一边在说谎')


class AdminRoleManagementStillWorksTests(TestCase):
    """Over-fix guard: locking down the profile endpoint must not lock out
    the admin-facing user management CRUD, which shares ``UserSerializer``."""

    def setUp(self):
        self.admin = User.objects.create_user(
            username='admin', password='strong-pass-123', role='administrator',
        )
        self.target = User.objects.create_user(
            username='victim', password='strong-pass-123', role='administrator',
        )
        self.client = APIClient()
        self.client.force_authenticate(user=self.admin)

    def test_admin_can_still_change_another_users_role(self):
        resp = self.client.put(
            f'/api/v1/auth/users/{self.target.id}/',
            {'role': 'user'}, format='json',
        )
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.target.refresh_from_db()
        self.assertEqual(self.target.role, 'user')

    def test_admin_can_still_toggle_is_active(self):
        resp = self.client.put(
            f'/api/v1/auth/users/{self.target.id}/',
            {'is_active': False}, format='json',
        )
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        self.target.refresh_from_db()
        self.assertFalse(self.target.is_active)
