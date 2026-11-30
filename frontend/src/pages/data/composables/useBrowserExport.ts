/**
 * 查看数据页的两个导出：Excel 走作业；CSV 直接下载上传时的源文件。
 *
 * 分工为什么是这样：Excel 是「万行 × 千列、可达数十秒、按当前筛选标红」的那一发，
 * 占着请求线程就会让其他人排队（方案 §1 的尾部停摆），所以进作业池；CSV 按钮的
 * 语义是**导出原始CSV**——用户回溯/对账时说的是上传时那份文件（列序、行、表头
 * 注释行逐字一致），后端只需所有者校验 + 字节流出，不解析 DataFrame、不套筛选。
 * 想要「按当前筛选重算的 CSV」用导出的 Excel，两条路径不再共享同一批请求参数。
 *
 * 抽成 composable 的另一半理由：`DataBrowserAgGrid.vue` 早就超过仓库的 600 行上限，
 * 往里加进度 UI 只会更糟，所以这里是「搬出去 + 换实现」，不是「加一段」。
 *
 * 按钮侧注：那颗「导出原始CSV」的提示用原生 `title` 而不是 `el-tooltip` —— 该 SFC
 * 正好卡在 600 行闸上（后续拆分再放开），tooltip 的包装标签会多两行。
 */
import { ref } from 'vue'
import { ElMessage } from 'element-plus'

import api from '../../../api'
import {
  downloadBlob,
  extractFilenameFromContentDisposition,
  sanitizeFilename,
} from '../../../utils/download'
import { getExportTimeoutMs } from '../../../utils/exportTimeout'
import { formatError, parseBlobError } from '../../../utils/error'
import { useJobExport } from '../../../composables/useJobExport'

export interface BrowserExportContext {
  /** 当前文件 id（null = 还没选文件，两个按钮此时是 disabled 的）。 */
  fileId: () => number | null
  passfail: () => string
  siteFilter: () => string
  /** 与 IRM getRows 同语义的排序/列过滤模型：看到的行 == 导出的行。 */
  gridModels: () => { sort_model: string; filter_model: string }
  /** 按 id 找回文件名，用于后端没给 Content-Disposition 时的兜底命名。 */
  filenameOf: (id: number) => string | undefined
}

export function useBrowserExport(ctx: BrowserExportContext) {
  const exportingCsv = ref(false)
  const job = useJobExport()
  const exportingExcel = job.exporting
  const excelProgress = job.progress
  /** Excel 作业还在队列里时排在前面的条数（DataBrowserAgGrid 的 chip 用它把 0% 换成排队文案）。 */
  const excelQueuePosition = job.queuePosition

  /**
   * 源文件名：优先 Content-Disposition（后端给的就是 ``datafile.filename``），
   * 回退当前文件的原始文件名。**不再拼 ``_data.csv``** —— 下载的是上传时的原件，
   * 文件名也必须就是原件名；只有拿不到 id/名字时才用兜底名。
   */
  function sourceName(headers: Record<string, string> | undefined): string {
    const parsed = headers
      ? extractFilenameFromContentDisposition(headers['content-disposition'])
      : null
    if (parsed) return parsed
    const id = ctx.fileId()
    const fileName = id ? ctx.filenameOf(id) : undefined
    return fileName ? sanitizeFilename(fileName) : 'source.csv'
  }

  async function exportExcel(): Promise<void> {
    const id = ctx.fileId()
    if (!id) return
    const result = await job.run('export_excel', {
      file_id: id,
      passfail: ctx.passfail(),
      site_filter: ctx.siteFilter(),
      ...ctx.gridModels(),
    })
    if (result.ok) ElMessage.success('下载完成')
  }

  async function exportCsv(): Promise<void> {
    const id = ctx.fileId()
    if (!id) return
    exportingCsv.value = true
    try {
      // 不携带 passfail/site/sort/filter：那是「导出标红Excel」的口径，源文件下载
      // 必须与当前筛选无关（含表头注释行的原始字节）。responseType blob 让浏览器
      // 按字节落盘，不让 axios 按 JSON/文本解码改写换行或 BOM。
      const resp = await api.get('/export/to_source/', {
        params: { file_id: id },
        responseType: 'blob',
        // silent：这一发的失败文案由这里自己取，拦截器那条全局 toast 不响（单声源，判据不变）。
        // 后端回的是 JSON，但被 responseType 读成了 Blob。自 UI-1 起拦截器会先把信封解回对象再抛错，
        // 于是 formatError 就读得到后端中文（如「源文件不存在」）；下面的 parseBlobError 是留给
        // 「到这里体仍是 Blob」那一形的第二道手（拦截器读体失败 / 未经拦截器的错误）。
        // 两者都拿不到文案时才退化成英文状态行 "Request failed with status code 404"。
        silent: true,
        // 大文件从磁盘读同样可能超全局 30s（老机械盘/网络盘），沿用「导出超时」设置
        timeout: await getExportTimeoutMs(),
      })
      downloadBlob(
        resp.data as Blob,
        sourceName(resp.headers as Record<string, string>),
      )
      ElMessage.success('下载完成')
    } catch (err) {
      const msg = await parseBlobError(err)
      ElMessage.error(msg ?? formatError(err))
    } finally {
      exportingCsv.value = false
    }
  }

  return { exportingExcel, exportingCsv, excelProgress, excelQueuePosition, exportExcel, exportCsv }
}
