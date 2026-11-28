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

    test('125% 下操作列完整可见、滚动条常显且固定列不透底', async ({ page }) => {
      await gotoApp(page, '/admin/users')
      await expect(page.locator('.el-table__body tr').first()).toBeVisible()

      const wrap = page.locator('.el-table .el-scrollbar__wrap')
      const overflow = await wrap.evaluate((el) => el.scrollWidth - el.clientWidth)
      expect(overflow).toBeGreaterThan(200)

      const bar = page.locator('.el-table .el-scrollbar__bar.is-horizontal').first()
      await expect(bar).toHaveCSS('display', 'block')
      expect((await bar.boundingBox())?.width ?? 0).toBeGreaterThan(0)

      const edit = page.getByRole('button', { name: '编辑', exact: true }).first()
      const tableBox = await page.locator('.el-table').boundingBox()
      const editBox = await edit.boundingBox()
      expect(tableBox).not.toBeNull()
      expect(editBox).not.toBeNull()
      expect(editBox!.x).toBeGreaterThanOrEqual(tableBox!.x)
      expect(editBox!.x + editBox!.width).toBeLessThanOrEqual(tableBox!.x + tableBox!.width + 1)

      const fixedCell = page.locator('.el-table__body td.el-table-fixed-column--right').first()
      expect(alphaOf(await fixedCell.evaluate((el) => getComputedStyle(el).backgroundColor))).toBe(1)

      await page.locator('.el-table__body tr').first().hover()
      expect(alphaOf(await fixedCell.evaluate((el) => getComputedStyle(el).backgroundColor))).toBe(1)

      await edit.click()
      await expect(page.locator('.user-form-dialog')).toBeVisible()
    })
  })
}
