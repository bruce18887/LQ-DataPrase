import { test, expect } from '@playwright/test'
import { gotoApp } from '../helpers/nav'
import { deleteBatchQuiet, deleteFilesByNameQuiet } from '../helpers/cleanup'
import { popperOf } from '../helpers/elplus'
import {
  COMBINATION_CSV,
  captureArea,
  captureDialog,
  createCombination,
  deleteCombinationById,
  deleteCombinationByName,
  expectTokenColor,
  openCombinationTab,
  pickLabCombination,
  selectCombination,
  uploadCombinationFile,
} from '../helpers/combination'

test.describe('组合管理', { tag: ['@p2', '@data'] }, () => {
  for (const theme of ['light', 'night'] as const) {
    test(`${theme}：创建、重命名与删除组合`, async ({ page }, testInfo) => {
      await page.addInitScript((value) => localStorage.setItem('theme', value), theme)
      await gotoApp(page, '/data')
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
      await openCombinationTab(page)
      await expect(page.getByTestId('combination-select')).toHaveCount(0)
      // 组合页不再有「未分组文件」伪范围：未选中组合时只显示空状态
      await expect(page.getByTestId('combination-row-select-ungrouped')).toHaveCount(0)
      await expect(page.getByTestId('combination-detail-empty')).toBeVisible()

      const name = `e2e_combo_${theme}_${Date.now()}`
      const renamed = `${name}_lab`
      try {
        await page.getByTestId('combination-create').click()
        await expect(page.getByTestId('combination-name-input')).toBeFocused()
        await expectTokenColor(page.getByTestId('combination-detail-panel'), 'backgroundColor', '--card')
        await expectTokenColor(page.locator('.el-dialog'), 'backgroundColor', '--card-glass')
        await captureDialog(page, testInfo, theme, 'create')
        await page.getByTestId('combination-name-input').fill(name)
        await page.getByTestId('combination-save').click()
        await expect(page.getByTestId('combination-current-name')).toHaveText(name)
        await expect(page.getByTestId('combination-manage-table')).toContainText(name)
        await expectTokenColor(page.getByTestId('combination-current-name'), 'color', '--text')

        await page.getByTestId('combination-rename').click()
        await expect(page.getByTestId('combination-name-input')).toHaveValue(name)
        await captureDialog(page, testInfo, theme, 'rename')
        await page.getByTestId('combination-name-input').fill(renamed)
        await page.getByTestId('combination-save').click()
        await expect(page.getByTestId('combination-current-name')).toHaveText(renamed)
        await expect(page.getByTestId('combination-manage-table')).toContainText(renamed)

        await page.getByTestId('combination-delete').click()
        await expect(page.getByRole('button', { name: '确认删除组合', exact: true })).toBeVisible()
        await captureDialog(page, testInfo, theme, 'delete')
        await page.getByRole('button', { name: '确认删除组合', exact: true }).click()
        await expect(page.getByTestId('combination-current-name')).toHaveCount(0)
      } finally {
        await deleteCombinationByName(page, name)
        await deleteCombinationByName(page, renamed)
      }
    })
  }

  test('普通组合扁平展示：不出现批次分节与批次号，未分组不在组合页展示', async ({ page }) => {
    await gotoApp(page, '/data')
    const prefix = `e2e_combo_flat_${Date.now()}`
    const comboName = `${prefix}_combo`
    let combinationId: number | null = null
    try {
      combinationId = await createCombination(page, comboName)
      const first = `${prefix}_a.csv`
      const second = `${prefix}_b.csv`
      const third = `${prefix}_c.csv`
      const ungrouped = `${prefix}_d.csv`
      await uploadCombinationFile(page, combinationId, first)
      await uploadCombinationFile(page, combinationId, second)
      await uploadCombinationFile(page, combinationId, third)
      await uploadCombinationFile(page, null, ungrouped)

      await gotoApp(page, '/data')
      await openCombinationTab(page)
      // 未选中组合时只有空状态，没有「未分组文件」伪范围
      await expect(page.getByTestId('combination-detail-empty')).toBeVisible()
      await expect(page.getByTestId('combination-row-select-ungrouped')).toHaveCount(0)

      const files = page.getByTestId('combination-files')
      await selectCombination(page, comboName)
      await expect(page.getByTestId('combination-current-name')).toHaveText(comboName)
      await expect(files.getByText(ungrouped, { exact: true })).toHaveCount(0)
      // 普通组合不带批次：无「有批次/无批次」分节，也不出现批次号字样。
      await expect(files.getByText('有批次文件', { exact: true })).toHaveCount(0)
      await expect(files.getByText('无批次文件', { exact: true })).toHaveCount(0)
      await expect(files.getByText(/批次号/)).toHaveCount(0)
      await expect(files.locator('.combination-batch-group')).toHaveCount(0)
      await expect(files.locator('.combination-unbatched-group')).toHaveCount(1)
      await expect(files).toContainText(first)
      await expect(files).toContainText(second)
      await expect(files).toContainText(third)
    } finally {
      await deleteFilesByNameQuiet(page, prefix)
      if (combinationId != null) await deleteCombinationById(page, combinationId)
    }
  })

  test('移出所有成员后当前组合为空，组合页不再展示未分组范围', async ({ page }) => {
    await gotoApp(page, '/data')
    const prefix = `e2e_combo_clear_${Date.now()}`
    const comboName = `${prefix}_combo`
    const grouped = `${prefix}_grouped.csv`
    const ungrouped = `${prefix}_ungrouped.csv`
    let combinationId: number | null = null
    try {
      combinationId = await createCombination(page, comboName)
      await uploadCombinationFile(page, combinationId, grouped)
      await uploadCombinationFile(page, null, ungrouped)

      await gotoApp(page, '/data')
      await openCombinationTab(page)
      // 未选中组合：只有空状态，范围计数不渲染
      await expect(page.getByTestId('combination-detail-empty')).toBeVisible()
      await expect(page.getByTestId('combination-scope-count')).toHaveCount(0)

      const scopeCount = page.getByTestId('combination-scope-count')
      const files = page.getByTestId('combination-files')
      await selectCombination(page, comboName)
      await expect(scopeCount).toHaveText('1 个文件')
      await expect(files.getByText(grouped, { exact: true })).toBeVisible()
      await expect(files.getByText(ungrouped, { exact: true })).toHaveCount(0)

      await files.locator('.el-table__row').filter({ hasText: grouped })
        .getByRole('button', { name: '解除组合', exact: true }).click()
      await expect(scopeCount).toHaveText('0 个文件')
      await expect(files.getByText(grouped, { exact: true })).toHaveCount(0)
      await expect(files.getByText(`${comboName}暂无文件，可在文件列表勾选单文件后归组`))
        .toBeVisible()
      // 未分组文件只在文件列表可见，不在组合页出现
      await expect(files.getByText(ungrouped, { exact: true })).toHaveCount(0)
    } finally {
      await deleteFilesByNameQuiet(page, prefix)
      if (combinationId != null) await deleteCombinationById(page, combinationId)
    }
  })

  for (const kind of ['gage', 'buyoff'] as const) {
    test(`${kind}：组合入口收敛候选，手动切签清空上下文`, async ({ page }) => {
      await gotoApp(page, '/data')
      const prefix = `e2e_rep_${kind}_${Date.now()}`
      const comboName = `${prefix}_combo`
      const grouped = `${prefix}_grouped.csv`
      const ungrouped = `${prefix}_control.csv`
      try {
        const combinationId = await createCombination(page, comboName)
        await uploadCombinationFile(page, combinationId, grouped)
        await uploadCombinationFile(page, null, ungrouped)
        await gotoApp(page, '/data')
        await openCombinationTab(page)
        await selectCombination(page, comboName)
        await page.getByTestId(`combination-open-${kind}`).click()

        const manualTarget = kind === 'gage' ? 'Site 仍需手动分配' : '角色仍需手动分配'
        const contextAlert = page.getByText(
          `当前组合：${comboName}；候选文件已收敛，${manualTarget}`,
          { exact: true },
        )
        await expect(contextAlert).toBeVisible()
        const select = page.getByRole('combobox', {
          name: kind === 'gage' ? '选择Gage文件' : '选择角色用户',
        }).first()
        const selectWrapper = select.locator('xpath=ancestor::div[contains(@class, "el-select__wrapper")][1]')
        await selectWrapper.click()
        const popper = popperOf(page, 'dp-file-select-dropdown')
        const groupedOption = popper.locator('.el-select-dropdown__item').filter({ hasText: grouped })
        const ungroupedOption = popper.locator('.el-select-dropdown__item').filter({ hasText: ungrouped })
        await expect(groupedOption).toHaveCount(1)
        await expect(ungroupedOption).toHaveCount(0)
        await expect(select).toHaveValue('')

        await page.keyboard.press('Escape')
        await expect(popper).toHaveCount(0)
        await page.getByRole('tab', {
          name: kind === 'gage' ? /Gage Summary/ : /Buyoff Form/,
        }).click()
        await expect(contextAlert).toHaveCount(0)
        await selectWrapper.click()
        await expect(ungroupedOption).toHaveCount(1)
      } finally {
        await deleteFilesByNameQuiet(page, prefix)
        await deleteCombinationByName(page, comboName)
      }
    })
  }

  for (const theme of ['light', 'night'] as const) {
    test(`${theme}：文件列表上传归入组合并显示只读组合标签`, async ({ page }, testInfo) => {
      await page.addInitScript((value) => localStorage.setItem('theme', value), theme)
      await gotoApp(page, '/data')
      const name = `e2e_combo_tags_${theme}_${Date.now()}`
      const filename = `combo_single_${theme}_${Date.now()}.csv`
      const comboId = await createCombination(page, name)
      try {
        // 组合列表是页面激活时拉的：新建后重进页面，上传区的「加入组合」才有该项
        await gotoApp(page, '/data')
        // 上传统一在文件列表：先选「加入组合」，再上传
        await page.locator('button').filter({ hasText: '上传文件' }).click()
        const upload = page.getByTestId('file-upload-area')
        await expect(upload).toBeVisible()
        const comboSelect = upload.getByTestId('import-combination')
        await comboSelect.click()
        await comboSelect.getByRole('combobox').fill(name)
        await page.keyboard.press('ArrowDown')
        await page.keyboard.press('Enter')
        await expect(comboSelect).toContainText(name)
        await captureArea(page, testInfo, theme, 'upload-options', upload)
        const manualTagInput = upload.getByTestId('import-manual-tags').locator('input[role="combobox"]')
        const manualTagSelect = upload.getByTestId('import-manual-tags')
        await manualTagInput.fill('manual')
        await expect(page.getByRole('option', { name: 'manual', exact: true })).toBeVisible()
        await manualTagInput.press('ArrowDown')
        await manualTagInput.press('Enter')
        await expect(manualTagSelect.locator('.el-select__selected-item:not(.el-select__input-wrapper)')).toHaveText('manual')
        await manualTagInput.fill(name.toUpperCase())
        await page.getByRole('option', { name: name.toUpperCase(), exact: true }).click()
        await expect(manualTagSelect.locator('.el-select__selected-item:not(.el-select__input-wrapper)')).toHaveText('manual')
        await expect(page.getByText('系统标签由组合自动维护，不能作为手动标签重复添加')).toBeVisible()
        const uploadResponse = page.waitForResponse((response) =>
          response.request().method() === 'POST' && response.url().endsWith('/api/v1/upload/'),
        )
        await upload.locator('input[type=file]').setInputFiles({
          name: filename,
          mimeType: 'text/csv',
          buffer: Buffer.from(COMBINATION_CSV),
        })
        const created = await (await uploadResponse).json() as Array<{ tags: string[] }>
        expect(created[0].tags).toEqual(['manual'])

        // 组合管理里读该文件的只读系统标签（共享标签上移到分组头显示一次）
        await openCombinationTab(page)
        await selectCombination(page, name)
        const files = page.getByTestId('combination-files')
        await expect(files).toContainText(filename)
        const row = files.locator('.el-table__row').filter({ hasText: filename })
        await expect(row.getByTestId('manual-tag')).toHaveCount(1)
        await expect(row.getByTestId('manual-tag')).toHaveText('manual')
        const groupHeader = files.locator('.combination-group-header')
        await expect(groupHeader.getByTestId('managed-tag')).toHaveText(name)
        await expect(groupHeader.getByTestId('managed-tag')).toHaveCount(1)
        await expect(groupHeader.getByTestId('managed-tag').locator('.el-tag__close')).toHaveCount(0)
        await expect(row.getByTestId('managed-tag')).toHaveCount(0)
        await captureArea(page, testInfo, theme, 'managed-tags', files.locator('.combination-unbatched-group'))

        await page.getByTestId('combination-rename').click()
        await page.getByTestId('combination-name-input').fill(`${name}_lab`)
        await page.getByTestId('combination-save').click()
        await expect(groupHeader.getByTestId('managed-tag').filter({ hasText: `${name}_lab` })).toBeVisible()
        await expect(row.getByTestId('manual-tag')).toHaveText('manual')

        // 页签可访问名 = 常驻正文 + `.tab-badge` 计数（`DataManagement.vue` 头注释与
        // `test/unit/dataIconGate.spec.ts` 都记录过 Chromium 实测「文件列表 12」）。
        // 原断言是子串 `/文件列表/`：`List 文件列表` 这种把图标名漏进可访问名的形态照样绿，
        // 而它恰是本批「图标位 aria-hidden、可访问名只有正文」的唯一浏览器侧证据。
        // 这里按 DOM 实际产出的全名做 exact 匹配——多出图标名/任何前后缀都会 0 命中。
        const filesTab = page.getByRole('tab', { name: /^文件列表/ })
        const badge = filesTab.locator('.tab-badge')
        const badgeText = (await badge.count()) ? ` ${(await badge.innerText()).trim()}` : ''
        const filesTabExact = page.getByRole('tab', { name: `文件列表${badgeText}`, exact: true })
        await expect(
          filesTabExact,
          '「文件列表」页签的可访问名必须逐字等于「正文 + 计数」：图标名不得混入',
        ).toHaveCount(1)
        await filesTabExact.click()
        const listRow = page.locator('.file-list-tab .el-table__row').filter({ hasText: filename })
        await expect(listRow).toBeVisible()
        await expect(listRow.getByTestId('manual-tag')).toHaveText('manual')
        await expect(listRow.getByTestId('manual-tag').locator('.el-tag__close')).toHaveCount(1)
        await expect(listRow.getByTestId('managed-tag').locator('.el-tag__close')).toHaveCount(0)
      } finally {
        await deleteFilesByNameQuiet(page, filename)
        await deleteCombinationById(page, comboId)
      }
    })
  }

  for (const theme of ['light', 'night'] as const) {
    test(`${theme}：文件列表组合筛选与批量组合（普通组合不带批次）`, async ({ page }, testInfo) => {
      await page.addInitScript((value) => localStorage.setItem('theme', value), theme)
      await gotoApp(page, '/data')
      const prefix = `e2e_as_${theme}_${Date.now()}`
      const comboName = `${prefix}_combo`
      const first = `${prefix}_a.csv`
      const second = `${prefix}_b.csv`
      const comboId = await createCombination(page, comboName)
      try {
        const firstId = await uploadCombinationFile(page, null, first, ['manual'])
        const secondId = await uploadCombinationFile(page, null, second)
        await gotoApp(page, '/data')
        const row = (name: string) => page.locator('.file-list-tab .el-table__row').filter({ hasText: name })
        await expect(row(first)).toBeVisible()
        await row(first).locator('.el-checkbox').first().click()
        await row(second).locator('.el-checkbox').first().click()
        // 统一组合弹窗默认「普通组合（实验室数据）」：普通组合分支不提供批次号输入
        await page.getByTestId('file-combine').click()
        const dialog = page.locator('.el-dialog')
        await expect(dialog).toBeVisible()
        await expect(dialog.getByTestId('combine-kind-lab').locator('input')).toBeChecked()
        await expect(dialog.getByTestId('combine-batch-no')).toHaveCount(0)
        await captureArea(page, testInfo, theme, 'assign-options', dialog)
        await pickLabCombination(page, dialog, comboName)
        const assignRequest = page.waitForRequest((request) =>
          request.method() === 'POST' && request.url().endsWith('/files/assign_combination/'),
        )
        await dialog.getByTestId('combine-submit').click()
        expect((await assignRequest).postDataJSON()).toEqual({
          file_ids: [firstId, secondId],
          combination_id: comboId,
        })
        await expect(dialog).toBeHidden()
        await expect(page.getByText('已将 2 个文件加入普通组合')).toBeVisible()
        // 普通组合只维护组合名一个系统标签，不再生成「组合 / 批次号」子标签
        await expect(row(first).getByTestId('managed-tag')).toHaveText([comboName])
        await expect(row(first).getByTestId('managed-tag').locator('.el-tag__close')).toHaveCount(0)

        await page.getByTestId('file-combination-filter').click()
        await page.getByTestId('file-combination-filter').getByRole('combobox').fill(comboName)
        await page.keyboard.press('ArrowDown')
        await page.keyboard.press('Enter')
        await expect(page.getByTestId('file-combination-filter')).toContainText(comboName)
        await expect(row(first)).toBeVisible()
        await expect(row(second)).toBeVisible()

        await row(first).locator('.add-tag-btn').click()
        await row(first).locator('.tag-native-input').fill(comboName.toUpperCase())
        await row(first).locator('.tag-native-input').press('Enter')
        await expect(page.getByText('该标签由组合自动维护，不能作为手动标签重复添加')).toBeVisible()
        await expect(row(first).getByTestId('manual-tag')).toHaveCount(1)

        // 再次组合同一文件：提交体只带 file_ids/combination_id，手动标签保持不变
        await row(first).locator('.el-checkbox').first().click()
        await page.getByTestId('file-combine').click()
        await pickLabCombination(page, dialog, comboName)
        const recombineRequest = page.waitForRequest((request) =>
          request.method() === 'POST' && request.url().endsWith('/files/assign_combination/'),
        )
        await dialog.getByTestId('combine-submit').click()
        expect((await recombineRequest).postDataJSON()).toEqual({
          file_ids: [firstId],
          combination_id: comboId,
        })
        await expect(row(first).getByTestId('managed-tag')).toHaveText([comboName])
        const saved = await page.evaluate(async (id) => {
          const token = localStorage.getItem('access_token')
          const response = await fetch(`/api/v1/files/${id}/`, {
            headers: token ? { Authorization: `Bearer ${token}` } : {},
          })
          return response.json()
        }, firstId)
        expect(saved.batch_no).toBe('')
        expect(saved.tags).toEqual(['manual'])
      } finally {
        await deleteFilesByNameQuiet(page, prefix)
        await deleteCombinationById(page, comboId)
      }
    })
  }

  test('批次组合由批次自动创建并接受批次号', async ({ page }) => {
    await gotoApp(page, '/data')
    const prefix = `e2e_cb_${Date.now()}`
    const batchName = `${prefix}_batch`
    const first = `${prefix}_a.csv`
    const second = `${prefix}_b.csv`
    try {
      await uploadCombinationFile(page, null, first)
      await uploadCombinationFile(page, null, second)
      await gotoApp(page, '/data')
      const row = (name: string) => page.locator('.file-list-tab .el-table__row').filter({ hasText: name })
      await row(first).locator('.el-checkbox').first().click()
      await row(second).locator('.el-checkbox').first().click()
      await page.getByTestId('file-combine').click()
      await page.getByTestId('combine-kind-batch').click()
      await page.getByTestId('combine-new-name').fill(batchName)
      await page.getByTestId('combine-batch-no').fill('Combine-Lot')
      await expect(page.getByTestId('combine-submit')).toBeEnabled()
      const combineRequest = page.waitForRequest((request) =>
        request.method() === 'POST' && request.url().endsWith('/files/combine/'),
      )
      await page.getByTestId('combine-submit').click()
      const payload = (await combineRequest).postDataJSON()
      expect(payload).toMatchObject({
        batch_name: batchName,
        batch_no: 'Combine-Lot',
      })
      // 批次组合由批次自动维护，提交体不得再带 combination_id
      expect(payload).not.toHaveProperty('combination_id')
      await expect(page.getByText(/已组合 2 个文件为批次/).first()).toBeVisible()
      // 自动切到组合管理并激活自动创建的批次组合
      await expect(page.getByTestId('combination-upload')).toBeVisible()
      await expect(page.getByTestId('combination-current-name')).toHaveText(batchName)
      await expect(page.getByTestId('combination-kind-badge').first()).toBeVisible()
      const files = page.getByTestId('combination-files')
      await expect(files).toContainText(`${batchName} / Combine-Lot`)
      // 有批次号时只出现「有批次文件」，不得再出现「无批次」或「缺失」字样。
      await expect(files.getByText('有批次文件', { exact: true })).toBeVisible()
      await expect(files.getByText('无批次文件', { exact: true })).toHaveCount(0)
      await expect(files.getByText('批次号：缺失', { exact: true })).toHaveCount(0)
    } finally {
      await deleteBatchQuiet(page, batchName)
      await deleteFilesByNameQuiet(page, prefix)
    }
  })

  test('批次组合缺批次号时标注缺失，不称无批次', async ({ page }) => {
    await gotoApp(page, '/data')
    const prefix = `e2e_cb0_${Date.now()}`
    const batchName = `${prefix}_batch`
    const first = `${prefix}_a.csv`
    const second = `${prefix}_b.csv`
    try {
      await uploadCombinationFile(page, null, first)
      await uploadCombinationFile(page, null, second)
      await gotoApp(page, '/data')
      const row = (name: string) => page.locator('.file-list-tab .el-table__row').filter({ hasText: name })
      await row(first).locator('.el-checkbox').first().click()
      await row(second).locator('.el-checkbox').first().click()
      await page.getByTestId('file-combine').click()
      await page.getByTestId('combine-kind-batch').click()
      await page.getByTestId('combine-new-name').fill(batchName)
      // 批次号留空：组合后的批次行 batch_no 为空，页面必须如实标注缺失。
      await expect(page.getByTestId('combine-submit')).toBeEnabled()
      await page.getByTestId('combine-submit').click()
      await expect(page.getByText(/已组合 2 个文件为批次/).first()).toBeVisible()
      await expect(page.getByTestId('combination-upload')).toBeVisible()
      await expect(page.getByTestId('combination-current-name')).toHaveText(batchName)

      const files = page.getByTestId('combination-files')
      await expect(files.getByText('缺批次号的文件', { exact: true })).toBeVisible()
      await expect(files.getByText('批次号：缺失', { exact: true })).toBeVisible()
      await expect(files.getByText('无批次文件', { exact: true })).toHaveCount(0)
      await expect(files.getByText('有批次文件', { exact: true })).toHaveCount(0)
    } finally {
      await deleteBatchQuiet(page, batchName)
      await deleteFilesByNameQuiet(page, prefix)
    }
  })

  test('解除组合只清组合并保留手动标签', async ({ page }) => {
    await gotoApp(page, '/data')
    const prefix = `e2e_combo_unassign_${Date.now()}`
    const comboName = `${prefix}_combo`
    const filename = `${prefix}.csv`
    const tags = ['manual-keep', 'qa-check']
    let combinationId: number | null = null
    try {
      combinationId = await createCombination(page, comboName)
      const fileId = await uploadCombinationFile(page, combinationId, filename, tags)

      await gotoApp(page, '/data')
      await openCombinationTab(page)
      await selectCombination(page, comboName)
      const files = page.getByTestId('combination-files')
      const row = files.locator('.el-table__row').filter({ hasText: filename })
      await expect(row).toBeVisible()
      const viewBtn = row.getByTestId('batch-file-action-view')
      await expect(viewBtn).toHaveAttribute('aria-label', '查看')
      await expect(viewBtn).not.toContainText('查看')
      await expect(viewBtn.locator('.el-icon')).toHaveCount(1)
      const removeBtn = row.getByTestId('batch-file-action-remove')
      await expect(removeBtn).toHaveAttribute('aria-label', '解除组合')
      await expect(removeBtn).not.toContainText('解除组合')
      await expect(removeBtn.locator('.el-icon')).toHaveCount(1)
      await expect(row.getByRole('button', { name: '移出', exact: true })).toHaveCount(0)
      const assignRequest = page.waitForRequest((request) =>
        request.method() === 'POST' && request.url().endsWith('/files/assign_combination/'),
      )
      await row.getByRole('button', { name: '解除组合', exact: true }).click()
      expect((await assignRequest).postDataJSON()).toEqual({
        file_ids: [fileId],
        combination_id: null,
      })

      await expect(row).toHaveCount(0)
      await expect(page.getByTestId('combination-scope-count')).toHaveText('0 个文件')
      // 解除后的文件回到未分组，但组合页没有未分组范围，不再在此展示
      await expect(files.getByText(filename, { exact: true })).toHaveCount(0)

      const saved = await page.evaluate(async (id) => {
        const token = localStorage.getItem('access_token')
        const response = await fetch(`/api/v1/files/${id}/`, {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        })
        if (!response.ok) throw new Error(`读取文件失败：${response.status}`)
        return response.json()
      }, fileId)
      expect(saved.combination_id ?? null).toBeNull()
      expect(saved.combination_name ?? null).toBeNull()
      // 普通组合不带批次：单文件解除后也没有批次号。
      expect(saved.batch_no).toBe('')
      expect([...saved.tags].sort()).toEqual([...tags].sort())
    } finally {
      await deleteFilesByNameQuiet(page, prefix)
      if (combinationId != null) await deleteCombinationById(page, combinationId)
    }
  })
})
