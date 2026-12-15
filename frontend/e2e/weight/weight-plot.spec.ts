/**
 * 权重工作台的 T3 接线证明（testing-gates §2 冲突裁决：组合判据在 T1/T2 不在浏览器里点）。
 * 覆盖：三格式混选导入、组别默认分配、对比模式出现、图表渲染、图例/槽位开关、测试项全选/清空、下钻、明细页签、清空工作区、坏源隔离。
 * （导出下载断言在各导出端点与导出菜单落地后由 Task 16 统一补：本任务时 xlsx 端点尚未存在。）
 * 定向单跑必须带 `--project=P1`（项目按标签收例）。
 */
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'
import { gotoApp } from '../helpers/nav'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const FIXTURES = path.join(__dirname, '..', '..', '..', 'test', 'fixtures', 'weight')
const TRIM = path.join(FIXTURES, 'trim_weight_ci.csv')
const DATALOG = path.join(FIXTURES, 'trim_weight_datalog_ci.csv')
const TABLE = path.join(FIXTURES, 'trim_weight_table_ci.csv')
const BAD = path.join(__dirname, 'fixtures', 'bad-length.csv')

test.describe('@p1 权重工作台', { tag: ['@p1'] }, () => {
  test('三格式混选、组别、图表三态、下钻、明细与清空', async ({ page }) => {
    const consoleErrors: string[] = []
    page.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push(m.text())
    })
    const chartTab = page.getByRole('tab', { name: /^图表/ })
    const tableTab = page.getByRole('tab', { name: /^数值明细/ })
    const rows = page.locator('[data-testid="weight-rows"] .el-table__row')

    await gotoApp(page, '/weight')
    await expect(page.getByTestId('weight-empty-hint')).toBeVisible()

    // 单文件 TrimTable：存量行为——14 项、每项 4 系列、均值开关 70↔56
    await page.locator('input[type="file"]').first().setInputFiles(TRIM)
    await expect(page.getByTestId('weight-chart')).toHaveCount(14)
    await expect(page.getByTestId('weight-chart').first()).toHaveAttribute('data-group', 'WT0001')
    await expect(page.getByTestId('weight-chart').first()).toHaveAttribute('data-series', '4/4')
    await expect(page.getByTestId('weight-chart').first()).toHaveAttribute('data-mode', 'single')
    await expect(page.locator('.weight-chip--group')).toHaveCount(14)
    const painted = page.locator('[data-testid="weight-chart"] canvas, [data-testid="weight-chart"] svg').first()
    await expect(painted).toBeVisible()

    const legendSwitch = page.getByTestId('weight-legend-switch')
    await expect(legendSwitch).toHaveAttribute('aria-checked', 'true')
    await legendSwitch.click()
    await expect(page.locator('[data-testid="weight-chart"][data-legend="off"]')).toHaveCount(14)
    await legendSwitch.click()
    await expect(page.locator('[data-testid="weight-chart"][data-legend="off"]')).toHaveCount(0)

    await expect(page.locator('.weight-chip--slot')).toHaveCount(4)
    await page.locator('.weight-chip--slot').filter({ hasText: '2' }).click()
    await expect(page.locator('[data-testid="weight-chart"][data-series="3/4"]')).toHaveCount(14)
    await page.locator('.weight-chip--slot').filter({ hasText: '2' }).click()
    await expect(page.locator('[data-testid="weight-chart"][data-series="4/4"]')).toHaveCount(14)

    // 测试项筛选的「清空 / 全选」（只影响可见项，不动工作区源文件；selectorIconGate 的按名锚点）。
    // 按名取值限定在筛选区容器内：workspace 那颗「清空文件」含同一子串，全局取值会撞严格模式。
    const filters = page.locator('.weight-filters')
    await filters.getByRole('button', { name: '清空' }).click()
    await expect(page.getByTestId('weight-chart')).toHaveCount(0)
    await expect(page.getByText('未选择测试项')).toBeVisible()
    await expect(page.getByTestId('weight-source-list')).toBeVisible()
    await filters.getByRole('button', { name: '全选' }).click()
    await expect(page.getByTestId('weight-chart')).toHaveCount(14)

    // 数值明细页签：v2 一次只显示一个测试项（默认第 1 项 WT0001：4 系列 + 均值行 = 5 行）
    await expect(tableTab).toContainText('5')
    await tableTab.click()
    await expect(page.getByTestId('weight-table-view')).toBeVisible()
    await expect(rows).toHaveCount(5)
    await expect(rows.getByText('WT0001_1', { exact: true })).toBeVisible()
    await expect(rows.getByText('WT0001_Avg', { exact: true })).toBeVisible()
    await expect(page.locator('[data-testid="weight-rows"] .mean-tag').first()).toBeVisible()
    await chartTab.click()

    const meanSwitch = page.getByTestId('weight-mean-switch')
    await meanSwitch.click()
    await tableTab.click()
    await expect(rows).toHaveCount(4)
    await expect(rows.getByText('WT0001_Avg', { exact: true })).toHaveCount(0)
    await chartTab.click()
    await meanSwitch.click()

    // 追加 datalog + 权重表 CSV：混选三格式；新源按默认组别 2 / 1 分配
    await page.locator('input[type="file"]').first().setInputFiles([DATALOG, TABLE])
    const sourceList = page.getByTestId('weight-source-list')
    await expect(page.locator('.weight-source')).toHaveCount(3)
    await expect(sourceList).toContainText('trim_weight_ci.csv')
    await expect(sourceList).toContainText('trim_weight_datalog_ci.csv')
    await expect(sourceList).toContainText('trim_weight_table_ci.csv')
    await expect(page.locator('.weight-source').nth(0).locator('.source-group-btn.is-checked')).toHaveText('组1')
    await expect(page.locator('.weight-source').nth(1).locator('.source-group-btn.is-checked')).toHaveText('组2')
    await expect(page.locator('.weight-source').nth(2).locator('.source-group-btn.is-checked')).toHaveText('组1')

    // 双组非空 → 对比模式：出现组别 chips，图表改双均值
    await expect(page.locator('.weight-chip--batch')).toHaveCount(2)
    await expect(page.getByTestId('weight-chart').first()).toHaveAttribute('data-mode', 'compare')
    await expect(page.locator('.weight-chip--group').filter({ hasText: /^BG$/ })).toHaveCount(1)
    await expect(page.locator('.weight-chip--group').filter({ hasText: /^OSC$/ })).toHaveCount(1)

    // 下钻：BG 卡合并后 6 条系列（3 datalog + 3 权重表），对比模式默认只画均值；勾选一条后 data-series 1/6
    const bgChart = page.locator('[data-testid="weight-chart"][data-group="BG"]')
    await bgChart.locator('[data-testid="weight-drilldown"] summary').click()
    await bgChart.locator('.drill-item').first().click()
    await expect(bgChart).toHaveAttribute('data-series', '1/6')
    await expect(bgChart.locator('canvas, svg').first()).toBeVisible()

    // 对比总览页签（仅双组非空时出现）：BG 同时含两组数据 → 1 张对比卡
    const compareTab = page.getByRole('tab', { name: /^对比总览/ })
    await expect(compareTab).toBeVisible()
    await compareTab.click()
    await expect(page.getByTestId('weight-compare-overview')).toBeVisible()
    const compareCard = page.getByTestId('weight-compare-card')
    await expect(compareCard).toHaveCount(1)
    await expect(compareCard).toHaveAttribute('data-item', 'BG')
    await expect(compareCard).toContainText('max|Δ|')
    await page.getByTestId('weight-compare-only-diff').check()
    await expect(compareCard).toHaveCount(1)
    await compareCard.click()
    await expect(page.getByRole('tab', { name: /^图表/ })).toHaveClass(/is-active/)
    await expect(bgChart).toBeVisible()

    // 统计与质量页签：默认选中第 1 项（WT0001，宽 16 → 16 行）；离群开关触发重新解析
    const statsTab = page.getByRole('tab', { name: /^统计与质量/ })
    await statsTab.click()
    await expect(page.getByTestId('weight-stats-table')).toBeVisible()
    await expect(page.getByTestId('weight-quality-panel')).toBeVisible()
    await expect(page.locator('[data-testid="weight-stats-table"] .el-table__row')).toHaveCount(16)
    await expect(page.getByTestId('weight-quality-filtered')).toBeVisible()
    const outlierSwitch = page.getByTestId('weight-outlier-switch')
    await expect(outlierSwitch).toHaveAttribute('aria-checked', 'false')
    await outlierSwitch.click()
    await expect(outlierSwitch).toHaveAttribute('aria-checked', 'true')
    await expect(page.locator('[data-testid="weight-stats-table"] .el-table__row')).toHaveCount(16)

    // 导出 Excel / Trim Table / 对比 CSV（菜单项；waitForEvent 必须先注册）
    const dlXlsx = page.waitForEvent('download', { timeout: 30_000 })
    await page.getByTestId('weight-export-menu').click()
    await page.getByTestId('weight-export-xlsx').click()
    expect((await dlXlsx).suggestedFilename())
      .toMatch(/^Weight_Plot_trim_weight_ci_\d{8}\.xlsx$/)

    const dlTrim = page.waitForEvent('download', { timeout: 30_000 })
    await page.getByTestId('weight-export-menu').click()
    await page.getByTestId('weight-export-trimtable').click()
    expect((await dlTrim).suggestedFilename())
      .toMatch(/^Weight_TrimTable_trim_weight_ci_\d{8}\.txt$/)

    const dlCmp = page.waitForEvent('download', { timeout: 30_000 })
    await page.getByTestId('weight-export-menu').click()
    await page.getByTestId('weight-export-compare-csv').click()
    expect((await dlCmp).suggestedFilename())
      .toMatch(/^Weight_Compare_trim_weight_ci_\d{8}\.csv$/)

    const dlReport = page.waitForEvent('download', { timeout: 30_000 })
    await page.getByTestId('weight-export-menu').click()
    await page.getByTestId('weight-export-report').click()
    expect((await dlReport).suggestedFilename())
      .toMatch(/^Weight_Report_trim_weight_ci_\d{8}\.html$/)

    // 清空工作区 → 只剩单 TrimTable（导出下载由 Task 16 在菜单与端点就位后覆盖）
    await page.getByTestId('weight-clear-all').click()
    await expect(page.getByTestId('weight-chart')).toHaveCount(0)
    await expect(page.getByTestId('weight-empty-hint')).toBeVisible()
    await page.locator('input[type="file"]').first().setInputFiles(TRIM)
    await expect(page.getByTestId('weight-chart')).toHaveCount(14)

    expect(consoleErrors, consoleErrors.join('\n')).toEqual([])
  })

  test('坏源只标记该源，现图保留', async ({ page }) => {
    await gotoApp(page, '/weight')
    await page.locator('input[type="file"]').first().setInputFiles(TRIM)
    await expect(page.locator('.weight-chip--group')).toHaveCount(14)
    await page.locator('input[type="file"]').first().setInputFiles(BAD)
    const badRow = page.locator('.weight-source.is-error')
    await expect(badRow).toHaveCount(1)
    await expect(badRow).toContainText('第 2 行')
    await expect(page.locator('.weight-source')).toHaveCount(2)
    await expect(page.getByTestId('weight-chart')).toHaveCount(14)
  })
})
