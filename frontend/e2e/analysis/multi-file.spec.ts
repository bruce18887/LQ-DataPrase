import { test, expect, type Page } from '@playwright/test'
import { gotoApp } from '../helpers/nav'
import { selectAnalysisFile, filePicker } from '../helpers/params'
import { RECOMMENDED } from '../fixtures/test-data'

/**
 * [多文件分析] tab（quest.txt 改造）：
 *  1. 由「多Lot对比」拆分为独立顶层 tab，良率对比已移除。
 *  2. 选 ≥2 文件 → 提取共有测试项（列名相同）→ 渲染柱状图。
 *  3. 不拆 SITE，每文件一个图例；limit 线使用统一 markLine（规格限）。
 *  4. 文件可自定义图例名。
 *  5. X 轴对齐单文件分析（bin_centers + splitNumber:24 + interval:0）。
 *
 * 数据：RECOMMENDED.buyoff 是同产品 3 个测试阶段（FT/QA1/QA2），共有测试项丰富。
 */

const TAB = '.multi-file-tab'

async function enterMultiFile(page: Page) {
  await gotoApp(page, '/analysis')
  // 顶部先选一个「与多文件清单不重叠」的文件，tabs 才出现；
  // 用 CTA8280F（非 buyoff）避免其 is-selected 选项干扰下方多选定位。
  await selectAnalysisFile(page, RECOMMENDED.analysis)
  await page.getByRole('tab', { name: /多文件分析/ }).click()
  await expect(page.locator(TAB)).toBeVisible({ timeout: 20_000 })
}

/** 在多文件 tab 顶部的「数据文件」多选里勾选若干文件名（filterable：开一次下拉，逐个过滤点选） */
async function pickFiles(page: Page, names: string[]) {
  const select = filePicker(page, 'multi')
  const input = select.locator('input').first()
  await select.click()
  const dropdown = page.locator('.el-select-dropdown:visible').last()
  await expect(dropdown).toBeVisible({ timeout: 10_000 })
  for (const name of names) {
    await input.fill(name)
    const option = dropdown.locator('.el-select-dropdown__item').filter({ hasText: name }).first()
    await expect(option).toBeVisible({ timeout: 10_000 })
    await option.click()
    await input.fill('') // 清空过滤，便于下一个文件匹配
  }
  await page.keyboard.press('Escape')
}

/** 多文件默认参数是 commonParams[0]（可能无规格限，如 Serial_No 序列号列）——
 * 选出一个「每个文件都带有效规格限」的共有参数、让图表落到它上面，返回参数名；找不到返回 null。
 *
 * **不再逐个探测**：旧实现每轮 = 一次 2 文件 multi_lot 重算 + 固定 `waitForTimeout(300)` +
 * 扫全 tab 文本，而 BUYOFF 的带限值参数排在十余个系统列之后 → 单例 ~30s
 * （夜跑实测这三例 36–39s，同文件其余 11 例只要 2.1–5.1s）。
 * 后端本来就能直接回答：`compute_common_params(ignore_no_limit=True)` 返回的正是这个集合
 * （`apps/analysis/services/data_services/multi_lot.py:43-44`），取首项即可。
 *
 * 两点约束：
 * - **走页面内的 fetch，不去勾 UI 上那个「忽略无Limit」开关** —— 勾上它这三例就只在
 *   过滤路径下跑，未过滤路径的 per-file limit 图例回归会漏掉。
 * - URL 与载荷从用例**已经等到的那次合并请求**里原样取、只多覆盖一个 flag，
 *   因此不写死端点与请求体结构。
 *
 * 注意：el-tabs 非懒渲染，单文件 tab 的 ParamSelector 也在 DOM 里，
 * 定位必须作用域到 multi-file tab（helpers 的 listParams/selectParam 没有 pane 作用域参数；
 * listParams 的 scope 指的是「哪个 tab 的快路径列表请求」，而多文件 tab 根本不发那一发，
 * 见 paramList.ts 顶部与 MultiFileTab.vue 不接 useTabFileParams）。 */
async function selectLimitsParam(
  page: Page,
  merged: import('@playwright/test').Response,
): Promise<string | null> {
  const req = merged.request()
  const payload = JSON.parse(req.postData() ?? '{}') as Record<string, unknown>
  const name = await page.evaluate(
    async ([url, body]: [string, Record<string, unknown>]) => {
      const r = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${localStorage.getItem('access_token')}`,
        },
        body: JSON.stringify({ ...body, ignore_no_limit: true }),
      })
      if (!r.ok) return null
      const j = await r.json()
      const list = Array.isArray(j?.common_params) ? j.common_params : []
      return list.length ? String(list[0]) : null
    },
    [req.url(), payload] as [string, Record<string, unknown>],
  )
  if (!name) return null

  // 仍要在 UI 里真正选中它：三条调用点的判据（图例 USL/LSL、X 轴跨度、标注格式）都读图。
  const distResp = page.waitForResponse(
    (r) =>
      r.url().includes('/analysis/multi_lot/') &&
      r.request().method() === 'POST' &&
      (r.request().postData() || '').includes('"param"') &&
      r.status() < 500,
    { timeout: 20_000 },
  )
  const select = page.locator(`${TAB} .param-selector .el-select`).first()
  await expect(select).toBeVisible({ timeout: 15_000 })
  await select.click()
  await select.locator('input').first().fill(name)
  const option = page.locator('.dp-param-popper-multi .el-select-dropdown__item:visible')
    .filter({ hasText: name }).first()
  await expect(option).toBeVisible({ timeout: 10_000 })
  await option.click()
  // 选中的恰好就是当前参数时不会发新请求，图已经是对的 —— 别把这当成失败
  await distResp.catch(() => {})
  return name
}

test.describe('@p1 多文件分析', { tag: ['@p1', '@analysis'] }, () => {
  test('选 2+ 文件 → 共有测试项非空 → 柱状图渲染（含 per-file limit 图例）', async ({ page }) => {
    test.slow()
    await enterMultiFile(page)

    // 选两个同产品文件 → 触发**合并请求**：common params + 首个参数分布
    // 一次返回（优化：不再串行第二个带 param 的请求）
    const distResp = page.waitForResponse(
      (r) =>
        r.url().includes('/analysis/multi_lot/') &&
        r.request().method() === 'POST' &&
        r.status() < 500,
      { timeout: 25_000 },
    )
    await pickFiles(page, [RECOMMENDED.buyoff[0], RECOMMENDED.buyoff[1]])
    const merged = await distResp

    // 共有测试项数量提示
    await expect(page.locator(`${TAB} .common-hint`)).toContainText(/共有测试项/)

    // 参数选择器存在且有值
    await expect(page.locator(`${TAB} .param-selector .el-select`)).toBeVisible()

    // 柱状图 SVG 渲染且有尺寸
    const chart = page.locator(`${TAB} .chart-wrapper svg`)
    await expect(chart).toBeVisible({ timeout: 15_000 })
    const box = await chart.boundingBox()
    expect(box!.width).toBeGreaterThan(0)
    expect(box!.height).toBeGreaterThan(0)

    // 默认参数可能是无规格限的列（Serial_No），显式选中一个含规格限的参数
    const limitsParam = await selectLimitsParam(page, merged)
    expect(limitsParam, 'BUYOFF 共有参数中应存在含规格限的参数').not.toBeNull()

    // 图例：每文件一项 + per-file limit 线（新实现：每个文件独立显示）
    // 图例随图表重绘落地：选中参数后若没发新请求，这一帧可能还是上一张图，
    // 一次性读会偶发读空（2026-12-05 四槽实测 3s 红、重试即绿）。先轮询到出现再取。
    const readLegend = async () => (await page.locator(`${TAB} text`).allTextContents()).join(' | ')
    await expect.poll(readLegend, { timeout: 10_000 }).toMatch(/USL|LSL/)
    // 新实现中，limit线不再合并为"规格限"，而是每个文件独立显示
    // 图例应包含文件名和 limit 信息
    const legend = await readLegend()
    // 不应再出现良率对比（已移除）
    expect(legend).not.toMatch(/良率对比/)
  })

  test('切换范围类型 → 图表 X 轴范围随之变化（带规格限参数，回归 2026-08-13）', async ({ page }) => {
    test.slow()
    await enterMultiFile(page)
    await pickFiles(page, [RECOMMENDED.buyoff[0], RECOMMENDED.buyoff[1]])
    const merged = await page.waitForResponse(
      (r) => r.url().includes('/analysis/multi_lot/') && r.status() < 500,
      { timeout: 25_000 },
    )
    await expect(page.locator(`${TAB} .chart-wrapper svg`)).toBeVisible({ timeout: 15_000 })

    // 选带规格限参数——无规格限参数下各 range_type 范围本就不同；
    // 带规格限窄分布参数才是旧 bug 场景（后端曾把范围扩展到规格限，
    // 5 种类型 X 轴完全相同）
    const limitsParam = await selectLimitsParam(page, merged)
    expect(limitsParam, 'BUYOFF 共有参数中应存在含规格限的参数').not.toBeNull()

    const readAxisSpan = async (): Promise<number | null> => {
      const x = await page.evaluate(() => {
        const el = document.querySelector('.multi-file-tab .chart-wrapper .chart-container') as any
        const xAxis = el?.__echartsInstance__?.getOption?.()?.xAxis?.[0]
        if (xAxis == null || xAxis.min == null || xAxis.max == null) return null
        return Number(xAxis.max) - Number(xAxis.min)
      })
      return x
    }

    const switchRange = async (label: string): Promise<number | null> => {
      const rtText = page.locator('#multi-range-type')
        .locator('xpath=ancestor::*[contains(@class,"el-select__wrapper")][1]')
      await rtText.click()
      await page.locator('.el-select-dropdown__item:visible').filter({ hasText: label }).first().click()
      // 切换后等待带 range_type 的请求落地（R2：predicate 精确匹配请求体）
      await page.waitForResponse(
        (r) =>
          r.url().includes('/analysis/multi_lot/') &&
          r.request().method() === 'POST' &&
          (r.request().postData() || '').includes('"param"') &&
          r.status() < 500,
        { timeout: 25_000 },
      )
      await page.waitForTimeout(300)
      return readAxisSpan()
    }

    const s3 = await switchRange('3 Sigma (S3)')
    const s6 = await switchRange('6 Sigma (S6)')
    const rdl = await switchRange('Spec Limits (RDL)')
    expect(s3, 'S3 X 轴范围应可读').not.toBeNull()
    expect(s6, 'S6 X 轴范围应可读').not.toBeNull()
    expect(rdl, 'RDL X 轴范围应可读').not.toBeNull()
    // 修复前：范围被规格限扩展吞成同一值 → 三者相等必失败
    expect(s6!, 'S3 与 S6 的 X 轴跨度应不同').not.toBeCloseTo(s3!, 6)
    expect(rdl!, 'S6 与 RDL 的 X 轴跨度应不同').not.toBeCloseTo(s6!, 6)
  })

  test('先切范围类型再选文件：合并请求携带所选 range_type，图表按该类型渲染（回归 2026-08-13）', async ({ page }) => {
    test.slow()
    await enterMultiFile(page)

    // 先切范围类型到 S6（此时未选文件，不触发请求，只更新 store）
    const rtText = page.locator('#multi-range-type')
      .locator('xpath=ancestor::*[contains(@class,"el-select__wrapper")][1]')
    await rtText.click()
    await page.locator('.el-select-dropdown__item:visible').filter({ hasText: '6 Sigma (S6)' }).first().click()
    await expect(rtText).toContainText('6 Sigma')

    // 合并请求必须携带 range_type=S6（修复前缺该字段 → 后端默认 S4，
    // 下拉显示 S6 但图表按 S4 画，切换看起来不生效）
    const distResp = page.waitForResponse(
      (r) =>
        r.url().includes('/analysis/multi_lot/') &&
        r.request().method() === 'POST' &&
        (r.request().postData() || '').includes('"range_type":"S6"') &&
        r.status() < 500,
      { timeout: 25_000 },
    )
    await pickFiles(page, [RECOMMENDED.buyoff[0], RECOMMENDED.buyoff[1]])
    await distResp

    // 图表 X 轴下界应为 S6 范围（Serial_No: mean−6σ ≈ −4239），而非 S4（≈ −2438）
    await expect(page.locator(`${TAB} .chart-wrapper svg`)).toBeVisible({ timeout: 15_000 })
    const axisMin = await page.evaluate(() => {
      const el = document.querySelector('.multi-file-tab .chart-wrapper .chart-container') as any
      return el?.__echartsInstance__?.getOption?.()?.xAxis?.[0]?.min ?? null
    })
    expect(axisMin, 'X 轴下界应为 S6 范围（≈-4239），回退 S4 时为 ≈-2438').toBeLessThan(-3000)
  })

  test('自定义图例名 → 图表图例随之更新', async ({ page }) => {
    test.slow()
    await enterMultiFile(page)
    await pickFiles(page, [RECOMMENDED.buyoff[0], RECOMMENDED.buyoff[1]])
    await page.waitForResponse(
      (r) => r.url().includes('/analysis/multi_lot/') && r.status() < 500,
      { timeout: 25_000 },
    )
    await expect(page.locator(`${TAB} .chart-wrapper svg`)).toBeVisible({ timeout: 15_000 })

    // 改第一个文件的自定义名（图例名卡已从左栏第一卡改为独立卡，class 沿用）
    const firstNameInput = page.locator(`${TAB} .name-row input`).first()
    await firstNameInput.fill('对照组A')
    await page.waitForTimeout(600)

    const legend = (await page.locator(`${TAB} text`).allTextContents()).join(' | ')
    expect(legend, '图例应反映自定义名「对照组A」').toMatch(/对照组A/)
  })

  test('忽略无Limit 开关重新拉取共有测试项', async ({ page }) => {
    test.slow()
    await enterMultiFile(page)
    await pickFiles(page, [RECOMMENDED.buyoff[0], RECOMMENDED.buyoff[1]])
    await page.waitForResponse(
      (r) => r.url().includes('/analysis/multi_lot/') && r.status() < 500,
      { timeout: 25_000 },
    )

    // 勾选「忽略无Limit」应触发一次带 ignore_no_limit 的无 param 请求
    const paramsResp = page.waitForResponse(
      (r) =>
        r.url().includes('/analysis/multi_lot/') &&
        (r.request().postData() || '').includes('ignore_no_limit') &&
        r.status() < 500,
      { timeout: 20_000 },
    )
    const checkbox = page.locator(TAB).locator('.el-checkbox').filter({ hasText: '忽略无Limit' })
    await checkbox.scrollIntoViewIfNeeded()
    await checkbox.getByText('忽略无Limit').click()
    await expect(checkbox, '点击后应变为选中态').toHaveClass(/is-checked/, { timeout: 5_000 })
    const resp = await paramsResp
    expect(resp.status()).toBeLessThan(400)
  })

  test('范围类型切换 → 发送 range_type 参数', async ({ page }) => {
    test.slow()
    await enterMultiFile(page)
    await pickFiles(page, [RECOMMENDED.buyoff[0], RECOMMENDED.buyoff[1]])
    await page.waitForResponse(
      (r) => r.url().includes('/analysis/multi_lot/') && r.status() < 500,
      { timeout: 25_000 },
    )
    await expect(page.locator(`${TAB} .chart-wrapper svg`)).toBeVisible({ timeout: 15_000 })

    // 切换到 DR (Data Range)，应触发带 range_type 的请求
    const distResp = page.waitForResponse(
      (r) =>
        r.url().includes('/analysis/multi_lot/') &&
        (r.request().postData() || '').includes('"range_type"') &&
        r.status() < 500,
      { timeout: 20_000 },
    )
    // 找到范围类型下拉（在 left-panel 中，非 ChartConfigPanel 内的）
    const rangeSelect = page.locator(`${TAB} .left-panel .el-card`).filter({ hasText: '范围类型' }).locator('.el-select')
    await rangeSelect.click()
    const dropdown = page.locator('.el-select-dropdown:visible').last()
    await dropdown.locator('.el-select-dropdown__item').filter({ hasText: 'Data Range' }).click()
    const resp = await distResp
    expect(resp.status()).toBeLessThan(400)
  })

  test('图例名自动提取差异部分（非完整文件名）', async ({ page }) => {
    test.slow()
    await enterMultiFile(page)
    await pickFiles(page, [RECOMMENDED.buyoff[0], RECOMMENDED.buyoff[1]])
    await page.waitForResponse(
      (r) => r.url().includes('/analysis/multi_lot/') && r.status() < 500,
      { timeout: 25_000 },
    )
    await expect(page.locator(`${TAB} .chart-wrapper svg`)).toBeVisible({ timeout: 15_000 })

    // 图例文字不应包含完整文件名（应为自动提取的差异部分）
    const legendTexts = await page.locator(`${TAB} text`).allTextContents()
    const legend = legendTexts.join(' | ')
    // 完整文件名通常含 .csv 后缀和长序列号，自动提取后不应有这些
    expect(legend).not.toMatch(/\.csv/)
  })

  test('Limit 线标注包含文件名和规格限类型', async ({ page }) => {
    test.slow()
    await enterMultiFile(page)
    await pickFiles(page, [RECOMMENDED.buyoff[0], RECOMMENDED.buyoff[1]])
    const merged = await page.waitForResponse(
      (r) => r.url().includes('/analysis/multi_lot/') && r.status() < 500,
      { timeout: 25_000 },
    )
    await expect(page.locator(`${TAB} .chart-wrapper svg`)).toBeVisible({ timeout: 15_000 })

    // 默认参数可能是无规格限的列（Serial_No），显式选中一个含规格限的参数
    const limitsParam = await selectLimitsParam(page, merged)
    expect(limitsParam, 'BUYOFF 共有参数中应存在含规格限的参数').not.toBeNull()

    // Limit 标注应包含文件名和规格限类型
    const allTexts = await page.locator(`${TAB} text`).allTextContents()
    const limitLabels = allTexts.filter(t => /USL|LSL/.test(t))

    // 应该有至少 2 个 limit 标注（每个文件至少有一个 USL 或 LSL）
    expect(limitLabels.length).toBeGreaterThanOrEqual(2)

    for (const label of limitLabels) {
      // 应匹配 "文件名 USL" 或 "文件名 LSL" 格式
      expect(label).toMatch(/.+\s+(USL|LSL)$/)
    }
  })

  test('正态分布曲线复选框控制显示/隐藏', async ({ page }) => {
    test.slow()
    await enterMultiFile(page)
    await pickFiles(page, [RECOMMENDED.buyoff[0], RECOMMENDED.buyoff[1]])
    await page.waitForResponse(
      (r) => r.url().includes('/analysis/multi_lot/') && r.status() < 500,
      { timeout: 25_000 },
    )
    await expect(page.locator(`${TAB} .chart-wrapper svg`)).toBeVisible({ timeout: 15_000 })

    // 初始状态：正态分布复选框未勾选
    const normalCheckbox = page.locator(TAB).locator('.el-checkbox').filter({ hasText: '正态分布' })
    await expect(normalCheckbox).not.toHaveClass(/is-checked/)

    // 勾选正态分布复选框
    await normalCheckbox.scrollIntoViewIfNeeded()
    await normalCheckbox.getByText('正态分布').click()
    await expect(normalCheckbox, '点击后应变为选中态').toHaveClass(/is-checked/, { timeout: 5_000 })

    // 等待图表更新
    await page.waitForTimeout(500)

    // 验证图例中出现正态分布相关文字
    const legendTexts = await page.locator(`${TAB} text`).allTextContents()
    const legend = legendTexts.join(' | ')
    expect(legend, '图例应出现正态分布项').toMatch(/正态分布/)

    // 取消勾选
    await normalCheckbox.getByText('正态分布').click()
    await expect(normalCheckbox, '取消勾选后应变为未选中态').not.toHaveClass(/is-checked/, { timeout: 5_000 })
  })

  test('正态分布曲线显示独立的概率密度 Y 轴', async ({ page }) => {
    test.slow()
    await enterMultiFile(page)
    await pickFiles(page, [RECOMMENDED.buyoff[0], RECOMMENDED.buyoff[1]])
    await page.waitForResponse(
      (r) => r.url().includes('/analysis/multi_lot/') && r.status() < 500,
      { timeout: 25_000 },
    )
    await expect(page.locator(`${TAB} .chart-wrapper svg`)).toBeVisible({ timeout: 15_000 })

    // 勾选正态分布复选框
    const normalCheckbox = page.locator(TAB).locator('.el-checkbox').filter({ hasText: '正态分布' })
    await normalCheckbox.scrollIntoViewIfNeeded()
    await normalCheckbox.getByText('正态分布').click()
    await page.waitForTimeout(500)

    // 验证图例中出现概率密度相关文字（Y轴标签）
    const allTexts = await page.locator(`${TAB} text`).allTextContents()
    const text = allTexts.join(' | ')
    expect(text, '应出现概率密度Y轴标签').toMatch(/概率密度/)
  })

  test('X 轴固定 26 个坐标（1 underflow + 24 normal + 1 overflow，与单文件直方图同构）', async ({ page }) => {
    test.slow()
    await enterMultiFile(page)

    // 设置响应监听器
    const distResponses: any[] = []
    page.on('response', async (resp) => {
      if (resp.url().includes('/analysis/multi_lot/') && resp.status() < 500) {
        try {
          const json = await resp.json()
          if (json.bin_centers) {
            distResponses.push(json)
          }
        } catch (e) {
          // 忽略解析错误
        }
      }
    })

    await pickFiles(page, [RECOMMENDED.buyoff[0], RECOMMENDED.buyoff[1]])

    // 等待图表渲染
    await expect(page.locator(`${TAB} .chart-wrapper svg`)).toBeVisible({ timeout: 15_000 })

    // 等待一段时间让所有响应完成
    await page.waitForTimeout(3000)

    // 验证 distribution 响应存在
    expect(distResponses.length, '应收到 distribution 响应').toBeGreaterThan(0)
    const distJson = distResponses[distResponses.length - 1] // 获取最新的响应

    // 验证 bin_centers 数量固定为 26（eedeceb 重构误写 range(26) 曾产生 27 个，回归修复）
    expect(distJson.bin_centers.length, 'X 轴应固定为 26 个坐标').toBe(26)
  })

  test('统计对比表包含 CPK 和 Median 列', async ({ page }) => {
    test.slow()
    await enterMultiFile(page)
    await pickFiles(page, [RECOMMENDED.buyoff[0], RECOMMENDED.buyoff[1]])
    // 等待分布数据返回
    await page.waitForResponse(
      (r) => r.url().includes('/analysis/multi_lot/') && r.request().method() === 'POST' && r.status() < 500,
      { timeout: 25_000 },
    )
    // 统计表应包含 Median 和 CPK 列头
    const statsTable = page.locator(`${TAB} .left-panel .el-table`)
    await expect(statsTable).toBeVisible({ timeout: 10_000 })
    const headers = await statsTable.locator('th').allTextContents()
    expect(headers.join(',')).toContain('Median')
    expect(headers.join(',')).toContain('CPK')
  })

  test('箱线图 checkbox 控制折叠区显隐', async ({ page }) => {
    test.slow()
    await enterMultiFile(page)
    await pickFiles(page, [RECOMMENDED.buyoff[0], RECOMMENDED.buyoff[1]])
    await page.waitForResponse(
      (r) => r.url().includes('/analysis/multi_lot/') && r.request().method() === 'POST' && r.status() < 500,
      { timeout: 25_000 },
    )
    // 默认不勾选「箱线图」
    const boxCard = page.locator(`${TAB} .boxplot-card`)
    await expect(boxCard).toHaveCount(0)
    // 勾选后出现（按 data-testid 定位到 ElCheckbox 根 label：EP 隐藏原生 input，
    // getByRole().check() 会因 input 不可见超时，故点 label——与正态分布用例同款已验证写法）
    const boxToggle = page.locator(`${TAB} [data-testid="chart-toggle-box"]`)
    await boxToggle.click()
    await expect(boxCard).toBeVisible({ timeout: 5_000 })
// 箱线图 ECharts 实例 option 应含统一 saveAsImage（第 1 项硬伤修复证据；
// SVG 渲染下 toolbox 图标无稳定 accessible name，故读实例 option 比 DOM 定位可靠）
await page.waitForFunction(() => {
  const el = document.querySelector('.boxplot-card .chart-container') as any
  const inst = el?.__echartsInstance__
  const opt = inst?.getOption?.()
  const tb = Array.isArray(opt?.toolbox) ? opt.toolbox[0] : opt?.toolbox
  const sai = tb?.feature?.saveAsImage
  return !!sai && sai.pixelRatio === 2
}, null, { timeout: 5_000 })
    // 取消后消失
    await boxToggle.click()
    await expect(boxCard).toHaveCount(0)
  })

  test('KDE checkbox 触发 include_kde 请求', async ({ page }) => {
    test.slow()
    await enterMultiFile(page)
    // 收集请求体
    const bodies: string[] = []
    page.on('request', (req) => {
      if (req.method() === 'POST' && req.url().includes('/analysis/multi_lot/')) {
        bodies.push(req.postData() || '')
      }
    })
    await pickFiles(page, [RECOMMENDED.buyoff[0], RECOMMENDED.buyoff[1]])
    await page.waitForResponse(
      (r) => r.url().includes('/analysis/multi_lot/') && r.request().method() === 'POST' && r.status() < 500,
      { timeout: 25_000 },
    )
    // 默认不含 include_kde=true
    expect(bodies.some(b => b.includes('"include_kde":true'))).toBe(false)
    // 勾选后触发新请求带 include_kde=true
    await page.locator(TAB).locator('.el-checkbox').filter({ hasText: '显示KDE' }).getByText('显示KDE').click()
    await expect.poll(
      () => bodies.some(b => b.includes('"include_kde":true')),
      { timeout: 15_000 },
    ).toBe(true)
  })
})
