/**
 * 图表「复制图片」：ECharts toolbox 的自定义 feature 只负责把 api 交进来，
 * 取图（2x 像素，与保存图片一致）与剪贴板读写在这里，便于 T2 单测。
 *
 * 取图口径（2026-12-07 用户报告修复）：
 * - excludeComponents: ['toolbox'] 与内置 saveAsImage 一致——否则 hover 中的
 *   复制/保存图标与标题文字会被一起截进图片（夜模式白字尤其明显）。
 * - 图表 option 背景是 transparent，画面底色来自 DOM 祖先；取图时按祖先实际
 *   底色补背景，双主题都「所见即所得」，粘贴到任何底色文档都清晰。
 */
import { ElMessage } from 'element-plus'

import { copyImageDataUrl } from './clipboard'

export interface ChartImageApi {
  getDataURL(opts?: { pixelRatio?: number; backgroundColor?: string; excludeComponents?: string[] }): string
  getWidth?(): number
  getHeight?(): number
  getDom?(): HTMLElement
}

type Rgba = [number, number, number, number]

/** 只认 rgb()/rgba()：color(srgb …) 等无法可靠取值的形式跳过，继续向上找 */
function parseRgbColor(value: string): Rgba | null {
  const match = /^rgba?\(([^)]+)\)$/.exec(value.trim())
  if (!match) return null
  const parts = match[1].split(',').map((part) => Number.parseFloat(part))
  if (parts.length < 3 || parts.slice(0, 3).some(Number.isNaN)) return null
  const alpha = parts.length > 3 ? parts[3] : 1
  if (Number.isNaN(alpha)) return null
  return [parts[0], parts[1], parts[2], alpha]
}

/**
 * 图表容器的实际视觉底色：容器自身透明，沿 DOM 祖先收集背景层，
 * 从最底层的不透明色开始逐层合成（半透明卡片也能还原）。
 * 找不到任何可解析底色时回退白底。
 */
export function resolveChartBackdrop(dom?: HTMLElement | null): string {
  if (!dom || typeof getComputedStyle !== 'function') return '#ffffff'
  const layers: Rgba[] = []
  let el: HTMLElement | null = dom
  while (el) {
    const layer = parseRgbColor(getComputedStyle(el).backgroundColor)
    if (layer && layer[3] > 0) {
      layers.push(layer)
      if (layer[3] >= 1) break
    }
    el = el.parentElement
  }
  const base: [number, number, number] = [255, 255, 255]
  for (let i = layers.length - 1; i >= 0; i--) {
    const [r, g, b, a] = layers[i]
    base[0] = r * a + base[0] * (1 - a)
    base[1] = g * a + base[1] * (1 - a)
    base[2] = b * a + base[2] * (1 - a)
  }
  return `rgb(${Math.round(base[0])}, ${Math.round(base[1])}, ${Math.round(base[2])})`
}

async function chartPngDataUrl(api: ChartImageApi): Promise<string> {
  const backgroundColor = resolveChartBackdrop(api.getDom?.())
  const dataUrl = api.getDataURL({
    pixelRatio: 2,
    backgroundColor,
    excludeComponents: ['toolbox'],
  })
  if (dataUrl.startsWith('data:image/png')) return dataUrl
  if (!dataUrl.startsWith('data:image/svg+xml')) return ''

  // SVG renderer ignores pixelRatio and backgroundColor, so rasterize explicitly at 2x.
  const image = new Image()
  image.src = dataUrl
  await image.decode()
  const canvas = document.createElement('canvas')
  canvas.width = (api.getWidth?.() ?? image.width) * 2
  canvas.height = (api.getHeight?.() ?? image.height) * 2
  const context = canvas.getContext('2d')
  if (!context) return ''
  context.fillStyle = backgroundColor
  context.fillRect(0, 0, canvas.width, canvas.height)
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
