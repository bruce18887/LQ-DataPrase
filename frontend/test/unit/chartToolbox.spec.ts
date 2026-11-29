// frontend/test/unit/chartToolbox.spec.ts
import * as echarts from 'echarts/core'
import { ToolboxComponent } from 'echarts/components'
import { SVGRenderer } from 'echarts/renderers'
import { beforeEach, describe, expect, it, vi } from 'vitest'

echarts.use([ToolboxComponent, SVGRenderer])

const copyChartImage = vi.hoisted(() => vi.fn().mockResolvedValue(true))
vi.mock('../../src/utils/chart-clipboard', () => ({ copyChartImage }))

import { buildChartToolbox } from '../../src/utils/chart-bar'

beforeEach(() => {
  copyChartImage.mockClear()
})

describe('buildChartToolbox', () => {
  it('ECharts 实际渲染保存和复制两个按钮', () => {
    const chart = echarts.init(null, undefined, {
      renderer: 'svg',
      ssr: true,
      width: 320,
      height: 200,
    })
    try {
      chart.setOption({
        animation: false,
        toolbox: buildChartToolbox({ name: 'P1_分析' }),
        series: [],
      })
      const titles = chart.getZr().storage.getDisplayList()
        .map((element) => (element as any).__title)
        .filter(Boolean)
      expect(titles).toEqual(['保存图片', '复制图片'])
    } finally {
      chart.dispose()
    }
  })

  it('保存图片之外提供复制图片按钮', () => {
    const toolbox = buildChartToolbox({ name: 'P1_分析' }) as any
    expect(toolbox.feature.saveAsImage.title).toBe('保存图片')
    expect(toolbox.feature.myCopyImage.show).toBe(true)
    expect(toolbox.feature.myCopyImage.title).toBe('复制图片')
  })

  it('复制按钮把 ECharts api 交给 copyChartImage', () => {
    const toolbox = buildChartToolbox({ name: 'P1_分析' }) as any
    const api = { getDataURL: vi.fn().mockReturnValue('data:image/png;base64,AA') }

    toolbox.feature.myCopyImage.onclick(null, api)

    expect(copyChartImage).toHaveBeenCalledWith(api)
  })
})
