import { beforeEach, describe, expect, it, vi } from 'vitest'

const { generateReport, downloadBlob, extractFilename, warning, error } = vi.hoisted(() => ({
  generateReport: vi.fn(),
  downloadBlob: vi.fn(),
  extractFilename: vi.fn(),
  warning: vi.fn(),
  error: vi.fn(),
}))

vi.mock('../../src/api/index', () => ({ default: {} }))
vi.mock('../../src/api/batch', () => ({ batchApi: { generateReport } }))
vi.mock('../../src/utils/download', () => ({
  downloadBlob,
  extractFilenameFromContentDisposition: extractFilename,
}))
vi.mock('element-plus', () => ({
  ElMessage: { warning, error, info: vi.fn() },
}))
vi.mock('../../src/utils/error', () => ({
  formatError: () => '请求失败',
  parseBlobError: vi.fn(async () => '批次不存在'),
}))

import { useBatchExport } from '../../src/pages/dashboard/composables/useBatchExport'

describe('useBatchExport.exportExcel', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    generateReport.mockResolvedValue({
      data: new Blob(['x']),
      headers: {
        'content-disposition': "attachment; filename*=UTF-8''LOT-1.xlsx",
      },
    })
    extractFilename.mockReturnValue('LOT-1.xlsx')
  })

  it('用 phases 的真实 file_id 请求并下载 xlsx', async () => {
    const data = {
      batch_name: 'LOT-1',
      phases: [{ file_id: 11 }, { file_id: 22 }],
    }
    const { exportExcel } = useBatchExport(() => data)

    await exportExcel()

    expect(generateReport).toHaveBeenCalledWith([11, 22], 'LOT-1')
    expect(downloadBlob).toHaveBeenCalledWith(expect.any(Blob), 'LOT-1.xlsx')
    expect(warning).not.toHaveBeenCalled()
    expect(error).not.toHaveBeenCalled()
  })

  it('没有 file_id 时只警告、不发请求', async () => {
    const { exportExcel } = useBatchExport(() => ({
      batch_name: 'LOT-1',
      phases: [{ phase: 'CP1' }],
    }))

    await exportExcel()

    expect(generateReport).not.toHaveBeenCalled()
    expect(warning).toHaveBeenCalledWith('当前批次没有可导出的文件')
  })

  it('失败时显示后端 Blob 错误体里的原因', async () => {
    generateReport.mockRejectedValue(new Error('400'))
    const { exportExcel } = useBatchExport(() => ({
      batch_name: 'LOT-1',
      phases: [{ file_id: 11 }],
    }))

    await exportExcel()

    expect(error).toHaveBeenCalledWith('批次不存在')
    expect(downloadBlob).not.toHaveBeenCalled()
  })
})
