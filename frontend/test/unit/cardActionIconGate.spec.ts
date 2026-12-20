/**
 * T2：卡片编辑 / 排序 / 跳转类小按钮的**族内附加**判据（计划 2026-11-30 Task 7）。
 *
 * **为什么与 `selectorIconGate.spec.ts` 分开**：那一份已有 418 行，Task 7 的 21 个站点
 * 进它的 `SITES` 表后整文件逼近 600 行红线（`.claude/CLAUDE.md` / `scripts/line-limit.mjs`），
 * 而计划约束 7 明写「不许往 EXEMPT 加新条目」。所以按**判据种类**切，不按家族复制实现：
 * - 四要素 + 禁用态承接层的**逐站点**判据（含 Task 7 的 21 站）留在 `selectorIconGate` ——
 *   那张 `SITES` 表只能有一份，两族共用同一个 `siteOf` 循环（别在这里再抄一遍）。
 * - 本文件只放**这一族特有的附加**判据：字形不许串族、旧文案不许回来、假字形清零、
 *   具名 import、e2e 契约、以及 Step 0 的 FileRowActions 迁移。
 *
 * 判据 helper 一律从 `scripts/vue-source-scan.mjs` 取（Task 6 起的规矩：四份旧闸各抄一份
 * 且 range 互不一致，别再交第五份拷贝）。
 *
 * 跑：`cd frontend && npx vitest run test/unit/cardActionIconGate.spec.ts`
 */
import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import {
  BAD_GLYPH,
  actionTipWrapping,
  attrOf,
  blockWrapping,
  buttonBlocks,
  epNamedImports,
  iconForm,
  nativeButtonBlocks,
  reEscape,
  siteOf,
  uiCodeOf,
  visibleText,
} from '../../../scripts/vue-source-scan.mjs'

const read = (rel: string) => {
  const url = new URL(rel, import.meta.url)
  if (!existsSync(url)) throw new Error(`缺少文件 ${rel}`)
  return readFileSync(url, 'utf8')
}

/** 本批 8 个写域文件。路径与 `selectorIconGate` 的 `SITES` 同源；写错会由 `read()` 抛错报红。 */
const EGC = '../../src/pages/data/components/export/ExportGroupingCard.vue'
const FLT = '../../src/pages/data/components/FileListTab.vue'
const SSP = '../../src/pages/sftp/SftpSearchPage.vue'
const CTB = '../../src/pages/data/components/combination/CombinationToolbar.vue'
const PSEL = '../../src/pages/analysis/components/ParamSelector.vue'
const ADLG = '../../src/components/layout/AccountDialog.vue'
const FFC = '../../src/pages/data/components/correlation/FileCorrelationControls.vue'
const DBAG = '../../src/pages/data/DataBrowserAgGrid.vue'
const FILES7 = [EGC, FLT, SSP, CTB, PSEL, ADLG, FFC, DBAG]

/** 按 data-testid 取该站点那颗按钮由内核的 `siteOf` 提供（Task 10 Step 0 ②：两个旧闸曾逐字抄了两遍） */

// ────────────────────────────────────────────────────────────────────────────
// Task 7：卡片编辑 / 排序 / 跳转类小按钮
// ────────────────────────────────────────────────────────────────────────────

describe('字形语义全站唯一（约束 5）：这一族别借邻族的字形', () => {
  /**
   * 上移/下移只能 `ArrowUpBold`/`ArrowDownBold`。数据表排序已占 `SortUp`/`SortDown`
   * （计划约束 5 + 主控裁定），借过来同一屏两种「上移」语义会互读。
   * 裸 `ArrowUp`/`ArrowDown` 是四向箭头那一族，也不许 —— 与 Bold 版同屏会像两套字号。
   */
  it('上移/下移 用 ArrowUpBold/ArrowDownBold，不用排序族', () => {
    const code = uiCodeOf(read(EGC))
    for (const [tid, want] of [['export-group-move-up', 'ArrowUpBold'], ['export-group-move-down', 'ArrowDownBold']] as const) {
      const body = siteOf(code, tid, 'el')!.body
      expect(iconForm(want).test(body), `${tid} 不是 <${want} />`).toBe(true)
      for (const bad of ['SortUp', 'SortDown', 'ArrowUp', 'ArrowDown', 'Top', 'Bottom']) {
        expect(iconForm(bad).test(body), `${tid} 用了 ${bad}（数据表排序族，见约束 5）`).toBe(false)
      }
    }
  })

  /**
   * 删除/清除族统一 `Delete`：`Close`=关闭、`Remove`(⊖)=清空（selector footer 已占）、
   * `CircleClose`=错误态。三种都不许出现在这一族。
   */
  it('删除/清除族用 Delete，不用 Close/Remove/CircleClose', () => {
    const TIDS: Array<[string, string]> = [
      [EGC, 'export-group-remove'],
      [EGC, 'export-group-remove-pattern'],
      [FLT, 'filelist-clear-filters'],
      [SSP, 'sftp-search-clear-finished'],
    ]
    for (const [file, tid] of TIDS) {
      const body = siteOf(uiCodeOf(read(file)), tid, 'el')!.body
      expect(iconForm('Delete').test(body), `${tid} 不是 <Delete />`).toBe(true)
      for (const bad of ['Close', 'Remove', 'CircleClose', 'CircleCloseFilled']) {
        expect(iconForm(bad).test(body), `${tid} 用了 ${bad}（Close=关闭 / Remove=清空）`).toBe(false)
      }
    }
  })

  /**
   * 加号族统一 `Plus`（与 `FileListTable.vue:199` 已 import 的那颗同族）。
   * `CirclePlus` 是另一种画法（外加圈），与实心 `+` 同屏会像两个不同组件库。
   */
  it('+ 条件 / + 添加分类 用 Plus，不用 CirclePlus', () => {
    const code = uiCodeOf(read(EGC))
    for (const tid of ['export-group-add-pattern', 'export-group-add']) {
      const body = siteOf(code, tid, 'el')!.body
      expect(iconForm('Plus').test(body), `${tid} 不是 <Plus />`).toBe(true)
      expect(iconForm('CirclePlus').test(body), `${tid} 用了 CirclePlus（与 Plus 不同画法）`).toBe(false)
    }
  })

  /** 上一项/下一项是**线性方向**，不是「展开」也不是「返回」 */
  it('上一个/下一个 用 ArrowLeft/ArrowRight，不用 Back/CaretLeft/ArrowLeftBold 族', () => {
    const code = uiCodeOf(read(PSEL))
    const expectPair: Array<[string, string]> = [
      ['param-action-prev', 'ArrowLeft'],
      ['param-action-next', 'ArrowRight'],
    ]
    for (const [tid, want] of expectPair) {
      const body = siteOf(code, tid, 'el')!.body
      expect(iconForm(want).test(body), `${tid} 不是 <${want} />`).toBe(true)
      for (const bad of ['Back', 'Right', 'CaretLeft', 'CaretRight', 'DArrowLeft', 'DArrowRight']) {
        expect(iconForm(bad).test(body), `${tid} 用了 ${bad}`).toBe(false)
      }
    }
  })
})

describe('被收走的纯文字 label 不许回来（反向钉形状，不钉某句中文出现在哪）', () => {
  /**
   * 判据是「**按钮正文整串等于**这个旧文案」——只出现在注释/标题/aria-label 里不算。
   * 这一族与 Task 6 的族词反向判据同源：一处留文字，同屏就长出两种按钮。
   * 刻意按文件分局，不做全仓清单：Task 10 的全站版才吃 `walkSources()`。
   */
  const REMOVED: Record<string, string[]> = {
    [EGC]: ['上移', '下移', '删除分类', '删除条件', '+ 条件', '+ 添加分类'],
    [FLT]: ['清除全部'],
    [SSP]: ['清除已结束'],
    // 2026-12-17 组合管理主从工作台重构：Gage/Buyoff 从纯图标升为「图标 + 文字」主操作，
    // 形态判据移至 selectorIconGate 的 text 档；这里只继续把守仍为纯图标的「重命名」。
    [CTB]: ['重命名'],
    [PSEL]: ['上一个', '下一个', '◀ 上一个', '下一个 ▶'],
  }
  for (const [file, words] of Object.entries(REMOVED)) {
    it(`${file.split('/').pop()} 的图标按钮正文里不再有旧文案`, () => {
      const code = uiCodeOf(read(file))
      const texts = [...buttonBlocks(code), ...nativeButtonBlocks(code)].map((b) => visibleText(b.body))
      for (const word of words) {
        expect(texts.filter((t) => t === word),
          `${file} 还留着正文为「${word}」的按钮（这一族必须一起换成图标）`).toEqual([])
      }
    })
  }
})

describe('假字形清零（Task 7 八文件；`◀`/`▶` 是这一批唯一的两颗）', () => {
  for (const file of FILES7) {
    it(`${file.split('/').pop()} 正文里没有位图/几何假字形`, () => {
      const hits = (uiCodeOf(read(file)).match(BAD_GLYPH) ?? [])
        .map((c: string) => `U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`)
      expect(hits, `${file} 仍含 ${hits.join(' ')}`).toEqual([])
    })
  }
})

describe('图标与承接层都按名具名 import（不全局注册、不吃自动导入）', () => {
  const REQUIRED: Record<string, string[]> = {
    [EGC]: ['ArrowUpBold', 'ArrowDownBold', 'Delete', 'Plus'],
    [FLT]: ['Delete'],
    [SSP]: ['Delete', 'Right'],
    [CTB]: ['Delete', 'EditPen', 'SetUp', 'Tools'],
    [PSEL]: ['ArrowLeft', 'ArrowRight'],
    [ADLG]: ['CameraFilled', 'Delete'],
    [FFC]: ['DataAnalysis', 'Download'],
    [DBAG]: ['Right'],
  }
  for (const [rel, icons] of Object.entries(REQUIRED)) {
    it(`${rel.split('/').pop()} 具名 import 了 ${icons.join('/')}`, () => {
      const names = epNamedImports(uiCodeOf(read(rel)))
      expect(names, `${rel} 没有任何 @element-plus/icons-vue 具名 import`).not.toBeNull()
      for (const icon of icons) expect(names!, `${rel} 没 import ${icon}`).toContain(icon)
    })
  }

  /** 承接层不是全局组件：用了它的文件必须自己 import，否则模板静默渲染成未知元素 */
  for (const rel of [EGC, SSP, CTB, PSEL]) {
    it(`${rel.split('/').pop()} 自己 import 了 ActionTip`, () => {
      expect(/import\s+ActionTip\s+from\s+'[^']*components\/common\/ActionTip\.vue'/.test(read(rel)),
        `${rel} 用了 <ActionTip> 却没 import 它`).toBe(true)
    })
  }
})

// ────────────────────────────────────────────────────────────────────────────
// Task 12b（B4）：`:loading` 的站点在加载中让出前缀图标
// ────────────────────────────────────────────────────────────────────────────
describe('Task 12b（B4）：加载中不许 spinner 与前缀图标并排', () => {
  /**
   * 三颗都同时带 `:loading` 与「前缀图标 + 文字」。EP 的按钮渲染把加载图标插在
   * **默认插槽之前**（`button.vue_vue_type_script_setup_true_lang.mjs` 的
   * `props.loading ? <ElIcon class="is-loading"> : <icon?>`），所以不关掉前缀图标
   * 就是「转圈 + 原图标 + 文字」三件并排；「分析」那颗的加载态持续整段计算，
   * 用户看到的是两颗图标互读。
   *
   * 判据钉**形状**：`<el-icon>` 尺寸宿主带 `v-if="!<该颗自己的 loading 标志>"`，
   * 且内层 `<X />` 原样不动 —— 静态闸按 `iconForm` 认的是内层组件名，把 `v-if`
   * 挪进内层或换成 `<component :is>` 都会连带失掉配对。
   *
   * 几何为什么不用再补定宽槽：EP 的加载图标占的正是前缀图标那个位置（同为 1em 的
   * `ElIcon`），而它落进 `.el-button [class*=el-icon]+span{margin-left:6px}` 之后，
   * 正文起点与「图标 + 一个空格」相差 ~2px；反过来加一个定宽空槽才会把正文推远
   * （spinner 另占 1em + 6px，前缀槽再留 1em）。
   */
  const LOADING_ICON_SITES = [
    { file: FFC, tid: 'correlation-action-analyze', flag: 'loading', icon: 'DataAnalysis' },
    { file: FFC, tid: 'correlation-action-export', flag: 'exporting', icon: 'Download' },
    { file: ADLG, tid: 'account-avatar-remove', flag: 'removingAvatar', icon: 'Delete' },
  ]
  for (const site of LOADING_ICON_SITES) {
    it(`${site.tid} 的图标位带 v-if="!${site.flag}"，内层图标不动`, () => {
      const block = siteOf(uiCodeOf(read(site.file)), site.tid, 'text')
      expect(block, `${site.file} 里没有 ${site.tid} 这颗`).toBeDefined()
      const slot = /<el-icon\b[^>]*>/.exec(block!.body)
      expect(slot, `${site.tid} 的图标不在 <el-icon> 尺寸宿主里`).not.toBeNull()
      expect(attrOf(slot![0], 'v-if'),
        `${site.tid} 加载中仍会让前缀图标与 spinner 并排（图标没让位）`).toBe(`!${site.flag}`)
      expect(iconForm(site.icon).test(block!.body), `${site.tid} 内层不再是 <${site.icon} />`)
        .toBe(true)
    })
  }

  it('没有 :loading 的那颗（更换头像）不跟着条件化——图标不该无故消失', () => {
    const block = siteOf(uiCodeOf(read(ADLG)), 'account-avatar-change', 'text')
    expect(block, '更换头像那颗不在了').toBeDefined()
    expect(block!.body, '更换头像没有加载态，图标位却被 v-if 条件化了')
      .not.toMatch(/<el-icon\b[^>]*\bv-if=/)
  })
})

describe('e2e 锚点：图标+文字那一档的可访问名仍被 spec 按字面取值', () => {
  /**
   * 这一档**不写 aria-label**（可访问名就是正文文字），所以契约换了个方向：
   * 从产品码读出该站点正文的整串文字，再去 spec 里要求同一个字面量仍被当 `name:`
   * 或 `hasText:` 用。两边一起改照样绿，单边改红 —— 正是要的性质。
   *
   * 为什么这比「钉住产品里某个中文词」强：那句中文在这里不是需求，而是两边共用的那个值。
   */
  const PAIRS = [
    { file: FFC, tid: 'correlation-action-analyze', spec: '../../e2e/data/file-correlation.spec.ts' },
    { file: FFC, tid: 'correlation-action-export', spec: '../../e2e/data/file-correlation.spec.ts' },
    { file: DBAG, tid: 'browser-goto-files', spec: '../../e2e/data/view-data.spec.ts' },
  ]
  for (const pair of PAIRS) {
    it(`${pair.spec.split('/').pop()} 仍按 ${pair.tid} 的正文整串取值`, () => {
      const block = siteOf(uiCodeOf(read(pair.file)), pair.tid, 'text')
      expect(block, `${pair.tid} 站点不在了`).toBeDefined()
      const text = visibleText(block!.body)
      expect(text, `${pair.tid} 的正文是空的（图标+文字那一档被改成图标化了）`).not.toBe('')

      const spec = uiCodeOf(read(pair.spec))
      const shape = new RegExp(`(?:name|hasText):\\s*'${reEscape(text)}'`)
      expect(shape.test(spec),
        `${pair.spec.split('/').pop()} 里再没有把「${text}」整串当 name/hasText 字面量的断言` +
        '（放宽成正则就是放行改文案）').toBe(true)
    })
  }

  /**
   * combination 三个 spec 本来就用 `getByTestId` 取重命名/删除组合（可访问名归图标之后
   * testid 才是唯一稳的锚），改造前后都绿 —— 但**必须钉住它们还是这个形状**：
   * 谁把它改成按正文文字取，图标化之后就永远点不到那颗了。
   */
  it('combination 三个 spec 仍按 testid 取 重命名 / 删除组合', () => {
    const SPECS = [
      '../../e2e/data/combination-data.spec.ts',
      '../../e2e/data/combination-final-fixes.spec.ts',
      '../../e2e/data/combination-management.spec.ts',
    ]
    for (const rel of SPECS) {
      const spec = uiCodeOf(read(rel))
      expect(/getByTestId\(\s*'combination-delete'\s*\)/.test(spec),
        `${rel.split('/').pop()} 没按 testid 取删除组合`).toBe(true)
    }
    expect(/getByTestId\(\s*'combination-rename'\s*\)/.test(uiCodeOf(read(SPECS[0]))),
      'combination-data.spec.ts 没按 testid 取重命名').toBe(true)
  })
})

describe('FileRowActions 的禁用态承接层收进共享组件（Task 7 Step 0）', () => {
  /**
   * 这颗是全仓最后一份手抄的「span 兜禁用态 tooltip」：Task 6 把共享层做出来之后
   * `FileRowActions.vue:19–35` 就成了第二个实现。手抄两份的代价是**兜底条件会各写各的**
   * （这里是 `!canAnalyze`，共享层的调用点写的是自己的表达式），改一处漏一处时两边都不报红。
   * 所以判据不只判「有承接层」，还判「手抄的那份真的没了」。
   */
  const FRA = '../../src/pages/data/components/FileRowActions.vue'
  it('分析那颗由 <ActionTip> 承接，手抄的 span.action-hover 已消失', () => {
    const code = uiCodeOf(read(FRA))
    const wrap = actionTipWrapping(code, 'file-action-analyze')
    expect(wrap, '分析那颗没有 <ActionTip> 承接层（禁用态 hover 什么都不弹）').toBeDefined()
    expect(attrOf(wrap!.attrs, 'label'), 'ActionTip 的 label 不是「分析」').toBe('分析')
    expect(attrOf(wrap!.attrs, 'disabled'), 'ActionTip 的 :disabled 与按钮不同源')
      .toBe('!canAnalyze')
    expect(/class="action-hover"/.test(code), '还留着第二份手抄的 action-hover 承接层').toBe(false)
    // 上一行读的是 `uiCodeOf`（`<style>` 已被抹平），只能证明模板里没再挂这个 class；
    // CSS 规则长成 `.action-hover { display:inline-flex }`，用 `class="action-hover"` 去配它
    // **永远不可能命中** —— 那条断言曾对「把死规则加回来」恒绿（复核 Finding 3）。
    // 所以这里必须按 CSS 选择器的形状判（`\.` + 可选空白 + `{`），且读原文（带 `<style>`）。
    expect(/\.action-hover\s*\{/.test(read(FRA)), '样式表里还留着 .action-hover 的死规则').toBe(false)
  })

  it('四颗按钮仍是四要素（迁移只换承接层，不动可读名与 testid）', () => {
    const code = uiCodeOf(read(FRA))
    for (const tid of ['file-action-view', 'file-action-analyze', 'file-action-hide', 'file-action-delete']) {
      const b = siteOf(code, tid, 'el')
      expect(b, `FileRowActions 少了 ${tid}`).toBeDefined()
      expect(attrOf(b!.attrs, 'aria-label'), `${tid} 丢了 aria-label`).toBeTruthy()
      expect(visibleText(b!.body), `${tid} 正文不该有文字`).toBe('')
    }
  })

  /**
   * 承接层会让 EP 的 `.el-button + .el-button{margin-left:12px}` 失效（按钮不再是 DOM 兄弟），
   * 而 `ActionTip.vue` 又用一条 `:where()` 全局规则把 12px 补回来了 —— 这对**行内密排**是反向的：
   * 这一行原本靠 `.file-row-actions` 的 `gap: 2px` 收紧、并把 EP 的外边距清零，
   * 只清 `.el-button + .el-button` 的话 `... + .action-tip` 那一对会凭空多 12px，
   * 4 颗 24px 圆钮 + 12px 会把 140px 的「操作」列撑出横向滚动条。
   * 判据取**原始文件**（`uiCodeOf` 会把 `<style>` 整块抹平，CSS 断言必须读原文）。
   */
  it('间距钩子覆盖到承接层（不只 .el-button，也管 .action-tip）', () => {
    const raw = read(FRA)
    expect(/:deep\([^)]*\.action-tip/.test(raw),
      'FileRowActions 没有把间距钩子覆盖到 .action-tip —— 承接层会让 EP 的 12px 相邻外边距复活').toBe(true)
  })
})

// ────────────────────────────────────────────────────────────────────────────
// Task 8：刷新 / 重试 / 重置 / 下载族
// ────────────────────────────────────────────────────────────────────────────
/**
 * 全族走「图标 + 文字」而不是行内的 `text circle`（四要素 + 承接层由 `selectorIconGate`
 * 的共享 `SITES` 循环按站点钉），所以本段只放**这一族特有的附加判据**：
 * 三颗 Refresh 系字形不许串族、两颗查询仍是表单提交、D 档文字没被顺手图标化、
 * 「恢复默认」两处同字形、以及 e2e 按名取值的字面量关系。
 */
const AFILES = '../../src/pages/admin/AdminFiles.vue'
const AUDIT = '../../src/pages/admin/AuditLogPage.vue'
const ERRB = '../../src/components/common/ErrorBanner.vue'
const ANLP = '../../src/pages/analysis/AnalysisPage.vue'
const SPCP = '../../src/pages/spc/SpcPage.vue'
const ALS = '../../src/pages/settings/components/AnalysisLayoutSettings.vue'
const SETP = '../../src/pages/settings/SettingsPage.vue'
const ETS = '../../src/pages/settings/components/ExportTemplateSettings.vue'

/** 约束 5：`Refresh`=刷新、`RefreshRight`=重试、`RefreshLeft`=重置/恢复默认，站内唯一。 */
const REFRESH_FAMILY = ['Refresh', 'RefreshLeft', 'RefreshRight']
const TASK8_ICONS = [
  { file: AFILES, tid: 'admin-files-refresh', icon: 'Refresh' },
  { file: AUDIT, tid: 'audit-refresh', icon: 'Refresh' },
  { file: AUDIT, tid: 'audit-reset', icon: 'RefreshLeft' },
  { file: ALS, tid: 'chart-memory-reset', icon: 'RefreshLeft' },
  { file: ERRB, tid: 'error-banner-retry', icon: 'RefreshRight' },
  { file: ANLP, tid: 'analysis-files-retry', icon: 'RefreshRight' },
  { file: SPCP, tid: 'spc-files-retry', icon: 'RefreshRight' },
]

describe('Task 8 字形语义：三颗 Refresh 系按站点配对，不串族（约束 5）', () => {
  for (const site of TASK8_ICONS) {
    it(`${site.tid} 用 <${site.icon} />，不借另外两颗`, () => {
      const block = siteOf(uiCodeOf(read(site.file)), site.tid, 'text')
      expect(block, `${site.file} 里没有 data-testid="${site.tid}" 的按钮`).toBeDefined()
      expect(iconForm(site.icon).test(block!.body), `${site.tid} 不是 <${site.icon} />`).toBe(true)
      for (const bad of REFRESH_FAMILY.filter((n) => n !== site.icon)) {
        expect(iconForm(bad).test(block!.body),
          `${site.tid} 用了 ${bad}——同屏出现两种「刷新/重试/重置」语义会互读`).toBe(false)
      }
    })
  }
})

describe('Task 8 工具条形态：查询留文字、刷新贴同一形态', () => {
  /**
   * `AdminFiles.vue:83–86` 的两颗在**同一个** `el-button-group` 里。一颗改「图标+文字」、
   * 另一颗改成 24px 圆钮，这一组就会一半高一半矮 —— 派单 Step 2 的「同屏不出现两种形态」
   * 在这里是几何事实，不是风格偏好。判据取 `el-button-group` 块，同时验两颗都在里面。
   */
  it('AdminFiles 的 查询 / 刷新 同在一个按钮组内，两颗都还读得到文字', () => {
    const code = uiCodeOf(read(AFILES))
    const group = blockWrapping(code, 'admin-files-query', 'el-button-group')
    expect(group, '查询不在 el-button-group 里（两颗已不再并排）').toBeDefined()
    expect(group!.body, '刷新没有和查询待在同一个按钮组里').toContain('data-testid="admin-files-refresh"')
    for (const tid of ['admin-files-query', 'admin-files-refresh']) {
      const block = siteOf(code, tid, 'text')
      expect(block, `AdminFiles 缺 ${tid}`).toBeDefined()
      expect(visibleText(block!.body), `${tid} 的文字被删了（工具条 CTA 是约束 4 的留文字档）`)
        .not.toBe('')
    }
  })

  /**
   * 两颗查询按钮没有 `@click`：它们是表单的提交口。图标化只许动外观，
   * 把 `native-type="submit"` 丢了（或改成 @click）就是「只画不接」——
   * 约束 9 点名的失败方式，且 e2e 的「点查询发出列表请求」会红得比这里晚一步。
   */
  it('两颗查询仍是 native-type="submit" + Search 图标', () => {
    for (const [file, tid] of [[AFILES, 'admin-files-query'], [AUDIT, 'audit-query']] as const) {
      const block = siteOf(uiCodeOf(read(file)), tid, 'text')
      expect(block, `${file} 缺 ${tid}`).toBeDefined()
      expect(attrOf(block!.attrs, 'native-type'), `${tid} 不再是表单提交按钮`).toBe('submit')
      expect(iconForm('Search').test(block!.body), `${tid} 不是 <Search />`).toBe(true)
    }
  })
})

describe('Task 8 D 档文字没被顺手图标化（计划 §5 / 约束 3）', () => {
  /**
   * `AuditLogPage` 里有两档**明确留文字**的按钮：时间快捷档（今日/近 7 天/近 30 天，
   * `:87–89`）与筛选浮层/空态页脚的「重置筛选」（`:114`）。它们与本次图标化同页同屏，
   * 「顺手一起改」是最容易发生的越界 —— 这里按**形状**钉住，不钉中文：
   * ① 快捷档三颗都不得有 `<el-icon>`；② 同 `resetFilters` 的另一颗（空态那颗）不得有图标；
   * ③ 整页不得出现 aria-label（本族全部图标+文字，出现 aria-label 就说明有颗被改成了图标化）。
   */
  it('快捷档三颗与空态的「重置筛选」仍是无图标纯文字', () => {
    const code = uiCodeOf(read(AUDIT))
    const blocks = buttonBlocks(code)

    const quick = blocks.filter((b) => /setQuickRange\(\d+\)/.test(attrOf(b.attrs, 'click') ?? ''))
    expect(quick.length, '时间快捷档不是三颗（结构变了就重判这一条，别静默放过）').toBe(3)
    for (const b of quick) {
      expect(visibleText(b.body), '快捷档有一颗没了文字').not.toBe('')
      expect(b.body, '快捷档被图标化了——计划 §5 明写这一档留文字').not.toContain('<el-icon')
    }

    const resets = blocks.filter((b) => attrOf(b.attrs, 'click') === 'resetFilters')
    expect(resets.length, '同 resetFilters 的按钮不是两颗（工具条一颗 + 空态一颗）').toBe(2)
    const dTier = resets.find((b) => attrOf(b.attrs, 'data-testid') !== 'audit-reset')
    expect(dTier, '空态的「重置筛选」不见了').toBeDefined()
    expect(visibleText(dTier!.body), '空态的「重置筛选」没了文字').not.toBe('')
    expect(dTier!.body, '空态的「重置筛选」被图标化了——计划 §5 的 D 档').not.toContain('<el-icon')

    expect(attrOf(blocks.map((b) => b.attrs).join(' '), 'aria-label'),
      'AuditLogPage 出现了 aria-label：本族全是图标+文字，有颗被改成了图标化').toBeNull()
  })
})

describe('Task 8「恢复默认」两处同字形（页级 + 导出模板行内）', () => {
  /**
   * 行内那 10 颗在 `v-for="key in templateKeys"` 里，源码只有**一处**
   * `<el-button :data-testid="`template-reset-${key}`">`；页级那颗在 `SettingsPage`。
   * 两处是同一个动作（恢复默认），字形必须都是 `RefreshLeft`，且**不许**再长出第二颗页级同名按钮
   * （Task 2 为此加了 `settings-actions` 收窄锚点，e2e 按 role+name 取的是页级那颗）。
   */
  it('导出模板行内那颗带 <RefreshLeft /> 且文案留在正文里', () => {
    const code = uiCodeOf(read(ETS))
    const rows = buttonBlocks(code).filter((b) => (attrOf(b.attrs, 'data-testid') ?? '')
      .includes('template-reset-'))
    expect(rows.length, '导出模板行内「恢复默认」不是 v-for 里那唯一一处（结构变了）').toBe(1)
    expect(rows[0].body, '行内「恢复默认」没有 <el-icon> 尺寸宿主').toMatch(/<el-icon\b/)
    expect(iconForm('RefreshLeft').test(rows[0].body), '行内「恢复默认」不是 <RefreshLeft />').toBe(true)
    const label = visibleText(rows[0].body)
    expect(label, '行内「恢复默认」的文字被删了').not.toBe('')
    /**
     * 页级那颗**不许**在这张卡里再出现一颗：Task 2 之所以给 `SettingsPage` 加
     * `settings-actions` 收窄锚点，就是因为「摘掉 emoji 前缀后同名同 role 的两处
     * 顶成 strict mode 歧义」。判据用行内那颗自己的文案去找同文按钮——文案是文件里的值，
     * 不是需求，改名时两边一起动。
     */
    const lookalikes = buttonBlocks(code).filter((b) => visibleText(b.body) === label)
    expect(lookalikes.length, '导出模板卡里长出了第二颗同名的页级按钮（e2e 会 strict mode 歧义）')
      .toBe(1)
  })

  it('SettingsPage 页级那颗仍是 RefreshLeft（两处同字形）', () => {
    const block = buttonBlocks(uiCodeOf(read(SETP)))
      .filter((b) => attrOf(b.attrs, 'click') === 'resetDefaults')
    expect(block.length, 'SettingsPage 的页级「恢复默认」不是唯一一颗').toBe(1)
    expect(iconForm('RefreshLeft').test(block[0].body), '页级「恢复默认」不再是 <RefreshLeft />')
      .toBe(true)
  })
})

describe('Task 8 e2e 锚点：按名取值的那几颗，字面量仍在 spec 里', () => {
  /**
   * 这一族全部是「图标 + 文字」，可访问名就是正文；`ErrorBanner` 的重试与审计页的
   * 查询/重置都被 e2e 直接按名点（`chart-error-state.spec.ts:55`、
   * `audit.spec.ts` 的 `{ name: '查询'|'重置', exact: true }`）。契约与 Task 7 同向：
   * 从产品码读出正文整串，再去 spec 里要求同一个字面量 —— 两边一起改照样绿，单边改红。
   */
  const PAIRS = [
    {
      file: ERRB,
      tid: 'error-banner-retry',
      spec: '../../e2e/analysis/chart-error-state.spec.ts',
      shape: (t: string) => new RegExp(`name:\\s*'${reEscape(t)}'`),
    },
    {
      file: AUDIT,
      tid: 'audit-query',
      spec: '../../e2e/admin/audit.spec.ts',
      shape: (t: string) => new RegExp(`name:\\s*'${reEscape(t)}',\\s*exact:\\s*true`),
    },
    {
      file: AUDIT,
      tid: 'audit-reset',
      spec: '../../e2e/admin/audit.spec.ts',
      shape: (t: string) => new RegExp(`name:\\s*'${reEscape(t)}',\\s*exact:\\s*true`),
    },
  ]
  for (const pair of PAIRS) {
    it(`${pair.spec.split('/').pop()} 仍按 ${pair.tid} 的正文整串取值`, () => {
      const block = siteOf(uiCodeOf(read(pair.file)), pair.tid, 'text')
      expect(block, `${pair.tid} 站点不在了`).toBeDefined()
      const text = visibleText(block!.body)
      expect(text, `${pair.tid} 的正文是空的（图标+文字那一档被改成图标化了）`).not.toBe('')
      expect(pair.shape(text).test(uiCodeOf(read(pair.spec))),
        `${pair.spec.split('/').pop()} 里再没有把「${text}」整串当 name 用的断言` +
        '（放宽成正则或删掉 exact 就是放行改文案）').toBe(true)
    })
  }
})
