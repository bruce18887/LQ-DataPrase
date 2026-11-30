/**
 * 「界面记住的行 id 已被删除」的单一判据（2026-11-30 UI-3 / F10）。
 *
 * 两个消费点共用它：
 * - `useCombinationSelection`：文件列表的组合筛选。候选项来自服务端那份列表，
 *   组合被删（本页删、别的 tab 删、甚至别人删）之后，`el-select-v2` 拿不到对应
 *   option，会退回把**裸 id 当标签**显示（`useSelect.mjs:501` 的
 *   `selectedLabel = getValueKey(modelValue)`），同时列表按那个不存在的 id 过滤 ⇒
 *   恒空。用户看到的是「筛出一个空列表、还清不掉」，所以筛选必须自己归零。
 * - `combinationSnapshot`：组合页当前选中的组合（`activeId`）同一形状。
 *
 * 刻意只在「这一行确实不在列表里」时归零：请求失败时调用方**不**调它（拿不到可信的
 * 列表就去清用户筛选，等于把一次瞬时故障转嫁成他的输入丢失）。
 */
export function dropStaleSelection<T extends { id: number }>(
  current: number | null | undefined,
  rows: readonly T[],
): number | null {
  if (current == null) return null
  return rows.some((row) => row.id === current) ? current : null
}
