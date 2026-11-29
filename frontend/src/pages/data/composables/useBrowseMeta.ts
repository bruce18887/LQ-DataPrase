import { ref } from 'vue'
import type { BrowserColMeta } from '../components/browser/browserColumns'

/**
 * 查看数据表格的文件级元信息（容量搬迁：2026-11-29 从 `DataBrowserAgGrid.vue` 整块搬出，
 * 那个 .vue 贴着 600 行硬上限 —— 本批要给它加深链定位）。
 *
 * 搬迁口径：**一个字节的行为都没改**。`applyMeta` / `clearGrid` 的写入顺序、注释里的
 * reasons、`pinsReady` 的「首写胜出」语义全部与搬迁前逐字相同；组件仍按同样时机调用它们。
 */
export function useBrowseMeta() {
  const loading = ref(false)
  const allCols = ref<string[]>([])
  const colMeta = ref<Record<string, BrowserColMeta>>({})
  const numericColumns = ref<string[]>([])
  const siteOptions = ref<string[]>([])
  // Bin 列与序列列由后端 page==1 权威下发（bin_column / serial_column）。
  // binCol 必须单独存：右键菜单只对 Bin 列的 fail 单元格生效，不能再拿
  // 「谁是固定列」去反推它是 Bin 列 —— 固定列现在是多个了。
  const binCol = ref('')
  const serialCol = ref('')
  const rowCount = ref(0)
  const failRowCount = ref(0)
  // 系统列（记录级列）：恒显示且排在测试列之前，由后端按文件格式权威下发
  // （/browse/ page==1 的 system_columns，来源 apps.datafiles.parsers.SYSTEM_COLUMNS）。
  // 不用列名前缀启发式：测试项名可能与记录列同名前缀（Device_Fused_Flag1/2、
  // SITE_CHECK 是测试项，却以 device_/site_ 开头，2026-08-25 曾被误判前置）。
  const systemCols = ref<string[]>([])
  // 固定列可多选（ag-grid 社区版原生支持多列 pinned:'left'）；顺序由 displayCols
  // 的列序决定，系统列本就前置，所以 Bin 与序列列天然挨在一起。
  const pinnedCols = ref<string[]>([])
  // 用户是否已经「表过态」：没表过态时由 applyMeta 灌默认值（Bin + 序列列），
  // 表过态（含主动清空）之后只按列是否还存在做裁剪，不回灌。
  const pinsReady = ref(false)

  /** 首块（或代次最新块）响应的元信息落地；headers/col_meta/bin_column 每块都带，但内容不全等 */
  function applyMeta(d: any) {
    // headers/col_meta 是**文件级**元信息：IRM 每滚一块都重传一份、引用不同的对象，
    // 无条件赋值 ⇒ columnDefs computed 每块重算、ag-grid 重建整套列（真实文件列数达 1,728，
    // 见 useIrmSizing.ts:7）。换文件时上面两处清理已置空，「空 = 还没落地」即精确的
    // 「每文件只写一次」；首写胜出是刻意的 —— 普查计数只在 page1 的 col_meta 里，page>1 不带。
    if (!allCols.value.length) {
      allCols.value = d.headers ?? []
      colMeta.value = d.col_meta ?? {}
    }
    rowCount.value = d.total ?? 0
    failRowCount.value = d.fail_row_count ?? 0
    loading.value = false

    // 站点选项与数值列仅 page==1 响应携带
    if (d.site_options) {
      siteOptions.value = [...d.site_options].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    }
    if (d.numeric_columns) numericColumns.value = d.numeric_columns
    // 系统列（记录级列）仅 page==1 响应携带（page>1 不覆盖、不置空）
    if (d.system_columns) systemCols.value = d.system_columns

    const binColName = d.bin_column as string
    binCol.value = typeof binColName === 'string' ? binColName : ''
    const serial = d.serial_column as string | null
    serialCol.value = typeof serial === 'string' ? serial : ''

    const defaultPins = () => [binCol.value, serialCol.value].filter((c) => c && allCols.value.includes(c))
    if (!pinsReady.value) {
      // 首次拿到列元信息：默认钉住 Bin + 序列列（每种格式的序列列名不同，
      // Serial_No / Serial # / PART_ID，由后端解析，前端不猜）
      pinnedCols.value = defaultPins()
      pinsReady.value = true
    } else {
      const kept = pinnedCols.value.filter((c) => allCols.value.includes(c))
      // 只有「列真的从数据里消失了」（换文件）才回落到默认。用户主动清空过
      // （kept 为空但没发生消失）不回灌，否则下一次换筛选就把他的清空撤销了。
      if (kept.length !== pinnedCols.value.length) {
        pinnedCols.value = kept.length ? kept : defaultPins()
      }
    }
  }

  /** 文件没了（被删）/ 表格清空：元信息与行数一律归零，右键菜单由调用方先行关闭 */
  function clearMeta() {
    allCols.value = []
    colMeta.value = {}
    numericColumns.value = []
    siteOptions.value = []
    systemCols.value = []
    binCol.value = ''
    serialCol.value = ''
    pinnedCols.value = []
    // 文件没了（被删）→ 下次拿到元信息要重新灌默认固定列
    pinsReady.value = false
    rowCount.value = 0
    failRowCount.value = 0
  }

  return {
    loading,
    allCols,
    colMeta,
    numericColumns,
    siteOptions,
    binCol,
    serialCol,
    rowCount,
    failRowCount,
    systemCols,
    pinnedCols,
    applyMeta,
    clearMeta,
  }
}
