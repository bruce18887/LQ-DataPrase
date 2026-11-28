/**
 * 单文件分析页的「排除规则」接线（Task 8）。
 *
 * 规则本身是纯模型（`exclusionRules.ts`），这里只管两件有状态的活：
 *  ① **框选 → 规则**：直方图右键「排除选中数据」把当前选区翻译成一条
 *     `value_range` 规则，参数取**当前选中的测试项**（选区只带 lo/hi，不带参数名）；
 *  ② **换文件清空**：规则绑定的是「某个文件的行」，换文件后旧规则里的序列号/值域
 *     在新文件上没有意义（lessons R5：上下文切换必须在入口显式重置）。
 *     切测试项**不清空**——规则里带了 param，是跨参数的请求级过滤。
 */
import { watch, type Ref } from 'vue'
import { appendExclusionRule, type ExclusionRule } from '../exclusionRules'
import type { ChartSelection } from './selectionGeometry'

export function useSingleExclusions(
  fileId: Ref<number | null>,
  selectedParam: Ref<string>,
  rules: Ref<ExclusionRule[]>,
) {
  // 只清非空规则：空数组原地不动，保住引用。`useTabFileParams` 对 filters 做 deep watch，
  // 每次换文件都塞一个新的 `[]` 会被当成「过滤条件变了」重拉参数列表，与用户随后选参数赛跑。
  watch(fileId, () => {
    if (rules.value.length > 0) rules.value = []
  })

  function excludeSelection(sel: ChartSelection) {
    // 只有值域选区能直接当排除规则；serials 选区（Task 9 的序列图接线）走各自入口。
    if (sel.kind !== 'value_range' || !selectedParam.value) return
    rules.value = appendExclusionRule(rules.value, {
      kind: 'value_range',
      param: selectedParam.value,
      lo: sel.lo,
      hi: sel.hi,
    })
  }

  return { excludeSelection }
}
