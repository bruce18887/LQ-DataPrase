import { test, expect, type Locator, type Page } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { gotoApp } from '../helpers/nav'
import { deleteBatchQuiet, deleteFilesByNameQuiet } from '../helpers/cleanup'
import { popperOf } from '../helpers/elplus'
import { DATA_DIR } from '../fixtures/test-data'

const CSV = [
  '[GENERAL],', 'Tester_Type,GenericTester,', '[Data]',
  'col1,col2', 'u1,u2', 'min1,min2', 'max1,max2', '1,2', '',
].join('\n')

async function createCombination(page: Page, name: string): Promise<number> {
  const token = await page.evaluate(() => localStorage.getItem('access_token'))
  const response = await page.request.post('/api/v1/combinations/', {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    data: { name },
  })
  expect(response.status(), await response.text()).toBe(201)
  return (await response.json()).id as number
}

async function uploadFile(page: Page, filename: string, combinationId: number | null, tags: string[] = []): Promise<number> {
  const token = await page.evaluate(() => localStorage.getItem('access_token'))
  const response = await page.request.post('/api/v1/upload/', {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    multipart: {
      file: { name: filename, mimeType: 'text/csv', buffer: Buffer.from(CSV) },
      ...(combinationId !== null ? { combination_id: String(combinationId) } : {}),
      tags: JSON.stringify(tags),
    },
  })
  expect(response.status(), await response.text()).toBe(201)
  return (await response.json() as Array<{ id: number }>)[0].id
}

async function deleteCombination(page: Page, id: number) {
  const token = await page.evaluate(() => localStorage.getItem('access_token'))
  await page.request.delete(`/api/v1/combinations/${id}/`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  })
}

/** 在 e2e 数据根下造一个已落盘的来源批次目录（导入端点从中注册文件行） */
function seedBatchDir(batchName: string, filenames: string[]) {
  const batchDir = path.join(DATA_DIR, 'media', 'data', 'admin', 'batch', batchName)
  fs.mkdirSync(batchDir, { recursive: true })
  for (const filename of filenames) fs.writeFileSync(path.join(batchDir, filename), CSV)
}

async function openCombinationTab(page: Page) {
  await page.locator('.tabs-nav .tab-btn').filter({ hasText: '组合管理' }).click()
  await expect(page.getByTestId('combination-upload')).toBeVisible()
}

async function selectCombination(page: Page, name: string) {
  await page.getByTestId('combination-manage-table').locator('.el-table__row')
    .filter({ hasText: name }).click()
  await expect(page.getByTestId('combination-current-name')).toHaveText(name)
}

async function chooseFile(select: Locator, filename: string) {
  const wrapper = select.locator('xpath=ancestor::div[contains(@class, "el-select__wrapper")][1]')
  await wrapper.click()
  const popper = popperOf(select.page(), 'dp-file-select-dropdown')
  await popper.locator('.el-select-dropdown__item').filter({ hasText: filename }).click()
  await expect(popper).toHaveCount(0)
  await expect(wrapper).toContainText(filename)
}

test.describe('组合管理终审回归', { tag: ['@p2', '@data'] }, () => {
  test('组合后的新结果不会被首次加载的旧响应覆盖', async ({ page }) => {
    await gotoApp(page, '/data')
    const prefix = `cf_stale_${Date.now()}`
    const batchName = `${prefix}_batch`
    const first = `${prefix}_a.csv`
    const second = `${prefix}_b.csv`
    let releaseHeld = () => {}
    const heldResponse = new Promise<void>((resolve) => { releaseHeld = resolve })
    const isCombinationFiles = (url: string) => {
      const parsed = new URL(url)
      return parsed.pathname === '/api/v1/files/' && parsed.searchParams.get('page_size') === '100'
    }
    let held = false
    const routePattern = '**/api/v1/files/**'
    try {
      await uploadFile(page, first, null)
      await uploadFile(page, second, null)

      await page.route(routePattern, async (route) => {
        if (!held && isCombinationFiles(route.request().url())) {
          held = true
          const response = await route.fetch()
          await heldResponse
          await route.fulfill({ response })
          return
        }
        await route.continue()
      })
      const heldRequest = page.waitForRequest((request) => isCombinationFiles(request.url()))
      await gotoApp(page, '/data')
      await heldRequest

      for (const filename of [first, second]) {
        await page.locator('.file-list-tab .el-table__row').filter({ hasText: filename })
          .locator('.el-checkbox').first().click()
      }
      await page.getByTestId('file-combine').click()
      await page.getByTestId('combine-kind-batch').click()
      await page.getByTestId('combine-new-name').fill(batchName)
      await page.getByTestId('combine-submit').click()
      // 批次组合由 combine 自动创建并自动打开（普通组合弹窗默认项已显式切到批次）
      await expect(page.getByTestId('combination-current-name')).toHaveText(batchName)
      await expect(page.getByTestId('combination-files')).toContainText(first)
      await expect(page.getByTestId('combination-files')).toContainText(second)

      const staleResponse = page.waitForResponse((response) => isCombinationFiles(response.url()))
      releaseHeld()
      await staleResponse
      await page.evaluate(() => new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      }))
      await expect(page.getByTestId('combination-current-name')).toHaveText(batchName)
      await expect(page.getByTestId('combination-files')).toContainText(first)
      await expect(page.getByTestId('combination-files')).toContainText(second)
    } finally {
      releaseHeld()
      await page.unroute(routePattern)
      await deleteBatchQuiet(page, batchName)
      await deleteFilesByNameQuiet(page, prefix)
    }
  })

  test('同名手动/系统标签共存，关闭手动标签只改手动集合', async ({ page }) => {
    await gotoApp(page, '/data')
    const prefix = `e2e_final_tags_${Date.now()}`
    const comboName = `${prefix}_combo`
    const filename = `${prefix}.csv`
    let combinationId: number | null = null
    try {
      combinationId = await createCombination(page, comboName)
      const fileId = await uploadFile(page, filename, combinationId, [comboName, 'manual'])
      await gotoApp(page, '/data')
      const row = page.locator('.file-list-tab .el-table__row').filter({ hasText: filename })
      await expect(row).toBeVisible()
      await expect(row.getByTestId('manual-tag')).toHaveCount(2)
      await expect(row.getByTestId('managed-tag')).toHaveText([comboName])
      const request = page.waitForRequest((req) =>
        req.method() === 'POST' && req.url().endsWith(`/files/${fileId}/set_tags/`),
      )
      await row.getByTestId('manual-tag').filter({ hasText: comboName }).locator('.el-tag__close').click()
      expect((await request).postDataJSON()).toEqual({ tags: ['manual'] })
      await expect(row.getByTestId('manual-tag')).toHaveText(['manual'])
      await expect(row.getByTestId('managed-tag')).toHaveText([comboName])
      const saved = await page.evaluate(async (id) => {
        const token = localStorage.getItem('access_token')
        const response = await fetch(`/api/v1/files/${id}/`, {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        })
        return response.json()
      }, fileId)
      expect(saved.managed_tags).toEqual([comboName])
    } finally {
      await deleteFilesByNameQuiet(page, prefix)
      if (combinationId !== null) await deleteCombination(page, combinationId)
    }
  })

  for (const kind of ['gage', 'buyoff'] as const) {
    test(`${kind} 打开组合时清空越界旧分配且不自动分配`, async ({ page }) => {
      await gotoApp(page, '/data')
      const prefix = `cf_${kind}_${Date.now().toString().slice(-10)}`
      const comboName = `${prefix}_combo`
      const grouped = `${prefix}_grouped.csv`
      const outsideA = `${prefix}_outside_a.csv`
      const outsideB = `${prefix}_outside_b.csv`
      let combinationId: number | null = null
      try {
        combinationId = await createCombination(page, comboName)
        await uploadFile(page, grouped, combinationId)
        await uploadFile(page, outsideA, null)
        await uploadFile(page, outsideB, null)
        await gotoApp(page, '/data')
        await page.getByRole('tab', { name: kind === 'gage' ? /Gage Summary/ : /Buyoff Form/ }).click()
        const name = kind === 'gage' ? '选择Gage文件' : '选择角色用户'
        const selects = page.getByRole('combobox', { name })
        await chooseFile(selects.nth(0), outsideA)
        await chooseFile(selects.nth(1), outsideB)
        const action = page.getByRole('button', {
          name: kind === 'gage' ? /生成 Gage Summary/ : /生成 Buyoff Form/,
        })
        await expect(action).toBeEnabled()

        await openCombinationTab(page)
        await selectCombination(page, comboName)
        await page.getByTestId(`combination-open-${kind}`).click()
        await expect(page.getByText(
          `当前组合：${comboName}；候选文件已收敛，${kind === 'gage' ? 'Site 仍需手动分配' : '角色仍需手动分配'}`,
          { exact: true },
        )).toBeVisible()
        await expect(selects.nth(0).locator('xpath=ancestor::div[contains(@class, "el-select__wrapper")][1]'))
          .not.toContainText(outsideA)
        await expect(selects.nth(1).locator('xpath=ancestor::div[contains(@class, "el-select__wrapper")][1]'))
          .not.toContainText(outsideB)
        await expect(action).toBeDisabled()
        const requests: string[] = []
        page.on('request', (req) => {
          if (/\/(gage|buyoff)\//.test(new URL(req.url()).pathname)) requests.push(req.url())
        })
        await chooseFile(selects.nth(0), grouped)
        expect(requests).toEqual([])
      } finally {
        await deleteFilesByNameQuiet(page, prefix)
        if (combinationId !== null) await deleteCombination(page, combinationId)
      }
    })
  }

  /**
   * 存量归组的候选只剩「未分组单文件」：批次导入的成员现在由批次组合自动维护
   * （`ensure_batch_combination`），不再出现在未分组集合里，也不能挂进普通组合
   * （assign 的 kind 守卫只收 file_type='single'）。所以本用例用上传的单文件建候选。
   */
  test('存量归组只提交本用例选中文件并预览系统标签', async ({ page }) => {
    await gotoApp(page, '/data')
    const prefix = `cf_existing_${Date.now().toString().slice(-10)}`
    const comboName = `${prefix}_combo`
    const chosen = `${prefix}_chosen.csv`
    const control = `${prefix}_control.csv`
    let combinationId: number | null = null
    try {
      combinationId = await createCombination(page, comboName)
      const chosenId = await uploadFile(page, chosen, null)
      await uploadFile(page, control, null)
      await gotoApp(page, '/data')
      await openCombinationTab(page)
      await page.getByTestId('combination-existing').click()
      const dialog = page.locator('.el-dialog')
      await expect(dialog.getByTestId('existing-search')).toBeVisible()
      await dialog.getByTestId('existing-search').fill(chosen)
      const row = dialog.locator('.el-table__row').filter({ hasText: chosen })
      await expect(row).toHaveCount(1)
      await expect(dialog.locator('.el-table__row').filter({ hasText: control })).toHaveCount(0)
      await row.locator('.el-checkbox').click()
      await dialog.getByTestId('import-combination').click()
      await page.getByRole('option', { name: comboName, exact: true }).click()
      await expect(dialog.getByTestId('import-combination')).toContainText(comboName)
      // 普通组合不带批次：弹窗不再提供批次号输入，预览只有组合名一个系统标签。
      await expect(dialog.getByTestId('import-batch-no')).toHaveCount(0)
      await expect(dialog.getByTestId('existing-preview')).toHaveText([comboName])
      const request = page.waitForRequest((req) =>
        req.method() === 'POST' && req.url().endsWith('/files/assign_combination/'),
      )
      await dialog.getByTestId('import-submit').click()
      expect((await request).postDataJSON()).toEqual({
        file_ids: [chosenId], combination_id: combinationId,
      })
      await expect(dialog).toBeHidden()
      await selectCombination(page, comboName)
      await expect(page.getByTestId('combination-files')).toContainText(chosen)
      await expect(page.getByTestId('combination-files')).not.toContainText(control)
    } finally {
      await deleteFilesByNameQuiet(page, prefix)
      if (combinationId !== null) await deleteCombination(page, combinationId)
    }
  })

  test('存量归组跨筛选保留勾选，取消一行只提交剩余 ID', async ({ page }) => {
    await gotoApp(page, '/data')
    const prefix = `cf_batch_all_${Date.now().toString().slice(-10)}`
    const comboName = `${prefix}_combo`
    const chosen = `${prefix}_a.csv`
    const kept1 = `${prefix}_b.csv`
    const kept2 = `${prefix}_c.csv`
    let combinationId: number | null = null
    try {
      combinationId = await createCombination(page, comboName)
      const ids = {
        chosen: await uploadFile(page, chosen, null),
        kept1: await uploadFile(page, kept1, null),
        kept2: await uploadFile(page, kept2, null),
      }
      await gotoApp(page, '/data')
      await openCombinationTab(page)
      await page.getByTestId('combination-existing').click()
      const dialog = page.locator('.el-dialog')
      const row = (name: string) => dialog.locator('.el-table__row').filter({ hasText: name })
      for (const name of [chosen, kept1, kept2]) {
        await row(name).locator('.el-checkbox').click()
      }
      await expect(dialog.getByTestId('existing-selected-count')).toContainText('3')
      // 搜索把选择集过滤到一行：reserve-selection 仍保留被筛掉的两行勾选
      await dialog.getByTestId('existing-search').fill(chosen)
      await expect(row(chosen)).toHaveCount(1)
      await expect(row(kept1)).toHaveCount(0)
      await row(chosen).locator('.el-checkbox').click()
      await expect(dialog.getByTestId('existing-selected-count')).toContainText('2')
      await dialog.getByTestId('import-combination').click()
      await page.getByRole('option', { name: comboName, exact: true }).click()
      const request = page.waitForRequest((req) =>
        req.method() === 'POST' && req.url().endsWith('/files/assign_combination/'),
      )
      await dialog.getByTestId('import-submit').click()
      expect((await request).postDataJSON()).toEqual({
        file_ids: [ids.kept1, ids.kept2].sort((a, b) => a - b),
        combination_id: combinationId,
      })
    } finally {
      if (combinationId !== null) await deleteCombination(page, combinationId)
      await deleteFilesByNameQuiet(page, prefix)
    }
  })

  test('SFTP 未导入目录导入自动创建批次组合并刷新组合页', async ({ page }) => {
    await gotoApp(page, '/data')
    const prefix = `cf_sftp_${Date.now().toString().slice(-10)}`
    const batch = `${prefix}_lot`
    try {
      seedBatchDir(batch, [`${prefix}.csv`])
      await gotoApp(page, '/data')
      await openCombinationTab(page)
      const section = page.getByTestId('batch-directory-section')
      const header = section.locator('.el-collapse-item__header')
      if ((await header.getAttribute('aria-expanded')) !== 'true') await header.click()
      const card = section.locator('.batch-group.unregistered').filter({ hasText: batch })
      await expect(card).toBeVisible()
      await card.getByRole('button', { name: '导入', exact: true }).click()
      const dialog = page.locator('.el-dialog')
      // 批次导入弹窗已收敛为「批次号（可选）」+ 开始导入：组合由批次自动维护
      await expect(dialog.getByTestId('import-combination')).toHaveCount(0)
      await expect(dialog.getByTestId('import-clear-batch-no')).toHaveCount(0)
      await dialog.getByTestId('batch-import-batch-no').fill('BE01-SFTP')
      const request = page.waitForRequest((req) =>
        req.method() === 'POST' && req.url().endsWith('/batch-dirs/import/'),
      )
      await dialog.getByTestId('batch-import-submit').click()
      expect((await request).postDataJSON()).toEqual({
        dir_name: batch, batch_no: 'BE01-SFTP',
      })
      await expect(dialog).toBeHidden()
      // 批次组合自动创建 → 管理表出现，选中后能看到文件与系统标签
      await expect(page.getByTestId('combination-manage-table')).toContainText(batch)
      await selectCombination(page, batch)
      await expect(page.getByTestId('combination-files')).toContainText(`${prefix}.csv`)
      await expect(page.getByTestId('combination-files')).toContainText(`${batch} / BE01-SFTP`)
    } finally {
      await deleteBatchQuiet(page, batch)
    }
  })

  test('来源批次头准确区分未分组、单一组合、混合组合与截断状态', async ({ page }) => {
    const cases: Array<{ name: string; names: string[]; expected: string; truncated?: number }> = [
      { name: 'status_ungrouped', names: ['', ''], expected: '未分组' },
      { name: 'status_single', names: ['Gage', 'Gage'], expected: 'Gage' },
      { name: 'status_mixed', names: ['Gage', ''], expected: '多个组合' },
      { name: 'status_multiple', names: ['Gage', 'Buyoff'], expected: '多个组合' },
      { name: 'status_truncated', names: ['Gage', 'Gage'], expected: '状态不完整', truncated: 1 },
    ]
    await page.route('**/api/v1/batch-dirs/', async (route) => {
      await route.fulfill({
        json: cases.map((item) => ({
          name: item.name,
          path: `/virtual/${item.name}`,
          file_count: item.names.length + (item.truncated ?? 0),
          total_size: item.names.length,
          registered: true,
          files_truncated: item.truncated ?? 0,
          files: item.names.map((name, index) => ({
            id: index + 1,
            filename: `${item.name}_${index}.csv`,
            combination_name: name,
            file_size: 1,
            row_count: 1,
            sub_batch: '',
          })),
        })),
      })
    })
    await gotoApp(page, '/data')
    await openCombinationTab(page)
    const section = page.getByTestId('batch-directory-section')
    const header = section.locator('.el-collapse-item__header')
    if ((await header.getAttribute('aria-expanded')) !== 'true') await header.click()
    for (const item of cases) {
      await expect(section.getByTestId(`batch-group-${item.name}`)
        .getByTestId('batch-combination-status')).toHaveText(item.expected)
    }
  })

  test('组合筛选保留未分组对照并在清除后恢复', async ({ page }) => {
    await gotoApp(page, '/data')
    const prefix = `cf_filter_${Date.now().toString().slice(-10)}`
    const comboName = `${prefix}_combo`
    const grouped = `${prefix}_grouped.csv`
    const control = `${prefix}_control.csv`
    let combinationId: number | null = null
    try {
      combinationId = await createCombination(page, comboName)
      await uploadFile(page, grouped, combinationId)
      await uploadFile(page, control, null)
      await gotoApp(page, '/data')
      const row = (name: string) => page.locator('.file-list-tab .el-table__row').filter({ hasText: name })
      await expect(row(control)).toBeVisible()
      const request = page.waitForRequest((req) =>
        req.method() === 'GET' && new URL(req.url()).pathname.endsWith('/files/')
          && new URL(req.url()).searchParams.get('combination_id') === String(combinationId),
      )
      await page.getByTestId('file-combination-filter').click()
      await page.locator('.el-select-dropdown__item:visible').filter({ hasText: comboName }).click()
      await request
      await expect(row(grouped)).toBeVisible()
      await expect(row(control)).toHaveCount(0)
      await page.getByTestId('file-combination-filter').hover()
      await page.getByTestId('file-combination-filter').locator('.el-select__clear').click()
      await expect(row(control)).toBeVisible()
      await expect(row(grouped)).toBeVisible()
    } finally {
      await deleteFilesByNameQuiet(page, prefix)
      if (combinationId !== null) await deleteCombination(page, combinationId)
    }
  })
})
