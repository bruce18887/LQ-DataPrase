import { expect, test } from '@playwright/test'

import { gotoApp } from '../helpers/nav'

const updates = [
  '3D Site 对比柱阵',
  '直方图框选子集面板并入 dock',
  '测试项归类批量导出与 PPT 进度',
  '作业排队、超时与过载准入',
  'KDE 内存降级提示',
  '管理员跨用户只读文件页',
]

test.describe('@p2 版本更新铃铛', { tag: ['@p2', '@global'] }, () => {
  for (const theme of ['light', 'night'] as const) {
    test(`${theme} 模式：铃铛打开 v0.9.0 更新速览并链接版本历程`, async ({ page }) => {
      await page.addInitScript((value) => localStorage.setItem('theme', value), theme)
      await gotoApp(page, '/dashboard')

      const trigger = page.getByTestId('release-notes-trigger')
      await expect(trigger).toBeVisible()
      await trigger.click()

      const popover = page.locator('.release-notes-popover')
      await expect(popover).toBeVisible()
      await expect(popover.getByText('v0.9.0 更新速览')).toBeVisible()
      await expect(popover.getByText('2026-11-23 发布')).toBeVisible()
      for (const item of updates) {
        await expect(popover.getByText(item, { exact: true })).toBeVisible()
      }

      const details = popover.getByRole('link', { name: '查看完整版本历程' })
      await expect(details).toHaveAttribute('href', /\/intro\/guide\/11-versions/)
      await expect(details).toHaveAttribute('target', '_blank')
    })
  }
})
