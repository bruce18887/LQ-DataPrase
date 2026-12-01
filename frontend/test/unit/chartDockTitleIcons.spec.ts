/**
 * T2：ChartDock 五张图**标题栏图标全量接线**的静态绊线（2026-11-30 UI 图标化 follow-up）。
 *
 * 层选 T2 而不是 T1/jsdom：判据全在源码形态（`ICONS` 的声明类型、键集、每个键配到的组件、
 * `ChartPanel` 的插图口、标题栏可访问名）——`fs` + 正则读文件就能钉死（testing-gates §2；
 * 同族 `dataIconGate` / `dashboardIconGate`）。真实渲染与双主题观感由人眼走查兜（本次在
 * `tasks/ui-dock-icons-harness/` 的 harness + 真应用截图里看过）。
 *
 * **为什么不并进 `dataIconGate`**：那份文件已 599 行，紧贴 600 行红线（`lineLimit.spec.ts`），
 * 再加断言就红在行数上、与判据本身无关。`dataIconGate` 里原有的 site3d 三条判据继续保留，
 * 本文件只管「五张图一张都不能少」这一件事。
 *
 * **为什么键集不在这里手抄五遍**：`ChartKey` 联合类型的唯一事实源是 `useChartDock.ts`，
 * 这里把它读出来与 `ICONS` 的键集比对——将来加第六张图只改 `ChartKey` 而忘了图标，
 * 红在「键集不等」而不是红在某个手抄清单上（手抄清单只会被顺手改宽）。
 *
 * 跑：`cd frontend && npx vitest run test/unit/chartDockTitleIcons.spec.ts`
 */
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

import { epNamedImports, readSource, uiCodeOf } from '../../../scripts/vue-source-scan.mjs'

const read = (rel: string) => readSource(fileURLToPath(new URL(rel, import.meta.url)))

const DOCK = '../../src/pages/analysis/components/ChartDock.vue'
const PANEL = '../../src/pages/analysis/components/ChartPanel.vue'
const KEYS = '../../src/pages/analysis/composables/useChartDock.ts'

/** 每个 ChartKey 应有的标题栏字形。键是概念、值是字形：换字形必须连注释一起改（见 ChartDock 内注释）。 */
const EXPECTED: Readonly<Record<string, string>> = {
  hist: 'Histogram',
  serial: 'Share',
  qq: 'QQPlot',
  box: 'BoxPlot',
  site3d: 'Site3D',
}

/** `ICONS` 的声明类型原文（压掉空白）与对象字面量的体 */
function iconsDecl(code: string): { type: string; body: string } {
  const m = /const\s+ICONS\s*:\s*([^=]+?)\s*=\s*\{([\s\S]*?)\}/.exec(code)
  if (!m) throw new Error('ChartDock.vue 里找不到 `const ICONS: … = { … }` 声明')
  return { type: m[1].replace(/\s+/g, ' ').trim(), body: m[2] }
}

/** 对象字面量里的 `键: 值` 对（本判据只吃标识符，吃不到即视为写坏） */
function iconPairs(body: string): Array<[string, string]> {
  return [...body.matchAll(/([A-Za-z_$][\w$]*)\s*:\s*([A-Za-z_$][\w$]*)/g)].map(
    (m) => [m[1], m[2]] as [string, string],
  )
}

/** `useChartDock.ts` 的 `export type ChartKey = 'a' | 'b' …` 联合成员 */
function chartKeys(code: string): string[] {
  const m = /export\s+type\s+ChartKey\s*=\s*([^\n]+)/.exec(code)
  if (!m) throw new Error('useChartDock.ts 里找不到 `export type ChartKey = …`')
  return [...m[1].matchAll(/'([^']+)'/g)].map((k) => k[1])
}

describe('ChartDock 标题栏图标：五张图一个都不能少', () => {
  it('ICONS 的声明类型是全量 Record（Partial 会让漏项重新变成合法）', () => {
    const { type } = iconsDecl(uiCodeOf(read(DOCK)))
    // 钉声明原文而不是「含 Record 子串」：`Partial<Record<…>>` 也含 Record，只判子串等于没判。
    expect(type, 'ICONS 退回了 Partial / 换了别的类型：漏一个键又要靠人眼发现').toBe(
      'Record<ChartKey, Component>',
    )
    expect(type, 'ICONS 声明里还有 Partial').not.toMatch(/Partial/)
  })

  it('ICONS 的键集与 ChartKey 联合类型逐项相等（加图忘配图标即红）', () => {
    const dock = uiCodeOf(read(DOCK))
    const declared = iconPairs(iconsDecl(dock).body).map(([k]) => k)
    const keys = chartKeys(read(KEYS))
    expect(keys.length, 'ChartKey 联合类型读出来是空的（解析判据坏了）').toBeGreaterThan(0)
    expect(declared.slice().sort(), 'ICONS 的键集与 ChartKey 不等').toEqual(keys.slice().sort())
    // 重复键会让排序后的数组在长度上露馅（`{ a: X, a: Y }` 是合法 JS，后写的赢）
    expect(new Set(declared).size, 'ICONS 里有重复键').toBe(declared.length)
  })

  it('每个键配到预期字形（直方图/序列分布/QQ/箱线/3D 各一支）', () => {
    const pairs = iconPairs(iconsDecl(uiCodeOf(read(DOCK))).body)
    expect(Object.fromEntries(pairs), 'ICONS 的键→字形配对与预期不符').toEqual(EXPECTED)
  })

  it('字形来源：EP 的 Histogram/Share + 自制 QQPlot/BoxPlot + 既有 Site3D', () => {
    const dock = uiCodeOf(read(DOCK))
    const ep = epNamedImports(dock) ?? []
    expect(ep, 'ChartDock 没 import EP 的 Histogram（直方图标题字形）').toContain('Histogram')
    expect(ep, 'ChartDock 没 import EP 的 Share（序列分布标题字形）').toContain('Share')
    for (const name of ['QQPlot', 'BoxPlot', 'Site3D']) {
      expect(
        dock,
        `ChartDock 没从 components/icons 引入自制 ${name}（只 import 不用也是假接线，那条由 :icon= 判）`,
      ).toMatch(new RegExp(`import\\s+${name}\\s+from\\s+'\\.\\./\\.\\./\\.\\./components/icons/${name}\\.vue'`))
    }
  })

  it('图标真交给 ChartPanel：两处渲染点（单图铺满 / 多图分列）都传 icon', () => {
    const dock = uiCodeOf(read(DOCK))
    const sites = dock.match(/:icon="iconOf\(/g) ?? []
    expect(sites.length, 'ChartPanel 的 :icon 没接线（少一处 = 那一种排版下标题没图标）').toBe(2)
    // 子集面板（guest key）一律不配标题图标：它们借用的是宿主图的标题语义，塞一支该图字形会指错概念
    expect(dock, 'iconOf 丢了 guest 守卫（子集面板会拿到别的图的字形）').toMatch(
      /const\s+iconOf\s*=\s*\(k:\s*DockKey\)\s*=>\s*isGuestKey\(k\)\s*\?\s*undefined\s*:\s*ICONS\[k\]/,
    )
  })

  it('标题栏可访问名仍只有标题文本：图标位 aria-hidden、卡头不加 aria-label', () => {
    const panel = uiCodeOf(read(PANEL))
    expect(
      panel,
      'ChartPanel 没把 icon 渲染成 aria-hidden 的图标位',
    ).toMatch(/<el-icon\b[^>]*aria-hidden="true"[^>]*>\s*<component\b[^>]*:is="icon"/)
    expect(panel, '标题正文不再是 {{ title }}').toMatch(/chart-h__title[^>]*>\{\{\s*title\s*\}\}/)
    // 只判卡头**起始标签**：块内的「关闭图表」按钮本来就有 aria-label，按块判会误报。
    const head = /<div\s[^>]*class="chart-h"[^>]*>/.exec(panel)?.[0] ?? ''
    expect(head, 'ChartPanel 找不到 .chart-h 卡头').not.toBe('')
    expect(head, '卡头被塞了 aria-label：标题名的来源从正文变成了属性').not.toMatch(
      /aria-label|aria-labelledby/,
    )
  })
})
