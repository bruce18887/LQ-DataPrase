import { describe, it, expect } from 'vitest'

import { buildCpkCards } from '../../src/pages/analysis/composables/histogramCpk'

const CLRS = { green: '#0f0', red: '#f00', orange: '#fa0' }

describe('buildCpkCards — CPK 卡跟随「异常值处理」开关', () => {
  it('不处理（useFiltered=false）→ 全量 CPK，即使 filtered 值可用', () => {
    const cards = buildCpkCards({
      cpk: 1.2, cpk_level: 'D', cpk_color: 'red',
      filtered_cpk: 3.19, filtered_cpk_level: 'A', filtered_cpk_color: 'green',
    }, 'RDL', false, CLRS)
    expect(cards).toEqual([{
      label: 'CPK', value: '1.2000 (D)', color: '#f00',
    }])
  })

  it('裁剪范围（useFiltered=true）→ filtered CPK', () => {
    const cards = buildCpkCards({
      cpk: 1.2, cpk_level: 'D', cpk_color: 'red',
      filtered_cpk: 3.19, filtered_cpk_level: 'A', filtered_cpk_color: 'green',
    }, 'RDL', true, CLRS)
    expect(cards).toEqual([{
      label: 'CPK', value: '3.1900 (A)', color: '#0f0',
    }])
  })

  it('裁剪范围但无异常值（filtered_cpk 为 null）→ 回退全量 CPK', () => {
    const cards = buildCpkCards({
      cpk: 1.43, cpk_level: 'B', cpk_color: 'orange',
    }, 'RDL', true, CLRS)
    expect(cards).toEqual([{
      label: 'CPK', value: '1.4300 (B)', color: '#fa0',
    }])
  })

  it('CL 双卡不处理 → 全量 CPK(RDL) / CPK(Custom)', () => {
    const cards = buildCpkCards({
      cpk: 1.2, cpk_level: 'D', cpk_color: 'red',
      custom_cpk: 0.9, custom_cpk_level: 'D', custom_cpk_color: 'red',
      filtered_cpk: 3.19, filtered_cpk_level: 'A', filtered_cpk_color: 'green',
      filtered_custom_cpk: 2.8, filtered_custom_cpk_level: 'A',
      filtered_custom_cpk_color: 'green',
    }, 'CL', false, CLRS)
    expect(cards).toEqual([
      { label: 'CPK(RDL)', value: '1.2000 (D)', color: '#f00' },
      { label: 'CPK(Custom)', value: '0.9000 (D)', color: '#f00' },
    ])
  })

  it('CL 双卡裁剪范围 → filtered CPK(RDL) / filtered CPK(Custom)', () => {
    const cards = buildCpkCards({
      cpk: 1.2, cpk_level: 'D', cpk_color: 'red',
      custom_cpk: 0.9, custom_cpk_level: 'D', custom_cpk_color: 'red',
      filtered_cpk: 3.19, filtered_cpk_level: 'A', filtered_cpk_color: 'green',
      filtered_custom_cpk: 2.8, filtered_custom_cpk_level: 'B',
      filtered_custom_cpk_color: 'orange',
    }, 'CL', true, CLRS)
    expect(cards).toEqual([
      { label: 'CPK(RDL)', value: '3.1900 (A)', color: '#0f0' },
      { label: 'CPK(Custom)', value: '2.8000 (B)', color: '#fa0' },
    ])
  })

  it('CL 裁剪范围但 filtered custom 缺失 → 双卡回退全量对', () => {
    const cards = buildCpkCards({
      cpk: 1.2, cpk_level: 'D', cpk_color: 'red',
      custom_cpk: 0.9, custom_cpk_level: 'D', custom_cpk_color: 'red',
      filtered_cpk: 3.19, filtered_cpk_level: 'A', filtered_cpk_color: 'green',
    }, 'CL', true, CLRS)
    expect(cards).toEqual([
      { label: 'CPK(RDL)', value: '1.2000 (D)', color: '#f00' },
      { label: 'CPK(Custom)', value: '0.9000 (D)', color: '#f00' },
    ])
  })

  it('CL 但自定义限未改变 CPK → 退回单卡（按当前口径）', () => {
    const cards = buildCpkCards({
      cpk: 1.2, cpk_level: 'D', cpk_color: 'red',
      custom_cpk: 1.2, custom_cpk_level: 'D', custom_cpk_color: 'red',
      filtered_cpk: 3.19, filtered_cpk_level: 'A', filtered_cpk_color: 'green',
      filtered_custom_cpk: 3.19, filtered_custom_cpk_level: 'A',
      filtered_custom_cpk_color: 'green',
    }, 'CL', true, CLRS)
    expect(cards).toEqual([{
      label: 'CPK', value: '3.1900 (A)', color: '#0f0',
    }])
  })

  it('CL 但未填自定义限（custom_cpk 为 null）→ 仍按开关走单卡 filtered', () => {
    const cards = buildCpkCards({
      cpk: 1.2, cpk_level: 'D', cpk_color: 'red',
      filtered_cpk: 3.19, filtered_cpk_level: 'A', filtered_cpk_color: 'green',
    }, 'CL', true, CLRS)
    expect(cards).toEqual([{
      label: 'CPK', value: '3.1900 (A)', color: '#0f0',
    }])
  })

  it('无 CPK → 占位 -', () => {
    expect(buildCpkCards({}, 'RDL', false, CLRS)).toEqual([{
      label: 'CPK', value: '-', color: undefined,
    }])
  })
})
