import { test, expect } from '@playwright/test'
import { gotoApp } from '../helpers/nav'
import { pickTabFile } from '../helpers/params'
import { waitLoadingGone } from '../helpers/charts'
import { RECOMMENDED } from '../fixtures/test-data'

/**
 * 相关性矩阵默认选择上限。
 *
 * 矩阵是 N×N：默认全选时 N=40 就是 1600 个带文字标签的 heatmap 单元，首屏要卡数秒。
 * 改为默认只取前 12 项（144 格），其余靠「全选」按钮由用户显式加压。
 *
 * 总数与已选数都从页头「选择参数（已选 N/M）」读，不用参数下拉 ——
 * 该下拉属于单文件 tab，切到相关性对比后并不在 DOM 里。
 */

const HEADER = '[data-matrix-param-picker] .matrix-param-header .section-label'

function parseChosenTotal(text: string | null) {
  const m = (text || '').match(/已选\s*(\d+)\s*\/\s*(\d+)/)
  return m ? { chosen: Number(m[1]), total: Number(m[2]) } : null
}

test.describe('@p2 相关性矩阵默认选择', { tag: ['@p2', '@analysis'] }, () => {
  test('参数多于 12 个时默认只选 12 项', async ({ page }) => {
    await gotoApp(page, '/analysis')
    await page.getByRole('tab', { name: /相关性对比/ }).click()
    // 参数列表来自不带 params 的 histogram 快路径；必须先等这一发落地，
    // 否则页头「已选 0/0」会被误判成「文件参数不足」而 skip（2026-12-04 门禁实测）。
    const listResp = page.waitForResponse(
      (r) =>
        r.url().includes('/analysis/histogram/') &&
        r.request().method() === 'POST' &&
        !(r.request().postData() || '').includes('"params"') &&
        r.status() < 500,
      { timeout: 20_000 },
    )
    // 矩阵参数来自相关性 tab 自己的文件与参数列表（同屏改造后左栏常驻，无 radio）
    await pickTabFile(page, 'correlation', RECOMMENDED.analysis)
    await listResp

    const label = page.locator(HEADER)
    await expect(label).toBeVisible({ timeout: 10_000 })
    await waitLoadingGone(page)
    await expect
      .poll(async () => parseChosenTotal(await label.textContent())?.total ?? 0, {
        timeout: 10_000,
        message: '参数列表应已落地（total > 0），不应把「未就绪」读成「参数不足」',
      })
      .toBeGreaterThan(0)

    const raw = await label.textContent()
    const parsed = parseChosenTotal(raw)
    expect(parsed, `标签应形如「已选 N/M」，实际：${raw}`).not.toBeNull()
    test.skip(parsed!.total <= 12, `该文件仅 ${parsed!.total} 个参数，不足以验证 12 项上限`)

    expect(parsed!.chosen, '默认选择应压到 12 项上限').toBe(12)
    // 上限不止改了标签：计算按钮的项数同步，点击就按 12 项请求
    await expect(page.getByRole('button', { name: /计算相关性矩阵（12 项/ })).toBeVisible()
  })
})
