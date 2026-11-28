/**
 * 查看数据 ag-grid 的列定义与单元格着色（纯函数，T2 直接单测）。
 *
 * 着色优先级：红（__fail_cells__：bin!=1 且严格越限）> 橙
 * （__borderline_cells__：bin!=1 且值恰好等于真规格窗端点）> 无。
 * 两套数组都由 /browse/ 与 data 并行下发。
 */

export interface BrowserColMeta {
  unit: string
  min: string
  max: string
  valid_count?: number
  only_item_fail_count?: number
  total_fail_count?: number
}

export interface BrowserRowData {
  __fail_cells__?: string[]
  __borderline_cells__?: string[]
}

export interface BrowserCellStyleParams {
  data?: BrowserRowData | null
  colDef?: { field?: string }
}

export type BrowserCellStyle = Record<string, string> | null

const RED_LIGHT: BrowserCellStyle = {
  backgroundColor: 'var(--error-2)',
  color: '#ffffff',
  fontWeight: 'bold',
}
const RED_DARK: BrowserCellStyle = {
  backgroundColor: '#b91c1c',
  color: '#fecaca',
  fontWeight: 'bold',
}
// 亮橙 + 深字：light/dark 都保持 ≥4.5:1 对比度，同时与红色明确区分
const ORANGE_LIGHT: BrowserCellStyle = {
  backgroundColor: '#f59e0b',
  color: '#451a03',
  fontWeight: 'bold',
}
const ORANGE_DARK: BrowserCellStyle = {
  backgroundColor: '#f9a825',
  color: '#451a03',
  fontWeight: 'bold',
}

export function browserCellStyle(
  params: BrowserCellStyleParams,
  isDark: boolean,
): BrowserCellStyle {
  const field = params.colDef?.field
  if (!params.data || !field) return null
  if ((params.data.__fail_cells__ ?? []).includes(field)) {
    return isDark ? RED_DARK : RED_LIGHT
  }
  if ((params.data.__borderline_cells__ ?? []).includes(field)) {
    return isDark ? ORANGE_DARK : ORANGE_LIGHT
  }
  return null
}

export interface BuildBrowserColumnDefsOptions {
  displayCols: string[]
  colMeta: Record<string, BrowserColMeta>
  numericColumns: string[]
  defaultHiddenCols: string[]
  pinnedCols: string[]
  highlightTriggerCol: string
}

export function buildBrowserColumnDefs(opts: BuildBrowserColumnDefsOptions): any[] {
  const defs: any[] = []
  // 三个成员判据原本是「每列一次 .includes」：本函数挂在 columnDefs computed 上，
  // 每勾一次测试列就整体重跑一遍，千列文件上就是百万级字符串比较 ⇒ 一次建 Set 查 Set。
  const numericSet = new Set(opts.numericColumns)
  const hiddenSet = new Set(opts.defaultHiddenCols)
  const pinnedSet = new Set(opts.pinnedCols)
  for (const col of opts.displayCols) {
    const meta = opts.colMeta[col]
    let lines = [col]
    let tooltipParts = [col]
    let hasRange = false
    let hasCounts = false
    if (meta) {
      const parts = [col]
      if (meta.unit && meta.unit !== '-' && meta.unit !== 'None') {
        parts.push(` (${meta.unit})`)
      }
      const nameLine = parts.join('')
      lines = [nameLine]
      tooltipParts = [nameLine]
      if (meta.min !== '' || meta.max !== '') {
        // 两行表头：第一行列名(单位)，第二行规格范围（次行小字由 .dp-header-2l 样式负责）
        const rangeLine = `[${meta.min || '-'}, ${meta.max || '-'}]`
        lines.push(rangeLine)
        tooltipParts.push(rangeLine)
        hasRange = true
      }
      // 三行表头（2026-11-28 起默认关闭，由查看数据工具栏开关显式开启）：
      // 只有首包 col_meta 带计数时才追加，page>1 沿用两行；第三行小字由
      // .dp-header-3l 样式负责。Fail 取 total_fail_count（含多项同时失败），
      // 不再用 only_item_fail_count —— 「实际 fail 数量」才是用户要读的那个数。
      if (typeof meta.valid_count === 'number'
          && typeof meta.total_fail_count === 'number') {
        const countLine =
          `Valid ${meta.valid_count} · Fail ${meta.total_fail_count}`
        lines.push(countLine)
        tooltipParts.push(
          `${countLine}（有效 = 到达且数值有限；Fail = 该测试项失败的芯片数（含同时多项失败）；测试顺序按文件列顺序）`)
        hasCounts = true
      }
    }
    const header = lines.join('\n')
    const headerTooltip = (hasRange || hasCounts) ? tooltipParts.join(' ') : undefined
    const headerClasses = []
    if (hasRange) headerClasses.push('dp-header-2l')
    if (hasCounts) headerClasses.push('dp-header-3l')

    const colDef: any = {
      field: col,
      headerName: header,
      headerTooltip,
      ...(headerClasses.length ? { headerClass: headerClasses.join(' ') } : {}),
      // ag-grid v35 已无 defaultColWidth 选项（不配列宽时每列 200px）；收窄到 150 让单屏多显示约 1/3 列
      width: 150,
      // 服务端列过滤（方案 A）：数值列挂 number filter（等/不等/大于/小于/区间），
      // 其余挂 text filter（包含/开头/结尾）——IRM 下 filter 类型必须显式指定
      filter: numericSet.has(col) ? 'agNumberColumnFilter' : 'agTextColumnFilter',
    }
    if (hiddenSet.has(col)) {
      colDef.hide = true
    }
    if (pinnedSet.has(col)) {
      colDef.pinned = 'left'
    }
    if (opts.highlightTriggerCol && col === opts.highlightTriggerCol) {
      colDef.cellClass = 'row-highlight-trigger'
      colDef.headerTooltip = '右键序列号可高亮/取消高亮该行'
    }
    defs.push(colDef)
  }

  defs.push({
    field: '__fail_cells__',
    headerName: '',
    hide: true,
  })

  return defs
}

export function headerMenuCopyLabel(isSystemCol: boolean): string {
  return isSystemCol ? '复制列名' : '复制测试项名字'
}

/** ag-grid 当前排序/列过滤模型的最小结构；null（grid 未就绪）= 空模型。 */
export interface BrowserGridApiLike {
  getColumnState(): Array<{
    colId: string
    sort?: string | null
    sortIndex?: number | null
  }>
  getFilterModel(): Record<string, unknown>
}

/** 导出透传后端用：看到的行 == 导出的行，排序按 sortIndex 还原。 */
export function buildBrowserGridModels(
  api: BrowserGridApiLike | null,
): { sort_model: string; filter_model: string } {
  if (!api) return { sort_model: '[]', filter_model: '{}' }
  const cols = api.getColumnState().filter((c) => c.sort).sort(
    (a, b) => (a.sortIndex ?? 0) - (b.sortIndex ?? 0),
  )
  return {
    sort_model: JSON.stringify(cols.map((c) => ({ colId: c.colId, sort: c.sort }))),
    filter_model: JSON.stringify(api.getFilterModel() ?? {}),
  }
}

/**
 * ── ag-grid 的三块自包含选项（2026-10-23 收口评审 C 项从 `DataBrowserAgGrid.vue` 搬来）──
 * 搬动理由只有容量：那个 .vue 贴在 600 行硬上限上（项目约定），这里已经是网格列/样式配置的
 * 归属地。**纯搬迁，一个字节的行为都没改**：`defaultColDef` 与 `rowClassRules` 在组件里仍然
 * 只构造一次（身份稳定是承重的 —— ag-grid 对这两块 prop 的变化会重算列/重绘行），
 * 主题与高亮状态一律用 getter/回调现读，闭包语义与搬迁前逐字相同。
 */

/**
 * `defaultColDef`：`isDark` 传取值函数而不是布尔，`cellStyle` 每次求值时现读主题
 * （红/橙两档各有一套 light/night 取值，见上面那四个常量）。
 */
export function buildBrowserDefaultColDef(isDark: () => boolean) {
  return {
    editable: false,
    sortable: true,
    resizable: true,
    // 服务端列过滤（方案 A）：apply/reset 按钮——避免每敲一键就触发整页重载（官方推荐服务端场景）
    filterParams: { buttons: ['apply', 'reset'] },
    wrapHeaderText: true,
    autoHeaderHeight: true,
    // 红/橙规则住在本文件（T2 纯函数）；这里只注入主题
    cellStyle: (params: any) => browserCellStyle(params, isDark()),
  }
}

/** 工具栏「列宽」下拉 → ag-grid `autoSizeStrategy`（`none` = undefined，交给列自带宽） */
export function buildBrowserAutoSizeStrategy(mode: string) {
  if (mode === 'fitCellContents') {
    return { type: 'fitCellContents', skipHeader: false } as any
  }
  if (mode === 'fitGridWidth') {
    return { type: 'fitGridWidth' } as any
  }
  return undefined
}

/**
 * 斑马行 + 右键高亮行；`isHighlighted` 由组件的 `useRowHighlight` 传入（状态不搬，只搬规则表）。
 * 参数类型沿用 `useRowHighlight.isHighlighted(rowIndex: number | null | undefined)` ——
 * IRM 滚动窗口外的行 `node.rowIndex` 会是 undefined，收窄成 `number` 就是改行为。
 */
export function buildBrowserRowClassRules(
  isHighlighted: (rowIndex: number | null | undefined) => boolean,
) {
  return {
    'row-even': (params: any) => params.node.rowIndex % 2 === 0,
    'row-odd': (params: any) => params.node.rowIndex % 2 !== 0,
    'row-highlight': (params: any) => isHighlighted(params.node.rowIndex),
  }
}

export interface BrowserDisplayCols {
  systemCols: string[]
  testCols: string[]
  displayCols: string[]
}

/**
 * 显示列：系统列恒显示且前置；选中测试列非空时只显示选中的，
 * 空集 = 全部测试列。列序保持文件序。
 */
export function resolveDisplayCols(
  allCols: string[],
  systemCols: string[],
  selectedTestCols: string[],
): BrowserDisplayCols {
  const sys: string[] = []
  const tests: string[] = []
  // 同上：这里是「每列 × systemCols.includes」再叠一层「每列 × selectedTestCols.includes」，
  // 千列 + 勾选上千测试列时是平方级 ⇒ 换成 Set 成员判定，输出顺序不变（仍按文件序）。
  const sysSet = new Set(systemCols)
  const selSet = new Set(selectedTestCols)
  for (const c of allCols) {
    if (sysSet.has(c)) sys.push(c)
    else tests.push(c)
  }
  const shown = selectedTestCols.length
    ? tests.filter((c) => selSet.has(c))
    : tests
  return { systemCols: sys, testCols: tests, displayCols: [...sys, ...shown] }
}
