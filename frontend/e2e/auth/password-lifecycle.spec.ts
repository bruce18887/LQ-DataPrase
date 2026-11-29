import { test, expect } from '@playwright/test'

import { ACCOUNTS } from '../fixtures/test-data'
import { uiLogin } from '../helpers/auth'

/**
 * 强制改密的端到端接线（spec 2026-11-28 §3.8）：
 * 管理员 API 建普通账号（后端默认 must_change_password=True）→ 该账号登录 →
 * 落强制页 → 深链 /dashboard 也被弹回 → 改密 → 登录页提示 → 新密码可登录。
 *
 * 账号自建自删，不碰种子账号（admin/user 是共享 storageState 的持有者）。
 * `@p1` 标签是必须的：P1 项目按标题 grep `/@p1/` 选例。
 */
test.describe('密码生命周期', { tag: ['@auth'] }, () => {
  test.use({ storageState: { cookies: [], origins: [] } })

  test('@p1 首登账号被强制改密，改密后旧会话作废、新密码可登录', async ({ browser }) => {
    const username = `e2e_pwd_lifecycle_${Date.now()}`
    const initialPassword = 'e2eInitial-12345'
    const newPassword = 'e2eChanged-67890'

    const adminCtx = await browser.newContext({
      storageState: { cookies: [], origins: [] },
    })
    let userId: number | null = null
    try {
      const login = await adminCtx.request.post('/api/v1/auth/login/', {
        data: { username: 'admin', password: 'admin123' },
      })
      expect(login.ok(), '种子 admin 登录失败，无法建临时账号').toBe(true)
      const headers = { Authorization: `Bearer ${(await login.json()).token}` }

      const created = await adminCtx.request.post('/api/v1/auth/users/', {
        headers,
        data: { username, password: initialPassword, role: 'user' },
      })
      expect(created.ok(), `临时账号创建失败：${await created.text()}`).toBe(true)
      userId = (await created.json()).id

      const userCtx = await browser.newContext({
        storageState: { cookies: [], origins: [] },
      })
      const userPage = await userCtx.newPage()
      // /auth/settings/ 的请求计数必须在**任何 goto 之前**装上（R2⑤：监听器晚于
      // 页面加载就漏计）。判据：强制改密会话不得请求它 —— 那条端点会被后端 gate
      // 403，守卫必须跳过 ensureChartRenderer。
      const settingsRequests: number[] = []
      userPage.on('request', (request) => {
        if (request.url().includes('/api/v1/auth/settings/')) {
          settingsRequests.push(Date.now())
        }
      })
      try {
        // 1) 登录成功不落 dashboard：LoginPage 看到 profile 的 flag 直接 replace 强制页。
        await uiLogin(userPage, username, initialPassword)
        await expect(userPage).toHaveURL(/\/force-password-change/, { timeout: 15_000 })
        await expect(userPage.getByTestId('force-password-page')).toBeVisible()
        await expect(userPage.getByTestId('force-old-password')).toBeVisible()
        // 强制页必须有退路：不想现在改密的账号至少能退出，不用靠关窗口。
        // 这里只断言入口存在且可被读屏识别（aria 名 = 可见文案），**不点它** ——
        // 这条用例的主流程是改密，点退出会把后面几步全打断。
        await expect(userPage.getByTestId('force-logout')).toBeVisible()
        await expect(userPage.getByTestId('force-logout')).toHaveAccessibleName('退出登录')
        await expect(
          userPage.getByRole('button', { name: '退出登录' }),
          '退出入口只有一个，且必须是可访问的 button 角色',
        ).toHaveCount(1)

        // 落在强制页后 1s 内（以及整个首登流程）不得出现 /auth/settings/ 请求：
        // 强制改密会话跳过 ensureChartRenderer 是 spec 的显式判据，不是巧合。
        const forceReachedAt = Date.now()
        await userPage.waitForTimeout(1_000)
        expect(
          settingsRequests.filter((at) => at >= forceReachedAt),
          '落在强制页后 1s 内不得请求 /api/v1/auth/settings/',
        ).toHaveLength(0)
        expect(
          settingsRequests,
          '强制改密会话整段都不得请求 /api/v1/auth/settings/（会被 gate 403）',
        ).toHaveLength(0)

        // 2) 深链业务页也被守卫弹回（取最终落点，守卫里有一次 profile 往返）。
        await userPage.goto('/dashboard')
        await expect(userPage).toHaveURL(/\/force-password-change/, { timeout: 15_000 })

        // 3) 改密：R2① —— waitForResponse 必须先于触发动作注册。
        await userPage.getByTestId('force-old-password').fill(initialPassword)
        await userPage.getByTestId('force-new-password').fill(newPassword)
        await userPage.getByTestId('force-confirm-password').fill(newPassword)
        const [resp] = await Promise.all([
          userPage.waitForResponse(
            (r) =>
              r.url().includes('/auth/change-password/') &&
              r.request().method() === 'POST',
            { timeout: 20_000 },
          ),
          userPage.getByTestId('force-submit').click(),
        ])
        expect(
          resp.status(),
          `改密必须 200，实际 ${resp.status()}：${await resp.text()}`,
        ).toBe(200)

        // 4) 改密成功清会话 → 登录页 + password_changed 提示。
        await expect(userPage).toHaveURL(/\/login\?reason=password_changed/, {
          timeout: 15_000,
        })
        const token = await userPage.evaluate(() =>
          localStorage.getItem('access_token'),
        )
        expect(token).toBeNull()
        await expect(userPage.getByTestId('login-notice')).toContainText('密码已修改')

        // 5) 新密码可以登录（且不再被弹回强制页）。
        await uiLogin(userPage, username, newPassword)
        await expect(userPage).toHaveURL(/\/dashboard/, { timeout: 15_000 })
      } finally {
        await userCtx.close()
      }
    } finally {
      if (userId != null) {
        const relogin = await adminCtx.request.post('/api/v1/auth/login/', {
          data: { username: 'admin', password: 'admin123' },
          failOnStatusCode: false,
        })
        if (relogin.ok()) {
          const headers = { Authorization: `Bearer ${(await relogin.json()).token}` }
          await adminCtx.request.delete(`/api/v1/auth/users/${userId}/`, {
            headers,
            failOnStatusCode: false,
          })
        }
      }
      await adminCtx.close()
    }
  })

  /**
   * 强制改密页的退路（同一入口的另一半判据）。
   *
   * 主流程用例只断言入口存在；这里真的点一次，验证退出后回到登录页、本地令牌被
   * 清空（不清的话守卫会拿残留 token 把 /login 弹回业务页，业务请求继续 403）。
   */
  test('@p1 强制改密页可以退出登录并回到登录页', async ({ browser }) => {
    const username = `e2e_pwd_logout_${Date.now()}`
    const initialPassword = 'e2eLogout-12345'

    const adminCtx = await browser.newContext({
      storageState: { cookies: [], origins: [] },
    })
    let userId: number | null = null
    try {
      const login = await adminCtx.request.post('/api/v1/auth/login/', {
        data: { username: 'admin', password: 'admin123' },
      })
      expect(login.ok(), '种子 admin 登录失败，无法建临时账号').toBe(true)
      const headers = { Authorization: `Bearer ${(await login.json()).token}` }
      const created = await adminCtx.request.post('/api/v1/auth/users/', {
        headers,
        data: { username, password: initialPassword, role: 'user' },
      })
      expect(created.ok(), `临时账号创建失败：${await created.text()}`).toBe(true)
      userId = (await created.json()).id

      const userCtx = await browser.newContext({
        storageState: { cookies: [], origins: [] },
      })
      const userPage = await userCtx.newPage()
      try {
        await uiLogin(userPage, username, initialPassword)
        await expect(userPage).toHaveURL(/\/force-password-change/, { timeout: 15_000 })
        await expect(userPage.getByTestId('force-password-page')).toBeVisible()

        await userPage.getByTestId('force-logout').click()

        await expect(userPage).toHaveURL(/\/login/, { timeout: 15_000 })
        expect(
          await userPage.evaluate(() => localStorage.getItem('access_token')),
          '退出登录必须清掉本地令牌，否则守卫会把登录页弹回业务页',
        ).toBeNull()
        await expect(userPage.getByPlaceholder('用户名')).toBeVisible()
      } finally {
        await userCtx.close()
      }
    } finally {
      if (userId != null) {
        const relogin = await adminCtx.request.post('/api/v1/auth/login/', {
          data: { username: 'admin', password: 'admin123' },
          failOnStatusCode: false,
        })
        if (relogin.ok()) {
          const headers = { Authorization: `Bearer ${(await relogin.json()).token}` }
          await adminCtx.request.delete(`/api/v1/auth/users/${userId}/`, {
            headers,
            failOnStatusCode: false,
          })
        }
      }
      await adminCtx.close()
    }
  })

  /**
   * 403 `password_change_required` 的 Electron 形态接线。
   *
   * Electron 下拦截器只改 hash、**不重载页面**：若跳转前不把内存 profile 失效，
   * 守卫会拿着「管理员打开 must-change 标记之前」的旧 profile（没有 flag）把强制页
   * 弹回 `/dashboard`，业务请求持续 403 且不弹 toast，用户只能手动重载。
   *
   * 用 `window.electronAPI` 桩复刻同一文档内的 hash 跳转（手法同
   * `e2e/electron/electron.spec.ts`）；浏览器档的整页重载会重新拉 profile，
   * 复现不出这个弹回。触发链：登录后把 profile mock 翻成带 flag，让 `/files/`
   * 返回 403，再用 hash 切到 `/data`（进页即拉文件列表）。
   */
  test('@p1 业务请求 403 password_change_required 后停在强制页（Electron hash 形态）', async ({ page }) => {
    await page.addInitScript(() => {
      // 只给 router / redirectApp 判 Electron 所需的最小桥；zoom 与 version 的调用都有兜底。
      window.electronAPI = {
        getPlatform: () => 'win32',
        getZoomFactor: async () => 1,
        setZoomFactor: async () => {},
      } as any
    })

    const baseProfile = {
      id: 2,
      username: ACCOUNTS.user.username,
      email: '',
      display_name: ACCOUNTS.user.displayName,
      role: 'user',
      is_active: true,
      date_joined: null,
      last_login: null,
      lockout_until: null,
      valid_until: null,
      password_change_required: false,
      password_change_reason: null,
      days_remaining: null,
      avatar: null,
    }
    let forceChange = false
    let profileFetches = 0
    await page.route('**/api/v1/auth/profile/', async (route) => {
      profileFetches += 1
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          forceChange
            ? {
                ...baseProfile,
                password_change_required: true,
                password_change_reason: 'first_login',
              }
            : baseProfile,
        ),
      })
    })

    await uiLogin(page, ACCOUNTS.user.username, ACCOUNTS.user.password)
    await expect(page).toHaveURL(/\/dashboard/, { timeout: 15_000 })
    await expect(page.locator('aside.sidebar')).toBeVisible({ timeout: 15_000 })

    let forbiddenHits = 0
    await page.route(/\/api\/v1\/files\//, async (route) => {
      forbiddenHits += 1
      await route.fulfill({
        status: 403,
        contentType: 'application/json',
        body: JSON.stringify({
          code: 'password_change_required',
          detail: '密码修改未完成',
        }),
      })
    })
    // 管理员此刻打开 must-change 标记：后续 profile 才带 flag。
    forceChange = true

    // 同一文档内切到数据管理（hash 变更，不整页重载）→ onActivated 即拉 /files/。
    await page.evaluate(() => {
      window.location.hash = '#/data'
    })

    await expect(page).toHaveURL(/#\/force-password-change/, { timeout: 15_000 })
    await expect(page.getByTestId('force-password-page')).toBeVisible()
    expect(forbiddenHits, '必须真的收到过 403，否则这条用例在空转').toBeGreaterThan(0)
    expect(
      profileFetches,
      '跳转后守卫必须重取 profile（内存里的旧 profile 没有 flag）',
    ).toBeGreaterThanOrEqual(2)

    // 1s 内不得被弹回 dashboard（弹回 = 旧 profile 未失效的形态）。
    await page.waitForTimeout(1_000)
    await expect(page).toHaveURL(/#\/force-password-change/)
    await expect(page.getByTestId('force-password-page')).toBeVisible()
    await expect(page.locator('aside.sidebar')).toHaveCount(0)
  })
})
