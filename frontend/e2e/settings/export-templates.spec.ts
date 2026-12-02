import { test, expect } from '@playwright/test'
import { gotoApp } from '../helpers/nav'
import { captureDownload } from '../helpers/download'
import { SEEDED_FILES } from '../fixtures/test-data'

/**
 * 导出文件名模板（系统设置 → 导出文件名）。
 *
 * 注意：admin storageState 共享 + 设置持久化，任何修改模板的用例必须
 * 在 finally 中恢复默认模板，避免污染后续用例。
 */

const TEMPLATE_KEYS = [
  'to_excel', 'to_csv', 'sigma_limit', 'html_report',
  'batch_charts', 'batch_report', 'buyoff', 'gage', 'file_correlation', 'weight_plot',
]

/**
 * 设置页已重构为左侧竖排标签页：进入 /settings 后需先点击「导出模板」tab
 * 才能与模板控件交互（SettingsPage.vue el-tab-pane）。
 */
async function gotoExportTab(page: import('@playwright/test').Page) {
  await gotoApp(page, '/settings')
  await page.getByRole('tab', { name: '导出模板' }).click()
}

/**
 * 点页级「恢复默认」并在确认框里确定：只改本地表单态，不发 PUT ⇒ 不污染远端设置。
 * 必须经 settings-actions 收窄：本卡自己就有 10 颗同名行内按钮（`template-reset-<key>`），
 * el-tab-pane 常驻 DOM ⇒ 不按容器收窄是 strict mode 多命中。
 */
async function resetViaPageButton(page: import('@playwright/test').Page) {
  await page.getByTestId('settings-actions').getByRole('button', { name: '恢复默认' }).click()
  const box = page.locator('.el-message-box')
  await expect(box).toBeVisible()
  await box.locator('.el-message-box__btns .el-button--primary').click()
}

async function restoreTemplates(page: import('@playwright/test').Page) {
  await page.evaluate(async () => {
    const defaults: Record<string, string> = {
      to_excel: '{filename}_analysis',
      to_csv: '{filename}_data',
      sigma_limit: '{filename}_{sigma}sigma_Limit',
      html_report: '{filename}_report',
      batch_charts: '{filename}_batch_charts',
      batch_report: 'Batch_Report_{datetime}',
      buyoff: 'Buyoff_Form_{datetime}',
      gage: 'Gage_Summary_{datetime}',
      file_correlation: '{file1}_vs_{file2}_correlation',
      weight_plot: 'Weight_Plot_{filename}_{date}',
    }
    await fetch('/api/v1/auth/settings/', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${localStorage.getItem('access_token')}`,
      },
      body: JSON.stringify({ export_filename_templates: defaults }),
    })
  })
}

test.describe('@p1 导出文件名模板', { tag: ['@p1', '@settings'] }, () => {
  test('渲染：卡片 + 10 行模板输入 + 插入变量/恢复默认可见', async ({ page }) => {
    await gotoExportTab(page)
    await expect(page.getByText('导出文件名')).toBeVisible()

    for (const key of TEMPLATE_KEYS) {
      await expect(page.getByTestId(`template-input-${key}`)).toBeVisible()
    }
    await expect(page.getByTestId('template-insert-to_excel')).toBeVisible()
    await expect(page.getByTestId('template-reset-to_excel')).toBeVisible()
    // 默认值回填
    await expect(page.getByTestId('template-input-to_excel')).toHaveValue('{filename}_analysis')
    await expect(page.getByTestId('template-input-gage')).toHaveValue('Gage_Summary_{datetime}')
  })

  test('保存并持久化：修改 to_excel 模板 → 保存 → reload 保留', async ({ page }) => {
    await gotoExportTab(page)
    const input = page.getByTestId('template-input-to_excel')
    await input.fill('{filename}_{datetime}')

    const [response] = await Promise.all([
      page.waitForResponse(
        (resp) => /\/auth\/settings\//.test(resp.url()) && resp.request().method() === 'PUT',
      ),
      page.getByRole('button', { name: '保存设置' }).click(),
    ])
    expect(response.status()).toBe(200)
    await expect(page.locator('.el-message').filter({ hasText: /保存|成功/ })).toBeVisible()

    await page.reload()
    await page.getByRole('tab', { name: '导出模板' }).click()
    await expect(page.getByTestId('template-input-to_excel')).toHaveValue('{filename}_{datetime}')

    await restoreTemplates(page)
  })
})

test.describe('@p2 导出文件名模板交互', { tag: ['@p2', '@settings'] }, () => {
  test('插入变量：选择 datetime → 追加到模板末尾 + 预览含时间戳', async ({ page }) => {
    await gotoExportTab(page)
    const input = page.getByTestId('template-input-to_csv')
    await input.fill('{filename}')

    // 打开插入变量下拉并选择 datetime（popper 动画打开后选项才可见）
    await page.getByTestId('template-insert-to_csv').click()
    const datetimeOption = page
      .locator('.el-select-dropdown__item', { hasText: '{datetime}' })
      .filter({ visible: true })
      .first()
    await expect(datetimeOption).toBeVisible()
    await datetimeOption.click()

    await expect(input).toHaveValue('{filename}{datetime}')
    const preview = await page.getByTestId('template-preview-to_csv').textContent()
    expect(preview).toContain('预览')
    // filename 样例 DA35_20260804 + datetime 样例 20260804_123456 紧贴拼接
    expect(preview).toContain('20260804_123456')
    expect(preview).toContain('.csv')
  })

  test('逐行恢复默认：修改 sigma_limit 后点该行恢复默认', async ({ page }) => {
    await gotoExportTab(page)
    const input = page.getByTestId('template-input-sigma_limit')
    await input.fill('{sigma}custom')
    await page.getByTestId('template-reset-sigma_limit').click()
    await expect(input).toHaveValue('{filename}_{sigma}sigma_Limit')
  })

  test('非法字符清洗：模板含 * ? 预览显示 _ 替换', async ({ page }) => {
    await gotoExportTab(page)
    const input = page.getByTestId('template-input-to_excel')
    await input.fill('{filename}*bad?')
    const preview = await page.getByTestId('template-preview-to_excel').textContent()
    expect(preview).toContain('DA35_20260804_bad_.xlsx')
  })

  test('端到端下载名：设置 {filename}_{datetime} → 导出 Excel → 下载名匹配', async ({ page }) => {
    try {
      await gotoExportTab(page)
      const input = page.getByTestId('template-input-to_excel')
      await input.fill('{filename}_{datetime}')
      await page.getByRole('button', { name: '保存设置' }).click()
      await expect(page.locator('.el-message').filter({ hasText: /保存|成功/ })).toBeVisible()

      // 数据页导出
      await gotoApp(page, '/data')
      const searchInput = page.locator('input[placeholder="搜索文件名/产品/格式/标签"]')
      await searchInput.fill(SEEDED_FILES.GAGE_S1.slice(0, 15))
      const row = page.locator('.el-table .el-table__row')
        .filter({ hasText: SEEDED_FILES.GAGE_S1.slice(0, 12) }).first()
      await expect(row).toBeVisible({ timeout: 30_000 })
      await row.getByTestId('file-action-view').click()
      await expect(page.locator('.tab-btn.active')).toContainText('查看数据')
      await expect(page.locator('.ag-root').first()).toBeVisible({ timeout: 30_000 })

      const download = await captureDownload(
        page,
        async () => {
          await page.locator('.content-section:visible').first()
            .locator('button').filter({ hasText: '导出标红Excel' }).click()
        },
        'export-templates',
        180_000,
      )
      expect(download.suggestedName).toMatch(/^gage_m_S1_\d{8}_\d{6}\.xlsx$/)
    } finally {
      await restoreTemplates(page)
    }
  })

  test('页级「恢复默认」后再敲模板，不会把模块级 defaults 改写脏', async ({ page }) => {
    // 回归：SettingsPage 的 loadSettings/resetDefaults 曾用 `{ ...defaults }` 浅拷贝，
    // 而本组件的输入框当时是 `v-model="templates[key]"`（就地改 props 对象）⇒
    // 点一次「恢复默认」后 settings 的内层 templates 与模块级 defaults 是**同一个对象**，
    // 此后每敲一次输入框都在改写 defaults 本身 ⇒ 再点「恢复默认」恢复的是上一次敲进去的值。
    // 判据不硬编码默认串：该输入的 placeholder 就是 metaOf(key).default，
    // 「值 = placeholder」即「恢复到了真默认」。
    await gotoExportTab(page)
    const input = page.getByTestId('template-input-sigma_limit')
    const placeholder = await input.getAttribute('placeholder')
    expect(placeholder, 'placeholder 应给出默认模板串').toBeTruthy()

    await resetViaPageButton(page)
    await input.fill('POLLUTED_{filename}')
    await expect(input).toHaveValue('POLLUTED_{filename}')

    await resetViaPageButton(page)
    await expect(input, '恢复默认必须回到真默认，而不是上一次输入的值').toHaveValue(placeholder!)
  })
})
