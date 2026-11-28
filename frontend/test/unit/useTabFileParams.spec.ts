/**
 * T2（node / 零 DOM）：共享参数列表状态机的竞态回归。
 *
 * 使用真实 useTabFileParams + Vue scope/watch，只把 axios 边界换成 deferred，
 * 以便控制同文件、跨 scope、筛选防抖之间的响应顺序并观察 AbortSignal。
 */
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
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => { resolve = res })
  return { promise, resolve }
}

interface HistogramResponse {
  file_id: number
  results: Record<string, unknown>
}

interface HistogramCall {
  payload: Record<string, unknown> & { file_id: number }
  signal?: AbortSignal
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

let scopes: EffectScope[]
let histogramCalls: HistogramCall[]

beforeEach(() => {
  vi.useFakeTimers()
  vi.resetAllMocks()
  scopes = []
  histogramCalls = []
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

function dataFile(id: number): DataFile {
  return { id, filename: `${id}.csv` } as DataFile
}

function createCtx(): TestCtx {
  return {
    fileId: ref<number | null>(1),
    params: ref<string[]>([]),
    loading: ref(false),
    selectedParam: ref('P'),
  }
}

function mount(
  ctx: TestCtx,
  filters: Ref<TabFilterPayload>,
  files: Ref<DataFile[]> = ref([dataFile(1), dataFile(2)]),
) {
  const scope = effectScope()
  scopes.push(scope)
  const composable = scope.run(() => useTabFileParams({
    ctx,
    files,
    filters: () => filters.value,
  }))!
  return { scope, composable }
}

async function settle() {
  await vi.advanceTimersByTimeAsync(0)
  await nextTick()
  await vi.advanceTimersByTimeAsync(0)
}

async function respond(call: HistogramCall, fileId: number, params: string[]) {
  call.pending.resolve({
    data: {
      file_id: fileId,
      results: Object.fromEntries(params.map((param) => [param, {}])),
    },
  })
  await settle()
}

describe('useTabFileParams 请求生命周期', () => {
  it('F0 在途时挂 F1 防抖，F0 先返回不得写列表或提前结束 loading', async () => {
    const ctx = createCtx()
    const filters = ref<TabFilterPayload>(FILTER_A)
    mount(ctx, filters)
    expect(histogramCalls).toHaveLength(1)
    await respond(histogramCalls[0], 1, ['P', 'Q'])

    filters.value = FILTER_B
    await nextTick()
    await vi.advanceTimersByTimeAsync(250)
    expect(histogramCalls).toHaveLength(2)

    filters.value = FILTER_C
    await nextTick()
    expect(histogramCalls).toHaveLength(2)
    const paramsBeforeStale = [...ctx.params.value]
    const selectedBeforeStale = ctx.selectedParam.value

    await respond(histogramCalls[1], 1, ['B_ONLY'])
    expect(ctx.params.value).toEqual(paramsBeforeStale)
    expect(ctx.selectedParam.value).toBe(selectedBeforeStale)
    expect(ctx.loading.value, 'F1 debounce 仍是 pending refresh').toBe(true)

    await vi.advanceTimersByTimeAsync(250)
    expect(histogramCalls).toHaveLength(3)
    expect(histogramCalls[2].payload).toMatchObject({
      file_id: 1,
      data_only_bin1: false,
      only_fail_test_item: true,
    })
    await respond(histogramCalls[2], 1, ['P', 'C'])
    expect(ctx.params.value).toEqual(['P', 'C'])
    expect(ctx.selectedParam.value).toBe('P')
    expect(ctx.loading.value).toBe(false)
  })

  it('新文件先成功时 loading 立即结束，旧文件响应不得覆盖列表', async () => {
    const ctx = createCtx()
    const filters = ref<TabFilterPayload>(FILTER_A)
    mount(ctx, filters)

    ctx.fileId.value = 2
    await nextTick()
    expect(histogramCalls).toHaveLength(2)
    await respond(histogramCalls[1], 2, ['NEW'])

    expect(ctx.loading.value, '旧文件悬挂不得维持新文件 loading').toBe(false)
    expect(ctx.params.value).toEqual(['NEW'])
    expect(ctx.selectedParam.value).toBe('NEW')

    await respond(histogramCalls[0], 1, ['OLD'])
    expect(ctx.loading.value).toBe(false)
    expect(ctx.params.value).toEqual(['NEW'])
    expect(ctx.selectedParam.value).toBe('NEW')
    expect(histogramCalls[0].signal?.aborted).toBe(true)
  })

  it('新筛选先成功时 loading 立即结束，旧筛选响应不得覆盖列表', async () => {
    const ctx = createCtx()
    const filters = ref<TabFilterPayload>(FILTER_A)
    mount(ctx, filters)
    await respond(histogramCalls[0], 1, ['P'])

    filters.value = FILTER_B
    await nextTick()
    await vi.advanceTimersByTimeAsync(250)
    expect(histogramCalls).toHaveLength(2)

    filters.value = FILTER_C
    await nextTick()
    await vi.advanceTimersByTimeAsync(250)
    expect(histogramCalls).toHaveLength(3)
    await respond(histogramCalls[2], 1, ['C'])

    expect(ctx.loading.value, '旧筛选悬挂不得维持新筛选 loading').toBe(false)
    expect(ctx.params.value).toEqual(['C'])
    expect(ctx.selectedParam.value).toBe('C')

    await respond(histogramCalls[1], 1, ['B'])
    expect(ctx.loading.value).toBe(false)
    expect(ctx.params.value).toEqual(['C'])
    expect(ctx.selectedParam.value).toBe('C')
    expect(histogramCalls[1].signal?.aborted).toBe(true)
  })

  it('旧 scope 销毁后取消在途请求与 timer，新 scope 的共享状态不被旧响应覆盖', async () => {
    const ctx = createCtx()
    const filters = ref<TabFilterPayload>(FILTER_A)
    const files = ref([dataFile(1), dataFile(2)])
    const oldInstance = mount(ctx, filters, files)

    filters.value = FILTER_B
    await nextTick()
    expect(histogramCalls).toHaveLength(1)
    oldInstance.scope.stop()
    expect(histogramCalls[0].signal?.aborted).toBe(true)

    mount(ctx, filters, files)
    expect(histogramCalls).toHaveLength(2)
    await respond(histogramCalls[1], 1, ['NEW'])
    expect(ctx.params.value).toEqual(['NEW'])
    expect(ctx.selectedParam.value).toBe('NEW')
    expect(ctx.loading.value).toBe(false)

    await respond(histogramCalls[0], 1, ['OLD'])
    await vi.advanceTimersByTimeAsync(250)
    expect(histogramCalls, '旧 scope 的筛选 timer 不得再派发').toHaveLength(2)
    expect(ctx.params.value).toEqual(['NEW'])
    expect(ctx.selectedParam.value).toBe('NEW')
    expect(ctx.loading.value).toBe(false)
  })

  it('筛选刷新不清空原参数，仍有效则保留，否则回退首项', async () => {
    const ctx = createCtx()
    const filters = ref<TabFilterPayload>(FILTER_A)
    mount(ctx, filters)
    await respond(histogramCalls[0], 1, ['P', 'Q'])

    filters.value = FILTER_B
    await nextTick()
    await vi.advanceTimersByTimeAsync(250)
    expect(histogramCalls).toHaveLength(2)
    expect(ctx.params.value).toEqual(['P', 'Q'])
    expect(ctx.selectedParam.value).toBe('P')

    await respond(histogramCalls[1], 1, ['Q', 'P', 'R'])
    expect(ctx.params.value).toEqual(['Q', 'P', 'R'])
    expect(ctx.selectedParam.value).toBe('P')

    filters.value = FILTER_C
    await nextTick()
    await vi.advanceTimersByTimeAsync(250)
    await respond(histogramCalls[2], 1, ['Q', 'R'])
    expect(ctx.params.value).toEqual(['Q', 'R'])
    expect(ctx.selectedParam.value).toBe('Q')
    expect(ctx.loading.value).toBe(false)
  })

  it.each(['pending', 'completed'] as const)(
    'B→A 回退且原 A %s 时不额外派发，原 A 仍可落地',
    async (state) => {
      const ctx = createCtx()
      const filters = ref<TabFilterPayload>(FILTER_A)
      mount(ctx, filters)
      expect(histogramCalls).toHaveLength(1)
      if (state === 'completed') await respond(histogramCalls[0], 1, ['P', 'Q'])

      filters.value = FILTER_B
      await nextTick()
      filters.value = FILTER_A
      await nextTick()
      await vi.advanceTimersByTimeAsync(250)

      expect(histogramCalls, '回到最后派发口径不得重复请求').toHaveLength(1)
      if (state === 'pending') await respond(histogramCalls[0], 1, ['P', 'Q'])
      expect(ctx.params.value).toEqual(['P', 'Q'])
      expect(ctx.selectedParam.value).toBe('P')
      expect(ctx.loading.value).toBe(false)
    },
  )

  it('文件切换立即清 pending filter timer 与旧参数选择', async () => {
    const ctx = createCtx()
    const filters = ref<TabFilterPayload>(FILTER_A)
    mount(ctx, filters)
    await respond(histogramCalls[0], 1, ['P'])

    filters.value = FILTER_B
    await nextTick()
    expect(histogramCalls).toHaveLength(1)

    ctx.fileId.value = 2
    await nextTick()
    expect(histogramCalls).toHaveLength(2)
    expect(histogramCalls[1].payload).toMatchObject({ file_id: 2, data_only_bin1: true })
    expect(ctx.params.value).toEqual([])
    expect(ctx.selectedParam.value).toBe('')

    await respond(histogramCalls[1], 2, ['Q'])
    await vi.advanceTimersByTimeAsync(250)
    expect(histogramCalls, '文件 immediate load 已取代旧筛选 timer').toHaveLength(2)
    expect(ctx.params.value).toEqual(['Q'])
    expect(ctx.selectedParam.value).toBe('Q')
  })

  it('缺少文件立即中止旧请求并结束 loading，不派发空请求', async () => {
    const ctx = createCtx()
    const filters = ref<TabFilterPayload>(FILTER_A)
    const files = ref([dataFile(1), dataFile(2)])
    mount(ctx, filters, files)
    expect(ctx.loading.value).toBe(true)

    files.value = []
    ctx.fileId.value = null
    await nextTick()

    expect(histogramCalls).toHaveLength(1)
    expect(histogramCalls[0].signal?.aborted).toBe(true)
    expect(ctx.params.value).toEqual([])
    expect(ctx.selectedParam.value).toBe('')
    expect(ctx.loading.value).toBe(false)
  })
})
