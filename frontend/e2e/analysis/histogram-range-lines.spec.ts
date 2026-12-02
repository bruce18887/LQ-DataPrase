import { test, expect, type Page } from '@playwright/test'
import { gotoApp } from '../helpers/nav'
import { ensureChartToggles, selectAnalysisFile, selectParamWithSpecLimits } from '../helpers/params'
import { isolateChartSettings, waitLoadingGone } from '../helpers/charts'
import { RECOMMENDED } from '../fixtures/test-data'

/**
 * B2 需求 5：直方图切范围类型后，RDL 的 LSL/USL 线恒在、值不变；叠加当前档位的
 * 范围线（DR/CL/S3/S4/S6，紫色）；X 轴取「bin ∪ RDL ∪ 范围」并集 + padding；
 * 回 RDL 后范围线消失（范围组只认非 RDL 档）。
 *
 * 断言口径：
 *  - 「线」读 ECharts option（`xAxis` 值、series 名、markLine label），不靠像素；
 *  - 「可见」读 SVG <text>（`isolateChartSettings(page, 'svg')` 钉住渲染器，默认也可能是 canvas）。
 *
 * R2④：waitForResponse 一律在触发动作之前注册，predicate 精确到请求体的 range_type。
 */

const SINGLE = '.single-param-tab'
/** 直方图那一个 dock 里的图表容器（同屏还有序列/QQ/箱线，必须限定） */
const HIST_HOST = `${SINGLE} [data-chart-key="hist"] .chart-container`
const HIST_TEXT = `${HIST_HOST} text`

interface AxisBounds { min: number; max: number }

/** 读 ECharts option（实例属性挂在容器本体上；容器可能因 renderer 重建，需轮询） */
async function readOption(page: Page): Promise<any | null> {
  for (let i = 0; i < 50; i++) {
    const option = await page.evaluate((sel) => {
      const dom = document.querySelector(sel)
      const chart = (dom as any)?.__echartsInstance__
      return chart ? chart.getOption() : null
    }, HIST_HOST)
    if (option) return option
    await page.waitForTimeout(100)
  }
  return null
}

function markLines(option: any): any[] {
  return (option?.series ?? []).flatMap((s: any) => s.markLine?.data ?? [])
}

/** 标记线值：按 label 文本取；缺线返回 null（0 是合法值，不能用真值判断） */
function lineValue(option: any, formatter: string): number | null {
  const line = markLines(option).find((m: any) => m.label?.formatter === formatter)
  return line?.xAxis != null ? Number(line.xAxis) : null
}

function seriesNames(option: any): string[] {
  return (option?.series ?? []).map((s: any) => s.name)
}

function axisBounds(option: any): AxisBounds {
  const ax = option?.xAxis?.[0] ?? option?.xAxis
  return { min: Number(ax?.min), max: Number(ax?.max) }
}

/** 切范围类型：先注册响应（精确到 range_type），再点下拉 */
async function switchRangeType(page: Page, label: string, rangeType: string) {
  const select = page.locator(`${SINGLE} .config-section`).filter({ hasText: '范围类型' }).locator('.el-select').first()
  const resp = page.waitForResponse(
    (r) =>
      r.url().includes('/analysis/histogram/') &&
      r.request().method() === 'POST' &&
      (r.request().postData() || '').includes(`"range_type":"${rangeType}"`) === true &&
      r.status() === 200,
    { timeout: 30_000 },
  )
  await select.click()
  await page.locator('.el-select-dropdown__item:visible').filter({ hasText: label }).first().click()
  await resp
  await waitLoadingGone(page.locator(SINGLE))
}

test.describe('@p1 直方图范围类型限值线', { tag: ['@p1', '@analysis'] }, () => {
  test('RDL 线与范围线共存、轴覆盖两者，回 RDL 后范围线消失', async ({ page }) => {
    test.slow()
    // SVG 渲染器：下面要靠 <text> 判「标签真的画出来了」（默认 renderer 账号级持久，不赌）
    await isolateChartSettings(page, 'svg')

    await gotoApp(page, '/analysis')
    await selectAnalysisFile(page, RECOMMENDED.analysis)
    await expect(page.getByRole('tab', { name: /单文件分析/ })).toBeVisible({ timeout: 20_000 })
    await waitLoadingGone(page.locator(SINGLE))
    await ensureChartToggles(page, { hist: true, serial: false, qq: false, box: false })

    // 规格限必须是真实 RDL（CTA8280F 前几列的 'Min'/'Max' 后端返回 null，不画线）
    const param = await selectParamWithSpecLimits(page)
    test.skip(!param, '当前数据文件没有带真实规格限的参数')
    await waitLoadingGone(page.locator(SINGLE))
    await expect(page.locator(HIST_HOST)).toBeVisible({ timeout: 20_000 })

    // ---- RDL 基线：LSL/USL 在，无范围组 ----
    const rdlOption = await readOption(page)
    expect(rdlOption, '应能读到直方图 option').not.toBeNull()
    const lsl = lineValue(rdlOption, 'LSL')
    const usl = lineValue(rdlOption, 'USL')
    expect(lsl, 'RDL 档应有 LSL').not.toBeNull()
    expect(usl, 'RDL 档应有 USL').not.toBeNull()
    expect(seriesNames(rdlOption), 'RDL 档不该有范围组').not.toContain('范围限')
    const rdlAxis = axisBounds(rdlOption)

    // ---- 切 3 Sigma：RDL 线值不变 + S3 范围线叠加 + 轴覆盖两者 ----
    await switchRangeType(page, '3 Sigma', 'S3')
    const s3Option = await readOption(page)
    expect(s3Option, 'S3 档应能读到 option').not.toBeNull()
    expect(lineValue(s3Option, 'LSL'), '切 S3 后 LSL 值必须与 RDL 逐字相同').toBe(lsl)
    expect(lineValue(s3Option, 'USL'), '切 S3 后 USL 值必须与 RDL 逐字相同').toBe(usl)
    const s3Low = lineValue(s3Option, 'S3下限')
    const s3High = lineValue(s3Option, 'S3上限')
    expect(s3Low, 'S3 档应画 S3下限').not.toBeNull()
    expect(s3High, 'S3 档应画 S3上限').not.toBeNull()
    expect(seriesNames(s3Option), 'S3 档应有独立范围组系列').toContain('范围限')
    const s3Axis = axisBounds(s3Option)
    expect(s3Axis.min, 'X 轴下界应覆盖 RDL 与 S3 下限').toBeLessThanOrEqual(Math.min(lsl!, s3Low!))
    expect(s3Axis.max, 'X 轴上界应覆盖 RDL 与 S3 上限').toBeGreaterThanOrEqual(Math.max(usl!, s3High!))
    // 并集之外仍保留原有 padding（不是把线钉在轴边）
    expect(s3Axis.min).toBeLessThan(Math.min(lsl!, s3Low!))
    expect(s3Axis.max).toBeGreaterThan(Math.max(usl!, s3High!))
    // 两组标签同屏可见（SVG）
    for (const label of ['LSL', 'USL', 'S3下限', 'S3上限']) {
      await expect(page.locator(HIST_TEXT).filter({ hasText: label }).first(), `SVG 应显示 ${label}`)
        .toBeVisible({ timeout: 10_000 })
    }

    // ---- 切 Data Range：RDL 线仍在 + DR 范围线 + 轴覆盖两者 ----
    await switchRangeType(page, 'Data Range', 'DR')
    const drOption = await readOption(page)
    expect(drOption, 'DR 档应能读到 option').not.toBeNull()
    expect(lineValue(drOption, 'LSL'), '切 DR 后 LSL 值必须与 RDL 逐字相同').toBe(lsl)
    expect(lineValue(drOption, 'USL'), '切 DR 后 USL 值必须与 RDL 逐字相同').toBe(usl)
    const drLow = lineValue(drOption, 'DR下限')
    const drHigh = lineValue(drOption, 'DR上限')
    expect(drLow, 'DR 档应画 DR下限').not.toBeNull()
    expect(drHigh, 'DR 档应画 DR上限').not.toBeNull()
    expect(seriesNames(drOption)).toContain('范围限')
    const drAxis = axisBounds(drOption)
    expect(drAxis.min, 'X 轴下界应覆盖 RDL 与数据下限').toBeLessThanOrEqual(Math.min(lsl!, drLow!))
    expect(drAxis.max, 'X 轴上界应覆盖 RDL 与数据上限').toBeGreaterThanOrEqual(Math.max(usl!, drHigh!))
    for (const label of ['LSL', 'USL', 'DR下限', 'DR上限']) {
      await expect(page.locator(HIST_TEXT).filter({ hasText: label }).first(), `SVG 应显示 ${label}`)
        .toBeVisible({ timeout: 10_000 })
    }

    // ---- 回 RowDataLimit：范围组不画，且文本真消失（不是残留） ----
    await switchRangeType(page, 'RowDataLimit', 'RDL')
    const backOption = await readOption(page)
    expect(backOption, '回 RDL 应能读到 option').not.toBeNull()
    expect(seriesNames(backOption), '回 RDL 后不该有范围组').not.toContain('范围限')
    expect(lineValue(backOption, 'S3下限')).toBeNull()
    expect(lineValue(backOption, 'DR下限')).toBeNull()
    expect(lineValue(backOption, 'LSL'), '回 RDL 后 LSL 仍与基线相同').toBe(lsl)
    expect(lineValue(backOption, 'USL'), '回 RDL 后 USL 仍与基线相同').toBe(usl)
    const backAxis = axisBounds(backOption)
    expect(backAxis.min, '回 RDL 后轴应回到基线（与旧公式逐字一致）').toBeCloseTo(rdlAxis.min, 6)
    expect(backAxis.max).toBeCloseTo(rdlAxis.max, 6)
    await expect(page.locator(HIST_TEXT).filter({ hasText: 'S3下限' })).toHaveCount(0)
    await expect(page.locator(HIST_TEXT).filter({ hasText: 'DR下限' })).toHaveCount(0)
  })
})
