/**
 * 图表「复制图片」：ECharts toolbox 的自定义 feature 只负责把 api 交进来，
 * 取图（2x 像素，与保存图片一致）与剪贴板读写在这里，便于 T2 单测。
 */
import { ElMessage } from 'element-plus'

import { copyImageDataUrl } from './clipboard'

export interface ChartImageApi {
  getDataURL(opts?: { pixelRatio?: number }): string
  getWidth?(): number
  getHeight?(): number
}

async function chartPngDataUrl(api: ChartImageApi): Promise<string> {
  const dataUrl = api.getDataURL({ pixelRatio: 2 })
  if (dataUrl.startsWith('data:image/png')) return dataUrl
  if (!dataUrl.startsWith('data:image/svg+xml')) return ''

  // SVG renderer ignores pixelRatio, so rasterize explicitly at 2x.
  const image = new Image()
  image.src = dataUrl
  await image.decode()
  const canvas = document.createElement('canvas')
  canvas.width = (api.getWidth?.() ?? image.width) * 2
  canvas.height = (api.getHeight?.() ?? image.height) * 2
  const context = canvas.getContext('2d')
  if (!context) return ''
  context.drawImage(image, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/png')
}

export async function copyChartImage(api: ChartImageApi): Promise<boolean> {
  let dataUrl = ''
  try {
    dataUrl = await chartPngDataUrl(api)
  } catch {
    return false
  }
  if (!dataUrl) return false
  const ok = await copyImageDataUrl(dataUrl)
  if (ok) ElMessage.success('图片已复制到剪贴板')
  else ElMessage.error('复制图片失败，请使用「保存图片」')
  return ok
}
