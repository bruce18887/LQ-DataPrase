// frontend/test/unit/chartClipboard.spec.ts
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('element-plus', () => ({ ElMessage: { success: vi.fn(), error: vi.fn() } }))
vi.mock('../../src/utils/clipboard', () => ({ copyImageDataUrl: vi.fn() }))

import { ElMessage } from 'element-plus'
import { copyImageDataUrl } from '../../src/utils/clipboard'
import { copyChartImage } from '../../src/utils/chart-clipboard'

const PNG = 'data:image/png;base64,iVBORw0KGgo='
const SVG = 'data:image/svg+xml;charset=UTF-8,%3Csvg%20width%3D%22341%22%20height%3D%22504%22%3E%3C/svg%3E'

beforeEach(() => {
  vi.clearAllMocks()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('copyChartImage', () => {
  it('按 2x 像素取图并写剪贴板，成功提示', async () => {
    vi.mocked(copyImageDataUrl).mockResolvedValue(true)
    const getDataURL = vi.fn().mockReturnValue(PNG)

    await expect(copyChartImage({ getDataURL })).resolves.toBe(true)
    expect(getDataURL).toHaveBeenCalledWith({ pixelRatio: 2 })
    expect(copyImageDataUrl).toHaveBeenCalledWith(PNG)
    expect(ElMessage.success).toHaveBeenCalledWith('图片已复制到剪贴板')
  })

  it('SVG 渲染的图表先转为 2x PNG 再写剪贴板', async () => {
    vi.mocked(copyImageDataUrl).mockResolvedValue(true)
    const drawImage = vi.fn()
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
        getContext: vi.fn(() => ({ drawImage })),
        toDataURL: vi.fn(() => PNG),
      })),
    })
    const getDataURL = vi.fn().mockReturnValue(SVG)

    await expect(copyChartImage({ getDataURL, getWidth: () => 341, getHeight: () => 504 })).resolves.toBe(true)
    expect(drawImage).toHaveBeenCalled()
    expect(copyImageDataUrl).toHaveBeenCalledWith(PNG)
  })

  it('写剪贴板失败时提示改用保存图片', async () => {
    vi.mocked(copyImageDataUrl).mockResolvedValue(false)
    const getDataURL = vi.fn().mockReturnValue(PNG)

    await expect(copyChartImage({ getDataURL })).resolves.toBe(false)
    expect(ElMessage.error).toHaveBeenCalledWith('复制图片失败，请使用「保存图片」')
  })
})
