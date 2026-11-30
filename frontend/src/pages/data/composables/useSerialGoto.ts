/**
 * 「查看数据」深链定位：首包查询构造 + 响应后的滚动/闪高亮（spec 2026-11-28 §6.3）。
 *
 * 为什么住在这里而不是 `DataBrowserAgGrid.vue`：那个 .vue 贴着 600 行硬上限
 * （`.claude/CLAUDE.md` 的机械闸是 `test/unit/lineLimit.spec.ts`）。
 *
 * 纯函数三枚（`gotoQuery` / `paramColumnMissing` / `isRowReadyForFlash`）由 T2
 * `test/unit/serialGoto.spec.ts` 钉住；轮询与 flash 的真实 grid 行为由 T3
 * `e2e/analysis/jump-to-view-data.spec.ts` 覆盖（T2 另用假 api 钉轮询的成败分支）。
 */
import { nextTick, type Ref } from 'vue'
import type { GridApi } from 'ag-grid-community'

/** 一次性定位目标：由 `/data` 深链 query 读出（DataManagement），消费后必须置空 */
export interface GotoTarget {
  serial: string
  /** 序列列名；未知时省略（后端回退到文件的权威序列列） */
  serialCol?: string
  /** 站点值（点级定位）；缺省 = 只按 serial 定位 */
  site?: string
  /** Site 列名；未知时后端按列名含 site 自动探测 */
  siteCol?: string
  /** 选中测试项（列名）：定位到该序列号行后横向滚到这一列并 flash */
  param: string
}

/**
 * goto → `/browse/` 首包定位参数。
 *
 * 只产出非空键：`cleanParams` 会丢掉空串，但显式不写键更清楚 —— 后端
 * `resolve_locate_index` 把空串视为「未提供」，两种写法等价、这里选更少歧义的那种。
 */
export function gotoQuery(
  target: GotoTarget | null | undefined,
): {
  locate_serial?: string; locate_serial_col?: string
  locate_site?: string; locate_site_col?: string
} {
  if (!target) return {}
  const serial = target.serial?.trim() ?? ''
  if (!serial) return {}
  const out: {
    locate_serial?: string; locate_serial_col?: string
    locate_site?: string; locate_site_col?: string
  } = { locate_serial: serial }
  const col = target.serialCol?.trim()
  if (col) out.locate_serial_col = col
  const site = target.site?.trim() ?? ''
  if (site) {
    out.locate_site = site
    const siteCol = target.siteCol?.trim()
    if (siteCol) out.locate_site_col = siteCol
  }
  return out
}

/**
 * 目标参数列是否**不在**当前显示列里（`displayCols` = 已应用「选中测试列」与隐藏列后的结果）。
 *
 * 判定必须基于 displayCols 而不是 allCols：参数列在文件里存在但用户勾了别的测试列时，
 * 它同样不可见、`ensureColumnVisible` 会是空操作。缺失时调用方把 param 并入
 * `selectedTestCols` 等下一 tick 列生成后再滚动；已显示时不动选中集
 * （否则会把用户精心挑选的列筛选重置成「只剩这一列」）。
 */
export function paramColumnMissing(param: string, displayCols: readonly string[]): boolean {
  const name = param?.trim() ?? ''
  if (!name) return false
  return !displayCols.includes(name)
}

/**
 * 目标行是否**可以** flash。两个条件缺一不可，别退回「node 非空即成功」。
 *
 * IRM 在块加载前就用 `blockSize` 个占位 RowNode 铺满索引区间
 * （ag-grid `InfiniteBlock.postConstruct` 预建 `data=undefined` 的节点），所以
 * `getDisplayedRowAtIndex` 非空**不**代表数据到了；而 `flashCells` 只作用于
 * **已渲染的 cellCtrl**（`highlightChangesApi` 经 `rowRenderer.getCellCtrls` 取控件）。
 * 只看 node 非空 ⇒ 目标行 ≥ 首块时高亮静默丢失、成功 toast 照弹。渲染态用
 * `api.getRenderedNodes()`（`rowCtrlsByRowIndex` 的 rowNode 集）判定。
 */
export function isRowReadyForFlash(nodeDataExists: boolean, rendered: boolean): boolean {
  return nodeDataExists && rendered
}

export interface SerialGotoOptions {
  gridApi: Ref<GridApi | null>
  /** 把参数列加进显示列（由组件实现：并进 selectedTestCols / 解除隐藏） */
  ensureParamColumn: (param: string) => void
  /** 提示文案 + 语义档位（定位成功 success / 找不到 info） */
  toast: (msg: string, level: 'success' | 'info') => void
}

/** 轮询上限：目标行可能因 IRM 块请求（首包本身已带定位参数，行随块到达）尚未渲染 */
const ROW_POLL_BUDGET_MS = 10_000
const ROW_POLL_INTERVAL_MS = 200

export function useSerialGoto(opts: SerialGotoOptions) {
  // 代次令牌：新 goto / 组件卸载都会 ++，在途轮询在下一个 tick 自行退出。
  // 不用 grid api 判断存活 —— 销毁后的 api 调用正是要避免的那类幽灵请求。
  let seq = 0
  let timer: ReturnType<typeof setTimeout> | null = null

  /** 取消在途轮询（组件卸载 / 新目标生效时调用；幂等） */
  function cancel() {
    seq++
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
  }

  /**
   * 消费一次定位目标。`locateIndex` 来自首包响应的 `locate_index`：
   * null = 该文件（当前筛选集内）找不到这颗芯片 → 只提示，不进错误态。
   */
  async function run(target: GotoTarget, locateIndex: number | null | undefined) {
    cancel()
    if (locateIndex == null) {
      opts.toast('未能在该文件中找到所选芯片', 'info')
      return
    }
    const token = seq
    // 先补列再滚动：列不存在时 ensureColumnVisible 是空操作，行内的 flash 也无处落。
    // 补列会改 columnDefs（选中测试列/隐藏列）⇒ 必须等这一拍列重建完成，否则滚动目标
    // 仍是旧列集（AG Grid 对 columnDefs 变化是 next flush 生效）。
    opts.ensureParamColumn(target.param)
    await nextTick()
    if (token !== seq) return // nextTick 期间被取消（卸载 / 新目标）就不再碰 grid
    const api = opts.gridApi.value
    if (!api) return
    api.ensureIndexVisible(locateIndex, 'middle')
    api.ensureColumnVisible(target.param, 'middle')

    const deadline = Date.now() + ROW_POLL_BUDGET_MS
    // 点级定位带上 Site，便于用户核对命中的是哪一颗（同一 serial 跨 Site 时）
    const label = target.site ? `序列号 ${target.serial}（Site ${target.site}）` : `序列号 ${target.serial}`
    const tick = () => {
      if (token !== seq) return // 已被 cancel/新目标取代
      // 每拍都重新取 node：块数据到达时 ag-grid 会把已渲染的占位节点**换成一个新
      // RowNode**（`InfiniteBlock.processServerResult`），上一拍捕获的引用会指向已销毁对象。
      const node = api.getDisplayedRowAtIndex(locateIndex)
      if (node && isRowReadyForFlash(node.data != null, api.getRenderedNodes().includes(node))) {
        api.flashCells({ rowNodes: [node], columns: [target.param] })
        opts.toast(`已定位到${label}`, 'success')
        return
      }
      if (Date.now() < deadline) {
        timer = setTimeout(tick, ROW_POLL_INTERVAL_MS)
        return
      }
      // 超时不谎报成功：占位行/未渲染行的 flash 是空操作，说「已定位」会把真故障盖掉
      opts.toast(`未能定位到${label}，请稍后重试`, 'info')
    }
    tick()
  }

  return { run, cancel }
}
