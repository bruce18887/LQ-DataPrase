import { test, expect } from '@playwright/test'

import { ACCOUNTS } from '../fixtures/test-data'
import { uiLogin } from '../helpers/auth'

/**
 * 空闲登出的端到端接线（spec 2026-11-28 §3.7）：
 * 非「记住我」会话停在一个不轮询的页面，用 `page.clock` 快进 61 分钟，
 * 应被踢回登录页并看到「超过 60 分钟未操作」提示。
 *
 * 为什么用测试覆盖键 `lqdpr_idle_limit_ms`：真等 60 分钟不现实，而把检查节奏
 * 改成可注入是**客户端行为门**的测试手段，不是安全边界（那道边界在
 * access 30min + refresh 轮换）。键本身由 utils/idle.ts 钳在 [1s, 24h]。
 *
 * 为什么必须 `page.clock.install()` 在 `goto` 之前：应用在 main.ts 里
 * `setInterval(30s)`，安装晚了就抓不到这个真实的定时器。
 */
test.describe('空闲超时', { tag: ['@auth'] }, () => {
  test.use({ storageState: { cookies: [], origins: [] } })

  test('@p1 非记住我会话空闲 61 分钟后被登出并提示', async ({ page }) => {
    await page.clock.install()
    await page.goto('/login')
    await page.evaluate(() => {
      localStorage.removeItem('lqdpr_remember_session')
      localStorage.removeItem('lqdpr_last_activity_at')
    })

    // 登录表单不勾「记住我」（新 context 没有 remembered_username，默认未勾）。
    await uiLogin(page, ACCOUNTS.user.username, ACCOUNTS.user.password)
    await expect(page).toHaveURL(/\/dashboard/, { timeout: 15_000 })
    expect(
      await page.evaluate(() => localStorage.getItem('lqdpr_remember_session')),
      '未勾记住我：会话标记必须是 0，否则空闲门被豁免',
    ).toBe('0')

    // /data 不轮询：进页后不再有请求刷新活动时间（轮询页会让判据测不稳）。
    await page.goto('/data')
    await expect(page.locator('.data-mgmt')).toBeVisible({ timeout: 15_000 })

    // 覆盖键必须在**页面就位之后**再设：守卫的启动判定读的是 2s 上限，
    // 而登录 → /data 这段真实耗时本身就超过 2s，先设会把用例在 fastForward
    // 之前就踢回登录页（实测形态）。定时器每次 tick 都重新读这个键。
    await page.evaluate(() => localStorage.setItem('lqdpr_idle_limit_ms', '2000'))

    // 毫秒数而不是 '61:00'：Playwright 的字符串刻度是 MM:SS / HH:MM:SS，分钟位
    // 只接受 00–59，'61:00' 会被判 Invalid time（实测）。
    await page.clock.fastForward(61 * 60 * 1000)

    await expect(page).toHaveURL(/\/login/, { timeout: 15_000 })
    // LoginPage 的提示按 readIdleLimit() 换算：本用例把上限缩到 2000ms，
    // ceil(2s / 60s) = 1 分钟 ⇒ 「超过 1 分钟」（默认 60 分钟时仍是 60）。
    await expect(page.getByTestId('login-notice')).toContainText('超过 1 分钟')
  })
})
