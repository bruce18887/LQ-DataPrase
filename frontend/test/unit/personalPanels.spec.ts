/**
 * T2：个人中心面板的纯函数判据（node 环境、零 DOM、不开浏览器）。
 *
 * 覆盖四件事（brief Step 1 + 终审 A3 回归绊线）：
 * ① `groupActivityByDay` —— 日期头顺序取输入首次出现序，同日聚合、日内「后到先」；
 * ② `usagePercent` —— 无限额回 null、quota=0 视为占满、超限夹 100；
 * ③ 标签助手 —— 未登记码回退裸码，且必须走 own-property（原型名不得漏成 Function）；
 * ④ 配额换算 —— 正数被舍成 0.00 时 `convertQuotaUnit` 回 null（面板据此保留原单位），
 *    以及 `quotaBytesFromInput` 的单位换算与 null 口径。
 *
 * 体积格式化**不在这里重测**：仓库已有 `utils/format.ts::formatSize`（其判据在
 * `format.spec.ts`），面板直接复用，不新增第二份实现。
 */
import { describe, expect, it } from 'vitest'

import type { ActivityRow } from '../../src/api/personal'
import { ACTION_LABELS, ARTIFACT_KIND_LABELS } from '../../src/pages/personal/constants'
import { actionLabel, artifactKindLabel } from '../../src/pages/personal/labels'
import {
  convertQuotaUnit,
  groupActivityByDay,
  quotaBytesFromInput,
  usagePercent,
} from '../../src/pages/personal/personal-utils'

/** 最小活动行工厂：只有分组的两个承重字段可变，其余给稳定值。 */
function row(
  id: number,
  day: string,
  createdAt: string | null,
  action = 'analysis',
): ActivityRow {
  return {
    id,
    action,
    subject_type: 'file',
    subject_name: `file-${id}.csv`,
    datafile_id: id,
    day,
    created_at: createdAt,
  }
}

describe('groupActivityByDay：日期头与日内次序', () => {
  it('日期头按输入中首次出现的顺序，不按日期字符串排序', () => {
    const groups = groupActivityByDay([
      row(1, '2026-12-09', '2026-12-09T09:00:00+08:00'),
      row(2, '2026-12-08', '2026-12-08T09:00:00+08:00'),
      row(3, '2026-12-09', '2026-12-09T10:00:00+08:00'),
    ])
    expect(groups.map((g) => g.day)).toEqual(['2026-12-09', '2026-12-08'])
  })

  it('输入序既非升序也非降序时仍按首现序聚合，不做日期字符串重排', () => {
    // 真实载荷是后端 `day DESC`，本用例故意打乱成「中间夹着最早/最晚」的形状：
    // 若实现把日期字符串排一遍（升序或降序），输出都会与本断言不同，这条才真正
    // 钉住「谁决定日期头顺序」只有后端一处。
    const groups = groupActivityByDay([
      row(1, '2026-12-07', '2026-12-07T09:00:00+08:00'),
      row(2, '2026-12-09', '2026-12-09T09:00:00+08:00'),
      row(3, '2026-12-08', '2026-12-08T09:00:00+08:00'),
      row(4, '2026-12-07', '2026-12-07T10:00:00+08:00'),
    ])
    expect(groups.map((g) => g.day)).toEqual(['2026-12-07', '2026-12-09', '2026-12-08'])
    expect(groups[0].rows.map((r) => r.id)).toEqual([4, 1])
  })

  it('同日多行聚合进同一个日期头下', () => {
    const groups = groupActivityByDay([
      row(1, '2026-12-09', '2026-12-09T09:00:00+08:00'),
      row(2, '2026-12-09', '2026-12-09T10:00:00+08:00'),
      row(3, '2026-12-08', '2026-12-08T09:00:00+08:00'),
    ])
    expect(groups).toHaveLength(2)
    expect(groups[0].rows).toHaveLength(2)
    expect(groups[1].rows).toHaveLength(1)
  })

  it('同日「后到先」：按 created_at 倒序，不依赖输入顺序', () => {
    const groups = groupActivityByDay([
      row(1, '2026-12-09', '2026-12-09T10:00:00+08:00'),
      row(2, '2026-12-09', '2026-12-09T12:00:00+08:00'),
      row(3, '2026-12-09', '2026-12-09T11:00:00+08:00'),
    ])
    expect(groups[0].rows.map((r) => r.id)).toEqual([2, 3, 1])
  })

  it('created_at 为 null 的行排在有时刻的行之后，并保持输入相对次序', () => {
    const groups = groupActivityByDay([
      row(1, '2026-12-09', null),
      row(2, '2026-12-09', '2026-12-09T10:00:00+08:00'),
      row(3, '2026-12-09', null),
    ])
    expect(groups[0].rows.map((r) => r.id)).toEqual([2, 1, 3])
  })

  it('空输入给空数组（面板据此渲染「暂无活动记录」）', () => {
    expect(groupActivityByDay([])).toEqual([])
  })
})

describe('usagePercent：无限额、零配额与夹紧', () => {
  it('配额为 null 或 undefined 时回 null（界面显示「未设上限」），不是 0', () => {
    expect(usagePercent(0, null)).toBeNull()
    expect(usagePercent(1024, null)).toBeNull()
    expect(usagePercent(1024, undefined)).toBeNull()
  })

  it('quota=0 视为占满 100（除零不能算出 Infinity/NaN）', () => {
    expect(usagePercent(0, 0)).toBe(100)
    expect(usagePercent(1024, 0)).toBe(100)
  })

  it('常规比例四舍五入到整数百分比', () => {
    expect(usagePercent(512, 1024)).toBe(50)
    expect(usagePercent(1, 3)).toBe(33)
  })

  it('超限夹到 100，负数/非有限总量归 0', () => {
    expect(usagePercent(2048, 1024)).toBe(100)
    expect(usagePercent(-1, 1024)).toBe(0)
    expect(usagePercent(Number.NaN, 1024)).toBe(0)
  })
})

describe('标签助手：known 走中文、unknown 回退裸码', () => {
  it('每个登记码都取到表里的中文（助手与标签表同源）', () => {
    for (const [code, label] of Object.entries(ACTION_LABELS)) {
      expect(actionLabel(code)).toBe(label)
    }
    for (const [code, label] of Object.entries(ARTIFACT_KIND_LABELS)) {
      expect(artifactKindLabel(code)).toBe(label)
    }
  })

  it('未登记的码原样显示，不渲染 undefined', () => {
    expect(actionLabel('api_import')).toBe('api_import')
    expect(artifactKindLabel('future_kind')).toBe('future_kind')
  })

  it('原型链上的名字必须按未登记处理（own-property，不能漏出 Function）', () => {
    expect(actionLabel('toString')).toBe('toString')
    expect(artifactKindLabel('constructor')).toBe('constructor')
  })

  it('空码给占位符，不产生空白标签', () => {
    expect(actionLabel('')).toBe('—')
    expect(actionLabel(null)).toBe('—')
    expect(artifactKindLabel(undefined)).toBe('—')
  })
})

describe('配额换算：切单位与归零防线', () => {
  it('正数切到 GB 被舍成 0.00 时回 null（5 MB 不得静默变成 0 配额）', () => {
    // 5 MB / 1024 = 0.00488… → toFixed(2) = 0.00；面板据此撤销切换、保留原单位。
    expect(convertQuotaUnit(5, 'GB')).toBeNull()
    expect(convertQuotaUnit(0.004, 'GB')).toBeNull()
  })

  it('常规换算保留 2 位小数，整单位值不丢精度', () => {
    expect(convertQuotaUnit(2, 'MB')).toBe(2048)
    expect(convertQuotaUnit(2048, 'GB')).toBe(2)
    expect(convertQuotaUnit(1536, 'GB')).toBe(1.5)
  })

  it('原值本身为 0 不算「归零」：切单位后仍是 0（拒绝权在保存入口）', () => {
    expect(convertQuotaUnit(0, 'GB')).toBe(0)
    expect(convertQuotaUnit(0, 'MB')).toBe(0)
  })

  it('保存换算：数字按单位换字节，留空/非数给 null（= 不设上限）', () => {
    expect(quotaBytesFromInput(2, 'GB')).toBe(2 * 1024 ** 3)
    expect(quotaBytesFromInput(5, 'MB')).toBe(5 * 1024 ** 2)
    expect(quotaBytesFromInput(0.5, 'GB')).toBe(512 * 1024 ** 2)
    expect(quotaBytesFromInput(0, 'GB')).toBe(0)
    expect(quotaBytesFromInput(null, 'GB')).toBeNull()
    expect(quotaBytesFromInput(undefined, 'MB')).toBeNull()
    expect(quotaBytesFromInput(Number.NaN, 'MB')).toBeNull()
  })
})
