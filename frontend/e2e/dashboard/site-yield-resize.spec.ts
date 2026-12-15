import { test, expect } from '@playwright/test'
import { gotoApp, collectConsoleErrors } from '../helpers/nav'
import { expectChartRendered } from '../helpers/charts'

test('@p1 宽屏首绘后缩窄再恢复，Site 图跟随容器且实例不重建', { tag: ['@dashboard'] }, async ({ page }) => {
  const errors = collectConsoleErrors(page)
  await page.setViewportSize({ width: 1920, height: 900 })
  await gotoApp(page, '/dashboard')
  const chart = page.getByRole('img', { name: 'Site良率柱线组合图' })
  await expectChartRendered(chart)
  const id = await chart.getAttribute('_echarts_instance_')
  expect(id).toBeTruthy()
  const initialWidth = await chart.evaluate(el => el.clientWidth)
  for (const width of [1280, 1920]) {
    await page.setViewportSize({ width, height: 900 })
    await expect.poll(() => chart.evaluate((el, initial) => {
      const surface = el.querySelector('svg,canvas')
      if (!surface || !el.clientWidth || !el.clientHeight) return false
      const box = surface.getBoundingClientRect()
      const settled = window.innerWidth === 1280 ? el.clientWidth < initial : el.clientWidth === initial
      return settled && Math.abs(box.width - el.clientWidth) <= 1 && Math.abs(box.height - el.clientHeight) <= 1
    }, initialWidth)).toBe(true)
    await expect(chart).toHaveAttribute('_echarts_instance_', id!)
  }
  expect(errors).toEqual([])
})
