/**
 * utils/ssePost — 共享 SSE 消费器
 *
 * 最初从 `api/sftp.ts` 逐字提取（计划 Task 12），现在下载主链路（`sftpApi.downloadFileStream`
 * / `downloadDirStream`）与搜索流（`api/sftpSearch.ts`）共用这一份解析器，同时也是两条 SSE
 * 链**唯一**的非 2xx 抛错出口。
 *
 * 相对提取时的差异只有两处（均为评审驱动的显式变更，不是顺手优化）：
 * - `export` 与 import 相对路径随文件从 `api/` 迁到 `utils/` 调整；
 * - 非 2xx 的错误体口径从 `{'error': 机器码}` 改成后端统一信封 `{code, message, detail}`。
 *   文案由 `readableErrorText` 产出：`message` / `detail` 原样优先；只有机器码时查
 *   `ERROR_CODE_MAP` 翻成中文（`Object.hasOwn`，原型名不算登记码）；唯一例外是
 *   `not_connected` 哨兵，保留原文 —— 调用方 `api/sftpSearch.ts::isNotConnectedMessage`
 *   按这段**文本**分支，翻译它会让「请先连接」引导整条静默失效。
 *
 * 其余行为保持提取时的原样：baseURL 拼接（Electron `file://` 兼容）、`Authorization:
 * Bearer` 头、按 `'\n\n'` 切帧且 `pop()` 保留残段、JSON.parse 失败静默跳过、AbortError
 * 由 postSse 自身**不**吞（吞在调用方 catch）、流结束或抛错时 `reader.cancel()`。
 *
 * 为什么单独成文件：下载两条链与搜索流要用**同一个**解析器。放在 `api/sftp.ts` 里则
 * 搜索层得反向依赖下载层；而这条路径上有两个正被 e2e 钉住的下载功能，所以解析与分帧
 * 保持纯搬运，错误文案只许动 `readableErrorText` 这一个出口（判据在
 * `test/unit/ssePost.spec.ts`）。
 */
import api from '../api/index'
import { ERROR_CODE_MAP } from './error'
import { safeGetItem } from './safeStorage'

/**
 * 只有机器码、没有 message/detail 时，哪些码**必须**保留原文。
 *
 * `not_connected` 是控制流哨兵而不是文案：`api/sftpSearch.ts::isNotConnectedMessage`
 * 按这段文本判「请先连接」，`SftpSearchPage` 也按它把这条 fatal 从错误列表里摘出来。
 * 翻译它会让那条引导整条失效（历史教训：换字段名 + 换中文，编译与单测全绿，
 * 只有引导静默消失）。其余码没有这个用途，统一翻成 `ERROR_CODE_MAP` 的中文。
 */
const RAW_CODE_PASSTHROUGH = new Set(['not_connected'])

/**
 * 非 2xx 错误体 → 可读文案。
 *
 * 后端统一信封是 `{code, message, detail}`，但并非每个码都带 message：
 * 共享存储配额拒绝走的是 `error_response(code, None, 413, used=…, quota=…)`
 * （见 apps/personal/quota.py），message 为 null ⇒ 旧实现在这里把
 * `storage_quota_exceeded` 原样抛给调用方，而 SftpBrowser 的两处 SSE `onError`
 * 是直接 `ElMessage.error(msg)` 显示的，用户看到的就是一个英文机器码。
 *
 * 所以映射放在**这一个出口**：`utils/ssePost.ts` 是两条 SSE 下载链（单文件/目录）
 * 与搜索流共用的唯一抛错点，调用方只需按人话提示，不再各抄一份映射表。
 * `Object.hasOwn` 而不是 `??`：原型名（`toString`/`constructor`）不是已登记码，
 * 不能从原型上取到 Function 当文案（同 utils/audit.ts 的口径）。
 */
function readableErrorText(err: Record<string, unknown>, status: number): string {
  const candidates = [err.message, err.detail, err.code]
  const picked = candidates.find(
    (value): value is string => typeof value === 'string' && value !== '',
  )
  if (!picked) return `HTTP ${status}`
  if (!RAW_CODE_PASSTHROUGH.has(picked) && Object.hasOwn(ERROR_CODE_MAP, picked)) {
    return ERROR_CODE_MAP[picked]
  }
  return picked
}

/**
 * POST 一个 SSE 端点并逐事件回调。非 2xx：解析错误体后抛出（调用方负责
 * 提示）；流式解析与事件分发与旧 downloadDirStream 实现一致。
 *
 * signal: 可选 AbortSignal，透传给 fetch —— 修复此前无法取消进行中 SSE 流
 * 的缺陷（组件卸载后 reader 仍持有并回调更新已失效 ref → 内存泄漏 + 幽灵回调）。
 * localStorage 读取改走 safeGetItem（Electron 磁盘满/权限异常时不白屏）。
 */
export async function postSse(
  url: string,
  body: Record<string, unknown>,
  onData: (data: any) => void,
  signal?: AbortSignal,
): Promise<void> {
  const token = safeGetItem('access_token')
  // Re-use the axios base URL so this works in Electron (file://) as well as
  // the browser dev/prod builds, where absolute paths resolve incorrectly.
  const baseUrl = (api.defaults.baseURL || '/api/v1').replace(/\/$/, '')
  const response = await fetch(`${baseUrl}${url}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${token}`,
    },
    body: JSON.stringify(body),
    signal,
  })
  if (!response.ok) {
    // 后端错误体统一为 {code, message, detail}（评审 P1-5，此前是 {'error': 机器码}）。
    // 文案优先级与翻译规则见 readableErrorText：message/detail 原样用，只有机器码时
    // 查 ERROR_CODE_MAP；唯一例外是 not_connected 哨兵（保留原文供调用方分支）。
    const err = await response.json().catch(() => ({}) as Record<string, unknown>)
    throw new Error(readableErrorText(err, response.status))
  }
  const reader = response.body!.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const events = buffer.split('\n\n')
      buffer = events.pop()!
      for (const evt of events) {
        if (!evt.startsWith('data: ')) continue
        try {
          onData(JSON.parse(evt.slice(6)))
        } catch { /* skip malformed events */ }
      }
    }
  } finally {
    // 循环里任何一处抛出（含调用方 onData 抛错）都要把流关掉：不关的话这条 SSE
    // 一直挂到 GC，桌面档里它占着的不只是一个 socket —— 后端那条响应也不会提前收尾。
    // 正常收尾时 cancel() 对已 done 的流是无害 no-op。
    await reader.cancel().catch(() => {})
  }
}
