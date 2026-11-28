import { expect, test } from '@playwright/test'
import { COVERAGE, allFeatureIds, releasedFeatureIds } from '../../../docs/intro/.vitepress/theme/coverage'

test.describe('@theme 介绍书功能覆盖', { tag: ['@p2', '@theme'] }, () => {
  test('@p2 功能 ID 在全仓唯一', () => {
    const ids = allFeatureIds()
    expect(new Set(ids).size).toBe(ids.length)
  })

  for (const path of Object.keys(COVERAGE)) {
    test(`@p2 ${path} 已发布功能卡完整覆盖`, async ({ page }) => {
      const ids = releasedFeatureIds(path)
      expect(ids.length).toBeGreaterThan(0)
      await page.goto(`/intro/${path}`, { waitUntil: 'load' })
      for (const id of ids) {
        await expect(page.locator(`[data-feature-id="${id}"]`)).toHaveCount(1)
      }
    })
  }
})
