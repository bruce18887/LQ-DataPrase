import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref, type EffectScope, type Ref } from 'vue'

import type { DataFile } from '../../src/types'
import {
  useTabFileParams,
  type TabFileCtx,
  type TabFilterPayload,
} from '../../src/pages/analysis/composables/useTabFileParams'

const apiMocks = vi.hoisted(() => ({ post: vi.fn() }))
vi.mock('../../src/api', () => ({ default: { post: apiMocks.post } }))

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

interface HistogramCall {
  payload: Record<string, unknown> & { file_id: number }
  pending: Deferred<{ data: HistogramResponse }>
}

interface TestCtx extends TabFileCtx {
  selectedParam: Ref<string>
}

const FILTER_A: TabFilterPayload = { ignore_no_limit: true, data_only_bin1: false }
const FILTER_B: TabFilterPayload = { ignore_no_limit: true, data_only_bin1: true }
const FILTER_C: TabFilterPayload = {
  ignore_no_limit: true,
  data_only_bin1: false,
  only_fail_test_item: true,
}

let scope: EffectScope
let calls: HistogramCall[]

beforeEach(() => {
  vi.useFakeTimers()
  vi.resetAllMocks()
  calls = []
  apiMocks.post.mockImplementation((
    _url: string,
    payload: HistogramCall['payload'],
  ) => {
    const pending = deferred<{ data: HistogramResponse }>()
    calls.push({ payload, pending })
    return pending.promise
  })
})

afterEach(async () => {
  scope?.stop()
  await vi.advanceTimersByTimeAsync(250)
  vi.useRealTimers()
})

async function settle() {
  await vi.advanceTimersByTimeAsync(0)
  await nextTick()
  await vi.advanceTimersByTimeAsync(0)
}

async function respond(call: HistogramCall, params: string[]) {
  call.pending.resolve({
    data: { file_id: 1, results: Object.fromEntries(params.map((param) => [param, {}])) },
  })
  await settle()
}

describe('useTabFileParams debounce failure race', () => {
  it('旧请求在新筛选防抖窗口失败时保留当前列表与选择，新请求照常发出', async () => {
    const ctx: TestCtx = {
      fileId: ref<number | null>(1),
      params: ref<string[]>([]),
      loading: ref(false),
      selectedParam: ref('P'),
    }
    const filters = ref<TabFilterPayload>(FILTER_A)
    const files = ref<DataFile[]>([{ id: 1, filename: '1.csv' } as DataFile])
    scope = effectScope()
    scope.run(() => useTabFileParams({ ctx, files, filters: () => filters.value }))
    await respond(calls[0], ['P', 'Q'])

    filters.value = FILTER_B
    await nextTick()
    await vi.advanceTimersByTimeAsync(250)
    expect(calls).toHaveLength(2)
    expect(ctx.params.value).toEqual(['P', 'Q'])
    expect(ctx.selectedParam.value).toBe('P')

    filters.value = FILTER_C
    await nextTick()
    expect(calls).toHaveLength(2)
    calls[1].pending.reject(new Error('stale B failed'))
    await settle()

    expect(ctx.params.value).toEqual(['P', 'Q'])
    expect(ctx.selectedParam.value).toBe('P')
    expect(ctx.loading.value).toBe(true)

    await vi.advanceTimersByTimeAsync(250)
    expect(calls).toHaveLength(3)
    expect(calls[2].payload).toMatchObject({
      file_id: 1,
      data_only_bin1: false,
      only_fail_test_item: true,
    })
    await respond(calls[2], ['P', 'C'])
    expect(ctx.params.value).toEqual(['P', 'C'])
    expect(ctx.selectedParam.value).toBe('P')
    expect(ctx.loading.value).toBe(false)
  })
})
