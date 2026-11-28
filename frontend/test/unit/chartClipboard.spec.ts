// frontend/test/unit/chartClipboard.spec.ts
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('element-plus', () => ({ ElMessage: { success: vi.fn(), error: vi.fn() } }))
vi.mock('../../src/utils/clipboard', () => ({ copyImageDataUrl: vi.fn() }))

import { ElMessage } from 'element-plus'
import { copyImageDataUrl } from '../../src/utils/clipboard'
import { copyChartImage } from '../../src/utils/chart-clipboard'

const PNG = 'data:image/png;base64,iVBORw0KGgo='

beforeEach(() => {
  vi.clearAllMocks()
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

  it('写剪贴板失败时提示改用保存图片', async () => {
    vi.mocked(copyImageDataUrl).mockResolvedValue(false)
    const getDataURL = vi.fn().mockReturnValue(PNG)

    await expect(copyChartImage({ getDataURL })).resolves.toBe(false)
    expect(ElMessage.error).toHaveBeenCalledWith('复制图片失败，请使用「保存图片」')
  })
})
