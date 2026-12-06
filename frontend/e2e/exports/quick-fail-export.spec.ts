import { test, expect, type Locator, type Page } from '@playwright/test'
import { gotoApp } from '../helpers/nav'
import { paramKeysFromHistogram } from '../helpers/params'

/**
 * 导出工具「快速选择前 X 个 Total Fail 测试项」（@p2）。
 *
 * 语义：**只回填参数选择器，不自动提交作业**；用户核对/增删后，再点下方「批量导出 Excel / PPT」导出。
 *
 * 断言分工（`docs/reference/testing-gates.md` §2 的冲突裁决：能纯函数表达的写全组合，
 * T3 只留一条接线证明）：
 *   - 选取/排序的判据住在 T2 纯核 `frontend/test/unit/exportFailTop.spec.ts`（排名降序取前 n、
 *     并列按行序、按可用性过滤后补足、输出还原数据序）—— 这里**不**逐组合点按钮；
 *   - 本文件只证明这条通路真的接上了：`/summary/` 的 `test_item_overview` → 选取 → 回填参数选择器
 *     （`.step-count` 可见），且**点击快速选择本身不提交作业**；随后手动点「批量导出 Excel」，
 *     作业请求体仍按数据列序携带这些参数。
 *
 * 另按 600 行红线：`e2e/exports/exports.spec.ts` 已 599 行，本用例必须独立成文件，
 * 所以文件选择 / 等 histogram 的既有小工具**内联在此**，不回头重构那个文件。
 *
 * fail 分布全部来自 `page.route` 的 stub（与真实文件的 fail 数据无关），X 固定为 3：
 * 前 5 个真实参数依次给 3 / 9 / 0 / 5 / 2 ⇒ 有 fail 的是第 1、2、4、5 个，按计数降序前 3 名 =
 * P[1](9)、P[3](5)、P[0](3)，按**数据列序**输出为 [P[0], P[1], P[3]]。
 * 排名序 [P1,P3,P0] ≠ 数据序 [P0,P1,P3]：这组计数让 toEqual 同时钉住「取前 3 名」和
 * 「输出还原数据列序」两件事（旧夹具 [1,9,0,5,2] 下两序恰好相同，顺序断言不承重）。
 * 这条「5 个候选、X=3」的形状还钉住 **X 真的读进了选取**：若 `failTopN` 绑定失效
 * （恒取默认 10），会选满全部 4 个有 fail 的项而红；P[4](2) 计 2 落在第 4 名，
 * 正是「取 3 还是取全部」的分界。排名序/数据序的纯判据已在 T2 写全，这里只留接线证明。
 */

interface FailRow {
  name: string
  total_fail_count: number
}

/** 文件下拉就绪：数量 > 0；超时仍为 0 时静默返回 0，由调用方决定重试/跳过 */
async function waitForOptions(options: Locator): Promise<number> {
  await expect
    .poll(() => options.count(), { timeout: 5_000 })
    .toBeGreaterThan(0)
    .catch(() => {})
  return options.count()
}

/** 选当前文件横幅里的第一个文件，并等它自己的 histogram 响应结算（R2④：先注册再点击） */
async function pickFirstFileAndWaitHistogram(page: Page) {
  // 导出工具 tab 的文件选择器在父级横幅上（DataManagement.vue 当前文件选择器）
  const fileSelect = page.locator('.active-file-banner:visible .el-select').first()
  await fileSelect.click()
  const dropdown = page.locator('.el-select-dropdown:visible')
  await dropdown.waitFor({ state: 'visible', timeout: 5_000 }).catch(() => {})
  let options = dropdown.locator('.el-select-dropdown__item:not(.is-disabled)')
  let count = await waitForOptions(options)
  if (count === 0) {
    // 并行负载下 /files/ 可能还没返回：Escape 重开一次（exports.spec.ts 的既有做法）
    await page.keyboard.press('Escape')
    await dropdown.waitFor({ state: 'hidden', timeout: 5_000 }).catch(() => {})
    await fileSelect.click()
    await dropdown.waitFor({ state: 'visible', timeout: 5_000 }).catch(() => {})
    options = dropdown.locator('.el-select-dropdown__item:not(.is-disabled)')
    count = await waitForOptions(options)
  }
  if (count === 0) {
    await page.keyboard.press('Escape')
    test.skip(true, '无可用上传文件')
    return null
  }
  // 注册必须先于触发点击（响应先到则永远等不到）
  const histogramResp = page
    .waitForResponse(
      (r) => /\/analysis\/histogram\/?/.test(new URL(r.url()).pathname) && r.status() === 200,
      { timeout: 15_000 },
    )
    .catch(() => null)
  await options.first().click()
  await dropdown.waitFor({ state: 'hidden', timeout: 5_000 }).catch(() => {})
  return paramKeysFromHistogram(histogramResp)
}

test.describe('@p2 导出 - 快速选择 Total Fail 测试项', { tag: ['@p2', '@exports'] }, () => {
  test('前 3 个 Total Fail 测试项：只回填参数选择器，不自动提交作业', async ({ page }) => {
    // 回填后仍手动走一次真实批量导出作业与下载，覆盖「选择 → 手动导出」整条链的收尾
    test.slow()

    await gotoApp(page, '/data')
    await page.locator('.tab-btn').filter({ hasText: '导出工具' }).click()

    const P = await pickFirstFileAndWaitHistogram(page)
    if (!P) return
    if (P.length < 5) {
      // 夹具形状变了而不是产品坏了：stub 需要前 5 个真实参数名
      throw new Error(`导出夹具只有 ${P.length} 个参数 ⇒ 快速选择用例的 stub 需要 ≥ 5 个，换夹具`)
    }

    // fail 分布完全来自 stub：第 1/2/3/4/5 个参数依次 3/9/0/5/2（其余不在 overview 里 = 无 fail）
    const stubRows: FailRow[] = [3, 9, 0, 5, 2].map((count, i) => ({
      name: P[i],
      total_fail_count: count,
    }))

    const panel = page.locator('.export-tools')
    await expect(page.getByTestId('quick-fail-row')).toBeVisible()
    await expect(page.getByTestId('quick-fail-row')).toContainText('快速选择 · 前')
    await expect(page.getByTestId('quick-fail-row')).toContainText(
      '按 Total Fail 降序选取并回填上方选择器；导出顺序仍按测试数据列序')

    // X = 3：el-input-number 的 data-testid 落在根 div 上，内部 <input> 才是可填值元素
    const nInput = page.getByTestId('quick-fail-n').locator('input')
    await nInput.fill('3')
    await nInput.blur()
    await expect(nInput).toHaveValue('3')

    const selectBtn = page.getByTestId('quick-fail-select')
    // 参数列表就绪前按钮是禁用的（params.length === 0）
    await expect(selectBtn).toBeEnabled({ timeout: 15_000 })

    // 必须早于点击（产品在点击这一步才发 /summary/；响应先到就等不到了）。注册点贴着点击：
    // /data 页的 DataQualityBar 也会为自己的文件 tab 发同一端点，注册太早会把它的响应也换成 stub。
    await page.route('**/api/v1/summary/**', (route) => route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ test_item_overview: stubRows }),
    }))

    // 记录作业提交：快速选择这一击**不允许**触发任何 export_batch_charts 作业（旧实现会自动导出一发）
    const jobRequests: string[] = []
    page.on('request', (r) => {
      if (r.url().includes('/jobs/export_batch_charts/')) jobRequests.push(r.url())
    })

    await selectBtn.click()
    // 可见反馈：选中项已回填参数选择器（X=3 读进选取、按数据列序还原）
    await expect(panel.locator('.step-count')).toContainText(`已选 3 / 共 ${P.length} 个`)
    // 给「本不该存在的自动提交」留一个观察窗口；正常实现这里始终为 0
    await page.waitForTimeout(500)
    expect(jobRequests, '快速选择只回填选择器，不应提交导出作业').toEqual([])

    // 手动导出：复用现有「批量导出 Excel」，验证回填的参数按数据列序进入请求体。
    // 请求体：前 3 名（计数 9、5、3）按数据列序输出 ⇒ P[0]、P[1]、P[3]；
    // 排名序 [P1,P3,P0] ≠ 数据序 [P0,P1,P3]，若绑定失效恒取 10 还会多出 P[4]。
    const submitReqPromise = page.waitForRequest(
      (r) => r.url().includes('/jobs/export_batch_charts/') && r.method() === 'POST',
      { timeout: 30_000 },
    )
    // 真实作业的收尾：等下载落下（不等会让作业悬在页关闭之后；判据见 lessons 2026-12-03 规则②）
    const downloadPromise = page.waitForEvent('download', { timeout: 180_000 }).catch(() => null)

    await page.getByRole('button', { name: /批量导出 Excel/ }).click()
    const [submitReq, download] = await Promise.all([submitReqPromise, downloadPromise])

    const body = submitReq.postDataJSON() as Record<string, any>
    expect(body.format, '手动批量导出默认走 xlsx').toBe('xlsx')
    expect(body.params, '回填的参数按数据列序进入作业请求体').toEqual([P[0], P[1], P[3]])

    if (download) {
      expect(download.suggestedFilename().toLowerCase()).toMatch(/\.xlsx$/)
    } else {
      // 与既有 exports 用例同一宽松语义：没捕到下载只记日志（失败提示由产品/轮询负责）
      console.log(`[quick-fail-select] 未捕获下载（${P[0]}, ${P[1]}, ${P[3]}）`)
    }
  })
})
