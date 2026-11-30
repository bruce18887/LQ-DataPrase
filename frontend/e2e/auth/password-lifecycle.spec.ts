import { test, expect, type Page } from '@playwright/test'

import { ACCOUNTS, SEEDED_FILES } from '../fixtures/test-data'
import { uiLogin, loginAs } from '../helpers/auth'
import { openViewTab } from '../helpers/viewTab'

/**
 * 强制改密的端到端接线（spec 2026-11-28 §3.8）：
 * 管理员 API 建普通账号（后端默认 must_change_password=True）→ 该账号登录 →
 * 落强制页 → 深链 /dashboard 也被弹回 → 改密 → 登录页提示 → 新密码可登录。
 *
 * 账号自建自删，不碰种子账号（admin/user 是共享 storageState 的持有者）。
 * `@p1` 标签是必须的：P1 项目按标题 grep `/@p1/` 选例。
 *
 * 2026-11-30 Task UI-1（风险 F1）追加两条「生命周期 403 的第一发是 blob 导出」的用例：
 * 它们只经 route 注入 403/带 flag 的 profile，**不写库**，所以复用 admin 的种子里
 * 已有的文件是安全的（文件按 owner 隔离，新建账号点不动导出）。
 */
/** 查看数据 tab（当前可见 section）的顶层容器 —— 工具条按钮挂在里面，多 tab 常驻 DOM 要限定可见域。 */
function viewScope(page: Page) {
  return page.locator('.content-section:visible').first()
}

/**
 * 装一条「只回 403 JSON 信封」的路由，形状与后端 `apps/common/exceptions.py` 的
 * AccountExpired / PasswordChangeRequired 逐字同构（顶层 `code` + `detail`）。
 * 返回按时间记录下的 403 列表，供用例断言「第一发 403 就是 blob 导出」。
 */
function stub403(page: Page, urlRe: RegExp, code: string, detail: string) {
  const hits: string[] = []
  page.on('response', (res) => {
    if (res.status() === 403 && urlRe.test(res.url())) hits.push(res.url())
  })
  return page
    .route(urlRe, async (route) => {
      await route.fulfill({
        status: 403,
        contentType: 'application/json',
        body: JSON.stringify({ code, detail }),
      })
    })
    .then(() => hits)
}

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
      // /auth/settings/ 的请求计数必须在**任何 goto 之前**装上（R2④：监听器晚于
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

  /**
   * F1 的端到端半边（Task UI-1）：账号状态翻转后**第一发请求**是 `responseType:'blob'`
   * 的源文件导出时，生命周期 403 也要被认出来。
   *
   * 为什么钉在导出上：`useBrowserExport.exportCsv` 走 blob 让浏览器按原始字节落盘，
   * 代价是失败时后端那份 JSON 信封被 axios 读成 Blob —— 旧判定直接摸
   * `error.response.data.code` 就永远摸不到，用户只看到一句「请求失败」，
   * 过期账号不会被送回登录页、待改密账号也不会被送去强制页。
   * 后端「带 token 的过期请求回 403 + code」已由 `apps/accounts/tests_lifecycle_api.py`
   * 钉住（FILES/SETTINGS/PROFILE），这里补的是**客户端解码 + 落点**那一段。
   *
   * 用 admin 而不是自建账号：文件按 owner 隔离
   * （`apps/datafiles/views/file_views.py:261` `filter(owner=request.user)`），
   * 新账号的文件表是空的 → 导出按钮 `:disabled="!props.fileId"` → 根本发不出这一发。
   * 403 由 route 注入（手法同上面那条 Electron hash 用例注入 `/files/` 403）：
   * 它不写库、不动共享账号，跑完即散。
   */
  test('@p1 源文件导出（blob）403 account_expired → 清会话回登录页并带 reason=expired', async ({ page }) => {
    await loginAs(page, 'admin')
    await openViewTab(page, SEEDED_FILES.GAGE_S1)

    // 只在点导出之后放行 403：这样「导出 = 账号状态翻转后客户端处理的第一发生命周期请求」
    // 是用例结构保证的，而不是靠时序巧合。
    const SOURCE_RE = /\/api\/v1\/export\/to_source\//
    const hits403 = await stub403(
      page,
      SOURCE_RE,
      'account_expired',
      '账号已过期，请联系管理员延长有效期',
    )

    // R2①：waitForResponse 必须先于触发动作注册（同一个 Promise.all 里）。
    const [resp] = await Promise.all([
      page.waitForResponse((r) => SOURCE_RE.test(r.url()), { timeout: 30_000 }),
      viewScope(page).locator('button').filter({ hasText: '导出原始CSV' }).click(),
    ])
    expect(resp.status(), '这一发必须是真 403，否则用例在空转').toBe(403)
    expect(
      resp.headers()['content-type'] ?? '',
      '后端回 JSON 而客户端按 blob 读 —— 少了这条，注入的可能根本不是 blob 形态的 403',
    ).toContain('application/json')

    // 端到端可观察落点（R2①）：整页回到登录页 + 解释「为什么被踢」的那句提示。
    await expect(page).toHaveURL(/\/login\?reason=expired/, { timeout: 15_000 })
    await expect(page.getByPlaceholder('用户名')).toBeVisible()
    await expect(page.getByTestId('login-notice')).toContainText('账号已过期')
    expect(
      await page.evaluate(() => localStorage.getItem('access_token')),
      '过期跳转必须清掉本地令牌，否则守卫会拿旧 token 把 /login 弹回业务页',
    ).toBeNull()
    expect(hits403.length, '账号过期后只该有导出这一发撞上 403').toBe(1)
    expect(hits403[0]).toMatch(SOURCE_RE)
  })

  /**
   * 同一发 blob 403 的另一半：`password_change_required` → 落强制改密页，
   * 且**不清会话**（强制页还要这个 token 去 POST /auth/change-password/）。
   *
   * 浏览器档的 `redirectApp` 是整页导航，所以落到强制页后守卫会重新 GET profile：
   * 账号在库里并没有真被打上 must-change（那会污染共享种子账号），故 profile 也一并
   * 由 route 给出带 flag 的那份 —— 注入点在文件已经打开之后，登录时的 profile 仍是真的。
   */
  test('@p1 源文件导出（blob）403 password_change_required → 停在强制改密页且保留会话', async ({ page }) => {
    await loginAs(page, 'admin')
    await openViewTab(page, SEEDED_FILES.GAGE_S1)

    const SOURCE_RE = /\/api\/v1\/export\/to_source\//
    const hits403 = await stub403(
      page,
      SOURCE_RE,
      'password_change_required',
      '请先修改密码后继续使用',
    )
    // 取真实 profile 再翻 flag：令牌在 localStorage，`page.request` 不带 Authorization
    // （只有 axios 拦截器会加），走 APIRequestContext 会拿到 401。同 auth.setup.ts
    // 的 canonicalize 手法：在页面里 fetch 才复用同一份会话。
    const baseProfile = await page.evaluate(async (): Promise<Record<string, unknown>> => {
      const resp = await fetch('/api/v1/auth/profile/', {
        headers: { Authorization: `Bearer ${localStorage.getItem('access_token')}` },
      })
      if (!resp.ok) throw new Error(`取 profile 失败：${resp.status}`)
      return (await resp.json()) as Record<string, unknown>
    })
    await page.route('**/api/v1/auth/profile/', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ...baseProfile,
          password_change_required: true,
          // 取值见 `src/types/index.ts:17`（first_login | expired | null），
          // 与上面那条 Electron hash 用例注入的同一份 flag 形态。
          password_change_reason: 'first_login',
        }),
      })
    })

    await Promise.all([
      page.waitForResponse((r) => SOURCE_RE.test(r.url()), { timeout: 30_000 }),
      viewScope(page).locator('button').filter({ hasText: '导出原始CSV' }).click(),
    ])

    await expect(page).toHaveURL(/\/force-password-change/, { timeout: 15_000 })
    await expect(page.getByTestId('force-password-page')).toBeVisible()
    expect(
      await page.evaluate(() => localStorage.getItem('access_token')),
      '强制改密不是登出：令牌必须留着，改密页要用它 POST /auth/change-password/',
    ).not.toBeNull()
    expect(hits403.length, '待改密后只该有导出这一发撞上 403').toBe(1)
    expect(hits403[0]).toMatch(SOURCE_RE)
  })
})
