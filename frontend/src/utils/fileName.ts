/**
 * 文件显示名：列表 / 选择器 / 图例 / 信息条共用同一口径。
 *
 * `display_name` 是手动维护的展示名称（后端 `DataFile.display_name`，blank 默认空串）；
 * 去空白后非空才用它，否则回退 `filename`——保证旧数据与未改名的文件行为不变。
 */
export function fileDisplayName(
  f: { display_name?: string | null; filename: string },
): string {
  const display = (f.display_name || '').trim()
  return display || f.filename
}
