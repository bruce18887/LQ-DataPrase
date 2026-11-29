import { expect, test } from '@playwright/test'
import { COVERAGE, releasedFeatureIds } from '../../../docs/intro/.vitepress/theme/coverage'

test.describe('@theme 介绍书宽屏布局', { tag: ['@p2', '@theme'] }, () => {
  test('@p2 功能页显示统一章节页头与子 tab 导航', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/intro/guide/04-data', { waitUntil: 'load' })

    await expect(page.locator('.doc-header')).toBeVisible()
    await expect(page.locator('.doc-header .doc-kicker')).toContainText('功能巡礼')
    await expect(page.locator('.chapter-nav a')).toHaveCount(7)
  })

  test('@p2 子章节导航随点击高亮当前章节', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/intro/guide/03-dashboard', { waitUntil: 'load' })
    const items = page.locator('.chapter-nav a')
    await expect(items.first()).toHaveAttribute('aria-current', 'true')
    await items.nth(1).click()
    await expect(items.nth(1)).toHaveAttribute('aria-current', 'true')
    await expect(items.first()).not.toHaveAttribute('aria-current', 'true')
  })

  for (const path of ['03-dashboard', '05-analysis', '06-sftp', '07-weight', '08-settings', '09-admin']) {
    test(`@p2 功能页统一页头：${path}`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto(`/intro/guide/${path}`, { waitUntil: 'load' })

      await expect(page.locator('.doc-header')).toBeVisible()
      const navCount = await page.locator('.chapter-nav a').count()
      if (navCount > 0) expect(navCount).toBeGreaterThanOrEqual(1)
    })
  }

  for (const path of ['01-overview', '02-quickstart', '10-faq', '11-versions', '12-glossary']) {
    test(`@p2 附录与入口页统一页头：${path}`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.goto(`/intro/guide/${path}`, { waitUntil: 'load' })
      await expect(page.locator('.doc-header')).toBeVisible()
    })
  }

  test('@p2 首页提供产品指标与学习路径', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/intro/', { waitUntil: 'load' })

    await expect(page.locator('.home-metrics')).toBeVisible()
    await expect(page.locator('.home-metric')).toHaveCount(3)
    await expect(page.locator('.home-path a')).toHaveCount(4)
    const releasedCount = Object.keys(COVERAGE).flatMap((path) => releasedFeatureIds(path)).length
    await expect(page.locator('.home-metric b').nth(1)).toHaveText(String(releasedCount))
  })

  test('@p2 1440px 功能组收敛为摘要卡且完整清单可展开', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/intro/guide/04-data', { waitUntil: 'load' })
    await expect(page.locator('.VPDoc .content-container')).toBeVisible()
    await expect(page.locator('.feat')).toHaveCount(7)
    await expect(page.locator('.feat .fc')).toHaveCount(7)
    await expect(page.locator('.fc-new').first()).toBeVisible()

    const details = page.locator('.fc-details').first()
    await details.locator('summary').click()
    await expect(details.locator('.fc-row').first()).toBeVisible()

    const metrics = await page.evaluate(() => {
      const box = (selector: string) => {
        const el = document.querySelector(selector)
        if (!el) return null
        const rect = el.getBoundingClientRect()
        return { width: rect.width, right: rect.right }
      }
      return {
        client: document.documentElement.clientWidth,
        scroll: document.documentElement.scrollWidth,
        content: box('.VPDoc .content-container'),
        prose: box('.vp-doc > div > p'),
        shot: box('.shot'),
      }
    })

    expect(metrics.scroll).toBe(metrics.client)
    expect(metrics.content?.width).toBeGreaterThanOrEqual(880)
    expect(metrics.prose?.width).toBeLessThanOrEqual(780)
    expect(metrics.shot?.width).toBeGreaterThanOrEqual(880)
  })

  test('@p2 1920px 主区继续加宽且右侧留白收敛', async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1080 })
    await page.goto('/intro/guide/04-data', { waitUntil: 'load' })
    await expect(page.locator('.VPDoc .content-container')).toBeVisible()

    const metrics = await page.evaluate(() => {
      const content = document.querySelector('.VPDoc .content-container')?.getBoundingClientRect()
      const aside = document.querySelector('.VPDoc .aside')?.getBoundingClientRect()
      return {
        client: document.documentElement.clientWidth,
        scroll: document.documentElement.scrollWidth,
        contentWidth: content?.width ?? 0,
        rightGap: aside ? innerWidth - aside.right : innerWidth,
      }
    })

    expect(metrics.scroll).toBe(metrics.client)
    expect(metrics.contentWidth).toBeGreaterThanOrEqual(1040)
    expect(metrics.rightGap).toBeLessThanOrEqual(220)
  })
})
