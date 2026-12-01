/**
 * T2：全站零假字形闸 + 图标按钮 aria-label 静态闸（计划 2026-11-30 Task 10）。
 *
 * 层选 T2：判据全是「源码里那个码位还在不在、那颗按钮有没有可访问名」，`fs` + 正则读文件
 * 就能钉死（`docs/reference/testing-gates.md` §1「改门禁判据 / 阈值 / 图标判据 → npx vitest run」）。
 * **本闸不开浏览器**：它不改产品码、不改渲染，T1/T3 都不承重。
 *
 * **为什么这条闸必须最后建**：Task 1–9 把全仓字形残留清到了 0（Task 7 清 `ParamSelector` 的
 * `◀ ▶`、Task 9 清 `ChartPanel` / `SpcChartFrame` 的 `⤢⤡`），所以这里按「0 命中」立判据，
 * **没有任何 allowlist**。哪天真的冒出残留，它是 discovery，不是要开的口子——「开口子」的
 * 归宿是内核的剥离规则（注释 / `<style>` / 非 UI 形态），不是逐文件豁免。
 *
 * **判据集 = 六份本域闸的并集**，以内核为准（`BAD_GLYPH`）：
 * `U+1F000–1FAFF`、`U+2300–23FF`、`U+2500–257F`（箱线/制表块，计划 Step 1 点名）、
 * `U+25A0–25FF`（几何整块）、`U+2600–26FF`、`U+2700–27BF`、`U+2800–28FF`（布莱尔）、
 * `U+2900–297F`、`U+2B00–2BFF`、`U+2139`、`U+FE0F`。
 * 六份旧闸里最窄的是 `settingsIconGate`（只有 `U+25B0–25BF`，看不见 `● ◆`），最宽的是
 * `dashboard`/`data`（`U+25A0–25FF` + 布莱尔 + `U+2900–297F`）；这里取并集，不是任何单份。
 * 逐支对照见内核的 `BAD_GLYPH_PROBES` 与 `vueSourceScan.spec.ts`（收窄 range 会在那里先红）。
 *
 * 箱线段（`U+2500–257F`）值得单说：全仓原始文本里有 **736** 处（`── 分节线 ──` 与注释里的
 * ASCII 树），剥完注释与 `<style>` 后是 **0** 处。它进禁则集的前提正是「剥离规则做扎实了」，
 * 也正因如此，一旦有人把剥离写宽（回到「一个正则通吃 `//`」那种写法），这 736 处会立刻
 * 变成 736 条误报 —— 闸在这里同时钉住了判据与剥离规则的边界。
 *
 * **三处刻意的「不在此列」**（都是产品正文，不是图标位；主控逐一裁定过，且都**不**拿
 * 产品文案当证据——拿一句说明文字给码位区间作证，改个标点就会红在无关的理由上）：
 * - `×` U+00D7 —— 实测 15 处「行数 × 列数」一类数学乘号；只有 `ChartPanel.vue:44` /
 *   `ExclusionRulesPanel.vue:92` 两处是 UI，Task 1 已换成 `Close`。它不在任何禁则段里，
 *   本闸靠「UI 出口已无 ×」成立，不靠 ban 这个码位。
 * - `›` U+203A —— `components/layout/Topbar.vue:15` 的面包屑分隔符（Task 1 ruling：
 *   排版符号不是图标）。
 * - `→` U+2192 —— `pages/data/GageSummary.vue:9` 的「S1→Site 1 … S8→Site 8」说明文字
 *   （Task 4 实测推翻了「箭头块一并禁」）。
 * 装饰性三角不受这条影响：`◀ ▶`（U+25C0/25B6）落在 `U+25A0–25FF`，照旧在禁则里。
 *
 * 跑：`cd frontend && npx vitest run test/unit/noEmojiGate.spec.ts`
 */
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

import {
  BAD_GLYPH,
  BAD_GLYPH_PROBES,
  attrOf,
  readSource,
  sfcRegionKinds,
  textCircleButtons,
  uiCodeOf,
  walkSources,
} from '../../../scripts/vue-source-scan.mjs'

/**
 * 扫描面 = `frontend/src/**` 下全部 `.vue`。
 *
 * 清单由内核 `walkSources` 现取，**本文件不硬编码文件表**：硬编码的下一站就是
 * 「新加一个页面永远不被扫」。`.ts` 不在本闸口径里（计划 Task 10 Step 4 只点了 `.vue`），
 * 加宽它要先说清「哪些 .ts 会渲染字形」——见 report 的「下一批候选」。
 */
const SRC_ROOT = fileURLToPath(new URL('../../src', import.meta.url))
const FILES = walkSources(SRC_ROOT)

/** 该 `.vue` 文本里所有假字形（行号 + 码位 + 上下半行），供报违规用 */
function glyphHits(text: string): string[] {
  const code = uiCodeOf(text)
  const all = new RegExp(BAD_GLYPH.source, 'gu')
  const hits: string[] = []
  for (const m of code.matchAll(all)) {
    const line = code.slice(0, m.index).split('\n').length
    const cp = m[0].codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')
    hits.push(`line ${line}: 「${m[0]}」U+${cp}`)
  }
  return hits
}

/** 该 `.vue` 文本里 `text circle` 却缺 `aria-label` 的按钮（报违规用） */
function ariaHits(text: string): string[] {
  return textCircleButtons(uiCodeOf(text))
    .filter((b) => !attrOf(b.attrs, 'aria-label'))
    .map((b) => `attrs=${JSON.stringify(b.attrs.trim().replace(/\s+/g, ' '))}`)
}

const readVue = (rel: string) => readSource(join(SRC_ROOT, rel))

// ────────────────────────────────────────────────────────────────────────────
// 自证：先构造必红样本，再对全仓下断言
// 形状同 `test/backend/test_subprocess_capture_hygiene.py`——少了这一段，
// 本闸可能永远在比一个空集合（`walkSources` 返回空、剥离规则写宽、匹配器被收窄）。
// ────────────────────────────────────────────────────────────────────────────
describe('自证：扫描器抓得住该抓的，也不冤枉该放过的', () => {
  it('模板正文里的假字形被报出来（必红样本）', () => {
    // 四段分别来自六份旧闸的真实漏法：几何块上半段（`● ◆`）、布莱尔、`U+2900–297F`，
    // 以及计划 Step 1 点名的箱线段（`─` 当模板里的分隔线 = 用字面字符画线）
    for (const glyph of ['◆', '⠿', '⤢', '─']) {
      const dirty = `<template>\n  <span>${glyph} 档位</span>\n</template>\n`
      expect(glyphHits(dirty), `${glyph} 没被报出来——本闸在比空集合`).toHaveLength(1)
    }
  })

  it('同一支字形写在模板注释里不算违规（否则下一位只能删注释或开豁免）', () => {
    // `CpkBadge.vue` 的 JSDoc 就拿 `A✓ / B● / C◆ / D▼` 解释双编码，`ChartDock.vue` 的头注释
    // 写着 `⠿` 与 `⤢`：那些是**说明**，不是 UI 出口（实测补充第 5 行）。
    const commented =
      '<template>\n  <span>x</span>\n  <!-- 档位 ● ◆ / 握柄 ⠿ 的说明 -->\n</template>\n'
    expect(glyphHits(commented)).toEqual([])
  })

  it('注释按 SFC 区块选语法：脚本行注释豁免、模板正文里的同一串照抓', () => {
    // 内核的核心修正（Task 6 Finding 1）：一个正则通吃 `//` 会把模板里 `宽//高 ▲` 整行豁免。
    const sfc =
      '<template>\n  <span>宽//高 ▲</span>\n</template>\n' +
      '<script setup>\n// ── 分节线 ── ▲ 是注释，不算\nconst a = 1\n</script>\n'
    const hits = glyphHits(sfc)
    expect(hits, '模板正文里的 ▲ 必须报，脚本注释里的 ▲ 必须放').toHaveLength(1)
  })

  it('text circle 缺 aria-label 会被报出来，带上就不算', () => {
    const naked =
      '<template>\n  <el-button text circle><el-icon><X /></el-icon></el-button>\n</template>\n'
    expect(ariaHits(naked), '裸图标按钮没被报出来——aria-label 闸在比空集合').toHaveLength(1)
    const named =
      '<template>\n  <el-button text circle aria-label="关闭"><el-icon><X /></el-icon></el-button>\n</template>\n'
    expect(ariaHits(named)).toEqual([])
    // 只是 `text`（图标+文字）那一档不算「裸图标按钮」：可访问名由正文承担
    const withText =
      '<template>\n  <el-button text aria-label="关闭"><el-icon><X /></el-icon> 关闭</el-button>\n</template>\n'
    expect(ariaHits(withText)).toEqual([])
  })

  /**
   * 全站 walk 这一侧的承重（Task 12b）：扫描面吃的是**字符串**，而 `it.each(FILES)` 只喂
   * 真实文件——真实文件里已经没有引用了，那条 `it.each` 无法证明「引用会被看见」。
   * 这里注入的是**内存字符串**（不落真实文件），走的是与 `it.each` 完全同一个 `glyphHits`。
   *
   * 漏法原文：`AnalysisPage.vue:19` 的 `label="&#128202; 单文件分析"`。它是纯 ASCII，
   * `BAD_GLYPH` 按码位匹配永远碰不到 —— 修复前这条断言在 208 条全绿里是**红不起来的**。
   */
  it('模板正文里的数字字符引用（`&#128202;`）算违规：全站闸看得见实体写法', () => {
    const dirty = '<template>\n  <label>&#128202; 单文件分析</label>\n</template>\n'
    const hits = glyphHits(dirty)
    expect(hits, '实体编码的 📊 没被报出来——全站闸对 `&#N;` 又瞎了').toHaveLength(1)
    // 报的行号要指到真实那一行（解码不增删换行，行号才可信）
    expect(hits[0]).toContain('line 2')
  })
})

// ────────────────────────────────────────────────────────────────────────────
// 全站零假字形（A 项）
// ────────────────────────────────────────────────────────────────────────────
describe('全站 UI 出口零假字形（前端 src 下全部 .vue）', () => {
  /**
   * 扫描面本身要有承重：走空、走漏一棵子树、后缀写错，下面那组 `it.each` 会「没有红」而绿。
   * 计数只设下界（新增页面不该让它红），但**逐条点名**几个必须被走到的文件——
   * 七条页面线各取一个 + 两个自制图标件，任何一棵子树被跳过都会撞到这里。
   */
  it('扫描面有承重：走过全部 .vue，且七条页面线都在清单里', () => {
    expect(FILES.length, '.vue 清单比预期少——walk 可能跳过了整棵子树').toBeGreaterThanOrEqual(180)
    for (const rel of FILES) expect(rel.endsWith('.vue'), `${rel} 不是 .vue`).toBe(true)
    for (const rel of [
      'components/common/Card.vue',
      'components/common/CollapsibleSection.vue',
      'components/icons/Grip.vue',
      'components/icons/TierMark.vue',
      'components/layout/Topbar.vue',
      'pages/admin/AdminFiles.vue',
      'pages/analysis/components/ChartPanel.vue',
      'pages/dashboard/DashboardPage.vue',
      'pages/data/DataManagement.vue',
      'pages/settings/SettingsPage.vue',
      'pages/sftp/components/SearchResultsTable.vue',
      'pages/weight/components/WeightActionButton.vue',
    ]) {
      expect(FILES, `walk 漏了 ${rel}`).toContain(rel)
    }
  })

  /**
   * 扫描器的 fail-open 必须有人拦：`regionsOf` 只认**顶格**的根级开标签，某份 `.vue` 的
   * 根 `<template>` 一旦缩进或未配平，整份文件退回脚本注释语法 —— 模板正文里的 `//`
   * 会把那一行整行豁免（`宽//高 ▲`），正是分区剥离当初要关的那个洞。
   * 没有这条断言时，这种文件的字形是**静默漏网**的（下面 `it.each` 只会绿）。
   * 失红时点名文件，让下一位知道去查哪一份的 `<template>` 缩进/配平。
   */
  it('每个 .vue 都产出了 template 区（缩进/未配平会让剥离退回脚本语法而静默漏字）', () => {
    const missing = FILES.filter((rel) => !sfcRegionKinds(readVue(rel)).includes('template'))
    expect(
      missing,
      '这些 .vue 没识别出根级 <template>（整块缩进或标签未配平？）——' +
        '它们会退回脚本注释语法，模板里 `//` 同行的字形静默漏网：\n' +
        missing.join('\n'),
    ).toEqual([])
  })

  it.each(FILES)('%s 剥掉注释与 style 后不含任何假字形', (rel) => {
    const hits = glyphHits(readVue(rel))
    expect(hits, `${rel} 仍留着假字形（UI 出口，注释已剥）：${hits.join(' / ')}`).toEqual([])
  })

  it('判据集是并集而不是某一支的窄口径（六份旧闸各有各的 range）', () => {
    // 正向清单逐支都判牙（清单本体在内核，`vueSourceScan.spec.ts` 另有逐支断言）。
    for (const glyph of BAD_GLYPH_PROBES) expect(BAD_GLYPH.test(glyph), `${glyph} 漏网`).toBe(true)
    // `settingsIconGate` 那份只有 U+25B0–25BF：`● ◆` 在 25BF 以上，窄口径看不见它们
    expect(BAD_GLYPH.test('\u25CF'), '● 不在禁则内（settings 旧闸的漏法）').toBe(true)
    expect(BAD_GLYPH.test('\u25C6'), '◆ 不在禁则内（settings 旧闸的漏法）').toBe(true)
    // 装饰三角与箭头块的差别：`◀ ▶` 在几何块里被禁，`→` 是说明文字
    expect(BAD_GLYPH.test('\u25C0')).toBe(true)
    expect(BAD_GLYPH.test('\u25B6')).toBe(true)
    // 箱线段（计划 Step 1）：能禁是因为注释剥离已实测把 736 处全剥掉
    expect(BAD_GLYPH.test('\u2500'), '─ 不在禁则内（分节线块没进判据集）').toBe(true)
    for (const [ch, why] of [
      ['\u00D7', '数学乘号（15 处「行数 × 列数」）'],
      ['\u203A', 'Topbar 的面包屑分隔符'],
      ['\u2192', 'GageSummary 的说明文字箭头'],
    ] as const) {
      expect(BAD_GLYPH.test(ch), `${ch}（${why}）不该进禁则集`).toBe(false)
    }
  })
})

// ────────────────────────────────────────────────────────────────────────────
// 图标按钮的 aria-label（D 项 / 计划 Step 4）
// ────────────────────────────────────────────────────────────────────────────
describe('`text circle` 的图标按钮必须有可访问名（全站，不按域）', () => {
  const SITES = FILES.flatMap((rel) => textCircleButtons(uiCodeOf(readVue(rel))).map((b) => ({ rel, attrs: b.attrs })))

  /**
   * 站点数只设下界：这一档的站点本来会随页面增减（`text circle` → `text` 是合法的产品决定），
   * 所以不钉 37 这个数。但**必须点名几个已知站点**——否则「匹配器被写宽成 `text`」会让本闸
   * 静默收空集，而它恰恰是这 15 个文件里 8 颗按钮的唯一守卫（`ReleaseNotesPopover` /
   * `Topbar` / `UserRowActions` 三处不在任何本域闸的 `SITES` 里）。
   */
  it('扫描面有承重：站点数与已知站点都在', () => {
    expect(SITES.length, 'text circle 站点比预期少——isTextCircle 可能被写宽/写窄了')
      .toBeGreaterThanOrEqual(30)
    const tids = SITES.map((s) => attrOf(s.attrs, 'data-testid'))
    for (const tid of [
      'release-notes-trigger',
      'open-intro',
      'user-action-delete',
      'file-action-analyze',
      'matrix-action-clear',
      'sftp-results-select-all',
    ]) {
      expect(tids, `已知站点 ${tid} 不在扫描面里`).toContain(tid)
    }
  })

  it('每一颗都带 aria-label（0 违规）', () => {
    const violations: string[] = []
    for (const rel of FILES) {
      for (const hit of ariaHits(readVue(rel))) violations.push(`${rel} ${hit}`)
    }
    expect(
      violations,
      '图标化后正文为空，aria-label 是可访问名的唯一出口（Global Constraint 4 的行内范式）：\n' +
        violations.join('\n'),
    ).toEqual([])
  })
})
