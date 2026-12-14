import { test, expect, type Locator, type Page } from '@playwright/test'
import { gotoApp } from '../helpers/nav'
import { loginAs } from '../helpers/auth'
import { collectAllPages } from '../../src/utils/paging'

/**
 * 用户管理「详情」抽屉（T11，2026-12-09；本用例 = 计划 Task 12 Step 3）：
 * 三块个人数据面板在管理员抽屉里的接线。
 *
 * 判据分工（testing-gates §2 冲突裁决）：
 * - 面板自身的数据口径（活动分组/产物分页/配额换算）由 T2 `personalUtils` 与后端契约测试承担；
 * - 这里只钉浏览器不可替代的部分：管理员行内入口打开抽屉、三个懒加载页签各挂一次、
 *   配额保存走真实 PUT 后回读一致、双主题下抽屉与页签可用。
 *
 * 角色：/admin/users 需要 isAdmin（守卫 + 后端 403 双层），storageState 只恢复 token
 * 不恢复角色，沿用 admin.spec 的实时 UI 登录方式。
 *
 * 配额 finally 复位：T11 的配额是**账号级共享状态**，用例把它改成 1 GiB 后必须还原。
 * 复位走产品唯一写通路 `PUT /personal/admin/users/<id>/quota/`（与面板按钮同一条
 * 服务端接口），按原始字节精确回写——面板的 MB/GB 编辑器会做单位量化，不适合复原。
 *
 * 运行（一条命令只跑这一档，端口避开动态区间 1024–15000 与 8000/3000）：
 *   E2E_PORT=<空闲> E2E_FRONTEND_PORT=<空闲> E2E_SKIP_BUILD=1 \
 *     npx playwright test e2e/admin/user-personal-drawer.spec.ts --project=P2 --workers=1
 */

const TARGET_USER = 'user'
const GiB = 1024 ** 3
/** 抽屉 size（UserPersonalDrawer.vue `size="900px"`）+ 全局主题层 `max-width: 92vw`。 */
const DRAWER_WIDTH = 900

async function tokenOf(page: Page): Promise<string> {
  const token = await page.evaluate(() => localStorage.getItem('access_token'))
  if (!token) throw new Error('未取到 access_token：登录态没落到 localStorage')
  return token
}

/** 从用户列表（跟着 next 翻全）取目标用户 id：DRF 分页 PAGE_SIZE=20，只读第一页会漏 */
async function findUserId(page: Page, username: string): Promise<number> {
  const token = await tokenOf(page)
  const headers = { Authorization: `Bearer ${token}` }
  const { rows } = await collectAllPages<{ id: number; username: string }>(
    async (url) => {
      const resp = await page.request.get(url, { headers })
      if (!resp.ok()) throw new Error(`用户列表读取失败：HTTP ${resp.status()}`)
      return resp.json()
    },
    '/api/v1/auth/users/',
  )
  const found = rows.find((u) => u.username === username)
  if (!found) throw new Error(`用户列表里没有 ${username}（种子账号缺失？）`)
  return found.id
}

interface AdminSummary {
  storage_quota_bytes: number | null
  artifact_retention_days: number
}

async function getSummary(page: Page, userId: number): Promise<AdminSummary> {
  const token = await tokenOf(page)
  const resp = await page.request.get(`/api/v1/personal/admin/users/${userId}/summary/`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  expect(resp.ok(), `管理员摘要读取失败：HTTP ${resp.status()}`).toBe(true)
  return (await resp.json()) as AdminSummary
}

/** 与面板「保存配额」同一条产品端点（复位也用它，保证与 UI 保存等价） */
async function putQuota(page: Page, userId: number, bytes: number | null) {
  const token = await tokenOf(page)
  const resp = await page.request.put(`/api/v1/personal/admin/users/${userId}/quota/`, {
    headers: { Authorization: `Bearer ${token}` },
    data: { storage_quota_bytes: bytes },
  })
  expect(resp.ok(), `配额写入失败：HTTP ${resp.status()}`).toBe(true)
}

/** 用户表就绪后按用户名精确取行 */
async function userRow(page: Page, username: string): Promise<Locator> {
  const first = page.locator('.el-table__body tr').first()
  await expect(first).toBeVisible({ timeout: 20_000 })
  const row = page.locator('.el-table tbody tr').filter({
    has: page.getByText(username, { exact: true }),
  })
  await expect(row, `用户表里应恰有一行 ${username}`).toHaveCount(1)
  return row
}

/** 行内「查看个人数据」→ 抽屉可见且宽度 = size（92vw 上限在默认 1280 视口不生效） */
async function openDrawer(page: Page, username: string): Promise<Locator> {
  const row = await userRow(page, username)
  await row.getByTestId('user-action-detail').click()
  const drawer = page.getByTestId('user-personal-drawer')
  await expect(drawer).toBeVisible({ timeout: 15_000 })
  // data-testid 经 EP drawer 的 $attrs merge 落在 .el-drawer 根上（inheritAttrs: false + mergeProps）
  const box = await drawer.boundingBox()
  expect(box, '抽屉没有渲染出盒子').not.toBeNull()
  expect(
    Math.abs((box?.width ?? 0) - DRAWER_WIDTH),
    `抽屉宽度应为 ${DRAWER_WIDTH}px`,
  ).toBeLessThanOrEqual(1)
  return drawer
}

async function closeDrawer(page: Page, drawer: Locator) {
  // EP 关闭按钮无文字（lessons 2026-11-2x：别按 hasText('关闭')）
  await page.locator('.el-drawer__close-btn').first().click()
  await expect(drawer).toBeHidden({ timeout: 15_000 })
}

async function clickTab(drawer: Locator, name: string) {
  const tab = drawer.getByRole('tab', { name })
  await tab.click()
  await expect(tab).toHaveAttribute('aria-selected', 'true')
}

/** 三个页签各挂一次并断言其内容锚可见（活动页允许空态） */
async function walkTabs(drawer: Locator) {
  await clickTab(drawer, '活动历史')
  await expect(drawer.getByTestId('activity-timeline')).toBeVisible({ timeout: 15_000 })
  await expect
    .poll(async () => (
      (await drawer.getByTestId('activity-row').count()) > 0
      || (await drawer.getByText('暂无活动记录').isVisible())
    ), { timeout: 20_000 })
    .toBe(true)

  await clickTab(drawer, '作业产物')
  await expect(drawer.getByTestId('artifacts-table')).toBeVisible({ timeout: 15_000 })
  await expect(drawer.getByTestId('artifacts-table-rows')).toBeVisible({ timeout: 15_000 })

  await clickTab(drawer, '存储与配额')
  await expect(drawer.getByTestId('storage-panel')).toBeVisible({ timeout: 15_000 })
  await expect(drawer.getByTestId('storage-upload')).toBeVisible({ timeout: 15_000 })
  await expect(drawer.getByTestId('storage-total')).toBeVisible({ timeout: 15_000 })
  await expect(drawer.getByTestId('quota-input')).toBeVisible({ timeout: 15_000 })
}

/** 配额数字输入框（data-testid 在 el-input-number 根上，原生 input 在内部） */
function quotaInputOf(panel: Locator): Locator {
  return panel.getByTestId('quota-input').locator('input')
}

/** 摘要取回、v-loading 卸下之后，编辑器才是服务端值而不是默认「不限 + 0」 */
async function waitStorageReady(panel: Locator) {
  await expect(panel.locator('.el-loading-mask')).toHaveCount(0, { timeout: 15_000 })
}

test.describe('@p2 用户详情抽屉（个人数据复用）', { tag: ['@p2', '@admin'] }, () => {
  // 清空注入的 storageState，强制实时 UI 登录使 isAdmin 生效（admin.spec 同形）
  test.use({ storageState: { cookies: [], origins: [] } })

  test('三页签渲染；配额 1 GiB 保存后重开回读，finally 复位原值', async ({ page }) => {
    test.setTimeout(180_000)
    let userId: number | null = null
    let originalQuota: number | null | undefined
    let restoreError: unknown = null

    try {
      await loginAs(page, 'admin')
      await gotoApp(page, '/admin/users')
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
      userId = await findUserId(page, TARGET_USER)
      originalQuota = (await getSummary(page, userId)).storage_quota_bytes

      const drawer = await openDrawer(page, TARGET_USER)
      // 摘要请求在切到存储页签时才发：先注册、再进页签（R2① 先 Promise.all 后动作的变体）
      const summaryP = page.waitForResponse(
        (r) => r.url().includes(`/personal/admin/users/${userId}/summary/`)
          && r.request().method() === 'GET',
        { timeout: 30_000 },
      )
      await walkTabs(drawer)
      expect((await summaryP).status()).toBe(200)

      const panel = drawer.getByTestId('storage-panel')
      await waitStorageReady(panel)
      const quotaInput = quotaInputOf(panel)
      const unlimited = panel.getByTestId('storage-quota-infinite')
      // EP 2.14 的 aria-checked 在隐藏 input[role=switch] 上，testid 落在根 div（点击目标）
      const unlimitedInput = unlimited.locator('input[role="switch"]')
      const unit = panel.locator('.storage-panel__unit')
      // 原值恰好已是 1 GiB 时改 2：保存一个与原来相同的数不能证明写通路真的接上
      // （与个人中心保留期用例同一条判据）。
      const targetGib = originalQuota === GiB ? 2 : 1

      await expect(unlimited).toBeVisible()
      if (await unlimitedInput.isChecked()) {
        await unlimited.click()
        await expect(unlimitedInput).not.toBeChecked()
      }

      // 单位先切到 GB、再填数：产品在**手动切换单位**时按 1 GB = 1024 MB 换算当前值
      // （StoragePanel.handleUnitChange）。先填 1 再 MB→GB 会把 1 换成 0.00，
      // 保存下去是 0 字节 —— 顺序在这里是正确性，不是风格。
      if (!(await unit.innerText()).includes('GB')) {
        await unit.click()
        await page
          .locator('.el-select-dropdown__item:visible')
          .filter({ hasText: 'GB' })
          .first()
          .click()
      }
      await expect(unit).toContainText('GB')

      // EP 2.14 的 el-input-number 只在 onMounted 写一次 aria-disabled（组件源码 208 行），
      // 把「不限」关掉后它仍是 true。Playwright 1.60 的 enabled 判据走 getAriaDisabled
      // （injectedScript.elementState），而 spinbutton 在 aria-disabled 角色表里 ⇒
      // fill()/click() 的 actionability 会被这条**陈旧**属性拦下；原生 input 实际可输入。
      // 这里走键盘输入（真人同一条路径），「陈旧 aria-disabled」作为产品级 a11y 瑕疵
      // 单独记入任务报告，不在本任务修 UI。
      await quotaInput.focus()
      await expect(quotaInput).toBeFocused()
      await page.keyboard.press('Control+A')
      await page.keyboard.type(String(targetGib))
      await page.keyboard.press('Tab')
      // precision=2 ⇒ 输入框回显 "1.00"，按数值断（字符串形态是 EP 的格式化，不是契约）
      await expect.poll(async () => Number(await quotaInput.inputValue()), { timeout: 10_000 })
        .toBe(targetGib)

      const [saveResp] = await Promise.all([
        page.waitForResponse(
          (r) => r.url().includes(`/personal/admin/users/${userId}/quota/`)
            && r.request().method() === 'PUT',
          { timeout: 20_000 },
        ),
        panel.getByTestId('quota-save').click(),
      ])
      expect(saveResp.status()).toBe(200)
      await expect(page.getByText('配额已保存')).toBeVisible({ timeout: 15_000 })
      await expect
        .poll(async () => (await getSummary(page, userId!)).storage_quota_bytes, { timeout: 20_000 })
        .toBe(targetGib * GiB)

      // 关抽屉再开：三块面板在 destroy-on-close 下重建，回读必须来自服务端而不是本地存值
      await closeDrawer(page, drawer)
      const reopened = await openDrawer(page, TARGET_USER)
      await clickTab(reopened, '存储与配额')
      const panel2 = reopened.getByTestId('storage-panel')
      await waitStorageReady(panel2)
      await expect
        .poll(async () => Number(await quotaInputOf(panel2).inputValue()), { timeout: 15_000 })
        .toBe(targetGib)
      await expect(
        reopened.getByTestId('storage-quota-infinite').locator('input[role="switch"]'),
        '配额不为 null 时「不限」必须是关的',
      ).not.toBeChecked()
      await expect(panel2.locator('.storage-panel__unit')).toContainText('GB')
    } finally {
      // 账号级共享状态：无论主体成败都要还原（原值为 null = 不限）。
      // 摘要没取到（originalQuota === undefined）时不敢写：null 不等于「原来就是不限」。
      if (userId != null && originalQuota !== undefined) {
        try {
          await putQuota(page, userId, originalQuota ?? null)
          await expect
            .poll(async () => (await getSummary(page, userId!)).storage_quota_bytes, {
              timeout: 20_000,
            })
            .toBe(originalQuota ?? null)
        } catch (err) {
          restoreError = err
          console.log(`[user-personal-drawer] 配额复位失败（原值 ${originalQuota}）：${String(err)}`)
        }
      }
    }

    expect(restoreError, '配额复位失败会把 user 账号留在 1 GiB：必须红，不许静默').toBeNull()
  })

  test('双主题：抽屉可见、三页签均可点、存储面板可渲染', async ({ page }) => {
    test.setTimeout(180_000)
    await loginAs(page, 'admin')
    await gotoApp(page, '/admin/users')
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')

    const lightDrawer = await openDrawer(page, TARGET_USER)
    await walkTabs(lightDrawer)
    await closeDrawer(page, lightDrawer)

    // 仓库既有主题切换方式：addInitScript + reload（user-table-layout / night-visibility 同形）
    await page.addInitScript((t) => localStorage.setItem('theme', t), 'night')
    await page.reload()
    await expect(page.locator('.main-layout')).toBeVisible({ timeout: 15_000 })
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'night')

    const nightDrawer = await openDrawer(page, TARGET_USER)
    await walkTabs(nightDrawer)
    await closeDrawer(page, nightDrawer)
  })
})
