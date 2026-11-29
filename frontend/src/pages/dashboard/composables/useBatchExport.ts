import { ref } from 'vue'
import { ElMessage } from 'element-plus'

import api from '../../../api'
import { batchApi } from '../../../api/batch'
import { downloadBlob, extractFilenameFromContentDisposition } from '../../../utils/download'
import { formatError, parseBlobError } from '../../../utils/error'
import { getExportTimeoutMs } from '../../../utils/exportTimeout'

/**
 * 批次良率 Tab 的导出动作。抽出为 composable 是为了给 BatchYieldTab.vue 减负
 * （组件已超过 300 行最佳实践）。
 */
export function useBatchExport(getBatchData: () => any) {
  const exporting = ref(false)

  /** 导出批次良率 HTML 报告（自包含，含内联图表）。 */
  async function exportHtmlReport(batchName: string) {
    if (!batchName) return
    exporting.value = true
    try {
      const resp = await api.post(
        '/batch-report/batch_html_report/',
        { batch_name: batchName },
        { responseType: 'blob', timeout: await getExportTimeoutMs() },
      )
      // 文件名优先解析后端模板渲染的 Content-Disposition，缺失时兜底
      const fname = extractFilenameFromContentDisposition(resp.headers?.['content-disposition'])
        ?? `Batch_Report_${batchName}.html`
      downloadBlob(resp.data as Blob, fname)
    } catch (err) {
      console.error('[useBatchExport] html report failed:', err)
      throw err
    } finally {
      exporting.value = false
    }
  }

  /** 批次良率 Excel：phases[*].file_id 是真实文件 ID，响应就是 xlsx 流。 */
  async function exportExcel() {
    const data = getBatchData()
    if (!data) return
    const fileIds = (data.phases || [])
      .map((p: any) => p.file_id)
      .filter((id: any) => Number.isInteger(id))
    if (!fileIds.length) {
      ElMessage.warning('当前批次没有可导出的文件')
      return
    }
    exporting.value = true
    try {
      const resp = await batchApi.generateReport(fileIds, data.batch_name || '')
      const fname = extractFilenameFromContentDisposition(
        resp.headers?.['content-disposition'],
      ) ?? `Batch_Report_${data.batch_name || 'batch'}.xlsx`
      downloadBlob(resp.data as Blob, fname)
    } catch (err) {
      const msg = await parseBlobError(err)
      ElMessage.error(msg ?? formatError(err))
    } finally {
      exporting.value = false
    }
  }

  return { exporting, exportExcel, exportHtmlReport }
}
