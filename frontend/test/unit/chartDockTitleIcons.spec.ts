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

import {
  attrOf, blocksOf, epNamedImports, readSource, uiCodeOf, visibleText,
} from '../../../scripts/vue-source-scan.mjs'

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

/* ──────────────────────────────────────────────────────────────────────────────
   第二个消费者（2026-11-30 UI 图标化）：**图表勾选行**的文案与字形。

   勾选行与标题栏现在是同一套词汇、同一套字形：勾选框写 `[图标] 直方图`，面板标题也写
   `直方图`。两边一漂，用户就会看到「勾的是 A、出来的是 B」，所以两边都从源码读出来比对，
   而不是在这里再手抄一份期望值（手抄清单只会被顺手改宽）。
   ────────────────────────────────────────────────────────────────────────────── */
const SINGLE = '../../src/pages/analysis/components/SingleParamTab.vue'
const MULTI = '../../src/pages/analysis/components/MultiFileTab.vue'
const EXCLUSION = '../../src/pages/analysis/components/ExclusionRulesPanel.vue'

/** 用户点名的五个勾选文案：去掉 `显示` 前缀后就是图名；空格口径与标题栏 TITLES 逐字一致（`QQ 图`）。 */
const WANTED_LABELS: Readonly<Record<string, string>> = {
  hist: '直方图', serial: '序列分布', qq: 'QQ 图', box: '箱线图', site3d: '3D柱状图',
}

/** 勾选框与图表键的既定接线（v-model 变量名属于契约：改它就等于换了一路状态） */
const WANTED_MODELS: Readonly<Record<string, string>> = {
  hist: 'showHistogram', serial: 'showSerial', qq: 'showQQPlot', box: 'showBoxPlot', site3d: 'showSite3D',
}

/** `const TITLES: Record<ChartKey, string> = { hist: '…', … }` 的键→标题 */
function titlesOf(code: string): Record<string, string> {
  const m = /const\s+TITLES\s*:\s*Record<ChartKey,\s*string>\s*=\s*\{([\s\S]*?)\}/.exec(code)
  if (!m) throw new Error('ChartDock.vue 里找不到 `const TITLES: Record<ChartKey, string> = { … }`')
  const out: Record<string, string> = {}
  for (const p of m[1].matchAll(/([A-Za-z_$][\w$]*)\s*:\s*'([^']*)'/g)) out[p[1]] = p[2]
  return out
}

/** `.chart-toggles` 块里的复选框：键（data-testid 后缀）/ v-model / 图标名 / 露出的文案 */
function togglesOf(template: string) {
  const block = blocksOf(template, 'chart-toggles')[0]
  if (!block) throw new Error('模板里找不到 `.chart-toggles` 块')
  return [...block.matchAll(/<el-checkbox\b([^>]*)>([\s\S]*?)<\/el-checkbox>/g)].map((m) => {
    const attrs = m[1]
    const testid = attrOf(attrs, 'data-testid') ?? ''
    const icon = /<el-icon\s+aria-hidden="true"\s*>\s*<([A-Za-z_$][\w$]*)\s*\/>\s*<\/el-icon>/.exec(m[2])
    const rest = icon ? m[2].replace(icon[0], '') : m[2]
    return {
      key: testid.replace(/^chart-toggle-/, ''),
      testid,
      model: attrOf(attrs, 'v-model'),
      size: attrOf(attrs, 'size'),
      icon: icon?.[1] ?? null,
      label: visibleText(rest),
      attrs,
    }
  })
}

/**
 * **不做空白归一**（2026-12-02 起）：两侧现在是同一份词汇的逐字拷贝，`QQ图` 与 `QQ 图`
 * 的 1 空格差就是用户看到的差。此前 QQ 一侧写成无空格、靠 `norm()` 抹平；那层归一让
 * 「勾选框与标题栏字面不同」这种漂移可以一直绿着，已随文案统一删掉。
 */

describe('分析页图表勾选：文案=图名、字形=标题栏（单一词汇）', () => {
  it('勾选行的键集与 ChartKey 相等（一个图一个开关，不多不少）', () => {
    const toggles = togglesOf(uiCodeOf(read(SINGLE)))
    const keys = chartKeys(read(KEYS))
    expect(toggles.length, '`.chart-toggles` 里没解析出复选框（判据或模板坏了）').toBeGreaterThan(0)
    expect(toggles.map((t) => t.key).sort(), '勾选框的键集与 ChartKey 不等').toEqual(keys.slice().sort())
    expect(new Set(toggles.map((t) => t.key)).size, '勾选框里有重复键').toBe(toggles.length)
  })

  it('文案 = 图名：与 ChartDock 的 TITLES 逐字相同（含空格），且不带「显示」前缀', () => {
    const dock = uiCodeOf(read(DOCK))
    const titles = titlesOf(dock)
    const toggles = togglesOf(uiCodeOf(read(SINGLE)))
    for (const t of toggles) {
      expect(t.label, `勾选框 ${t.key} 的文案与标题栏标题漂了`).toBe(WANTED_LABELS[t.key])
      expect(t.label, `勾选框 ${t.key} 与 ChartDock TITLES.${t.key}=「${titles[t.key]}」不是逐字同一词汇`)
        .toBe(String(titles[t.key] ?? ''))
      expect(t.label, '「显示」前缀又回来了').not.toContain('显示')
    }
  })

  it('每个勾选框都带与 ChartDock ICONS 同位的字形（勾选行与标题栏不许两套图标）', () => {
    const dock = uiCodeOf(read(DOCK))
    const icons = Object.fromEntries(iconPairs(iconsDecl(dock).body))
    const toggles = togglesOf(uiCodeOf(read(SINGLE)))
    for (const t of toggles) {
      expect(t.icon, `勾选框 ${t.key} 的图标位没接线（或不是 <el-icon aria-hidden><X /></el-icon> 形态）`)
        .toBe(icons[t.key] ?? '')
    }
    const ep = epNamedImports(uiCodeOf(read(SINGLE))) ?? []
    for (const name of ['Histogram', 'Share']) {
      expect(ep, `SingleParamTab 没 import EP 的 ${name}`).toContain(name)
    }
    const single = uiCodeOf(read(SINGLE))
    for (const name of ['QQPlot', 'BoxPlot', 'Site3D']) {
      expect(single, `SingleParamTab 没从 components/icons 引入自制 ${name}`)
        .toContain(`import ${name} from '../../../components/icons/${name}.vue'`)
    }
  })

  it('图标位 aria-hidden、勾选框不带 aria-label：可访问名只能是图名文本', () => {
    const toggles = togglesOf(uiCodeOf(read(SINGLE)))
    for (const t of toggles) {
      expect(t.icon, `勾选框 ${t.key} 的图标没包在 aria-hidden 的 <el-icon> 里`).not.toBeNull()
      expect(t.attrs, `勾选框 ${t.key} 被塞了 aria-label：名字的来源从正文变成了属性`).not.toMatch(
        /aria-label|aria-labelledby/,
      )
      // 既有属性一个没动：size="small" + 各自的 v-model（换绑等于换了一路状态）
      expect(t.size).toBe('small')
      expect(t.model, `勾选框 ${t.key} 的 v-model 变了`).toBe(WANTED_MODELS[t.key])
    }
  })

  it('data-testid 就位：EP 原生 input 是 0×0，e2e 只能点根 label', () => {
    const toggles = togglesOf(uiCodeOf(read(SINGLE)))
    for (const t of toggles) {
      expect(t.testid, `勾选框 ${t.key} 的 data-testid 不是 chart-toggle-<key>`)
        .toBe(`chart-toggle-${t.key}`)
    }
  })

  it('多文件分析页的箱线图开关同词汇、同字形', () => {
    const dock = uiCodeOf(read(DOCK))
    const titles = titlesOf(dock)
    const icons = Object.fromEntries(iconPairs(iconsDecl(dock).body))
    const box = togglesOf(uiCodeOf(read(MULTI))).filter((t) => t.key === 'box')
    expect(box, '多文件 tab 里找不到 chart-toggle-box').toHaveLength(1)
    expect(box[0].label).toBe(WANTED_LABELS.box)
    expect(box[0].label).toBe(titles.box)
    expect(box[0].icon).toBe(icons.box)
  })

  it('「排除数据」入口带字形，文案与计数原样', () => {
    const code = uiCodeOf(read(EXCLUSION))
    // tid 在触发器的开标签上（不是被它包住的子元素），所以这里直接取那颗 <button> 的块
    const trigger = /<button\b([^>]*data-testid="exclusion-rules-trigger"[^>]*)>([\s\S]*?)<\/button>/.exec(code)
    expect(trigger, '找不到排除数据触发器').not.toBeNull()
    const body = trigger![2]
    expect(body, '触发器没把 <Filter /> 包进 aria-hidden 的图标位').toMatch(
      /<el-icon\s+aria-hidden="true"\s*>\s*<Filter\s*\/>\s*<\/el-icon>\s*排除数据 \(\{\{\s*rules\.length\s*\}\}\)/,
    )
    expect(visibleText(body), '触发器的文案/计数被改了').toBe('排除数据 ({{ rules.length }})')
    expect(epNamedImports(code) ?? [], 'ExclusionRulesPanel 没 import EP 的 Filter').toContain('Filter')
  })
})
