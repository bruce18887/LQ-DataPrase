import { expect, test } from '@playwright/test'

import { COVERAGE, releasedFeatureIds } from '../../../docs/intro/.vitepress/theme/coverage'

test.describe('@theme 介绍书功能覆盖矩阵', { tag: ['@p2', '@theme'] }, () => {
  test('@p2 矩阵逐页列出全部已发布功能且链接到对应功能卡', async ({ page }) => {
    const expected = Object.keys(COVERAGE).flatMap((path) => releasedFeatureIds(path))
    await page.goto('/intro/guide/13-feature-matrix', { waitUntil: 'load' })

    await expect(page.locator('[data-matrix-feature-id]')).toHaveCount(expected.length)
    for (const id of expected) {
      const link = page.locator(`[data-matrix-feature-id="${id}"]`)
      await expect(link).toHaveCount(1)
      await expect(link).toHaveAttribute('href', new RegExp(`#feature-${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`))
    }
  })

  test('@p2 点击矩阵功能名跨页展开目标并支持返回', async ({ page }) => {
    await page.goto('/intro/guide/13-feature-matrix', { waitUntil: 'load' })
    const link = page.locator('[data-matrix-feature-id="data.files.soft-hide"]')
    await link.click()
    await expect(page).toHaveURL(/\/intro\/guide\/04-data#feature-data\.files\.soft-hide$/)
    const row = page.locator('[data-feature-id="data.files.soft-hide"]')
    await expect(row).toBeVisible()
    await expect.poll(() => row.evaluate((element) => element.closest('details')?.open)).toBe(true)
    await page.goBack()
    await expect(page).toHaveURL(/\/intro\/guide\/13-feature-matrix$/)
  })
})
