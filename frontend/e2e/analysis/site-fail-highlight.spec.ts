import { test, expect, type Locator } from '@playwright/test'
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs'
import { gotoApp } from '../helpers/nav'
import { uploadFile } from '../helpers/upload'
import { cleanupQuiet, deleteFilesByNameQuiet } from '../helpers/cleanup'
import { loginAs } from '../helpers/auth'
import { waitLoadingGone } from '../helpers/charts'
import { selectAnalysisFile, selectParam } from '../helpers/params'

/**
 * SITE 统计 fail 行的用户可见形态（需求 9）：
 *  - light 保持原口径：12% 淡红底 + `--error` 红字；night 用深红底 + 白字
 *    （`--p-red-800`，白字对比度 ≈ 10.4:1）——高对比补救只属于深色主题；
 *  - hover 同色不掉 —— 用户报的「鼠标放上去就消失」根因是 night 全局
 *    `.el-table__body tr:hover > td.el-table__cell` 带着 `!important`，旧组件规则
 *    特异性不够且没有 `!important`，一悬停就被换成全局 hover 底色；
 *  - 行背景 transition 关闭 —— 切范围类型时旧行的淡红渐变会残留一瞬（0.25s）。
 *    只关 `.site-fail-row` 不够：行失去该类后会重新拿回 EP 的 0.25s 过渡，旧深红
 *    仍会渐变残留；2026-12-03 用户截图（淡红行）即此形态，故整表 td 都关；
 *  - 切范围类型后 `tr.site-fail-row` 集合必须等于最新 histogram 响应的
 *    `results[param].site_stats` 里 `FailCountNum > 0` 的 Site 集合（不残留）。
 *
 * 判据落点刻意是**计算值**而不是源码字符串：选择器是否仍命中（EP 把底色画在 td 上）、
 * `!important` 有没有压过全局 hover、transition 是否真的关掉，只有 getComputedStyle 能答。
 */

const PREFIX = 'e2e_site_fail_hl_'
const SINGLE = '.single-param-tab'
const PARAM = 'KELVIN_VIN'

/**
 * 4 个 Site 各 1 颗 die，值 [1, 1, 1, 10]，RDL 限 [0, 2]。
 *  - RDL：Site4（10 > 2）fail，其余 pass（「ALL Site」行也随 FailCountNum > 0 变 fail 行）；
 *  - S3：mean = 3.25、std(ddof=0) = 3.897 ⇒ 3σ = [-8.44, 14.94]，10 落在限内 ⇒ 不应再有 fail 行。
 */
const CSV = [
  'CTA8280F,',
  'Device Name,TEST_DEVICE,',
  '[Data]',
  'Index_No,Dut_No,Serial_No,Site_No,Dut_Pass,SW_Bin,X_COORD,Y_COORD,QR_Code,Test_Time,Data_Num,KELVIN_VIN,',
  'Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,ohm,',
  'Min,Min,Min,Min,Min,Min,Min,Min,Min,Min,Min,0,',
  'Max,Max,Max,Max,Max,Max,Max,Max,Max,Max,Max,2,',
  '1,1,1,1,TRUE,1,0,0,None,4.1,10,1.0,',
  '2,1,2,2,TRUE,1,0,0,None,4.1,10,1.0,',
  '3,1,3,3,TRUE,1,0,0,None,4.1,10,1.0,',
  '4,1,4,4,TRUE,5,0,0,None,4.1,10,10.0,',
  '',
].join('\n')

/** night token 计算色：--p-red-800 #991b1b + 白字 */
const FAIL_BG_NIGHT = 'rgb(153, 27, 27)'
const FAIL_FG_NIGHT = 'rgb(255, 255, 255)'
/** light 原口径：12% `--error`(#b91c1c) 淡红底 + 同色红字 */
const LIGHT_FAIL = { rgb: [185, 28, 28] as const, alpha: 0.12, fg: 'rgb(185, 28, 28)' }

type CellPaint = { bg: string; fg: string; transition: string }

/** 读 fail 行首列 td 的实际绘制属性（底色 / 文字色 / 过渡时长） */
function cellPaint(td: Locator): Promise<CellPaint> {
  return td.evaluate((el) => {
    const s = getComputedStyle(el)
    return { bg: s.backgroundColor, fg: s.color, transition: s.transitionDuration }
  })
}

type Rgba = { r: number; g: number; b: number; a: number }

/**
 * getComputedStyle 的 backgroundColor 在 color-mix 下序列化为
 * `color(srgb r g b / a)`（0–1 浮点 + alpha）；普通 rgb()/rgba() 一并支持。
 */
function parseColor(s: string): Rgba {
  const srgb = s.match(/^color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?\)$/)
  if (srgb) {
    return {
      r: Number(srgb[1]) * 255,
      g: Number(srgb[2]) * 255,
      b: Number(srgb[3]) * 255,
      a: srgb[4] === undefined ? 1 : Number(srgb[4]),
    }
  }
  const n = (s.match(/[\d.]+/g) ?? []).map(Number)
  return { r: n[0] ?? 0, g: n[1] ?? 0, b: n[2] ?? 0, a: n[3] ?? 1 }
}

/** 半透明底色先合成到白底（td 的父链是白色卡片），再做对比度 */
function overWhite(c: Rgba): [number, number, number] {
  return [
    c.r * c.a + 255 * (1 - c.a),
    c.g * c.a + 255 * (1 - c.a),
    c.b * c.a + 255 * (1 - c.a),
  ]
}

/** WCAG 相对亮度对比度；支持 rgb()/rgba()/color(srgb …) */
function contrastRatio(fg: string, bg: string): number {
  const lum = (c: number[]) => {
    const [r, g, b] = c.map((v) => {
      const x = v / 255
      return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const [hi, lo] = [lum(overWhite(parseColor(fg))), lum(overWhite(parseColor(bg)))]
    .sort((a, b) => b - a)
  return (hi + 0.05) / (lo + 0.05)
}

/** DOM 里当前带 site-fail-row 的 Site 名集合（首列文本） */
function domFailSites(table: Locator): Promise<string[]> {
  return table
    .locator('tr.site-fail-row')
    .evaluateAll((rows) => rows.map((r) => (r.querySelector('td')?.textContent ?? '').trim()))
}

test.describe('SITE 统计 fail 行高亮', { tag: ['@p1', '@analysis'] }, () => {
  let filename = ''
  let csvPath = ''

  test.beforeAll(async ({ browser }) => {
    filename = `${PREFIX}${Date.now()}.csv`
    csvPath = path.join(os.tmpdir(), filename)
    fs.writeFileSync(csvPath, CSV, 'utf-8')
    const page = await browser.newPage()
    await gotoApp(page, '/data')
    await page.locator('button').filter({ hasText: '上传文件' }).click()
    await uploadFile(page, csvPath)
    await expect(page.getByText(/上传成功/).first()).toBeVisible({ timeout: 60_000 })
    await page.close()
  })

  test.afterAll(async ({ browser }) => {
    cleanupQuiet(csvPath)
    const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] } })
    const page = await ctx.newPage()
    await loginAs(page, 'admin')
    await deleteFilesByNameQuiet(page, PREFIX)
    await ctx.close()
  })

  test('night 深红底白字 / light 淡红底红字、hover 不掉色、切 3 Sigma 后 fail 行集合与响应一致', async ({ page }) => {
    test.setTimeout(120_000)
    await page.addInitScript(() => localStorage.setItem('theme', 'night'))

    await gotoApp(page, '/analysis')
    await selectAnalysisFile(page, filename)
    await expect(page.getByRole('tab', { name: /单文件分析/ })).toBeVisible({ timeout: 20_000 })
    await waitLoadingGone(page.locator(SINGLE))
    await selectParam(page, PARAM)
    await waitLoadingGone(page.locator(SINGLE))

    const table = page.locator('[data-site-stats]')
    await expect(table).toBeVisible({ timeout: 15_000 })
    const failRow = table.locator('tr.site-fail-row').filter({ hasText: 'Site4' }).first()
    await expect(failRow, 'RDL 限 [0, 2] 下 Site4（值 10）应是 fail 行').toBeVisible({ timeout: 15_000 })
    const td = failRow.locator('td.el-table__cell').first()

    // ---- night：深红底 + 白字 ----
    await expect
      .poll(async () => (await cellPaint(td)).bg, {
        timeout: 10_000,
        message: 'night fail 行底色应为 --p-red-800（rgb(153, 27, 27)）',
      })
      .toBe(FAIL_BG_NIGHT)
    const nightPaint = await cellPaint(td)
    expect(nightPaint.fg, 'night fail 行文字应为白色').toBe(FAIL_FG_NIGHT)
    expect(nightPaint.transition, 'fail 行关闭背景过渡（防切范围时渐变残留）').toBe('0s')
    expect(
      contrastRatio(nightPaint.fg, nightPaint.bg),
      `night 白字/深红底对比度应 ≥ 3（fg=${nightPaint.fg} bg=${nightPaint.bg}）`,
    ).toBeGreaterThanOrEqual(3)

    // ---- night hover：颜色不变（用户报的「鼠标放上去就消失」） ----
    await failRow.hover()
    await expect
      .poll(async () => (await cellPaint(td)).bg, {
        timeout: 5_000,
        message: 'night hover 后 fail 行底色不应被全局 hover 规则改掉',
      })
      .toBe(FAIL_BG_NIGHT)

    // ---- light：原口径 12% 淡红底 + 红字（深色主题才需要深红白字） ----
    await page.getByRole('button', { name: '切换到浅色模式' }).click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
    await expect
      .poll(async () => (await cellPaint(td)).fg, {
        timeout: 10_000,
        message: 'light fail 行文字应为 --error（rgb(185, 28, 28)）',
      })
      .toBe(LIGHT_FAIL.fg)
    const lightPaint = await cellPaint(td)
    const lightBg = parseColor(lightPaint.bg)
    expect(lightBg.r, `light fail 行底色应是 12% 淡红（bg=${lightPaint.bg}）`)
      .toBeCloseTo(LIGHT_FAIL.rgb[0], 0)
    expect(lightBg.g).toBeCloseTo(LIGHT_FAIL.rgb[1], 0)
    expect(lightBg.b).toBeCloseTo(LIGHT_FAIL.rgb[2], 0)
    expect(lightBg.a, 'light 底色保持 12% 透明度（原口径）').toBeCloseTo(LIGHT_FAIL.alpha, 2)
    expect(lightPaint.transition, 'light 下同样关闭背景过渡').toBe('0s')
    expect(
      contrastRatio(lightPaint.fg, lightPaint.bg),
      `light 红字/淡红底对比度应 ≥ 4.5（fg=${lightPaint.fg} bg=${lightPaint.bg}）`,
    ).toBeGreaterThanOrEqual(4.5)

    // ---- light hover：颜色不变（保留 B1 的 hover 覆盖；原口径不再被全局 hover 换掉） ----
    await failRow.hover()
    await expect
      .poll(async () => (await cellPaint(td)).bg, {
        timeout: 5_000,
        message: 'light hover 后 fail 行底色不应改变',
      })
      .toBe(lightPaint.bg)

    // ---- 切范围类型 3 Sigma：fail 行集合与最新响应一致（不残留） ----
    const histP = page.waitForResponse(
      (r) =>
        r.url().includes('/analysis/histogram/') &&
        r.request().method() === 'POST' &&
        (r.request().postData() ?? '').includes('"S3"') &&
        r.status() < 500,
      { timeout: 30_000 },
    )
    const panel = page.locator(`${SINGLE} .left-panel`)
    await panel.locator('.el-select').filter({ hasText: 'RowDataLimit' }).first().click()
    await page
      .locator('.el-select-dropdown__item:visible')
      .filter({ hasText: '3 Sigma' })
      .first()
      .click()

    const resp = await histP
    const sent = JSON.parse(resp.request().postData() || '{}')
    expect(sent.range_type, 'waitForResponse 拿到的应是 S3 那一发请求').toBe('S3')

    const body = await resp.json()
    const siteRows: { Site: string; FailCountNum?: number }[] =
      body?.results?.[PARAM]?.site_stats ?? []
    expect(siteRows.length, 'S3 响应的 site_stats 应非空').toBeGreaterThan(0)
    const expectedFailSites = siteRows
      .filter((r) => (r.FailCountNum ?? 0) > 0)
      .map((r) => r.Site)

    // 正向锚点（评审 Minor-2）：它真正关掉的假绿是「表格根本没渲染」——siteStats
    // 为空时组件走 v-else 不渲染 <el-table>，domFailSites 读到的空集合与响应里空的
    // fail 集合会「两边都空」地对上。这里证明表格按本次 S3 响应渲染了 siteRows.length
    // 行（只断行数与该响应一致，不断言行是这一批新增的），再比 fail 集合。
    await expect(table.locator('tbody tr.el-table__row')).toHaveCount(siteRows.length, {
      timeout: 15_000,
    })

    expect(
      expectedFailSites,
      `S3 下 3σ 区间覆盖值 10（${PARAM}），不应再有 fail Site`,
    ).toEqual([])

    await expect
      .poll(async () => domFailSites(table), {
        timeout: 15_000,
        message: '切到 3 Sigma 后 DOM 的 site-fail-row 集合应与响应一致（不残留旧行）',
      })
      .toEqual(expectedFailSites)

    // 旧 fail 行（Site4）失去 site-fail-row 后，td 不能拿回 EP 的 0.25s 背景过渡；
    // 否则深红会渐变残留成淡红（2026-12-03 用户截图）。
    const formerFailTd = table
      .locator('tbody tr.el-table__row').filter({ hasText: 'Site4' }).first()
      .locator('td.el-table__cell').first()
    await expect
      .poll(async () => (await cellPaint(formerFailTd)).transition, {
        timeout: 5_000,
        message: '非 fail 行也必须关闭背景过渡（否则切范围时旧红底淡出残留）',
      })
      .toBe('0s')
  })
})
