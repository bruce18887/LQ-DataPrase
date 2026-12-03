/**
 * 文件列表工具栏搜索（需求 7）的接线证明。
 *
 * 断言口径（与 data.spec.ts:277 的同一条教训一致）：**行可见 ≠ 搜索已落地**。
 * 列表固定 20 条/页、按 `-created_at` 排，种子文件的第几页与本次搜索无关，所以
 * 「目标行可见」既不能证明搜索生效（它可能本来就在第 1 页），也不能证明结果集只剩它
 * （旧行还在时断言会提前变绿）。这里的门全部落在「该次搜索的响应已到」+
 * 「整批行收敛到过滤后的形状」上，不依赖 page_size 或第 1/2 页位置。
 */
import { test, expect, type Page } from '@playwright/test'

import { SEEDED_FILES } from '../fixtures/test-data'
import { gotoApp } from '../helpers/nav'

const ETS88 = SEEDED_FILES.ETS88_FT
/** CTA8290D_FT 的行内文本被 `truncateMiddle(40)` 从中间截断，只有前 19 字符留在 DOM，
 *  完整文件名永不出现在 hasText 里 —— 用唯一片段（fixtures 注释：`C01F40` 唯一）。 */
const CTA_FRAGMENT = 'C01F40'
/** 格式列：expand(1) selection(2) ID(3) 文件名(4) 产品(5) 格式(6)。 */
const FORMAT_CELL = 'td:nth-child(6)'
/** ID 列渲染成 `#<id>`（FileListTable 的 `.id-badge`）。 */
const ID_CELL_INDEX = 2

/**
 * 等这一次搜索的服务端响应落地：只作同步，不断 body —— 断言仍走 DOM。
 * 必须与触发动作同时注册（`Promise.all([wait, action])`）：防抖 500ms 后才发请求，
 * 先注册再动作没有窗口期（lessons R2①）。
 */
function waitSearchLanded(page: Page, term: string) {
  return page.waitForResponse((r) => {
    if (r.request().method() !== 'GET') return false
    const url = new URL(r.url())
    return url.pathname.endsWith('/api/v1/files/') && url.searchParams.get('search') === term
  }, { timeout: 15_000 })
}

test.describe('数据管理 /data 工具栏搜索', { tag: ['@data'] }, () => {
  test('@p1 搜索覆盖格式/多词/ID', async ({ page }) => {
    await gotoApp(page, '/data')
    const rows = page.locator('.content-section:visible .el-table .el-table__row')
    await expect(rows.first()).toBeVisible({ timeout: 15_000 })
    const search = page.locator('.file-list-tab input[placeholder*="搜索"]')

    // 格式列：ETS88_FT 的文件名是 `BPD93204_FT1_ETS163550_12252024.csv`（不含 `ETS88`），
    // 测试程序是 `BPD93204_FT_AAB_BPD93204S1AA_EN.pds`（也不含）⇒ 这个词只能靠格式列
    // 命中；种子里 ETS88 格式共 13 个文件。若格式匹配坏了，结果集为空，下面两条都会红。
    await Promise.all([waitSearchLanded(page, 'ETS88'), search.fill('ETS88')])
    const formatCells = rows.locator(FORMAT_CELL)
    await expect.poll(async () => {
      const texts = (await formatCells.allInnerTexts()).map((text) => text.trim())
      return texts.length > 0 && texts.every((text) => text === 'ETS88')
    }, { timeout: 15_000 }).toBe(true)
    const formats = await formatCells.allInnerTexts()
    expect(formats.length).toBeGreaterThan(0)
    const ets88Row = rows.filter({ hasText: ETS88 })
    await expect(ets88Row).toHaveCount(1)
    await expect(ets88Row).toBeVisible()
    // 顺手记下这一行的 ID：留到下面的 ID 子步骤用（理由见那里）
    const ets88Id = (await ets88Row.locator('td').nth(ID_CELL_INDEX).innerText())
      .trim().replace(/^#/, '')
    expect(ets88Id).toMatch(/^\d+$/)

    // 多词 AND：文件名唯一片段 `C01F40` + 格式值 `CTA8290D`，两个词命中不同字段。
    // 两者同时成立只有这一个文件 ⇒ 结果集收敛到 1 行；GAGE_S1 只有格式词命中，
    // 若实现退化成 OR，它会作为第 2 行出现（负向断言因此同一次收敛里承重）。
    await Promise.all([
      waitSearchLanded(page, 'C01F40 CTA8290D'),
      search.fill('C01F40 CTA8290D'),
    ])
    await expect.poll(() => rows.count(), { timeout: 15_000 }).toBe(1)
    await expect(rows.filter({ hasText: CTA_FRAGMENT })).toBeVisible()
    await expect(rows.filter({ hasText: SEEDED_FILES.GAGE_S1 })).toHaveCount(0)

    // ID 列：按 ID 搜回同一行。
    // 用 ETS88 行的 ID 而不是 CTA 行：CTA 的 ID 是 82，而它的格式 `CTA8290D` 里本就
    // 含子串 `82` —— 拿 82 去搜，就算 ID 匹配整条删掉，那行也会被格式命中，断言空转。
    // `83` 不在 ETS88 行任何可搜字段（文件名/程序/产品/格式/批次）里，它被搜出来只可能
    // 是 ID 列命中；行数也不撑满一页（本库 9 行），不依赖翻页。
    await Promise.all([waitSearchLanded(page, ets88Id), search.fill(ets88Id)])
    const idRow = rows.filter({ hasText: ETS88 })
    await expect(idRow).toHaveCount(1, { timeout: 15_000 })
    await expect(idRow.locator('td').nth(ID_CELL_INDEX)).toHaveText(`#${ets88Id}`)
  })

  test('@p1 连打只发一次搜索请求', async ({ page }) => {
    // 计数器装在 goto 之前（lessons R2④）：首屏那几条 `/files/` 不带 search，
    // 谓词本身已滤掉它们；先装可保证不把前置阶段的请求算进交互期。
    const searched: string[] = []
    page.on('request', (req) => {
      const url = req.url()
      if (req.method() === 'GET' && url.includes('/api/v1/files/') && /[?&]search=/.test(url)) {
        searched.push(url)
      }
    })

    await gotoApp(page, '/data')
    const rows = page.locator('.content-section:visible .el-table .el-table__row')
    await expect(rows.first()).toBeVisible({ timeout: 15_000 })
    const search = page.locator('.file-list-tab input[placeholder*="搜索"]')
    await search.click()

    // 间隔刻意取 350ms/键：**唯一能分开 300ms 与 500ms 两档防抖的取值**。
    // 6 键共 6 次键入，相邻间隔 350ms ——
    //   旧实现（300ms 尾沿防抖，`5121a9b6` 之前的回归值）：每次键入后 300ms 就发，
    //     而下一键 350ms 才到 ⇒ 每键各发一发，共 **6 发**（search=B / BP / … / BPD932）；
    //   新实现（500ms，FileListToolbar.vue:193）：350ms < 500ms，连打期间计时器被不断重置，
    //     零请求，直到最后一键后 500ms 才发 ⇒ **1 发**。
    // 所以这条断言不是「尾沿防抖都能过」的空转门：把 500 改回 300 必红（探针：6 发）。
    await search.pressSequentially('BPD932', { delay: 350 })
    await expect(rows.filter({ hasText: ETS88 })).toBeVisible({ timeout: 15_000 })
    await page.waitForTimeout(800)
    expect(searched).toHaveLength(1)
    // 还要钉住发的是「完整词」：只发一发但发的是半截（如按首键就发）同样算回归。
    expect(searched[0]).toContain('search=BPD932')
  })

  test('@p1 Enter 停顿后仍重查，清除立即请求', async ({ page }) => {
    type Req = { url: string; at: number }
    const requests: Req[] = []
    page.on('request', (req) => {
      if (req.method() === 'GET' && /\/api\/v1\/files\/\?/.test(req.url())) {
        requests.push({ url: req.url(), at: Date.now() })
      }
    })

    await gotoApp(page, '/data')
    const rows = page.locator('.content-section:visible .el-table .el-table__row')
    await expect(rows.first()).toBeVisible({ timeout: 15_000 })
    const search = page.locator('.file-list-tab input[placeholder*="搜索"]')
    await search.click()

    const searchCount = () => requests.filter((r) => /[?&]search=/.test(r.url)).length

    // 防抖先生效（连打发一发），然后停顿 >500ms —— 此时没有待发值
    await search.pressSequentially('BPD932', { delay: 40 })
    await expect(rows.filter({ hasText: ETS88 })).toBeVisible({ timeout: 15_000 })
    await page.waitForTimeout(700)
    const before = searchCount()
    expect(before).toBe(1)

    // Enter 是显式动作：停顿后同词也要再发一发（flush(true) 跳过同值抑制）
    await search.press('Enter')
    await expect.poll(searchCount, { timeout: 5_000 }).toBe(before + 1)

    // 清除必须立即发（远早于 500ms 防抖）；清空后那一发不带 search
    await search.hover()
    const clearIcon = page.locator('.file-list-tab .search-input .el-input__clear')
    await expect(clearIcon).toBeVisible()
    const beforeClear = requests.length
    const clickedAt = Date.now()
    await clearIcon.click()
    await expect.poll(() => requests.length, { timeout: 5_000 }).toBeGreaterThan(beforeClear)
    const clearReq = requests.slice(beforeClear).find((r) => !/[?&]search=/.test(r.url))
    expect(clearReq).toBeTruthy()
    expect(clearReq!.at - clickedAt).toBeLessThan(450)
    // 清空后回到未过滤列表：至少一行（具体是哪 20 条取决于排序，不作断言）
    await expect(rows.first()).toBeVisible({ timeout: 15_000 })
  })

  test('@p1 旧搜索响应不覆盖新结果（取消保序）', async ({ page }) => {
    await gotoApp(page, '/data')
    const rows = page.locator('.content-section:visible .el-table .el-table__row')
    await expect(rows.first()).toBeVisible({ timeout: 15_000 })
    const search = page.locator('.file-list-tab input[placeholder*="搜索"]')

    // 第一发（BPD93204：ETS88 文件 + 12 个批次 E 文件）在路由层被拖 1500ms。
    // 这里**不能等它的响应**：新搜索要在它落地之前发出去，才测得到 abort/丢弃。
    let firstSent = false
    await page.route('**/api/v1/files/?*', async (route) => {
      if (/[?&]search=BPD93204\b/.test(route.request().url())) {
        firstSent = true
        await new Promise((r) => setTimeout(r, 1500))
        try { await route.continue() } catch { /* 已被前端 abort */ }
        return
      }
      await route.continue()
    })

    await search.fill('BPD93204')
    await expect.poll(() => firstSent, { timeout: 5_000 }).toBe(true)
    // 第二发在慢响应还挂着时出发：useAsyncData 会 abort 上一发并丢弃过期序号
    await Promise.all([waitSearchLanded(page, 'C01F40'), search.fill('C01F40')])
    const ctaRow = rows.filter({ hasText: CTA_FRAGMENT })
    await expect(ctaRow).toBeVisible({ timeout: 15_000 })
    await expect(rows).toHaveCount(1, { timeout: 15_000 })
    // 等第一发慢响应落地（若未被 abort）：列表不得被覆盖回 BPD93204 的结果集
    await page.waitForTimeout(2_000)
    await expect(ctaRow).toBeVisible()
    await expect(rows.filter({ hasText: ETS88 })).toHaveCount(0)
    await expect(rows).toHaveCount(1)
  })

  test('@p1 搜索失败清空列表，解除故障后恢复', async ({ page }) => {
    await gotoApp(page, '/data')
    const rows = page.locator('.content-section:visible .el-table .el-table__row')
    await expect(rows.first()).toBeVisible({ timeout: 15_000 })
    const search = page.locator('.file-list-tab input[placeholder*="搜索"]')

    let fail = true
    await page.route('**/api/v1/files/?*', async (route) => {
      if (fail && /[?&]search=FAILME\b/.test(route.request().url())) {
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ code: 'server_error', message: 'e2e forced failure' }),
        })
        return
      }
      await route.continue()
    })

    // 失败清空：从「有行」等到 0 行（不是空表起步的假绿）
    await Promise.all([waitSearchLanded(page, 'FAILME'), search.fill('FAILME')])
    await expect(rows).toHaveCount(0, { timeout: 15_000 })

    // 解除故障后同一入口再搜，结果集必须恢复（含 ETS88 文件）
    fail = false
    await Promise.all([waitSearchLanded(page, 'BPD93204'), search.fill('BPD93204')])
    await expect(rows.filter({ hasText: ETS88 })).toBeVisible({ timeout: 15_000 })
  })
})
