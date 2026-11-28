/** 晶圆图信息条：把文件行（详情或列表项）压成展示字段。纯函数，T2 可测。 */

export interface WaferFileMetaInfo {
  filename: string
  testDate: string
  totalTestTime: string
  programName: string
  lotId: string
  operator: string
}

/** header_meta 响应，以及列表项（只有文件名/程序名）两种输入。 */
interface FileLike {
  filename?: unknown
  program_name?: unknown
  start_time?: unknown
  total_test_time?: unknown
  lot_id?: unknown
  operator?: unknown
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

export function extractWaferFileMeta(file: FileLike | null | undefined): WaferFileMetaInfo {
  const start = text(file?.start_time)
  return {
    filename: text(file?.filename) || '—',
    testDate: (start ? start.slice(0, 10) : '') || '—',
    totalTestTime: text(file?.total_test_time) || '—',
    programName: text(file?.program_name) || '—',
    lotId: text(file?.lot_id) || '—',
    operator: text(file?.operator) || '—',
  }
}
