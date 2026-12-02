import { test, expect, type Page } from '@playwright/test'
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs'
import { gotoApp } from '../helpers/nav'
import { uploadFile } from '../helpers/upload'
import { cleanupQuiet } from '../helpers/cleanup'
import { isolateChartSettings, waitLoadingGone } from '../helpers/charts'
import { selectAnalysisFile, selectParam, enableChartAndWait } from '../helpers/params'

/**
 * B2 需求 5（序列分布半边）：切范围类型后，规格限恒为 RDL 原限（LSL/USL 值与标题
 * `Limit [...]` 徽标都不动），当前档位另画一对紫「范围限」（`${档位}下限/上限`）；
 * **Y 轴取「RDL ∪ 范围」并集**，于是两组线同屏可见、都不被钳到轴边。
 *
 * 为什么必须开浏览器：T2（test/unit/serialAxisRange.spec.ts）只能证明纯函数给出的
 * 边界对；「ECharts 真按这对边界渲染、两组 markLine 标签真的画出来、切档后读到的是
 * 新一档而不是上一档」只有真实渲染能给。判据读 ECharts option（线的值/系列名/轴
 * 范围）+ SVG `<text>`（标签真的可见），不靠像素。
 *
 * 夹具：`serial-fail-count.spec.ts` 的 KELVIN_VIN（8 行 → 6 颗 die，RDL [0, 2]）。
 * 该夹具的两个特性正好当承重判据：
 *  - 有一颗 5000 的复测 fail（anchor=2 贴顶），S3/DR 的窗口因此远宽于 RDL ⇒
 *    「轴是否并进 RDL」在 option 里是数量级之差，不会假绿；
 *  - RDL 是固定 [0, 2]，标题徽标可逐字断言 `Limit [0.0000, 2.0000]`（切档不许变）。
 *
 * 竞态防护（同 histogram-range-lines.spec.ts）：切档后 ECharts 重绘是异步的，读一次
 * option 会拿到上一档那份 ⇒ 所有读取都走 `waitOption`，判据用目标档位的系列名/线标签
 * 轮询；`waitForResponse` 一律在点下拉**之前**注册，且 predicate 精确到 `range_type`。
 */

const SINGLE = '.single-param-tab'
const SERIAL_WRAP = `${SINGLE} .serial-chart-wrapper`
/** ECharts 实例挂在画布容器本体上（与 helpers/params.ts 的 SERIAL_CANVAS 同源） */
const SERIAL_HOST = `${SERIAL_WRAP} div[_echarts_instance_]`
const SERIAL_TEXT = `${SERIAL_WRAP} text`

/** 8 行 → 6 颗 die（KELVIN_VIN 限值 [0,2]）：重测对 ×2 + 跨项 fail + 无值 fail + 超高值 5000 */
const FAIL_CSV = [
  'CTA8280F,',
  'Device Name,TEST_DEVICE,',
  '[Data]',
  'Index_No,Dut_No,Serial_No,Site_No,Dut_Pass,SW_Bin,X_COORD,Y_COORD,QR_Code,Test_Time,Data_Num,KELVIN_VIN,',
  'Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,ohm,',
  'Min,Min,Min,Min,Min,Min,Min,Min,Min,Min,Min,0,',
  'Max,Max,Max,Max,Max,Max,Max,Max,Max,Max,Max,2,',
  '1,1,1,1,TRUE,1,0,0,None,4.1,10,1.0,',
  '2,1,2,1,TRUE,5,0,0,None,4.1,10,3.0,',
  '3,1,2,1,TRUE,1,0,0,None,4.2,10,1.5,',
  '4,1,3,1,TRUE,1,0,0,None,4.1,10,0.5,',
  '5,1,3,1,TRUE,7,0,0,None,4.1,10,5000.0,',
  '6,1,4,1,TRUE,5,0,0,None,4.1,10,2.5,',
  '7,1,5,1,TRUE,5,0,0,None,4.1,10,1.0,',
  '8,1,6,1,TRUE,5,0,0,None,4.3,10,,',
  '',
].join('\n')

const RDL_LOWER = 0
const RDL_UPPER = 2

interface AxisBounds { min: number; max: number }

/** 读一次 ECharts option（实例属性挂在容器本体上；容器可能因 renderer 重建） */
async function readOptionOnce(page: Page): Promise<any | null> {
  return page.evaluate((sel) => {
    const dom = document.querySelector(sel)
    const chart = (dom as any)?.__echartsInstance__
    return chart ? chart.getOption() : null
  }, SERIAL_HOST)
}

/**
 * 轮询到 option 满足 *ready* 再返回 —— 切档/切开关后读一次会拿到上一档的 option，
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
  // 诊断带「线标签 + 轴范围」：旧口径下范围线会被钳到轴边，标签变成 `S3下限 ↓`，
  // 只有把实际 label 与 yAxis 打出来，红/绿才分得清是「没线」「线被钳」还是「轴没收口」。
  const labels = markLines(last ?? {}).map((m: any) => m.label?.formatter)
  const ax = last ? yBounds(last) : null
  const detail = `上次读到的系列：${JSON.stringify(seriesNames(last ?? {}))}；` +
    `线标签：${JSON.stringify(labels)}；yAxis：${JSON.stringify(ax)}`
  expect(last, `序列图 option 未在 ${timeout}ms 内出现：${what}`).not.toBeNull()
  expect(ready(last), `序列图 option 未在 ${timeout}ms 内进入期望状态：${what}（${detail}）`).toBe(true)
  return last
}

function markLines(option: any): any[] {
  return (option?.series ?? []).flatMap((s: any) => s.markLine?.data ?? [])
}

/** 参考线值：按 label 文本取；缺线返回 null（0 是合法值，不能用真值判断） */
function lineValue(option: any, formatter: string): number | null {
  const line = markLines(option).find((m: any) => m.label?.formatter === formatter)
  return line?.yAxis != null ? Number(line.yAxis) : null
}

function seriesNames(option: any): string[] {
  return (option?.series ?? []).map((s: any) => s.name)
}

function yBounds(option: any): AxisBounds {
  const ax = option?.yAxis?.[0] ?? option?.yAxis
  return { min: Number(ax?.min), max: Number(ax?.max) }
}


/** 切范围类型：先注册响应（精确到 range_type），再点下拉 */
async function switchRangeType(page: Page, label: string, rangeType: string) {
  const select = page.locator(`${SINGLE} .config-section`).filter({ hasText: '范围类型' }).locator('.el-select').first()
  const resp = page.waitForResponse(
    (r) =>
      r.url().includes('/analysis/serial_distribution/') &&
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

test.describe('@p1 序列分布范围类型限值线', { tag: ['@p1', '@analysis'] }, () => {
  let filename = ''
  let csvPath = ''

  test.beforeAll(() => {
    filename = `e2e_serial_range_${Date.now()}.csv`
    csvPath = path.join(os.tmpdir(), filename)
    fs.writeFileSync(csvPath, FAIL_CSV, 'utf-8')
  })

  test.afterAll(() => {
    cleanupQuiet(csvPath)
  })

  test('S3/DR 档 LSL/USL 与范围线同屏，轴并集覆盖两端，回 RDL 范围线消失', async ({ page }) => {
    test.slow()
    // SVG 渲染器：下面要靠 <text> 判「两支标签真的画出来了」（默认 renderer 账号级持久，不赌）
    await isolateChartSettings(page, 'svg')

    // 上传夹具 → 分析页 → KELVIN_VIN
    await gotoApp(page, '/data')
    await page.locator('button').filter({ hasText: '上传文件' }).click()
    await uploadFile(page, csvPath)
    await expect(page.getByText(/上传成功/).first()).toBeVisible({ timeout: 60_000 })

    await gotoApp(page, '/analysis')
    await selectAnalysisFile(page, filename)
    await expect(page.getByRole('tab', { name: /单文件分析/ })).toBeVisible({ timeout: 20_000 })
    await waitLoadingGone(page.locator(SINGLE))
    await selectParam(page, 'KELVIN_VIN')
    await waitLoadingGone(page.locator(SINGLE))

    const resp = await enableChartAndWait(
      page,
      'serial',
      (r) =>
        r.url().includes('/analysis/serial_distribution/') &&
        r.request().method() === 'POST' &&
        r.request().postData()?.includes('"param":"KELVIN_VIN"') === true,
      30_000,
    )
    expect(resp.status()).toBe(200)
    const body = await resp.json()
    // 契约前提（后端 4a）：lower/upper_limit 恒为 RDL，range_lower/upper 是当前档位
    expect(body.lower_limit, 'RDL 下限应来自夹具 Min').toBe(RDL_LOWER)
    expect(body.upper_limit, 'RDL 上限应来自夹具 Max').toBe(RDL_UPPER)

    // ---- RDL 基线：LSL/USL 在、无范围组 ----
    const rdlOption = await waitOption(
      page,
      (o) => lineValue(o, 'LSL') != null && lineValue(o, 'USL') != null,
      'RDL 基线的 LSL/USL',
    )
    const lsl = lineValue(rdlOption, 'LSL')
    const usl = lineValue(rdlOption, 'USL')
    expect(lsl, 'RDL 档应有 LSL').not.toBeNull()
    expect(usl, 'RDL 档应有 USL').not.toBeNull()
    expect(lsl).toBe(RDL_LOWER)
    expect(usl).toBe(RDL_UPPER)
    // RDL 档后端不画「范围限」（range_lower/upper 数值上等于 RDL，但线由 marks 决定）
    expect(seriesNames(rdlOption), 'RDL 档不该有范围组').not.toContain('范围限')
    expect(lineValue(rdlOption, 'S3下限'), 'RDL 档不该有范围线').toBeNull()
    const rdlAxis = yBounds(rdlOption)
    expect(rdlAxis.min, 'RDL 轴在 LSL 外侧留余量').toBeLessThan(lsl!)
    expect(rdlAxis.max, 'RDL 轴在 USL 外侧留余量').toBeGreaterThan(usl!)
    await expect(
      page.locator(SERIAL_TEXT).filter({ hasText: /Limit \[0\.0000, 2\.0000\]/ }).first(),
      'RDL 档标题徽标显示 RDL 数值',
    ).toBeVisible({ timeout: 15_000 })

    // ---- 切 3 Sigma：RDL 线值不变 + S3 范围线叠加 + 轴并集覆盖两端 ----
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
    const s3Axis = yBounds(s3Option)
    // 承重判据：旧口径（纯数据自适应）下轴收在数据带里，S3 之外的两端根本不进框；
    // 新口径必须同时盖住 RDL 与 S3，且两对外侧各留余量（不是把线钉在轴边）。
    expect(s3Axis.min, 'S3 轴下界覆盖 RDL 与 S3 下限').toBeLessThanOrEqual(Math.min(lsl!, s3Low!))
    expect(s3Axis.max, 'S3 轴上界覆盖 RDL 与 S3 上限').toBeGreaterThanOrEqual(Math.max(usl!, s3High!))
    expect(s3Axis.min).toBeLessThan(Math.min(lsl!, s3Low!))
    expect(s3Axis.max).toBeGreaterThan(Math.max(usl!, s3High!))
    // 标题徽标仍是 RDL（切档不许把徽标换成 S3）
    await expect(
      page.locator(SERIAL_TEXT).filter({ hasText: /Limit \[0\.0000, 2\.0000\]/ }).first(),
      '切 S3 后标题徽标仍为 RDL 数值',
    ).toBeVisible({ timeout: 15_000 })
    // 两组标签同屏可见（SVG）
    for (const label of ['LSL', 'USL', 'S3下限', 'S3上限']) {
      await expect(page.locator(SERIAL_TEXT).filter({ hasText: label }).first(), `SVG 应显示 ${label}`)
        .toBeVisible({ timeout: 10_000 })
    }

    // ---- 切 Data Range：RDL 线仍在 + DR 范围线 + 轴并集覆盖两端 ----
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
    const drAxis = yBounds(drOption)
    expect(drAxis.min, 'DR 轴下界覆盖 RDL 与数据下限').toBeLessThanOrEqual(Math.min(lsl!, drLow!))
    expect(drAxis.max, 'DR 轴上界覆盖 RDL 与数据上限').toBeGreaterThanOrEqual(Math.max(usl!, drHigh!))
    for (const label of ['LSL', 'USL', 'DR下限', 'DR上限']) {
      await expect(page.locator(SERIAL_TEXT).filter({ hasText: label }).first(), `SVG 应显示 ${label}`)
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
    expect(lineValue(backOption, 'LSL'), '回 RDL 后 LSL 仍与基线相同').toBe(lsl)
    expect(lineValue(backOption, 'USL'), '回 RDL 后 USL 仍与基线相同').toBe(usl)
    const backAxis = yBounds(backOption)
    expect(backAxis.min, '回 RDL 后轴应回到基线').toBeCloseTo(rdlAxis.min, 6)
    expect(backAxis.max).toBeCloseTo(rdlAxis.max, 6)
    await expect(page.locator(SERIAL_TEXT).filter({ hasText: 'S3下限' })).toHaveCount(0)
    await expect(page.locator(SERIAL_TEXT).filter({ hasText: 'DR下限' })).toHaveCount(0)
  })
})
