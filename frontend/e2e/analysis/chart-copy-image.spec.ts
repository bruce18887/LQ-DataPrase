import { test, expect } from '@playwright/test'

import { gotoApp } from '../helpers/nav'
import { filePicker } from '../helpers/params'
import { popperOf } from '../helpers/elplus'
import { SEEDED_FILES } from '../fixtures/test-data'

/**
 * 图表「复制图片」产物（2026-12-07 用户报告：夜模式复制图片把工具箱按钮和
 * hover 标题「复制图片」一起截进图，且背景全透明——白字粘到白底文档不可读）。
 *
 * 这里从真实点击一路走到剪贴板：
 *  1) 复制链路实际调用 getDataURL 时排除了 toolbox、补了不透明主题底色；
 *  2) ECharts 真实序列化产物里不含工具箱标题文字；
 *  3) 剪贴板 PNG 四角不透明（跟随夜模式底色）。
 *
 * 观测点必须是 toolbox 实际持有的 api 对象（ExtensionAPI 在初始化时就绑定了
 * 实例方法，包装 chart.getDataURL 看不到复制链路的调用）。
 */
test.use({ permissions: ['clipboard-read', 'clipboard-write'] })

const CHART = '.single-param-tab .histogram-chart-wrapper .chart-container'

test.describe('图表复制图片产物', { tag: ['@p1', '@analysis'] }, () => {
  test('夜模式：排除 toolbox 图标并铺不透明底色', async ({ page }) => {
    test.setTimeout(120_000)
    await page.addInitScript(() => localStorage.setItem('theme', 'night'))
    await gotoApp(page, '/analysis')

    const picker = filePicker(page)
    await picker.click()
    await picker.locator('input').first().fill(SEEDED_FILES.CTA8280F_FT)
    await popperOf(page, 'dp-file-picker-single')
      .locator('.el-select-dropdown__item')
      .filter({ hasText: SEEDED_FILES.CTA8280F_FT })
      .first()
      .click()
    await page.locator('.single-param-tab svg text').filter({ hasText: '百分比' }).first().waitFor({ timeout: 30_000 })
    await page.waitForTimeout(1_500)

    await page.locator(CHART).scrollIntoViewIfNeeded()
    const wrapped = await page.evaluate((sel) => {
      const el = document.querySelector(sel) as any
      const inst = el?.__echartsInstance__
      const api = inst?._api
      if (!api) return false
      const original = api.getDataURL
      el.__copyCalls = []
      api.getDataURL = (opts?: Record<string, unknown>) => {
        const url: string = original.call(api, opts)
        el.__copyCalls.push({ opts, url: decodeURIComponent(url) })
        return url
      }
      return true
    }, CHART)
    expect(wrapped, '直方图实例与其 toolbox api 应已就绪').toBe(true)

    // 与用户操作一致：先 hover（标题此时会显示）再点击复制图标
    const clicked = await page.evaluate((sel) => {
      const el = document.querySelector(sel) as any
      const inst = el?.__echartsInstance__
      const view = inst.getViewOfComponentModel(inst.getModel().getComponent('toolbox'))
      const target = (view?.group?.children?.() ?? []).find((child: any) => child.__title === '复制图片')
      if (!target) return false
      target.trigger('mouseover')
      target.trigger('click')
      return true
    }, CHART)
    expect(clicked, '复制图片按钮应存在').toBe(true)
    await expect(page.locator('.el-message--success').filter({ hasText: '图片已复制到剪贴板' }))
      .toBeVisible({ timeout: 15_000 })

    const calls = await page.evaluate((sel) => (document.querySelector(sel) as any).__copyCalls as {
      opts: Record<string, unknown>
      url: string
    }[], CHART)
    expect(calls, '复制应恰好取图一次').toHaveLength(1)
    expect(calls[0].opts).toMatchObject({ pixelRatio: 2, excludeComponents: ['toolbox'] })
    expect(String(calls[0].opts.backgroundColor), '底色应为不透明主题色').toMatch(/^rgb\(\d+, \d+, \d+\)$/)
    expect(calls[0].url, '真实序列化产物不应包含工具箱标题文字').not.toContain('复制图片')
    expect(calls[0].url).not.toContain('保存图片')

    const clip = await page.evaluate(async () => {
      for (const item of await navigator.clipboard.read()) {
        if (!item.types.includes('image/png')) continue
        const blob = await item.getType('image/png')
        const image = await createImageBitmap(blob)
        const canvas = document.createElement('canvas')
        canvas.width = image.width
        canvas.height = image.height
        const ctx = canvas.getContext('2d')!
        ctx.drawImage(image, 0, 0)
        const data = ctx.getImageData(0, 0, image.width, image.height).data
        const alphaAt = (x: number, y: number) => data[(y * image.width + x) * 4 + 3]
        return {
          width: image.width,
          corners: [
            alphaAt(0, 0),
            alphaAt(image.width - 1, 0),
            alphaAt(0, image.height - 1),
            alphaAt(image.width - 1, image.height - 1),
          ],
        }
      }
      return null
    })
    expect(clip, '剪贴板应有 PNG 图片').not.toBeNull()
    expect(clip!.corners, '复制图片四角应为不透明底色').toEqual([255, 255, 255, 255])
    const chartBox = await page.locator(CHART).boundingBox()
    expect(Math.abs(clip!.width - Math.round((chartBox?.width ?? 0) * 2)), '宽度应为容器 2 倍').toBeLessThanOrEqual(2)
  })
})
