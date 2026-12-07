import { describe, expect, it } from 'vitest'

import {
  pickTopFailParams,
  type FailOverviewRow,
} from '../../src/pages/data/composables/exportFailTop'

/**
 * 导出工具「快速导出前 X 个 Total Fail 测试项」的**选取判据**（纯函数，无 DOM / 无网络）。
 *
 * 两条彼此正交的口径必须同时成立：
 *   ① **选谁**：按 `total_fail_count` 降序取前 n（并列按原始行序），候选只含有 fail 计数的项；
 *   ② **按什么顺序导出**：输出顺序 = 测试数据列序（`available`，即参数选择器里那一列），
 *      不是排名序 —— 否则导出的列按 fail 数跳来跳去，用户对不上自己的测试计划。
 * 缺 `available` 时退化为「原始行序」，便于别处复用同一判据。
 */

const row = (name: string, total_fail_count?: number | null): FailOverviewRow => ({ name, total_fail_count })

describe('pickTopFailParams', () => {
  describe('选前 n 名 → 按数据序还原', () => {
    it('前 n 名按计数降序选出，再按数据序输出', () => {
      const rows = [row('A', 3), row('B', 0), row('C', 5), row('D', 2)]
      expect(pickTopFailParams(rows, 2, ['A', 'B', 'C', 'D'])).toEqual(['A', 'C'])
    })

    it('未给 available 时按原始行序输出（不是排名序）', () => {
      const rows = [row('A', 3), row('C', 5), row('D', 2)]
      expect(pickTopFailParams(rows, 2)).toEqual(['A', 'C'])
    })

    it('available 的顺序即输出顺序（与行序相反时以 available 为准）', () => {
      const rows = [row('P1', 9), row('P2', 5), row('P3', 1), row('P4', 0)]
      expect(pickTopFailParams(rows, 2, ['P4', 'P3', 'P2', 'P1'])).toEqual(['P2', 'P1'])
    })
  })

  describe('并列与计数边界', () => {
    it('计数并列按原始行序取，仍按数据序输出', () => {
      const rows = [row('A', 4), row('B', 4), row('C', 4)]
      expect(pickTopFailParams(rows, 2, ['C', 'B', 'A'])).toEqual(['B', 'A'])
    })

    it('n 超过可用数：全部有 fail 的项按数据序输出', () => {
      const rows = [row('A', 1), row('B', 0), row('C', 2), row('D', null)]
      expect(pickTopFailParams(rows, 99, ['A', 'B', 'C', 'D'])).toEqual(['A', 'C'])
    })

    it('null / 缺字段按 0 处理，不进候选；计数 ≤ 0 同理', () => {
      const rows = [row('A'), row('B', null), row('C', 0), row('D', -3), row('E', 2)]
      expect(pickTopFailParams(rows, 5, ['A', 'B', 'C', 'D', 'E'])).toEqual(['E'])
    })

    it('名字为空/纯空白的行跳过', () => {
      const rows = [row('', 9), row('   ', 8), row('A', 1)]
      expect(pickTopFailParams(rows, 3, ['A'])).toEqual(['A'])
    })

    it('重名行先按名合并再排名，重复名不占名额（仍能选满 X 个）', () => {
      // 不合并时前二 = A(9)、A(8)，输出只剩 1 个；合并后 = A(9)、B(1)
      const rows = [row('A', 9), row('A', 8), row('B', 1), row('C', 1)]
      expect(pickTopFailParams(rows, 2, ['A', 'B', 'C'])).toEqual(['A', 'B'])
    })

    it('重名合并取最大计数（不是首个行序的计数）', () => {
      const rows = [row('A', 2), row('A', 9), row('B', 5)]
      expect(pickTopFailParams(rows, 1, ['A', 'B'])).toEqual(['A'])
    })
  })

  describe('n 的归一化', () => {
    const rows = [row('A', 1)]

    it('0 / 负数 / NaN / 非数字串 → 空数组', () => {
      expect(pickTopFailParams(rows, 0)).toEqual([])
      expect(pickTopFailParams(rows, -3)).toEqual([])
      expect(pickTopFailParams(rows, Number.NaN)).toEqual([])
      expect(pickTopFailParams(rows, 'abc' as unknown as number)).toEqual([])
    })

    it('小数向下取整；数字串按数值处理', () => {
      const many = [row('A', 1), row('B', 2), row('C', 3)]
      expect(pickTopFailParams(many, 2.9)).toEqual(['B', 'C'])
      expect(pickTopFailParams(many, '2' as unknown as number)).toEqual(['B', 'C'])
    })

    it('rows 为空 → 空数组', () => {
      expect(pickTopFailParams([], 10, ['A'])).toEqual([])
    })
  })

  describe('available 过滤', () => {
    it('不在 available 的 fail 项被跳过，并由后续排名补足；输出按 available 顺序', () => {
      // 排名：B(9) → D(7) → C(5) → A(1)；D 不在导出参数列表里，应被跳过
      const rows = [row('A', 1), row('B', 9), row('C', 5), row('D', 7)]
      expect(pickTopFailParams(rows, 2, ['A', 'B', 'C'])).toEqual(['B', 'C'])
    })

    it('available 为空数组 = 一个都不选（与「未给」区分）', () => {
      expect(pickTopFailParams([row('A', 1)], 2, [])).toEqual([])
    })
  })
})
