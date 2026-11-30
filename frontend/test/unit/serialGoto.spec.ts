/**
 * 「查看数据」深链定位的纯函数层（T2，无 DOM 无网络）。
 *
 * 契约来源：spec 2026-11-28 §6.3 与 Task 11 的后端 `/browse/` 参数
 * （`locate_serial` / `locate_serial_col` → 响应 `locate_index`）。
 * 只钉「发什么参数」与「目标列在不在当前显示列里」两件纯事；
 * 真正的滚动/轮询/flash 走 store 与 grid api，由 T3 `e2e/analysis/jump-to-view-data.spec.ts`
 * 端到端覆盖（轮询定时器与 ag-grid 实例在 node 环境里不可观测）。
 */
import { describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import {
  gotoQuery, isRowReadyForFlash, paramColumnMissing, useSerialGoto, type GotoTarget,
} from '../../src/pages/data/composables/useSerialGoto'

function target(over: Partial<GotoTarget> = {}): GotoTarget {
  return { serial: '4', param: 'KELVIN_VIN', ...over }
}

describe('gotoQuery', () => {
  it('无目标 / null → 空对象（首包不带任何定位键）', () => {
    expect(gotoQuery(null)).toEqual({})
    expect(gotoQuery(undefined)).toEqual({})
  })

  it('只有序列号时只产出 locate_serial', () => {
    expect(gotoQuery(target())).toEqual({ locate_serial: '4' })
  })

  it('带序列列时同时产出 locate_serial 与 locate_serial_col', () => {
    expect(gotoQuery(target({ serialCol: 'Serial_No' }))).toEqual({
      locate_serial: '4',
      locate_serial_col: 'Serial_No',
    })
  })

  it('空串序列号 / 空白序列列不产出键（后端把空串视为未提供）', () => {
    expect(gotoQuery(target({ serial: '' }))).toEqual({})
    expect(gotoQuery(target({ serial: '   ' }))).toEqual({})
    expect(gotoQuery(target({ serialCol: '   ' }))).toEqual({ locate_serial: '4' })
  })

  it('数字序列号字符串化（路由 query 一律是字符串）', () => {
    expect(gotoQuery(target({ serial: '0' }))).toEqual({ locate_serial: '0' })
  })

  it('带 site 时同时产出 locate_site 与 locate_site_col（点级定位）', () => {
    expect(gotoQuery(target({ site: '2', siteCol: 'Site_No' }))).toEqual({
      locate_serial: '4',
      locate_site: '2',
      locate_site_col: 'Site_No',
    })
  })

  it('空/缺失 site 不产出 site 键（回退 serial 级定位）', () => {
    expect(gotoQuery(target({ site: '  ', siteCol: 'Site_No' }))).toEqual({ locate_serial: '4' })
    expect(gotoQuery(target({ siteCol: 'Site_No' }))).toEqual({ locate_serial: '4' })
    expect(gotoQuery(target({ site: '2' }))).toEqual({
      locate_serial: '4',
      locate_site: '2',
    })
  })
})

describe('paramColumnMissing', () => {
  it('列不在当前显示列里 → true（需要先把它加进选中测试列）', () => {
    expect(paramColumnMissing('KELVIN_VIN', ['Serial_No', 'VCC'])).toBe(true)
  })

  it('列已显示 → false（不重复改选中集，避免重置用户的列筛选）', () => {
    expect(paramColumnMissing('KELVIN_VIN', ['Serial_No', 'KELVIN_VIN'])).toBe(false)
  })

  it('空参数名 → false（没有可加的列，交给定位逻辑自然失效）', () => {
    expect(paramColumnMissing('', ['Serial_No'])).toBe(false)
    expect(paramColumnMissing('   ', ['Serial_No'])).toBe(false)
  })
})

/**
 * 行渲染判据。
 *
 * 旧实现只看 `getDisplayedRowAtIndex` 非空 —— IRM 在块加载前就预建了整块占位 RowNode
 * （`data === undefined`），于是「目标行 ≥ 首块」时高亮静默丢失、成功 toast 照弹。
 * 这里把四种组合逐格钉死，占位那一格就是那条 bug 的形状。
 */
describe('isRowReadyForFlash', () => {
  it('占位行：没有 data、也未渲染 → false（IRM 预建节点，不能 flash）', () => {
    expect(isRowReadyForFlash(false, false)).toBe(false)
  })

  it('有 data 但不在渲染集（块已回、rowCtrl 未重建）→ false', () => {
    expect(isRowReadyForFlash(true, false)).toBe(false)
  })

  it('被渲染但没有 data（边界瞬态）→ false', () => {
    expect(isRowReadyForFlash(false, true)).toBe(false)
  })

  it('有 data 且已渲染 → true（唯一可以 flash 的组合）', () => {
    expect(isRowReadyForFlash(true, true)).toBe(true)
  })
})

/** 假 grid api：只实现 useSerialGoto 用到的那几个方法，便于钉「成功/超时/取消」三态。 */
function fakeGrid(initial: { data: unknown; rendered: boolean }) {
  const state = { ...initial }
  const node = { data: state.data as unknown }
  const api = {
    ensureIndexVisible: vi.fn(),
    ensureColumnVisible: vi.fn(),
    getDisplayedRowAtIndex: vi.fn(() => node),
    getRenderedNodes: vi.fn(() => (state.rendered ? [node] : [])),
    flashCells: vi.fn(),
    isDestroyed: () => false,
  }
  const set = (next: Partial<typeof state>) => {
    Object.assign(state, next)
    node.data = state.data
  }
  return { api, node, set }
}

describe('useSerialGoto.run：只对「有数据且已渲染」的行 flash', () => {
  const target: GotoTarget = { serial: '150', serialCol: 'Serial_No', param: 'KELVIN_VIN' }

  it('行有数据且已渲染 → flash 一次 + success（已是最终态，一拍即中）', async () => {
    const { api } = fakeGrid({ data: { Serial_No: '150' }, rendered: true })
    const toast = vi.fn()
    const goto = useSerialGoto({ gridApi: ref(api as any), ensureParamColumn: () => {}, toast })
    await goto.run(target, 149)
    expect(api.flashCells).toHaveBeenCalledTimes(1)
    expect(toast).toHaveBeenCalledWith('已定位到序列号 150', 'success')
  })

  it('占位行永远不到位（超时）→ 不 flash、只弹 info，不谎报成功', async () => {
    vi.useFakeTimers()
    try {
      const { api } = fakeGrid({ data: undefined, rendered: false })
      const toast = vi.fn()
      const goto = useSerialGoto({ gridApi: ref(api as any), ensureParamColumn: () => {}, toast })
      await goto.run(target, 149) // 首拍：占位 ⇒ 排下一拍
      await vi.advanceTimersByTimeAsync(10_200) // 吃完 10s 预算
      expect(api.flashCells).not.toHaveBeenCalled()
      expect(toast).toHaveBeenCalledTimes(1)
      expect(toast.mock.calls[0][1]).toBe('info')
      expect(String(toast.mock.calls[0][0])).toContain('未能定位到序列号 150')
    } finally {
      vi.useRealTimers()
    }
  })

  it('块数据后到：先占位、下一拍变「有数据且已渲染」→ 仍然 flash 成功', async () => {
    vi.useFakeTimers()
    try {
      const { api, set } = fakeGrid({ data: undefined, rendered: false })
      const toast = vi.fn()
      const goto = useSerialGoto({ gridApi: ref(api as any), ensureParamColumn: () => {}, toast })
      await goto.run(target, 149)
      expect(api.flashCells).not.toHaveBeenCalled()
      set({ data: { Serial_No: '150' } }) // 块回来了但 rowCtrl 还没重建
      await vi.advanceTimersByTimeAsync(200)
      expect(api.flashCells).not.toHaveBeenCalled()
      set({ rendered: true })
      await vi.advanceTimersByTimeAsync(200)
      expect(api.flashCells).toHaveBeenCalledTimes(1)
      expect(toast).toHaveBeenCalledWith('已定位到序列号 150', 'success')
    } finally {
      vi.useRealTimers()
    }
  })

  it('cancel 之后在途轮询立刻停：不 flash、不弹任何 toast', async () => {
    vi.useFakeTimers()
    try {
      const { api, set } = fakeGrid({ data: undefined, rendered: false })
      const toast = vi.fn()
      const goto = useSerialGoto({ gridApi: ref(api as any), ensureParamColumn: () => {}, toast })
      await goto.run(target, 149)
      goto.cancel()
      set({ data: { Serial_No: '150' }, rendered: true })
      await vi.advanceTimersByTimeAsync(10_200)
      expect(api.flashCells).not.toHaveBeenCalled()
      expect(toast).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('定位索引为 null（文件里没有这颗芯片）→ 只弹 info「未能在该文件中找到所选芯片」', async () => {
    const { api } = fakeGrid({ data: undefined, rendered: false })
    const toast = vi.fn()
    const goto = useSerialGoto({ gridApi: ref(api as any), ensureParamColumn: () => {}, toast })
    await goto.run(target, null)
    expect(api.ensureIndexVisible).not.toHaveBeenCalled()
    expect(toast).toHaveBeenCalledWith('未能在该文件中找到所选芯片', 'info')
  })
})
