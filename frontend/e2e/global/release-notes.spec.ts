import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'

import { gotoApp } from '../helpers/nav'

// frontend/package.json 为版本单一事实源（vite 构建时注入 __APP_VERSION__）
const pkg = JSON.parse(
  readFileSync(fileURLToPath(new URL('../../package.json', import.meta.url)), 'utf-8'),
) as { version: string }

const updates = [
  '文件软隐藏与组合管理',
  '分析排除规则与 Only Fail 双口径',
  'CP 重试坐标去重统一 die 口径',
  '晶圆图信息条与悬停首末 Fail',
  '批次良率 Excel 真实导出',
  'SFTP 目录下载路径围栏',
]

test.describe('@p2 版本更新铃铛', { tag: ['@p2', '@global'] }, () => {
  for (const theme of ['light', 'night'] as const) {
    test(`${theme} 模式：铃铛打开 v${pkg.version} 更新速览并链接版本历程`, async ({ page }) => {
      await page.addInitScript((value) => localStorage.setItem('theme', value), theme)
      await gotoApp(page, '/dashboard')

      const trigger = page.getByTestId('release-notes-trigger')
      await expect(trigger).toBeVisible()
      await trigger.click()

      const popover = page.locator('.release-notes-popover')
      await expect(popover).toBeVisible()
      await expect(popover.getByText(`v${pkg.version} 更新速览`)).toBeVisible()
      await expect(popover.getByText('2026-11-28 发布')).toBeVisible()
      for (const item of updates) {
        await expect(popover.getByText(item, { exact: true })).toBeVisible()
      }

      const details = popover.getByRole('link', { name: '查看完整版本历程' })
      await expect(details).toHaveAttribute('href', /\/intro\/guide\/11-versions/)
      await expect(details).toHaveAttribute('target', '_blank')
    })
  }
})
