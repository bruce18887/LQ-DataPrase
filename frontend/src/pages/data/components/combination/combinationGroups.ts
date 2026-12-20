import type { DataFile } from '../../../../types'

export interface CombinationFileGroup {
  key: string
  label: string
  files: DataFile[]
}

export interface CombinationFileGroups {
  batched: CombinationFileGroup[]
  unbatched: DataFile[]
}

/**
 * 组合文件区的批次分栏（2026-11-26 口径：批次号只属于批次语境）。
 *
 * 只有批次文件（`file_type='batch'`）按 `batch_no` 聚合，键为 trim + lower；
 * 单文件即使残留旧批次号也一律归入 unbatched。普通组合的调用方只渲染
 * unbatched 扁平列表。
 */
export function groupCombinationFiles(files: DataFile[]): CombinationFileGroups {
  const batched = new Map<string, DataFile[]>()
  const unbatched: DataFile[] = []
  for (const file of files) {
    const key = file.file_type === 'batch'
      ? (file.batch_no || '').trim().toLowerCase()
      : ''
    if (!key) {
      unbatched.push(file)
      continue
    }
    const list = batched.get(key) ?? []
    list.push(file)
    batched.set(key, list)
  }
  return {
    batched: [...batched.entries()].map(([key, rows]) => ({
      key,
      label: (rows[0].batch_no || key).trim(),
      files: rows,
    })),
    unbatched,
  }
}

/**
 * 分组内**所有文件共有**的系统标签（按首个文件的原始顺序与写法，大小写/首尾空白归一去重）。
 * 组合详情里同一分组共享的系统标签上移到分组头只显示一次，行内只保留该文件独有的部分。
 */
export function sharedManagedTags(files: DataFile[]): string[] {
  if (files.length === 0) return []
  const keyOf = (tag: string) => tag.trim().toLowerCase()
  const sets = files.map((file) => new Set(
    (file.managed_tags ?? []).map(keyOf).filter(Boolean),
  ))
  const seen = new Set<string>()
  const result: string[] = []
  for (const raw of files[0].managed_tags ?? []) {
    const value = raw.trim()
    const key = keyOf(value)
    if (!key || seen.has(key)) continue
    seen.add(key)
    if (sets.every((set) => set.has(key))) result.push(value)
  }
  return result
}
