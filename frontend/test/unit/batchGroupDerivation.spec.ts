import { describe, expect, it } from 'vitest'

import {
  filterDirRows,
  groupCombinationStatus,
  pruneExpandedBatches,
  pruneSelectedIds,
  sumListedByteSize,
  toBatchGroups,
  unregisteredDirsOf,
  type BatchGroup,
} from '../../src/pages/data/composables/useBatchGroupStats'

/**
 * T2：`BatchDataTab.vue` 的派生逻辑外移到 `useBatchGroupStats.ts` 之后的钉子。
 *
 * UI-3 第一笔提交只做「等量外移」，所以本文件断言的**全部是外移前既有行为**：
 * 组件里那段内联代码没有一份直接测试（只有 `combination-final-fixes.spec.ts` 从
 * 浏览器侧看批次头的文案），拆出来正好把这六个纯函数钉住，好让第二笔提交的
 * 「行为字节级不变」有可比对的东西。判据全部走纯函数，不需要浏览器（分层口径见
 * `docs/reference/testing-gates.md`：能在 T2 表达的矩阵就别搬到 T3 点一遍）。
 */

function dir(over: Record<string, unknown> = {}) {
  return {
    name: 'LOT-A',
    path: '/x/LOT-A',
    file_count: 1,
    total_size: 0,
    registered: true,
    files: [],
    combination_id: null,
    combination_name: '',
    combination_kind: null,
    ...over,
  } as any
}

describe('toBatchGroups', () => {
  it('只保留已注册目录，未注册（SFTP 待导入）不进分组', () => {
    const groups = toBatchGroups([dir({ name: 'A' }), dir({ name: 'B', registered: false })])
    expect(groups.map((g) => g.name)).toEqual(['A'])
  })

  it('子批次去重并按名称升序（下拉顺序稳定，不跟服务端明细顺序走）', () => {
    const groups = toBatchGroups([dir({
      files: [
        { sub_batch: 'S2' }, { sub_batch: 'S1' }, { sub_batch: 'S2' },
        { sub_batch: '' }, { filename: 'no-sub.csv' },
      ],
    })])
    expect(groups[0].subBatchNames).toEqual(['S1', 'S2'])
  })

  it('files_truncated 原样带过来，缺省归 0（旧载荷不炸）', () => {
    expect(toBatchGroups([dir({ files_truncated: 12 })])[0].truncated).toBe(12)
    expect(toBatchGroups([dir()])[0].truncated).toBe(0)
  })
})

describe('unregisteredDirsOf / filterDirRows', () => {
  it('未注册目录 = registered 为假的那批', () => {
    const rows = [dir({ name: 'A', registered: true }), dir({ name: 'B', registered: false })]
    expect(unregisteredDirsOf(rows).map((d) => d.name)).toEqual(['B'])
  })

  it('关键字过滤大小写不敏感、先 trim，空关键字原样返回同一批', () => {
    const rows = [dir({ name: 'LOT-A' }), dir({ name: 'other' })]
    expect(filterDirRows(rows, '  lot-a ').map((d) => d.name)).toEqual(['LOT-A'])
    expect(filterDirRows(rows, '')).toEqual(rows)
    expect(filterDirRows(rows, '   ')).toEqual(rows)
  })
})

describe('groupCombinationStatus', () => {
  function group(files: Array<{ combination_name?: string }>, truncated = 0): BatchGroup {
    return { name: 'LOT-A', files, subBatchNames: [], truncated }
  }

  it('无成员或未组合都是「未分组」', () => {
    expect(groupCombinationStatus(group([]))).toBe('未分组')
    expect(groupCombinationStatus(group([{ combination_name: '' }]))).toBe('未分组')
  })

  it('唯一组合名直接展示；混入未组合也算「多个组合」', () => {
    expect(groupCombinationStatus(group([{ combination_name: 'Gage' }, { combination_name: 'Gage' }])))
      .toBe('Gage')
    expect(groupCombinationStatus(group([{ combination_name: 'Gage' }, {}]))).toBe('多个组合')
    expect(groupCombinationStatus(group([{ combination_name: 'Gage' }, { combination_name: 'Buyoff' }])))
      .toBe('多个组合')
  })

  it('明细被截断时优先给「状态不完整」，不拿半份明细冒充结论', () => {
    expect(groupCombinationStatus(group([{ combination_name: 'Gage' }], 1))).toBe('状态不完整')
    expect(groupCombinationStatus(group([{ combination_name: 'Gage' }], 0))).toBe('Gage')
  })
})

describe('sumListedByteSize', () => {
  it('只加已列出明细的 file_size，非数字按 0（汇总条不冒充未导入目录的磁盘量）', () => {
    const groups = [
      { name: 'A', files: [{ file_size: 10 }, { file_size: '5' }, { file_size: null }], subBatchNames: [] },
      { name: 'B', files: [], subBatchNames: [] },
    ] as BatchGroup[]
    expect(sumListedByteSize(groups)).toBe(15)
    expect(sumListedByteSize([])).toBe(0)
  })
})

describe('写后状态剪枝（展开集与勾选集）', () => {
  const groups = [{ name: 'A', files: [], subBatchNames: [] }] as BatchGroup[]

  it('展开集丢掉已不存在的批次，留下的原样保留', () => {
    const pruned = pruneExpandedBatches(new Set(['A', 'GONE']), groups)
    expect([...pruned]).toEqual(['A'])
  })

  it('展开集全有效时长度不变（组件据此判断要不要换引用，避免无谓重渲染）', () => {
    const expanded = new Set(['A'])
    expect(pruneExpandedBatches(expanded, groups).size).toBe(expanded.size)
  })

  it('勾选集丢掉已不存在的批次，且总是返回新对象（不改调用方持有的引用）', () => {
    const selected = { A: [1, 2], GONE: [9] }
    const pruned = pruneSelectedIds(selected, groups)
    expect(pruned).toEqual({ A: [1, 2] })
    expect(pruned).not.toBe(selected)
    expect(selected).toEqual({ A: [1, 2], GONE: [9] })
  })
})
