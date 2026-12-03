import { test, expect, type Page } from '@playwright/test'
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs'
import { PRIMARY_SAMPLE_FILE, SEEDED_FILES } from '../fixtures/test-data'
import { gotoApp, navByMenu } from '../helpers/nav'
import { DASH_FILE_POPPER, popperOf } from '../helpers/elplus'
import { filePicker } from '../helpers/params'
import { capturedParamList } from '../helpers/paramList'
import { parseFastRequest } from '../helpers/paramListCore'
import { uploadFile, expectUploadSuccess } from '../helpers/upload'

/**
 * 文件列表操作列「纯图标」契约（2026-11-29 Task 9；B4 起五颗）。
 *
 * 操作列从三颗文字按钮（查看 / 隐藏 / 删除）改为四颗图标按钮（查看 / 分析 / 隐藏 / 删除），
 * B4 再加入第五颗「编辑信息」（显示名 / 产品 / 阶段覆盖，弹窗宿主在表格自己）：
 *  - `data-testid="file-action-{view|edit-info|analyze|hide|delete}"` 是**唯一**的定位契约
 *    （文字没了，`hasText: '查看'` 一类的旧选择器全部失效）；
 *  - `aria-label` 与 tooltip 文案同一个词，隐藏态那颗按钮换成「取消隐藏」并换成 View 图标；
 *  - 「分析」是新的跨页入口：写单文件 tab 的上下文后 push `/analysis`。
 *
 * 判据层级（`docs/reference/testing-gates.md` §2）：本轮改动是**渲染 + 跨页路由状态**，
 * 只有 T3 能表达 —— 按钮是否存在、图标按钮的 aria-label、以及「点分析后分析页的单文件
 * 下拉值等于那一行」都不是入参→出参的纯函数。T2 没有可落点，故不另写单测。
 */

const ACTIONS = ['view', 'edit-info', 'analyze', 'hide', 'delete'] as const
type ActionKey = (typeof ACTIONS)[number]

const LABELS: Record<ActionKey, string> = {
  view: '查看数据',
  'edit-info': '编辑信息',
  analyze: '分析',
  hide: '隐藏',
  delete: '删除',
}

function visibleRows(page: Page) {
  return page.locator('.content-section:visible .el-table .el-table__row')
}

/**
 * 可分析的第一行 = 非隐藏 + `status='ready'`。
 *
 * 不取 `visibleRows().first()`：隐藏行与解析中的行分析钮是禁用的（`canAnalyze`），
 * 首行恰好是那种状态时「五颗按钮契约」会假红 —— 本 spec 不该依赖列表顺序与数据状态。
 * 「非隐藏」用「隐藏」那颗按钮的 aria-label 判（隐藏态才变「取消隐藏」）。
 */
function analyzableRow(page: Page) {
  return visibleRows(page)
    .filter({ has: page.locator('[data-testid="file-action-analyze"]:not([disabled])') })
    .filter({ has: page.locator('[data-testid="file-action-hide"][aria-label="隐藏"]') })
    .first()
}

test.describe('文件列表操作列：纯图标按钮', { tag: ['@p1', '@data'] }, () => {
  test('首行五颗图标按钮可见，aria-label 与 tooltip 文案正确', async ({ page }) => {
    await gotoApp(page, '/data')

    const firstRow = analyzableRow(page)
    await expect(firstRow).toBeVisible({ timeout: 15_000 })

    for (const key of ACTIONS) {
      const btn = firstRow.getByTestId(`file-action-${key}`)
      await expect(btn, `file-action-${key} 应可见`).toBeVisible()
      await expect(btn, `file-action-${key} 的可读名`).toHaveAttribute('aria-label', LABELS[key])
    }

    // 启用态不需要原生 title 兜底（禁用态那层见 file-hidden.spec.ts），否则同一次 hover
    // 会同时出原生 title 与 EP tooltip 两条提示
    expect(
      await firstRow.getByTestId('file-action-analyze-wrap').getAttribute('title'),
      '分析可用时外层承接层不应带 title',
    ).toBeNull()

    // tooltip 逐颗抽查（含「隐藏」那颗：非隐藏态的文案就是「隐藏」，隐藏态的「取消隐藏」
    // 与 aria-label 联动在 file-hidden.spec.ts 的隐藏/取消隐藏两拍各自断言）。
    // 用 `:visible` + 文案过滤而不是 popper-class：这类 tooltip 没有实例级 class，
    // 而同时在场的最大干扰是「上一个 tooltip 正在退场」，它带的文案与本轮不同。
    for (const key of ['view', 'edit-info', 'analyze', 'hide', 'delete'] as const) {
      await firstRow.getByTestId(`file-action-${key}`).hover()
      await expect(
        page.locator('.el-popper:visible').filter({ hasText: LABELS[key] }),
        `${key} 的 tooltip 应显示「${LABELS[key]}」`,
      ).toHaveCount(1, { timeout: 5_000 })
      // 移开再 hover 下一颗：leave 过渡期间上一个 popper 仍算 visible
      await page.mouse.move(5, 5)
    }
  })

  test('点「分析」进入分析页，单文件 tab 预选该文件', async ({ page }) => {
    await gotoApp(page, '/data')

    // 只挑「分析可用」的第一行：error 态与已隐藏文件的分析按钮被禁用
    // （分析页候选面排除隐藏文件，`/files/options/` 里 is_hidden=False）。
    const target = analyzableRow(page)
    await expect(target).toBeVisible({ timeout: 15_000 })

    // `.file-name` 的 title 恒为完整文件名（行内文字可能被中间截断）
    const filename = await target.locator('.file-name').getAttribute('title')
    expect(filename, '前置：目标行应带完整文件名').toBeTruthy()

    await target.getByTestId('file-action-analyze').click()

    await expect(page).toHaveURL(/\/analysis(\?|$)/, { timeout: 15_000 })
    await expect(page.getByRole('tab', { name: /单文件分析/ })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    // 单文件 tab 的文件下拉值 = 那一行（`data-file-picker` 是分析页文件选择器的契约属性）
    await expect(
      filePicker(page, 'single').locator('.el-select__placeholder'),
      '分析页应预选被点击的那个文件',
    ).toContainText(filename!, { timeout: 20_000 })
  })

  /**
   * 时序复现（2026-11-29 审查 Important #1）：
   *
   *  1. 先访问 `/analysis`，页面被 `MainLayout` 的 keep-alive 缓存，`files` 是旧快照；
   *  2. 回 `/data` 上传新文件，再点该行「分析」→ store 写入新 file_id；
   *  3. 缓存的 SingleParamTab 仍然存活，`useTabFileParams` 的
   *     `watch([fileId, files])` **立刻**用旧 files 校验 → 新 id 不在列表 →
   *     回退记忆/最新文件，把刚写入的 id 覆盖掉；
   *  4. 之后 `onActivated` 才 `await loadFiles()`，新列表回来时 fileId 已被改写，
   *     校验直接通过 —— 用户点 A 却看到 B。
   *
   * 断言只认「被点那一行的文件名」：修复与否的差别就是下拉最终显示谁。
   */
  test('先预热分析页再点分析：保活页不得用旧文件列表覆盖预设', async ({ page }) => {
    // 9MB 样例上传 + 两次整页导航 + 保活页 options 重拉
    test.setTimeout(180_000)

    // 1) 预热：单文件 tab 的候选面落定（此刻 files 是**不含**待上传文件的一份快照）
    await gotoApp(page, '/analysis')
    const picker = filePicker(page, 'single')
    await expect(picker).toBeVisible({ timeout: 15_000 })
    await expect(picker).toContainText('.csv', { timeout: 15_000 })

    // 2) 回数据页上传新文件 → 点该行「分析」。
    //    必须走**客户端路由**（侧边栏），`page.goto` 是整页重载，会把 keep-alive
    //    缓存整棵销毁，bug 也就不存在了 —— 这一条的前提正是「分析页实例还活着」。
    await navByMenu(page, '数据管理')
    await expect(page).toHaveURL(/\/data(\?|$)/, { timeout: 15_000 })
    const name = `e2e_analyze_cached_${Date.now()}.csv`
    const tmpPath = path.join(os.tmpdir(), name)
    fs.copyFileSync(PRIMARY_SAMPLE_FILE, tmpPath)

    try {
      await page.locator('button').filter({ hasText: '上传文件' }).click()
      await uploadFile(page, tmpPath)
      await expectUploadSuccess(page)

      const row = page
        .locator('.content-section:visible .el-table .el-table__row')
        .filter({ hasText: name })
      await expect(row).toHaveCount(1, { timeout: 15_000 })
      // 解析完成前分析钮是禁用的（canAnalyze 要求 status='ready'）
      const analyze = row.getByTestId('file-action-analyze')
      await expect(analyze).toBeEnabled({ timeout: 60_000 })

      await analyze.click()

      await expect(page).toHaveURL(/\/analysis(\?|$)/, { timeout: 15_000 })
      await expect(
        filePicker(page, 'single').locator('.el-select__placeholder'),
        '保活的分析页不得用旧 files 快照把预设文件覆盖成记忆/最新文件',
      ).toContainText(name, { timeout: 20_000 })
    } finally {
      fs.rmSync(tmpPath, { force: true })
    }
  })

  test('双主题：五颗按钮在 light/night 下都可见，删除按钮取 danger token', async ({ page }) => {
    await gotoApp(page, '/data')

    const firstRow = analyzableRow(page)
    await expect(firstRow).toBeVisible({ timeout: 15_000 })

    const original = await page.evaluate(
      () => document.documentElement.getAttribute('data-theme') ?? 'light',
    )
    try {
      for (const theme of ['light', 'night'] as const) {
        await page.evaluate((t: string) => document.documentElement.setAttribute('data-theme', t), theme)
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme)

        for (const key of ACTIONS) {
          await expect(
            firstRow.getByTestId(`file-action-${key}`),
            `${theme} 下 file-action-${key} 应可见`,
          ).toBeVisible()
        }

        // 「不硬编码颜色」的可判据形态：按钮计算色必须等于当前主题的 `--el-color-danger`。
        // 两套主题的该 token 取值不同（light #b91c1c / night #f5576c），所以写死任一十六进制
        // 都只能过一半 —— 这是本条断言区别于「只断可见性」的地方。
        //
        // 读值必须等过渡收敛：EP 按钮的 `color` 带 `--el-transition-color`（~200ms），
        // 切完主题立刻读会拿到中间帧（实测 night 首帧 rgb(242,84,103) vs token
        // rgb(245,87,108)）。poll 到相等而不是等固定时长；判据仍是 token 相等。
        const readColors = () =>
          firstRow.getByTestId('file-action-delete').evaluate((el: Element) => {
            const probe = document.createElement('span')
            probe.style.color = 'var(--el-color-danger)'
            document.body.appendChild(probe)
            const want = getComputedStyle(probe).color
            probe.remove()
            return { actual: getComputedStyle(el).color, expected: want }
          })
        const { expected } = await readColors()
        await expect
          .poll(async () => (await readColors()).actual, {
            message: `${theme}: 删除按钮颜色应取 --el-color-danger`,
          })
          .toBe(expected)
      }
    } finally {
      await page
        .evaluate((t: string) => document.documentElement.setAttribute('data-theme', t), original)
        .catch(() => {})
    }
  })
})

/**
 * 仪表板「测试项总览」行点击 → 分析页的跨页文件预设（Task UI-2，风险 F2/F4）。
 *
 * 失效形状与上面那条 2026-11-29 用例同构，只是入口换成仪表板：`goToAnalysis` 过去只写
 * `fileId` + `selectedParam`，保活的分析页手上还是旧的一份 `/files/options/` 快照，
 * `[fileId, files]` 校验当场把用户点的那个文件换成 `files[0]`/记忆文件。
 *
 * 这里**不上传**：用 `page.route` 只在「预热分析页」那一拍把目标文件从候选面里扣掉，
 * 等价于「保活页的列表是旧的」，但不写库、不等解析，也不污染同槽其它用例对 files[0] 的假设
 * （上传型用例留下的行会让后面的 spec 换默认文件，见 lessons R2③）。
 *
 * 三层判据，少一层就退化成「只看下拉显示了什么」：
 *  ① 下拉文本 = 被点那一行所属的文件（F2 本体）；
 *  ② 跳转后确实按**那个 file_id** 发了参数全集请求（不是标签留着、请求打在别的文件上）；
 *  ③ 列表已健康时的第二次同文件跳转**不再补发**全集请求 —— 这正是 F4 补发的边界条件，
 *     把它写进浏览器档，是因为单测里它只由 `params.length === 0` 一条守卫撑着。
 */
const OPTIONS_ROUTE = /\/api\/v1\/files\/options\//
const SUMMARY_ROUTE = /\/api\/v1\/summary\//

test.describe('仪表板跳转分析页：跨页文件预设', { tag: ['@p1', '@data'] }, () => {
  test('保活的分析页不得用旧文件列表覆盖仪表板所选文件', async ({ page }) => {
    test.slow()
    const target = SEEDED_FILES.CTA8280F_FT
    const keyword = target.slice(0, 12)

    // 参数全集（不带 params 的 histogram 快路径）请求计数。判据逐字与 helpers/paramList
    // 同源；`hasFilters` 用来只数单文件 tab —— 晶圆图拉列表不传筛选字段（paramListCore 注释）。
    const listFileIds: Array<number | null> = []
    page.on('request', (req) => {
      const probe = parseFastRequest(req.url(), req.method(), req.postData())
      if (probe?.hasFilters) listFileIds.push(typeof probe.fileId === 'number' ? probe.fileId : null)
    })

    // 保活窗口：只扣第一拍（分析页挂载那一发），之后一律原样 continue
    let staleOptions = true
    await page.route(OPTIONS_ROUTE, async (route) => {
      if (!staleOptions) return route.continue()
      const res = await route.fetch()
      const body = await res.json()
      const results = Array.isArray(body.results)
        ? body.results.filter((f: { filename?: string }) => !String(f.filename ?? '').includes(target))
        : body.results
      await route.fulfill({ response: res, json: { ...body, results } })
    })

    // 1) 预热分析页（page.goto 是整页重载，之后的跳转一律走侧边栏才能命中 keep-alive）
    await gotoApp(page, '/analysis')
    const picker = filePicker(page, 'single')
    await expect(picker).toBeVisible({ timeout: 15_000 })
    await expect(picker).toContainText('.csv', { timeout: 20_000 })
    const stalePick = (await picker.locator('.el-select__placeholder').innerText()).trim()
    expect(stalePick, '前提守卫：保活窗口里目标文件必须还不在候选面，否则本用例测不到 F2')
      .not.toContain(target)
    staleOptions = false
    const firstJumpBaseline = listFileIds.length

    // 2) 仪表板：把总览切到目标文件。响应收集器装在触发导航**之前**（lessons R2①④），
    //    且按「文件名命中目标」取那发，而不是按「下一条 /summary/」取：仪表板首屏那条
    //    （默认文件 = files[0]，槽库里往往是上一轮上传用例留下的行）可能比切换那一发更晚落地，
    //    按序取就会把默认文件那份当成目标文件的响应（实测把本用例做成 flaky）。
    const summaries: Array<{ filename?: string; file_id?: number }> = []
    page.on('response', (res) => {
      if (!SUMMARY_ROUTE.test(res.url()) || res.status() !== 200) return
      void res.json().then((body) => summaries.push(body)).catch(() => {})
    })
    await navByMenu(page, '仪表板')
    await expect(page).toHaveURL(/\/dashboard(\?|$)/, { timeout: 15_000 })
    const select = page.locator('.dash-file-select')
    await expect(select).toBeVisible({ timeout: 15_000 })
    await select.click()
    await select.locator('input').fill(keyword)
    // 按实例取面板：`.dp-file-select-dropdown` 是 FileSelect 内部给**每个**实例都挂的共用类名
    // （横幅/多文件 tab/设置页各一份），而本用例后面还会经分析页跳转，退场帧里按共用类名查
    // 会挑中别家 ⇒ 用 DashboardPage 那颗的实例级 popper-class（helpers/elplus.ts 同值）。
    const option = popperOf(page, DASH_FILE_POPPER).locator('.el-select-dropdown__item')
      .filter({ hasText: keyword }).first()
    await expect(option).toBeVisible({ timeout: 15_000 })
    await option.click()
    const targetSummary = () => summaries.find((s) => String(s.filename ?? '').includes(target))
    await expect
      .poll(targetSummary, {
        timeout: 30_000,
        message: `仪表板总览应已换成目标文件，实际收到 ${JSON.stringify(summaries.map((s) => s.filename))}`,
      })
      .toBeTruthy()
    const targetFileId = Number(targetSummary()!.file_id)

    // 3) 点第一行跳分析页
    const overviewRow = page.locator('.dash-data .overview-table .el-table__row').first()
    await expect(overviewRow).toBeVisible({ timeout: 30_000 })
    await overviewRow.click()
    await expect(page).toHaveURL(/\/analysis(\?|$)/, { timeout: 15_000 })
    await expect(
      picker.locator('.el-select__placeholder'),
      '仪表板跳转的目标文件不得被保活页的旧 files 覆盖成 files[0]/记忆文件',
    ).toContainText(target, { timeout: 20_000 })
    await expect
      .poll(() => listFileIds.slice(firstJumpBaseline).includes(targetFileId), {
        timeout: 20_000,
        message: `跳转后应按目标文件重取参数全集，实际发过 ${JSON.stringify(listFileIds.slice(firstJumpBaseline))}`,
      })
      .toBe(true)
    // 参数列表不只「发了」，还要真的落地（捕获按响应结算，未结算时是 null）
    await expect
      .poll(() => capturedParamList(page, 'single'), { timeout: 20_000 })
      .not.toBeNull()
    const landed = capturedParamList(page, 'single') ?? []
    expect(landed.length, '目标文件的参数列表应非空').toBeGreaterThan(0)

    // 4) 同文件第二次跳转（预设 id == 已选 id、列表已健康）：不得再补发一发
    //    先把仪表板自己那一发 `/files/options/` 结算掉再装分析页侧的等待：`navByMenu` 命中
    //    keep-alive 的 onActivated → loadFiles，若注册时那一发还在飞，optionsAgain 会被它
    //    命中，本用例唯一真正的同步点（跳转后分析页重拉候选面）就从未发生，只剩下面那 1.5s
    //    sleep 在盖着它。等待装在导航**之前** —— 这一发由本次导航触发，不是页面自己抢跑。
    const dashOptionsLanded = page.waitForResponse((r) => OPTIONS_ROUTE.test(r.url()), { timeout: 30_000 })
    await navByMenu(page, '仪表板')
    await dashOptionsLanded
    const secondRow = page.locator('.dash-data .overview-table .el-table__row').first()
    await expect(secondRow).toBeVisible({ timeout: 30_000 })
    const beforeSecond = listFileIds.length
    const optionsAgain = page.waitForResponse((r) => OPTIONS_ROUTE.test(r.url()), { timeout: 30_000 })
    await Promise.all([optionsAgain, secondRow.click()])
    await expect(page).toHaveURL(/\/analysis(\?|$)/, { timeout: 15_000 })
    await expect(picker.locator('.el-select__placeholder')).toContainText(target, { timeout: 20_000 })
    // 同 id 预设释放后若误判成「需要重载」，file 模式会先把列表清空再重发；给一拍 settle 的余量
    await page.waitForTimeout(1_500)
    expect(
      listFileIds.slice(beforeSecond),
      '健康的参数列表不该为一次同文件预设再拉一遍（补发只在列表为空且无人负责时成立）',
    ).toHaveLength(0)
  })
})
