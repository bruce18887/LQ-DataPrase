/**
 * T2：settings 域图标化的静态绊线（计划 2026-11-30 Task 2）。
 *
 * 层选 T2 而不是 T1/jsdom：判据全是「源码里那串 emoji 还在不在、那个出口开没开」，
 * `fs` + 正则读文件就能钉死（testing-gates §2；同族先例 `iconComponents.spec.ts`、
 * `adminUserFormWiring.spec.ts`）。真实渲染与页签可访问名由 `e2e/settings/*` 在 T3 兜。
 *
 * **为什么页签要单独钉形状**：`el-tab-pane` 的 `label` 是**字符串属性**，塞不进组件
 * （实测补充第 1 行）。只扫「文件里没 emoji」是不够的——把 `label="📊 显示设置"` 改成
 * `label="显示设置"`（纯删字符）同样过字形闸，但视觉上少了图标、且与本仓
 * 「导航/页签 → `<component :is>` + `el-icon`」的范式（`Sidebar.vue:37-64`）分叉。
 * 所以下面既扫字形、也钉 `#label` 插槽 + 图标名 + 同文案这三件事。
 *
 * **`TARGETS` 是刻意收窄的清单**（ruling P6）：Task 10 会把这份数组换成全站 walk，
 * 判据本身不改。别在这里加豁免——豁免的归宿是 Task 10 的剥离规则，不是本文件。
 *
 * 跑：`cd frontend && npx vitest run test/unit/settingsIconGate.spec.ts`
 */
import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (rel: string) => {
  const url = new URL(rel, import.meta.url)
  if (!existsSync(url)) throw new Error(`缺少文件 ${rel}`)
  return readFileSync(url, 'utf8')
}

/** 与 `iconComponents.spec.ts` 同一口径：注释与 `<style>` 区不是 UI 出口（实测补充第 5 行）。 */
function uiCodeOf(text: string): string {
  return text
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<style[\s\S]*?<\/style>/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^\s*|[^:])\/\/[^\n]*/g, '$1')
}

/**
 * 假字形匹配器：一律**裸码位 + 整段 range**，不列带 VS16 的组合序列。
 *
 * `⚠️` = U+26A0 + U+FE0F、`⏱️` = U+23F1 + U+FE0F。只列带变体选择器的写法，
 * 模板里漏掉 VS16 的裸 `⚠`/`⏱` 就正好放过（Task 1 评审同源教训）。三角块同理：
 * `▴▾` 是 U+25B4/25BE 而 `▲▼` 是 U+25B2/25BC，所以整段 U+25B0–U+25BF 一起禁。
 * `⇒ → ›` 等排版箭头不在此列——它们是文档/注释里的排版符号，不是图标位。
 */
const BAD_GLYPH =
  /[\u{1F000}-\u{1FAFF}\u{2300}-\u{23FF}\u{25B0}-\u{25BF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{2B00}-\u{2BFF}\u{2139}\u{FE0F}]/u

/**
 * 图标位的两种同等合规写法（Global Constraint 4 的导航/页签范式 + Task 2 brief Step 3）：
 * 字面标签 `<DataBoard />`，或动态 `<component :is="DataBoard" />`。闸只钉「图标名出现在
 * 这个插槽/标题自己身上」这一件事，不钉标签形态——本仓动态写法实测只有带冒号的一种
 * （`grep -rn '<component is=' frontend/src` 零命中；带冒号的见 `Sidebar.vue:47`、
 * `Topbar.vue:9`、`UserKpiChips.vue:28`），所以不额外放行无冒号形态。
 *
 * **但 `:is` 的表达式必须直接写着图标名**：`:is="tab.icon"` 这种间接引用不放过，否则七个
 * 页签会同时绿灯、下面的配对断言再也查不出错位（见「按页签配对」那条）。
 */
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

/** 剥掉标签后折叠空白 = 该片段实际朗读出来的文案 */
function visibleText(fragment: string): string {
  return fragment.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
}

const PAGE = '../../src/pages/settings/SettingsPage.vue'
const PATHS = '../../src/pages/settings/components/SystemPathsSettings.vue'
const TPL = '../../src/pages/settings/components/ExportTemplateSettings.vue'
const EXP_TO = '../../src/pages/settings/components/ExportTimeoutSettings.vue'
const SFTP_TO = '../../src/pages/settings/components/SftpTimeoutSettings.vue'

/** Task 10 换成全站 walk 的数组（见文件头注）。 */
const TARGETS = [PAGE, PATHS, TPL, EXP_TO, SFTP_TO]

describe('settings 域 UI 出口零假字形', () => {
  it.each(TARGETS)('%s 剥掉注释后不再含 emoji / 几何字形 / 变体选择器', (rel) => {
    const code = uiCodeOf(read(rel))
    const hit = code.match(BAD_GLYPH)
    expect(hit, `${rel} 仍留着 ${hit?.[0]}`).toBeNull()
  })
})

/**
 * 页签映射 = 计划字形映射总表第 114 行（📊📋📐📄🔌🔗📁 →
 * DataBoard / List / CpkGauge(自制) / Document / Connection / Link / Folder）。
 * 文案列是**去掉 emoji 前缀后的原 label 正文**，与 e2e `getByRole('tab',{name})` 同口径。
 */
const TABS: [string, string, string][] = [
  ['display', '显示设置', 'DataBoard'],
  ['table', '表格设置', 'List'],
  ['cpk', 'CPK 阈值', 'CpkGauge'],
  ['export', '导出模板', 'Document'],
  ['sftp', 'SFTP 设置', 'Connection'],
  ['connection', '连接', 'Link'],
  ['paths', '存储路径', 'Folder'],
]

describe('SettingsPage 七个页签走 <template #label> + el-icon', () => {
  const code = uiCodeOf(read(PAGE))
  const panes = [...code.matchAll(/<el-tab-pane\b([^>]*)>([\s\S]*?)<\/el-tab-pane>/g)]

  it('页签数量恰好 7（少了就说明有 pane 被整块删掉，不是被改造）', () => {
    expect(panes.length).toBe(7)
  })

  it.each(TABS)('%s：字符串 label 属性已摘除，图标与同文案走 #label 插槽', (name, label, icon) => {
    const pane = tabPaneOf(code, name)
    expect(pane, `缺 name="${name}" 的 el-tab-pane`).toBeTruthy()
    expect(pane![1], `name="${name}" 仍是 label="…" 字符串属性（装不下组件）`).not.toMatch(
      /\blabel\s*=/,
    )
    const body = labelSlotOf(code, name)
    expect(body, `name="${name}" 缺 <template #label> 插槽`).toBeTruthy()
    // 图标位必须 aria-hidden：可访问名只由正文承担，否则 e2e 的按名断言跟着变形
    expect(body, `name="${name}" 的图标不是带 aria-hidden 的 <el-icon>`).toMatch(
      /<el-icon[^>]*aria-hidden="true"[^>]*>/,
    )
    expect(
      body!,
      `name="${name}" 的图标应为 <${icon} /> 或 <component :is="${icon}" />（映射总表第 114 行）`,
    ).toMatch(iconForm(icon))
    expect(visibleText(body!), `name="${name}" 的可见文案要与原 label 同口径`).toBe(label)
  })

  /**
   * 配对性质（不是「文件里出现过这个图标名就算过」）：每个页签的插槽体只许含**自己那一格**
   * 的图标名，别的页签的图标名一颗都不许出现。cpk 页签渲染成 `DataBoard` 这种错位，在字形闸、
   * 文案闸、结构闸上都看不出来，只有这条 i≠j 拦得住。
   *
   * 这条同时是 `iconForm` 的 leash：一旦有人为了让 `<component :is="tab.icon" />` 过闸而把
   * 匹配放宽成「`:is=` 随便指哪个组件」，i≠j 立刻全线红——放宽的前提是图标名仍写在**自己**
   * 那一格里，这是本闸不肯让的最后一寸。
   */
  it('图标名按页签一一配对（错位的图标不得出现在别人的插槽体里）', () => {
    const bodies = TABS.map(([name]) => labelSlotOf(code, name))
    expect(
      bodies.every(Boolean),
      '有页签取不到 #label 插槽体（结构变了，这条要跟着改，别让它空跑）',
    ).toBe(true)
    for (let i = 0; i < TABS.length; i += 1) {
      for (let j = 0; j < TABS.length; j += 1) {
        if (i === j) continue
        expect(
          bodies[i]!,
          `name="${TABS[i][0]}" 的插槽体里出现了别页的图标 ${TABS[j][2]}——图标与文案的配对错位`,
        ).not.toMatch(iconForm(TABS[j][2]))
      }
    }
  })
})

describe('图标按名 import，不写空判据', () => {
  const src = read(PAGE)
  const named = /import\s*\{([^}]*)\}\s*from\s*'@element-plus\/icons-vue'/s.exec(src)

  it.each(['DataBoard', 'List', 'Document', 'Connection', 'Link', 'Folder', 'RefreshLeft'])(
    'SettingsPage 具名 import 了 %s',
    (icon) => {
      expect(named, 'SettingsPage 没有 @element-plus/icons-vue 的具名 import 语句').toBeTruthy()
      const names = (named![1] ?? '').split(',').map((s) => s.trim()).filter(Boolean)
      expect(names, `缺 import ${icon}`).toContain(icon)
    },
  )

  it('CPK 页签接上 Task 1 的 CpkGauge（自制件走相对路径，本仓无 @ 别名）', () => {
    expect(src, 'CpkGauge 仍是零消费者的孤儿件').toContain(
      "from '../../components/icons/CpkGauge.vue'",
    )
    const names = (named?.[1] ?? '').split(',').map((s) => s.trim())
    expect(names, '自制件不能混进 EP 的具名 import').not.toContain('CpkGauge')
  })
})

/** `<el-button>` 的可见文案（剥掉内层图标标签，折叠空白） */
function buttonLabels(code: string): string[] {
  return [...code.matchAll(/<el-button\b[^>]*>([\s\S]*?)<\/el-button>/g)].map((m) =>
    m[1].replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim(),
  )
}

describe('按钮与区块标题的目标态', () => {
  /**
   * 页级动作条必须有稳定锚点：摘掉 emoji 后 `getByRole('button',{name:'恢复默认'})`
   * 会同时命中「导出模板」卡里 10 颗同名行内按钮（Task 8 还要给它们加图标），
   * e2e 因此只能按容器收窄。这条钉住锚点存在，收窄的断言就不会哪天悬空。
   */
  it('页级动作条带 data-testid="settings-actions"，且两颗按钮都在它里面', () => {
    const code = uiCodeOf(read(PAGE))
    const bar = /<div class="settings-actions" data-testid="settings-actions">([\s\S]*?)<\/div>/.exec(
      code,
    )
    expect(bar, '缺 settings-actions 动作条锚点（e2e 靠它区分页级与行内同名按钮）').toBeTruthy()
    expect(buttonLabels(bar![1])).toEqual(['保存设置', '恢复默认'])
  })

  it('SettingsPage 两颗按钮：保存设置只剩文字、恢复默认带 RefreshLeft', () => {
    expect(buttonLabels(uiCodeOf(read(PAGE)))).toEqual(['保存设置', '恢复默认'])
  })

  it('SystemPathsSettings：保存路径按钮留文字，重启确认框只删 emoji 前缀', () => {
    const code = uiCodeOf(read(PATHS))
    expect(buttonLabels(code)).toContain('保存路径')
    // confirmButtonText 是字符串，进不了组件（实测补充第 3 行）——原分析的 RefreshRight 在此不可行
    expect(code, 'ElMessageBox 的 confirmButtonText 应只摘 emoji 前缀').toContain(
      "confirmButtonText: '立即重启'",
    )
  })

  it.each([
    [TPL, 'Document', '导出文件名'],
    [EXP_TO, 'Timer', '导出超时'],
    [SFTP_TO, 'Timer', 'SFTP 下载超时'],
  ])('%s 的 section-title 走 el-icon + 同文案', (rel, icon, label) => {
    const code = uiCodeOf(read(rel))
    const title = /<span class="section-title">([\s\S]*?)<\/span>/.exec(code)
    expect(title, `${rel} 的 .section-title 结构变了（断言要跟着改，别静默放过）`).toBeTruthy()
    expect(title![1], `${rel} 的标题图标不是带 aria-hidden 的 <el-icon>`).toMatch(
      /<el-icon[^>]*aria-hidden="true"[^>]*>/,
    )
    expect(
      title![1],
      `${rel} 的标题图标应为 <${icon} /> 或 <component :is="${icon}" />`,
    ).toMatch(iconForm(icon))
    expect(visibleText(title![1]), `${rel} 标题文案漂移`).toBe(label)
    const names = /import\s*\{([^}]*)\}\s*from\s*'@element-plus\/icons-vue'/s.exec(code)
    expect(names, `${rel} 没有 @element-plus/icons-vue 的具名 import`).toBeTruthy()
    expect(
      names![1].split(',').map((s) => s.trim()),
      `${rel} 缺 import ${icon}`,
    ).toContain(icon)
  })
})

describe('双主题红线', () => {
  it.each(TARGETS)('%s 的 el-icon 不写死颜色（图标一律吃 currentColor）', (rel) => {
    const code = uiCodeOf(read(rel))
    for (const tag of code.match(/<el-icon\b[^>]*>/g) ?? []) {
      expect(tag, `${rel} 的 <el-icon> 带了 color 字面量`).not.toMatch(/\bcolor=/)
    }
  })
})
