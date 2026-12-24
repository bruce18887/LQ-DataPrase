/**
 * formatError — 从任意请求错误中提取可读的错误消息。
 *
 * 后端错误响应统一为 `{code, message, detail}`（apps/common/exceptions.py 与
 * apps/common/errors.py::error_response 两条产出路径同形），这里按优先级提取：
 *   0. `response.data` 是 ArrayBuffer —— 先同步解包成 JSON（见 unwrapArrayBuffer）
 *   1. `data.message`    —— 后端给出的中文（异常处理器或 error_response 的 detail 回填）
 *   2. `data.detail`     —— DRF 默认格式（字符串时）
 *   3. `data.code`       —— 机器码查 ERROR_CODE_MAP；查不到就原样显示该码
 *   4. `{字段: [消息]}`   —— 遗留字段校验错误，取第一条
 *   5. 无 response       —— 网络错误（后端未启动 / 超时）
 * 全部不匹配时回退 fallback。
 */

/** 机器码 → 中文提示（码值见 apps/ 下 `error_response('<code>', ...)` 的调用） */
export const ERROR_CODE_MAP: Record<string, string> = {
  not_connected: '未连接到服务器',
  parse_failed: '文件解析失败，请稍后重试',
  param_required: '缺少参数',
  param_not_found: '参数不存在',
  param_no_valid_data: '该参数无有效数据',
  no_valid_params: '没有有效参数',
  no_valid_files: '没有有效文件',
  no_serial_column: '缺少序列号列',
  file_ids_required: '缺少文件 ID',
  file_not_found: '文件不存在或已删除',
  file_not_found_or_parse_failed: '文件在磁盘上找不到，或解析失败',
  serial_distribution_failed: '序列分布分析失败',
  qqplot_failed: 'QQ 图生成失败',
  params_required: '缺少参数',
  param_x_and_param_y_required: '缺少 X/Y 参数',
  param_is_metadata: '该参数为元数据，无法分析',
  no_site_column: '缺少站点列',
  site_not_found: '该文件不含所选工位的数据',
  invalid_assignment: '工位分配参数无效',
  duplicate_assignment: '同一文件与工位重复分配',
  no_files: '没有文件',
  no_data: '没有数据',
  empty_exclusions: '排除后没有剩余数据，请调整或清除排除规则',
  no_coord_columns: '缺少坐标列',
  no_common_items: '没有公共项目',
  need_two_files: '至少需要两个文件',
  need_at_least_2_files: '至少需要 2 个文件',
  invalid_method: '不支持的分析方法',
  method_unavailable: '当前分析环境不支持该相关性方法，请改用 Pearson 或 Spearman',
  correlation_failed: '相关性分析失败',
  internal_error: '服务器内部错误',
  out_of_memory: '服务器内存不足，请关闭其他任务后重试',
  // 账号生命周期（apps/accounts/authentication.py + views.py 登录拒绝同码）
  account_expired: '账号已过期，请联系管理员延长有效期',
  password_change_required: '请先修改密码后再继续操作',
  // 准入内核拒绝（503）与限流（429）的信封码，文案与 apps/common/exceptions.py 同源
  server_busy: '服务器繁忙，请稍后重试',
  throttled: '请求过于频繁，请稍后再试',
  no_declaration: '文件里没有找到 double 权重声明',
  weight_length_mismatch: '声明长度与实际数值个数不一致',
  weight_bad_number: '权重数值里有无法解析的项',
  weight_too_large: '权重文件超出可处理范围',
  weight_unsupported_file: '无法识别的文件格式（支持 Trim Table / datalog / 权重表）',
  weight_datalog_no_header: 'datalog 缺少 [Data] 表头（Serial_No / Dut_No）',
  weight_no_trim_groups: 'datalog 表头里没有发现 Trim 组',
  weight_bad_encoding: '文件编码无法识别（仅支持 UTF-8 / GBK）',
  weight_missing_values: '存在缺失值，无法直接导出 Trim Table',
  weight_workspace_too_large: '权重工作区超出可处理范围',
  weight_untraceable: '导出溯源信息不完整，已拒绝导出',
  invalid_groups: '测试项归类无效，请检查后重试',
  invalid_page_size: '每页测试项数不合法',
  groups_not_supported: 'PPT 格式不支持测试项归类',
  // 作业队列准入（429）：文案与 apps/jobs/views.py::_active_job_limit_error 同义。
  // 后端原文带具体上限数字（`…已达上限（{per_user}）…`），映射表拿不到那个数，故省略括号。
  job_quota_exceeded: '当前账号排队/运行中的作业已达上限，请等待完成后再提交',
  // 共享存储配额（413，apps/personal/quota.py）：上传数据与产物同一只池。具体
  // used / quota 数字在后端信封里，映射表只给处置建议。
  storage_quota_exceeded: '存储空间已用尽，请联系管理员调整配额或清理数据',
  // 组合类型（kind）与批次组合自动维护（apps/datafiles/views/combination_views.py 同源）
  combination_kind_mismatch: '组合类型与文件类型不匹配',
  batch_combination_automatic: '批次组合由批次自动维护，不能手动指定',
  duplicate_batch_combination: '该批次已有批次组合',
  batch_not_found: '批次目录不存在',
}

interface ErrorLike {
  response?: { data?: unknown }
  message?: string
}

/**
 * 错误体的可读文案优先级：后端 message → detail → 机器码查表。
 *
 * 后端统一成 `{code, message, detail}` 之后（评审 P1-5），原先那条 `data.error`
 * 遗留分支就没了用途 —— 它当年既当机器码用又当中文用，还和「成功响应体里的
 * per-item error 字段」撞名。视图再返回 `{'error': ...}` 会被
 * test/backend/test_error_shape_contract.py 的源码扫描拦住。
 */
function pickMessage(d: Record<string, unknown>): string | null {
  if (typeof d.message === 'string' && d.message) return d.message
  if (typeof d.detail === 'string' && d.detail) return d.detail
  if (typeof d.code === 'string' && d.code) return ERROR_CODE_MAP[d.code] ?? d.code
  return null
}

/**
 * 把 `responseType: 'arraybuffer'` 留下的错误体解回 JSON 对象。
 *
 * 作业提交（`api/jobs.ts` 的 `submitJob`）刻意用 arraybuffer 接同步降级的文件流，
 * 代价是失败响应也被读成字节：429 / 503 时后端那份 `{code, message, detail}` 原样躺在
 * `error.response.data`（ArrayBuffer），不解包就只能回退到英文
 * `Request failed with status code 429`。同步解码（TextDecoder）是刻意的 —— `formatError` 是同步函数，
 * 调用方不 await 它。自 UI-1 起响应拦截器已 `await normalizeErrorData` 解好 blob/arraybuffer 信封、
 * 且只在解出**对象**时回写 `error.response.data`，所以这里通常直接收到解好的对象；这条同步解码留着，
 * 是给「拦截器没把体换成对象」的两条形路兜底：`axios.isCancel` 在解码之前就早退（`api/index.ts`
 * 的取消分支，抛出的还是 axios 原样给的体），以及解码失败/解出非对象时按契约保留的原值。
 * 非 ArrayBuffer、非 UTF-8 JSON、或解出来不是对象时**保持原值**，
 * 让下面的回退链继续走 `err.message` / fallback。
 */
function unwrapArrayBuffer(data: unknown): unknown {
  if (!(data instanceof ArrayBuffer)) return data
  try {
    const text = new TextDecoder('utf-8').decode(new Uint8Array(data))
    const parsed: unknown = JSON.parse(text)
    return parsed && typeof parsed === 'object' ? parsed : data
  } catch {
    return data
  }
}

export function formatError(err: unknown, fallback = '请求失败'): string {
  if (!err || typeof err !== 'object') return fallback

  const e = err as ErrorLike
  // 网络层错误：无响应（后端未启动、超时、连接被拒）。
  if (!e.response) return '无法连接服务器，请检查网络'

  const data = unwrapArrayBuffer(e.response.data)
  if (data && typeof data === 'object') {
    const d = data as Record<string, unknown>
    const readable = pickMessage(d)
    if (readable) return readable
    for (const [field, msgs] of Object.entries(d)) {
      if (Array.isArray(msgs) && msgs.length && typeof msgs[0] === 'string') {
        return `${field}: ${msgs[0]}`
      }
    }
  }
  return e.message || fallback
}

/**
 * 解析 `responseType: 'blob'` 请求失败时被包成 Blob 的 JSON 错误体。
 *
 * Blob 下载接口（如 Gage Summary 生成）失败时，后端仍返回 JSON，但 axios
 * 因 responseType 把它读成了 Blob，formatError 的同步逻辑取不到 message。
 * 调用方需 `await parseBlobError(err)` 拿到可读消息，再自行 toast。
 * 非 Blob / 非 JSON 时返回 null，由调用方回退 formatError。
 */
export async function parseBlobError(err: unknown): Promise<string | null> {
  const data = (err as ErrorLike | undefined)?.response?.data
  if (!(data instanceof Blob)) return null
  try {
    const parsed = JSON.parse(await data.text())
    if (parsed && typeof parsed === 'object') {
      return pickMessage(parsed as Record<string, unknown>)
    }
  } catch {
    return null
  }
  return null
}
