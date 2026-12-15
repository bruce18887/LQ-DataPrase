export interface User {
  id: number
  username: string
  email: string
  display_name: string
  role: 'administrator' | 'user'
  /** 账号有效期（ISO 8601）。null = 不限（管理员或运维显式建的不限期账号）。 */
  valid_until?: string | null
  /** 后端按天向上取整的剩余天数；valid_until 为 null 时同样为 null。 */
  days_remaining?: number | null
  /**
   * 非管理员账号是否需要强制改密（spec 2026-11-28 §3.4）：首登未改密
   * （reason='first_login'）或密码超 180 天（reason='expired'）。
   * 管理员恒 false；登录响应与 profile 都带这两个字段。
   */
  password_change_required?: boolean
  password_change_reason?: 'first_login' | 'expired' | null
  /**
   * 头像：`data:image/jpeg;base64,…`（256×256，25–40KB 量级）；没设置过 / 文件丢失为 null。
   * 只有 `GET /auth/profile/` 带这个字段（管理员用户列表刻意不带，避免放大列表响应）。
   */
  avatar?: string | null
}

export type ExportTypeKey =
  | 'to_excel' | 'to_csv' | 'sigma_limit' | 'html_report'
  | 'batch_charts' | 'batch_report' | 'buyoff' | 'gage' | 'file_correlation'
  | 'weight_plot'
  | 'weight_trimtable' | 'weight_report' | 'weight_compare_csv' | 'weight_datalog_csv'

export interface UserSettings {
  page_size: number
  chart_dpi: number
  cpk_a_threshold: number
  cpk_b_threshold: number
  cpk_c_threshold: number
  chart_renderer: 'svg' | 'canvas'
  export_filename_templates: Record<ExportTypeKey, string>
  export_timeout: number
  sftp_download_timeout: number
  default_hidden_columns: string[]
  /** 文件名自动换行（文件列表 + 批次列表共同生效，默认开启） */
  filename_wrap: boolean
  /**
   * 产物保留天数（个人中心「存储」卡读写；`UserSetting.artifact_retention_days`，default=7）。
   * GET /auth/settings/ **恒返回**本键与下面的配额 ⇒ 声明为必选。
   */
  artifact_retention_days: number
  /**
   * 共享存储配额（字节，null = 不限；上传数据与产物同一只池）。
   * GET 恒返回；在 PUT /auth/settings/ 里是 read_only —— 只有管理员配额接口
   * （`api/personal.putAdminUserQuota`）能改。
   */
  storage_quota_bytes: number | null
}

/** 系统设置页完整设置项（GET/PUT /auth/settings/ 的载荷）。 */
export interface SettingsData {
  page_size: number
  chart_dpi: number
  cpk_a_threshold: number
  cpk_b_threshold: number
  cpk_c_threshold: number
  chart_renderer: 'svg' | 'canvas'
  export_filename_templates: Record<ExportTypeKey, string>
  export_timeout: number
  /** SFTP 浏览器单文件下载超时（秒）：SSE 流服务端 deadline + axios timeout */
  sftp_download_timeout: number
  /** 默认隐藏列（记录级列名）：导出 Excel 与查看数据 ag-grid 共用 */
  default_hidden_columns: string[]
  /** 文件名自动换行（文件列表 + 批次列表共同生效，默认开启） */
  filename_wrap: boolean
  /** 单文件分析图表记忆总开关（布局+勾选跟随账号；关=完全不记忆） */
  analysis_chart_memory: boolean
  /**
   * 产物保留天数（GET /auth/settings/ 恒返回，`UserSetting` default=7）。
   * 个人中心「存储」卡负责读写；系统设置页不渲染它 —— `defaults` 里放后端同款默认值
   * 只为满足本类型，仅当用户点「恢复默认设置」时它才会变成脏键并被 PUT 回去。
   */
  artifact_retention_days: number
  /**
   * 共享存储配额（字节，null = 不限；GET 恒返回）。PUT /auth/settings/ 里 read_only，
   * 改配额只走管理员配额接口。
   */
  storage_quota_bytes: number | null
}

export interface DataCombination {
  id: number
  name: string
  /** 组合类型：lab=普通组合（只含单文件），batch=批次组合（由批次自动维护） */
  kind: 'batch' | 'lab'
  /** 批次组合对应的批次名；普通组合为空串 */
  batch_name: string
  description: string
  file_count: number
  batched_file_count: number
  unbatched_file_count: number
  created_at: string
  updated_at: string
}

export interface DataFile {
  id: number
  filename: string
  /** 手动维护的展示名；空串 = 未改名（前端回退 filename，见 utils/fileName） */
  display_name?: string
  /** 有效阶段：后端 `stage_override or 从文件名提取`（旧夹具可省略） */
  stage?: string
  /** 手动覆盖的阶段；空串 = 用文件名自动提取 */
  stage_override?: string
  format_type: string
  file_type: string
  batch_name: string
  sub_batch?: string
  row_count: number
  /** 解析前/解析失败为 null（`apps/datafiles/models.py:38` 是 `IntegerField(null=True)`，
   *  `/files/options/` 的 DTO 也写的是 `number | null`）⇒ 这里必须允许 null，
   *  否则「列数未知 ⇒ 内存预算不介入」那条分支在编译器眼里不存在（useIrmSizing.colCount） */
  col_count: number | null
  /** 表头声明的数据行数（CTA 的 [SUMMARY] Total / STS 的 Total:）；无该行或旧行为 null */
  declared_row_count?: number | null
  /**
   * 后端判定：declared_row_count 存在且与 row_count 不同。
   * 只做展示提示（列表警告图标 / 详情两数），不拦上传。
   */
  row_count_mismatch?: boolean
  program_name: string
  product_code?: string
  status: string
  /** 软隐藏：只影响选文件候选（/files/options 恒排除）；文件管理列表仍可见 */
  is_hidden?: boolean
  /** 文件字节数（DataFileListSerializer 已返回，FileSelect 富信息行展示用） */
  file_size?: number
  /** 源文件磁盘修改时间 */
  source_mtime?: string | null
  format_type_display?: string
  status_display?: string
  created_at: string
  tags?: string[]
  combination_id?: number | null
  combination_name?: string | null
  /** 所属组合的类型；旧测试夹具可以省略，API 新响应会返回 */
  combination_kind?: 'batch' | 'lab' | null
  batch_no?: string
  managed_tags?: string[]
}

/** GET /files/{id}/header_meta/：文件头投影（晶圆图信息条用，不含 col_meta） */
export interface FileHeaderMeta {
  filename: string
  /** 手动维护的展示名；空串回退 filename（晶圆图信息条标题用） */
  display_name?: string
  program_name: string
  start_time: string
  end_time: string
  total_test_time: string
  lot_id: string
  operator: string
}

export interface DashboardMetrics {
  total_rows: number
  pass_count: number
  yield_pct: number
  format: string
}

/**
 * 坐标去重读数（CP 重测记录按 X/Y 取最新一次）。
 * 晶圆图/分区/相关性/矩阵把它挂在各自业务键旁；`/summary/` 挂在 payload 顶层
 * （`payload.dedupe`，不是 `metrics.dedupe`）。旧后端或非 CP 文件可能整体缺省。
 */
export interface DedupeInfo {
  applied: boolean
  rows_before: number
  rows_after: number
  removed: number
  duplicate_coords: number
}

export interface BinStat {
  bin: number | string
  count: number
  percentage: number
}

export interface SiteYield {
  site: string
  yield: string
  pass: number
  total: number
}

export interface StageYield {
  stage: string
  file_count: number
  total: number
  pass_count: number
  fail_count: number
  yield_pct: number
}

export interface PhaseSummary {
  phase: string
  stage: string
  file_count: number
  total: number
  pass_count: number
  fail_count: number
  yield_pct: number
}

export interface FailTestItem {
  name: string
  fail_count: number
  percentage: number
}

/** 仪表板「测试项总览」：合并 CPK 参数表与 Fail 测试项明细（一行一个测试项） */
export interface TestItemOverview {
  name: string
  data_count: number
  mean: number | null
  std: number | null
  min: number | null
  max: number | null
  /** 极差 = max − min（后端同源原始值相减，4 位小数）；无有效数据时 null */
  range: number | null
  lsl: number | null
  usl: number | null
  cpk: number | null
  cpk_level: string | null
  cpk_color: string | null
  unit: string
  /** 仅本项 Fail：失败集合恰好只有该项的芯片数 */
  fail_count: number
  /** 仅本项 Fail ÷ 到达该测试项的有效芯片数 */
  percentage: number
  /** 总 Fail：该测试项失败的芯片数（含同时在其他项失败） */
  total_fail_count: number
  /** 总 Fail ÷ 该参数读数有限的芯片数 */
  total_fail_percentage: number
}

/** UPH 分析数据（/analysis/uph/ 返回；批次态由后端 yield_data 内嵌，结构同形） */
export interface UphSiteData {
  site: string
  tested: number
  uph: number
}

export interface UphData {
  uph: number
  avg_test_time: number
  total_tested: number
  total_time_seconds: number
  source: string
  by_site: UphSiteData[]
  site_count: number
  warnings: string[]
}

/** 文件相关性对比：LSL/USL Diff 标红规则（A: 差值全为0才pass 默认 / B: B的limit不更紧才pass / C: 每侧限值变化幅度≤容差，收紧与放宽双向） */
export type DiffRule = 'zero' | 'wider' | 'change_pct'

/** Limit Diff 规则基础文案（数据视图 / Limit 视图 / 汇总卡共用） */
export const DIFF_RULE_LABELS: Record<DiffRule, string> = {
  zero: '规则A：Diff 必须为 0',
  wider: '规则B：B 的 Limit 不更紧',
  change_pct: '规则C：B 变化幅度 ≤ 容差% 允许',
}

/** 规则文案（规则C 插值实际容差值，如「规则C：B 变化幅度 ≤ 30% 允许」） */
export function diffRuleLabel(rule: DiffRule, changePct?: number): string {
  if (rule !== 'change_pct' || changePct === undefined || !Number.isFinite(changePct)) {
    return DIFF_RULE_LABELS[rule]
  }
  return `规则C：B 变化幅度 ≤ ${changePct}% 允许`
}

/** 文件相关性对比：单个序列的 ATE/Bench/Delta/%Diff 单元格 */
export interface FileCorrelationCell {
  serial: number
  ate: number | null
  bench: number | null
  delta: number | null
  diff_pct: number | null
  fail: boolean
}

/** 文件相关性对比：单个测试项行（模板风格：limit 列 + 每序列数据块） */
export interface FileCorrelationRow {
  param: string
  unit: string
  lsl_a: number | null
  usl_a: number | null
  lsl_b: number | null
  usl_b: number | null
  lsl_diff: number | null
  usl_diff: number | null
  lsl_fail: boolean
  usl_fail: boolean
  compared: number
  fail_count: number
  pass_rate: number
  max_diff: number
  cells: FileCorrelationCell[]
}

/** 文件相关性对比：汇总统计 */
export interface FileCorrelationTotals {
  params: number
  serials: number
  paired_cells: number
  fail_cells: number
  overall_pass_rate: number
}

/** 文件相关性对比：后端 /analysis/file_correlation/ 完整响应 */
export interface FileCorrelationResult {
  file1_name: string
  file2_name: string
  serials: number[]
  limits_only: boolean
  truncated: boolean
  params: string[]
  rows: FileCorrelationRow[]
  totals: FileCorrelationTotals
}

/** 文件相关性对比请求选项（与后端 FileCorrelationConfig 一一对应） */
export interface FileCorrelationOptions {
  threshold: number
  diffRule: DiffRule
  /** 用户勾选的对比序列（默认前 10 颗；空数组 = 仅对比 Limit） */
  serials: number[]
  /** change_pct 规则的限值变化容差（%），仅 diffRule='change_pct' 时后端消费 */
  changePct: number
  ignoreNoLimit: boolean
  ignoreNoData: boolean
}

/** 文件相关性对比：公共序列列表响应（序列勾选器数据源） */
export interface FileCorrelationSerialsResponse {
  serials: number[]
  total: number
}

// SPC：能力趋势与 I-MR 控制图的请求/响应契约。
export interface SpcCapabilityRequest {
  file_id: number
  param: string
  bucket_size?: number
  bin1_only?: boolean
  exclusions?: unknown[]
}

export interface SpcCapabilityPoint {
  bucket_index: number
  row_start: number
  row_end: number
  serial_start: number | string | null
  serial_end: number | string | null
  total_n: number
  valid_n: number
  mean: number | null
  std: number | null
  cp: number | null
  cpk: number | null
  cp_level: string
  cpk_level: string
  cp_color?: string
  cpk_color?: string
  is_tail: boolean
  below_threshold: boolean
}

export interface SpcCapabilityResponse {
  file_id: number
  filename: string
  excluded_row_count: number
  meta: {
    param: string
    lsl: number | null
    usl: number | null
    bucket_size: number
    cpk_a: number
    cpk_b: number
    cpk_c: number
    spec_valid: boolean
    bin1_only: boolean
    formula_note: string
  }
  points: SpcCapabilityPoint[]
  summary: { total_rows: number; valid_values: number; bucket_count: number }
}

export interface SpcImrPoint {
  row_index: number
  serial: number | string | null
  value: number
  beyond_i_limit?: boolean
}

export interface SpcImrMovingRange {
  row_index: number
  value: number
  beyond_mr_limit?: boolean
}

export interface SpcImrLimits {
  i_cl: number
  i_ucl: number
  i_lcl: number
  mr_bar: number
  mr_cl: number
  mr_ucl: number
  mr_lcl: number
  sigma_hat: number
}

export interface SpcImrResponse {
  file_id: number
  filename: string
  param: string
  excluded_row_count: number
  bin1_only: boolean
  points: SpcImrPoint[]
  moving_ranges: SpcImrMovingRange[]
  limits: SpcImrLimits | null
  violations: Array<{ kind: 'I' | 'MR'; row_index: number; serial?: number | string | null; reason: string; value: number }>
  insufficient_data: boolean
  sampling: { total_points: number; returned_points: number; downsampled: boolean }
}
