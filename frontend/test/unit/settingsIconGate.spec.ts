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
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

import {
  BAD_GLYPH,
  buttonBlocks,
  epNamedImports,
  iconForm,
  readSource,
  uiCodeOf,
  visibleText,
} from '../../../scripts/vue-source-scan.mjs'

/**
 * 判据与 IO 一律从 `scripts/vue-source-scan.mjs` 取。
 * Task 10 之前本文件自带一份 `uiCodeOf` / `BAD_GLYPH` / `iconForm` / `visibleText`：
 * 四份旧闸各抄一份，且 `BAD_GLYPH` 的 range 互不一致（本文件那份只有 `U+25B0–25BF`，
 * 看不见 `● ◆`）。现在字节一致由单源保证，别再往本文件里长第五份拷贝。
 */
const read = (rel: string) => readSource(fileURLToPath(new URL(rel, import.meta.url)))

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
  const named = epNamedImports(uiCodeOf(src))

  it.each(['DataBoard', 'List', 'Document', 'Connection', 'Link', 'Folder', 'RefreshLeft'])(
    'SettingsPage 具名 import 了 %s',
    (icon) => {
      expect(named, 'SettingsPage 没有 @element-plus/icons-vue 的具名 import 语句').toBeTruthy()
      expect(named!, `缺 import ${icon}`).toContain(icon)
    },
  )

  it('CPK 页签接上 Task 1 的 CpkGauge（自制件走相对路径，本仓无 @ 别名）', () => {
    expect(src, 'CpkGauge 仍是零消费者的孤儿件').toContain(
      "from '../../components/icons/CpkGauge.vue'",
    )
    expect(named ?? [], '自制件不能混进 EP 的具名 import').not.toContain('CpkGauge')
  })
})

/** `<el-button>` 的可见文案（剥掉内层图标标签，折叠空白） */
function buttonLabels(code: string): string[] {
  return buttonBlocks(code).map((m) => visibleText(m.body))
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
    const names = epNamedImports(code)
    expect(names, `${rel} 没有 @element-plus/icons-vue 的具名 import`).toBeTruthy()
    expect(names!, `${rel} 缺 import ${icon}`).toContain(icon)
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
