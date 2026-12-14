import { test, expect } from '@playwright/test'
import { gotoApp } from '../helpers/nav'

const VIEWPORT_125 = { width: 1093, height: 614 }

function alphaOf(expr: string): number | null {
  const m = expr.trim().match(/^[a-z-]+\((.+)\)$/i)
  if (!m) return null
  const slash = m[1].split('/')
  let alpha: string | undefined
  if (slash.length === 2) alpha = slash[1].trim()
  else {
    const comma = m[1].split(',')
    if (comma.length === 4) alpha = comma[3].trim()
  }
  if (alpha === undefined) return 1
  const n = Number.parseFloat(alpha)
  if (Number.isNaN(n)) return null
  return alpha.endsWith('%') ? n / 100 : n
}

for (const theme of ['light', 'night'] as const) {
  test.describe(`用户管理表格布局 @p2 ${theme}`, () => {
    test.use({ viewport: VIEWPORT_125 })

    test.beforeEach(async ({ page }) => {
      await page.addInitScript((t) => localStorage.setItem('theme', t), theme)
    })

    test('125% 下操作列图标不折行、滚动条常显且固定列不透底', async ({ page }) => {
      await gotoApp(page, '/admin/users')
      await expect(page.locator('.el-table__body tr').first()).toBeVisible()

      const wrap = page.locator('.el-table .el-scrollbar__wrap')
      const overflow = await wrap.evaluate((el) => el.scrollWidth - el.clientWidth)
      // 操作列 2026-11-29 由 400（六颗 small 文字按钮）收到 220（六颗 24px 图标按钮）：
      // 八列宽度合计 120+120+120+100+130+170+170+220 = 1150，仍大于 125% 下的表格可视宽
      // （视口 1093 再扣页面内距）⇒ 横向溢出照样存在，「常显滚动条」的前提没变。
      // 地板从 200 改成 0 是同一次列宽变更的换算：旧的 200 是按 400px 操作列算出来的，
      // 列收窄之后它量的不再是「有没有溢出」而是「溢出够不够大」。真正的回归判据是
      // 下面那条「图标同一条水平线」—— 折行才是操作列太窄时用户看得见的症状。
      expect(overflow).toBeGreaterThan(0)

      const bar = page.locator('.el-table .el-scrollbar__bar.is-horizontal').first()
      await expect(bar).toHaveCSS('display', 'block')
      expect((await bar.boundingBox())?.width ?? 0).toBeGreaterThan(0)

      // 第一行是种子 admin（未锁定 ⇒ 没有「解锁」），六颗图标必须同一条水平线
      // （含 2026-12-09 新增的「查看个人数据」），且最右一颗不越过表格右边界 ——
      // 折行或溢出容器都在这里红。
      const firstRow = page.locator('.el-table__body tr').first()
      const tableBox = await page.locator('.el-table').boundingBox()
      expect(tableBox).not.toBeNull()
      let baselineY: number | null = null
      for (const id of ['detail', 'edit', 'toggle', 'reset', 'extend', 'delete']) {
        const box = await firstRow.getByTestId(`user-action-${id}`).boundingBox()
        expect(box, `user-action-${id} 没有渲染出盒子`).not.toBeNull()
        if (baselineY === null) baselineY = box!.y
        expect(Math.abs(box!.y - baselineY), `${id} 被折到了第二行`).toBeLessThanOrEqual(1)
        expect(box!.x).toBeGreaterThanOrEqual(tableBox!.x)
        expect(box!.x + box!.width).toBeLessThanOrEqual(tableBox!.x + tableBox!.width + 1)
      }

      const fixedCell = page.locator('.el-table__body td.el-table-fixed-column--right').first()
      expect(alphaOf(await fixedCell.evaluate((el) => getComputedStyle(el).backgroundColor))).toBe(1)

      await firstRow.hover()
      expect(alphaOf(await fixedCell.evaluate((el) => getComputedStyle(el).backgroundColor))).toBe(1)

      await firstRow.getByTestId('user-action-edit').click()
      await expect(page.locator('.user-form-dialog')).toBeVisible()
    })
  })
}
