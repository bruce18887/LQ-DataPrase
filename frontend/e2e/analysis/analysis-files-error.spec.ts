import { test, expect } from '@playwright/test'
import { gotoApp } from '../helpers/nav'

test.describe('分析页文件列表错误态', { tag: ['@p1', '@analysis'] }, () => {
  test('@p1 请求失败显示错误与重试，重试成功后错误态消失', async ({ page }) => {
    let fail = true
    await page.route('**/api/v1/files/options/**', (route) => {
      if (!fail) return route.continue()
      return route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({
          code: 'internal_error',
          message: '服务器内部错误',
        }),
      })
    })

    await gotoApp(page, '/analysis')

    const alert = page.getByTestId('analysis-files-error')
    await expect(alert).toBeVisible()
    await expect(alert).toContainText('服务器内部错误')

    fail = false
    await page.getByTestId('analysis-files-retry').click()
    await expect(alert).toHaveCount(0)
  })
})
