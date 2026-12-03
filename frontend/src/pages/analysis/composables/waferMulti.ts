/**
 * 晶圆图多图模式（并排 / 合并）的纯函数层。
 *
 * 后端 `POST /analysis/wafer_map_multi/` 的两种响应形状在这里归一：
 * - separate：`{mode, maps: [...每片一份], skipped}`，map 自带 `filename`；
 * - merged：`{mode, files: [...参与合并的文件], map: 单份, skipped}`，没有 `maps`。
 *
 * 组件只认 `{mode, maps, files, skipped}` 一种形状（merged 把 `map` 包成单元素
 * `maps`），渲染分支因此只看 `mode` 一个变量。放在纯函数文件里是为了让形状漂移
 * 由 T2 钉住——全部逻辑无 Vue 依赖。
 */
import { fileDisplayName } from '../../../utils/fileName'

export type WaferMultiMode = 'separate' | 'merged'

/** `waferMultiTitle` 需要的文件字段（DataFile 子集；纯函数层不依赖 UI 类型）。 */
export interface WaferFileRef {
  id: number
  filename: string
  display_name?: string | null
}

export interface WaferMultiResult {
  mode: WaferMultiMode
  /** 每片一份 map（merged 时长度为 1）；引用后端对象，不逐项拷贝（可能上万点） */
  maps: any[]
  /** merged 才有的参与文件清单（后端按 created_at 升序）；separate 为 [] */
  files: { file_id: number; filename: string; created_at?: string }[]
  /** 缺坐标列等被跳过的文件 */
  skipped: any[]
}

/** `map` 才是合法单图时返回它；数组/原始值/缺省都算「没有图」。 */
function singleMap(raw: any): any[] {
  const map = raw?.map
  return map && typeof map === 'object' && !Array.isArray(map) ? [map] : []
}

export function normalizeWaferMulti(raw: any): WaferMultiResult {
  const mode: WaferMultiMode = raw?.mode === 'merged' ? 'merged' : 'separate'
  const maps = mode === 'merged'
    ? singleMap(raw)
    : (Array.isArray(raw?.maps) ? raw.maps : [])
  return {
    mode,
    maps,
    // 只认 merged 的 files：separate 每片 map 自带 filename，没有这份清单
    files: Array.isArray(raw?.files) ? raw.files : [],
    skipped: Array.isArray(raw?.skipped) ? raw.skipped : [],
  }
}

/** 导出参数：按首次出现去重、保序（后端也去重，但本地先去重能稳定默认勾选）。 */
export function buildWaferExportParams(
  fileIds: number[], merge: boolean,
): { file_ids: number[]; merge: boolean } {
  const seen = new Set<number>()
  const unique: number[] = []
  for (const id of fileIds) {
    if (seen.has(id)) continue
    seen.add(id)
    unique.push(id)
  }
  return { file_ids: unique, merge: merge === true }
}

/** 后端 `MAX_MULTI_WAFER_FILES`：多选上限（UI `multiple-limit` 与本地守卫同源）。 */
export const WAFER_MULTI_MAX_FILES = 9

/** 选中数超过上限时的本地提示（空串 = 可请求）；不靠后端 400 才发现。 */
export function waferMultiLimitError(count: number, max: number = WAFER_MULTI_MAX_FILES): string {
  return count > max ? `一次最多 ${max} 片` : ''
}

/** 导出的 merge 是否真正生效：只在开放合并、勾选、且选中 >1 片时（单片合并无意义）。 */
export function resolveExportMerge(showMerge: boolean, checked: boolean, count: number): boolean {
  return showMerge === true && checked === true && count > 1
}

/**
 * 每片图的标题：按 `file_id` 回列表取 `fileDisplayName`（显示名 → 文件名），
 * 列表里找不到（或列表未含该文件）回退 `map.filename`，都没有才「图 N」（1 基）。
 *
 * 显示名只维护在文件列表里：后端 separate 的 map 只带 `file_id`/`filename`。
 */
export function waferMultiTitle(map: any, index: number, files: readonly WaferFileRef[]): string {
  const file = files.find((f) => f.id === map?.file_id)
  if (file) return fileDisplayName(file)
  const filename = typeof map?.filename === 'string' ? map.filename.trim() : ''
  return filename || `图 ${index + 1}`
}
