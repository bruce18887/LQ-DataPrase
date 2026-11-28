/**
 * 组合类型（kind）的展示与筛选纯函数。
 *
 * 两类组合：`lab` 普通组合（手动维护，只含单文件）与 `batch` 批次组合
 * （由批次导入/组合自动维护，成员是批次文件）。未知 / 缺省一律按普通组合展示，
 * 存量数据（`kind` 尚未回填）因此不会在下拉或列表里消失。
 */
export type CombinationKind = 'batch' | 'lab'

export const COMBINATION_KIND_LABELS: Record<CombinationKind, string> = {
  lab: '普通组合',
  batch: '批次组合',
}

export function combinationKindLabel(kind?: string | null): string {
  return kind === 'batch'
    ? COMBINATION_KIND_LABELS.batch
    : COMBINATION_KIND_LABELS.lab
}

export function filterLabCombinations<T extends { kind?: string }>(
  items: T[],
): T[] {
  return items.filter((item) => item.kind !== 'batch')
}

export function isBatchCombination(
  combination?: { kind?: string } | null,
): boolean {
  return combination?.kind === 'batch'
}
