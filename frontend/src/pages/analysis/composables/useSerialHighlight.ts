/**
 * 会话级芯片高亮（点级身份 Site + serial，2026-11-30）。
 * 模块单例仿 useSubsetPanels：detached effectScope(true) 常驻，不绑首个调用组件的作用域。
 * 切文件清空（R5，watch store.fileId）；换账号由 auth 复位调 resetSerialHighlight()。
 * **切参数不清**（显式例外）：同一批 (site, serial) 芯片跨参数保持，在新参数的图上重画。
 * 高亮渲染以 SerialChart 的 props.enableSelection 为闸，其它页面不显示单参数 tab 的高亮。
 *
 * 高亮来源有二，取并集（2026-11-12 跟进：子图展示即高亮其芯片，关掉子图才取消）：
 *  ① 散点框选（brush）——set/clear 操作这一份，右键「清除高亮」只清它；
 *     chips = 点级 (site, serial)（2026-11-30 修复：同一 serial 跨 Site 不再整列点亮）；
 *  ② 打开的子集面板——chips 面板贡献点级身份，serials 面板（value_range 固化）
 *     仍按 serial 级贡献；关闭面板/切文件清空后自然消失，无需手动清。
 */
import { ref, computed, watch, effectScope } from 'vue'
import { useSingleTabStore } from '../../../stores/analysisTabs'
import { useSubsetPanels } from './useSubsetPanels'
import { mergeChips, mergeSerials, type ChartSelection, type ChipRef } from './selectionGeometry'

function create() {
  const brushChips = ref<ChipRef[]>([])
  /** legacy serials 框选（仅 value_range/旧调用路径会走到）：仍按 serial 级展开 */
  const brushSerials = ref<(number | string)[]>([])
  const serialCol = ref<string | undefined>(undefined)
  const siteCol = ref<string | undefined>(undefined)
  const store = useSingleTabStore()
  const subsetPanels = useSubsetPanels()

  /** 子集面板贡献：chips（点级）与 serials（value_range 固化）分开收集。 */
  const subsetChips = computed(() => {
    const out: ChipRef[] = []
    for (const p of subsetPanels.panels.value) {
      if (p.selection.kind === 'chips') out.push(...p.selection.chips)
    }
    return out
  })
  const subsetSerials = computed(() => {
    const out: (number | string)[] = []
    for (const p of subsetPanels.panels.value) {
      if (p.selection.kind === 'serials') out.push(...p.selection.serials)
    }
    return out
  })

  /** 点级高亮集合 = brush chips ∪ 子集 chips，去重保序（brush 在前）。 */
  const chips = computed(() => mergeChips([brushChips.value, subsetChips.value]))
  /** 对外 serial 集合 = chips 的 serial ∪ legacy brush serials ∪ 子集 serials。 */
  const serials = computed(() => mergeSerials([
    chips.value.map((c) => c.serial),
    brushSerials.value,
    subsetSerials.value,
  ]))

  /** 只收 chips/serials 选区（rect 框选立即消费时传来）；value_range 不建高亮。 */
  function set(sel: ChartSelection) {
    if (sel.kind === 'chips') {
      brushChips.value = [...sel.chips]
      brushSerials.value = []
      serialCol.value = sel.serial_col
      siteCol.value = sel.site_col
      return
    }
    if (sel.kind === 'serials') {
      brushChips.value = []
      brushSerials.value = [...sel.serials]
      serialCol.value = sel.serial_col
      siteCol.value = undefined
    }
  }
  /** 只清 brush 那份；子集贡献随面板关闭自然消失。 */
  function clear() {
    brushChips.value = []
    brushSerials.value = []
    serialCol.value = undefined
    siteCol.value = undefined
  }

  // detached scope：单例 watch 不能绑在首个调用组件的作用域上——登出/401 卸载
  // MainLayout 会停掉它，而单例不重建、resetSerialHighlight 只清不重臂 ⇒ 重新登录后
  // 切文件不再清高亮（R5 泄漏）。effectScope(true) 脱离组件作用域常驻。
  const scope = effectScope(true)
  scope.run(() => {
    // 切文件清空（R5）；换账号由 resetSerialHighlight 显式清；切参数不清（显式例外）
    watch(() => store.fileId, clear)
  })

  return {
    serials, chips, brushChips, brushSerials, subsetChips, subsetSerials,
    serialCol, siteCol, set, clear,
  }
}

let singleton: ReturnType<typeof create> | null = null

export function useSerialHighlight() {
  if (!singleton) singleton = create()
  return singleton
}

/** 登出/登入（stores/auth.ts）调用：不赌 fileId 一定变，显式清空。 */
export function resetSerialHighlight() { singleton?.clear() }
