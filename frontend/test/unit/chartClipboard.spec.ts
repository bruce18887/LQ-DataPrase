// frontend/test/unit/chartClipboard.spec.ts
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('element-plus', () => ({ ElMessage: { success: vi.fn(), error: vi.fn() } }))
vi.mock('../../src/utils/clipboard', () => ({ copyImageDataUrl: vi.fn() }))

import { ElMessage } from 'element-plus'
import { copyImageDataUrl } from '../../src/utils/clipboard'
import { copyChartImage, resolveChartBackdrop } from '../../src/utils/chart-clipboard'

const PNG = 'data:image/png;base64,iVBORw0KGgo='
const SVG = 'data:image/svg+xml;charset=UTF-8,%3Csvg%20width%3D%22341%22%20height%3D%22504%22%3E%3C/svg%3E'

/** 假 DOM：按 backgroundColor 映射给 getComputedStyle 桩用 */
function makeDom() {
  const colors = new WeakMap<object, string>()
  const el = (background: string, parent: object | null = null) => {
    const node = { background, parentElement: parent }
    colors.set(node, background)
    return node
  }
  return {
    el,
    install() {
      vi.stubGlobal('getComputedStyle', (node: object) => ({
        backgroundColor: colors.get(node) ?? 'rgba(0, 0, 0, 0)',
      }))
    },
  }
}

beforeEach(() => {
  vi.clearAllMocks()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('copyChartImage', () => {
  it('按 2x 取图并排除 toolbox；无 DOM 时白底兜底', async () => {
    vi.mocked(copyImageDataUrl).mockResolvedValue(true)
    const getDataURL = vi.fn().mockReturnValue(PNG)

    await expect(copyChartImage({ getDataURL })).resolves.toBe(true)
    expect(getDataURL).toHaveBeenCalledWith({
      pixelRatio: 2,
      backgroundColor: '#ffffff',
      excludeComponents: ['toolbox'],
    })
    expect(copyImageDataUrl).toHaveBeenCalledWith(PNG)
    expect(ElMessage.success).toHaveBeenCalledWith('图片已复制到剪贴板')
  })

  it('底色取容器祖先里第一个不透明背景：夜模式 #16213e', async () => {
    vi.mocked(copyImageDataUrl).mockResolvedValue(true)
    const dom = makeDom()
    dom.install()
    const chartEl = dom.el('rgba(0, 0, 0, 0)', dom.el('rgba(0, 0, 0, 0)', dom.el('rgb(22, 33, 62)', dom.el('rgb(26, 26, 46)'))))
    const getDataURL = vi.fn().mockReturnValue(PNG)

    await copyChartImage({ getDataURL, getDom: () => chartEl as unknown as HTMLElement })

    expect(getDataURL).toHaveBeenCalledWith(expect.objectContaining({ backgroundColor: 'rgb(22, 33, 62)' }))
  })

  it('半透明卡片叠在不透明页面底色上逐层合成', () => {
    const dom = makeDom()
    dom.install()
    const chartEl = dom.el('rgba(0, 0, 0, 0)', dom.el('rgba(255, 255, 255, 0.5)', dom.el('rgb(0, 0, 0)')))

    expect(resolveChartBackdrop(chartEl as unknown as HTMLElement)).toBe('rgb(128, 128, 128)')
  })

  it('解析不了的色值（color(srgb …)）跳过，继续向上找', () => {
    const dom = makeDom()
    dom.install()
    const chartEl = dom.el('rgba(0, 0, 0, 0)', dom.el('color(srgb 0.1 0.2 0.3 / 1)', dom.el('rgb(243, 244, 246)')))

    expect(resolveChartBackdrop(chartEl as unknown as HTMLElement)).toBe('rgb(243, 244, 246)')
  })

  it('没有 DOM 或 getComputedStyle 时回退白底', () => {
    expect(resolveChartBackdrop(null)).toBe('#ffffff')
    expect(resolveChartBackdrop({ parentElement: null } as unknown as HTMLElement)).toBe('#ffffff')
  })

  it('SVG 渲染的图表先铺底色再栅格化为 2x PNG', async () => {
    vi.mocked(copyImageDataUrl).mockResolvedValue(true)
    const dom = makeDom()
    dom.install()
    const chartEl = dom.el('rgba(0, 0, 0, 0)', dom.el('rgb(22, 33, 62)'))
    const context = { fillStyle: '', fillRect: vi.fn(), drawImage: vi.fn() }
    class FakeImage {
      width = 341
      height = 504
      src = ''
      async decode() {}
    }
    vi.stubGlobal('Image', FakeImage)
    vi.stubGlobal('document', {
      createElement: vi.fn(() => ({
        width: 0,
        height: 0,
        getContext: vi.fn(() => context),
        toDataURL: vi.fn(() => PNG),
      })),
    })
    const getDataURL = vi.fn().mockReturnValue(SVG)

    await expect(copyChartImage({
      getDataURL,
      getWidth: () => 341,
      getHeight: () => 504,
      getDom: () => chartEl as unknown as HTMLElement,
    })).resolves.toBe(true)
    expect(getDataURL).toHaveBeenCalledWith({
      pixelRatio: 2,
      backgroundColor: 'rgb(22, 33, 62)',
      excludeComponents: ['toolbox'],
    })
    expect(context.fillStyle).toBe('rgb(22, 33, 62)')
    expect(context.fillRect).toHaveBeenCalledWith(0, 0, 682, 1008)
    expect(context.drawImage).toHaveBeenCalled()
    expect(copyImageDataUrl).toHaveBeenCalledWith(PNG)
  })

  it('写剪贴板失败时提示改用保存图片', async () => {
    vi.mocked(copyImageDataUrl).mockResolvedValue(false)
    const getDataURL = vi.fn().mockReturnValue(PNG)

    await expect(copyChartImage({ getDataURL })).resolves.toBe(false)
    expect(ElMessage.error).toHaveBeenCalledWith('复制图片失败，请使用「保存图片」')
  })
})
