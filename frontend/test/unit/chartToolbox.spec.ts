// frontend/test/unit/chartToolbox.spec.ts
import { beforeEach, describe, expect, it, vi } from 'vitest'

const copyChartImage = vi.hoisted(() => vi.fn().mockResolvedValue(true))
vi.mock('../../src/utils/chart-clipboard', () => ({ copyChartImage }))

import { buildChartToolbox } from '../../src/utils/chart-bar'

beforeEach(() => {
  copyChartImage.mockClear()
})

describe('buildChartToolbox', () => {
  it('保存图片之外提供复制图片按钮', () => {
    const toolbox = buildChartToolbox({ name: 'P1_分析' }) as any
    expect(toolbox.feature.saveAsImage.title).toBe('保存图片')
    expect(toolbox.feature.copyImage.show).toBe(true)
    expect(toolbox.feature.copyImage.title).toBe('复制图片')
  })

  it('复制按钮把 ECharts api 交给 copyChartImage', () => {
    const toolbox = buildChartToolbox({ name: 'P1_分析' }) as any
    const api = { getDataURL: vi.fn().mockReturnValue('data:image/png;base64,AA') }

    toolbox.feature.copyImage.onclick(null, api)

    expect(copyChartImage).toHaveBeenCalledWith(api)
  })
})
