/**
 * 图表「复制图片」：ECharts toolbox 的自定义 feature 只负责把 api 交进来，
 * 取图（2x 像素，与保存图片一致）与剪贴板读写在这里，便于 T2 单测。
 */
import { ElMessage } from 'element-plus'

import { copyImageDataUrl } from './clipboard'

export interface ChartImageApi {
  getDataURL(opts?: { pixelRatio?: number }): string
}

export async function copyChartImage(api: ChartImageApi): Promise<boolean> {
  let dataUrl = ''
  try {
    dataUrl = api.getDataURL({ pixelRatio: 2 })
  } catch {
    return false
  }
  const ok = await copyImageDataUrl(dataUrl)
  if (ok) ElMessage.success('图片已复制到剪贴板')
  else ElMessage.error('复制图片失败，请使用「保存图片」')
  return ok
}
