import fs from 'node:fs'
import path from 'node:path'
import { test, expect, type Page } from '@playwright/test'
import { gotoApp } from '../helpers/nav'
import { filePicker } from '../helpers/params'
import { CORR_X_POPPER, CORR_Y_POPPER, popperOf } from '../helpers/elplus'
import { expectChartRendered } from '../helpers/charts'
import { SAMPLE_DATA_DIR } from '../fixtures/test-data'

/**
 * CP 重测坐标去重（2026-11-27）在两处 UI 上的接线：
 *
 * 后端 `dedupe_by_coordinate`（守卫：唯一坐标 >= 2 且 唯一/有效 >= 0.2）把同一 die
 * 的重测记录按**文件行序最后一条**留下，晶圆图 / 分区 / 散点 / 矩阵 / 仪表板一律按
 * die 口径出数。数字本身由 T1/T2 后端用例承重（17159 行 → 15103 die、removed=2056、
 * Pass=13159 / Fail=1944、Yield 87.13%）；本用例只钉「后端读数 → 前端契约属性 → 文案」
 * 这条接线，避免两边各算一遍口径。
 *
 * 样例：Data/SampleData/CP/BN281R4CYCAB_*.csv（STS8200，17159 行 / 15103 唯一坐标，
 * 2056 个坐标各测两次且重测全部追加在文件尾部）。
 */
const FILE_SUBSTR = 'BN281R4CYCAB'
const CP_DIR = path.join(SAMPLE_DATA_DIR, 'CP')

/** 去重后 die 数与被合并的重测行数（与后端真实样例用例同一组金值） */
const EXPECT_TOTAL_DIE = 15103
const EXPECT_REMOVED = 2056

/** 相关性两轴：都在 CP 样例表头里且有变异（VthHS / Idlin_HSCS_60mV） */
const AXIS_X = 'VthHS'
const AXIS_Y = 'Idlin_HSCS_60mV'

/** 盘上 CP 样例的绝对路径；找不到返回 null（**唯一**允许 skip 的情形） */
function findCpSample(): string | null {
  if (!fs.existsSync(CP_DIR)) return null
  const hit = fs
    .readdirSync(CP_DIR)
    .find((f) => f.includes(FILE_SUBSTR) && f.toLowerCase().endsWith('.csv'))
  return hit ? path.join(CP_DIR, hit) : null
}

/**
 * 在指定 tab 的文件选择器里按子串选文件；选不到就抛带诊断的错，**不 skip**。
 *
 * 调用方已确认盘上样例存在 ⇒ 选择器里没有它只可能是播种没跑到（globalSetup 的
 * `seed_test_data --refresh` 未把这份新 CP 文件灌进库）。抛错前清空过滤并把下拉
 * 内容带出来：区分「库里根本没有这个文件」与「名字对不上」。静默 skip 会把这个
 * 判据整条删掉（R2 同款纪律，见 helpers/params.ts 的 pickBoundedKeyword 注释）。
 */
async function pickSeededFile(page: Page, scope: 'wafer' | 'correlation') {
  const sel = filePicker(page, scope)
  await expect(sel).toBeVisible({ timeout: 15_000 })
  await sel.click()
  const input = sel.locator('input').first()
  await input.fill(FILE_SUBSTR)
  // 选项限定在本 picker 自己的 popper（四个 tab 的面板都 teleport 到 body，
  // 隐藏 pane 的那一份会被全局 :visible 命中，见 helpers/params.ts:120 附近）
  const popper = popperOf(page, `dp-file-picker-${scope}`)
  const target = popper
    .locator('.el-select-dropdown__item')
    .filter({ hasText: FILE_SUBSTR })
    .first()
  try {
    await expect(target).toBeVisible({ timeout: 15_000 })
  } catch {
    await input.fill('').catch(() => { /* 面板可能已被收起，诊断尽力而为 */ })
    const shown = (await popper.innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 400)
    throw new Error(
      `文件选择器（${scope}）里找不到 ${FILE_SUBSTR}：盘上样例存在，` +
        `说明播种没跑到（globalSetup 的 seed_test_data --refresh 未入库这份 CP 文件）。` +
        `清空过滤后的下拉内容：「${shown}」`,
    )
  }
  await target.click()
}

/** X/Y 轴下拉：filterable，先输入关键字过滤再点命中项（popper 按实例类名限定） */
async function pickAxisParam(page: Page, axis: 'x' | 'y', name: string) {
  const placeholder = axis === 'x' ? '选择 X 轴参数' : '选择 Y 轴参数'
  const select = page.locator('.el-select').filter({ hasText: placeholder }).first()
  await select.click()
  await select.locator('input').first().fill(name)
  const option = popperOf(page, axis === 'x' ? CORR_X_POPPER : CORR_Y_POPPER)
    .locator('.el-select-dropdown__item')
    .filter({ hasText: name })
    .first()
  await expect(option, `参数下拉（${axis} 轴）里找不到 ${name}`).toBeVisible({ timeout: 15_000 })
  await option.click()
}

test.describe('@p1 CP 重测坐标去重', { tag: ['@p1', '@analysis'] }, () => {
  test('晶圆图与相关性散点按坐标取最新一次并展示去重读数', async ({ page }) => {
    test.setTimeout(240_000)
    test.skip(findCpSample() === null, `盘上没有 CP 样例（${CP_DIR} 下无 *${FILE_SUBSTR}*.csv）`)

    await gotoApp(page, '/analysis')

    // ── 晶圆图：title 子文本 / 左栏统计表 / 去重提示三处同一口径 ──
    await page.getByRole('tab', { name: /晶圆图/ }).click()
    await pickSeededFile(page, 'wafer')

    const waferPanel = page.getByRole('tabpanel', { name: /晶圆图/ })
    const loadBtn = waferPanel.getByRole('button', { name: '加载晶圆图' })
    await expect(loadBtn).toBeEnabled({ timeout: 120_000 })
    const waferResp = page.waitForResponse(
      (r) => r.url().includes('/analysis/wafer_map/') && r.request().method() === 'POST',
      { timeout: 180_000 },
    )
    await loadBtn.click()
    expect((await waferResp).status(), '晶圆图请求应 200（去重不改变响应形状）').toBe(200)

    const chart = waferPanel.locator('div[_echarts_instance_]').first()
    await expectChartRendered(chart, 0, 60_000)

    // title 子文本只在 ECharts 实例 option 里，DOM 取不到（与 wafermap-redesign 同法）
    await expect
      .poll(
        () =>
          chart.evaluate(
            (el: any) => String(el.__echartsInstance__?.getOption?.().title?.[0]?.subtext ?? ''),
          ),
        { timeout: 30_000, message: '晶圆图 title 子文本没出现去重后的 Total' },
      )
      .toContain(`Total: ${EXPECT_TOTAL_DIE}`)

    const statTotal = waferPanel
      .locator('[data-wafer-stat-table] tr')
      .filter({ hasText: '总 die' })
      .locator('td.n')
    await expect(statTotal, '左栏统计表总 die 应等于去重后的 die 数').toHaveText(
      String(EXPECT_TOTAL_DIE),
      { timeout: 30_000 },
    )

    const waferNote = waferPanel.locator('[data-wafer-dedupe-note]')
    await expect(waferNote, '晶圆图卡应渲染去重提示（仅 applied 时渲染）').toBeVisible({
      timeout: 30_000,
    })
    await expect(waferNote).toContainText(String(EXPECT_REMOVED))
    await expect(waferNote).toContainText(`${EXPECT_TOTAL_DIE} die`)

    // ── 相关性：散点卡底部同款提示（同一文件 + 两个有变异的参数） ──
    await page.getByRole('tab', { name: /相关性对比/ }).click()
    await pickSeededFile(page, 'correlation')
    const corrPanel = page.getByRole('tabpanel', { name: /相关性对比/ })

    // 先选 X（此时 Y 还空着，不会发请求），注册响应等待后再选 Y 触发散点计算
    await pickAxisParam(page, 'x', AXIS_X)
    const corrResp = page.waitForResponse(
      (r) => r.url().includes('/analysis/correlation/') && r.request().method() === 'POST',
      { timeout: 180_000 },
    )
    await pickAxisParam(page, 'y', AXIS_Y)
    expect((await corrResp).status(), '相关性请求应 200').toBe(200)

    const corrNote = corrPanel.locator('[data-corr-dedupe-note]')
    await expect(corrNote, '散点卡应渲染去重提示（仅 applied 时渲染）').toBeVisible({
      timeout: 30_000,
    })
    await expect(corrNote).toContainText(String(EXPECT_REMOVED))
    await expect(corrNote).toContainText(`${EXPECT_TOTAL_DIE} die`)
  })
})
