import { describe, expect, it } from 'vitest'

import { extractWaferFileMeta } from '../../src/utils/wafer-meta'

describe('晶圆图文件信息条字段提取', () => {
  it('header_meta 响应：日期取 start_time 的日期段，程序名/Lot/操作员来自文件头', () => {
    expect(extractWaferFileMeta({
      filename: 'partial.csv',
      program_name: 'PARTIAL_CP.PGS',
      start_time: '2026-11-27 09:00:00',
      total_test_time: '0 day 0:01:40',
      lot_id: 'E2E_LOT_2701',
      operator: 'op_li',
    })).toEqual({
      filename: 'partial.csv',
      testDate: '2026-11-27',
      totalTestTime: '0 day 0:01:40',
      programName: 'PARTIAL_CP.PGS',
      lotId: 'E2E_LOT_2701',
      operator: 'op_li',
    })
  })

  it('列表项兜底：只有文件名/程序名，其余 —', () => {
    expect(extractWaferFileMeta({
      filename: 'a.csv',
      program_name: 'P.pgs',
    })).toEqual({
      filename: 'a.csv',
      testDate: '—',
      totalTestTime: '—',
      programName: 'P.pgs',
      lotId: '—',
      operator: '—',
    })
  })

  it('空行/非字符串字段不炸，统一显示 —', () => {
    expect(extractWaferFileMeta({
      filename: 42,
      start_time: 1,
      total_test_time: null,
      program_name: {},
    })).toEqual({
      filename: '—',
      testDate: '—',
      totalTestTime: '—',
      programName: '—',
      lotId: '—',
      operator: '—',
    })
  })
})
