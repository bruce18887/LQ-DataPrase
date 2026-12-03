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

export interface WaferMultiResult {
  mode: WaferMultiMode
  /** 每片一份 map（merged 时长度为 1）；引用后端对象，不逐项拷贝（可能上万点） */
  maps: any[]
  /** merged 才有的参与文件清单（后端按 created_at 升序）；separate 为 [] */
  files: { file_id: number; filename: string }[]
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

/** 每片图的标题：显示名（去空白）→ 文件名 → 「图 N」（序号 1 基）。 */
export function waferMultiTitle(map: any, index: number): string {
  const filename = typeof map?.filename === 'string' ? map.filename : ''
  if (!filename.trim()) return `图 ${index + 1}`
  return fileDisplayName({ display_name: map?.display_name, filename })
}
