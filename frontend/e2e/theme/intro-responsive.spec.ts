import { expect, test } from '@playwright/test'

const pages = [
  '/intro/guide/01-overview',
  '/intro/guide/02-quickstart',
  '/intro/guide/03-dashboard',
  '/intro/guide/04-data',
  '/intro/guide/05-analysis',
  '/intro/guide/06-sftp',
  '/intro/guide/07-weight',
  '/intro/guide/08-settings',
  '/intro/guide/09-admin',
  '/intro/guide/11-versions',
  '/intro/guide/13-feature-matrix',
]

test.describe('@theme 介绍书响应式', { tag: ['@p2', '@theme'] }, () => {
  for (const path of pages) {
    test(`@p2 420px 无横向溢出：${path}`, async ({ page }) => {
      await page.setViewportSize({ width: 420, height: 900 })
      await page.goto(path, { waitUntil: 'load' })

      await expect
        .poll(() => page.evaluate(() => ({
          client: document.documentElement.clientWidth,
          scroll: document.documentElement.scrollWidth,
        })))
        .toEqual({ client: 420, scroll: 420 })
    })
  }

  test('@p2 1440px 侧栏保留完整章节标题宽度', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/intro/guide/04-data', { waitUntil: 'load' })
    const widths = await page.evaluate(() => ({
      sidebar: document.querySelector('.VPSidebar')!.getBoundingClientRect().width,
      nav: document.querySelector('.VPSidebar .nav')!.getBoundingClientRect().width,
    }))
    expect(widths.sidebar).toBeGreaterThanOrEqual(220)
    expect(widths.nav).toBeGreaterThanOrEqual(170)
  })

  test('@p2 1920px 侧栏滚动条细且中性，导航不被宽屏公式推开', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1080 })
    await page.goto('/intro/guide/03-dashboard', { waitUntil: 'load' })
    const metrics = await page.locator('.VPSidebar').evaluate((sidebar) => {
      const style = getComputedStyle(sidebar)
      const scrollbar = getComputedStyle(sidebar, '::-webkit-scrollbar')
      return {
        width: sidebar.getBoundingClientRect().width,
        paddingLeft: Number.parseFloat(style.paddingLeft),
        scrollbarWidth: style.scrollbarWidth,
        scrollbarTrackWidth: Number.parseFloat(scrollbar.width),
        scrollbarColor: style.scrollbarColor,
      }
    })
    expect(metrics.width).toBeLessThanOrEqual(288)
    expect(metrics.paddingLeft).toBeLessThanOrEqual(24)
    expect(metrics.scrollbarWidth).toBe('thin')
    expect(metrics.scrollbarTrackWidth).toBeLessThanOrEqual(6)
    expect(metrics.scrollbarColor).not.toContain('rgb(37, 99, 235)')
  })

  test('@p2 420px 展开完整能力清单后仍无横向溢出', async ({ page }) => {
    await page.setViewportSize({ width: 420, height: 900 })
    await page.goto('/intro/guide/04-data', { waitUntil: 'load' })
    const details = page.locator('.fc-details')
    for (let index = 0; index < await details.count(); index += 1) {
      await details.nth(index).locator('summary').click()
    }
    await expect.poll(() => page.evaluate(() => ({
      client: document.documentElement.clientWidth,
      scroll: document.documentElement.scrollWidth,
    }))).toEqual({ client: 420, scroll: 420 })
  })

  for (const theme of ['light', 'dark'] as const) {
    for (const width of [1024, 420]) {
      test(`@p2 ${width}px ${theme} 主题核心章节无横向溢出`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 })
        await page.emulateMedia({ colorScheme: theme })
        await page.goto('/intro/', { waitUntil: 'load' })
        for (const path of ['/intro/guide/04-data', '/intro/guide/05-analysis', '/intro/guide/08-settings']) {
          await page.goto(path, { waitUntil: 'load' })
          await expect.poll(() => page.evaluate(() => ({
            client: document.documentElement.clientWidth,
            scroll: document.documentElement.scrollWidth,
            theme: document.documentElement.classList.contains('dark') ? 'dark' : 'light',
          }))).toEqual({ client: width, scroll: width, theme })
        }
      })
    }
  }
})
