import type { ComputedRef } from 'vue'
import type { BatchDirInfo } from '../../../api/datafiles'

/** 批次分组模型（未注册目录除外） */
export interface BatchGroup {
  name: string
  files: any[]
  subBatchNames: string[]
  /**
   * 后端 `/batch-dirs/` 每批 `files` 封顶 500，这里记**被省略的条数**
   * （`files_truncated`，缺省/0 = 明细已全量）。省略行的 file_size/row_count 后端
   * 没下发，所以只有**条数**能补成真实总数，大小/行数仍只覆盖已列出的明细。
   */
  truncated?: number
}

export interface BatchStats {
  totalSize: number
  totalRows: number
  formats: string[]
  products: string[]
  stages: string[]
}

/** 分组聚合：总大小/总行数/格式/产品/阶段（阶段分布取前 3，页面卡片堆不爆） */
export function groupStats(group: BatchGroup): BatchStats {
  let totalSize = 0
  let totalRows = 0
  const formats = new Set<string>()
  const products = new Set<string>()
  const stages = new Set<string>()
  for (const f of group.files) {
    totalSize += Number(f.file_size) || 0
    totalRows += Number(f.row_count) || 0
    if (f.format_type) formats.add(f.format_type)
    if (f.product_code) products.add(f.product_code)
    if (f.stage) stages.add(f.stage as string)
  }
  return {
    totalSize,
    totalRows,
    formats: [...formats],
    products: [...products].slice(0, 4),
    stages: [...stages].slice(0, 3),
  }
}

export function groupFilesBySub(group: BatchGroup, sub: string) {
  return group.files.filter((f) => (f.sub_batch || '') === sub)
}

/** 按名称关键字过滤批次分组（大小写不敏感） */
export function filterBatchGroups(groups: ComputedRef<BatchGroup[]>, keyword: string): BatchGroup[] {
  const kw = keyword.trim().toLowerCase()
  if (!kw) return groups.value
  return groups.value.filter((g) => g.name.toLowerCase().includes(kw))
}

/** 批次真实文件数 = 已列出的明细 + 后端省略的条数 */
export function groupFileCount(group: BatchGroup): number {
  return group.files.length + (group.truncated || 0)
}

/** 跨批次求和（汇总条与 tab 角标用同一口径，别各算各的） */
export function sumFileCount(groups: BatchGroup[]): number {
  return groups.reduce((acc, g) => acc + groupFileCount(g), 0)
}

/** 明细被截断时的行内提示；未截断返回空串（模板据此不渲染） */
export function groupFilesCapHint(group: BatchGroup): string {
  const omitted = group.truncated || 0
  if (omitted <= 0) return ''
  return `共 ${groupFileCount(group)} 个文件，明细仅列出前 ${group.files.length} 个，`
    + `另有 ${omitted} 个未列出`
}

/* ── 以下六组是 2026-11-30 UI-3 从 BatchDataTab.vue 原样外移的派生逻辑 ──────────
   外移理由：`.vue` 顶在 600 行闸的 581 行（`lineLimit.spec.ts` 数整份 SFC，含
   template/style），而 F3 要加的「写后向父级冒泡」得有余量。这些函数与渲染无关，
   本就不属于组件；落到这里顺带获得 T2 覆盖（`test/unit/batchGroupDerivation.spec.ts`）。
   ⚠ 语义与外移前逐字相同 —— 别把这次拆分当成顺手改行为的机会。 */

/**
 * 服务端目录行 → 页面分组模型（只取已注册目录）。
 * `subBatchNames` 是去重 + 升序的子批次名（「删子批次」下拉与「N 个子批次」标签共用它）。
 */
export function toBatchGroups(
  dirs: Array<Pick<BatchDirInfo, 'name' | 'files' | 'registered' | 'files_truncated'>>,
): BatchGroup[] {
  return dirs.filter((d) => d.registered).map((d) => {
    const subs = new Set<string>()
    for (const f of d.files) {
      if (f.sub_batch) subs.add(f.sub_batch)
    }
    return { name: d.name, files: d.files, subBatchNames: [...subs].sort(), truncated: d.files_truncated ?? 0 }
  })
}

/** 未注册（SFTP 已下载、尚未导入）目录 */
export function unregisteredDirsOf<T extends { registered: boolean }>(dirs: T[]): T[] {
  return dirs.filter((d) => !d.registered)
}

/** 按名称关键字过滤目录行（未注册卡片用；大小写不敏感，与 `filterBatchGroups` 同口径） */
export function filterDirRows<T extends { name: string }>(dirs: T[], keyword: string): T[] {
  const kw = keyword.trim().toLowerCase()
  if (!kw) return dirs
  return dirs.filter((d) => d.name.toLowerCase().includes(kw))
}

/** 批次头的组合状态：明细被截断时后端没给全成员，如实说「状态不完整」而不是冒充结论 */
export function groupCombinationStatus(group: BatchGroup): string {
  if ((group.truncated ?? 0) > 0) return '状态不完整'
  const names = new Set(group.files.map((file: { combination_name?: string }) => file.combination_name || ''))
  if (names.size > 1) return '多个组合'
  return [...names][0] || '未分组'
}

/**
 * 已列明细的字节数求和（汇总条口径）。
 * 只覆盖**已列出**的明细：未导入目录的磁盘 `total_size` 不算进来，被省略的那
 * `truncated` 行后端也没下发大小 —— 与 `groupFilesCapHint` 的「不冒充全量」同一条约定。
 */
export function sumListedByteSize(groups: BatchGroup[]): number {
  return groups.reduce(
    (acc, g) => acc + g.files.reduce((s, f: any) => s + (Number(f.file_size) || 0), 0),
    0,
  )
}

/** 展开集剪枝：批次可能在别的 tab 被删了，别留悬空键（返回新 Set，换不换引用由调用方定） */
export function pruneExpandedBatches(expanded: Iterable<string>, groups: BatchGroup[]): Set<string> {
  const valid = new Set(groups.map((g) => g.name))
  return new Set([...expanded].filter((name) => valid.has(name)))
}

/** 勾选集剪枝：同上，批次不在了就把它那一份勾选一起丢掉 */
export function pruneSelectedIds(selected: Record<string, number[]>, groups: BatchGroup[]): Record<string, number[]> {
  const valid = new Set(groups.map((g) => g.name))
  const next: Record<string, number[]> = {}
  for (const [name, ids] of Object.entries(selected)) {
    if (valid.has(name)) next[name] = ids
  }
  return next
}
