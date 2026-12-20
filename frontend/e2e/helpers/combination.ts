import { expect, type Locator, type Page, type TestInfo } from '@playwright/test'

/** 组合 e2e 共用的最小 CSV 夹具（解析器只要求有 [Data] 段）。 */
export const COMBINATION_CSV = [
  '[GENERAL],',
  'Tester_Type,GenericTester,',
  '[Data]',
  'col1,col2',
  'u1,u2',
  'min1,min2',
  'max1,max2',
  '1,2',
  '',
].join('\n')

export async function openCombinationTab(page: Page) {
  await page.locator('.tabs-nav .tab-btn').filter({ hasText: '组合管理' }).click()
  await expect(page.getByTestId('combination-upload')).toBeVisible()
}

export async function expectTokenColor(
  locator: Locator,
  property: 'color' | 'backgroundColor',
  token: string,
) {
  const { actual, expected } = await locator.evaluate((el, input) => {
    const probe = document.createElement('span')
    probe.style[input.property] = `var(${input.token})`
    document.body.appendChild(probe)
    const expected = getComputedStyle(probe)[input.property]
    probe.remove()
    return { actual: getComputedStyle(el)[input.property], expected }
  }, { property, token })
  expect(actual, `${token} 应驱动 ${property}`).toBe(expected)
}

export async function captureArea(
  page: Page,
  testInfo: TestInfo,
  theme: string,
  step: string,
  target: Locator,
) {
  await expect(target).toBeVisible()
  const shot = testInfo.outputPath(`combination-${theme}-${step}.png`)
  await page.screenshot({ path: shot })
  await testInfo.attach(`combination-${theme}-${step}`, { path: shot, contentType: 'image/png' })
}

export async function captureDialog(
  page: Page,
  testInfo: TestInfo,
  theme: string,
  step: string,
) {
  const target = step === 'delete' ? page.locator('.el-message-box') : page.locator('.el-dialog')
  await expect(target).toBeVisible()
  await expect(target).toHaveCSS('opacity', '1')
  await expect(page.locator('.el-overlay').filter({ has: target })).toHaveCSS('opacity', '1')
  const shot = testInfo.outputPath(`combination-${theme}-${step}.png`)
  await page.screenshot({ path: shot })
  await testInfo.attach(`combination-${theme}-${step}`, { path: shot, contentType: 'image/png' })
}

export async function deleteCombinationById(page: Page, id: number) {
  await page.evaluate(async (combinationId) => {
    const token = localStorage.getItem('access_token')
    await fetch(`/api/v1/combinations/${combinationId}/`, {
      method: 'DELETE',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    })
  }, id)
}

export async function deleteCombinationByName(page: Page, name: string) {
  await page.evaluate(async (comboName) => {
    const token = localStorage.getItem('access_token')
    const headers = token ? { Authorization: `Bearer ${token}` } : {}
    const resp = await fetch('/api/v1/combinations/', { headers })
    const rows = await resp.json()
    const row = rows.find((item: { name: string }) => item.name === comboName)
    if (row) {
      await fetch(`/api/v1/combinations/${row.id}/`, { method: 'DELETE', headers })
    }
  }, name)
}

export async function createCombination(page: Page, name: string): Promise<number> {
  return page.evaluate(async (comboName) => {
    const token = localStorage.getItem('access_token')
    const resp = await fetch('/api/v1/combinations/', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ name: comboName }),
    })
    if (!resp.ok) throw new Error(`创建组合失败：${resp.status} ${await resp.text()}`)
    return (await resp.json()).id as number
  }, name)
}

export async function uploadCombinationFile(
  page: Page,
  combinationId: number | null,
  filename: string,
  tags?: string[],
): Promise<number> {
  const token = await page.evaluate(() => localStorage.getItem('access_token'))
  const response = await page.request.post('/api/v1/upload/', {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    multipart: {
      file: { name: filename, mimeType: 'text/csv', buffer: Buffer.from(COMBINATION_CSV) },
      last_modified: String(Date.now()),
      ...(combinationId !== null ? { combination_id: String(combinationId) } : {}),
      // 单文件上传不接受批次号（批次号只属于批次语境，2026-11-26 口径）。
      ...(tags !== undefined ? { tags: JSON.stringify(tags) } : {}),
    },
    failOnStatusCode: false,
  })
  expect(response.status(), await response.text()).toBe(201)
  const created = await response.json() as Array<{ id: number }>
  expect(created).toHaveLength(1)
  return created[0].id
}

export async function selectCombination(page: Page, name: string) {
  const combinationsTab = page.getByTestId('combination-view-combinations')
  if ((await combinationsTab.getAttribute('aria-selected')) !== 'true') {
    await combinationsTab.click()
  }
  await page.getByTestId('combination-manage-table').locator('.combination-list-row')
    .filter({ hasText: name }).click()
  await expect(page.getByTestId('combination-current-name')).toHaveText(name)
}

/**
 * 在统一组合弹窗里选中已有普通组合。
 *
 * 不用「点选项行」：下拉面板是全局 `.el-select-dropdown__item`，弹窗之外还有工具栏的
 * 组合筛选 / 隐藏状态等同族面板，收起那 ~150ms 的 leave 过渡帧里 `:visible` 会挑中
 * 正在退出的那一份（判据与机理见 `helpers/elplus.ts` 的 `visibleSelectOptions` 注释）；
 * 连续第二次打开弹窗时会撞上假红。这里改走键盘：点开 → 过滤输入框键入全名 → 方向下 → 回车，
 * 面板里的过滤结果只剩一项，方向下从 -1 归一化到 0，回车必然选中它。
 */
export async function pickLabCombination(page: Page, dialog: Locator, comboName: string) {
  const select = dialog.getByTestId('combine-lab-combination')
  await select.click()
  await select.getByRole('combobox').fill(comboName)
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(select).toContainText(comboName)
}
