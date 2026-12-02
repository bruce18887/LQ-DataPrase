import { expect, test } from '@playwright/test'

import { RECOMMENDED } from '../fixtures/test-data'
import { waitLoadingGone } from '../helpers/charts'
import { gotoApp } from '../helpers/nav'
import { listParams, selectAnalysisFile, selectParam } from '../helpers/params'

/**
 * 需求 3：ParamSelector 的「下一个」在**最后一个测试项**时不再静默回绕到首项，
 * 改为提示「已经是最后一个测试项了哦」；「上一个」在**第一个测试项**时对称提示
 * 「已经是第一个测试项了哦」。参数不在列表（idx=-1）时仍保留旧语义
 * （next→首项、prev→末项），那条由本文件不触碰 —— 它没有可点的入口（下拉必须选一项）。
 *
 * 两条判据各挡一种回退：
 *  - 末项点「下一个」：已选参数**不变**。挡「提示加了但回绕没删」（两件事都做了），
 *    也挡旧行为（静默回绕到首项）。
 *  - 提示文案**逐字**相等（不是 contains）。挡「文案被改写 / 只说『到头了』」这类漂移；
 *    文案是产品口径，改它要连带改这里。
 * 同一对判据在首项/「上一个」上对称各来一遍 —— 只测末项会让首项的对称实现没人兜。
 *
 * toast 断言限定 `page.locator('.el-message').last()`：
 * `ElMessage` 是 body 级 teleport，页面上可能同时挂着别的 message（上传成功、
 * 上一跳的提示），不限定就会断言到别人的；`.last()` 取 DOM 里最后插入的那一条
 * （EP 的 message 实例按创建顺序 append，`grouping: true` 只在**同文案**重复时
 * 复用旧实例并加角标，两条不同文案仍是两个节点）。取 `.el-message__content`
 * 而不是整条 `.el-message`：分组角标（`repeatNum`）也在 `.el-message` 里，
 * 整条 `toHaveText` 会把角标数字算进文本。
 *
 * 夹具用 RECOMMENDED.analysis（CTA8280F，参数最多，首/末项都真实存在）；
 * 参数全集走 `listParams()`（响应侧），不数 DOM —— 虚拟窗口里只有十来行，
 * 数 DOM 不是「列表有多少项」的判据（见 helpers/paramList.ts）。
 */
const SINGLE = '.single-param-tab'
const LAST_HINT = '已经是最后一个测试项了哦'
const FIRST_HINT = '已经是第一个测试项了哦'

test.describe('@p1 参数选择器首末项边界提示', { tag: ['@p1', '@analysis'] }, () => {
  test('末项「下一个」/ 首项「上一个」逐字提示，且不回绕、不改当前参数', async ({ page }) => {
    await gotoApp(page, '/analysis')
    await selectAnalysisFile(page, RECOMMENDED.analysis)
    await expect(page.getByRole('tab', { name: /单文件分析/ })).toBeVisible({ timeout: 20_000 })

    const all = await listParams(page)
    // 前提：至少要 2 项才分得开「首项」与「末项」。红了就换夹具，别改成 skip
    // （skip 等于把这条判据删掉）。
    expect(
      all.length,
      `夹具 ${RECOMMENDED.analysis} 的参数数应当 ≥ 2（实际 ${all.length}）`,
    ).toBeGreaterThanOrEqual(2)
    const firstName = all[0].trim()
    const lastName = all[all.length - 1].trim()

    const selector = page.locator(`${SINGLE} .param-selector`)
    const placeholder = selector.locator('.el-select__placeholder')
    const nextBtn = selector.getByTestId('param-action-next')
    const prevBtn = selector.getByTestId('param-action-prev')
    const lastToast = page.locator('.el-message').last().locator('.el-message__content')

    // ① 末项 + 「下一个」：不回绕
    await selectParam(page, lastName)
    await waitLoadingGone(page.locator(SINGLE))
    await expect(placeholder, `先要把当前参数选到末项 ${lastName}`).toHaveText(lastName)
    await nextBtn.click()
    // 先断「不变」：静默回绕正是本需求要治的形状，先断它失败信息最直白；
    // 再断提示出现（toast 存活 3s，第一条断言是即时通过的，不会错过窗口）。
    await expect(placeholder, '末项点「下一个」不应回绕到首项').toHaveText(lastName)
    await expect(lastToast, '末项点「下一个」必须提示已到最后一个测试项').toHaveText(LAST_HINT)

    // ② 首项 + 「上一个」：对称
    await selectParam(page, firstName)
    await waitLoadingGone(page.locator(SINGLE))
    await expect(placeholder, `先要把当前参数选到首项 ${firstName}`).toHaveText(firstName)
    await prevBtn.click()
    await expect(placeholder, '首项点「上一个」不应回绕到末项').toHaveText(firstName)
    await expect(lastToast, '首项点「上一个」必须提示已到第一个测试项').toHaveText(FIRST_HINT)
  })
})
