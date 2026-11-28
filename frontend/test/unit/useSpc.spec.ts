/**
 * T2（node / 零 DOM）：SPC 请求失效与文件级排除规则接线。
 *
 * 这里让真实 useAsyncData / useCoalescedCall / useTabFileParams 协作，只把网络边界
 * 换成可控 deferred：既能观察 AbortSignal，也能让旧响应在新请求前故意落地。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { effectScope, nextTick, ref, type EffectScope } from 'vue'

import type {
  DataFile,
  SpcCapabilityRequest,
  SpcCapabilityResponse,
  SpcImrResponse,
} from '../../src/types'
import type { ExclusionRule } from '../../src/pages/analysis/exclusionRules'

const apiMocks = vi.hoisted(() => ({
  histogram: vi.fn(),
  capability: vi.fn(),
  imr: vi.fn(),
}))

vi.mock('element-plus', () => ({ ElMessage: { success: vi.fn() } }))
vi.mock('../../src/api', () => ({ default: { post: apiMocks.histogram } }))
vi.mock('../../src/api/analysis', () => ({
  analysisApi: {
    postSpcCapability: apiMocks.capability,
    postSpcImr: apiMocks.imr,
  },
}))

import { useSpc } from '../../src/pages/analysis/composables/useSpc'
import { useSpcTabStore } from '../../src/stores/analysisTabs'

interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (reason?: unknown) => void
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

interface HistogramResponse {
  file_id: number
  results: Record<string, unknown>
}

interface HistogramCall {
  payload: Record<string, unknown> & { file_id: number; exclusions?: ExclusionRule[] }
  signal?: AbortSignal
  pending: Deferred<{ data: HistogramResponse }>
}

interface CapabilityCall {
  payload: SpcCapabilityRequest
  signal?: AbortSignal
  pending: Deferred<{ data: SpcCapabilityResponse }>
}

interface ImrCall {
  payload: Omit<SpcCapabilityRequest, 'bucket_size'>
  signal?: AbortSignal
  pending: Deferred<{ data: SpcImrResponse }>
}

const capabilityData: SpcCapabilityResponse = {
  file_id: 1,
  filename: 'one.csv',
  excluded_row_count: 0,
  meta: {
    param: 'P',
    lsl: 9,
    usl: 11,
    bucket_size: 100,
    cpk_a: 1.67,
    cpk_b: 1.33,
    cpk_c: 1,
    spec_valid: true,
    bin1_only: false,
    formula_note: '现行总体 σ 口径（ddof=0）',
  },
  points: [],
  summary: { total_rows: 0, valid_values: 0, bucket_count: 0 },
}

const imrData: SpcImrResponse = {
  file_id: 1,
  filename: 'one.csv',
  param: 'P',
  excluded_row_count: 0,
  bin1_only: false,
  points: [],
  moving_ranges: [],
  limits: null,
  violations: [],
  insufficient_data: false,
  sampling: { total_points: 0, returned_points: 0, downsampled: false },
}

function dataFile(id: number): DataFile {
  return { id, filename: `${id}.csv` } as DataFile
}

const serialRule = (): ExclusionRule => ({ kind: 'serials', serials: ['S1'], serial_col: 'Serial_No' })

function apiError(message: string, code: string) {
  return Object.assign(new Error(message), { response: { status: 422, data: { code, message } } })
}

function stubStorage(rememberedFileId?: number) {
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => key === 'analysis.lastFile.spc' && rememberedFileId
      ? String(rememberedFileId) : null,
    setItem: () => {},
    removeItem: () => {},
  })
}

let scope: EffectScope
let histogramCalls: HistogramCall[]
let capabilityCalls: CapabilityCall[]
let imrCalls: ImrCall[]

beforeEach(() => {
  vi.useFakeTimers()
  vi.resetAllMocks()
  setActivePinia(createPinia())
  stubStorage()
  scope = effectScope()
  histogramCalls = []
  capabilityCalls = []
  imrCalls = []

  apiMocks.histogram.mockImplementation((
    _url: string,
    payload: HistogramCall['payload'],
    config?: { signal?: AbortSignal },
  ) => {
    const pending = deferred<{ data: HistogramResponse }>()
    histogramCalls.push({ payload, signal: config?.signal, pending })
    return pending.promise
  })
  apiMocks.capability.mockImplementation((
    payload: SpcCapabilityRequest,
    config?: { signal?: AbortSignal },
  ) => {
    const pending = deferred<{ data: SpcCapabilityResponse }>()
    capabilityCalls.push({ payload, signal: config?.signal, pending })
    return pending.promise
  })
  apiMocks.imr.mockImplementation((
    payload: Omit<SpcCapabilityRequest, 'bucket_size'>,
    config?: { signal?: AbortSignal },
  ) => {
    const pending = deferred<{ data: SpcImrResponse }>()
    imrCalls.push({ payload, signal: config?.signal, pending })
    return pending.promise
  })
})

afterEach(async () => {
  scope.stop()
  // useCoalescedCall 的 timer 不由 scope 持有；推进窗口让 disposed 守卫消费它，
  // 不用 clearAllTimers 掩盖未清理的 trailing 任务。
  await vi.advanceTimersByTimeAsync(150)
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

async function setup(opts: { param?: string; rules?: ExclusionRule[] } = {}) {
  const store = useSpcTabStore()
  const files = ref<DataFile[]>([dataFile(1), dataFile(2)])
  store.fileId = 1
  store.selectedParam = opts.param ?? 'P'
  if (opts.rules) store.exclusionRules = opts.rules
  const spc = scope.run(() => useSpc(files))!
  // useTabFileParams 会先清空预设参数；还回参数列表后，useSpc 的正常首轮请求才成立。
  const initialFileId = store.fileId
  expect(initialFileId, '初始文件应保持选中').toBe(1)
  expect(histogramCalls).toHaveLength(1)
  await respondHistogram(histogramCalls[0], initialFileId, ['P', 'Q'])
  await nextTick()
  await settleMicrotasks()
  expectLaneCounts(1)
  return { store, files, spc }
}

/** 只清微任务队列，不推进 150ms 合并窗口。 */
const settleMicrotasks = () => vi.advanceTimersByTimeAsync(0)

const flushSpc = () => nextTick().then(settleMicrotasks)

async function respondHistogram(call: HistogramCall, fileId: number, params: string[]) {
  call.pending.resolve({
    data: { file_id: fileId, results: Object.fromEntries(params.map((param) => [param, {}])) },
  })
  await settleMicrotasks()
}

function expectLaneCounts(capabilityCount: number, imrCount = capabilityCount) {
  expect(capabilityCalls).toHaveLength(capabilityCount)
  expect(imrCalls).toHaveLength(imrCount)
}

function expectRound(index: number, payload: SpcCapabilityRequest) {
  const { bucket_size, ...imrPayload } = payload
  expectLaneCounts(index + 1)
  expect(capabilityCalls[index].payload).toEqual(payload)
  expect(imrCalls[index].payload).toEqual(imrPayload)
}

describe('useSpc 请求失效', () => {
  it('普通 reload 发两条请求；窗口内手动 reload 先清结果/错误再补发最新请求', async () => {
    const { spc } = await setup()
    // 首轮参数选择已开启合并窗口；先关窗，再显式验证普通 reload 的 leading 请求。
    await vi.advanceTimersByTimeAsync(150)
    expect(capabilityCalls, '推进合并窗口不应清空已记录请求').toHaveLength(1)
    expect(spc.selectedParam.value).toBe('P')

    spc.reload()
    expectLaneCounts(2)
    expectRound(1, { file_id: 1, param: 'P', bucket_size: 100, bin1_only: false, exclusions: [] })

    capabilityCalls[1].pending.resolve({ data: capabilityData })
    imrCalls[1].pending.reject(apiError('I-MR 计算失败', 'imr_failed'))
    await settleMicrotasks()
    expect(spc.capability.data.value).toEqual(capabilityData)
    expect(spc.imr.error.value).toBe('I-MR 计算失败')
    expect(spc.imr.errorCode.value).toBe('imr_failed')

    spc.reload()
    expect(capabilityCalls[1].signal?.aborted).toBe(true)
    expect(imrCalls[1].signal?.aborted).toBe(true)
    await settleMicrotasks()
    expect(spc.capability.data.value).toBeNull()
    expect(spc.imr.data.value).toBeNull()
    expect(spc.imr.error.value).toBeNull()
    expect(spc.imr.errorCode.value).toBeNull()
    expectLaneCounts(2)

    await vi.advanceTimersByTimeAsync(150)
    expectLaneCounts(3)
    capabilityCalls[2].pending.resolve({ data: capabilityData })
    imrCalls[2].pending.resolve({ data: imrData })
    await settleMicrotasks()
    expect(spc.capability.data.value).toEqual(capabilityData)
    expect(spc.imr.data.value).toEqual(imrData)
    expect(spc.capability.error.value).toBeNull()
    expect(spc.imr.error.value).toBeNull()
  })

  it('已有成功结果时，leading reload 立即清空两条 lane 并 abort 旧请求', async () => {
    const { spc } = await setup()
    capabilityCalls[0].pending.resolve({ data: capabilityData })
    imrCalls[0].pending.resolve({ data: imrData })
    await settleMicrotasks()
    expect(spc.capability.data.value).toEqual(capabilityData)
    expect(spc.imr.data.value).toEqual(imrData)

    // 关掉首轮合并窗口，让接下来的普通 reload 立即发出 leading 请求。
    await vi.advanceTimersByTimeAsync(150)
    spc.reload()
    expectLaneCounts(2)
    expect(capabilityCalls[0].signal?.aborted).toBe(true)
    expect(imrCalls[0].signal?.aborted).toBe(true)

    // 新响应仍在 deferred 中；失效 run 的异步 data=null 不能依赖它落地。
    await settleMicrotasks()
    expect(spc.capability.loading.value).toBe(true)
    expect(spc.imr.loading.value).toBe(true)
    expect(spc.capability.data.value).toBeNull()
    expect(spc.imr.data.value).toBeNull()
    expect(spc.capability.error.value).toBeNull()
    expect(spc.capability.errorCode.value).toBeNull()
    expect(spc.imr.error.value).toBeNull()
    expect(spc.imr.errorCode.value).toBeNull()
  })

  it('bucket/file/param/filter 连改时，每次 watched change 都立即 abort 两条 lane', async () => {
    const { store } = await setup()
    const changes: Array<[string, () => void]> = [
      ['bucket', () => { store.bucketSize = 200 }],
      ['file', () => { store.fileId = 2 }],
      ['param', () => { store.selectedParam = 'Q' }],
      ['filter', () => { store.bin1Only = true }],
    ]
    for (const [label, change] of changes) {
      change()
      await flushSpc()
      expect(capabilityCalls[0].signal?.aborted, `${label} 应立即使能力趋势失效`).toBe(true)
      expect(imrCalls[0].signal?.aborted, `${label} 应立即使 I-MR 失效`).toBe(true)
      expectLaneCounts(1)
    }
  })

  it('旧成功/旧失败不能回写，trailing 请求使用最新 bucket/file/param/filter', async () => {
    const { store, spc } = await setup()
    store.bucketSize = 200
    store.fileId = 2
    store.selectedParam = 'Q'
    store.bin1Only = true
    await nextTick()
    // 换文件会先清参数；还回新文件列表，trailing 才能携带用户最新选择的 Q。
    expect(histogramCalls).toHaveLength(2)
    await respondHistogram(histogramCalls[1], 2, ['P', 'Q'])
    await nextTick()

    capabilityCalls[0].pending.resolve({ data: capabilityData })
    imrCalls[0].pending.reject(apiError('旧文件错误', 'stale_error'))
    await settleMicrotasks()
    expect(spc.capability.data.value).toBeNull()
    expect(spc.imr.data.value).toBeNull()
    expect(spc.imr.error.value).toBeNull()
    expect(spc.imr.errorCode.value).toBeNull()
    expectLaneCounts(1)

    await vi.advanceTimersByTimeAsync(150)
    expectLaneCounts(2)
    expectRound(1, { file_id: 2, param: 'Q', bucket_size: 200, bin1_only: true, exclusions: [] })
  })

  it.each(['file', 'param'] as const)('缺少 %s 时 watched change 立即失效且不补发请求', async (kind) => {
    const { store, files, spc } = await setup()
    if (kind === 'file') {
      files.value = []
      store.fileId = null
    } else {
      store.selectedParam = ''
    }
    await flushSpc()

    expect(capabilityCalls[0].signal?.aborted).toBe(true)
    expect(imrCalls[0].signal?.aborted).toBe(true)
    expect(spc.capability.data.value).toBeNull()
    expect(spc.imr.error.value).toBeNull()
    await vi.advanceTimersByTimeAsync(150)
    expectLaneCounts(1)
  })

  it('账号重置使两条 lane 立即失效，并阻止 trailing 请求', async () => {
    const { store, spc } = await setup()
    store.reset()
    await flushSpc()

    expect(capabilityCalls[0].signal?.aborted).toBe(true)
    expect(imrCalls[0].signal?.aborted).toBe(true)
    expect(spc.capability.data.value).toBeNull()
    expect(spc.imr.error.value).toBeNull()
    await vi.advanceTimersByTimeAsync(150)
    expectLaneCounts(1)
  })

  it('setup 首轮后同 tick reset→原 id 重发 histogram，只触发一轮 SPC', async () => {
    const { store, spc } = await setup()
    store.selectedParam = 'Q'
    store.reset()
    store.fileId = 1
    await flushSpc()
    expect(histogramCalls).toHaveLength(2)
    expect(histogramCalls[1].payload.file_id).toBe(1)
    expect(spc.params.value).toEqual([])
    expect(spc.selectedParam.value).toBe('')
    expect(capabilityCalls[0].signal?.aborted).toBe(true)
    expect(imrCalls[0].signal?.aborted).toBe(true)
    expectLaneCounts(1)
    await respondHistogram(histogramCalls[1], 1, ['P', 'Q'])
    await flushSpc()
    expect(spc.params.value).toEqual(['P', 'Q'])
    expect(spc.selectedParam.value).toBe('P')
    await vi.advanceTimersByTimeAsync(150)
    expectRound(1, { file_id: 1, param: 'P', bucket_size: 100, bin1_only: false, exclusions: [] })
    await vi.advanceTimersByTimeAsync(250)
    expect(histogramCalls).toHaveLength(2)
  })

  it('同 tick 选 2 后 reset 不派发 file2，旧请求与迟到响应不得触发 SPC', async () => {
    const { store, spc } = await setup()
    store.bin1Only = true
    await nextTick()
    await vi.advanceTimersByTimeAsync(250)
    expect(histogramCalls).toHaveLength(2)
    const stale = histogramCalls[1]
    stubStorage(2)

    store.fileId = 2
    store.reset()
    await nextTick()
    expect(spc.fileId.value).toBeNull()
    expect(histogramCalls).toHaveLength(2)
    expect(stale.signal?.aborted).toBe(true)
    expect(spc.params.value).toEqual([])
    expect(spc.selectedParam.value).toBe('')

    await respondHistogram(stale, 2, ['P', 'Q'])
    await flushSpc()
    expect(spc.params.value).toEqual([])
    expect(spc.selectedParam.value).toBe('')
    expect(spc.capability.data.value).toBeNull()
    expect(spc.imr.data.value).toBeNull()
    await vi.advanceTimersByTimeAsync(150)
    expectLaneCounts(2)
  })

  it('reset 后旧列表不补发，新列表按 memory fallback 并立即请求', async () => {
    const { store, files } = await setup()
    stubStorage(2)
    store.reset()
    await nextTick()
    expect(store.fileId).toBeNull()
    expect(histogramCalls).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(250)
    expect(histogramCalls).toHaveLength(1)

    files.value = [dataFile(2), dataFile(3)]
    await nextTick()
    expect(store.fileId).toBe(2)
    expect(histogramCalls).toHaveLength(2)
    expect(histogramCalls[1].payload.file_id).toBe(2)
  })

  it('reset 后旧列表重选同文件立即请求，Bin1/排除规则防抖刷新正常落地', async () => {
    const { store, spc } = await setup()
    await vi.advanceTimersByTimeAsync(150)
    store.reset()
    await nextTick()
    expect(store.fileId).toBeNull()

    store.fileId = 1
    await nextTick()
    expect(histogramCalls).toHaveLength(2)
    expect(histogramCalls[1].payload.file_id).toBe(1)
    await respondHistogram(histogramCalls[1], 1, ['P', 'Q'])
    await nextTick()
    expect(spc.selectedParam.value).toBe('P')

    const rule = serialRule()
    store.bin1Only = true
    store.exclusionRules = [rule]
    await nextTick()
    await vi.advanceTimersByTimeAsync(250)
    expect(histogramCalls).toHaveLength(3)
    expect(histogramCalls[2].payload).toMatchObject({
      file_id: 1, data_only_bin1: true, exclusions: [rule],
    })
    expectLaneCounts(2)
    expectRound(1, { file_id: 1, param: 'P', bucket_size: 100, bin1_only: true, exclusions: [rule] })

    await respondHistogram(histogramCalls[2], 1, ['P', 'Q'])
    await nextTick()
    expect(spc.params.value).toEqual(['P', 'Q'])
    expect(spc.selectedParam.value).toBe('P')
    capabilityCalls[1].pending.resolve({ data: capabilityData })
    imrCalls[1].pending.resolve({ data: imrData })
    await settleMicrotasks()
    expect(spc.capability.data.value).toEqual(capabilityData)
    expect(spc.imr.data.value).toEqual(imrData)
  })

  it('scope 销毁立即 abort 初始在途 capability/I-MR', async () => {
    await setup()
    expect(capabilityCalls[0].signal?.aborted).toBe(false)
    expect(imrCalls[0].signal?.aborted).toBe(false)

    scope.stop()

    expect(capabilityCalls[0].signal?.aborted).toBe(true)
    expect(imrCalls[0].signal?.aborted).toBe(true)
    await vi.advanceTimersByTimeAsync(150)
    expectLaneCounts(1)
  })

  it('scope 销毁后不执行 trailing 窗口内的 reload', async () => {
    const { spc } = await setup()
    spc.reload()
    const capabilityCount = capabilityCalls.length
    const imrCount = imrCalls.length
    expect(capabilityCount).toBe(1)
    expect(imrCount).toBe(1)

    scope.stop()
    await vi.advanceTimersByTimeAsync(150)

    expectLaneCounts(capabilityCount, imrCount)
  })
})

describe('useSpc 文件切换与筛选防抖', () => {
  it('纯筛选变化只发一轮 SPC，参数列表刷新保留原选择', async () => {
    const { store, spc } = await setup()
    // 关掉初始参数恢复开启的 150ms 合并窗口，后续 leading 必须各自只发一发。
    await vi.advanceTimersByTimeAsync(150)

    store.bin1Only = true
    await flushSpc()

    expect(capabilityCalls, '筛选变化应立即派发一轮能力趋势').toHaveLength(2)
    expect(imrCalls, '筛选变化应立即派发一轮 I-MR').toHaveLength(2)
    expectRound(1, { file_id: 1, param: 'P', bucket_size: 100, bin1_only: true, exclusions: [] })
    expect(spc.selectedParam.value).toBe('P')
    expect(histogramCalls).toHaveLength(1)

    await vi.advanceTimersByTimeAsync(250)
    expect(histogramCalls).toHaveLength(2)
    expect(histogramCalls[1].payload).toMatchObject({
      file_id: 1,
      data_only_bin1: true,
    })
    await respondHistogram(histogramCalls[1], 1, ['P', 'Q'])
    await flushSpc()

    expect(spc.params.value).toEqual(['P', 'Q'])
    expect(spc.selectedParam.value).toBe('P')
    await vi.advanceTimersByTimeAsync(150)
    expect(capabilityCalls, '参数列表刷新不得再触发 trailing SPC').toHaveLength(2)
    expect(imrCalls, '参数列表刷新不得再触发 trailing SPC').toHaveLength(2)
  })

  it('筛选防抖到期前换文件只派发新文件的立即请求', async () => {
    const { store, spc } = await setup()
    store.bin1Only = true
    await nextTick()
    expect(histogramCalls, '筛选变化应先挂起 250ms 防抖请求').toHaveLength(1)

    store.fileId = 2
    await flushSpc()
    expect(histogramCalls, '换文件应立即携带最新筛选快照重取参数').toHaveLength(2)
    await respondHistogram(histogramCalls[1], 2, ['P', 'Q'])
    await flushSpc()
    expect(spc.selectedParam.value).toBe('P')

    await vi.advanceTimersByTimeAsync(250)

    expect(histogramCalls, '旧筛选 timer 不应再派发第三次参数列表请求').toHaveLength(2)
    expect(histogramCalls[1].payload).toMatchObject({
      file_id: 2,
      data_only_bin1: true,
    })
  })
})

describe('useSpc 文件级排除规则', () => {
  it('同 store 重挂载 immediate 回退先清规则，首个 histogram 只请求 file2', async () => {
    const { store, files } = await setup({ rules: [serialRule()] })
    scope.stop()
    histogramCalls = []
    files.value = [dataFile(2)]
    scope = effectScope()
    scope.run(() => useSpc(files))
    expect(store.fileId).toBe(2)
    expect(histogramCalls.map((call) => call.payload.file_id)).toEqual([2])
    expect(histogramCalls[0].payload).toMatchObject({ file_id: 2, exclusions: [] })
    expect(store.exclusionRules).toEqual([])
  })

  it('非空 serial 排除在换文件时先清空，histogram 与后续 SPC 都发送 exclusions: []', async () => {
    const rule = serialRule()
    const { store, spc } = await setup({ rules: [rule] })
    expect(histogramCalls[0].payload.exclusions).toEqual([rule])

    store.fileId = 2
    await nextTick()

    expect(store.exclusionRules).toEqual([])
    expect(histogramCalls).toHaveLength(2)
    expect(histogramCalls[1].payload).toMatchObject({ file_id: 2, exclusions: [] })

    await respondHistogram(histogramCalls[1], 2, ['P'])
    await nextTick()
    expect(spc.selectedParam.value, '新文件参数列表应恢复 P').toBe('P')
    expect(store.fileId).toBe(2)
    await vi.advanceTimersByTimeAsync(250)

    expect(histogramCalls, '程序化清空排除规则不应重复派发相同筛选载荷').toHaveLength(2)
    expectLaneCounts(2)
    expectRound(1, { file_id: 2, param: 'P', bucket_size: 100, bin1_only: false, exclusions: [] })
  })

  it('空排除数组换文件保持同一引用，不触发额外参数列表重取', async () => {
    const { store, spc } = await setup()
    const emptyRules = spc.exclusionRules.value

    store.fileId = 2
    await nextTick()

    expect(spc.exclusionRules.value).toBe(emptyRules)
    expect(histogramCalls).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(250)
    expect(histogramCalls).toHaveLength(2)
  })
})
