import { test, expect, type Page } from '@playwright/test'
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs'
import { gotoApp } from '../helpers/nav'
import { uploadFile } from '../helpers/upload'
import { cleanupQuiet, deleteFilesByNameQuiet } from '../helpers/cleanup'
import { loginAs } from '../helpers/auth'
import { expectChartRendered, waitLoadingGone } from '../helpers/charts'
import { ensureChartToggles, selectAnalysisFile, selectParam } from '../helpers/params'
import { SEEDED_FILES } from '../fixtures/test-data'

const PREFIX = 'e2e_excl_'
const SINGLE = '.single-param-tab'
const CSV = [
  'CTA8280F,',
  'Device Name,TEST_DEVICE,',
  '[Data]',
  'Index_No,Dut_No,Serial_No,Site_No,Dut_Pass,SW_Bin,X_COORD,Y_COORD,QR_Code,Test_Time,Data_Num,KELVIN_VIN,EDGE_HI,EDGE_LO,FIXED_EQ,',
  'Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,ohm,Unit,Unit,Unit,',
  'Min,Min,Min,Min,Min,Min,Min,Min,Min,Min,Min,0,0,0,1,',
  'Max,Max,Max,Max,Max,Max,Max,Max,Max,Max,Max,2,2,2,1,',
  '1,1,1,1,TRUE,1,0,0,None,4.1,10,1.0,2,0,1,',
  '2,1,2,1,TRUE,5,0,0,None,4.1,10,3.0,1,1,1,',
  '3,1,2,2,TRUE,1,0,0,None,4.2,10,1.5,0,2,1,',
  '4,1,3,1,TRUE,1,0,0,None,4.1,10,0.5,1,1,1,',
  '5,1,3,3,TRUE,7,0,0,None,4.1,10,5000.0,0,0,1,',
  '6,1,4,2,TRUE,5,0,0,None,4.1,10,2.5,2,0,1,',
  '7,1,5,1,TRUE,5,0,0,None,4.1,10,1.0,2,0,1,',
  '8,1,6,3,TRUE,5,0,0,None,4.3,10,,2,0,1,',
  '',
].join('\n')

let filename = ''
let csvPath = ''

function nValue(page: Page) {
  return page.locator('.stats-summary .stat-item')
    .filter({ has: page.locator('.stat-label', { hasText: /^N$/ }) })
    .locator('.stat-value')
}

async function openAnalysis(page: Page) {
  await gotoApp(page, '/analysis')
  await selectAnalysisFile(page, filename)
  await waitLoadingGone(page.locator(SINGLE))
  await selectParam(page, 'KELVIN_VIN')
  await waitLoadingGone(page.locator(SINGLE))
  await expectChartRendered(page.locator(`${SINGLE} [data-chart-key="hist"]`))
}

test.describe('分析数据排除', { tag: ['@p1', '@analysis'] }, () => {
  test.describe.configure({ mode: 'serial' })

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

  test('手动范围排除：N 下降、计数可见、清除恢复', async ({ page }) => {
    await openAnalysis(page)
    await expect(nValue(page)).toHaveText('7')
    await page.getByTestId('exclusion-rules-trigger').click()
    await page.locator('input[data-exclusion-lo]').fill('1000')
    const resp = page.waitForResponse((r) =>
      r.url().includes('/analysis/histogram/')
      && r.request().postData()?.includes('"value_range"') === true, { timeout: 20_000 })
    await page.getByTestId('exclusion-add-range').click()
    await resp
    await expect(nValue(page)).toHaveText('6')
    await expect(page.locator('[data-exclusion-rule]')).toHaveCount(1)
    await expect(page.locator('[data-exclusion-panel]')).toContainText('已排除 1 行')

    const clearResp = page.waitForResponse((r) =>
      r.url().includes('/analysis/histogram/')
      && r.request().postData()?.includes('"exclusions":[]') === true, { timeout: 20_000 })
    await page.getByTestId('exclusion-clear').click()
    await clearResp
    await expect(nValue(page)).toHaveText('7')
    await expect(page.locator('[data-exclusion-rule]')).toHaveCount(0)
  })

  test('快速选择 fail 芯片：< Min / > Max / 全部 Fail', async ({ page }) => {
    await openAnalysis(page)
    await page.getByTestId('exclusion-rules-trigger').click()
    const panel = page.locator('[data-exclusion-panel]')
    const n = nValue(page)

    // KELVIN_VIN 限值 [0,2]，夹具没有低于 0 的值：规则仍应被接受并出 chip，
    // 但 N 不变 —— 同时证明「< Min」不是复用闭区间策略。
    const belowResp = page.waitForResponse((r) =>
      r.url().includes('/analysis/histogram/')
      && r.request().postData()?.includes('"kind":"limit_fail"') === true
      && r.request().postData()?.includes('"side":"below"') === true,
    { timeout: 20_000 })
    await page.getByTestId('exclusion-fail-below').click()
    await belowResp
    await expect(panel).toContainText('KELVIN_VIN < Min')
    await expect(n).toHaveText('7')

    const clearBelow = page.waitForResponse((r) =>
      r.url().includes('/analysis/histogram/')
      && r.request().postData()?.includes('"exclusions":[]') === true,
    { timeout: 20_000 })
    await page.getByTestId('exclusion-clear').click()
    await clearBelow

    // > Max：3.0 / 5000 / 2.5 三颗；等于 2.0 的不算 fail。
    const aboveResp = page.waitForResponse((r) =>
      r.url().includes('/analysis/histogram/')
      && r.request().postData()?.includes('"side":"above"') === true,
    { timeout: 20_000 })
    await page.getByTestId('exclusion-fail-above').click()
    await aboveResp
    await expect(panel).toContainText('KELVIN_VIN > Max')
    await expect(n).toHaveText('4')
    await expect(panel).toContainText('已排除 3 行')

    const clearAbove = page.waitForResponse((r) =>
      r.url().includes('/analysis/histogram/')
      && r.request().postData()?.includes('"exclusions":[]') === true,
    { timeout: 20_000 })
    await page.getByTestId('exclusion-clear').click()
    await clearAbove

    const anyResp = page.waitForResponse((r) =>
      r.url().includes('/analysis/histogram/')
      && r.request().postData()?.includes('"side":"any"') === true,
    { timeout: 20_000 })
    await page.getByTestId('exclusion-fail-any').click()
    await anyResp
    await expect(panel).toContainText('KELVIN_VIN 全部 Fail')
    await expect(n).toHaveText('4')
  })

  test('直方图右键排除选中数据', async ({ page }) => {
    await openAnalysis(page)
    const host = `${SINGLE} [data-chart-key="hist"] .chart-b`
    await page.locator(host).evaluate((el) => el.scrollIntoView({ block: 'start' }))
    const box = await page.locator(host).boundingBox()
    expect(box).not.toBeNull()
    const b = box!
    await page.mouse.move(b.x + b.width * 0.82, b.y + b.height * 0.5)
    await page.mouse.down()
    await page.mouse.move(b.x + b.width * 0.97, b.y + b.height * 0.5, { steps: 8 })
    await page.mouse.up()
    await page.mouse.click(b.x + b.width * 0.9, b.y + b.height * 0.5, { button: 'right' })
    await expect(page.locator('[data-chart-context-menu]')).toBeVisible({ timeout: 20_000 })
    const resp = page.waitForResponse((r) =>
      r.url().includes('/analysis/histogram/')
      && r.request().postData()?.includes('"exclusions"') === true, { timeout: 20_000 })
    await page.locator('[data-menu-exclude-selection]').click()
    await resp
    // 直方图默认 RDL 分箱 ⇒ X 轴锁在 [0, 2]（resolve_bin_range），右侧框选触达轴右端
    // ⇒ 规则是 `KELVIN_VIN ∈ [≈1.8, +∞)`（D6：hi 无界）。排除按**值**判定，所以
    // 2.5 / 3.0 / 5000 三行（都在 RDL 上限 2 之外）一起被排除 ⇒ N = 7 - 3 = 4。
    // 这里不能断「只掉 1 行」：轴右端只到 2.24，圈不到 3.0 以上的值，除非改 fixture。
    await expect(nValue(page)).toHaveText('4')
    await expect(page.getByTestId('exclusion-rules-trigger')).toContainText('(1)')
    // 规则确实落在当前参数上（chip 文案单一来源 exclusionLabel）
    await page.getByTestId('exclusion-rules-trigger').click()
    await expect(page.locator('[data-exclusion-rule]')).toHaveCount(1)
    await expect(page.locator('[data-exclusion-rule]')).toContainText('KELVIN_VIN ∈ [')
  })

  test('全排除显示中性空态与清除入口', async ({ page }) => {
    await openAnalysis(page)
    await page.getByTestId('exclusion-rules-trigger').click()
    await page.locator('textarea[data-exclusion-serials]').fill('1 2 3 4 5 6 7 8')
    await page.getByTestId('exclusion-add-serials').click()
    await expect(page.getByTestId('exclusion-exhausted')).toBeVisible({ timeout: 20_000 })
    await expect(page.getByTestId('exclusion-clear-empty')).toBeVisible()
    await page.getByTestId('exclusion-clear-empty').click()
    // 空态消失 = 早退那一发已把 histErrorCode 一并清掉（规则已空，空态不得外溢）；
    // 触发器计数同步归零，参数列表那一发再带着「无排除」回来
    await expect(page.getByTestId('exclusion-exhausted')).toHaveCount(0)
    await expect(page.getByTestId('exclusion-rules-trigger')).toContainText('(0)')
    await waitLoadingGone(page.locator(SINGLE))
    await selectParam(page, 'KELVIN_VIN')
    await expect(nValue(page)).toHaveText('7')
  })

  test('切参数保留规则，切文件清空', async ({ page }) => {
    await openAnalysis(page)
    await page.getByTestId('exclusion-rules-trigger').click()
    await page.locator('input[data-exclusion-lo]').fill('1000')
    await page.getByTestId('exclusion-add-range').click()
    await expect(page.locator('[data-exclusion-rule]')).toHaveCount(1)

    await selectParam(page, 'EDGE_HI')
    await waitLoadingGone(page.locator(SINGLE))
    await expect(page.locator('[data-exclusion-rule]')).toHaveCount(1)
    await expect(nValue(page)).toHaveText('7')

    await selectAnalysisFile(page, SEEDED_FILES.GAGE_S1)
    await waitLoadingGone(page.locator(SINGLE))
    await expect(page.getByTestId('exclusion-rules-trigger')).toContainText('(0)')
  })

  test('序列图与箱线图请求继承排除规则', async ({ page }) => {
    await openAnalysis(page)
    await ensureChartToggles(page, { serial: true, box: true })
    await waitLoadingGone(page.locator(SINGLE))

    // 断言必须落在**规则生效后**发出的请求上：开关本身会先发一发不带规则的
    // 请求（coalesced 补发可能晚于下面的 waitForRequest 注册），只查
    // `"exclusions"` 会在那一发空数组上误绿。所以同时要求请求体带规则内容
    // （kind = value_range），且序列/箱线都是 POST JSON body。
    const serialReq = page.waitForRequest((r) =>
      r.url().includes('/analysis/serial_distribution/')
      && r.method() === 'POST'
      && r.postData()?.includes('"exclusions"') === true
      && r.postData()?.includes('"value_range"') === true, { timeout: 20_000 })
    const boxReq = page.waitForRequest((r) =>
      r.url().includes('/statistics/boxplot/')
      && r.method() === 'POST'
      && r.postData()?.includes('"exclusions"') === true
      && r.postData()?.includes('"value_range"') === true, { timeout: 20_000 })

    await page.getByTestId('exclusion-rules-trigger').click()
    await page.locator('input[data-exclusion-lo]').fill('1000')
    await page.getByTestId('exclusion-add-range').click()
    await serialReq
    await boxReq
  })
})
