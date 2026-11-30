import { describe, expect, it } from 'vitest'

import type { DataCombination, DataFile } from '../../src/types'
import {
  FILES_PAGE_SIZE,
  pageFromNextUrl,
  refreshCombinationSnapshot,
  type CombinationSnapshotState,
} from '../../src/pages/data/components/combination/combinationSnapshot'
import { dropStaleSelection } from '../../src/utils/staleSelection'

/**
 * T2：组合页快照的原子性（UI-3 / F5）与「选中项已失效」的判据（F10）。
 *
 * 分层理由（`docs/reference/testing-gates.md`、lessons R2）：矩阵在这里全跑，浏览器
 * 那层只留一条「接线证明」。要在浏览器里凑出 >100 个文件、再让第 N 页恰好失败，
 * 既贵又只能测一种形状；而这条缺陷的本质是「**半份快照被当成一致的整体提交**」，
 * 它在 DOM 上根本没有可判的形状（界面看起来完全是个正常列表）。
 *
 * 夹具用普通对象冒充 ref（`{value}`）—— 被测函数只认这一层最小面，
 * 于是「有没有写」在断言里就是逐字比较 `value`。
 */

function combo(id: number, name = `combo-${id}`): DataCombination {
  return {
    id, name, kind: 'lab', batch_name: '', description: '',
    file_count: 1, batched_file_count: 0, ungrouped_hint: 0,
    unbatched_file_count: 1, unbatched_file_count_unused: 0,
    created_at: '', updated_at: '',
  } as unknown as DataCombination
}

function file(id: number): DataFile {
  return {
    id, filename: `f${id}.csv`, format_type: 'csv', file_type: 'single', batch_name: '',
    row_count: 1, col_count: 1, program_name: '', status: 'ready', created_at: '',
    combination_id: 1,
  } as unknown as DataFile
}

type PageSpec = { results: DataFile[]; next?: string | null }

interface HarnessOptions {
  combinations: unknown
  pages: Record<number, PageSpec>
  failOnPage?: number
  failCombinations?: boolean
}

/** 可控的 API 替身：记录每一趟请求的页码，指定那一页直接抛错（等价于 abort / 500）。 */
function makeHarness({ combinations, pages, failOnPage, failCombinations }: HarnessOptions) {
  const requestedPages: Array<number | undefined> = []
  return {
    requestedPages,
    deps: {
      listCombinations: async () => {
        if (failCombinations) throw new Error('combinations aborted')
        return { data: combinations }
      },
      listFilesPage: async (page?: number) => {
        requestedPages.push(page)
        if (page === failOnPage) throw new Error(`page ${page} aborted`)
        return { data: pages[page ?? 1] }
      },
    },
  }
}

function makeState(over: Partial<CombinationSnapshotState> = {}): CombinationSnapshotState {
  return {
    combinations: { value: [combo(1)] },
    files: { value: [file(1)] },
    activeId: { value: 1 },
    ...over,
  }
}

/** 三页、每页一条，第 3 页是「新来的那个文件」——混合快照就看它有没有单独落地 */
function threePages(): Record<number, PageSpec> {
  return {
    1: { results: [file(11)], next: `/api/v1/files/?page=2&page_size=${FILES_PAGE_SIZE}` },
    2: { results: [file(12)], next: `/api/v1/files/?page=3&page_size=${FILES_PAGE_SIZE}` },
    3: { results: [file(13)], next: null },
  }
}

describe('refreshCombinationSnapshot 成功路径', () => {
  it('单页（无 next）只发一次文件请求，两份 ref 一起提交', async () => {
    const h = makeHarness({ combinations: [combo(7)], pages: { 1: { results: [file(1)], next: null } } })
    const state = makeState()
    await expect(refreshCombinationSnapshot(h.deps, state)).resolves.toBe(true)
    expect(h.requestedPages).toEqual([1])
    expect(state.combinations.value.map((c) => c.id)).toEqual([7])
    expect(state.files.value.map((f) => f.id)).toEqual([1])
  })

  it('多页按 next 顺序合并成一份完整列表（页码取自 next，不自己猜）', async () => {
    const h = makeHarness({ combinations: [combo(7)], pages: threePages() })
    const state = makeState()
    await refreshCombinationSnapshot(h.deps, state)
    expect(h.requestedPages).toEqual([1, 2, 3])
    expect(state.files.value.map((f) => f.id)).toEqual([11, 12, 13])
  })

  it('裸数组载荷（不分页的旧形状）不再翻第二页', async () => {
    const h = makeHarness({ combinations: [combo(7)], pages: { 1: { results: [file(1), file(2)] } } })
    // 让第一页直接返回数组而不是 {results,next}
    const deps = { listCombinations: h.deps.listCombinations, listFilesPage: async () => ({ data: [file(1), file(2)] }) }
    const state = makeState()
    await refreshCombinationSnapshot(deps, state)
    expect(state.files.value.map((f) => f.id)).toEqual([1, 2])
  })

  it('组合载荷不是数组时按空表提交（不炸、也不留旧表）', async () => {
    const h = makeHarness({ combinations: { detail: 'Not found' }, pages: { 1: { results: [], next: null } } })
    const state = makeState()
    await refreshCombinationSnapshot(h.deps, state)
    expect(state.combinations.value).toEqual([])
  })

  it('activeId 仍在新列表里则保留', async () => {
    const h = makeHarness({ combinations: [combo(1), combo(2)], pages: { 1: { results: [], next: null } } })
    const state = makeState({ activeId: { value: 2 } })
    await refreshCombinationSnapshot(h.deps, state)
    expect(state.activeId.value).toBe(2)
  })

  /**
   * 反向半边（F10 在组合页那一侧的消费点）：选中项已不在新列表里 ⇒ 提交时一起归零。
   *
   * 少了这条，`combinationSnapshot.ts` 里那句 `dropStaleSelection(activeId, …)` 就是
   * 「接了线但没人查」—— 实测把该行注释掉，本文件其余 14 条照绿（2026-11-30 验齿记过）。
   * 界面后果是右侧文件区继续对着一个已删除的组合渲染，而列表里根本没有那一行可点回去。
   */
  it('选中的组合已被删除 ⇒ 提交时 activeId 一起归零（不留「新列表 + 旧选中」）', async () => {
    const h = makeHarness({ combinations: [combo(5)], pages: { 1: { results: [], next: null } } })
    const state = makeState({ activeId: { value: 1 } })
    await refreshCombinationSnapshot(h.deps, state)
    expect(state.combinations.value.map((c) => c.id)).toEqual([5])
    expect(state.activeId.value).toBeNull()
  })
})

describe('refreshCombinationSnapshot 的原子性（F5）', () => {
  it('第 3 页失败 ⇒ 抛出，且组合与文件都保持上一份成功快照（绝不「新组合 + 旧文件」）', async () => {
    const h = makeHarness({ combinations: [combo(9)], pages: threePages(), failOnPage: 3 })
    const state = makeState()
    const before = { combinations: state.combinations.value, files: state.files.value }
    await expect(refreshCombinationSnapshot(h.deps, state)).rejects.toThrow('page 3 aborted')
    // 逐字比较引用：任何形式的半提交（哪怕只把组合换掉）都会在这里红。
    expect(state.combinations.value).toBe(before.combinations)
    expect(state.files.value).toBe(before.files)
    expect(state.combinations.value.map((c) => c.id)).toEqual([1])
    expect(state.files.value.map((f) => f.id)).toEqual([1])
  })

  it('第 2 页失败 ⇒ 已经拿到的第 1 页也不会单独落地', async () => {
    const h = makeHarness({ combinations: [combo(9)], pages: threePages(), failOnPage: 2 })
    const state = makeState()
    await expect(refreshCombinationSnapshot(h.deps, state)).rejects.toThrow()
    expect(state.files.value.map((f) => f.id)).toEqual([1])
    expect(state.combinations.value.map((c) => c.id)).toEqual([1])
  })

  it('反向半边：组合请求失败时文件快照同样不动（不是只护住一半）', async () => {
    const h = makeHarness({ combinations: [], pages: { 1: { results: [file(9)], next: null } }, failCombinations: true })
    const state = makeState()
    await expect(refreshCombinationSnapshot(h.deps, state)).rejects.toThrow('combinations aborted')
    expect(state.files.value.map((f) => f.id)).toEqual([1])
    expect(state.combinations.value.map((c) => c.id)).toEqual([1])
  })

  it('失败的那一趟不改 activeId（快照整体保持，选中项在新列表里本来就还成立）', async () => {
    const h = makeHarness({ combinations: [combo(1)], pages: threePages(), failOnPage: 3 })
    const state = makeState({ activeId: { value: 1 } })
    await expect(refreshCombinationSnapshot(h.deps, state)).rejects.toThrow()
    expect(state.activeId.value).toBe(1)
  })
})

describe('refreshCombinationSnapshot 的序号守卫', () => {
  it('第一趟就被取代 ⇒ 返回 false，两份 ref 一个字都不写', async () => {
    const h = makeHarness({ combinations: [combo(9)], pages: { 1: { results: [file(9)], next: null } } })
    const state = makeState()
    const committed = await refreshCombinationSnapshot(h.deps, state, () => true)
    expect(committed).toBe(false)
    expect(state.combinations.value.map((c) => c.id)).toEqual([1])
    expect(state.files.value.map((f) => f.id)).toEqual([1])
  })

  it('翻页途中被取代 ⇒ 已到手的前两页也不提交（半份快照同样是半份）', async () => {
    const h = makeHarness({ combinations: [combo(9)], pages: threePages() })
    const state = makeState()
    let ticks = 0
    const committed = await refreshCombinationSnapshot(h.deps, state, () => {
      ticks += 1
      return ticks >= 2
    })
    expect(committed).toBe(false)
    expect(state.files.value.map((f) => f.id)).toEqual([1])
    expect(state.combinations.value.map((c) => c.id)).toEqual([1])
  })
})

describe('pageFromNextUrl', () => {
  it('绝对与相对 next 都能取到页码；缺 page / 非数字 / 0 一律回 undefined', () => {
    expect(pageFromNextUrl('http://h/api/v1/files/?page=4&page_size=100')).toBe(4)
    expect(pageFromNextUrl('/api/v1/files/?page=2')).toBe(2)
    expect(pageFromNextUrl('/api/v1/files/')).toBeUndefined()
    expect(pageFromNextUrl('/api/v1/files/?page=abc')).toBeUndefined()
    expect(pageFromNextUrl('/api/v1/files/?page=0')).toBeUndefined()
    expect(pageFromNextUrl(null)).toBeUndefined()
    expect(pageFromNextUrl(undefined)).toBeUndefined()
  })
})

describe('dropStaleSelection（F10 判据）', () => {
  const rows = [combo(1), combo(2), combo(3)]

  it('没选 / 选了但仍存在 ⇒ 原样返回，不把用户的输入清掉', () => {
    expect(dropStaleSelection(null, rows)).toBeNull()
    expect(dropStaleSelection(undefined, rows)).toBeNull()
    expect(dropStaleSelection(2, rows)).toBe(2)
  })

  it('选中的行已被删除 ⇒ 归零（筛选/选中不再指向不存在的 id）', () => {
    expect(dropStaleSelection(9, rows)).toBeNull()
    expect(dropStaleSelection(1, [])).toBeNull()
  })

  it('只按 id 认人，不看对象同一性（重新拉到的列表是另一批实例）', () => {
    expect(dropStaleSelection(1, [combo(1)])).toBe(1)
    expect(dropStaleSelection(1, [combo(1), combo(2)])).toBe(1)
  })
})
