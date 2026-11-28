import { test, expect } from '@playwright/test'

import { SEEDED_FILES } from '../fixtures/test-data'
import { openViewTab } from '../helpers/viewTab'

/**
 * 文件选择器右键复制完整文件名（2026-11-28）。
 *
 * 只断「有 toast」不够：真正要的是剪贴板里是**完整文件名**，而不是输入框里
 * 被省略号截断的显示文本。这里读系统剪贴板做承重断言。
 */
test.use({ permissions: ['clipboard-read', 'clipboard-write'] })

test.describe('选择器右键复制名称', { tag: ['@data'] }, () => {
  test('@p1 右键已选文件复制完整文件名', async ({ page }) => {
    await openViewTab(page, SEEDED_FILES.CTA8280F_FT)
    const select = page.locator('.active-file-banner .el-select').first()
    await expect(select).toBeVisible()

    await select.click({ button: 'right' })

    const copied = await page.evaluate(() => navigator.clipboard.readText())
    expect(copied).toBe(SEEDED_FILES.CTA8280F_FT)
    await expect(
      page.locator('.el-message--success').filter({ hasText: '已复制文件名' }),
    ).toBeVisible()
  })

  test('@p1 右键下拉选项复制列名', async ({ page }) => {
    await openViewTab(page, SEEDED_FILES.CTA8280F_FT)
    await page.locator('.test-col-selector .el-select').click()

    const option = page.locator('.el-popper.dp-col-popper .el-select-dropdown__item').first()
    await expect(option).toBeVisible()
    const label = (await option.textContent())?.trim() ?? ''
    expect(label.length).toBeGreaterThan(0)

    await option.click({ button: 'right' })

    const copied = await page.evaluate(() => navigator.clipboard.readText())
    expect(copied).toBe(label)
    await expect(
      page.locator('.el-message--success').filter({ hasText: '已复制列名' }),
    ).toBeVisible()
  })
})
