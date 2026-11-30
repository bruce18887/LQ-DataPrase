/**
 * `frontend/test/unit` 里 useTabFileParams 系列的共享夹具（T2，node / 零 DOM）。
 *
 * 为什么要有这一份：`useTabFileParams.spec.ts` 已贴着 600 行红线，UI-2 的预设 spec 只能整段
 * 复制这套夹具，UI-7（参数列表错误态）再复制就是第三份 —— 动一次 axios 边界要记三处。
 * 这里只收**与判据无关**的部分：deferred 假件、请求记录数组、fake timer 生命周期、
 * 三档筛选载荷。各 spec 自己的 `createCtx`/`mount` 留在文件里 —— 默认选中值、要不要
 * `presetFileId`，本身就是那份契约的一部分，抽走会让用例读不出前提。
 *
 * ⚠ `vi.hoisted` + `vi.mock('../../src/api')` 必须留在各 spec 顶部：vitest 只把 `vi.mock`
 * 提到**它所在文件**的 import 之前，放进本模块就会被 `useTabFileParams` 的真实 import 抢先
 * 求值（拿到真 axios，用例从此在 node 里发网络请求）。spec 侧留两行，把那个 hoisted 对象
 * 交给 `installFixture()`。
 */
import { afterEach, beforeEach, vi } from 'vitest'
import { nextTick, type EffectScope } from 'vue'

import type { DataFile } from '../../src/types'
import type { TabFilterPayload } from '../../src/pages/analysis/composables/useTabFileParams'

interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (reason: unknown) => void
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

interface HistogramResponse {
  file_id: number
  results: Record<string, unknown>
}

export interface HistogramCall {
  payload: Record<string, unknown> & { file_id: number }
  signal?: AbortSignal
  pending: Deferred<{ data: HistogramResponse }>
}

/** 每个 spec 自己 `mount()` 出来的 scope；`installFixture` 的 afterEach 负责停掉它们 */
export const scopes: EffectScope[] = []
/** 按派发顺序记录的 histogram 请求（去重与补发都看得见） */
export const histogramCalls: HistogramCall[] = []

export const FILTER_A: TabFilterPayload = { ignore_no_limit: true, data_only_bin1: false }
export const FILTER_B: TabFilterPayload = { ignore_no_limit: true, data_only_bin1: true }
export const FILTER_C: TabFilterPayload = {
  ignore_no_limit: true,
  data_only_bin1: false,
  only_fail_test_item: true,
}

/** 把 axios 边界换成 deferred，并接上 fake timer 与两个记录数组的生命周期。 */
export function installFixture(apiMocks: { post: ReturnType<typeof vi.fn> }) {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.resetAllMocks()
    scopes.length = 0
    histogramCalls.length = 0
    apiMocks.post.mockImplementation((
      _url: string,
      payload: HistogramCall['payload'],
      config?: { signal?: AbortSignal },
    ) => {
      const pending = deferred<{ data: HistogramResponse }>()
      histogramCalls.push({ payload, signal: config?.signal, pending })
      return pending.promise
    })
  })

  afterEach(async () => {
    for (const scope of scopes) scope.stop()
    // 参数刷新 timer 由 scope 清理；仍推进完整 debounce 窗口，避免 fake timer
    // 残留跨用例。这里不调用 clearAllTimers。
    await vi.advanceTimersByTimeAsync(250)
    vi.useRealTimers()
  })
}

export function dataFile(id: number): DataFile {
  return { id, filename: `${id}.csv` } as DataFile
}

/** 推进一拍微任务 + 一次 flush，让 watch 回调与响应结算落地（不推进防抖窗口）。 */
export async function settle() {
  await vi.advanceTimersByTimeAsync(0)
  await nextTick()
  await vi.advanceTimersByTimeAsync(0)
}

/** 让某一发请求成功返回 `params` 作为参数列表，并结算这一拍。 */
export async function respond(call: HistogramCall, fileId: number, params: string[]) {
  call.pending.resolve({
    data: { file_id: fileId, results: Object.fromEntries(params.map((p) => [p, {}])) },
  })
  await settle()
}
