/**
 * T2：data / analysis 域图标化的静态绊线（计划 2026-11-30 Task 4）。
 *
 * 层选 T2 而不是 T1/jsdom：判据全是「源码里那串假字形还在不在、那个图标位开没开、
 * 图标与文案配没配对」，`fs` + 正则读文件就能钉死（testing-gates §2；同族先例
 * `settingsIconGate.spec.ts`、`dashboardIconGate.spec.ts`）。真实渲染与卡头朗读名由
 * `e2e/data` `e2e/exports` 在 T3 兜。
 *
 * **本文件只管 data/analysis 这一域**：Task 10 会把三个域的 `TARGETS` 取并集换成全站
 * walk，所以这里的字形 range 一开始就写宽（Task 2/3 评审实测：三份 range 不一致，
 * settings 那份漏 `● ◆`）。别往清单里加豁免——豁免的归宿是 Task 10 的剥离规则。
 *
 * **为什么要按站点配对，而不是「文件里出现过某图标」**：本批 17 个文件里有 5 个用
 * `Histogram`（GageSummary 卡头 / BuyoffForm 分析卡 / ExportActions 那颗 / ExportToolsTab /
 * 两张统计表）。只判「文件里有一个 Histogram」，把「范围对比」的图标挪到「Site统计」
 * 照样绿灯；同理只判 `toBeGreaterThan(0)` 时一处站点就能替全站过关（Task 3 评审 M-5
 * 同源）。所以每条判据都先按**正文文案**定位到它自己那个块，再验块内的图标。
 *
 * 跑：`cd frontend && npx vitest run test/unit/dataIconGate.spec.ts`
 */
import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (rel: string) => {
  const url = new URL(rel, import.meta.url)
  if (!existsSync(url)) throw new Error(`缺少文件 ${rel}`)
  return readFileSync(url, 'utf8')
}

/** 与 `settingsIconGate` / `dashboardIconGate` 同一口径：注释与 `<style>` 区不是 UI 出口。 */
function uiCodeOf(text: string): string {
  return text
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<style[\s\S]*?<\/style>/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^\s*|[^:])\/\/[^\n]*/g, '$1')
}

/**
 * 假字形匹配器：**裸码位 + 整段 range**，绝不列带 VS16 的组合序列（写 `⚠️` 会放过裸 `⚠`）。
 * 覆盖本域全部实测字形：📂📦📋📄📁📊📽📥🔍📝🎭⚙📱📈（U+1F000–1FAFF）、`️`（U+FE0F）。
 * 另外三段今天本域用不到，但这里是 Task 10 取三域并集的源头，洞会原样变成全站洞：
 * 几何图形块整段 `U+25A0–U+25FF`（`▲▼▴▾●◆■□◀▶○◇` —— 只写半段会放掉 U+25BF 以上的
 * `● ◆`，Task 3 closeout 实测）、布莱尔 `U+2800–U+28FF`（`⠿`）、Supplemental Arrows-A
 * `U+2900–U+297F`（`⤢⤡`，Task 9 的目标字形）。
 *
 * **刻意不含 `U+2190–U+21FF`（杂项箭头），与两份同族闸同口径**（`settingsIconGate.spec.ts:44`
 * 「`⇒ → ›` 等排版箭头不在此列」）。这不是偷懒，是本域实测的唯一撞车点：17 个目标文件剥注释后
 * 在该段只有一个命中——`GageSummary.vue:9` 的正文「每个槽位对应其工位编号（S1→Site 1 …
 * S8→Site 8）」，那是 Global Constraint 3 不许动的说明文字，不是图标位。把它算进禁则只有两种
 * 收场：改文案（越界）或给整条判据开豁免（把洞留给 Task 10）。**主控已裁定该豁免成立并已把
 * `U+2190–U+21FF` 从 Task 10 的禁则里拿掉**，判据见下面「箭头段的处置是刻意的」那条——它钉的是
 * **码位归属**（装饰箭头 `◀ ▶` 仍在 `U+25A0–U+25FF` 里被禁），不再钉那句产品文案。
 * `─`（U+2500–257F 箱线块）同理是排版分隔线，由注释剥离规则处理。
 */
const BAD_GLYPH =
  /[\u{1F000}-\u{1FAFF}\u{2300}-\u{23FF}\u{25A0}-\u{25FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{2800}-\u{28FF}\u{2900}-\u{297F}\u{2B00}-\u{2BFF}\u{2139}\u{FE0F}]/u

/**
 * 图标位的两种合规写法（同 Task 2 定稿的匹配器）：字面 `<X />` 或**带冒号且直接写着图标名**
 * 的 `<component :is="X"`。不带冒号的 `<component is=>` 与间接引用 `:is="tab.icon"` 都不放过
 * ——间接引用会让「按站点配对」整族判据同时绿灯（本批 5 处 Histogram 首当其冲）。
 * 页签那种 v-for 渲染点的间接写法由 `tabRenderSite` 单独钉，配对靠数组里的 `icon: X`。
 */
function iconForm(icon: string): RegExp {
  return new RegExp(`<${icon}\\s*/>|<component\\b[^>]*:is="\\s*${icon}\\s*"`)
}

/** 剥标签、折叠空白 = 该片段实际朗读出来的文案 */
function visibleText(fragment: string): string {
  return fragment.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
}

/**
 * 取某文件里所有 `class="…*cls…*"` 的 `<tag>` 块内层（默认 div，可给 span/section）。
 * 非贪婪到**第一个**同名闭合标签，所以站点块内不得再嵌同名标签——本批实测成立
 * （`card-title-group` 里只有 span，`table-header` 里只有 span/button，块取不到即判红）。
 */
function blocksOf(code: string, cls: string, tag = 'div'): string[] {
  const re = new RegExp(
    `<${tag}\\s[^>]*class="[^"]*${cls}[^"]*"[^>]*>([\\s\\S]*?)</${tag}>`,
    'g',
  )
  return [...code.matchAll(re)].map((m) => m[1])
}

/** 按「块内正文含 label」取那一块；取不到返回 undefined（站点被整块删掉就是红） */
function blockByLabel(code: string, cls: string, label: string, tag = 'div'): string | undefined {
  return blocksOf(code, cls, tag).find((b) => visibleText(b).includes(label))
}

/** `<el-button>` 块的可见文案（剥掉内层图标标签后折叠空白） */
function buttonBlocks(code: string): string[] {
  return [...code.matchAll(/<el-button\b[^>]*>([\s\S]*?)<\/el-button>/g)].map((m) => m[1])
}
function buttonText(block: string): string {
  return visibleText(block)
}

/** 某文件从 EP 具名 import 的名字清单；没有该语句返回 null（空判据的反面教材） */
function epNamedImports(code: string): string[] | null {
  const all = [...code.matchAll(/import\s*\{([^}]*)\}\s*from\s*'@element-plus\/icons-vue'/g)]
  if (!all.length) return null
  return all.flatMap((m) => m[1].split(',').map((s) => s.trim()).filter(Boolean))
}

/**
 * 某文件 `<style>` 区的**规则**文本（CSS 注释剥掉）。判「有没有这条规则」时必须用它：
 * 指路注释里提到某个选择器名或色值，会让裸字符串判据自己咬自己。
 */
function styleOf(rel: string): string {
  return (read(rel).match(/<style[\s\S]*?<\/style>/g)?.join('\n') ?? '').replace(
    /\/\*[\s\S]*?\*\//g,
    '',
  )
}

/**
 * 取一条 CSS 规则里 `color: var(--text…)` 的**强弱序号**（序号越小对比越高）：
 * `design-tokens.css:63` light 实测 `--text` slate-800 > `--text-2` slate-500 > `--text-3`
 * slate-400，`:107` night 同序；无后缀的 `--text` 记 1。没有该形状的声明返回 null——
 * 硬编码色值不算走 token。判据要的是**关系**而不是某个字面值（Task 3 评审 M-2 同源：
 * 钉死 `--text-3` 会让「按 2026-11-29 教训把它提到 --text-2」这个正确下一步红在错误的理由上）。
 */
function textTier(rule: string): number | null {
  const m = /(?<![-\w])color:\s*var\(--text(?:-(\d+))?\)/.exec(rule)
  if (!m) return null
  return m[1] ? Number(m[1]) : 1
}

const BATCH = '../../src/pages/data/components/BatchDataTab.vue'
const TOOLBAR = '../../src/pages/data/components/FileListToolbar.vue'
const FILETABLE = '../../src/pages/data/components/FileListTable.vue'
const BANNER = '../../src/pages/data/components/browser/ActiveFileBanner.vue'
const DIRCARD = '../../src/pages/data/components/UnregisteredDirCard.vue'
const CORRS = '../../src/pages/data/components/correlation/FileCorrelationSection.vue'
const ACTIONS = '../../src/pages/data/components/export/ExportActions.vue'
const EMPTY = '../../src/pages/data/components/export/ExportEmptyState.vue'
const GAGE = '../../src/pages/data/GageSummary.vue'
const BUYOFF = '../../src/pages/data/BuyoffForm.vue'
const CHARTCFG = '../../src/pages/data/ExportChartConfig.vue'
const EXPORTTAB = '../../src/pages/data/ExportToolsTab.vue'
const CONFIGPANEL = '../../src/pages/analysis/components/ChartConfigPanel.vue'
const RANGE = '../../src/pages/analysis/components/RangeComparisonTable.vue'
const SITE = '../../src/pages/analysis/components/SiteStatsTable.vue'
const QQ = '../../src/pages/analysis/components/QQPlotStatsTable.vue'
const BOX = '../../src/pages/analysis/components/distribution/BoxPlotStatsTable.vue'
const DMGT = '../../src/pages/data/DataManagement.vue'
const EXPORTS_SPEC = '../../e2e/exports/exports.spec.ts'

/** 把中文文案安全地拼进 RegExp（本批 label 只有空格，但闸不该赌调用方不写 `(`）。 */
function reEscape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

const TARGETS = [BATCH, TOOLBAR, FILETABLE, BANNER, DIRCARD, CORRS, ACTIONS, EMPTY, GAGE, BUYOFF,
  CHARTCFG, EXPORTTAB, CONFIGPANEL, RANGE, SITE, QQ, BOX, DMGT] as const

/** 卡头/区块标题站点：块正文含 label ⇒ 块内必须有该图标（第 5 列是块标签名，默认 div） */
const HEAD_SITES: ReadonlyArray<readonly [string, string, string, string, string?]> = [
  [BATCH, 'section-label', 'SFTP 下载目录（未导入）', 'Folder'],
  [BATCH, 'section-label', '已导入批次', 'Box'],
  [TOOLBAR, 'section-title', '文件列表', 'List', 'span'],
  [CORRS, 'card-title-group', '文件相关性对比', 'Folder'],
  [GAGE, 'tab-title-group', 'Gage Summary 生成', 'Histogram'],
  [GAGE, 'card-title-group', 'Site 槽位分配', 'Connection'],
  [GAGE, 'card-title-group', '已分配摘要', 'List'],
  [BUYOFF, 'tab-title-group', 'Buyoff Form 生成', 'Memo'],
  [BUYOFF, 'card-title-group', '角色分配', 'Stamp'],
  [BUYOFF, 'card-title-group', '测试项分析', 'Histogram'],
  [CHARTCFG, 'panel-header', '图表配置', 'Setting'],
  [EXPORTTAB, 'card-title-group', '批量导出参数分布图', 'Histogram'],
  [CONFIGPANEL, 'config-header', '图表显示', 'Setting'],
  [RANGE, 'table-header', '范围对比', 'Histogram'],
  [SITE, 'table-header', 'Site统计', 'Position'],
  [QQ, 'table-header', 'QQ图统计', 'TrendCharts'],
  [BOX, 'table-header', '箱线图统计', 'Histogram'],
]

/** 纯图标位站点（块内没有正文，只有那颗图标）：块存在且块内是该图标 */
const ICON_ONLY_SITES: ReadonlyArray<readonly [string, string, string, string?]> = [
  [FILETABLE, 'file-icon', 'Document', 'span'],
  [BANNER, 'banner-icon', 'Document', 'span'],
  [EMPTY, 'empty-icon', 'Download', 'div'],
]

describe('data / analysis 域 UI 出口零假字形', () => {
  for (const rel of TARGETS) {
    it(`${rel.split('/').pop()} 剥掉注释与 style 后不含任何假字形`, () => {
      const stripped = uiCodeOf(read(rel))
      const hit = BAD_GLYPH.exec(stripped)
      expect(hit, `${rel} 仍留着 ${hit?.[0]}（index ${hit?.index}）`).toBeNull()
    })
  }

  it('字形匹配器本身有牙：● ◆ ▶ ▾ ⠿ ⤢ VS16 一个都漏不掉', () => {
    // 这条钉的是判据工具，不是产品码。Task 2/3 的教训：range 写窄时整族判据静默空跑。
    for (const glyph of ['\u{1F4CA}', '\u25CF', '\u25C6', '\u25B6', '\u25BE', '\u28BF', '\u2922', '\u26A0', '\uFE0F']) {
      expect(BAD_GLYPH.test(glyph), `${glyph} 应被判成假字形`).toBe(true)
    }
  })

  it('箭头段的处置是刻意的：装饰箭头照禁（U+25A0–25FF），排版箭头 → 走豁免（主控裁定）', () => {
    // 主控裁定（2026-11-30 批 fix round 1）：**`U+2190–U+21FF` 的豁免留在本域禁则之外**，
    // Task 10 的禁则也已经把该段拿掉（plan 已同步）。理由——本域该段唯一命中是
    // `GageSummary.vue:9` 的说明文字「每个槽位对应其工位编号（S1→Site 1 … S8→Site 8）」，
    // 那是 Global Constraint 3 不许动的正文排版符号，不是图标位。而**装饰**箭头本来就落在
    // `U+25A0–U+25FF`（`◀ ▶ ● ◆`），照旧在禁则里，豁免没有给它们开口子。
    //
    // 这里**不再断言产品文案**（旧版有一条 `toContain('S1→Site 1')`）：拿一句说明文字给码位区间
    // 当证据，等于把字形闸钉在一次与图标无关的文案改动上——本轮实测过，只把「S1→Site 1」改成
    // 「S1 → Site 1」，整条闸就为「文案变了」而不是「留着假字形」而红（同族坑：
    // `iconComponents.spec.ts:245` 为 ⤢/⤡ 埋的哨兵，Task 9 评审已点名）。要改这个取舍，
    // 改上面 BAD_GLYPH 的 range，别改文案。
    expect(BAD_GLYPH.test('\u2922'), '⤢ U+2922 必须在禁则内（Task 9 的目标字形）').toBe(true)
    expect(BAD_GLYPH.test('\u2921'), '⤡ U+2921 必须在禁则内（Task 9 的目标字形）').toBe(true)
    expect(BAD_GLYPH.test('\u25C0'), '◀ 装饰箭头必须留在禁则内').toBe(true)
    expect(BAD_GLYPH.test('\u25B6'), '▶ 装饰箭头必须留在禁则内').toBe(true)
    expect(BAD_GLYPH.test('\u2192'), '→ 排版箭头按主控裁定豁免（本域只有说明文字）').toBe(false)
  })
})

describe('卡头与区块标题：图标位与正文按站点配对（不是「文件里出现过」）', () => {
  for (const [rel, cls, label, icon, tag] of HEAD_SITES) {
    it(`${rel.split('/').pop()}「${label}」块内是 <${icon} /> 出口`, () => {
      const code = uiCodeOf(read(rel))
      const block = blockByLabel(code, cls, label, tag ?? 'div')
      expect(block, `${rel} 找不到含「${label}」的 .${cls} 块（站点被删或改了类名）`).toBeDefined()
      expect(iconForm(icon).test(block!), `${rel} 的「${label}」块里没有 <${icon} /> 图标位`).toBe(true)
    })
  }

  it('同名 class 的多站点不得互相顶替（GageSummary 两张卡、BuyoffForm 三张卡各自有）', () => {
    // 单条 toBeGreaterThan(0) 的洞：一处站点满足即可（Task 3 评审 M-5 同源）。
    const gage = uiCodeOf(read(GAGE))
    const groups = blocksOf(gage, 'card-title-group')
    expect(groups.length, 'GageSummary 的 card-title-group 应当还有两张卡').toBe(2)
    expect(blockByLabel(gage, 'card-title-group', 'Site 槽位分配')!.includes('Connection')).toBe(true)
    expect(blockByLabel(gage, 'card-title-group', '已分配摘要')!.includes('Connection')).toBe(false)
    const buyoff = uiCodeOf(read(BUYOFF))
    expect(blocksOf(buyoff, 'card-title-group').length).toBe(2)
    expect(blockByLabel(buyoff, 'card-title-group', '测试项分析')!.includes('Stamp')).toBe(false)
  })

  it('Site 统计两支不撞车：analysis 的 Site统计 与 dashboard 的 Site 良率同为 Position', () => {
    // Global Constraint 5：一个概念一个字形。实测修正推翻的「自制 Site3D」不得复活。
    const code = uiCodeOf(read(SITE))
    expect(epNamedImports(code), 'SiteStatsTable 缺 EP 具名 import').toContain('Position')
    expect(iconForm('Iphone').test(code), 'Site统计 退回了 Iphone（原分析的错误映射）').toBe(false)
    expect(iconForm('Site3D').test(code), 'Site统计 引用了未建立的自制 Site3D').toBe(false)
  })
})

describe('纯图标位站点：图标接上了，不是只删字符', () => {
  for (const [rel, cls, icon, tag] of ICON_ONLY_SITES) {
    it(`${rel.split('/').pop()} .${cls} 是 <${icon} /> 出口`, () => {
      const code = uiCodeOf(read(rel))
      const blocks = blocksOf(code, cls, tag ?? 'div')
      expect(blocks.length, `${rel} 找不到 .${cls} 块（图标位被整块删掉了）`).toBeGreaterThan(0)
      expect(iconForm(icon).test(blocks[0]), `${rel} 的 .${cls} 里没有 <${icon} />`).toBe(true)
      // 装饰位不得进可访问名：aria-hidden 挂在宿主起始标签或内层 el-icon 上都算，
      // 两处都没有就是漏标（拼接后判形，别只查块内——块内查不到起始标签的属性）。
      const open = new RegExp(`<${tag ?? 'div'}\\s[^>]*class="[^"]*${cls}[^"]*"[^>]*>`).exec(code)
      expect((open?.[0] ?? '') + blocks[0], `${rel} 的 .${cls} 图标位没有 aria-hidden`).toMatch(
        /aria-hidden="true"/,
      )
    })
  }

  it('文件行图标与当前文件横幅图标同字形（Document 一处概念）', () => {
    expect(epNamedImports(uiCodeOf(read(FILETABLE)))).toContain('Document')
    expect(epNamedImports(uiCodeOf(read(BANNER)))).toContain('Document')
  })
})

describe('批量动作按钮：加图标不删文字（Global Constraint 4）', () => {
  it('ExportActions 两颗 → Histogram / Film，文案逐字保留', () => {
    const code = uiCodeOf(read(ACTIONS))
    const buttons = buttonBlocks(code)
    const xlsx = buttons.find((b) => buttonText(b).includes('批量导出 Excel'))
    const pptx = buttons.find((b) => buttonText(b).includes('批量导出 PPT'))
    expect(xlsx, '「批量导出 Excel」那颗按钮不见了').toBeDefined()
    expect(pptx, '「批量导出 PPT」那颗按钮不见了').toBeDefined()
    expect(buttonText(xlsx!), '删图标时把文字一起删了（CTA 不得只留图标）').toBe('批量导出 Excel')
    expect(buttonText(pptx!), '删图标时把文字一起删了（CTA 不得只留图标）').toBe('批量导出 PPT')
    expect(iconForm('Histogram').test(xlsx!)).toBe(true)
    expect(iconForm('Film').test(pptx!)).toBe(true)
    expect(iconForm('Film').test(xlsx!), 'Film 装到了 Excel 那颗上').toBe(false)
  })

  it('GageSummary 生成按钮：Download + 文案原样', () => {
    const code = uiCodeOf(read(GAGE))
    const btn = buttonBlocks(code).find((b) => buttonText(b).includes('生成 Gage Summary'))
    expect(btn, '「生成 Gage Summary」按钮被改名或删掉了').toBeDefined()
    expect(buttonText(btn!)).toBe('生成 Gage Summary')
    expect(iconForm('Download').test(btn!)).toBe(true)
  })

  it('BuyoffForm 两颗：Search / Download + 文案原样（:124/:132 留文字）', () => {
    const code = uiCodeOf(read(BUYOFF))
    const buttons = buttonBlocks(code)
    for (const [label, icon] of [['分析共同测试项', 'Search'], ['生成 Buyoff Form', 'Download']] as const) {
      const btn = buttons.find((b) => buttonText(b).includes(label))
      expect(btn, `「${label}」按钮被改名或删掉了`).toBeDefined()
      expect(buttonText(btn!), `「${label}」只剩图标了`).toBe(label)
      expect(iconForm(icon).test(btn!)).toBe(true)
    }
    // 反向：Search/Download 不得串到对方那颗上（两颗同屏，错位不会被「文件里有」发现）
    const analyze = buttons.find((b) => buttonText(b).includes('分析共同测试项'))!
    expect(iconForm('Download').test(analyze)).toBe(false)
  })

  it('BatchDataTab「删除批次」是 D 档：文字与 Delete 都不动', () => {
    const code = uiCodeOf(read(BATCH))
    const btn = buttonBlocks(code).find((b) => buttonText(b).includes('删除批次'))
    expect(btn, '破坏性确认位「删除批次」被改动').toBeDefined()
    expect(buttonText(btn!)).toBe('删除批次')
    expect(iconForm('Delete').test(btn!)).toBe(true)
  })
})

describe('批次分组与目录卡的动态名站点', () => {
  it('已导入批次的每张组卡头部也是 Box（与区标题同字形）', () => {
    const code = uiCodeOf(read(BATCH))
    const names = blocksOf(code, 'batch-name', 'span')
    expect(names.length, 'BatchDataTab 的 .batch-name 站点数变了').toBe(1)
    expect(iconForm('Box').test(names[0])).toBe(true)
  })

  it('未导入目录卡用 Folder，不吃 Box（两个概念两套字形）', () => {
    const code = uiCodeOf(read(DIRCARD))
    const names = blocksOf(code, 'batch-name', 'span')
    expect(names.length).toBe(1)
    expect(iconForm('Folder').test(names[0])).toBe(true)
    expect(iconForm('Box').test(names[0]), '目录卡误用了批次图标 Box').toBe(false)
  })
})

describe('图标按名 import，不写空判据', () => {
  const REQUIRED: Record<string, string[]> = {
    [BATCH]: ['Folder', 'Box'],
    [TOOLBAR]: ['List'],
    [FILETABLE]: ['Document'],
    [BANNER]: ['Document'],
    [DIRCARD]: ['Folder'],
    [CORRS]: ['Folder'],
    [ACTIONS]: ['Histogram', 'Film'],
    [EMPTY]: ['Download'],
    [GAGE]: ['Histogram', 'Connection', 'List', 'Download'],
    [BUYOFF]: ['Memo', 'Stamp', 'Histogram', 'Search', 'Download'],
    [CHARTCFG]: ['Setting'],
    [EXPORTTAB]: ['Histogram'],
    [CONFIGPANEL]: ['Setting'],
    [RANGE]: ['Histogram'],
    [SITE]: ['Position'],
    [QQ]: ['TrendCharts'],
    [BOX]: ['Histogram'],
    [DMGT]: ['List', 'Box', 'Search', 'Download', 'Folder', 'Histogram', 'Memo'],
  }
  for (const [rel, icons] of Object.entries(REQUIRED)) {
    it(`${rel.split('/').pop()} 具名 import 了 ${icons.join('/')}`, () => {
      const names = epNamedImports(uiCodeOf(read(rel)))
      expect(names, `${rel} 没有任何 @element-plus/icons-vue 具名 import`).not.toBeNull()
      for (const icon of icons) expect(names!, `${rel} 没 import ${icon}`).toContain(icon)
    })
  }
})

/**
 * Task 5：DataManagement 的七个页签。这里是**自定义 `<button role="tab">` + v-for**，
 * 不是 `el-tab-pane`，所以走 Sidebar 范式（Global Constraint 4 的导航/页签那一支）：
 * 数组里存 `icon: Component`，渲染点 `<component :is="tab.icon" />`。
 *
 * **与 `settingsIconGate.spec.ts:55`「间接引用不放过」的口径差异（刻意，附理由）**：
 * 那份闸钉的是 `el-tab-pane` 的逐 pane `<template #label>`——每块自己那份必须写着图标名。
 * 本页签是 v-for 出来的，渲染点只可能有一处间接引用；配对责任因此落在**数组条目**上，
 * 下面 `TABS` 那条按 key 逐个钉 `label` + `icon`，错位照样红（七个 key 七条独立判据，
 * 不是 `toBeGreaterThan(0)`）。渲染点则单独钉形状。
 */
const TABS: ReadonlyArray<readonly [string, string, string]> = [
  ['files', '文件列表', 'List'],
  ['batch', '组合管理', 'Box'],
  ['view', '查看数据', 'Search'],
  ['export', '导出工具', 'Download'],
  ['compare', '文件对比', 'Folder'],
  ['gage', 'Gage Summary', 'Histogram'],
  ['buyoff', 'Buyoff Form', 'Memo'],
]

describe('DataManagement 页签：icon 进数组，渲染点走 <component :is>', () => {
  const code = () => uiCodeOf(read(DMGT))

  for (const [key, label, icon] of TABS) {
    it(`tabs 里 ${key} 这一条是 label='${label}' + icon=${icon}`, () => {
      const entry = new RegExp(
        `\\{\\s*key:\\s*'${key}',\\s*label:\\s*'${label}',\\s*icon:\\s*${icon}\\s*\\}`,
      )
      expect(entry.test(code()), `「${label}」页签的 icon 不是 ${icon}（或条目形状被改）`).toBe(true)
    })
  }

  it('七条页签定义齐全且没有 emoji 字符串（少一条就是整块被删，不是被改造）', () => {
    const defs = [...code().matchAll(/\{\s*key:\s*'(\w+)',\s*label:\s*'([^']*)',\s*icon:\s*([^,}]+)[^}]*\}/g)]
    expect(defs.map((m) => m[1])).toEqual(TABS.map((t) => t[0]))
    for (const m of defs) {
      expect(BAD_GLYPH.test(m[2]), `页签 ${m[1]} 的 label 里还挂着假字形 ${m[2]}`).toBe(false)
      expect(m[3].trim()).toMatch(/^[A-Z][A-Za-z]+$/)
    }
  })

  it('渲染点是 <component :is="tab.icon">，不再有 {{ tab.icon }} 插值', () => {
    const c = code()
    expect(c, '渲染点仍把 tab.icon 当文本插值输出').not.toContain('{{ tab.icon }}')
    const btn = /<button\b[\s\S]*?role="tab"[\s\S]*?<\/button>/.exec(c)
    expect(btn, '找不到 role="tab" 那颗页签按钮').not.toBeNull()
    expect(btn![0]).toMatch(/<component\b[^>]*:is="tab\.icon"/)
  })

  it('图标位吃 aria-hidden，页签可访问名只剩中文正文', () => {
    const btn = /<button\b[\s\S]*?role="tab"[\s\S]*?<\/button>/.exec(code())![0]
    const slot = /<el-icon\b[^>]*>[\s\S]*?<\/el-icon>/.exec(btn)
    expect(slot, '页签图标位不再是 el-icon 出口').not.toBeNull()
    expect(slot![0]).toMatch(/aria-hidden="true"/)
    expect(btn).toMatch(/class="tab-label"[^>]*>\{\{ tab\.label \}\}/)
  })

  /**
   * 计划 Global Constraint 4 / Task 5 Step 1 的导航/页签形状锚在 `Sidebar.vue:37–64`，那里写着
   * `:aria-label="item.label"`（`:42`）。**本页签刻意不写它**，理由不是漏了，是写了会退化：
   * Sidebar 非写不可，是因为折叠态的 `.menu-label` 走 `v-show`，`display:none` 把正文移出无障碍树；
   * 这里 `.tab-label` 无条件渲染，正文自己就是可访问名，而 Chromium 实测 name 里还挂着计数。
   *
   * 性质本身用真 Chromium 验过（fix round 1 探针 `~/.sdd-probe/accname3.mjs`，逐标签复刻 :6–18）：
   *   aria-hidden 图标 + `文件列表` + `12`  →  `getByRole('tab',{name:'文件列表 12',exact:true})` = 1
   *   同结构去掉 aria-hidden 且图标带 title/aria-label → name 变 `List 组合管理 3`（图标名漏进来了）
   *   同结构但保留 aria-hidden → name 恰为 `查看数据`（同一个具名 svg，不再泄漏）
   * 所以补一条裸 `:aria-label="tab.label"` 会把计数从可访问名里挤掉。下面每一条钉的是**这个性质**，
   * 不是复述这段注释：正文被藏 / 名字被覆盖 / 计数被静音 / 生成内容掺字，任一种都会红。
   */
  it('页签不补 aria-label：可访问名由常驻正文 + 计数合成，且没有第二个命名来源', () => {
    const c = code()
    const btn = /<button\b[\s\S]*?role="tab"[\s\S]*?<\/button>/.exec(c)
    expect(btn, '找不到 role="tab" 那颗页签按钮').not.toBeNull()
    const open = /<button\b[^>]*role="tab"[^>]*>/.exec(c)![0]
    // ① 宿主上不得出现抢名的属性：aria-label/aria-labelledby 会整条顶掉「正文 + 计数」
    expect(open, '页签按钮被加了 aria-label/aria-labelledby —— .tab-badge 的计数会从可访问名里掉出去')
      .not.toMatch(/aria-(?:label|labelledby|describedby)|\btitle=|\balt=/)
    // ② 按钮内部也不得出现第二个命名来源（图标位一旦具名就会掺进 name，见上面第三行实测）
    expect(btn![0], '页签内部出现了 alt=/aria-label=/<title> —— 图标名会漏进可访问名')
      .not.toMatch(/\b(?:alt|title|aria-label|aria-labelledby)=|<title>/)
    // ③ 正文必须无条件渲染：`.tab-label` 一旦被 v-if/v-show 藏起来，name 就没人承担了
    //    （那才是 Sidebar 需要 aria-label 的形状，届时这条判据必须连裁定一起改）
    const labelTag = /<span\b[^>]*class="tab-label"[^>]*>/.exec(btn![0])
    expect(labelTag, '页签正文站点 .tab-label 不在了（可访问名没有来源）').not.toBeNull()
    expect(labelTag![0], '.tab-label 被 v-if/v-show 条件化 → 可访问名不再由常驻正文承担')
      .not.toMatch(/\bv-(?:if|show)\b/)
    expect(btn![0]).toMatch(/class="tab-label"[^>]*>\{\{\s*tab\.label\s*\}\}<\/span>/)
    // ④ 计数仍是无障碍可见的正文：name 里那个「12」就是它，静音它等于悄悄改掉裁定
    const badges = [...btn![0].matchAll(/<span\b[^>]*class="tab-badge"[^>]*>/g)]
    expect(badges.length, '页签计数站点 .tab-badge 不在了').toBeGreaterThan(0)
    for (const m of badges) {
      expect(m[0], '.tab-badge 被 aria-hidden → 「文件列表 12」退化成「文件列表」').not.toMatch(/aria-hidden/)
    }
    // ⑤ Chromium 会把 ::before/::after 的生成内容折进 name —— 这条性质不许靠 CSS 造字维持
    expect(styleOf(DMGT), '.tab-btn 族用 content: 造字会掺进可访问名').not.toMatch(
      /\.tab-(?:btn|label|badge)[^{\n]*::(?:before|after)/,
    )
  })

  it('七支图标全部具名 import，不走全局注册', () => {
    const names = epNamedImports(code())
    expect(names, 'DataManagement 没有任何 @element-plus/icons-vue 具名 import').not.toBeNull()
    for (const [, , icon] of TABS) expect(names!, `没 import ${icon}`).toContain(icon)
  })

  it('页签间距不新抄一份（全站唯一出口在 utilities.css:275）', () => {
    // lessons R4「同一份信息写两处必然漂」：Task 3 已把这条上提，这里再加 scoped 副本就是回退。
    // 判据剥掉 CSS 注释再查**规则**，不查裸字符串——指路注释里提到那个选择器名是合法的
    // （本轮实测 RED 撞出来的：注释里写了 `.el-tabs__item .el-icon` 就自己判红）。
    const style = styleOf(DMGT)
    expect(style).not.toMatch(/\.el-tabs__item\s+\.el-icon\s*\{/)
    expect(style).not.toMatch(/\.tab-icon\s*\{[^}]*margin-right/)
    expect(read('../../src/styles/utilities.css')).toMatch(/\.el-tabs__item\s+\.el-icon\s*\{[^}]*margin-right:\s*6px/)
  })

  it('页签图标位不比 --text-2 弱，激活态仍吃 --brand', () => {
    // 双主题（Global Constraint 6）：emoji 是位图不吃色，换成 currentColor 后
    // .tab-btn 的 --text-3 会直接把图标拖到 2.54:1（Task 3 同源坑，实测过）。
    const style = styleOf(DMGT)
    const iconRule = /\.tab-icon\s*\{([^}]*)\}/.exec(style)?.[1] ?? ''
    expect(iconRule, '.tab-icon 规则不在了').not.toBe('')
    const tier = textTier(iconRule)
    expect(tier, '.tab-icon 没有走 var(--text*) 语义色').not.toBeNull()
    expect(tier!, '.tab-icon 弱于 --text-2').toBeLessThanOrEqual(2)
    expect(style, '激活态页签图标丢了 --brand（会跟正文脱节）').toMatch(
      /\.tab-btn\.active\s+\.tab-icon\s*\{[^}]*var\(--brand\)/,
    )
    expect(iconRule).not.toMatch(/#[0-9a-fA-F]{3,8}/)
  })
})

describe('双主题红线', () => {
  it('本批文件不引入硬编码色值（图标一律吃 currentColor）', () => {
    for (const rel of TARGETS) {
      const style = styleOf(rel)
      const added = style.match(/color:\s*#[0-9a-fA-F]{3,8}/g) ?? []
      expect(added, `${rel} 的 style 里出现硬编码 color: ${added.join(', ')}`).toEqual([])
    }
  })
})

describe('e2e 断言不再按假字形取名（Global Constraint 2 同批改）', () => {
  for (const rel of ['../../e2e/data/data.spec.ts', '../../e2e/exports/exports.spec.ts',
    '../../e2e/data/combine.spec.ts', '../../e2e/data/combination-final-fixes.spec.ts']) {
    it(`${rel.split('/').pop()} 剥注释后不含假字形`, () => {
      const stripped = uiCodeOf(read(rel))
      const hit = BAD_GLYPH.exec(stripped)
      expect(hit, `${rel} 的选择器里还挂着 ${hit?.[0]}（emoji 前缀进断言 = 改名即假绿）`).toBeNull()
    })
  }

  it('按钮锚点仍是「原文案进 name」的具名形状，放宽成正则或 .first() 就红', () => {
    // 本条是「本批零 e2e 改动」这个决定唯一的守门人，所以它必须真能测出放宽（Task 3 评审 I-1
    // 同源，定稿形状见 `dashboardIconGate.spec.ts:432`）。旧写法 `src.toContain('批量导出 Excel')`
    // **测不出删除**：那五个字同时出现在 :386 的 test 标题和 :452 的注释里，本轮把 :364/:464
    // 两处真锚点整个换成宽松匹配 `/Excel/`，旧判据照样 86 passed（report §Fix 轮 1 有实录）。
    // 修法同 Task 3：钉**断言形状**（`getByRole('button', { name: /文案/` 那种具名取值），
    // 不钉那串字。注释先剥掉——被注释掉的那行不是活守卫。
    const src = uiCodeOf(read(EXPORTS_SPEC))
    for (const label of ['批量导出 Excel', '批量导出 PPT', '分析共同测试项', '生成 Buyoff Form',
      '生成 Gage Summary']) {
      expect(src,
        `exports.spec.ts 里再没有把「${label}」整串当 name 字面量用的 getByRole 断言（放宽=放行改名）`)
        .toMatch(new RegExp(`getByRole\\(\\s*'button',\\s*\\{\\s*name:\\s*/${reEscape(label)}/`))
    }
    // 卡头那颗走 getByText：同样要求「整串文案是取值参数」，不是「文件里提过这个词」
    expect(src, '「批量导出参数分布图」不再以 getByText 字面量形态被点名')
      .toMatch(/getByText\(\s*'批量导出参数分布图'/)
    // 反向：不许用 `.first()` 绕开按名取元素（本文件历史上 getByRole().first() 零命中）
    expect(src, '出现 getByRole(...).first() —— 用位次代替文案，改名即假绿')
      .not.toMatch(/getByRole\([^)]*\)\.first\(\)/)
  })
})
