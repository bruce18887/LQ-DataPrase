/**
 * pickHighlightPoints（T2）：点级高亮选择器。
 *
 * 承重判据：框选产生的 chips 是 (site, serial) 点级身份——只点亮框内命中的那颗，
 * 不得因同 serial 在其它 Site 有点而整列点亮；子集面板的 serials 贡献仍按
 * serial 级展开（value_range 固化路径的既有语义）。
 */
import { describe, it, expect } from 'vitest'
import { pickHighlightPoints } from '../../src/pages/analysis/composables/serialHighlight'

interface P { realSerial: number | string; site?: number | string; tag: string }

describe('pickHighlightPoints：点级 chips 与 serial 级 legacy 并集', () => {
  const lane: P[] = [
    { realSerial: 4, site: 2, tag: 's2-4' },
    { realSerial: 4, site: 1, tag: 's1-4' },
    { realSerial: 5, site: 2, tag: 's2-5' },
  ]

  it('chips 只挑命中 (site, serial) 的点，不点亮同 serial 的其它 Site', () => {
    const out = pickHighlightPoints([lane], { chips: [{ site: 2, serial: 4 }] })
    expect(out[0].map((p) => p.tag)).toEqual(['s2-4'])
  })

  it('chips 无 site 时按 serial 匹配（无 Site 列文件的兼容口径）', () => {
    const out = pickHighlightPoints([lane], { chips: [{ serial: 4 }] })
    expect(out[0].map((p) => p.tag)).toEqual(['s2-4', 's1-4'])
  })

  it('serials 仍按 serial 级展开（子集面板 value_range 固化语义）', () => {
    const out = pickHighlightPoints([lane], { serials: [4] })
    expect(out[0].map((p) => p.tag)).toEqual(['s2-4', 's1-4'])
  })

  it('chips ∪ serials：并集且不重复', () => {
    const out = pickHighlightPoints([lane], {
      chips: [{ site: 2, serial: 4 }],
      serials: [4, 5],
    })
    expect(out[0].map((p) => p.tag)).toEqual(['s2-4', 's1-4', 's2-5'])
  })

  it('无 site 字段的点与 {serial} chip 匹配', () => {
    const noSite = [{ realSerial: 7, tag: 'no-site' }]
    expect(pickHighlightPoints([noSite], { chips: [{ serial: 7 }] })[0]).toHaveLength(1)
  })

  it('严格类型：number 4 不匹配字符串 "4"', () => {
    const strSerial = [{ realSerial: '4', site: 2, tag: 'str' }]
    expect(pickHighlightPoints([strSerial], { chips: [{ site: 2, serial: 4 }] })[0]).toEqual([])
  })
})
