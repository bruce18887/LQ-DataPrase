/**
 * dock 显隐判定（2026-11-28 Task 12 从 SingleParamTab 原样外移，腾出 600 行余量）。
 *
 * 其余图由各自 showX 决定挂载，唯直方图需要数据才渲染有意义——当直方图是唯一
 * 选中项且数据未到时先不挂 dock，避免空图；子集 guest 自带数据：只要有子集面板
 * 就挂 dock（即使主图全不勾选）。`hasSubsets` 与 `dockVisible` 同属这一判断，
 * 一并放在这里，组件与模板只消费结果。
 */
import { computed, type Ref } from 'vue'
import { useSubsetPanels } from './useSubsetPanels'

export function useDockVisibility(opts: {
  anyChartVisible: Ref<boolean>
  showHistogram: Ref<boolean>
  histResult: Ref<any>
}) {
  const { panels } = useSubsetPanels()
  const hasSubsets = computed(() => panels.value.length > 0)
  const dockVisible = computed(() =>
    hasSubsets.value
    || (opts.anyChartVisible.value && (!opts.showHistogram.value || !!opts.histResult.value)))
  return { hasSubsets, dockVisible }
}
