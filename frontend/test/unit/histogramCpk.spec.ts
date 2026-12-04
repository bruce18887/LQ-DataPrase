import { describe, it, expect } from 'vitest'

import { buildCpkCards } from '../../src/pages/analysis/composables/histogramCpk'

const CLRS = { green: '#0f0', red: '#f00', orange: '#fa0' }

describe('buildCpkCards — CPK 卡与同排统计的口径标记', () => {
  it('不处理却显示 filtered CPK → 值带 (cut)，与范围表同词', () => {
    const cards = buildCpkCards({
      cpk: 1.2, cpk_level: 'D', cpk_color: 'red',
      filtered_cpk: 3.19, filtered_cpk_level: 'A', filtered_cpk_color: 'green',
    }, 'RDL', false, CLRS)
    expect(cards).toEqual([{
      label: 'CPK', value: '3.1900 (A) (cut)', color: '#0f0',
    }])
  })

  it('裁剪口径下 filtered CPK 不再重复标 (cut)（同排全是裁剪值）', () => {
    const cards = buildCpkCards({
      cpk: 1.2, cpk_level: 'D', cpk_color: 'red',
      filtered_cpk: 3.19, filtered_cpk_level: 'A', filtered_cpk_color: 'green',
    }, 'RDL', true, CLRS)
    expect(cards).toEqual([{
      label: 'CPK', value: '3.1900 (A)', color: '#0f0',
    }])
  })

  it('无异常值（filtered_cpk 为 null）→ 全量 CPK，无标记', () => {
    const cards = buildCpkCards({
      cpk: 1.43, cpk_level: 'B', cpk_color: 'orange',
    }, 'RDL', false, CLRS)
    expect(cards).toEqual([{
      label: 'CPK', value: '1.4300 (B)', color: '#fa0',
    }])
  })

  it('CL 双卡口径不变（CPK(RDL) / CPK(Custom) 都用全量值，不加 cut）', () => {
    const cards = buildCpkCards({
      cpk: 1.2, cpk_level: 'D', cpk_color: 'red',
      custom_cpk: 0.9, custom_cpk_level: 'D', custom_cpk_color: 'red',
      filtered_cpk: 3.19, filtered_cpk_level: 'A', filtered_cpk_color: 'green',
    }, 'CL', false, CLRS)
    expect(cards).toEqual([
      { label: 'CPK(RDL)', value: '1.2000 (D)', color: '#f00' },
      { label: 'CPK(Custom)', value: '0.9000 (D)', color: '#f00' },
    ])
  })

  it('CL 但自定义限未改变 CPK → 退回单卡', () => {
    const cards = buildCpkCards({
      cpk: 1.2, cpk_level: 'D', cpk_color: 'red',
      custom_cpk: 1.2, custom_cpk_level: 'D', custom_cpk_color: 'red',
      filtered_cpk: 3.19, filtered_cpk_level: 'A', filtered_cpk_color: 'green',
    }, 'CL', false, CLRS)
    expect(cards).toEqual([{
      label: 'CPK', value: '3.1900 (A) (cut)', color: '#0f0',
    }])
  })

  it('无 CPK → 占位 -', () => {
    expect(buildCpkCards({}, 'RDL', false, CLRS)).toEqual([{
      label: 'CPK', value: '-', color: undefined,
    }])
  })
})
