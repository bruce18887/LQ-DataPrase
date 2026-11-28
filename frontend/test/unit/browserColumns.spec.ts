/**
 * T2：查看数据表格的列定义与单元格着色。
 *
 * 红/橙优先级是这条链路的承重判据：橙格来自新的 `__borderline_cells__`，
 * 红格来自既有 `__fail_cells__`；两者同时命中时必须红。把这些规则从
 * DataBrowserAgGrid.vue 抽成纯函数，才能在 0.4s 的 vitest 里钉住。
 */
import { describe, expect, it } from 'vitest'

import {
  browserCellStyle,
  buildBrowserColumnDefs,
  buildBrowserGridModels,
  headerMenuCopyLabel,
  resolveDisplayCols,
  type BuildBrowserColumnDefsOptions,
} from '../../src/pages/data/components/browser/browserColumns'

const LIGHT_RED = { backgroundColor: 'var(--error-2)', color: '#ffffff', fontWeight: 'bold' }
const DARK_RED = { backgroundColor: '#b91c1c', color: '#fecaca', fontWeight: 'bold' }
const LIGHT_ORANGE = { backgroundColor: '#f59e0b', color: '#451a03', fontWeight: 'bold' }
const DARK_ORANGE = { backgroundColor: '#f9a825', color: '#451a03', fontWeight: 'bold' }

function params(field: string, data: Record<string, any> | null) {
  return { colDef: { field }, data }
}

describe('browserCellStyle', () => {
  it('fail_cells 命中 → 红色（light/dark 各一套）', () => {
    const data = { __fail_cells__: ['A'], __borderline_cells__: [] }
    expect(browserCellStyle(params('A', data), false)).toEqual(LIGHT_RED)
    expect(browserCellStyle(params('A', data), true)).toEqual(DARK_RED)
  })

  it('borderline_cells 命中 → 橙色（light/dark 各一套）', () => {
    const data = { __fail_cells__: [], __borderline_cells__: ['B'] }
    expect(browserCellStyle(params('B', data), false)).toEqual(LIGHT_ORANGE)
    expect(browserCellStyle(params('B', data), true)).toEqual(DARK_ORANGE)
  })

  it('同一单元格同时命中红与橙 → 红优先', () => {
    const data = { __fail_cells__: ['C'], __borderline_cells__: ['C'] }
    expect(browserCellStyle(params('C', data), false)).toEqual(LIGHT_RED)
  })

  it('未命中 / 无行数据 / 无字段 → 不着色', () => {
    expect(browserCellStyle(params('D', { __fail_cells__: ['A'] }), false)).toBeNull()
    expect(browserCellStyle(params('D', null), false)).toBeNull()
    expect(browserCellStyle({ colDef: {}, data: { __fail_cells__: ['D'] } }, false)).toBeNull()
  })
})

describe('buildBrowserGridModels', () => {
  it('grid 未就绪时返回空模型', () => {
    expect(buildBrowserGridModels(null)).toEqual({ sort_model: '[]', filter_model: '{}' })
  })

  it('排序按 sortIndex 还原，过滤模型原样透传', () => {
    const api = {
      getColumnState: () => [
        { colId: 'B', sort: 'desc', sortIndex: 1 },
        { colId: 'A', sort: 'asc', sortIndex: 0 },
        { colId: 'C', sort: null },
      ],
      getFilterModel: () => ({ A: { filterType: 'number', filter: 1 } }),
    }
    expect(buildBrowserGridModels(api)).toEqual({
      sort_model: JSON.stringify([{ colId: 'A', sort: 'asc' }, { colId: 'B', sort: 'desc' }]),
      filter_model: JSON.stringify({ A: { filterType: 'number', filter: 1 } }),
    })
  })
})

describe('buildBrowserColumnDefs', () => {
  const opts = {
    displayCols: ['A', 'B', 'SERIAL'],
    colMeta: {
      A: { unit: 'ohm', min: '0', max: '2' },
      B: { unit: '-', min: '', max: '' },
      SERIAL: { unit: '', min: '', max: '' },
    },
    numericColumns: ['A', 'SERIAL'],
    defaultHiddenCols: ['B'],
    pinnedCols: ['SERIAL'],
    highlightTriggerCol: 'SERIAL',
    isSystemCol: (c: string) => c === 'SERIAL',
    isDark: false,
  }

  function defs(overrides: Partial<BuildBrowserColumnDefsOptions> = {}) {
    return buildBrowserColumnDefs({ ...opts, ...overrides })
  }

  it('表头两行：第一行列名(单位)，第二行规格范围，系统列不追加空括号', () => {
    const byField = Object.fromEntries(defs().map((d: any) => [d.field, d]))
    expect(byField.A.headerName).toBe('A (ohm)\n[0, 2]')
    expect(byField.B.headerName).toBe('B')
    expect(byField.SERIAL.headerName).toBe('SERIAL')
  })

  it('有规格的表头挂两行样式类，悬停提示保留单行全文', () => {
    const byField = Object.fromEntries(defs().map((d: any) => [d.field, d]))
    expect(byField.A.headerClass).toBe('dp-header-2l')
    expect(byField.A.headerTooltip).toBe('A (ohm) [0, 2]')
    expect(byField.B.headerClass).toBeUndefined()
    expect(byField.B.headerTooltip).toBeUndefined()
  })

  it('有普查计数时追加第三行与 tooltip，Fail 用实际失败数', () => {
    const byField = Object.fromEntries(defs({
      colMeta: {
        A: {
          unit: 'ohm', min: '0', max: '2',
          valid_count: 7, only_item_fail_count: 9, total_fail_count: 3,
        },
      },
    }).map((d: any) => [d.field, d]))
    expect(byField.A.headerName).toBe('A (ohm)\n[0, 2]\nValid 7 · Fail 3')
    expect(byField.A.headerClass).toBe('dp-header-2l dp-header-3l')
    expect(byField.A.headerTooltip).toContain('Valid 7')
    expect(byField.A.headerTooltip).toContain('Fail 3')
    expect(byField.A.headerTooltip).toContain('含同时多项失败')
    // 介绍书承诺「悬停表头可看完整解释（含测试顺序按文件列顺序）」——文案必须真的在 tooltip 里
    expect(byField.A.headerTooltip).toContain('测试顺序按文件列顺序')
  })

  it('只有 Only Fail 计数时不渲染第三行（Fail 必须是实际失败数）', () => {
    const byField = Object.fromEntries(defs({
      colMeta: {
        A: { unit: 'ohm', min: '0', max: '2', valid_count: 7, only_item_fail_count: 3 },
      },
    }).map((d: any) => [d.field, d]))
    expect(byField.A.headerName).toBe('A (ohm)\n[0, 2]')
    expect(byField.A.headerClass).toBe('dp-header-2l')
  })

  it('无计数时仍保持两行且不挂三行类', () => {
    const byField = Object.fromEntries(defs().map((d: any) => [d.field, d]))
    expect(byField.A.headerName).toBe('A (ohm)\n[0, 2]')
    expect(byField.A.headerClass).toBe('dp-header-2l')
  })

  it('单边规格以 - 占位', () => {
    const byField = Object.fromEntries(
      defs({ colMeta: { A: { unit: 'V', min: '', max: '5' } } }).map((d: any) => [d.field, d]),
    )
    expect(byField.A.headerName).toBe('A (V)\n[-, 5]')
  })

  it('默认列宽 150（ag-grid v35 无 defaultColWidth，只能写在 colDef 上）', () => {
    const byField = Object.fromEntries(defs().map((d: any) => [d.field, d]))
    expect(byField.A.width).toBe(150)
    expect(byField.B.width).toBe(150)
    expect(byField.SERIAL.width).toBe(150)
  })

  it('数值列挂 number filter，其余挂 text filter', () => {
    const byField = Object.fromEntries(defs().map((d: any) => [d.field, d]))
    expect(byField.A.filter).toBe('agNumberColumnFilter')
    expect(byField.B.filter).toBe('agTextColumnFilter')
  })

  it('默认隐藏列 hide=true，固定列 pinned=left', () => {
    const byField = Object.fromEntries(defs().map((d: any) => [d.field, d]))
    expect(byField.B.hide).toBe(true)
    expect(byField.SERIAL.pinned).toBe('left')
  })

  it('只有高亮触发列带触发类与右键提示', () => {
    const byField = Object.fromEntries(defs().map((d: any) => [d.field, d]))
    expect(byField.SERIAL.cellClass).toBe('row-highlight-trigger')
    expect(byField.SERIAL.headerTooltip).toContain('右键序列号')
    expect(byField.A.cellClass).toBeUndefined()
  })

  it('无序列列（触发列为空）时没有触发类', () => {
    const byField = Object.fromEntries(
      defs({ highlightTriggerCol: '' }).map((d: any) => [d.field, d]),
    )
    expect(byField.SERIAL.cellClass).toBeUndefined()
    expect(byField.SERIAL.headerTooltip).toBeUndefined()
  })

  it('保留隐藏的 __fail_cells__ 占位列', () => {
    const sentinel = defs().find((d: any) => d.field === '__fail_cells__')
    expect(sentinel).toMatchObject({ hide: true })
  })
})

describe('headerMenuCopyLabel', () => {
  it('测试项与系统列使用不同文案', () => {
    expect(headerMenuCopyLabel(false)).toBe('复制测试项名字')
    expect(headerMenuCopyLabel(true)).toBe('复制列名')
  })
})

describe('resolveDisplayCols', () => {
  const all = ['S1', 'T1', 'S2', 'T2', 'T3']
  const sys = ['S1', 'S2']

  it('系统列恒显示且前置，测试列保持文件序', () => {
    expect(resolveDisplayCols(all, sys, [])).toEqual({
      systemCols: ['S1', 'S2'],
      testCols: ['T1', 'T2', 'T3'],
      displayCols: ['S1', 'S2', 'T1', 'T2', 'T3'],
    })
  })

  it('选中测试列非空时只显示选中的（系统列不裁）', () => {
    expect(resolveDisplayCols(all, sys, ['T3', 'T1']).displayCols).toEqual([
      'S1', 'S2', 'T1', 'T3',
    ])
  })
})
