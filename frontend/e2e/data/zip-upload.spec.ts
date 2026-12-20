import { test, expect, type Page } from '@playwright/test'
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs'
import { gotoApp } from '../helpers/nav'
import { uploadFile } from '../helpers/upload'
import { makeZip } from '../helpers/zip'
import { cleanupQuiet, deleteBatchQuiet, deleteFilesByNameQuiet } from '../helpers/cleanup'

/** 最小可解析 CTA8290D CSV（marker + 表头/单位/下限/上限 + 数据行） */
const MIN_CSV = [
  '[GENERAL],',
  'Tester_Type,CTA8290DPlus,',
  '[Data]',
  'col1,col2',
  'u1,u2',
  'min1,min2',
  'max1,max2',
  '1,2',
  '3,4',
  '',
].join('\n')

/** 批次区已从文件列表 Tab 独立到「组合管理」Tab 下的「批次来源」二级页签 */
async function gotoBatchTab(page: Page) {
  const batchTab = page.locator('.tabs-nav .tab-btn').filter({ hasText: '组合管理' })
  await batchTab.click()
  await expect(page.locator('.tab-btn.active')).toContainText('组合管理')
  await page.getByTestId('combination-view-sources').click()
  await expect(page.getByTestId('batch-directory-section')).toBeVisible()
}

async function gotoCombinationTab(page: Page) {
  await page.locator('.tabs-nav .tab-btn').filter({ hasText: '组合管理' }).click()
  await expect(page.locator('.tab-btn.active')).toContainText('组合管理')
  await expect(page.getByTestId('combination-upload')).toBeVisible()
  await page.getByTestId('combination-view-combinations').click()
}

async function createCombination(page: Page, name: string): Promise<number> {
  return page.evaluate(async (comboName) => {
    const token = localStorage.getItem('access_token')
    const response = await fetch('/api/v1/combinations/', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ name: comboName }),
    })
    if (!response.ok) throw new Error(`创建组合失败：${response.status} ${await response.text()}`)
    return (await response.json()).id as number
  }, name)
}

async function deleteCombinationQuiet(page: Page, id: number | null) {
  if (id == null) return
  await page.evaluate(async (comboId) => {
    const token = localStorage.getItem('access_token')
    await fetch(`/api/v1/combinations/${comboId}/`, {
      method: 'DELETE',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    })
  }, id)
}

async function selectCombination(page: Page, name: string) {
  await page.getByTestId('combination-manage-table').locator('.combination-list-row')
    .filter({ hasText: name }).click()
  await expect(page.getByTestId('combination-current-name')).toHaveText(name)
}

async function fileIdByName(page: Page, filename: string): Promise<number> {
  return page.evaluate(async (name) => {
    const token = localStorage.getItem('access_token')
    const response = await fetch(`/api/v1/files/?search=${encodeURIComponent(name)}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    })
    if (!response.ok) throw new Error(`读取文件失败：${response.status}`)
    const body = await response.json()
    const rows: Array<{ id: number; filename: string }> = Array.isArray(body) ? body : body.results
    const row = rows.find((item) => item.filename === name)
    if (!row) throw new Error(`本用例文件不存在：${name}`)
    return row.id
  }, filename)
}

test.describe('ZIP 压缩包上传：自动解析为批次数据', { tag: ['@p2', '@data'] }, () => {
  test('ZIP 上传成功 → 提示导入数量 → 批次区出现对应批次', async ({ page }) => {
    await gotoApp(page, '/data')

    const zipBase = `e2e_zip_ok_${Date.now()}`
    const zipPath = path.join(os.tmpdir(), `${zipBase}.zip`)
    makeZip(zipPath, [
      { name: 'root.csv', content: MIN_CSV },
      { name: 'sub/below.csv', content: MIN_CSV },
      { name: 'readme.txt', content: 'ignored' },
    ])

    try {
      await page.locator('button').filter({ hasText: '上传文件' }).click()
      await uploadFile(page, zipPath)

      // 成功 toast 显示 zip 导入的文件数（2 个 csv，txt 被忽略）
      await expect(page.getByText(/导入 2 个文件/)).toBeVisible({ timeout: 60_000 })

      await gotoBatchTab(page)

      // 批次区出现该批次，header 显示文件数
      const header = page.locator(`[data-testid="batch-header-${zipBase}"]`)
      await expect(header).toBeVisible({ timeout: 15_000 })
      await expect(header.locator('.batch-count')).toHaveText('2 个文件')

      // 展开批次 → 2 个文件（双行文件表的表格行）
      await header.click()
      const files = page.locator(`[data-testid="batch-files-${zipBase}"] .batch-file-row`)
      await expect(files).toHaveCount(2, { timeout: 10_000 })
      await expect(files.filter({ hasText: 'below.csv' })).toBeVisible()
      await expect(files.filter({ hasText: 'root.csv' })).toBeVisible()
    } finally {
      // 必须同时清掉上传产生的批次：只删临时 zip 会把 root.csv/below.csv
      // 的 DataFile 行留在共享 DB 里（它们只有 col1/col2、无 Site 列），
      // 按 -created_at 排到最前后会被分析页自动选中，污染按文件推进的断言。
      // 详见 helpers/cleanup.deleteBatchQuiet。
      await deleteBatchQuiet(page, zipBase)
      cleanupQuiet(zipPath)
    }
  })

  test('ZIP 内无 CSV → 后端 400，错误提示可见', async ({ page }) => {
    await gotoApp(page, '/data')

    const zipPath = path.join(os.tmpdir(), `e2e_zip_empty_${Date.now()}.zip`)
    makeZip(zipPath, [{ name: 'readme.txt', content: 'no csv here' }])

    try {
      await page.locator('button').filter({ hasText: '上传文件' }).click()
      await uploadFile(page, zipPath)

      await expect(page.getByText(/未找到 CSV/)).toBeVisible({ timeout: 60_000 })
    } finally {
      cleanupQuiet(zipPath)
    }
  })

  test('同名 ZIP 重复上传 → 批次文件数不重复注册', async ({ page }) => {
    await gotoApp(page, '/data')

    const zipBase = `e2e_zip_dup_${Date.now()}`
    const zipPath = path.join(os.tmpdir(), `${zipBase}.zip`)
    makeZip(zipPath, [
      { name: 'a.csv', content: MIN_CSV },
      { name: 'b.csv', content: MIN_CSV },
    ])

    try {
      await page.locator('button').filter({ hasText: '上传文件' }).click()
      await uploadFile(page, zipPath)
      await expect(page.getByText(/导入 2 个文件/)).toBeVisible({ timeout: 60_000 })

      // 再次上传同名 zip：不新增注册（toast 不带导入数）
      await uploadFile(page, zipPath)
      await expect(page.getByText(/e2e_zip_dup.*上传成功$/).last()).toBeVisible({ timeout: 60_000 })

      await gotoBatchTab(page)

      const header = page.locator(`[data-testid="batch-header-${zipBase}"]`)
      await expect(header).toBeVisible({ timeout: 15_000 })
      await expect(header.locator('.batch-count')).toHaveText('2 个文件')
    } finally {
      // 同上：a.csv/b.csv 也是 2行×2列无 Site 列，不清就会污染后续套件
      await deleteBatchQuiet(page, zipBase)
      cleanupQuiet(zipPath)
    }
  })

  test('非 CSV/ZIP 扩展名（.7z）被前端拒绝', async ({ page }) => {
    await gotoApp(page, '/data')

    const tmpPath = path.join(os.tmpdir(), `e2e_bad_ext_${Date.now()}.7z`)
    fs.writeFileSync(tmpPath, 'fake 7z content')

    try {
      await page.locator('button').filter({ hasText: '上传文件' }).click()
      await uploadFile(page, tmpPath)

      await expect(page.getByText(/不是 CSV 或 ZIP/)).toBeVisible({ timeout: 10_000 })
    } finally {
      cleanupQuiet(tmpPath)
    }
  })

  test('ZIP 导入自动生成批次组合并显示组合与批次标签', async ({ page }) => {
    await gotoApp(page, '/data')
    const stamp = Date.now()
    const zipBase = `e2e_combo_zip_${stamp}`
    const labName = `e2e_combo_zip_lab_${stamp}`
    const zipPath = path.join(os.tmpdir(), `${zipBase}.zip`)
    const batchNo = 'BE01-2608130015'
    let labId: number | null = null

    try {
      labId = await createCombination(page, labName)
      makeZip(zipPath, [{ name: 'root.csv', content: MIN_CSV }])
      // 组合列表是页面激活时拉的：新建后重进页面，上传区的「加入组合」才有该项
      await gotoApp(page, '/data')
      // 上传统一在文件列表：先在上传区手动选普通组合，再传 ZIP —— 批次导入会忽略它
      await page.locator('button').filter({ hasText: '上传文件' }).click()
      const uploadArea = page.getByTestId('file-upload-area')
      await expect(uploadArea).toBeVisible()
      const comboSelect = uploadArea.getByTestId('import-combination')
      await comboSelect.click()
      await page.getByRole('option', { name: labName, exact: true }).click()
      await expect(comboSelect).toContainText(labName)
      await uploadArea.getByTestId('import-batch-no').fill(batchNo)
      // 提示是 3s 瞬态 ElMessage：先武装等待再上传，避免上传先完成、断言后注册的竞态
      const ignoreWarning = page.getByText('ZIP 压缩包会自动生成批次组合，已忽略手动选择的组合')
        .waitFor({ state: 'visible', timeout: 30_000 })
      await uploadArea.locator('input[type=file]').setInputFiles(zipPath)
      await ignoreWarning

      await gotoCombinationTab(page)

      const table = page.getByTestId('combination-manage-table')
      await expect(table).toContainText(zipBase, { timeout: 60_000 })
      await expect(table).toContainText(labName)
      await selectCombination(page, zipBase)
      const files = page.getByTestId('combination-files')
      await expect(files).toContainText('root.csv', { timeout: 60_000 })
      const row = files.locator('.el-table__row').filter({ hasText: 'root.csv' })
      const groupHeader = files.locator('.combination-batch-group .combination-group-header')
      await expect(groupHeader.getByTestId('managed-tag')).toHaveText([
        zipBase,
        `${zipBase} / ${batchNo}`,
      ])
      await expect(row.getByTestId('managed-tag')).toHaveCount(0)

      // 服务端事实：批次目录挂着自动创建的批次组合，成员系统标签来自批次组合而非手动选中的普通组合
      const dir = await page.evaluate(async (batchName) => {
        const token = localStorage.getItem('access_token')
        const response = await fetch('/api/v1/batch-dirs/', {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        })
        const body = await response.json()
        return (Array.isArray(body) ? body : [])
          .find((item: { name: string }) => item.name === batchName) ?? null
      }, zipBase)
      expect(dir?.registered).toBe(true)
      expect(dir?.combination_name).toBe(zipBase)
      const imported = (dir?.files ?? []).find((item: { filename: string }) => item.filename === 'root.csv')
      expect(imported?.combination_name).toBe(zipBase)
    } finally {
      await deleteBatchQuiet(page, zipBase)
      cleanupQuiet(zipPath)
      await deleteCombinationQuiet(page, labId)
    }
  })

  test('存量归组省略空批次号并将未分组文件归入普通组合', async ({ page }) => {
    await gotoApp(page, '/data')
    const prefix = `e2e_combo_existing_${Date.now()}`
    const comboName = `${prefix}_combo`
    const filename = `${prefix}.csv`
    const csvPath = path.join(os.tmpdir(), filename)
    let combinationId: number | null = null
    fs.writeFileSync(csvPath, MIN_CSV)

    try {
      await page.locator('button').filter({ hasText: '上传文件' }).click()
      await uploadFile(page, csvPath)
      await expect(page.getByText(`${filename} 上传成功`, { exact: true }))
        .toBeVisible({ timeout: 60_000 })

      combinationId = await createCombination(page, comboName)
      await gotoCombinationTab(page)
      const fileId = await fileIdByName(page, filename)
      const existingButton = page.getByTestId('combination-existing')
      await expect(existingButton).toBeEnabled()
      await existingButton.click()

      const dialog = page.locator('.el-dialog')
      await expect(dialog).toBeVisible()
      await dialog.getByTestId('existing-search').fill(filename)
      const dialogRow = dialog.locator('.el-table__row').filter({ hasText: filename })
      await expect(dialogRow).toHaveCount(1)
      await dialogRow.locator('.el-checkbox').click()
      await expect(dialog.getByTestId('existing-selected-count')).toContainText('1 个文件')
      await dialog.getByTestId('import-combination').click()
      await page.getByRole('option', { name: comboName, exact: true }).click()
      await expect(dialog.getByTestId('import-combination')).toContainText(comboName)

      const assignRequest = page.waitForRequest((request) =>
        request.method() === 'POST' && request.url().endsWith('/files/assign_combination/'),
      )
      await page.getByTestId('import-submit').click()
      const payload = (await assignRequest).postDataJSON()
      expect(payload).toEqual({
        file_ids: [fileId],
        combination_id: combinationId,
      })
      expect(payload).not.toHaveProperty('batch_no')

      await expect(dialog).toBeHidden()
      await selectCombination(page, comboName)
      const files = page.getByTestId('combination-files')
      await expect(files).toContainText(filename)
      const row = files.locator('.el-table__row').filter({ hasText: filename })
      await expect(files.locator('.combination-group-header').getByTestId('managed-tag'))
        .toHaveText([comboName])
      await expect(row.getByTestId('managed-tag')).toHaveCount(0)
    } finally {
      await deleteFilesByNameQuiet(page, prefix)
      await deleteCombinationQuiet(page, combinationId)
      cleanupQuiet(csvPath)
    }
  })
})
