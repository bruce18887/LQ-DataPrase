import { test, expect, type Page } from '@playwright/test'
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs'
import { PRIMARY_SAMPLE_FILE } from '../fixtures/test-data'
import { gotoApp } from '../helpers/nav'
import { uploadMultipleFiles, expectUploadSuccess } from '../helpers/upload'
import { cleanupQuiet, deleteFilesByNameQuiet } from '../helpers/cleanup'
import {
  createCombination,
  openCombinationTab,
  selectCombination,
  uploadCombinationFile,
} from '../helpers/combination'

/**
 * 组合管理页的两类组合同列证明（2026-11-25 两类组合改造）：
 * - 批次组合由「组合 → 批次组合」自动创建，与普通组合同列展示、各带类型徽标
 * - 删除批次组合不删批次文件：批次目录仍在，作为「未关联批次组合」列出，可一键补挂
 * - 清理走 API（删批次目录会连带删除该批次的组合与文件行）
 */
async function uploadSingles(page: Page, prefix: string, count: number): Promise<string[]> {
  const ts = Date.now()
  const paths: string[] = []
  for (let index = 0; index < count; index += 1) {
    const filePath = path.join(os.tmpdir(), `e2e_${prefix}_${ts}_${index}.csv`)
    fs.copyFileSync(PRIMARY_SAMPLE_FILE, filePath)
    paths.push(filePath)
  }
  const uploadVisible = await page.locator(
    '.content-section:visible .upload-section').isVisible().catch(() => false)
  if (!uploadVisible) {
    await page.locator('button').filter({ hasText: '上传文件' }).click()
  }
  await uploadMultipleFiles(page, paths)
  await expectUploadSuccess(page)
  return paths
}

function rowByName(page: Page, name: string) {
  return page
    .locator('.content-section:visible .el-table .el-table__row')
    .filter({ hasText: name })
}

async function deleteBatchViaApi(page: Page, name: string) {
  await page.evaluate(async (batchName) => {
    const token = localStorage.getItem('access_token')
    await fetch(`/api/v1/batch-dirs/${encodeURIComponent(batchName)}/`, {
      method: 'DELETE',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    })
  }, name).catch(() => {})
}

async function deleteCombinationByNameViaApi(page: Page, name: string) {
  await page.evaluate(async (combinationName) => {
    const token = localStorage.getItem('access_token')
    const headers = token ? { Authorization: `Bearer ${token}` } : {}
    const listed = await fetch('/api/v1/combinations/', { headers })
    if (!listed.ok) return
    const rows = await listed.json()
    const row = (Array.isArray(rows) ? rows : [])
      .find((item: { id: number; name: string }) => item.name === combinationName)
    if (!row) return
    await fetch(`/api/v1/combinations/${row.id}/`, { method: 'DELETE', headers })
  }, name).catch(() => {})
}

test.describe('组合管理', { tag: ['@p2', '@data'] }, () => {
  test('1440px：主从工作台并排，列表承担选择且文件表在自身容器内滚动不溢出页面', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await gotoApp(page, '/data')
    const stamp = `layout_${Date.now()}`
    const comboName = `${stamp}_combo`
    const filename = `${stamp}.csv`
    const comboId = await createCombination(page, comboName)
    try {
      await uploadCombinationFile(page, comboId, filename)
      await gotoApp(page, '/data')
      await openCombinationTab(page)

      await expect(page.getByTestId('combination-select')).toHaveCount(0)
      const actionBar = page.locator('.combination-control-bar')
      await expect(actionBar.getByTestId('combination-existing')).toBeVisible()
      await expect(actionBar.getByTestId('combination-create')).toBeVisible()
      await expect(page.getByTestId('combination-workspace')).toHaveCSS('display', 'grid')
      const listBox = await page.getByTestId('combination-manage-panel').boundingBox()
      const detailBox = await page.getByTestId('combination-detail-panel').boundingBox()
      expect(listBox).not.toBeNull()
      expect(detailBox).not.toBeNull()
      expect(listBox!.width).toBeGreaterThan(0)
      expect(listBox!.height).toBeGreaterThan(0)
      expect(detailBox!.width).toBeGreaterThan(0)
      expect(detailBox!.height).toBeGreaterThan(0)
      expect(detailBox!.x).toBeGreaterThan(listBox!.x + listBox!.width)
      expect(detailBox!.y).toBeLessThan(listBox!.y + listBox!.height)
      expect(detailBox!.y + detailBox!.height).toBeGreaterThan(listBox!.y)

      await selectCombination(page, comboName)
      await expect(page.getByTestId(`combination-row-select-${comboId}`))
        .toHaveAttribute('aria-pressed', 'true')
      const table = page.getByTestId('combination-files').locator('.batch-files-table').first()
      const widths = await table.evaluate((el) => {
        const body = el.querySelector('.el-table__body')
        return {
          bodyExists: !!body,
          body: body?.getBoundingClientRect().width ?? 0,
          wrapper: el.getBoundingClientRect().width,
          scroll: el.scrollWidth,
          client: el.clientWidth,
        }
      })
      expect(widths.bodyExists, '文件表应实际渲染 body').toBe(true)
      expect(widths.wrapper).toBeGreaterThan(0)
      expect(widths.body).toBeGreaterThan(0)
      // 主从工作台把文件表收进右栏（宽度窄于整页）：列总宽超出时必须在
      // el-table 自己的横向滚动容器内消化，页面本身不得横向溢出。
      if (widths.body > widths.wrapper + 1) {
        const scrollWrap = table.locator('.el-scrollbar__wrap').first()
        const scrollDims = await scrollWrap.evaluate((el) => ({
          scrollWidth: el.scrollWidth,
          clientWidth: el.clientWidth,
        }))
        expect(scrollDims.scrollWidth, '超出右栏的文件列应可在表格内部横向滚动')
          .toBeGreaterThan(scrollDims.clientWidth)
      }
      const pageDims = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }))
      expect(pageDims.scrollWidth, '页面自身不应横向溢出')
        .toBeLessThanOrEqual(pageDims.clientWidth)

      // 组合页不再有「未分组文件」伪范围：顶部也没有重复的上传区
      await expect(page.getByTestId('combination-row-select-ungrouped')).toHaveCount(0)
    } finally {
      await deleteFilesByNameQuiet(page, filename)
      await deleteCombinationByNameViaApi(page, comboName)
    }
  })

  test('720px：主从区上下堆叠，文件表在内部横向滚动', async ({ page }) => {
    await page.setViewportSize({ width: 720, height: 900 })
    await gotoApp(page, '/data')
    const stamp = `narrow_${Date.now()}`
    const comboName = `${stamp}_combo`
    const filename = `${stamp}.csv`
    const comboId = await createCombination(page, comboName)
    try {
      await uploadCombinationFile(page, comboId, filename)
      await gotoApp(page, '/data')
      await openCombinationTab(page)
      await selectCombination(page, comboName)

      const listBox = await page.getByTestId('combination-manage-panel').boundingBox()
      const detailBox = await page.getByTestId('combination-detail-panel').boundingBox()
      expect(listBox).not.toBeNull()
      expect(detailBox).not.toBeNull()
      expect(detailBox!.y).toBeGreaterThanOrEqual(listBox!.y + listBox!.height - 1)
      expect(Math.abs(detailBox!.x - listBox!.x)).toBeLessThanOrEqual(1)

      const table = page.getByTestId('combination-files').locator('.batch-files-table').first()
      const scroll = table.locator('.el-scrollbar__wrap')
      const dimensions = await scroll.evaluate((el) => ({
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
      }))
      expect(dimensions.clientWidth).toBeGreaterThan(0)
      expect(dimensions.scrollWidth).toBeGreaterThan(dimensions.clientWidth)
      const pageWidth = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }))
      expect(pageWidth.scrollWidth).toBeLessThanOrEqual(pageWidth.clientWidth)
    } finally {
      await deleteFilesByNameQuiet(page, filename)
      await deleteCombinationByNameViaApi(page, comboName)
    }
  })

  test('统计带置顶，未选组合时不渲染文件区', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await gotoApp(page, '/data')
    // 四格期望值必须两两互异，否则「格子接错键」与「接对」在断言上等价：干净库是 0/0/0/N，
    // 整库基线是 1/1/0/N，两套口径下 组合总数↔批次组合 互换都照样全绿（终审复审点出的洞）。
    // 这里先造一个可区分夹具——3 个普通组合、其中 1 个带 2 个文件、另 2 个空：
    // 组合总数=行数(4)、批次组合=徽标数(1)、组合内文件=文件数之和(2) 三格各走各的值，
    // 未分组数又随这 2 个文件减少，与它们都不同（不钉绝对数，仍用下面的 DOM 交叉量）。
    const stamp = `summary_${Date.now()}`
    const comboA = `${stamp}_a`
    const comboB = `${stamp}_b`
    const comboC = `${stamp}_c`
    const fileA = `${stamp}_a1.csv`
    const fileB = `${stamp}_a2.csv`
    try {
      const idA = await createCombination(page, comboA)
      await uploadCombinationFile(page, idA, fileA)
      await uploadCombinationFile(page, idA, fileB)
      await createCombination(page, comboB)
      await createCombination(page, comboC)

      // 组合与文件两路取数由「切到组合管理」这一下自己发起（watch(active) → loadAll），
      // waitForResponse 必须先于触发动作注册（lessons R2①）；等它们回来，下面的 DOM 交叉核对
      // 才不是对着「还没装载的空表」算出来的。
      const [combosResp, filesResp] = await Promise.all([
        page.waitForResponse(
          (r) => r.url().includes('/api/v1/combinations/') && r.request().method() === 'GET',
          { timeout: 20_000 },
        ),
        page.waitForResponse(
          (r) => r.url().includes('/api/v1/files/') && r.request().method() === 'GET',
          { timeout: 20_000 },
        ),
        openCombinationTab(page),
      ])
      expect(combosResp.status(), await combosResp.text()).toBe(200)
      expect(filesResp.status(), await filesResp.text()).toBe(200)
      // files 是「分页拉全」后才一次性赋值的：种子里的 SampleData 单文件恒为未分组，
      // 所以「存量归组（N≥1）」这个只有装载完成后才成立的 UI 状态，是多页时也罩得住的完成判据。
      await expect(page.getByTestId('combination-existing')).toHaveText(/存量归组（[1-9]\d*）/)

      const summary = page.getByTestId('combination-summary')
      await expect(summary).toBeVisible()
      await expect(summary).toContainText('组合总数')
      // 四格标题与四格数值都要在：只钉「组合总数」时，删掉/错标其余三格或把数值换成占位符仍会全绿。
      // 不断言种子数据的绝对数值（随库变化），只断「四格都在、每格都是数字」。
      for (const label of ['批次组合', '组合内文件', '未分组单文件']) {
        await expect(summary).toContainText(label)
      }
      const values = summary.locator('.combination-summary__value')
      await expect(values).toHaveCount(4)
      for (let i = 0; i < 4; i += 1) {
        await expect(values.nth(i), `统计带第 ${i + 1} 格不是数字`).toHaveText(/^\d+$/)
      }
      // 「四格都是数字」还罩不住字段互换：组合总数↔未分组单文件、批次组合↔组合内文件任意互换，
      // 上面那组断言照样绿。这里用同一页的 DOM 自算四个口径去逐格比（不钉种子绝对数）：
      // 行数 / 行内「批次组合」徽标数 / 行内文件数之和 / 「存量归组（N）」里的 N，
      // 与 summarizeCombinations（total/batch/files/ungrouped）逐一对应，任一格接错键即红。
      const rows = page.getByTestId('combination-manage-table').locator('.combination-list-row')
      const rowCount = await rows.count()
      const fileCounts = await rows.locator('.combination-file-count').allTextContents()
      const filesSum = fileCounts.reduce((sum, text) => sum + Number.parseInt(text, 10), 0)
      const batchCount = await rows
        .locator('[data-testid="combination-kind-badge"]')
        .filter({ hasText: '批次组合' })
        .count()
      const existingText = await page.getByTestId('combination-existing').innerText()
      const ungrouped = Number(/\d+/.exec(existingText)?.[0] ?? '0')
      // 判别力守卫：期望四元组若有两格同值，逐格比对就分不清「绑对了」与「两格互换」，
      // 本用例也就证不出绑定。夹具一旦退化（种子库变化/组合被别处占用）立刻红在这里，
      // 而不是悄悄退回一条永远绿的等价断言。
      const expected = [rowCount, batchCount, filesSum, ungrouped]
      expect(new Set(expected).size, `统计带四格期望值不可区分：${expected.join('/')}`).toBe(4)
      await expect(values.nth(0), '组合总数那格不是列表行数').toHaveText(String(rowCount))
      await expect(values.nth(1), '批次组合那格不是带批次徽标的行数').toHaveText(String(batchCount))
      await expect(values.nth(2), '组合内文件那格不是各行文件数之和').toHaveText(String(filesSum))
      await expect(values.nth(3), '未分组单文件那格不是存量归组的候选数').toHaveText(String(ungrouped))
      // 统计带在所有卡之上：其底边不得压到主从工作台
      const summaryBox = await summary.boundingBox()
      const workspaceBox = await page.getByTestId('combination-workspace').boundingBox()
      expect(summaryBox).not.toBeNull()
      expect(workspaceBox).not.toBeNull()
      expect(summaryBox!.y + summaryBox!.height).toBeLessThanOrEqual(workspaceBox!.y)

      // 未选组合：由右侧详情卡单点引导，文件区整体不挂载
      await expect(page.getByTestId('combination-detail-empty')).toBeVisible()
      await expect(page.getByTestId('combination-files')).toHaveCount(0)
    } finally {
      await deleteFilesByNameQuiet(page, fileA)
      await deleteFilesByNameQuiet(page, fileB)
      await deleteCombinationByNameViaApi(page, comboA)
      await deleteCombinationByNameViaApi(page, comboB)
      await deleteCombinationByNameViaApi(page, comboC)
    }
  })

  for (const theme of ['light', 'night'] as const) {
    test(`${theme}：两类组合同列；删除批次组合保留批次文件`, async ({ page }) => {
      await page.addInitScript((value) => localStorage.setItem('theme', value), theme)
      test.skip(!fs.existsSync(PRIMARY_SAMPLE_FILE), '样例数据缺失，跳过')
      await gotoApp(page, '/data')
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
      const paths = await uploadSingles(page, 'mgmt', 2)
      const names = paths.map((item) => path.basename(item))
      const stamp = `${theme}_${Date.now()}`
      const batchName = `E2E_MGMT_${stamp}`
      const labName = `e2e_lab_${stamp}`

      try {
        for (const name of names) {
          await rowByName(page, name).locator('.el-checkbox').first().click()
        }
        await page.getByTestId('file-combine').click()
        await page.getByTestId('combine-kind-batch').click()
        await page.getByTestId('combine-new-name').fill(batchName)
        await page.getByTestId('combine-submit').click()
        await expect(page.getByText('已组合 2 个文件为批次').first())
          .toBeVisible({ timeout: 20_000 })
        await expect(page.getByTestId('combination-manage-table')).toContainText(batchName)

        await page.getByTestId('combination-create').click()
        await page.getByTestId('combination-name-input').fill(labName)
        await page.getByTestId('combination-save').click()
        const table = page.getByTestId('combination-manage-table')
        await expect(table).toContainText(labName)
        await expect(table).toContainText(batchName)

        // 基线：普通组合激活时「存量归组」按钮可见，此时两个文件已是批次文件、不计入候选。
        // 种子数据（SampleData）的单文件恒为未分组，故不能断言绝对数（本机实测 11 个）。
        const existingButton = page.getByTestId('combination-existing')
        await expect(existingButton).toBeVisible()
        const ungroupedCount = (await existingButton.textContent())?.match(/\d+/)?.[0]
        expect(ungroupedCount).toBeTruthy()

        await table.locator('.combination-list-row', { hasText: batchName }).click()
        await page.getByTestId('combination-delete').click()
        await page.getByRole('button', { name: '确认删除组合', exact: true }).click()
        await expect(table).not.toContainText(batchName)
        await expect(page.getByTestId('unassociated-batches')).toContainText(batchName)
        await expect(page.getByTestId('unassociated-batches')).toContainText('2 个文件')
        // 删除批次组合后两个批次文件 combination_id 变 null、file_type 仍是 batch：
        // 归组候选数必须与删除前一致（旧实现会把它们算进来 +2，提交给 assign 必 400）。
        await expect(existingButton).toHaveText(`存量归组（${ungroupedCount}）`)
        await expect(page.getByTestId('combination-kind-badge').first()).toBeVisible()
      } finally {
        for (const filePath of paths) cleanupQuiet(filePath)
        await deleteBatchViaApi(page, batchName)
        await deleteCombinationByNameViaApi(page, labName)
      }
    })
  }

  /**
   * UI-3 / F3：组合管理页**内嵌**的「来源批次目录」是子组件，此前四条写路径只 bump 全局
   * `filesVersion`，而组合区（管理表 + 当前组合文件区）没有 watch 它 —— 于是从批次目录里
   * 把成员移出后，上方的「文件数」格还停在旧数、右侧文件区继续列着已经不属于该组合的文件，
   * 删掉整个批次后组合行也不消失。判据取三处同源 DOM：管理表那行的文件数格、当前组合文件区
   * 的行数、以及批次消失后组合行的去向。
   *
   * 只钉「接线证明」这一条：四条写流程共用同一个出口（`useBatchMutations` 的 `onChanged`），
   * 在浏览器里把四条各点一遍属重复成本（分层口径见 docs/reference/testing-gates.md）。
   * 本用例不新增可视样式，双主题由上面那条 `light/night` 循环覆盖同一批元素。
   */
  test('内嵌来源批次执行移出/删除后，组合成员数与文件区立即刷新', async ({ page }) => {
    test.skip(!fs.existsSync(PRIMARY_SAMPLE_FILE), '样例数据缺失，跳过')
    await gotoApp(page, '/data')
    const paths = await uploadSingles(page, 'f3', 2)
    const names = paths.map((p) => path.basename(p))
    const batchName = `E2E_F3_${Date.now()}`
    const comboRow = page.getByTestId('combination-manage-table').locator('.combination-list-row')
      .filter({ hasText: batchName })
    const filesPanel = page.getByTestId('combination-files')
    try {
      for (const name of names) {
        await rowByName(page, name).locator('.el-checkbox').first().click()
      }
      await page.getByTestId('file-combine').click()
      await page.getByTestId('combine-kind-batch').click()
      await page.getByTestId('combine-new-name').fill(batchName)
      await page.getByTestId('combine-submit').click()
      // 组合成功后自动切到组合管理并选中该批次组合（基线 = 2 个成员）
      await expect(page.getByTestId('combination-current-name')).toHaveText(batchName)
      await expect(comboRow.locator('.combination-file-count')).toHaveText('2')
      await expect(filesPanel.locator('.batch-file-row')).toHaveCount(2)

      await page.getByTestId('combination-view-sources').click()
      const section = page.getByTestId('batch-directory-section')
      await expect(section).toBeVisible()
      const header = page.getByTestId(`batch-header-${batchName}`)
      await expect(header).toBeVisible()
      await header.click()
      const batchRows = page.getByTestId(`batch-files-${batchName}`).locator('.batch-file-row')
      // 先等列表落地再勾行：整份替换行数组会清掉内建 selection 列的勾选
      await expect(batchRows).toHaveCount(2)
      await batchRows.first().locator('.el-checkbox').click()
      const moved = page.waitForRequest((r) =>
        r.method() === 'POST' && r.url().endsWith('/files/uncombine/'))
      await page.getByTestId(`batch-files-${batchName}`).locator('.batch-selection-bar button').click()
      await page.locator('.el-message-box').getByRole('button', { name: '移出', exact: true }).click()
      await moved
      // 子树自己会重拉（这条本来就绿），承重的是下面两行父级状态
      await expect(batchRows).toHaveCount(1)
      await expect(comboRow.locator('.combination-file-count')).toHaveText('1')
      await expect(filesPanel.locator('.batch-file-row')).toHaveCount(1)

      // 第二幕：删掉整个批次 ⇒ 组合行不能留在表上（同一个冒泡出口）
      await page.getByTestId(`batch-group-${batchName}`)
        .getByRole('button', { name: '删除批次', exact: true }).click()
      const deleted = page.waitForRequest((r) =>
        r.method() === 'DELETE' && r.url().includes('/api/v1/batch-dirs/'))
      await page.locator('.el-message-box').getByRole('button', { name: '删除', exact: true }).click()
      await deleted
      await expect(page.getByTestId('combination-manage-table')).not.toContainText(batchName)
      await expect(filesPanel).toHaveCount(0)
    } finally {
      for (const filePath of paths) cleanupQuiet(filePath)
      await deleteBatchViaApi(page, batchName)
      await deleteFilesByNameQuiet(page, 'e2e_f3_')
    }
  })
})
