import { expect, test } from '@playwright/test'
import { COVERAGE } from '../../../docs/intro/.vitepress/theme/coverage'

test.describe('@theme 介绍书实拍标注与目录层级', { tag: ['@p2', '@theme'] }, () => {
  test('@p2 新功能圆点、气泡与图下清单同步显示 NEW', async ({ page }) => {
    await page.goto('/intro/guide/05-analysis', { waitUntil: 'load' })
    const marker = page.locator('.hs.is-new').first()
    await expect(marker).toBeVisible()
    const markerSize = await marker.evaluate((element) => element.getBoundingClientRect().width)
    const badgeSize = await marker.locator('.hs-new').evaluate((element) => Number.parseFloat(getComputedStyle(element).fontSize))
    expect(markerSize).toBeGreaterThanOrEqual(34)
    expect(badgeSize).toBeGreaterThanOrEqual(9)
    await expect(page.locator('.shot-new-summary').first()).toContainText('本页新增')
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

  test('@p2 NEW 圆点文字对比度达到普通文本标准', async ({ page }) => {
    await page.goto('/intro/guide/05-analysis', { waitUntil: 'load' })
    const contrast = await page.locator('.hs.is-new').first().evaluate((element) => {
      const style = getComputedStyle(element)
      const parse = (value: string) => value.match(/[\d.]+/g)!.slice(0, 3).map(Number)
      const luminance = (rgb: number[]) => {
        const channels = rgb.map((value) => {
          const normalized = value / 255
          return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4
        })
        return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722
      }
      const background = luminance(parse(style.backgroundColor))
      const foreground = luminance(parse(style.color))
      return (Math.max(background, foreground) + 0.05) / (Math.min(background, foreground) + 0.05)
    })
    expect(contrast).toBeGreaterThanOrEqual(4.5)
  })

  test('@p2 图下标注清单可用键盘展开与收起', async ({ page }) => {
    await page.goto('/intro/guide/05-analysis', { waitUntil: 'load' })
    const note = page.locator('.shot-note').first()
    await note.focus()
    await page.keyboard.press('Enter')
    await expect(page.locator('.hs-bubble')).toBeVisible()
    await page.keyboard.press('Enter')
    await expect(page.locator('.hs-bubble')).toBeHidden()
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

  test('@p2 章标题与正文标题形成明确字号梯度', async ({ page }) => {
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
        h1: style('.doc-header h1'),
        h2: style('.vp-doc > div > h2'),
        h3: style('.vp-doc > div > h3'),
        body: style('.vp-doc > div > p'),
      }
    })
    expect(metrics.h1!.size).toBeGreaterThanOrEqual(42)
    expect(metrics.h2!.size).toBeGreaterThanOrEqual(30)
    expect(metrics.h3!.size).toBeGreaterThanOrEqual(21)
    expect(metrics.h1!.size - metrics.h2!.size).toBeGreaterThanOrEqual(10)
    expect(metrics.h2!.size - metrics.h3!.size).toBeGreaterThanOrEqual(7)
    expect(metrics.h3!.size - metrics.body!.size).toBeGreaterThanOrEqual(5)
    expect(metrics.h1!.weight).toBeGreaterThan(metrics.body!.weight)
    expect(metrics.h2!.weight).toBeGreaterThan(metrics.body!.weight)
    expect(metrics.h3!.weight).toBeGreaterThan(metrics.body!.weight)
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
