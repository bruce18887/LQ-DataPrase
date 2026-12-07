/** SPC 图表统一 2× PNG 导出；SVG painter 绝不能调用 renderToCanvas。 */
import { getInstanceByDom, type ECharts } from 'echarts'
import { ElMessage } from 'element-plus'

import { buildChartToolbox, type ChartToolboxOptions } from './chart-bar'
import { resolveChartBackdrop } from './chart-clipboard'
import { downloadBlob, sanitizeFilename } from './download'

function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob)
      else reject(new Error('PNG canvas encoding failed'))
    }, 'image/png')
  })
}

function loadSvgImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('SVG image decoding failed'))
    image.src = dataUrl
  })
}

async function exportChartPng(chart: ECharts, name: string): Promise<void> {
  // 图表 option 背景是 transparent，画面底色来自 DOM 祖先：显式指定了不透明
  // 背景才用 option 值，否则按祖先实际底色补底（夜模式白字不会导出成透明底）。
  const optionBackground = chart.getOption().backgroundColor
  const backgroundColor =
    typeof optionBackground === 'string' && optionBackground && optionBackground !== 'transparent'
      ? optionBackground
      : resolveChartBackdrop(chart.getDom())
  const isCanvasPainter = chart.getZr().painter.getType() === 'canvas'
  // getDataURL 是 ECharts 原生 saveAsImage 的捕获入口，只有它会先按
  // excludeComponents 隐藏 component view；renderToCanvas 不读取该选项。
  const dataUrl = chart.getDataURL({
    type: isCanvasPainter ? 'png' : 'svg',
    pixelRatio: 2,
    backgroundColor,
    excludeComponents: ['toolbox'],
  })
  let blob: Blob
  if (isCanvasPainter) {
    blob = await (await fetch(dataUrl)).blob()
  } else {
    const image = await loadSvgImage(dataUrl)
    const canvas = document.createElement('canvas')
    canvas.width = Math.ceil(chart.getWidth() * 2)
    canvas.height = Math.ceil(chart.getHeight() * 2)
    const context = canvas.getContext('2d')
    if (!context) throw new Error('PNG canvas context unavailable')
    context.fillStyle = backgroundColor
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    blob = await canvasToBlob(canvas)
  }
  downloadBlob(blob, `${sanitizeFilename(name)}.png`)
}

/** 保留共享 toolbox 的 copyImage/extra 能力，只替换保存图片为始终 PNG。 */
export function buildSpcChartToolbox(opts: ChartToolboxOptions): Record<string, unknown> {
  const toolbox = buildChartToolbox(opts) as {
    feature: Record<string, Record<string, unknown>>
  }
  const saveAsImage = toolbox.feature.saveAsImage
  const onclick = (_ecModel: unknown, api: { getDom: () => HTMLElement }) => {
    const chart = getInstanceByDom(api.getDom())
    if (!chart) {
      ElMessage.error('图片导出失败，请重试')
      return
    }
    void exportChartPng(chart, opts.name).catch(() => {
      ElMessage.error('图片导出失败，请重试')
    })
  }
  // ECharts 6 的内置 feature 绑定原型 onclick，不读取 option.onclick；只有 my* 自定义
  // feature 使用 option.onclick。沿用内置保存图标，避免 SVG painter 强制下载 .svg。
  toolbox.feature.saveAsImage = { ...saveAsImage, show: false, onclick }
  toolbox.feature.mySaveAsImage = {
    show: true,
    title: saveAsImage.title,
    icon: 'M4.7,22.9L29.3,45.5L54.7,23.4M4.6,43.6L4.6,58L53.8,58L53.8,43.6M29.2,45.1L29.2,0',
    onclick,
  }
  // 内置注册表没有 copyImage；ECharts 6 的自定义 feature 必须以 my 开头才会渲染。
  // 原键保留供既有调用方读取，myCopyImage 别名负责实际渲染。
  const copyImage = toolbox.feature.copyImage
  if (copyImage) toolbox.feature.myCopyImage = copyImage
  return toolbox
}
