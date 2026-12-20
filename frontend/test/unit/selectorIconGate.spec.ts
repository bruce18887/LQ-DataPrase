/**
 * T2：selector 族图标化的静态绊线（计划 2026-11-30 Task 6）。
 *
 * 层选 T2 而不是 T1/jsdom：判据全是「源码里那颗按钮的四要素齐不齐、图标与文案配没配对、
 * 文字 label 收没收干净」，`fs` + 正则读文件就能钉死（testing-gates §2；同族先例
 * `dataIconGate.spec.ts`）。真实点击仍触发原动作、状态翻转图标跟着翻，由 T3 池兜。
 *
 * **为什么这一批要捆在一起改**：四处 selector footer 本就是同一族（原分析 §3），
 * 改两处留两处，同屏就会长出两种 footer。所以下面「整族同进退」按**站点清单**逐个钉，
 * 不用 `toBeGreaterThan(0)`——一处站点替全站过关是 Task 3 评审 M-5 踩过的坑。
 *
 * **判据一律钉形状，不钉文案**（Task 3 / Task 4 各漏过一次 `toContain('某中文词')`：
 * 那个词同时出现在注释或 test 标题里，判据就测不出它声称在守的那次删除）。
 * 唯一出现「文案」的地方是 e2e 锚点段——那里钉的是**关系**：从产品码读出该站点 aria-label 的
 * 字面值，再去 spec 里要求同值的具名取值形状存在。两边一起改就绿，单边改就红。
 *
 * **本闸只管本批这 7 个文件**：`text circle → aria-label + data-testid` 的全站版是 Task 10。
 *
 * 判据 helper 一律从 `scripts/vue-source-scan.mjs` 取，本文件不重写 `uiCodeOf` /
 * `BAD_GLYPH` / `iconForm`——四份旧闸各抄了一份且 range 互不一致，别再交第五份拷贝。
 *
 * 跑：`cd frontend && npx vitest run test/unit/selectorIconGate.spec.ts`
 */
import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import {
  BAD_GLYPH,
  actionTipWrapping,
  attrOf,
  buttonBlocks,
  epNamedImports,
  hIconForm,
  hSiteWindow,
  hasBareAttr,
  iconForm,
  isTextCircle,
  nativeButtonBlocks,
  reEscape,
  siteOf,
  tooltipWrapping,
  uiCodeOf,
  visibleText,
} from '../../../scripts/vue-source-scan.mjs'

const read = (rel: string) => {
  const url = new URL(rel, import.meta.url)
  if (!existsSync(url)) throw new Error(`缺少文件 ${rel}`)
  return readFileSync(url, 'utf8')
}

const MATRIX = '../../src/pages/analysis/components/MatrixParamPicker.vue'
const COLSEL = '../../src/pages/data/components/browser/TestColumnSelector.vue'
const SERIAL = '../../src/pages/data/components/correlation/SerialSelector.vue'
const PARAM = '../../src/pages/data/components/export/ExportParamSelector.vue'
const BATCH = '../../src/pages/sftp/components/SftpBatchActions.vue'
const SRT = '../../src/pages/sftp/components/SearchResultsTable.vue'
const CHIPS = '../../src/pages/weight/components/WeightFilterChips.vue'
const FILES = [MATRIX, COLSEL, SERIAL, PARAM, BATCH, SRT, CHIPS]

/**
 * Task 7 的写域：卡片编辑 / 排序 / 跳转类小按钮（8 个文件）。
 * 与 Task 6 的 selector 族共用本闸的四要素 + 承接层判据，但**站点形状多一档**
 * （见 `SITES` 的 `kind: 'text'`）：这一族里有 7 颗按计划「加图标不删文字」，
 * 文案仍在正文里，所以既不需要 aria-label 也不需要 tooltip 承接层。
 *
 * 这一族的**附加**判据（字形不许串族 / 旧文案不许回来 / 假字形清零 / e2e 契约 /
 * FileRowActions 的 Step 0 迁移）住在兄弟文件 `cardActionIconGate.spec.ts`：
 * 全塞进本文件会顶破 600 行红线（计划约束 7 不许往 EXEMPT 加条目），
 * 但**四要素与承接层的逐站点检查只在这里有一份**——两族共用同一个 `SITES` 循环。
 *
 * 文件名里的 `selector` 在 Task 7 之后已是历史名（两族共用），Task 10 收口时收拾。
 */
const EGC = '../../src/pages/data/components/export/ExportGroupingCard.vue'
const FLT = '../../src/pages/data/components/FileListTab.vue'
const SSP = '../../src/pages/sftp/SftpSearchPage.vue'
const CTB = '../../src/pages/data/components/combination/CombinationToolbar.vue'
const PSEL = '../../src/pages/analysis/components/ParamSelector.vue'
const ADLG = '../../src/components/layout/AccountDialog.vue'
const FFC = '../../src/pages/data/components/correlation/FileCorrelationControls.vue'
const DBAG = '../../src/pages/data/DataBrowserAgGrid.vue'

/** Task 8 的写域：刷新 / 重试 / 重置 / 下载族（6 个页面 + 共享错误横幅）。 */
const AFILES = '../../src/pages/admin/AdminFiles.vue'
const AUDIT = '../../src/pages/admin/AuditLogPage.vue'
const ERRB = '../../src/components/common/ErrorBanner.vue'
const ANLP = '../../src/pages/analysis/AnalysisPage.vue'
const SPCP = '../../src/pages/spc/SpcPage.vue'
const ALS = '../../src/pages/settings/components/AnalysisLayoutSettings.vue'

/** Task 12a：SFTP 搜索条件的「存为预设」——自制 Preset（书签绶带），D 档文字必须留。 */
const SC = '../../src/pages/sftp/components/SearchCriteria.vue'

/** 四个 selector footer：同一族，缺一个就是半屏改造。 */
const FOOTERS = [MATRIX, COLSEL, SERIAL, PARAM]

/**
 * 本批全部图标化站点。`kind` 决定四要素里哪几项适用：
 * - `el`：`text circle size="small"` + aria-label + data-testid + `<el-tooltip>` 同文案
 * - `native`：原生 `<button>` 保持元素语义（Task 6 裁定：别为了套 el-button 范式改 DOM），
 *   「同文案」改由 `title` 承担，尺寸沿用 `.text-action` 既有样式
 * - `text`：图标 + **保留文字**（Task 7 加的那一档：破坏性/确认类、工具条 CTA、导航按钮）。
 *   文案还在正文里 ⇒ 不需要 aria-label（可访问名就是那段文字，e2e 的 `getByRole(name)` 照旧成立），
 *   也不该套承接层（承接层存在的理由是「文案被搬走了」）。这一档**钉住文字不许删**。
 * `handler` 钉的是「点下去仍接原来的动作」——只画不接是约束 9 点名的失败方式。
 */
const SITES = [
  { file: MATRIX, tid: 'matrix-action-select-all', icon: 'Select', kind: 'el', handler: 'selectAllVisible' },
  { file: MATRIX, tid: 'matrix-action-clear', icon: 'Remove', kind: 'el', handler: "emit('update:selected', [])" },
  { file: COLSEL, tid: 'col-action-select-all', icon: 'Select', kind: 'el', handler: 'selectAll' },
  { file: COLSEL, tid: 'col-action-clear', icon: 'Remove', kind: 'el', handler: 'clearAll' },
  { file: SERIAL, tid: 'serial-action-select-all', icon: 'Select', kind: 'el', handler: 'selectAll' },
  { file: SERIAL, tid: 'serial-action-clear', icon: 'Remove', kind: 'el', handler: 'clearAll' },
  { file: PARAM, tid: 'param-action-select-all', icon: 'Select', kind: 'el', handler: 'selectAll' },
  { file: PARAM, tid: 'param-action-clear', icon: 'Remove', kind: 'el', handler: 'clearAll' },
  { file: BATCH, tid: 'batch-action-invert', icon: 'SemiSelect', kind: 'el', handler: "emit('invert')" },
  { file: SRT, tid: 'sftp-results-expand-all', icon: 'CaretBottom', kind: 'el', handler: 'expandAll' },
  { file: SRT, tid: 'sftp-results-collapse-all', icon: 'CaretTop', kind: 'el', handler: 'collapseAll' },
  { file: SRT, tid: 'sftp-results-select-all', icon: 'Select', kind: 'el', handler: 'toggleSelectAll' },
  { file: CHIPS, tid: 'weight-action-select-all', icon: 'Select', kind: 'native', handler: 'selectAll' },
  { file: CHIPS, tid: 'weight-action-clear', icon: 'Remove', kind: 'native', handler: 'clearAll' },

  // ── Task 7：卡片编辑 / 排序 / 跳转 ──────────────────────────────────
  // 分类卡的行内可逆动作：排序与删除（`gi === 0` / 末项 的禁用态靠承接层兜文案）
  { file: EGC, tid: 'export-group-move-up', icon: 'ArrowUpBold', kind: 'el', handler: 'moveGroup(gi, -1)' },
  {
    file: EGC,
    tid: 'export-group-move-down',
    icon: 'ArrowDownBold',
    kind: 'el',
    handler: 'moveGroup(gi, 1)',
  },
  { file: EGC, tid: 'export-group-remove', icon: 'Delete', kind: 'el', handler: 'removeGroup(gi)' },
  { file: EGC, tid: 'export-group-remove-pattern', icon: 'Delete', kind: 'el', handler: 'removePattern(gi, pi)' },
  { file: EGC, tid: 'export-group-add-pattern', icon: 'Plus', kind: 'el', handler: 'addPattern(gi)' },
  /**
   * Task 12b（A2）：`+ 添加分类` 是这张卡的**主入口**（新建一个分类），
   * 一颗 24px 圆钮太轻——退回「图标 + 文字」档（约束 4 的工具条 CTA），与
   * `AccountDialog` 的「更改头像 / 移除头像」同一形态。同屏的 `+ 条件` 是行内
   * 可逆动作，保持 `kind: 'el'`，两颗不是同一档。
   */
  { file: EGC, tid: 'export-group-add', icon: 'Plus', kind: 'text', handler: 'addGroup' },
  { file: FLT, tid: 'filelist-clear-filters', icon: 'Delete', kind: 'el', handler: 'clearFilters' },
  { file: SSP, tid: 'sftp-search-clear-finished', icon: 'Delete', kind: 'el', handler: 'store.clearFinished()' },
  { file: CTB, tid: 'combination-rename', icon: 'EditPen', kind: 'el', handler: "emit('rename')" },
  { file: CTB, tid: 'combination-open-gage', icon: 'SetUp', kind: 'text', handler: "emit('open-report', 'gage')" },
  {
    file: CTB,
    tid: 'combination-open-buyoff',
    icon: 'Tools',
    kind: 'text',
    handler: "emit('open-report', 'buyoff')",
  },
  { file: PSEL, tid: 'param-action-prev', icon: 'ArrowLeft', kind: 'el', handler: 'onPrev' },
  { file: PSEL, tid: 'param-action-next', icon: 'ArrowRight', kind: 'el', handler: 'onNext' },

  // 加图标不删文字（破坏性/确认类、工具条 CTA、导航）
  { file: CTB, tid: 'combination-delete', icon: 'Delete', kind: 'text', handler: "emit('delete')" },
  { file: ADLG, tid: 'account-avatar-change', icon: 'CameraFilled', kind: 'text', handler: 'pickAvatar' },
  { file: ADLG, tid: 'account-avatar-remove', icon: 'Delete', kind: 'text', handler: 'removeAvatar' },
  { file: FFC, tid: 'correlation-action-analyze', icon: 'DataAnalysis', kind: 'text', handler: "emit('analyze')" },
  { file: FFC, tid: 'correlation-action-export', icon: 'Download', kind: 'text', handler: "emit('export')" },
  { file: SSP, tid: 'sftp-search-goto-connect', icon: 'Right', kind: 'text', handler: 'goConnect' },
  { file: DBAG, tid: 'browser-goto-files', icon: 'Right', kind: 'text', handler: "emit('goto-files')" },

  // ── Task 8：刷新 / 重试 / 重置 / 下载族 ────────────────────────────
  /**
   * 全族走 `kind: 'text'`（图标 + 文字），**不是**行内的 `text circle`：
   * - 刷新对齐页面里已存在的 `BatchSummaryBar.vue:20`（`Refresh` + 刷新），
   *   重置/恢复默认对齐 `FileSearchBar.vue:33`（`RefreshLeft` + 重置）——
   *   同屏长出第二种形态正是 Task 8 派单 Step 2 明令要避免的；
   * - 查询是工具条主 CTA（约束 4：加图标不删文字）；
   * - 重试与刷新同族，选同一形态（`SystemPathsSettings` 的 `RefreshRight` + 立即重启
   *   已是 Task 2 落地的图标+文字先例）。
   *
   * 两颗查询按钮没有 `@click`——它们的动作通道是表单提交（`native-type="submit"`），
   * 所以 handler 钉 `null`，提交语义由 `cardActionIconGate` 的族内附加判据单独钉。
   */
  { file: AFILES, tid: 'admin-files-query', icon: 'Search', kind: 'text', handler: null },
  { file: AFILES, tid: 'admin-files-refresh', icon: 'Refresh', kind: 'text', handler: 'refresh' },
  { file: AUDIT, tid: 'audit-reset', icon: 'RefreshLeft', kind: 'text', handler: 'resetFilters' },
  { file: AUDIT, tid: 'audit-query', icon: 'Search', kind: 'text', handler: null },
  { file: AUDIT, tid: 'audit-refresh', icon: 'Refresh', kind: 'text', handler: 'refresh' },
  { file: ERRB, tid: 'error-banner-retry', icon: 'RefreshRight', kind: 'text', handler: "emit('retry')" },
  { file: ANLP, tid: 'analysis-files-retry', icon: 'RefreshRight', kind: 'text', handler: 'loadFiles' },
  { file: SPCP, tid: 'spc-files-retry', icon: 'RefreshRight', kind: 'text', handler: 'loadFiles' },
  {
    file: SRT,
    tid: 'sftp-results-download',
    icon: 'Download',
    kind: 'text',
    handler: "emit('download', selectedPaths)",
  },
  { file: ALS, tid: 'chart-memory-reset', icon: 'RefreshLeft', kind: 'text', handler: 'onResetLayout' },
]

/**
 * Task 12a 的「存为预设」**不进上面的 SITES 循环**：它同屏前面有一颗自闭合的
 * `<el-button … />`（预设删除），而 `buttonBlocks` 的正则要求有 `</el-button>` 收尾，
 * 那颗自闭合标签会把下一个 `</el-button>` 当成自己的闭合——`siteOf` 在这个文件里
 * 取不到 preset-save 这个 tid。改内核（让 `buttonBlocks` 认 `/>`）会同时动五份闸的
 * 判据口径，不在本批写域内；这里改为按**整颗按钮**取块，判据内容与四要素那一档等价。
 */
describe('Task 12a：SFTP「存为预设」加自制书签图标（D 档文字与 handler 不动）', () => {
  const buttonOf = () => {
    const m = /<el-button\b[^>]*data-testid="sftp-search-preset-save"[^>]*>([\s\S]*?)<\/el-button>/.exec(
      uiCodeOf(read(SC)),
    )
    expect(m, '「存为预设」那颗按钮不见了（或 data-testid 被改名）').toBeTruthy()
    return { attrs: m![0].slice(0, m![0].indexOf('>')), body: m![1] }
  }

  it('图标位是带 aria-hidden 的 <el-icon> + <Preset />，文字「存为预设」仍在', () => {
    const { body } = buttonOf()
    expect(body, '图标没有 <el-icon> 尺寸宿主').toMatch(/<el-icon\b[^>]*aria-hidden="true"/)
    expect(iconForm('Preset').test(body), '图标不是 <Preset />').toBe(true)
    expect(visibleText(body), '这是 D 档按钮：文字不许删').toBe('存为预设')
  })

  it('@click 仍接原来的动作', () => {
    const { attrs } = buttonOf()
    expect(attrOf(attrs, 'click'), '存为预设的 @click 被改了').toBe('onSavePreset')
  })
})

/** 本批被换成图标的纯文字 label（只用于「按钮正文里不许再出现」的反向判据） */
const FAMILY_WORDS = ['全选', '清空', '反选', '全部展开', '全部折叠']

/** 按 data-testid 取该站点那颗按钮由内核的 `siteOf` 提供（Task 10 Step 0 ②：两个旧闸曾逐字抄了两遍） */

describe('四要素齐：逐站点钉图标位 + 可访问名 + data-testid + 同文案出口（Task 7 起多一档图标+文字）', () => {
  for (const site of SITES) {
    it(`${site.tid} 图标就位、文案有出口、handler 不变`, () => {
      const code = uiCodeOf(read(site.file))
      const block = siteOf(code, site.tid, site.kind)
      expect(block, `${site.file} 里没有 data-testid="${site.tid}" 的按钮`).toBeDefined()
      const attrs = block!.attrs

      if (site.kind === 'text') {
        /**
         * 图标 + 文字那一档（Task 7）：文字**必须还在**——它同时是本档三颗的全部理由
         * （删除组合=破坏性确认位、分析/导出=工具条 CTA、去连接/去列表=导航）
         * 和 e2e `getByRole(name)` 的可访问名来源。删了文字就同时坏掉 UI 与 e2e，
         * 所以判据是「正文非空」这个**形状**，不是某句中文（注释里也有这些词）。
         */
        expect(visibleText(block!.body), `${site.tid} 的文字被删了——它是加图标不删文字的那一档`)
          .not.toBe('')
        // 尺寸宿主按**标签名**判，不按字面 `<el-icon>`：`<el-icon aria-hidden="true">`
        // 是更正确的写法，旧的字面串会把它判红（Task 10 Step 0 ⑤）。
        // 用 `\b` 而不是 `(?![\w-])` 是因为 EP 没有 `el-icon-*` 这种撞名标签，
        // 与 `buttonBlocks` 要避的 `<el-button-group>` 不同族。
        expect(block!.body, `${site.tid} 的图标没有 <el-icon> 尺寸宿主`).toMatch(/<el-icon\b/)
        expect(attrOf(attrs, 'aria-label'), `${site.tid} 保留了文字，不该再写死 aria-label`)
          .toBeNull()
      } else if (site.kind === 'el') {
        const label = attrOf(attrs, 'aria-label')
        expect(label, `${site.tid} 缺 aria-label（图标按钮没有可访问名）`).toBeTruthy()
        for (const cls of ['text', 'circle']) {
          expect(hasBareAttr(attrs, cls), `${site.tid} 少了 ${cls}（行内范式的四要素口径）`).toBe(true)
        }
        expect(attrOf(attrs, 'size'), `${site.tid} 没写 size="small"`).toBe('small')
        /**
         * 文案出口两种写法都合规（Finding 2 之后）：
         * - `<ActionTip label>`：tooltip 与禁用态 title 兜底由共享承接层一起给（本批 11 处禁用态站点）
         * - `<el-tooltip :content>`：按钮不带 `:disabled` 时直接包 tooltip 就够（`SftpBatchActions` 那颗）
         * 两者的**同文案关系**都由下面这条钉：承接层取到的串必须与 `aria-label` 逐字相同。
         * 到底该走哪一种由「禁用态」那一组判据决定，不在这里重复。
         */
        const tip = tooltipWrapping(code, site.tid)
        const wrap = actionTipWrapping(code, site.tid)
        expect(tip || wrap, `${site.tid} 既没被 <el-tooltip> 也没被 <ActionTip> 包住`).toBeDefined()
        const wording = wrap ? attrOf(wrap.attrs, 'label') : attrOf(tip!.attrs, 'content')
        expect(wording, `${site.tid} 的承接层没有 label/content 属性（文案没有出口）`).toBeTruthy()
        expect(wording, `${site.tid}：tooltip 文案与 aria-label 不是同一串`).toBe(label!)
        expect(visibleText(block!.body),
          `${site.tid} 正文还剩文字（图标化=视觉删字，文案进 aria-label）`).toBe('')
      } else {
        // 原生 button：尺寸走 .text-action 既有样式，同文案走 title
        const label = attrOf(attrs, 'aria-label')
        expect(label, `${site.tid} 缺 aria-label（图标按钮没有可访问名）`).toBeTruthy()
        expect(attrOf(attrs, 'class'), `${site.tid} 丢了 text-action 类（它才是尺寸出口）`)
          .toContain('text-action')
        expect(attrOf(attrs, 'title'), `${site.tid} 缺 title（原生按钮的 tooltip 通道）`).toBe(label!)
        expect(attrs, `${site.tid} 用内联 :size / style 造尺寸（Task 6 裁定：不新写 px）`)
          .not.toMatch(/:size=|\bstyle="/)
        expect(visibleText(block!.body),
          `${site.tid} 正文还剩文字（图标化=视觉删字，文案进 aria-label）`).toBe('')
      }

      expect(iconForm(site.icon).test(block!.body), `${site.tid} 图标位不是 <${site.icon} />`)
        .toBe(true)
      expect(attrOf(attrs, 'click'), `${site.tid} 的 @click 不再是 ${site.handler}`)
        .toBe(site.handler)
    })
  }
})

describe('禁用态必须有 tooltip 承接层（Finding 2：图标化后 tooltip 是文案唯一出口）', () => {
  /**
   * 逐站点按**形状**判，不数总数（Task 3 评审 M-5：一处代表全站过关）。
   * 判据链：按钮带 `disabled` ⇒ 外层必须套 `<ActionTip>`，且承接层的 `:disabled`
   * 与按钮的 `:disabled` **逐字同串**——两层各写一遍正是漂移入口（改了按钮忘了兜底层，
   * 禁用态就又不弹了，而静态闸只看「有没有 span」照样绿）。
   * 不带 `disabled` 的站点反过来**不许**套承接层：白多一层 span，也让「谁需要兜底」不可读。
   */
  for (const site of SITES) {
    it(`${site.tid} 的 disabled 与承接层同进退`, () => {
      const code = uiCodeOf(read(site.file))
      const block = siteOf(code, site.tid, site.kind)
      expect(block, `${site.file} 里没有 ${site.tid}`).toBeDefined()
      const disabled = attrOf(block!.attrs, 'disabled')
      const wrap = actionTipWrapping(code, site.tid)
      if (!disabled || site.kind === 'text') {
        /**
         * 两种「不该有承接层」：
         * - 不带 `:disabled`：兜底没有对象（白多一层 span，也让「谁需要兜底」不可读）
         * - **图标+文字那一档**：文案还在正文里，禁用态也读得到，承接层没有存在理由。
         *   这一条同时防止把「加图标不删文字」悄悄改成图标化（改了就两处一起红）。
         */
        expect(wrap, `${site.tid} 不该套 <ActionTip>` +
          (site.kind === 'text' ? '（文案还在正文里，禁用态也读得到）' : '（不带 :disabled，兜底无对象）'))
          .toBeUndefined()
        return
      }
      expect(wrap, `${site.tid} 带 :disabled="${disabled}" 却没有承接层——禁用的 el-button ` +
        '不派发鼠标事件，EP tooltip 不弹，图标化后文案就彻底没有出口了').toBeDefined()
      expect(attrOf(wrap!.attrs, 'disabled'),
        `${site.tid}：承接层的 :disabled 与按钮的 :disabled 不同源（两处会各改各的）`).toBe(disabled)
    })
  }

  /**
   * 承接层本体的行为契约。`title` 只在禁用态给，是锚点 `FileRowActions.vue:16–18` 的口径，
   * 也已被 e2e 逐字钉住（`file-actions.spec.ts:71` 禁用态读到 title、
   * `file-hidden.spec.ts:172` 启用态断 title 为空）；这里把同一条契约钉到共享组件上，
   * 免得有人「顺手把 title 改成恒给」让十处站点同时长出重影。
   */
  it('ActionTip 本体：title 只跟 disabled 走、label 同时喂 tooltip、类名是间距钩子', () => {
    const src = read('../../src/components/common/ActionTip.vue')
    expect(/:title="disabled \? label : undefined"/.test(src),
      'title 必须只在 disabled 时给（恒给会与 EP tooltip 重影）').toBe(true)
    expect(/<el-tooltip[^>]*:content="label"/.test(src), 'label 必须同时是 tooltip 文案').toBe(true)
    expect(/class="action-tip"/.test(src), '类名是各页收紧相邻间距的钩子（TestColumnSelector/SerialSelector）').toBe(true)
  })
})

describe('整族同进退', () => {
  it('四个 selector footer 各自成对地有 Select + Remove', () => {
    for (const file of FOOTERS) {
      const code = uiCodeOf(read(file))
      const blocks = buttonBlocks(code)
      const sel = blocks.find((b) => /select-all$/.test(attrOf(b.attrs, 'data-testid') ?? ''))
      const clr = blocks.find((b) => /(^|-)clear$/.test(attrOf(b.attrs, 'data-testid') ?? ''))
      expect(sel, `${file} 的 footer 没有全选图标位`).toBeDefined()
      expect(clr, `${file} 的 footer 没有清空图标位`).toBeDefined()
      // 同族字形必须一致：全选只能 Select、清空只能 Remove（别有人换 Close / Delete）
      expect(iconForm('Select').test(sel!.body), `${file} 的全选位不是 Select`).toBe(true)
      expect(iconForm('Remove').test(clr!.body), `${file} 的清空位不是 Remove`).toBe(true)
      for (const forbidden of ['Close', 'Delete', 'CircleClose']) {
        expect(iconForm(forbidden).test(sel!.body + clr!.body),
          `${file} 用了 ${forbidden}——Close=关闭、Delete=回收站（约束 5：字形语义全站唯一）`)
          .toBe(false)
      }
    }
  })

  it('sftp 工具条三颗同批落地', () => {
    const code = uiCodeOf(read(SRT))
    for (const tid of ['sftp-results-expand-all', 'sftp-results-collapse-all', 'sftp-results-select-all']) {
      expect(siteOf(code, tid, 'el'), `sftp 工具条缺 ${tid}`).toBeDefined()
    }
  })
})

describe('纯文字 label 已收干净（反向钉：按钮正文里不许再有族词）', () => {
  for (const file of FILES) {
    it(`${file.split('/').pop()} 没有任何按钮正文是族词纯文字`, () => {
      const code = uiCodeOf(read(file))
      const texts = [...buttonBlocks(code), ...nativeButtonBlocks(code)]
        .map((b) => visibleText(b.body))
      for (const word of FAMILY_WORDS) {
        expect(texts.filter((t) => t === word),
          `${file} 还留着正文为「${word}」的按钮（同族必须一起换成图标）`).toEqual([])
      }
    })
  }
})

describe('带 text circle 的按钮必须同带 aria-label 与 data-testid（本批 7 文件；全站版在 Task 10）', () => {
  for (const file of FILES) {
    it(`${file.split('/').pop()} 没有裸图标按钮`, () => {
      const code = uiCodeOf(read(file))
      const circles = [...buttonBlocks(code), ...nativeButtonBlocks(code)]
        .filter((b) => isTextCircle(b.attrs))
      // 防空转：本批除 weight chips（原生 button，不吃 el-button 的 text circle 范式）
      // 外，每个文件都至少有一颗 text circle 图标按钮。
      if (file !== CHIPS) {
        expect(circles.length, `${file} 一个 text circle 都没有——这条判据空转`).toBeGreaterThan(0)
      }
      for (const b of circles) {
        const head = b.attrs.trim().replace(/\s+/g, ' ').slice(0, 90)
        expect(attrOf(b.attrs, 'aria-label'), `text circle 却无 aria-label：${head}`).toBeTruthy()
        expect(attrOf(b.attrs, 'data-testid'), `text circle 却无 data-testid：${head}`).toBeTruthy()
      }
    })
  }
})

describe('h() 渲染点的树形指示（SearchResultsTable:298，原分析漏记的一条）', () => {
  /**
   * 这里**不能**复用 `iconForm`：twisty 由 AG Grid 的 cellRenderer 在 `<script>` 里
   * `h()` 出来，模板里既没有 `<CaretRight />` 也没有 `<component :is>`，两种模板写法
   * 恒不命中——拿 `iconForm` 判它等于一条恒假判据（Task 4 评审 F1 同源：假绿的根因是
   * 判据根本不咬目标形态）。所以另立谓词 `hIconForm`：钉 `h(X)` 这个**调用形态**，
   * 即图标组件对象真被交给渲染函数。退回 `h('span', …, '▶')` 字符串 → 红；只 import 不接 → 红。
   *
   * 取块用内核的 `hSiteWindow`（`indexOf + 定长窗口`）而不是正则，因为 `class: 'srt-twisty'`
   * 既可能在 `h(ElIcon` 之前也可能在其后（属性顺序不是需求），硬钉顺序就是无谓的脆弱。
   * Task 10 Step 0 ② 把它收进内核，本文件只传标记。
   */
  const block = hSiteWindow(uiCodeOf(read(SRT)), "'srt-twisty'")

  it('twisty 走 h(ElIcon) + CaretRight/CaretBottom，与同文件展开折叠同族', () => {
    expect(block, "找不到 h(...) 里的 'srt-twisty' 挂载点（改结构要同步改本判据）").not.toBe('')
    expect(block.includes('h(ElIcon'), 'twisty 没有包 h(ElIcon, …)（裸 h(CaretRight) 会丢掉尺寸宿主）')
      .toBe(true)
    for (const icon of ['CaretRight', 'CaretBottom']) {
      expect(hIconForm(icon).test(block), `twisty 没用 ${icon}（还是字符串字形？）`).toBe(true)
    }
    expect(block, 'twisty 的两态分支不再读 collapsed').toMatch(/collapsed\.value\.has/)
  })

  it('ElIcon 从 element-plus 显式 import（h() 不吃全局注册，漏了就是运行时炸）', () => {
    const raw = read(SRT)
    expect(/import\s*\{[^}]*\bElIcon\b[^}]*\}\s*from\s*'element-plus'/.test(raw),
      "ElIcon 必须从 element-plus 显式 import（先例 UphCard.vue:35）——h('el-icon') 与全局注册都取不到组件对象")
      .toBe(true)
    const names = epNamedImports(uiCodeOf(raw)) ?? []
    for (const icon of ['CaretRight', 'CaretBottom']) expect(names, `SRT 没 import ${icon}`).toContain(icon)
  })
})

describe('计数仍在 DOM 可读（SearchResultsTable 的全选那颗带 (N)）', () => {
  /**
   * 计划点名：`(N)` 不许只塞 tooltip。判据钉**形状**而不是那句中文：
   * 模板里必须有一处 `{{ selectedPaths.length }}` 文本插值——文本节点才会朗读出来，
   * 搬进 `title=` / `aria-label=` 就测不到这一条。
   */
  it('selectedPaths.length 仍以文本插值落在 DOM 里，且 label 绑的是同一个翻转源', () => {
    const code = uiCodeOf(read(SRT))
    expect(/\{\{\s*selectedPaths\.length\s*\}\}/.test(code),
      '计数没有可见文本出口（搬进 tooltip/aria 就是把它藏了）').toBe(true)
    const label = attrOf(siteOf(code, 'sftp-results-select-all', 'el')!.attrs, 'aria-label')
    expect(label, '全选那颗连 aria-label 都没有').toBeTruthy()
    expect(label, ':aria-label 绑的表达式不含 selectedPaths.length → 状态翻转不改名')
      .toMatch(/selectedPaths\.length/)
  })
})

describe('假字形清零（本批 7 文件）', () => {
  for (const file of FILES) {
    it(`${file.split('/').pop()} 正文里没有位图/几何假字形`, () => {
      const hits = (uiCodeOf(read(file)).match(BAD_GLYPH) ?? [])
        .map((c: string) => `U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`)
      expect(hits, `${file} 仍含 ${hits.join(' ')}`).toEqual([])
    })
  }
})

describe('图标按名具名 import（空判据的反面教材是 toContain("@element-plus/icons-vue")）', () => {
  const REQUIRED = {
    [MATRIX]: ['Select', 'Remove'],
    [COLSEL]: ['Select', 'Remove'],
    [SERIAL]: ['Select', 'Remove'],
    [PARAM]: ['Select', 'Remove'],
    [BATCH]: ['SemiSelect'],
    [SRT]: ['CaretBottom', 'CaretTop', 'CaretRight', 'Select'],
    [CHIPS]: ['Select', 'Remove'],
  }
  for (const [rel, icons] of Object.entries(REQUIRED)) {
    it(`${rel.split('/').pop()} 具名 import 了 ${icons.join('/')}`, () => {
      const names = epNamedImports(uiCodeOf(read(rel)))
      expect(names, `${rel} 没有任何 @element-plus/icons-vue 具名 import`).not.toBeNull()
      for (const icon of icons) expect(names!, `${rel} 没 import ${icon}`).toContain(icon)
    })
  }

  /**
   * 自制件不在 EP 包里，`epNamedImports` 看不见 `Preset`：只钉 `<Preset />` 形状的话，
   * 「谁用谁 import」没有任何判据。这里钉相对 import 路径（本仓无 `@` 别名）。
   */
  it('SearchCriteria 的 Preset 走 icons/ 相对 import（EP 包外，具名判据看不见）', () => {
    expect(uiCodeOf(read(SC)), 'SearchCriteria 没 import components/icons/Preset.vue').toContain(
      'components/icons/Preset.vue',
    )
  })
})

describe('e2e 锚点形状：可访问名是本批与 T3 的契约', () => {
  /**
   * Task 6 裁定：优先保留 `aria-label` 让 `getByRole(name)` 原样绿，而不是改写断言。
   * 这条判据把「保留」钉成**关系**：从产品码读该站点 aria-label 的字面值，再要求对应 spec
   * 里存在把同一串当 name 字面量用的具名取值形状。
   * - 单边改 aria-label 而没改 spec → 红（本批的契约断了）
   * - 把 spec 锚点放宽成正则 / `.first()` 绕过严格模式 → 红（Task 2 的正解是加容器锚点）
   * 两边一起改仍然绿——这正是要的性质（Task 4 评审 F1 的修法）。
   */
  const PAIRS = [
    { file: MATRIX, tid: 'matrix-action-clear', spec: '../../e2e/analysis/correlation-inline.spec.ts' },
    { file: SERIAL, tid: 'serial-action-select-all', spec: '../../e2e/data/file-correlation.spec.ts' },
    { file: SERIAL, tid: 'serial-action-clear', spec: '../../e2e/data/file-correlation.spec.ts' },
    { file: CHIPS, tid: 'weight-action-clear', spec: '../../e2e/weight/weight-plot.spec.ts' },
    { file: CHIPS, tid: 'weight-action-select-all', spec: '../../e2e/weight/weight-plot.spec.ts' },
  ]
  for (const pair of PAIRS) {
    it(`${pair.spec.split('/').pop()} 仍以 ${pair.tid} 的 aria-label 具名取值`, () => {
      const block = siteOf(uiCodeOf(read(pair.file)), pair.tid, 'el') ??
        siteOf(uiCodeOf(read(pair.file)), pair.tid, 'native')
      expect(block, `${pair.tid} 站点不在了`).toBeDefined()
      const label = attrOf(block!.attrs, 'aria-label')
      expect(label, `${pair.tid} 没有静态 aria-label 字面值，e2e 的按名断言会失去目标`).toBeTruthy()

      const spec = uiCodeOf(read(pair.spec))
      const shape = new RegExp(
        `getByRole\\(\\s*'button',\\s*\\{\\s*name:\\s*'${reEscape(label!)}'\\s*\\}`,
      )
      expect(shape.test(spec),
        `${pair.spec.split('/').pop()} 里再没有把「${label}」整串当 name 字面量的 getByRole 断言` +
        '（放宽成正则就是放行改名）').toBe(true)
      // 反向只针对**这颗锚点**：整文件禁 `.first()` 会在别人合法用 .first() 时误红
      // （Task 4 评审同源）。要拦的是「拿 .first() 撞开严格模式」这一形态。
      const loosened = new RegExp(
        `getByRole\\(\\s*'button',\\s*\\{\\s*name:\\s*'${reEscape(label!)}'\\s*\\}\\s*\\)\\s*\\.first\\(\\)`,
      )
      expect(loosened.test(spec),
        `${pair.spec.split('/').pop()} 给「${label}」这颗加了 .first()——该加容器锚点而不是放宽`)
        .toBe(false)
    })
  }

  /**
   * `view-data.spec.ts:760` 是全批唯一**必须改**的断言：它原本按正文文字取按钮
   * （`filter({ hasText: '清空' })`），图标化后正文为空，不改就永远点不到。
   * 判据钉两点：改用 testid 具名取值、且仍锚在 `COL_POPPER` 容器里——容器锚点是
   * 严格模式撞车的正解，别拿 `.first()` 顶掉它。
   */
  it('view-data 的 col footer 清空那颗按 testid 取，且留在 COL_POPPER 容器锚里', () => {
    const spec = uiCodeOf(read('../../e2e/data/view-data.spec.ts'))
    expect(/getByTestId\(\s*'col-action-clear'\s*\)/.test(spec),
      'view-data 还在按正文文字取清空那颗（图标化后 hasText 取不到东西）').toBe(true)
    expect(/COL_POPPER[\s\S]{0,200}getByTestId\(\s*'col-action-clear'\s*\)/.test(spec),
      '清空那颗脱离了 COL_POPPER 容器锚——正退出动画里会挑错面板').toBe(true)
    expect(/hasText:\s*'清空'/.test(spec), '还留着按正文文字取清空的旧写法').toBe(false)
  })
})

describe('不动的东西：DOM 语义与 D 档文字', () => {
  it('WeightFilterChips 仍是原生 button（不为套 el-button 改元素语义）', () => {
    const code = uiCodeOf(read(CHIPS))
    expect(buttonBlocks(code), 'WeightFilterChips 被换成了 el-button').toEqual([])
    const tids = nativeButtonBlocks(code).map((b) => attrOf(b.attrs, 'data-testid'))
    expect(tids).toContain('weight-action-select-all')
    expect(tids).toContain('weight-action-clear')
  })

  it('footer 的 Enter 全选提示文字仍在（那是 hint，不是本批的按钮 label）', () => {
    for (const file of [COLSEL, SERIAL, PARAM]) {
      expect(/按 Enter 全选/.test(uiCodeOf(read(file))),
        `${file} 的 match-hint 被顺手改了（D 档文字，e2e 逐字钉着）`).toBe(true)
    }
  })

  it('SftpBatchActions 的全选 checkbox 正文不在本批写域（只动那颗反选）', () => {
    const code = uiCodeOf(read(BATCH))
    const box = /<el-checkbox\b[\s\S]*?<\/el-checkbox>/.exec(code)
    expect(box, 'SftpBatchActions 的全选 checkbox 没了？').not.toBeNull()
    expect(visibleText(box![0]), 'checkbox 的正文被顺手删了').toBe('全选')
  })

  it('BatchDataTab 的 全部展开/折叠 仍带文字（Task 7/8 的地盘，本批不越面）', () => {
    const code = uiCodeOf(read('../../src/pages/data/components/BatchDataTab.vue'))
    // 那颗的 testid 是 `:data-testid="'batch-toggle-all'"` 动态绑定，按值子串取，别赌绑定形态
    const site = buttonBlocks(code).find((b) => (attrOf(b.attrs, 'data-testid') ?? '').includes('batch-toggle-all'))
    expect(site, 'batch-toggle-all 不见了').toBeDefined()
    expect(visibleText(site!.body)).toMatch(/全部(展开|折叠)/)
  })
})
