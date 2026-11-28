import { expect, test } from '@playwright/test'
import { COVERAGE } from '../../../docs/intro/.vitepress/theme/coverage'

test.describe('@theme 介绍书实拍标注与目录层级', { tag: ['@p2', '@theme'] }, () => {
  test('@p2 新功能圆点、气泡与图下清单同步显示 NEW', async ({ page }) => {
    await page.goto('/intro/guide/05-analysis', { waitUntil: 'load' })
    const marker = page.locator('.hs.is-new').first()
    await expect(marker).toBeVisible()
    await marker.click()
    await expect(page.locator('.hs-bubble .tag')).toContainText('NEW')
    await expect(page.locator('.shot-note-new').first()).toBeVisible()
  })

  test('@p2 功能矩阵锚点自动展开对应能力清单', async ({ page }) => {
    await page.goto('/intro/guide/04-data#feature-data.files.soft-hide', { waitUntil: 'load' })
    const row = page.locator('[data-feature-id="data.files.soft-hide"]')
    await expect(row).toBeVisible()
    await expect(row.locator('.fc-since')).toContainText('0.9.0')
  })

  test('@p2 全部章节实拍图片加载且保持原始纵横比', async ({ page }) => {
    const pageErrors: string[] = []
    const badResponses: string[] = []
    page.on('pageerror', (error) => pageErrors.push(error.message))
    page.on('response', (response) => {
      if (response.status() >= 400 && !/\/(favicon\.ico|favicon\.svg)$/.test(new URL(response.url()).pathname)) {
        badResponses.push(`${response.status()} ${response.url()}`)
      }
    })
    for (const path of Object.keys(COVERAGE)) {
      await page.goto(`/intro/${path}`, { waitUntil: 'load' })
      const broken = await page.locator('.shot-frame img').evaluateAll((images) => images.flatMap((image) => {
        const img = image as HTMLImageElement
        const rect = img.getBoundingClientRect()
        const renderedRatio = rect.width / rect.height
        const naturalRatio = img.naturalWidth / img.naturalHeight
        return img.complete && img.naturalWidth > 0 && Math.abs(renderedRatio - naturalRatio) < 0.01
          ? []
          : [{ src: img.getAttribute('src'), width: img.naturalWidth, height: img.naturalHeight }]
      }))
      expect(broken, `${path} 有截图未加载或比例失真`).toEqual([])
    }
    expect(pageErrors).toEqual([])
    expect(badResponses).toEqual([])
  })

  test('@p2 侧栏与本页目录用字号字重区分层级', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/intro/guide/04-data', { waitUntil: 'load' })
    const metrics = await page.evaluate(() => {
      const style = (selector: string) => {
        const element = document.querySelector(selector)
        if (!element) return null
        const value = getComputedStyle(element)
        return { size: Number.parseFloat(value.fontSize), weight: Number(value.fontWeight) }
      }
      return {
        group: style('.VPSidebar .level-0 h2.text'),
        chapter: style('.VPSidebar .level-1 p.text'),
        outlineH2: style('.VPDocOutlineItem.root > li > .outline-link'),
        outlineH3: style('.VPDocOutlineItem.nested .outline-link'),
      }
    })
    expect(metrics.group?.size).toBeLessThan(metrics.chapter?.size || 0)
    expect(metrics.outlineH2?.size).toBeGreaterThan(metrics.outlineH3?.size || 0)
    expect(metrics.outlineH2?.weight).toBeGreaterThan(metrics.outlineH3?.weight || 0)
  })
})
