/**
 * 文件列表的分页响应归一化。
 *
 * `/files/` 有两种形状：DRF 分页信封 `{count, results}` 与裸数组（测试/旧参数下）。
 * 原实现把这段分支写在 `FileListTab.loadFiles` 的 try 块里，搬到这里是为了让它能在 T2
 * （node 环境、零 DOM）下单测——`loadFiles` 本身依赖组件实例，测不动。
 *
 * 容错口径保持不变：`results` 缺失按空数组；`count` 非数字（含字符串、NaN、Infinity）
 * 回退到长度，与旧 `data.count ?? files.value.length` 的可见行为一致，只是把
 * `count: 'x'` 这种脏载荷也一起兜住（旧写法会让 total 变成字符串）。
 */
export interface FilesPage<T = any> {
  items: T[]
  total: number
}

export function normalizeFilesPage<T = any>(raw: any): FilesPage<T> {
  if (Array.isArray(raw)) return { items: raw, total: raw.length }
  const items = Array.isArray(raw?.results) ? (raw.results as T[]) : []
  const total = typeof raw?.count === 'number' && Number.isFinite(raw.count)
    ? raw.count
    : items.length
  return { items, total }
}
