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
 * 竞态防护：切档/切开关后 ECharts 的重绘是异步的，读一次 option 很容易拿到**上一档**
 * 的那份（断言在旧 option 上假红/假绿）。所有读取都走 `waitOption`，判据用目标档位的
 * 系列名/线标签轮询，而不是固定睡眠。
 *
 * R2④：waitForResponse 一律在触发动作之前注册，predicate 精确到请求体的 range_type。
 */

const SINGLE = '.single-param-tab'
/** 直方图那一个 dock 里的图表容器（同屏还有序列/QQ/箱线，必须限定） */
const HIST_HOST = `${SINGLE} [data-chart-key="hist"] .chart-container`
const HIST_TEXT = `${HIST_HOST} text`

interface AxisBounds { min: number; max: number }

/** 6 位小数取整：与输入框 `precision=6` 及 JSON 序列化（无尾零）一致 */
const r6 = (v: number) => Math.round(v * 1e6) / 1e6

/** 读一次 ECharts option（实例属性挂在容器本体上；容器可能因 renderer 重建） */
async function readOptionOnce(page: Page): Promise<any | null> {
  return page.evaluate((sel) => {
    const dom = document.querySelector(sel)
    const chart = (dom as any)?.__echartsInstance__
    return chart ? chart.getOption() : null
  }, HIST_HOST)
}

/**
 * 轮询到 option 满足 *ready* 再返回。
 * 切档/切开关后 ECharts 的重绘与请求-渲染都是异步的，读一次会拿到上一档的 option；
 * 判据用目标档位的系列名/线标签，不用定时睡眠。
 */
async function waitOption(
  page: Page,
  ready: (option: any) => boolean,
  what: string,
  timeout = 20_000,
): Promise<any> {
  const deadline = Date.now() + timeout
  let last: any = null
  while (Date.now() < deadline) {
    last = await readOptionOnce(page)
    if (last && ready(last)) return last
    await page.waitForTimeout(100)
  }
  const detail = `上次读到的系列：${JSON.stringify(seriesNames(last ?? {}))}`
  expect(last, `直方图 option 未在 ${timeout}ms 内出现：${what}`).not.toBeNull()
  expect(ready(last), `直方图 option 未在 ${timeout}ms 内进入期望状态：${what}（${detail}）`).toBe(true)
  return last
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
    const rdlOption = await waitOption(
      page,
      (o) => lineValue(o, 'LSL') != null && lineValue(o, 'USL') != null,
      'RDL 基线的 LSL/USL',
    )
    const lsl = lineValue(rdlOption, 'LSL')
    const usl = lineValue(rdlOption, 'USL')
    expect(lsl, 'RDL 档应有 LSL').not.toBeNull()
    expect(usl, 'RDL 档应有 USL').not.toBeNull()
    expect(seriesNames(rdlOption), 'RDL 档不该有范围组').not.toContain('范围限')
    const rdlAxis = axisBounds(rdlOption)

    // ---- 切 3 Sigma：RDL 线值不变 + S3 范围线叠加 + 轴覆盖两者 ----
    await switchRangeType(page, '3 Sigma', 'S3')
    const s3Option = await waitOption(
      page,
      (o) => lineValue(o, 'S3下限') != null && lineValue(o, 'S3上限') != null,
      'S3 档的范围线',
    )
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
    const drOption = await waitOption(
      page,
      (o) => lineValue(o, 'DR下限') != null && lineValue(o, 'DR上限') != null,
      'DR 档的范围线',
    )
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
    const backOption = await waitOption(
      page,
      (o) => lineValue(o, 'S3下限') == null && lineValue(o, 'DR下限') == null && !seriesNames(o).includes('范围限'),
      '回 RDL 后范围组消失',
    )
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

    // ---- Limit 关闭：轴不并入未显示的 RDL；CL 范围线仍在（范围端点恒参与） ----
    // 判据需要「范围窄于 RDL」：切 CustomLimit 把窗口收到 RDL 内侧 45%~55%
    // （CL 档按自定义限重新分箱，bins 必落在窗口内）。RDL 比范围宽的例子是
    // Kelvin_VIN 的 [0,10]；换夹具时这里用上面读到的真实 lsl/usl 现算，不写死数字。
    await switchRangeType(page, 'CustomLimit', 'CL')
    const clInputs = page.locator(`${SINGLE} .custom-limit-inputs .el-input-number input`)
    await expect(clInputs.nth(0)).toBeVisible({ timeout: 10_000 })
    const clLow = r6(lsl! + (usl! - lsl!) * 0.45)
    const clHigh = r6(lsl! + (usl! - lsl!) * 0.55)
    const clResp = page.waitForResponse(
      (r) =>
        r.url().includes('/analysis/histogram/') &&
        r.request().method() === 'POST' &&
        (r.request().postData() || '').includes(`"custom_low":${clLow}`) === true &&
        (r.request().postData() || '').includes(`"custom_high":${clHigh}`) === true &&
        r.status() === 200,
      { timeout: 30_000 },
    )
    await clInputs.nth(0).fill(String(clLow))
    await clInputs.nth(0).blur()
    await waitLoadingGone(page.locator(SINGLE))
    await clInputs.nth(1).fill(String(clHigh))
    await clInputs.nth(1).blur()
    await clResp
    await waitLoadingGone(page.locator(SINGLE))
    const clOption = await waitOption(
      page,
      (o) => lineValue(o, 'CL Low') === clLow && lineValue(o, 'CL High') === clHigh,
      'CL 自定义限线（CL Low/High）',
    )
    // CL 档收敛为单组：范围线就是「自定义限」，不再额外追加「范围限」组
    expect(seriesNames(clOption), 'CL 档不该再出范围组').not.toContain('范围限')
    const clAxis = axisBounds(clOption)
    expect(clAxis.min, 'Limit 勾选时轴覆盖 RDL 下限').toBeLessThanOrEqual(lsl!)
    expect(clAxis.max, 'Limit 勾选时轴覆盖 RDL 上限').toBeGreaterThanOrEqual(usl!)

    const limitCheckbox = page.locator(`${SINGLE} .config-checkboxes .el-checkbox`).filter({ hasText: 'Limit' })
    await expect(limitCheckbox, 'Limit 应默认勾选').toHaveClass(/is-checked/)
    await limitCheckbox.click()
    await expect(limitCheckbox, '取消后应为未选中态').not.toHaveClass(/is-checked/)
    const limitOffOption = await waitOption(
      page,
      (o) => !seriesNames(o).includes('规格限'),
      '取消 Limit 后规格限组消失',
    )
    expect(lineValue(limitOffOption, 'LSL'), 'Limit 关闭后 LSL 线不该再画').toBeNull()
    expect(lineValue(limitOffOption, 'USL'), 'Limit 关闭后 USL 线不该再画').toBeNull()
    expect(lineValue(limitOffOption, 'CL Low'), 'CL 范围线不受 Limit 开关影响').toBe(clLow)
    expect(lineValue(limitOffOption, 'CL High'), 'CL 范围线不受 Limit 开关影响').toBe(clHigh)
    // 不是「轴有变化即可」：bins 与范围端点都在 [clLow, clHigh] 内，轴必须收进 RDL 内侧，
    // 即未显示的 RDL 两端不再参与并集。
    const limitOffAxis = axisBounds(limitOffOption)
    expect(limitOffAxis.min, `Limit 关闭后轴不得并入未显示的 RDL 下限 ${lsl}`).toBeGreaterThan(lsl!)
    expect(limitOffAxis.max, `Limit 关闭后轴不得并入未显示的 RDL 上限 ${usl}`).toBeLessThan(usl!)
    expect(limitOffAxis.min, '轴仍覆盖自定义下限').toBeLessThanOrEqual(clLow)
    expect(limitOffAxis.max, '轴仍覆盖自定义上限').toBeGreaterThanOrEqual(clHigh)
    for (const label of ['CL Low', 'CL High']) {
      await expect(
        page.locator(HIST_TEXT).filter({ hasText: label }).first(),
        `Limit 关闭后 SVG 仍应显示 ${label}`,
      ).toBeVisible({ timeout: 10_000 })
    }

    // 重新勾选 → 轴恢复覆盖 RDL（「并集只在 Limit 勾选时并入 RDL」的闭环）
    await limitCheckbox.click()
    await expect(limitCheckbox, '重新勾选后应为选中态').toHaveClass(/is-checked/)
    const limitOnOption = await waitOption(
      page,
      (o) => seriesNames(o).includes('规格限') && lineValue(o, 'LSL') != null,
      '重新勾选 Limit 后规格限组恢复',
    )
    const limitOnAxis = axisBounds(limitOnOption)
    expect(limitOnAxis.min, '重新勾选 Limit 后轴恢复覆盖 RDL 下限').toBeLessThanOrEqual(lsl!)
    expect(limitOnAxis.max, '重新勾选 Limit 后轴恢复覆盖 RDL 上限').toBeGreaterThanOrEqual(usl!)
  })
})
