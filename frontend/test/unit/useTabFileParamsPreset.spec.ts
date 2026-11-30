/**
 * T2（node / 零 DOM）：跨页预设 `presetFileId` 的两条入口契约（Task UI-2 / 风险 F2、F4）。
 *
 * 2026-11-29 的 `2abc4330` 只给「数据管理 → 分析」这一个入口装了预设权威窗口，
 * 且当时**没有**任何 T2 用例钉住它（`useTabFileParams.spec.ts` 里的 preset 全是
 * `selectedParam` 的 pending 自愈，跟 `presetFileId` 无关）。UI-2 把同一个契约扩到
 * 第二个入口（仪表板「测试项总览」行点击），于是暴露出第二种失效形状：
 *
 *  F4 —— 预设指向的**就是当前已选文件**（同 id）。`[fileId, files]` 两个源都没变，
 *        watcher 根本不会为这次预设重跑；即便跑了，`[fileId, fileGeneration]` 那条
 *        也不会派发列表请求（id 与代际都没动）。结果：参数列表为空却没有任何东西
 *        去填它，页面永远空着。
 *
 * 判据取「派发了几次、以什么模式派发」而不是「有没有动静」：
 *  - 次数由 `histogramCalls.length` 数（去重与补发都看得见）；
 *  - 模式由 `mode === 'file'` 的可观察签名判 —— 文件模式会**同步**清空
 *    `params` 与 `selectedParam`（筛选模式两者都保留），并在响应落地后把派发前
 *    捕获的预设参数自愈回去。`loadParams` 的形参不在外部可见，这是它唯一的探针。
 */
import { describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref, type Ref } from 'vue'

import type { DataFile } from '../../src/types'
import {
  useTabFileParams,
  type TabFileCtx,
  type TabFilterPayload,
} from '../../src/pages/analysis/composables/useTabFileParams'
import {
  dataFile,
  FILTER_A,
  histogramCalls,
  installFixture,
  respond,
  scopes,
} from './tabFileParamsHarness'

const apiMocks = vi.hoisted(() => ({ post: vi.fn() }))
vi.mock('../../src/api', () => ({ default: { post: apiMocks.post } }))

interface TestCtx extends TabFileCtx {
  selectedParam: Ref<string>
  presetFileId: Ref<number | null>
}

installFixture(apiMocks)

function createCtx(fileId: number): TestCtx {
  return {
    fileId: ref<number | null>(fileId),
    params: ref<string[]>([]),
    loading: ref(false),
    selectedParam: ref(''),
    presetFileId: ref<number | null>(null),
  }
}

function mount(
  ctx: TestCtx,
  files: Ref<DataFile[]>,
  filters?: () => TabFilterPayload,
) {
  const scope = effectScope()
  scopes.push(scope)
  const composable = scope.run(() => useTabFileParams({
    ctx,
    files,
    filters: filters ?? (() => FILTER_A),
  }))!
  return { scope, composable }
}

/** 挂载并把首包参数列表结算成 `params`（空数组 = 列表拉回来是空的，F4 的前置态） */
async function warmUp(ctx: TestCtx, files: Ref<DataFile[]>, params: string[]) {
  const inst = mount(ctx, files)
  await respond(histogramCalls[0], ctx.fileId.value!, params)
  return inst
}

describe('useTabFileParams 跨页预设（presetFileId）', () => {
  it('F4：同 id 预设 + 空列表 → 补一次 file 模式加载并自愈预设参数', async () => {
    const ctx = createCtx(1)
    const files = ref([dataFile(1), dataFile(2)])
    // 前置态：文件 1 已选中，但参数列表是空的（上一次 histogram 失败/被 400 清空），
    // 且没有在途请求 —— 这正是仪表板跳转要救的场景。
    await warmUp(ctx, files, [])
    expect(histogramCalls).toHaveLength(1)
    expect(ctx.params.value).toEqual([])

    // 仪表板「测试项总览」行点击的同一拍：写预设 + 写目标参数，fileId 不动（同一个文件）
    ctx.presetFileId.value = 1
    ctx.selectedParam.value = 'P'
    await nextTick()

    expect(histogramCalls, '同 id 预设必须让 watcher 重新跑一次并补发列表请求').toHaveLength(2)
    expect(histogramCalls[1].payload.file_id).toBe(1)
    expect(ctx.presetFileId.value, '列表已包含该 id ⇒ 预设当场完成使命').toBeNull()
    expect(ctx.selectedParam.value, '补的是 file 模式（会同步清空当前选择）而不是 filter 模式')
      .toBe('')

    await respond(histogramCalls[1], 1, ['P', 'Q'])
    expect(ctx.params.value).toEqual(['P', 'Q'])
    expect(ctx.selectedParam.value, '派发前捕获的预设参数要自愈回来').toBe('P')

    await vi.advanceTimersByTimeAsync(250)
    expect(histogramCalls, '一次同 id 预设只补一发').toHaveLength(2)
  })

  it('F4 落在防抖窗口内 → 已排的定时器就是负责人，释放不得再补一发', async () => {
    const ctx = createCtx(1)
    const files = ref([dataFile(1), dataFile(2)])
    const filters = ref<TabFilterPayload>({ ...FILTER_A })
    // 列表拉回来是空的（F4 前置态），且 filters 是活的，防抖通路才可达
    mount(ctx, files, () => filters.value)
    await respond(histogramCalls[0], 1, [])
    expect(histogramCalls).toHaveLength(1)

    // 勾选一项筛选：scheduleRefresh 已就新口径排定 250ms 后那一发，
    // 而在途/最后落地的请求仍是旧口径 —— 只看同 key 判据看不见这个约定。
    filters.value = { ...FILTER_A, data_only_bin1: true }
    await nextTick()
    expect(ctx.loading.value, '防抖已排 ⇒ 列表处于 pending').toBe(true)

    // 仪表板同 id 跳转落在窗口内：列表虽空，但下一发已有人认领
    ctx.presetFileId.value = 1
    ctx.selectedParam.value = 'P'
    await nextTick()

    expect(ctx.presetFileId.value, '定时器那发会填列表 ⇒ 预设照样释放').toBeNull()
    expect(histogramCalls, '释放分支不得抢在定时器前面补一发').toHaveLength(1)

    await vi.advanceTimersByTimeAsync(250)
    expect(histogramCalls, '整次跳转只多出防抖那一发').toHaveLength(2)
    expect(histogramCalls[1].payload).toMatchObject({ file_id: 1, data_only_bin1: true })

    await respond(histogramCalls[1], 1, ['P', 'Q'])
    expect(ctx.params.value).toEqual(['P', 'Q'])
    expect(ctx.selectedParam.value, '防抖那发是 filter 模式，不清选择 ⇒ 预设参数留着').toBe('P')
    expect(ctx.loading.value).toBe(false)
  })

  it('同 id 预设但列表已有内容 → 只释放预设，不再白拉一遍', async () => {
    const ctx = createCtx(1)
    const files = ref([dataFile(1), dataFile(2)])
    await warmUp(ctx, files, ['P', 'Q'])
    expect(histogramCalls).toHaveLength(1)

    ctx.selectedParam.value = 'P'
    ctx.presetFileId.value = 1
    await nextTick()

    expect(ctx.presetFileId.value).toBeNull()
    expect(histogramCalls, '参数列表本来就健康 ⇒ 一次普通的改选不该触发重载').toHaveLength(1)
    expect(ctx.params.value).toEqual(['P', 'Q'])
    expect(ctx.loading.value).toBe(false)
  })

  it('冷挂载时预设已在列表里 → 只有一发请求（释放不得与挂载即发的那发叠加）', async () => {
    const ctx = createCtx(1)
    ctx.presetFileId.value = 1
    const files = ref([dataFile(1), dataFile(2)])
    mount(ctx, files)
    await nextTick()

    expect(histogramCalls, '挂载的 immediate 加载已经负责这一发，释放不得再补').toHaveLength(1)
    expect(histogramCalls[0].payload.file_id).toBe(1)
    expect(ctx.fileId.value).toBe(1)
    expect(ctx.presetFileId.value).toBeNull()
  })

  it('F2：列表尚不含预设 → 保活窗口内不许回退，新列表到达才释放且不重复派发', async () => {
    const ctx = createCtx(1)
    const files = ref([dataFile(1), dataFile(2)])
    await warmUp(ctx, files, ['P'])

    // 跳转当拍：预设 + 新 id 同 tick 写入，files 仍是保活的旧快照（不含 99）
    ctx.presetFileId.value = 99
    ctx.fileId.value = 99
    await nextTick()

    expect(ctx.fileId.value, '旧快照里没有该 id 时不得回退成 files[0]/记忆文件').toBe(99)
    expect(ctx.presetFileId.value, '权威窗口仍开着').toBe(99)
    expect(histogramCalls).toHaveLength(2)
    expect(histogramCalls[1].payload.file_id).toBe(99)

    // onActivated 的 options 重拉完成：新一份列表引用包含 99
    files.value = [dataFile(1), dataFile(2), dataFile(99)]
    await nextTick()

    expect(ctx.fileId.value).toBe(99)
    expect(ctx.presetFileId.value).toBeNull()
    expect(histogramCalls, 'id 变更那一发仍在途 ⇒ 释放不得再补发同口径请求').toHaveLength(2)

    await respond(histogramCalls[1], 99, ['X', 'Y'])
    expect(ctx.params.value).toEqual(['X', 'Y'])
  })

  it('重拉后的列表仍不含预设 → 释放权威并回退到候选面首项', async () => {
    const ctx = createCtx(1)
    const files = ref([dataFile(1), dataFile(2)])
    await warmUp(ctx, files, ['P'])

    ctx.presetFileId.value = 99
    ctx.fileId.value = 99
    await nextTick()
    expect(ctx.fileId.value).toBe(99)
    await respond(histogramCalls[1], 99, ['X'])

    files.value = [dataFile(2), dataFile(3)]
    await nextTick()

    expect(ctx.presetFileId.value, '候选面确实没有它 ⇒ 预设让位').toBeNull()
    expect(ctx.fileId.value, '回退到刷新后列表的首项').toBe(2)
    expect(histogramCalls).toHaveLength(3)
    expect(histogramCalls[2].payload.file_id).toBe(2)
  })

  it('用户改选到别的文件 → 预设作废，不再拦后续同 id 的校验', async () => {
    const ctx = createCtx(1)
    const files = ref([dataFile(1), dataFile(2)])
    await warmUp(ctx, files, ['P'])

    ctx.presetFileId.value = 99
    ctx.fileId.value = 99
    await nextTick()
    expect(ctx.presetFileId.value).toBe(99)

    ctx.fileId.value = 2
    await nextTick()
    expect(ctx.presetFileId.value, '改选即作废，否则它以后会误拦 99').toBeNull()
    expect(ctx.fileId.value).toBe(2)

    // 之后同一个 id 再出现在新列表里，走的是常规校验而不是预设权威
    ctx.fileId.value = 99
    await nextTick()
    expect(ctx.fileId.value, '没有预设兜底时，不在列表里的 id 会被回退成首项').toBe(1)
  })
})
