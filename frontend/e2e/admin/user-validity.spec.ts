import { test, expect, type Browser, type Locator, type Page, type Request } from '@playwright/test'
import { collectAllPages } from '../../src/utils/paging'
import { loginAs } from '../helpers/auth'
import { sidebarLink } from '../helpers/nav'

/**
 * 用户管理「有效期」列与「延期」弹窗的端到端判据（spec 2026-11-28 §3.5）。
 *
 * 链路：管理员实时登录 → 用户管理 → 新建普通账号（后端缺省 +90 天有效期）
 * → 行内「延期」选 +3 个日历月（基准是**当前到期日**，即 90 + 约 90 = 约 180 天）
 * → 再开弹窗选自定义过去日期 → 就地报错、**不发 PUT**、有效期不变。
 *
 * 清理：本文件只用 API 收尾（任务书口径）。用户名在创建**之前**登记，`finally`
 * 里按名字取全表找到 id 再 DELETE —— 创建请求半路失败时账号也可能已落库，
 * 先记名才保证回收得住。
 */

const ADMIN = { username: 'admin', password: 'admin123' }

/** 表格行内有效期单元格的「剩余 N 天」读数；文案不匹配时用例当场红。 */
async function remainingDays(row: Locator): Promise<number> {
  const cell = row.locator('[data-testid="validity-cell"]')
  await expect(cell).toBeVisible()
  const text = (await cell.innerText()).trim()
  const match = text.match(/剩余\s*(\d+)\s*天/)
  expect(match, `有效期单元格应写「剩余 N 天」，实际是：${text}`).not.toBeNull()
  return Number(match![1])
}

/**
 * 轮询用的非抛错读数：单元格未渲染或文案未就绪一律回 NaN。
 * `expect.poll` 的回调抛出就当场失败、不再重试（`actual()` 在它的 try 之外），
 * 所以轮询路径不能用上面那个带断言的 `remainingDays`。
 */
async function pollableRemainingDays(row: Locator): Promise<number> {
  const text = await row
    .locator('[data-testid="validity-cell"]')
    .innerText()
    .catch(() => '')
  const match = text.trim().match(/剩余\s*(\d+)\s*天/)
  return match ? Number(match[1]) : Number.NaN
}

async function createUser(page: Page, username: string) {
  await page.getByRole('button', { name: '新增账号', exact: true }).click()
  const dialog = page.locator('.user-form-dialog')
  await expect(dialog).toBeVisible()
  await dialog.locator('[data-testid="create-username"] input').fill(username)
  await dialog.locator('[data-testid="create-password"] input').fill('e2ePass123')
  await dialog.getByRole('button', { name: '创建', exact: true }).click()
  await expect(page.getByText('用户已添加')).toBeVisible({ timeout: 15_000 })
  await expect(dialog).toBeHidden()
}

/** 清理日志的固定前缀：CI 里按它过滤，别把清理噪音读成用例失败。 */
const CLEANUP_PREFIX = '[user-validity cleanup]'

/**
 * 走 admin API 找 id 再删。
 *
 * 失败一律留痕（console.error + 固定前缀），不再静默：静默的清理会把残留账号
 * 藏到下一轮才暴露，届时分不清是哪一次跑出来的。命中只认**完整用户名**——
 * 子串/前缀匹配会误删同前缀的其它用例账号。
 */
async function deleteUserByName(browser: Browser, username: string) {
  const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] } })
  try {
    const login = await ctx.request.post('/api/v1/auth/login/', {
      data: ADMIN,
      failOnStatusCode: false,
    })
    if (!login.ok()) {
      console.error(
        `${CLEANUP_PREFIX} admin 登录失败（${login.status()}），未清理 ${username}`,
      )
      return
    }
    const headers = { Authorization: `Bearer ${(await login.json()).token}` }
    const { rows } = await collectAllPages<{ id: number; username: string }>(
      async (url) => (await ctx.request.get(url, { headers, failOnStatusCode: false })).json(),
      '/api/v1/auth/users/',
    )
    const target = rows.find((u) => u.username === username)
    if (!target) {
      console.error(`${CLEANUP_PREFIX} 列表里找不到 ${username}，未删除（创建可能半路失败）`)
      return
    }
    const resp = await ctx.request.delete(`/api/v1/auth/users/${target.id}/`, {
      headers,
      failOnStatusCode: false,
    })
    if (!resp.ok()) {
      console.error(
        `${CLEANUP_PREFIX} 删除 ${username}（id=${target.id}）失败：${resp.status()}`,
      )
    }
  } catch (error) {
    console.error(`${CLEANUP_PREFIX} 清理 ${username} 时出错：`, error)
  } finally {
    await ctx.close()
  }
}

test.describe('用户管理 / 有效期', { tag: ['@admin'] }, () => {
  // 与 admin.spec.ts 同因：清掉注入的 storageState，走实时 UI 登录让管理员菜单生效
  test.use({ storageState: { cookies: [], origins: [] } })

  test('@p1 新建约 90 天 → +3 月约 180 天；自定义过去日期被拒且有效期不变', async ({
    page,
    browser,
  }) => {
    const username = `e2e_validity_${Date.now()}`
    try {
      await loginAs(page, 'admin')
      await sidebarLink(page, '用户管理').click()
      await expect(page).toHaveURL(/\/admin\/users/)

      await createUser(page, username)
      const row = page
        .locator('.el-table tbody tr')
        .filter({ has: page.getByText(username, { exact: true }) })
      await expect(row).toHaveCount(1)

      // ① 后端 UserCreateSerializer 缺省 +90 天；序列化口径是「向上取整」，
      //    所以读数落在 90 附近（允许 ±2 吸收跨秒/时区边界）。
      const initial = await remainingDays(row)
      expect(initial, `新建账号有效期应约 90 天，实际 ${initial}`).toBeGreaterThanOrEqual(88)
      expect(initial, `新建账号有效期应约 90 天，实际 ${initial}`).toBeLessThanOrEqual(92)

      // ② 延期 +3 个日历月：基准是当前到期日（不是「现在 +3 月」，那样只有约 90 天）
      await row.getByTestId('user-action-extend').click()
      const dialog = page.locator('.extend-validity-dialog')
      await expect(dialog).toBeVisible()
      await dialog.locator('.el-radio-button', { hasText: '+3 个月' }).click()

      const [put] = await Promise.all([
        page.waitForResponse(
          (r) => r.url().includes('/auth/users/') && r.request().method() === 'PUT',
          { timeout: 20_000 },
        ),
        dialog.getByRole('button', { name: '确认延期', exact: true }).click(),
      ])
      expect(put.status(), await put.text()).toBe(200)
      const body = JSON.parse(put.request().postData() ?? '{}') as { valid_until?: string }
      expect(body.valid_until, '延期请求没带 valid_until').toBeTruthy()
      await expect(page.getByText('有效期已更新')).toBeVisible({ timeout: 15_000 })
      await expect(dialog).toBeHidden()

      // 列表在 toast 之后异步重载：读数不是同步变的，用 expect.poll 等它落进
      // 「约 180 天」区间（90 天 + 3 个日历月 = 179–181，±2 吸收跨秒/时区边界）。
      let extended = Number.NaN
      await expect
        .poll(
          async () => {
            extended = await pollableRemainingDays(row)
            return extended >= 178 && extended <= 182
          },
          { timeout: 15_000, message: '延期后有效期读数应变为约 180 天' },
        )
        .toBe(true)

      // ③ 自定义过去日期：就地报错、不发请求、有效期原封不动。
      //    后端也会拒（400），但前端先拦能避免一次必败往返；两条路径的文案同源。
      await row.getByTestId('user-action-extend').click()
      await expect(dialog).toBeVisible()
      await dialog.locator('.el-radio-button', { hasText: '自定义' }).click()

      const past = new Date()
      past.setDate(past.getDate() - 5)
      const pad = (n: number) => String(n).padStart(2, '0')
      const pastText = `${past.getFullYear()}-${pad(past.getMonth() + 1)}-${pad(past.getDate())}`
      // 只填显示值不算提交：点弹窗标题收起日历面板（click-away 才把值写回 v-model）
      await dialog.locator('[data-testid="extend-custom-date"] input').fill(pastText)
      await dialog.getByText('延期有效期', { exact: true }).click()

      const puts: Request[] = []
      const sniff = (req: Request) => {
        if (req.method() === 'PUT' && req.url().includes('/auth/users/')) puts.push(req)
      }
      page.on('request', sniff)
      await dialog.getByRole('button', { name: '确认延期', exact: true }).click()
      await expect(page.getByText('有效期必须晚于当前时间')).toBeVisible({ timeout: 10_000 })
      page.off('request', sniff)
      expect(puts, '过去日期不该发出 PUT（应由前端就地拦下）').toEqual([])
      await expect(dialog, '校验失败时弹窗必须还在').toBeVisible()

      await dialog.getByRole('button', { name: '取消', exact: true }).click()
      await expect(dialog).toBeHidden()
      expect(await remainingDays(row), '被拒的延期不得改动有效期').toBe(extended)

      // ④ 双主题（spec §8）：新增 UI 只用语义 token —— 单元格颜色在 night 下必须等于
      //    --text-2 的解析值；若有人写死颜色，这条会当场红（light 下等于同一 token 的另一值）。
      const cell = row.locator('[data-testid="validity-cell"]')
      const lightColor = await cell.evaluate((el) => getComputedStyle(el).color)
      await page.locator('.theme-toggle').click()
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'night')
      await expect
        .poll(async () => cell.evaluate((el) => getComputedStyle(el).color))
        .not.toBe(lightColor)
      const nightToken = await page.evaluate(() => {
        const probe = document.createElement('span')
        probe.style.color = 'var(--text-2)'
        document.body.appendChild(probe)
        const color = getComputedStyle(probe).color
        probe.remove()
        return color
      })
      await expect(cell).toHaveCSS('color', nightToken)

      // 延期弹窗在 night 下仍由全局主题层接管（与 theme/admin-select-theme 同口径）
      await row.getByTestId('user-action-extend').click()
      await expect(dialog).toBeVisible()
      await dialog.locator('.el-radio-button', { hasText: '自定义' }).click()
      await expect(
        dialog.locator('[data-testid="extend-custom-date"] .el-input__wrapper'),
      ).toHaveCSS('background-color', 'rgba(255, 255, 255, 0.05)')
      await dialog.getByRole('button', { name: '取消', exact: true }).click()
      await expect(dialog).toBeHidden()
    } finally {
      await deleteUserByName(browser, username)
    }
  })

  test('@p1 管理员个人资料的有效期显示「不限」（管理员豁免）', async ({ page }) => {
    await loginAs(page, 'admin')
    await page.locator('.user-menu').click()
    await page.getByText('个人资料', { exact: true }).click()

    const dialog = page.getByTestId('account-dialog')
    await expect(dialog).toBeVisible()
    // 管理员两个 gate 恒放行（lifecycle.is_admin），后端因此返回 valid_until=null；
    // 个人资料必须显示「不限」，不能把缺失的派生值假报成「剩余 0 天」。
    await expect(dialog.getByTestId('account-validity')).toHaveText('不限')
  })
})
