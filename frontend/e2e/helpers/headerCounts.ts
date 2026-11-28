import { expect, type Page } from '@playwright/test'

/**
 * 打开查看数据的「表头统计」开关并等首包回来。
 *
 * 2026-11-28 起 Valid / Fail 计数默认关闭，任何要读第三行表头的 e2e 都必须先开它；
 * 只点开关不等请求会在列元信息重建前读到两行表头。
 */
export async function enableHeaderCounts(page: Page) {
  const scope = page.locator('.content-section:visible').first()
  const toggle = scope.getByTestId('header-counts-switch')
  await expect(toggle).not.toHaveClass(/is-checked/)

  const respPromise = page.waitForResponse(
    (r) => r.url().includes('/api/v1/browse/') && r.url().includes('include_counts=1'),
    { timeout: 60_000 },
  )
  await toggle.click()
  expect((await respPromise).status()).toBe(200)
  await expect(toggle).toHaveClass(/is-checked/)
}
