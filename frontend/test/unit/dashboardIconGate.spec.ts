/**
 * T2：dashboard / batch 域图标化的静态绊线（计划 2026-11-30 Task 3）。
 *
 * 层选 T2 而不是 T1/jsdom：判据全是「源码里那串 emoji 还在不在、那个出口开没开、
 * e2e 还按不按 emoji 前缀取名」，`fs` + 正则读文件就能钉死（testing-gates §2；
 * 同族先例 `settingsIconGate.spec.ts`、`iconComponents.spec.ts`）。真实渲染、
 * 页签可访问名与卡头朗读名由 `e2e/dashboard` `e2e/batch` 在 T3 兜。
 *
 * **本文件只管 dashboard/batch 这一域的谓词**：Task 1 的 `iconComponents.spec.ts`、
 * Task 2 的 `settingsIconGate.spec.ts` 各自钉各自的域，Task 10 再把它们收进全站 walk。
 * 这里的 `TARGETS` 同理是刻意收窄的清单，别加豁免——豁免的归宿是 Task 10 的剥离规则。
 *
 * **为什么卡头/页签要单独钉形状**：`el-tab-pane` 的 `label`、`CollapsibleSection` 的
 * `title` 都是**字符串属性**，塞不进组件（实测补充第 1、2 行）。只扫「文件里没 emoji」
 * 不够——`label="📊 单文件分析"` 改成 `label="单文件分析"`（纯删字符）同样过字形闸，
 * 但视觉少了图标，且 `title` 同时是该折叠卡的**可访问名**：emoji 留在里面，读屏与
 * `getByRole` 就跟着朗读那个字符。所以字形、插槽形状、干净 title 三件事一起钉。
 *
 * 跑：`cd frontend && npx vitest run test/unit/dashboardIconGate.spec.ts`
 */
import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (rel: string) => {
  const url = new URL(rel, import.meta.url)
  if (!existsSync(url)) throw new Error(`缺少文件 ${rel}`)
  return readFileSync(url, 'utf8')
}

/** 与 `settingsIconGate.spec.ts` 同一口径：注释与 `<style>` 区不是 UI 出口（实测补充第 5 行）。 */
function uiCodeOf(text: string): string {
  return text
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<style[\s\S]*?<\/style>/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^\s*|[^:])\/\/[^\n]*/g, '$1')
}

/**
 * 假字形匹配器：**裸码位 + 整段 range**，不列带 VS16 的组合序列。
 * `⚠` 是 U+26A0（写 `⚠️` 会漏掉裸写法）；几何图形块整段 U+25A0–U+25FF 一起封——
 * `▲▼` 在 U+25B2/25BC、`▴▾` 在 U+25B4/25BE（近形，只列前者会放过后者），
 * 而本批要清的 `● ◆` 是 U+25CF/U+25C6，落在 U+25BF **以上**，半段 range 抓不到（closeout 实测）。
 * `■ □ ◀ ▶ ○ ◇` 同块，一并封；U+2500–U+257F 箱线（`─`）不是 UI 出口，由注释剥离规则处理。
 * 另补两段盲区（Task 3 review M-3）：布莱尔点 U+2800–U+28FF（`⠿` U+28BF，计划点名这里是
 * 该位最高的豆腐块风险）与 Supplemental Arrows-A U+2900–U+297F（`⤢` U+2922 / `⤡` U+2921，
 * Task 9 的目标字形）。本域今天用不到它们，但 `TARGETS` 就是 Task 10 换成全站 walk 的那个
 * 数组——这里的 range 洞会原样变成全站闸的洞。实测 8 个目标文件剥注释后在这两段**零命中**。
 */
const BAD_GLYPH =
  /[\u{1F000}-\u{1FAFF}\u{2300}-\u{23FF}\u{25A0}-\u{25FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{2800}-\u{28FF}\u{2900}-\u{297F}\u{2B00}-\u{2BFF}\u{2139}\u{FE0F}]/u

/** 图标位的两种合规写法（同 Task 2 定稿的匹配器）：字面 `<X />` 或带冒号的 `<component :is="X"`。 */
function iconForm(icon: string): RegExp {
  return new RegExp(`<${icon}\\s*/>|<component\\b[^>]*:is="\\s*${icon}\\s*"`)
}

/** 取 `name="…"` 那个 el-tab-pane 的匹配块（[1] 属性串、[2] 内部 HTML）；找不到返回 undefined */
function tabPaneOf(code: string, name: string) {
  return [...code.matchAll(/<el-tab-pane\b([^>]*)>([\s\S]*?)<\/el-tab-pane>/g)].find(
    (p) => /\bname="([^"]+)"/.exec(p[1])?.[1] === name,
  )
}

/** 取某页签 `<template #label>` 的插槽体；找不到返回 undefined */
function labelSlotOf(code: string, name: string): string | undefined {
  const pane = tabPaneOf(code, name)
  return pane ? /<template\s+#label>([\s\S]*?)<\/template>/.exec(pane[2])?.[1] : undefined
}

/** 取 `title="<label>"` 那颗 CollapsibleSection 的属性串与插槽体；找不到返回 undefined */
function collapsibleOf(code: string, label: string): { attrs: string; body: string } | undefined {
  for (const m of code.matchAll(/<CollapsibleSection\b([^>]*)>([\s\S]*?)<\/CollapsibleSection>/g)) {
    if (m[1].includes(`title="${label}"`)) return { attrs: m[1], body: m[2] }
  }
  return undefined
}

/** 剥掉标签后折叠空白 = 该片段实际朗读出来的文案 */
function visibleText(fragment: string): string {
  return fragment.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
}

/** 标题正文 = 片段开头到第一个内层 `<span>`（描述尾巴）为止 */
function headText(fragment: string): string {
  return visibleText(fragment.split(/<span\b/)[0])
}

/** 某个 class 元素的内层 HTML（取第一个命中） */
function innerOf(code: string, cls: string, tag = 'div'): string | undefined {
  return new RegExp(`<${tag}\\s[^>]*class="[^"]*${cls}[^"]*"[^>]*>([\\s\\S]*?)</${tag}>`).exec(
    code,
  )?.[1]
}

/** `<el-button>` 的可见文案（剥掉内层图标标签，折叠空白） */
function buttonLabels(code: string): string[] {
  return [...code.matchAll(/<el-button\b[^>]*>([\s\S]*?)<\/el-button>/g)].map((m) =>
    visibleText(m[1]),
  )
}

/**
 * 取一条 CSS 规则里 `color: var(--text…)` 的**强弱序号**：序号越小对比越高——
 * `design-tokens.css:63`（light）实测 `--text` slate-800 > `--text-2` slate-500 >
 * `--text-3` slate-400，`:107`（night）同序；无序号的 `--text` 记作 1。
 * 规则里没有该形状的 token 声明就返回 null（硬编码色值不算走 token）。
 * 前置断言用 lookbehind 排除 `background-color`。
 */
function textTier(rule: string): number | null {
  const m = /(?<![-\w])color:\s*var\(--text(?:-(\d+))?\)/.exec(rule)
  if (!m) return null
  return m[1] ? Number(m[1]) : 1
}

/**
 * 某文件从 EP 具名 import 的名字清单（`matchAll`：`UphCard.vue` 这类双 `<script>` 块的文件
 * 有两段 EP import，只取第一条会把模板要用的那颗看成缺失）。没有该语句返回 null。
 */
function epNamedImports(code: string): string[] | null {
  const all = [...code.matchAll(/import\s*\{([^}]*)\}\s*from\s*'@element-plus\/icons-vue'/g)]
  if (!all.length) return null
  return all.flatMap((m) => m[1].split(',').map((s) => s.trim()).filter(Boolean))
}

const DASH = '../../src/pages/dashboard/DashboardPage.vue'
const BYT = '../../src/pages/dashboard/components/BatchYieldTab.vue'
const TIO = '../../src/pages/dashboard/components/TestItemOverviewSection.vue'
const UPH = '../../src/pages/dashboard/components/UphCard.vue'
const EFOOT = '../../src/pages/dashboard/components/ExportFooter.vue'
const BST = '../../src/pages/dashboard/components/BinSiteCrossTable.vue'
const SYA = '../../src/pages/dashboard/components/SiteYieldAnalysis.vue'
const BBS = '../../src/pages/dashboard/components/batch/BatchBinSection.vue'
const SETTINGS = '../../src/pages/settings/SettingsPage.vue'
const UTILITIES = '../../src/styles/utilities.css'
const SPEC_DASH = '../../e2e/dashboard/dashboard.spec.ts'
const SPEC_PHASE = '../../e2e/batch/batch-phase.spec.ts'
const SPEC_BATCH = '../../e2e/batch/batch.spec.ts'

/** Task 10 换成全站 walk 的数组（见文件头注）。`AlertBanner.vue` 是 Task 1 的唯一 owner，不在这里。 */
const TARGETS = [DASH, BYT, TIO, UPH, EFOOT, BST, SYA, BBS]

describe('dashboard / batch 域 UI 出口零假字形', () => {
  it.each(TARGETS)('%s 剥掉注释后不再含 emoji / 几何字形 / 变体选择器', (rel) => {
    const code = uiCodeOf(read(rel))
    const hit = code.match(BAD_GLYPH)
    expect(hit, `${rel} 仍留着 ${hit?.[0]}`).toBeNull()
  })
})

/**
 * 页签映射：`📊 单文件分析` → `DataAnalysis`（映射总表第 110 行「分析 → DataAnalysis」，
 * 该页签就是单文件分析视图）；`📦 批次良率` → `Box`（批次＝一箱文件，全站唯一分配）。
 * 文案列是**去掉 emoji 前缀后的原 label 正文**，与 e2e `getByRole('tab',{name})` 同口径。
 */
const TABS: [string, string, string][] = [
  ['single', '单文件分析', 'DataAnalysis'],
  ['batch', '批次良率', 'Box'],
]

describe('DashboardPage 两个页签走 <template #label> + el-icon', () => {
  const code = uiCodeOf(read(DASH))
  const panes = [...code.matchAll(/<el-tab-pane\b([^>]*)>([\s\S]*?)<\/el-tab-pane>/g)]

  it('页签数量恰好 2（少了就说明有 pane 被整块删掉，不是被改造）', () => {
    expect(panes.length).toBe(2)
  })

  it.each(TABS)('%s：字符串 label 属性已摘除，图标与同文案走 #label 插槽', (name, label, icon) => {
    const pane = tabPaneOf(code, name)
    expect(pane, `缺 name="${name}" 的 el-tab-pane`).toBeTruthy()
    expect(pane![1], `name="${name}" 仍是 label="…" 字符串属性（装不下组件）`).not.toMatch(
      /\blabel\s*=/,
    )
    const body = labelSlotOf(code, name)
    expect(body, `name="${name}" 缺 <template #label> 插槽`).toBeTruthy()
    // 图标位必须 aria-hidden：可访问名只由正文承担，否则按名断言与读屏跟着变形
    expect(body, `name="${name}" 的图标不是带 aria-hidden 的 <el-icon>`).toMatch(
      /<el-icon[^>]*aria-hidden="true"[^>]*>/,
    )
    expect(
      body!,
      `name="${name}" 的图标应为 <${icon} /> 或 <component :is="${icon}" />`,
    ).toMatch(iconForm(icon))
    expect(visibleText(body!), `name="${name}" 的可见文案要与原 label 同口径`).toBe(label)
  })

  it('图标名按页签一一配对（错位的图标不得出现在别页签的插槽体里）', () => {
    const bodies = TABS.map(([name]) => labelSlotOf(code, name))
    expect(bodies.every(Boolean), '有页签取不到 #label 插槽体（结构变了，这条要跟着改）').toBe(true)
    for (let i = 0; i < TABS.length; i += 1) {
      for (let j = 0; j < TABS.length; j += 1) {
        if (i === j) continue
        expect(
          bodies[i]!,
          `name="${TABS[i][0]}" 的插槽体里出现了别页的图标 ${TABS[j][2]}——配对错位`,
        ).not.toMatch(iconForm(TABS[j][2]))
      }
    }
  })
})

/**
 * 折叠卡标题走 Task 1 新开的 `#title` 出口。`title` prop 同时是那颗按钮的可访问名
 * （`CollapsibleSection.vue` 的 `:aria-label="\`${title} 收起/展开\`"`），
 * 所以它必须是**摘掉 emoji 的干净文案**——否则读屏照旧朗读 emoji，e2e 的按名断言继承垃圾。
 */
const SECTIONS: [string, string, string][] = [
  [BYT, '阶段明细表', 'Histogram'],
  [BYT, '各 Site 良率矩阵', 'Position'],
  [BBS, 'Bin 分布', 'List'],
]

describe('CollapsibleSection 三处调用点：干净 title + #title 插槽图标', () => {
  it.each(SECTIONS)('%s 的「%s」', (rel, label, icon) => {
    const code = uiCodeOf(read(rel))
    const block = collapsibleOf(code, label)
    expect(
      block,
      `${rel} 找不到 title="${label}" 的 CollapsibleSection（title 里还留着 emoji 就是这条红）`,
    ).toBeTruthy()
    expect(block!.attrs, `${rel} 的 title 属性里仍有假字形`).not.toMatch(BAD_GLYPH)
    const slot = /<template\s+#title>([\s\S]*?)<\/template>/.exec(block!.body)?.[1]
    expect(slot, `${rel}「${label}」缺 <template #title> 插槽（图标没接上，只是删了字符）`).toBeTruthy()
    expect(slot, `${rel}「${label}」的图标不是带 aria-hidden 的 <el-icon>`).toMatch(
      /<el-icon[^>]*aria-hidden="true"[^>]*>/,
    )
    expect(slot!, `${rel}「${label}」的标题图标应为 <${icon} />`).toMatch(iconForm(icon))
    expect(headText(slot!), `${rel}「${label}」的插槽文案与 title 不同源`).toBe(label)
  })
})

/**
 * 卡头 / 分区小标题：图标 + 同文案（映射总表第 88/89/91/92/116 行 + Task 3 brief）。
 * 锚点是**标题文案本身**——它在本文件内唯一，比再配一个 class 选择器更抗结构改动
 * （class 挪走时这条会红在「找不到标题」，而不是静默放过）。
 */
const TITLES: [string, string, string, string][] = [
  // [文件, 图标, 可见文案, 元素名]
  [DASH, 'List', 'Bin 构成', 'h3'],
  [BYT, 'Box', '批次良率', 'h1'],
  [BYT, 'TrendCharts', '良率趋势', 'div'],
  [TIO, 'MagicStick', '测试项总览', 'span'],
  [TIO, 'WarningFilled', 'Top 10 Only Fail 测试项', 'div'],
  [UPH, 'Lightning', 'UPH 效率明细', 'h3'],
  [BST, 'Histogram', 'Bin × Site 交叉表', 'h3'],
  [SYA, 'Position', 'Site 良率', 'h3'],
  [BBS, 'Lightning', 'UPH 效率明细', 'div'],
]

describe('卡头与分区标题走 el-icon + 同文案', () => {
  it.each(TITLES)('%s 的「%s」标题', (rel, icon, label, tag) => {
    const code = uiCodeOf(read(rel))
    const blocks = [...code.matchAll(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, 'g'))]
      .map((m) => m[1])
      .filter((b) => b.includes(label))
    expect(blocks.length, `${rel} 里找不到含「${label}」的 <${tag}> 标题`).toBeGreaterThan(0)
    const hit = blocks.find((b) => /<el-icon[^>]*aria-hidden="true"[^>]*>/.test(b))
    expect(hit, `${rel}「${label}」的图标不是带 aria-hidden 的 <el-icon>`).toBeTruthy()
    expect(hit!, `${rel}「${label}」的标题图标应为 <${icon} />`).toMatch(iconForm(icon))
    expect(headText(hit!), `${rel}「${label}」文案漂移`).toContain(label)
  })

  /**
   * `dashboard.spec.ts:22` 用 `getByText('良率趋势', { exact: true })` 定位这条分隔线，
   * 而那条用例在池里因批次数据接口没在窗口内响应而 self-skip（T3 抓不到它）。
   * 所以在这里把「分隔线的可见文本必须精确等于良率趋势」钉成静态判据：图标是
   * `<svg>`（不贡献文本），任何多挂上去的字符都会让那条 exact 断言悬空。
   */
  it('trend-divider 的可见文本精确等于「良率趋势」（e2e 的 exact 匹配靠它）', () => {
    const code = uiCodeOf(read(BYT))
    const divider = /<div v-if="filteredPhases\.length" class="trend-divider">([\s\S]*?)<\/div>/.exec(
      code,
    )
    expect(divider, '.trend-divider 的结构变了（那条 exact 断言要跟着改，别让它静默空转）').toBeTruthy()
    expect(visibleText(divider![1]), '分隔线多了别的可见字符，getByText(exact) 会匹配不到').toBe(
      '良率趋势',
    )
  })

  /** `#header` 插槽里的卡头（el-card，不是 CollapsibleSection）与批次页头不同源，单独钉。 */
  it('BatchYieldTab 阶段汇总卡头：List 图标 + 文案与描述同存', () => {
    const code = uiCodeOf(read(BYT))
    const header = /<template #header>([\s\S]*?)<\/template>/.exec(code)?.[1]
    expect(header, '阶段汇总卡缺 #header 插槽').toBeTruthy()
    expect(header!, '阶段汇总卡头图标不是带 aria-hidden 的 <el-icon>').toMatch(
      /<el-icon[^>]*aria-hidden="true"[^>]*>/,
    )
    expect(header!, '阶段汇总卡头应为 <List />（📋 全站唯一分配）').toMatch(iconForm('List'))
    expect(headText(header!), '阶段汇总卡头文案漂移').toBe('阶段汇总')
    expect(header!, '卡头描述文字被顺手删了').toContain('总览条 + 树形表 + 良率趋势')
  })
})

describe('工具条按钮：加图标不删文字', () => {
  it('BatchYieldTab 三颗按钮 → Search / Document / Download，文案原样保留', () => {
    const code = uiCodeOf(read(BYT))
    expect(buttonLabels(code)).toEqual(['加载批次报表', '导出 Excel', '导出 HTML'])
    for (const [icon, label] of [
      ['Search', '加载批次报表'],
      ['Document', '导出 Excel'],
      ['Download', '导出 HTML'],
    ]) {
      const btn = [...code.matchAll(/<el-button\b[^>]*>([\s\S]*?)<\/el-button>/g)]
        .map((m) => m[1])
        .find((b) => visibleText(b) === label)
      expect(btn, `找不到文案为「${label}」的按钮`).toBeTruthy()
      expect(btn!, `「${label}」缺带 aria-hidden 的 <el-icon>`).toMatch(
        /<el-icon[^>]*aria-hidden="true"[^>]*>/,
      )
      expect(btn!, `「${label}」的图标应为 <${icon} />`).toMatch(iconForm(icon))
      // 文案必须进 <span>，否则吃不到 EP 自己的 `.el-button [class*=el-icon]+span` 间距
      expect(btn!, `「${label}」的文案没有包进 <span>（图标与文字会贴在一起）`).toMatch(
        new RegExp(`<\\/el-icon>\\s*<span>${label}<\\/span>`),
      )
    }
  })

  it('ExportFooter：📥 → Download 且「保存 HTML 报表」文字仍在（dashboard.spec:83 按名点它）', () => {
    const code = uiCodeOf(read(EFOOT))
    expect(buttonLabels(code)).toContain('保存 HTML 报表')
    const btn = /<el-button\b[^>]*>([\s\S]*?)<\/el-button>/.exec(code)?.[1]
    expect(btn!, '导出按钮缺 <el-icon>').toMatch(/<el-icon[^>]*aria-hidden="true"[^>]*>/)
    expect(btn!, '导出按钮图标应为 <Download />（映射总表第 114 行 📥 → Download）').toMatch(
      iconForm('Download'),
    )
  })

  it('ExportFooter 页脚：📅 → Calendar，「最后更新:」与落款文案不动', () => {
    const code = uiCodeOf(read(EFOOT))
    const note = innerOf(code, 'dash-footer-note', 'p')
    expect(note, '页脚 .dash-footer-note 结构变了').toBeTruthy()
    expect(note!, '页脚图标不是带 aria-hidden 的 <el-icon>').toMatch(
      /<el-icon[^>]*aria-hidden="true"[^>]*>/,
    )
    expect(note!, '页脚图标应为 <Calendar />').toMatch(iconForm('Calendar'))
    expect(
      visibleText(note!),
      '页脚文案漂移（e2e 与用户都靠这句读数）',
    ).toBe('最后更新: {{ updateTime }} | LiqunData ATE 数据分析软件')
  })
})

describe('脚本里的字形出口', () => {
  it('TestItemOverviewSection 的 CPK 档位图例复用 Task 1 的 TierMark，不再留五个字符', () => {
    const code = read(TIO)
    for (const glyph of ['✓', '●', '◆', '▼']) {
      expect(code, `CPK_META 里仍有档位字符 ${glyph}`).not.toContain(`'${glyph}'`)
    }
    expect(code, 'TierMark 仍是零消费者的孤儿件').toContain(
      "from '../../../components/icons/TierMark.vue'",
    )
    const names = epNamedImports(uiCodeOf(code)) ?? []
    expect(names, '自制件不能混进 EP 的具名 import').not.toContain('TierMark')
    // 形状即等级：四档必须各有自己的 shape，否则双编码（色 + 形）塌成一支
    for (const shape of ['check', 'circle', 'diamond', 'tri-down']) {
      expect(code, `CPK 档位缺 shape '${shape}'`).toContain(shape)
    }
    // 出口形态不钉死自闭合：`<TierMark … />` 与 `<TierMark …>` 乃至 Global Constraint 4
    // 认可的 `<component :is="TierMark">` 都算接上，只钉「字符串没接组件」这个偷懒终态。
    // 且必须**两个渲染点各自**都有出口：档位图例在色带（`.cpk-strip`）和下方图例行
    // （`.cpk-legend`）各出现一次，旧写法 `toBeGreaterThan(0)` 只靠色带就能满足，
    // 把图例行改回纯文本照样绿（Task 3 review M-5，实测删掉 :29 那颗仍是 57 passed）。
    const tierMarkHere = /<TierMark\b[^>]*?(?:\/>|>)|<component\b[^>]*:is="\s*TierMark\s*"/
    for (const cls of ['cpk-strip', 'cpk-legend']) {
      const block = innerOf(uiCodeOf(code), cls, 'div')
      expect(block, `找不到 .${cls} 区块（结构变了这条要跟着改）`).toBeTruthy()
      expect(
        block!,
        `.${cls} 里没有 <TierMark> 出口（图例只删了字符没接图标）`,
      ).toMatch(tierMarkHere)
    }
  })

  it('UphCard 的告警文案：⚠ 属内容，删字形留文字', () => {
    const code = read(UPH)
    expect(code, 'uph-warn 仍把 ⚠ 拼进文案').not.toMatch(/uph-warn[^\n]*⚠/)
    expect(code, 'uph-warn 节点不再渲染告警正文 w').toMatch(/class:\s*'uph-warn'\s*\},\s*\(?\s*w\s*\)?\)/)
  })
})

/** 每颗图标都必须从具名 import 走出来（`toContain('@element-plus/icons-vue')` 是空判据）。 */
const IMPORTS: [string, string[]][] = [
  [DASH, ['Box', 'DataAnalysis', 'List']],
  [BYT, ['Box', 'Document', 'Download', 'Histogram', 'List', 'Position', 'Search', 'TrendCharts']],
  [TIO, ['MagicStick', 'WarningFilled']],
  [UPH, ['Lightning']],
  [EFOOT, ['Calendar', 'Download']],
  [BST, ['Histogram']],
  [SYA, ['Position']],
  [BBS, ['Lightning', 'List']],
]

describe('图标按名 import，不写空判据', () => {
  it.each(IMPORTS)('%s 具名 import 了 %j', (rel, icons) => {
    const names = epNamedImports(uiCodeOf(read(rel)))
    expect(names, `${rel} 没有 @element-plus/icons-vue 的具名 import 语句`).toBeTruthy()
    for (const icon of icons) expect(names!, `${rel} 缺 import ${icon}`).toContain(icon)
  })
})

describe('e2e 断言不再按 emoji 前缀取名（Global Constraint 2 同批改）', () => {
  it.each([SPEC_DASH, SPEC_PHASE, SPEC_BATCH])('%s 的单引号字符串字面量里零假字形', (rel) => {
    const src = read(rel)
    const offenders: string[] = []
    for (const m of src.matchAll(/'((?:[^'\\\n]|\\.)*)'/g)) {
      if (BAD_GLYPH.test(m[1])) offenders.push(m[1])
    }
    expect(offenders, `${rel} 仍按 emoji 前缀取选择器：${offenders.join(' / ')}`).toEqual([])
  })

  /** 摘 emoji 不许顺手把判据放宽：这些文案必须仍以「文字」形态被点名。 */
  it.each([
    [SPEC_DASH, ['Bin 分布', '良率趋势']],
    [SPEC_PHASE, ['阶段汇总', '阶段明细表', 'Bin 分布']],
    [SPEC_BATCH, ['阶段明细表']],
  ])('%s 仍按正文点名卡头', (rel, labels) => {
    const src = read(rel)
    for (const label of labels) {
      expect(src, `${rel} 里再没有按「${label}」取名的断言`).toContain(`'${label}'`)
    }
  })

  it('负向那条改钉「全批次汇总」这个语义锚点，而不是靠 emoji 区分', () => {
    const src = read(SPEC_DASH)
    // 钉**断言形状**而不是那四个字：`全批次汇总` 在 :9/:27/:29 的注释里也出现，
    // `toContain('全批次汇总')` 在整条守卫被删掉后照样绿（Task 3 review I-1，实测
    // 删掉 :30 那行仍是 57 passed）。真正要保住的是「按这个锚点取元素并断言计数为 0」。
    expect(
      src,
      '旧环形图的守卫被整条删掉了（文案只在注释里出现不算守卫）',
    ).toMatch(/getByText\(\/全批次汇总\/\)\)\s*\.toHaveCount\(0\)/)
    expect(src).not.toMatch(/🔴/)
  })
})

describe('页签图标间距只有一处事实', () => {
  it('utilities.css 是全站唯一出口，SettingsPage 不再自带一份 scoped 副本', () => {
    const shared = read(UTILITIES)
    const hits = [...shared.matchAll(/\.el-tabs__item\s+\.el-icon/g)]
    expect(hits.length, '.el-tabs__item .el-icon 的间距规则不止一处（同一份信息写两处必然漂）').toBe(1)
    expect(shared).toMatch(/\.el-tabs__item\s+\.el-icon\s*\{[^}]*margin-right:\s*6px/)
    // 钉的是**声明块**（`:deep(.el-tabs__item .el-icon) {`），不是提到选择器名字的散文注释
    expect(read(SETTINGS), 'SettingsPage 仍留着自己的副本').not.toMatch(
      /\.el-tabs__item\s+\.el-icon[^{\n]*\{/,
    )
  })
})

describe('双主题红线', () => {
  it.each(TARGETS)('%s 的 el-icon 不写死颜色（图标一律吃 currentColor）', (rel) => {
    const code = uiCodeOf(read(rel))
    for (const tag of code.match(/<el-icon\b[^>]*>/g) ?? []) {
      expect(tag, `${rel} 的 <el-icon> 带了 color 字面量`).not.toMatch(/\bcolor=/)
    }
  })

  /**
   * Global Constraint 6 的下半句：图标**不许弱于 --text-2**。目视（light + night 双主题截图）
   * 撞到的那两处：`.trend-divider` 与 `.dash-footer-note` 的正文本来就是 `--text-3`
   * （2026-11-29 实测白底 2.54:1），emoji 换成 SVG 后图标会一起继承那个低对比色——
   * 图形对象的门槛是 3:1（WCAG 1.4.11），比正文更严。所以这两处只把**图标位**提到
   * `--text-2`，正文口径不动。
   *
   * 钉的是**关系**，不是 `--text-3` 这个字面值（Task 3 review M-2）：正文按 2026-11-29
   * 教训提到 `--text-2` 是本仓库鼓励的方向，旧写法 `toContain('--text-3')` 会在那一天
   * 以「找不到 .X 规则」这种误导性理由变红。改成「宿主声明了 var(--text-*)，图标位序号
   * 既不弱于 2、也不淡于自己的正文」后，提正文仍绿，而删掉任一条规则照样红——
   * 两条规则都靠 `?? ''` 兜底成空串，`not.toBe('')` 直接判死，`textTier` 拿不到 token 也判死。
   */
  it.each([
    [BYT, 'trend-divider'],
    [EFOOT, 'dash-footer-note'],
  ])('%s 的 .%s：正文走 var(--text-*)，图标位单独提色且不淡于正文', (rel, cls) => {
    const style = /<style[\s\S]*?<\/style>/.exec(read(rel))?.[0] ?? ''
    const host = new RegExp(`\\.${cls}\\s*\\{[^}]*\\}`).exec(style)?.[0] ?? ''
    expect(host, `找不到 .${cls} 规则（结构变了这条要跟着改，别让它空跑）`).not.toBe('')
    const hostTier = textTier(host)
    expect(hostTier, `.${cls} 正文没有走 var(--text-*) token（图标提色失去比较基准）`).not.toBeNull()
    const bump = new RegExp(`\\.${cls}\\s+\\.el-icon\\s*\\{[^}]*\\}`).exec(style)?.[0] ?? ''
    expect(
      bump,
      `.${cls} 的图标位缺独立取色出口（--text-3 白底 2.54:1，过不了图形对象 3:1）`,
    ).not.toBe('')
    const iconTier = textTier(bump)
    expect(iconTier, `.${cls} .el-icon 的取色不是 var(--text-*) token`).not.toBeNull()
    expect(
      iconTier!,
      `.${cls} .el-icon 弱于 --text-2（图形对象 WCAG 1.4.11 要 3:1，Global Constraint 6）`,
    ).toBeLessThanOrEqual(2)
    expect(
      iconTier!,
      `.${cls} .el-icon 比它带头的正文还淡（图标不许弱于正文）`,
    ).toBeLessThanOrEqual(hostTier!)
    expect(bump, '提色又提回硬编码色值，等于没走 token').not.toMatch(/#[0-9a-f]{3,8}/i)
  })
})
