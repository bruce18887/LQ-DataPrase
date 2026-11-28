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
