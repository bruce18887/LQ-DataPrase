/**
 * 个人中心标签表（前端第二副本，唯一事实来源是 `apps/personal/models.py`）。
 *
 * 两份码表都住在后端 models 里：`ACTION_CHOICES`（七类动作，活动时间线与筛选用）
 * 与 `Artifact.KINDS`（十一类产物，产物表筛选用）。跨语言没有共享类型，
 * `frontend/test/unit/personalLabels.spec.ts` 刮后端源码与本文件做**双向**集合相等，
 * 并逐字比对中文 —— 后端加/删码而这里没跟上，或文案被自行改写，都会红。
 *
 * 用 `Record<string, string>` 而不是字面量联合：后端是码的源头，前端把联合类型再抄一份
 * 就是第三副本；查询时值来自后端响应（`string`），联合类型还要额外收窄。
 */
export const ACTION_LABELS: Record<string, string> = {
  view_data: '查看数据',
  analysis: '单文件分析',
  wafer: '晶圆图',
  spc: 'SPC',
  correlation: '相关性对比',
  batch: '批次数据',
  weight: '权重画图',
}

/**
 * 十一类产物。`sftp_download` 只占后端 choices 而不登记产物行（下载结果本身就是数据文件），
 * 但仍要有中文标签：产物表的类型筛选器按同一张表出选项，缺它就是一个查不到东西的选项。
 */
export const ARTIFACT_KIND_LABELS: Record<string, string> = {
  export_excel: '导出 Excel',
  export_batch_charts: '批量图表',
  export_html_report: 'HTML 报告',
  export_wafer_maps: '晶圆图导出',
  sftp_download: 'SFTP 批量下载',
  gage_report: 'Gage 汇总',
  buyoff_report: 'Buyoff 表单导出',
  batch_report_html: '批次报表 HTML',
  batch_report_excel: '批次报表 Excel',
  weight_export: '权重画图导出',
  correlation_export: '文件相关性对比',
}
