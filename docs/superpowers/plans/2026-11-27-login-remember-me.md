# 登录「记住我 30 天 + 记住用户名」Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 登录页新增「记住我（30 天内免登录）」勾选项：勾选后后端签发 30 天 refresh，轮换后仍保持 30 天；登录成功记住用户名，下次打开预填；不存密码。

**Architecture:** 后端在 `apps/accounts/tokens.py` 统一签发「带 `remember` claim 的 30 天 refresh」，并在 `OutstandingToken` 落库时同步 30 天到期；`/auth/refresh/` 换用自定义 serializer，在 SimpleJWT rotation 之后把新 refresh 续回 30 天并同步落库。前端只把 `remember` 布尔透传给登录接口，用户名（非敏感）存 localStorage 并在勾选登录成功后写入、未勾选登录成功后清除。

**Tech Stack:** Django 6 + DRF + djangorestframework-simplejwt 5.5.1（`ROTATE_REFRESH_TOKENS=True` / `BLACKLIST_AFTER_ROTATION=True` / `CHECK_REVOKE_TOKEN=True`）、Vue 3 + Pinia + Element Plus、Playwright、unittest（项目唯一后端 runner）。

**Spec:** 本计划即规格：来自 2026-11-27 用户拍板「做『记住我 30 天 + 记住用户名』，不存密码」及当日开源后台调研结论（长期令牌/会话，不落盘密码）。

## Global Constraints

- **不存密码**：本项目任何位置都不得持久化登录密码。
- **30 天只属于勾选**：未勾选保持现状 `REFRESH_TOKEN_LIFETIME=7d`，不得缩短或延长；勾选才是 30 天。
- **跨轮换保持**：SimpleJWT 轮换默认 `set_exp()` 回 7 天，必须由自定义 refresh serializer 续回 30 天，否则 30 分钟后静默降级。
- **落库一致**：`OutstandingToken.expires_at` 必须与 token 实际 `exp` 一致（登录与轮换两处都要同步），否则改密吊销会漏掉第 8–30 天的 remember token。
- **600 行闸**：`apps/accounts/views.py` 现 594 行，本批只许减不许增：`get_tokens_for_user` 从 `views.py` 移到 `apps/accounts/tokens.py`；新后端测试单独放 `apps/accounts/tests_remember_me.py`，不往 530 行的 `tests.py` 里塞。
- **双主题**：登录页新增控件只用主题变量（`var(--text-2)` 等），light/night 都可读。
- **测试分层**（`docs/reference/testing-gates.md`）：新增行为进 T1 后端契约；浏览器只留一条接线证明进 T3（登录页勾选→预填）；不为 localStorage 存取单独造 T2。
- **门禁**：本批改了 `frontend/src/stores/auth.ts`（全局清单）⇒ affected 会升级全量；功能收口按全量档（`scripts/e2e_pool.mjs --slots=4` + 后端 13 个 app 标签）执行。
- **Git**：在 `.worktrees/login-remember-me` 的 `feat/login-remember-me` 分支开发；任务逐个提交；收口本地 `--ff-only` 合入 master，**不 push**。
- **禁区**：不碰 `Data/` 内容、不碰主工作树里他人未提交的 e2e 池改动（`docs/reference/testing-gates.md`、`frontend/e2e/helpers/pool-core.mjs` 等）。
- **e2e 一条命令只跑一档**；跑前查端口空闲，跑后看末尾汇总与 `RESULT:` 行。

## File Structure

| 文件 | 责任 | 动作 |
|---|---|---|
| `apps/accounts/tokens.py` | 登录 token 签发 + 吊销的唯一入口 | 新增 `REMEMBER_CLAIM`/`REMEMBER_REFRESH_LIFETIME`/`get_tokens_for_user`（从 views.py 迁入并扩展）+ OutstandingToken 同步 |
| `apps/accounts/views.py` | 登录视图 | 删本地 `get_tokens_for_user`，改 import；LoginView 传 `remember` |
| `apps/accounts/serializers.py` | 登录/刷新序列化 | `LoginSerializer` 加 `remember`；新增 `RememberAwareTokenRefreshSerializer` |
| `apps/accounts/urls.py` | 路由 | `/auth/refresh/` 的 `as_view(serializer_class=...)` 换成自定义 serializer |
| `apps/accounts/tests_remember_me.py` | T1 判据 | 新建：登录 7d/30d、claim、OutstandingToken、轮换保持/不保持 |
| `frontend/src/api/auth.ts` | 登录 API | `login()` 接收并透传 `remember` |
| `frontend/src/stores/auth.ts` | 登录 store | `login()` 签名加 `remember = false` 并透传 |
| `frontend/src/pages/auth/LoginPage.vue` | 登录页 | 复选框、用户名预填、成功后被记住/清除 |
| `frontend/e2e/auth/auth.spec.ts` | T3 接线证明 | 新增 2 条 @p1：勾选→退出后预填；未勾选→不预填 |
| `docs/intro/.vitepress/theme/components/LoginMock.vue` | 介绍书登录页复刻 | 增加「记住我」控件（演示态） |
| `docs/intro/guide/02-quickstart.md` | 介绍书第 2 步 | 写明 30 天免登录与取消勾选的含义 |
| `docs/tasks/todo.md` | 任务台账 | 收口时追加任务条目、门禁记录、Review |

---

### Task 0: 隔离工作树与依赖链接

**Files:** 无代码改动

**Interfaces:**
- Consumes: 本计划文件
- Produces: 工作树 `.worktrees/login-remember-me`（分支 `feat/login-remember-me`），`frontend/node_modules` 与 `Data` 指向主工作树的只读链接

- [ ] **Step 1: 从当前 master 建工作树**

```bash
cd "C:/Users/Administrator/Desktop/DataPrase/LQ-DataPrase"
git worktree add .worktrees/login-remember-me -b feat/login-remember-me
```

- [ ] **Step 2: 链接依赖与样例（不复制、不修改真实数据）**

```bash
cd "C:/Users/Administrator/Desktop/DataPrase/LQ-DataPrase"
ln -s "$(pwd)/frontend/node_modules" .worktrees/login-remember-me/frontend/node_modules
ln -s "$(pwd)/Data" .worktrees/login-remember-me/Data
```

- [ ] **Step 3: 把本计划复制进工作树**

```bash
cd "C:/Users/Administrator/Desktop/DataPrase/LQ-DataPrase"
mkdir -p .worktrees/login-remember-me/docs/superpowers/plans
cp docs/superpowers/plans/2026-11-27-login-remember-me.md \
   .worktrees/login-remember-me/docs/superpowers/plans/
```

- [ ] **Step 4: 验证**

Run: `git worktree list` 且 `ls -ld .worktrees/login-remember-me/frontend/node_modules .worktrees/login-remember-me/Data`
Expected: 工作树登记在册；两个路径都是 `lrwxrwxrwx` 指向主工作树。

---

### Task 1: 登录按「记住我」签发 30 天 refresh（T1）

**Files:**
- Create: `apps/accounts/tests_remember_me.py`
- Modify: `apps/accounts/tokens.py`
- Modify: `apps/accounts/views.py:35,62-67,220`
- Modify: `apps/accounts/serializers.py:98-100`

**Interfaces:**
- Consumes: 无
- Produces:
  - `apps/accounts/tokens.py::REMEMBER_CLAIM: str = 'remember'`
  - `apps/accounts/tokens.py::REMEMBER_REFRESH_LIFETIME: timedelta = timedelta(days=30)`
  - `apps/accounts/tokens.py::get_tokens_for_user(user, *, remember: bool = False) -> dict[str, str]`（返回 `{'refresh': str, 'access': str}`）
  - `LoginSerializer` 新增字段 `remember: bool`（缺省 `False`）

- [ ] **Step 1: 写失败测试**

新建 `apps/accounts/tests_remember_me.py`：

```python
"""「记住我」：登录签发 30 天 refresh，且落库到期时间同步。"""

from django.test import TestCase
from django.urls import reverse
from django.utils import timezone
from rest_framework import status
from rest_framework_simplejwt.token_blacklist.models import OutstandingToken
from rest_framework_simplejwt.tokens import RefreshToken

from apps.accounts.models import User

DAY = 24 * 60 * 60
DEFAULT_DAYS = 7
REMEMBER_DAYS = 30


def lifetime_seconds(raw_token):
    payload = RefreshToken(raw_token).payload
    return payload['exp'] - payload['iat']


class RememberMeLoginTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(
            username='carol', password='strong-pass-123'
        )
        self.url = reverse('login')
        self.payload = {'username': 'carol', 'password': 'strong-pass-123'}

    def test_login_without_remember_keeps_default_lifetime(self):
        resp = self.client.post(self.url, self.payload, format='json')
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        token = RefreshToken(resp.data['refresh'])
        self.assertNotIn('remember', token.payload)
        self.assertAlmostEqual(
            lifetime_seconds(resp.data['refresh']), DEFAULT_DAYS * DAY, delta=5
        )

    def test_login_with_remember_extends_to_30_days(self):
        resp = self.client.post(
            self.url, {**self.payload, 'remember': True}, format='json'
        )
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        token = RefreshToken(resp.data['refresh'])
        self.assertIs(token.payload['remember'], True)
        self.assertAlmostEqual(
            lifetime_seconds(resp.data['refresh']), REMEMBER_DAYS * DAY, delta=5
        )
        row = OutstandingToken.objects.get(jti=token.payload['jti'])
        self.assertAlmostEqual(
            (row.expires_at - timezone.now()).total_seconds(),
            REMEMBER_DAYS * DAY,
            delta=60,
        )
```

- [ ] **Step 2: 跑测试确认红**

Run（工作树根目录，解释器用主工作树的 venv）：

```bash
cd "C:/Users/Administrator/Desktop/DataPrase/LQ-DataPrase/.worktrees/login-remember-me"
"C:/Users/Administrator/Desktop/DataPrase/LQ-DataPrase/.venv/Scripts/python.exe" \
  manage.py test apps.accounts.tests_remember_me -v 2 2>&1 | tail -20
```

Expected: `FAIL` —— `RememberMeLoginTests.test_login_with_remember_extends_to_30_days` 失败（`remember` 字段被忽略，期限是 7 天 / 无 claim）。

- [ ] **Step 3: 实现 token 签发**

把 `apps/accounts/views.py:62-67` 的 `get_tokens_for_user` **整段删除**，迁到 `apps/accounts/tokens.py`（文件头 docstring 改为同时覆盖签发与吊销），并加入常量与同步逻辑。`tokens.py` 完成后为：

```python
"""JWT issuance and refresh-token revocation helpers.

``CHECK_REVOKE_TOKEN`` already makes every access/refresh token issued before
a password change fail authentication. Blacklisting the outstanding rows as
well makes ``/auth/refresh/`` itself return 401 instead of minting an access
token that the API will reject.
"""

from datetime import timedelta

from django.utils import timezone
from rest_framework_simplejwt.token_blacklist.models import (
    BlacklistedToken,
    OutstandingToken,
)
from rest_framework_simplejwt.tokens import RefreshToken
from rest_framework_simplejwt.utils import datetime_from_epoch

REMEMBER_CLAIM = 'remember'
REMEMBER_REFRESH_LIFETIME = timedelta(days=30)


def get_tokens_for_user(user, *, remember=False):
    refresh = RefreshToken.for_user(user)
    if remember:
        refresh[REMEMBER_CLAIM] = True
        refresh.set_exp(lifetime=REMEMBER_REFRESH_LIFETIME)
        # for_user() 已按默认 7 天写过 OutstandingToken.expires_at；不同步的话，
        # 改密吊销会漏掉第 8–30 天的 remember token。
        OutstandingToken.objects.filter(jti=refresh.payload['jti']).update(
            token=str(refresh),
            expires_at=datetime_from_epoch(refresh.payload['exp']),
        )
    return {
        'refresh': str(refresh),
        'access': str(refresh.access_token),
    }


def revoke_refresh_tokens(user):
    tokens = OutstandingToken.objects.filter(
        user=user, expires_at__gt=timezone.now()
    )
    for token in tokens:
        BlacklistedToken.objects.get_or_create(token=token)
```

`apps/accounts/views.py` 的 import 改为：

```python
from .tokens import get_tokens_for_user, revoke_refresh_tokens
```

- [ ] **Step 4: 登录视图透传 remember**

`apps/accounts/serializers.py` 的 `LoginSerializer`（现 98-100 行）改为：

```python
class LoginSerializer(serializers.Serializer):
    username = serializers.CharField()
    password = serializers.CharField()
    remember = serializers.BooleanField(required=False, default=False)
```

`apps/accounts/views.py` 登录成功段（现 `tokens = get_tokens_for_user(user)` 那一行）改为两行：

```python
        remember = serializer.validated_data.get('remember', False)
        tokens = get_tokens_for_user(user, remember=remember)
```

- [ ] **Step 5: 跑测试确认绿 + 行数闸**

Run: 同 Step 2 的命令。
Expected: `Ran 2 tests … OK`。

Run: `wc -l apps/accounts/views.py`（工作树内）。
Expected: ≤ 594（只减不增；应在 589 左右）。

- [ ] **Step 6: 提交**

```bash
cd "C:/Users/Administrator/Desktop/DataPrase/LQ-DataPrase/.worktrees/login-remember-me"
git add apps/accounts/tokens.py apps/accounts/views.py apps/accounts/serializers.py \
        apps/accounts/tests_remember_me.py docs/superpowers/plans/2026-11-27-login-remember-me.md
git commit -m "feat(auth): issue 30-day refresh when remember-me is checked"
```

---

### Task 2: refresh 轮换保留 30 天（T1）

**Files:**
- Modify: `apps/accounts/serializers.py`（新增 serializer）
- Modify: `apps/accounts/urls.py:3,24`
- Test: `apps/accounts/tests_remember_me.py`（追加 `RememberMeRefreshTests`）

**Interfaces:**
- Consumes: Task 1 的 `REMEMBER_CLAIM` / `REMEMBER_REFRESH_LIFETIME` / `get_tokens_for_user`
- Produces: `apps/accounts/serializers.py::RememberAwareTokenRefreshSerializer`（`TokenRefreshSerializer` 子类），供 `/auth/refresh/` 使用

- [ ] **Step 1: 写失败测试**

在 `apps/accounts/tests_remember_me.py` 末尾追加：

```python
class RememberMeRefreshTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(
            username='dave', password='strong-pass-123'
        )
        self.login_url = reverse('login')
        self.refresh_url = reverse('token-refresh')

    def _login(self, remember):
        body = {'username': 'dave', 'password': 'strong-pass-123'}
        if remember:
            body['remember'] = True
        return self.client.post(self.login_url, body, format='json')

    def test_rotation_preserves_remember_claim_and_30_day_lifetime(self):
        login = self._login(remember=True)
        resp = self.client.post(
            self.refresh_url, {'refresh': login.data['refresh']}, format='json'
        )
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        rotated = RefreshToken(resp.data['refresh'])
        self.assertIs(rotated.payload['remember'], True)
        self.assertAlmostEqual(
            lifetime_seconds(resp.data['refresh']), REMEMBER_DAYS * DAY, delta=5
        )
        row = OutstandingToken.objects.get(jti=rotated.payload['jti'])
        self.assertAlmostEqual(
            (row.expires_at - timezone.now()).total_seconds(),
            REMEMBER_DAYS * DAY,
            delta=60,
        )

    def test_rotation_without_remember_stays_default(self):
        login = self._login(remember=False)
        resp = self.client.post(
            self.refresh_url, {'refresh': login.data['refresh']}, format='json'
        )
        self.assertEqual(resp.status_code, status.HTTP_200_OK)
        rotated = RefreshToken(resp.data['refresh'])
        self.assertNotIn('remember', rotated.payload)
        self.assertAlmostEqual(
            lifetime_seconds(resp.data['refresh']), DEFAULT_DAYS * DAY, delta=5
        )
```

- [ ] **Step 2: 跑测试确认红**

Run（同 Task 1 Step 2 的 cwd 与解释器）：
`"C:/.../.venv/Scripts/python.exe" manage.py test apps.accounts.tests_remember_me -v 2 2>&1 | tail -25`
Expected: `test_rotation_preserves_remember_claim_and_30_day_lifetime` FAIL（轮换后是 7 天）。

- [ ] **Step 3: 实现自定义 refresh serializer**

`apps/accounts/serializers.py` 顶部加 import：

```python
from rest_framework_simplejwt.serializers import TokenRefreshSerializer
from rest_framework_simplejwt.token_blacklist.models import OutstandingToken
from rest_framework_simplejwt.tokens import RefreshToken
from rest_framework_simplejwt.utils import datetime_from_epoch

from .tokens import REMEMBER_CLAIM, REMEMBER_REFRESH_LIFETIME
```

文件末尾加：

```python
class RememberAwareTokenRefreshSerializer(TokenRefreshSerializer):
    """SimpleJWT 轮换会把 refresh 重置回默认 7 天；这里给 remember 会话续回 30 天。"""

    def validate(self, attrs):
        remember = RefreshToken(attrs['refresh']).payload.get(
            REMEMBER_CLAIM, False
        )
        data = super().validate(attrs)
        if remember and 'refresh' in data:
            rotated = RefreshToken(data['refresh'])
            rotated[REMEMBER_CLAIM] = True
            rotated.set_exp(lifetime=REMEMBER_REFRESH_LIFETIME)
            data['refresh'] = str(rotated)
            # super() 已按 7 天 outstand() 过，把落库到期时间同步成 30 天。
            OutstandingToken.objects.filter(jti=rotated.payload['jti']).update(
                token=data['refresh'],
                expires_at=datetime_from_epoch(rotated.payload['exp']),
            )
        return data
```

- [ ] **Step 4: 路由换用自定义 serializer**

`apps/accounts/urls.py`：

```python
from .serializers import RememberAwareTokenRefreshSerializer
```

并把 refresh 那一行改为：

```python
    path(
        'refresh/',
        TokenRefreshView.as_view(
            serializer_class=RememberAwareTokenRefreshSerializer
        ),
        name='token-refresh',
    ),
```

`TokenRefreshView` 是 `GenericAPIView`，`serializer_class` 是合法 initkwarg。

- [ ] **Step 5: 跑测试确认绿（含既有 auth 套件）**

Run: `"C:/.../.venv/Scripts/python.exe" manage.py test apps.accounts -v 2 2>&1 | tail -6`
Expected: 全绿（含既有 `JwtLoginTests` / `TokenRefreshTests` / 审计 / 语句形状测试）。特别确认 `test_login_path_statements` 仍 OK —— 本任务不新增登录路径 SQL。

- [ ] **Step 6: 提交**

```bash
git add apps/accounts/serializers.py apps/accounts/urls.py apps/accounts/tests_remember_me.py
git commit -m "feat(auth): keep 30-day lifetime across refresh rotation"
```

---

### Task 3: 登录页复选框 + 记住用户名 + 介绍书（T3）

**Files:**
- Modify: `frontend/src/api/auth.ts:140-142`
- Modify: `frontend/src/stores/auth.ts:46-55`
- Modify: `frontend/src/pages/auth/LoginPage.vue:26-50,73-98,117-119,200-218`
- Test: `frontend/e2e/auth/auth.spec.ts`（在 describe 内追加 2 条 @p1）
- Modify: `docs/intro/.vitepress/theme/components/LoginMock.vue`
- Modify: `docs/intro/guide/02-quickstart.md` §2

**Interfaces:**
- Consumes: Task 1/2 的后端 `remember` 请求字段
- Produces:
  - `authApi.login(username: string, password: string, remember = false)`
  - `useAuthStore().login(username: string, password: string, remember = false)`
  - localStorage key `remembered_username`（仅非敏感用户名）
  - 登录页 `data-testid="login-remember"`

- [ ] **Step 1: 写失败 e2e**

在 `frontend/e2e/auth/auth.spec.ts` 的 `test.describe` 内、最后一条 @p2 用例之后追加：

```ts
  test('@p1 勾选记住我：退出后用户名预填且保持勾选', async ({ page }) => {
    await page.goto('/login')
    const remember = page.getByTestId('login-remember')
    await page.getByPlaceholder('用户名').fill(ACCOUNTS.admin.username)
    await page.getByPlaceholder('密码').fill(ACCOUNTS.admin.password)
    await remember.click()
    await expect(remember.locator('input')).toBeChecked()
    await page.locator('button.login-button').click()
    await expect(page).toHaveURL(/\/dashboard/, { timeout: 15_000 })
    expect(
      await page.evaluate(() => localStorage.getItem('remembered_username')),
    ).toBe(ACCOUNTS.admin.username)
    await logout(page)
    await expect(page.getByPlaceholder('用户名')).toHaveValue(
      ACCOUNTS.admin.username,
    )
    await expect(page.getByTestId('login-remember').locator('input')).toBeChecked()
  })

  test('@p1 未勾选记住我：退出后不预填用户名', async ({ page }) => {
    await page.goto('/login')
    await expect(
      page.getByTestId('login-remember').locator('input'),
    ).not.toBeChecked()
    await page.getByPlaceholder('用户名').fill(ACCOUNTS.admin.username)
    await page.getByPlaceholder('密码').fill(ACCOUNTS.admin.password)
    await page.locator('button.login-button').click()
    await expect(page).toHaveURL(/\/dashboard/, { timeout: 15_000 })
    await logout(page)
    await expect(page.getByPlaceholder('用户名')).toHaveValue('')
    expect(
      await page.evaluate(() => localStorage.getItem('remembered_username')),
    ).toBeNull()
  })
```

- [ ] **Step 2: 构建后跑这两条确认红**

端口先查空闲（一条 bash 只跑一档）：

```bash
cd "C:/Users/Administrator/Desktop/DataPrase/LQ-DataPrase/.worktrees/login-remember-me/frontend"
netstat -ano | grep LISTENING | grep -E ':(21041|22041)\b' || echo PORTS_FREE
PYTHON_BIN="C:/Users/Administrator/Desktop/DataPrase/LQ-DataPrase/.venv/Scripts/python.exe" \
E2E_PORT=21041 E2E_FRONTEND_PORT=22041 \
npm run build
```

再跑（`--grep 记住我` 只选这两条）：

```bash
cd "C:/Users/Administrator/Desktop/DataPrase/LQ-DataPrase/.worktrees/login-remember-me/frontend"
PYTHON_BIN="C:/Users/Administrator/Desktop/DataPrase/LQ-DataPrase/.venv/Scripts/python.exe" \
E2E_PORT=21041 E2E_FRONTEND_PORT=22041 E2E_SKIP_BUILD=1 \
npx playwright test e2e/auth/auth.spec.ts --project=P1 --workers=1 --grep 记住我
```

Expected: `2 failed` —— `getByTestId('login-remember')` 找不到元素。

- [ ] **Step 3: API 与 store 透传 remember**

`frontend/src/api/auth.ts`：

```ts
  login(username: string, password: string, remember = false) {
    return api.post('/auth/login/', { username, password, remember })
  },
```

`frontend/src/stores/auth.ts`：

```ts
  async function login(username: string, password: string, remember = false) {
    resetUserSettingsCaches()
    const { data } = await authApi.login(username, password, remember)
```

- [ ] **Step 4: 登录页复选框与用户名记忆**

`frontend/src/pages/auth/LoginPage.vue`：

模板在密码 `el-form-item` 之后、提交按钮之前插入：

```html
          <el-form-item>
            <el-checkbox
              v-model="remember"
              data-testid="login-remember"
              class="remember-checkbox"
            >
              记住我（30 天内免登录）
            </el-checkbox>
          </el-form-item>
```

脚本 import 增加：

```ts
import { safeGetItem, safeRemoveItem, safeSetItem } from '../../utils/safeStorage'
```

在 `const form = reactive({...})` 之前加：

```ts
const REMEMBERED_USERNAME_KEY = 'remembered_username'
const rememberedUsername = safeGetItem(REMEMBERED_USERNAME_KEY)
```

`form` 的 `username` 初值改为：

```ts
  username:
    rememberedUsername ??
    (import.meta.env.DEV ? (import.meta.env.VITE_DEV_LOGIN_USER ?? '') : ''),
```

`form` 之后加：

```ts
const remember = ref(rememberedUsername !== null)
```

`handleLogin` 成功分支改为：

```ts
    await auth.login(form.username, form.password, remember.value)
    if (remember.value) {
      safeSetItem(REMEMBERED_USERNAME_KEY, form.username)
    } else {
      safeRemoveItem(REMEMBERED_USERNAME_KEY)
    }
    router.push('/dashboard')
```

样式区加（双主题用变量，不写死颜色）：

```css
:deep(.remember-checkbox .el-checkbox__label) {
  color: var(--text-2);
}
```

- [ ] **Step 5: 介绍书同步**

`docs/intro/.vitepress/theme/components/LoginMock.vue`：`script` 增 `const remember = ref(false)`；模板密码行之后加：

```html
      <div class="setrow" style="justify-content:flex-start">
        <label style="display:inline-flex;align-items:center;gap:8px;color:var(--text-2);font-size:12px">
          <input v-model="remember" type="checkbox">
          记住我（30 天内免登录）
        </label>
      </div>
```

`docs/intro/guide/02-quickstart.md` §2 把原第 3 条改为第 4 条，并插入：

```md
3. 勾选「记住我（30 天内免登录）」后，登录成功会记住用户名并在 30 天内免登录；取消勾选会在下次成功登录时清除已记住的用户名。
```

- [ ] **Step 6: 跑绿（构建 + 定向 e2e + 静态门禁）**

```bash
cd "C:/Users/Administrator/Desktop/DataPrase/LQ-DataPrase/.worktrees/login-remember-me/frontend"
npx vitest run
npm run lint:e2e
PYTHON_BIN="C:/Users/Administrator/Desktop/DataPrase/LQ-DataPrase/.venv/Scripts/python.exe" \
E2E_PORT=21041 E2E_FRONTEND_PORT=22041 \
npm run build
```

再跑 Step 2 的 Playwright 命令。
Expected: `2 passed`（`2 passed (Xs)`），末尾无 failed/skipped。

Run（仓库根目录）：`node scripts/intro/check.mjs`
Expected: PASS。

- [ ] **Step 7: 提交**

```bash
git add frontend/src/api/auth.ts frontend/src/stores/auth.ts \
        frontend/src/pages/auth/LoginPage.vue frontend/e2e/auth/auth.spec.ts \
        docs/intro/.vitepress/theme/components/LoginMock.vue docs/intro/guide/02-quickstart.md
git commit -m "feat(auth): remember username and 30-day session on login page"
```

---

### Task 4: 门禁收口 + 本地合入

**Files:**
- Modify: `docs/tasks/todo.md`（追加任务条目与门禁记录）

**Interfaces:**
- Consumes: Task 1–3 的全部提交
- Produces: 全量档结论行、todo 台账、本地 master 上的 FF 合并（不 push）

- [ ] **Step 1: affected 门禁（改动命中 stores ⇒ 应升级全量）**

```bash
cd "C:/Users/Administrator/Desktop/DataPrase/LQ-DataPrase/.worktrees/login-remember-me/frontend"
npm run test:e2e:affected 2>&1 | tail -30
```

Expected / 判读：按末行 `RESULT:` 判，不取 `$?`。若打印全量档或 `RESULT: PASS` 记录该行；出现红先按 `docs/reference/testing-gates.md` 分诊（拒连整档红 = 服务器问题，不是产品回归）。

- [ ] **Step 2: 后端全量（13 个 app 标签）**

```bash
cd "C:/Users/Administrator/Desktop/DataPrase/LQ-DataPrase/.worktrees/login-remember-me"
"C:/Users/Administrator/Desktop/DataPrase/LQ-DataPrase/.venv/Scripts/python.exe" \
  manage.py test test.backend apps.accounts apps.analysis apps.batch_report \
  apps.buyoff apps.common apps.dashboard apps.datafiles apps.export apps.gage \
  apps.jobs apps.sftp apps.weight 2>&1 | tail -6
```

Expected: `Ran <N> tests … OK`（N ≈ 2800+；`FAILED` 时按既有 flake/环境分诊，不得默认为本批回归）。

- [ ] **Step 3: e2e 全量池**

```bash
cd "C:/Users/Administrator/Desktop/DataPrase/LQ-DataPrase/.worktrees/login-remember-me"
PYTHON_BIN="C:/Users/Administrator/Desktop/DataPrase/LQ-DataPrase/.venv/Scripts/python.exe" \
node scripts/e2e_pool.mjs --slots=4 2>&1 | tail -40
```

Expected / 判读：取末尾 `RESULT:` 与池自判 `verdict`；`VOID (infra)` 只重跑、不判退化。跑完释放端口。

- [ ] **Step 4: 台账与提交**

在 `docs/tasks/todo.md` 末尾追加（数字按实跑填，不抄示例）：

```md
# 任务：登录「记住我 30 天 + 记住用户名」（2026-11-27）

用户拍板：做「记住我 30 天 + 记住用户名」，不存密码。
计划：`docs/superpowers/plans/2026-11-27-login-remember-me.md`。

## 已定口径
- 勾选：refresh 30 天（轮换保持）+ 登录成功记住用户名；未勾选：维持 7 天并清除已记用户名。
- 首次进入默认不勾选；存在已记用户名时预填并勾选。密码不落盘。

## 验收（testing-gates 选档）
| 项 | 判据 | 位置 |
|---|---|---|
| 登录 7d/30d + claim + OutstandingToken | T1 4 例 | `apps/accounts/tests_remember_me.py` |
| 轮换保持/不保持 30 天 | T1（同上） | 同上 |
| 登录页勾选→预填/未勾选→清除 | T3 2 例 | `frontend/e2e/auth/auth.spec.ts` |
| 介绍书同步 | `node scripts/intro/check.mjs` PASS | `docs/intro` |

## 门禁记录
| 档 | 命令 | 实测判据行 |
|---|---|---|
| T1 定向 | `manage.py test apps.accounts.tests_remember_me` | `<填实跑>` |
| T2 / 行数闸 / lint / build | `npx vitest run` / `npm run lint:e2e` / `npm run build` | `<填实跑>` |
| T3 定向 | `npx playwright test e2e/auth/auth.spec.ts --project=P1 --grep 记住我` | `<填实跑>` |
| affected | `npm run test:e2e:affected` | `<填实跑，取 RESULT:>` |
| 后端全量 | `manage.py test test.backend apps.<13 目录>` | `<填实跑>` |
| e2e 全量 | `node scripts/e2e_pool.mjs --slots=4` | `<填实跑，取 verdict / RESULT:>` |

## Review
- 30 天只在勾选时生效；轮换后由 `RememberAwareTokenRefreshSerializer` 续回，登录与轮换两处都同步 `OutstandingToken.expires_at`。
- 未存密码；localStorage 只存 `remembered_username`。
- 遗留：`<没有就写「无」>`。
```

```bash
git add docs/tasks/todo.md
git commit -m "docs(tasks): record remember-me login batch and gate results"
```

- [ ] **Step 5: 本地 FF 合入 master（不 push）**

```bash
cd "C:/Users/Administrator/Desktop/DataPrase/LQ-DataPrase"
git merge --ff-only feat/login-remember-me
git log --oneline -4
git status --porcelain | head
```

Expected: FF 成功；主工作树只保留任务开始前就存在的他人未提交改动（e2e 池相关），本批文件全部已在 master。
若因未提交改动重叠被拒：把该文件路径报给用户，**不要** stash/丢弃他人改动。

- [ ] **Step 6: 清理工作树（保留分支与否按用户习惯）**

```bash
cd "C:/Users/Administrator/Desktop/DataPrase/LQ-DataPrase"
git worktree remove .worktrees/login-remember-me
```

Expected: 工作树移除；主工作树 `Data/` 与 `frontend/node_modules` 原样保留（只删了链接，不碰目标）。**禁止** `git clean -fdx`。

---

## Self-Review

**1. Spec coverage**
- 「勾选 → 30 天」→ Task 1。
- 「轮换后仍 30 天」→ Task 2。
- 「记住用户名 → 预填」→ Task 3（LoginPage + e2e）。
- 「未勾选 → 保持 7 天、清除用户名」→ Task 1（默认 7d）+ Task 3（else 分支）。
- 「不存密码」→ 全程无密码持久化；只写 `remembered_username`。
- 「介绍书同步」→ Task 3 Step 5。
- 「门禁/合入」→ Task 4。

**2. Placeholder scan**
- 计划无 TBD/TODO；Task 4 表格中的 `<填实跑>` 是执行时记录位，不是实现占位。
- 所有代码步骤给了完整可粘贴代码，没有「类似 Task N」。

**3. Type consistency**
- `remember` 全链同名：serializer 字段 → `get_tokens_for_user(remember=)` → API body → store 参数 → 页面 ref。
- claim 名唯一：`REMEMBER_CLAIM = 'remember'`；前端不读 claim，只依赖后端契约。
- localStorage key 唯一：`remembered_username`，LoginPage 与 e2e 完全一致。
- `RememberAwareTokenRefreshSerializer` 在 urls.py 的 import 与 serializers.py 定义同名。

