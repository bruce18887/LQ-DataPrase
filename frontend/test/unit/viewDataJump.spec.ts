/**
 * 「查看数据」跳转的 T2 承重（spec 2026-11-28 §6.2）：
 * 选区 → 目标芯片的选取规则（firstSerial）与 /data 深链字段（buildViewDataLocation）
 * 都是纯函数；请求侧（value_range → histogram → selection_serials）在下面用打桩
 * api 钉住「何时发请求 / 何时返回 null」，浏览器只留 URL/DOM 断言。
 *
 * 第三段是接线层 `useViewDataJump().jump`：store 是当前文件/参数与排除规则的唯一
 * 所有者，跳转请求体必须与子集面板同口径（带 exclusions、params 为当前参数、
 * selection 为当前选区、include_kde=false），提示/跳转二选一。e2e 不再拦网络
 * （lessons R2①），这份请求体口径由本段钉住。
 */
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'

// element-plus 打桩：node 环境不加载组件库（同 exclusionRules.spec 的约定）
vi.mock('element-plus', () => ({ ElMessage: { info: vi.fn(), error: vi.fn() } }))
const post = vi.fn()
vi.mock('../../src/api', () => ({ default: { post: (...args: any[]) => post(...args) } }))
// vue-router 打桩：useRouter 返回记录型 push；useRoute 只被多文件 tab store
// 的 setup 取（本文件不实例化它，给个空壳防解析失败，同 analysisAuthReset.spec）
const push = vi.fn()
vi.mock('vue-router', () => ({
  useRoute: () => ({ query: {}, name: 'Analysis' }),
  useRouter: () => ({ push: (...args: any[]) => push(...args) }),
}))

import { ElMessage } from 'element-plus'
import {
  buildViewDataLocation,
  firstChip,
  firstSerial,
} from '../../src/pages/analysis/composables/viewDataJumpGeometry'
import { jumpFromSelection, useViewDataJump } from '../../src/pages/analysis/composables/useViewDataJump'
import { useSingleTabStore } from '../../src/stores/analysisTabs'

const body = {
  file_id: 5,
  ignore_no_limit: false,
  range_type: 'DR',
  exclusions: [],
}

describe('firstSerial：选区里的第一颗芯片', () => {
  it('全部可数值化时取数值最小（"7" 也按数值比较）', () => {
    expect(firstSerial([12, 3, '7'])).toBe(3)
  })

  it('非数值序列号退回字符串最小', () => {
    expect(firstSerial(['B2', 'A9'])).toBe('A9')
  })

  it('空选区 → null', () => {
    expect(firstSerial([])).toBeNull()
  })

  it('先剔除 NaN/Infinity/空串：全非有限 → null（不生成 serial=NaN 深链）', () => {
    expect(firstSerial([NaN, Infinity, ''])).toBeNull()
    expect(firstSerial(['-Infinity', '  '])).toBeNull()
    // 剔除后仍有可定位值：从存活的子集里选
    expect(firstSerial([NaN, 5, Infinity, '7'])).toBe(5)
  })
})

describe('firstChip：chips 里的第一颗（点级深链）', () => {
  it('按 serial 排序；同 serial 优先带 site 的、再取 site 最小', () => {
    expect(firstChip([
      { site: 3, serial: 9 },
      { site: 3, serial: 4 },
      { site: 2, serial: 4 },
      { serial: 4 },
    ])).toEqual({ site: 2, serial: 4 })
  })

  it('同 serial 全部无 site → 返回无 site 的 chip', () => {
    expect(firstChip([{ serial: 4 }, { serial: 4 }])).toEqual({ serial: 4 })
  })

  it('空数组 / 不可定位 serial → null', () => {
    expect(firstChip([])).toBeNull()
    expect(firstChip([{ serial: NaN }])).toBeNull()
  })
})

describe('buildViewDataLocation：/data 深链', () => {
  it('带 serialCol 时五个键齐全且值全部字符串化', () => {
    expect(buildViewDataLocation({
      fileId: 5, param: 'Vth', serial: 3, serialCol: 'Serial_No',
    })).toEqual({
      path: '/data',
      query: {
        tab: 'view', fileId: '5', serial: '3', serialCol: 'Serial_No', param: 'Vth',
      },
    })
  })

  it('带 site/siteCol 时追加点级定位键', () => {
    expect(buildViewDataLocation({
      fileId: 5, param: 'Vth', serial: 4,
      serialCol: 'PART_ID', site: 2, siteCol: 'SITE_NUM',
    })).toEqual({
      path: '/data',
      query: {
        tab: 'view', fileId: '5', serial: '4', site: '2',
        serialCol: 'PART_ID', siteCol: 'SITE_NUM', param: 'Vth',
      },
    })
  })

  it('site 为空串/undefined 时省略 site 两键', () => {
    expect(buildViewDataLocation({
      fileId: 5, param: 'Vth', serial: 4, site: '', siteCol: 'SITE_NUM',
    })).toEqual({
      path: '/data',
      query: { tab: 'view', fileId: '5', serial: '4', param: 'Vth' },
    })
  })

  it('serialCol 未知时省略该键', () => {
    expect(buildViewDataLocation({ fileId: 5, param: 'Vth', serial: 'A9' })).toEqual({
      path: '/data',
      query: { tab: 'view', fileId: '5', serial: 'A9', param: 'Vth' },
    })
  })
})

describe('jumpFromSelection：选区 → 深链', () => {
  it('serials 选区不发请求，直接取第一颗并带列名', async () => {
    post.mockClear()
    const target = await jumpFromSelection({
      fileId: 5,
      param: 'Vth',
      selection: { kind: 'serials', serials: [12, 3], serial_col: 'Dut_No' },
      requestBody: body,
    })
    expect(post).not.toHaveBeenCalled()
    expect(target).toEqual({
      path: '/data',
      query: { tab: 'view', fileId: '5', serial: '3', serialCol: 'Dut_No', param: 'Vth' },
    })
  })

  it('chips 选区不发请求，直接取第一颗并带 site 双列', async () => {
    post.mockClear()
    const target = await jumpFromSelection({
      fileId: 5,
      param: 'Vth',
      selection: {
        kind: 'chips',
        chips: [{ site: 3, serial: 9 }, { site: 2, serial: 4 }],
        serial_col: 'PART_ID', site_col: 'SITE_NUM',
      },
      requestBody: body,
    })
    expect(post).not.toHaveBeenCalled()
    expect(target).toEqual({
      path: '/data',
      query: {
        tab: 'view', fileId: '5', serial: '4', site: '2',
        serialCol: 'PART_ID', siteCol: 'SITE_NUM', param: 'Vth',
      },
    })
  })

  it('value_range 选区用同一份请求体 + selection 查 histogram，读顶层 selection_serials', async () => {
    post.mockReset()
    post.mockResolvedValue({
      data: { selection_serials: [7, 2, 9], selection_serial_col: 'Serial_No' },
    })
    const target = await jumpFromSelection({
      fileId: 5,
      param: 'Vth',
      selection: { kind: 'value_range', lo: 1.2, hi: null },
      requestBody: body,
    })
    expect(target).toEqual({
      path: '/data',
      query: { tab: 'view', fileId: '5', serial: '2', serialCol: 'Serial_No', param: 'Vth' },
    })
    const [url, payload, opts] = post.mock.calls[0]
    expect(url).toBe('/analysis/histogram/')
    // 同口径请求体（含 exclusions）原样带上，params/selection 以当前参数与选区为准
    expect(payload).toMatchObject({ ...body, params: ['Vth'] })
    expect(payload.selection).toEqual({ kind: 'value_range', lo: 1.2, hi: null })
    // 只为读顶层 selection_serials：不必算 KDE 曲线
    expect(payload.include_kde).toBe(false)
    expect(opts).toEqual({ silent: true })
  })

  it('响应字段缺席（无序列列 / 超上限）→ null', async () => {
    post.mockReset()
    post.mockResolvedValue({ data: { results: {} } })
    const target = await jumpFromSelection({
      fileId: 5,
      param: 'Vth',
      selection: { kind: 'value_range', lo: 0, hi: 1 },
      requestBody: body,
    })
    expect(target).toBeNull()
  })

  it('400 empty_selection 不抛出，返回 null（由调用方提示）', async () => {
    post.mockReset()
    post.mockRejectedValue({
      response: { status: 400, data: { code: 'empty_selection' } },
    })
    await expect(jumpFromSelection({
      fileId: 5,
      param: 'Vth',
      selection: { kind: 'value_range', lo: 0, hi: 1 },
      requestBody: body,
    })).resolves.toBeNull()
  })
})

describe('useViewDataJump().jump：store → 同口径请求体 → 提示/跳转', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    post.mockReset()
    push.mockReset()
    vi.mocked(ElMessage.info).mockClear()
  })

  it('value_range：请求体带当前排除规则/参数/选区且 include_kde=false，成功后 push 深链', async () => {
    const store = useSingleTabStore()
    store.fileId = 9
    store.selectedParam = 'Vth'
    // 图表开了 KDE：跳转请求仍必须关掉它（只为读 selection_serials）
    store.chartConfig = ['limit', 's6', 'kde']
    const rules = [{ kind: 'value_range' as const, param: 'VCC', lo: 1.2, hi: 1.8 }]
    store.exclusionRules = rules
    post.mockResolvedValue({
      data: { selection_serials: [7, 2], selection_serial_col: 'Serial_No' },
    })

    await useViewDataJump().jump({ kind: 'value_range', lo: 1, hi: 2 })

    expect(post, 'value_range 选区必须回查 histogram 拿 selection_serials').toHaveBeenCalledTimes(1)
    const [url, payload, opts] = post.mock.calls[0]
    expect(url).toBe('/analysis/histogram/')
    expect(payload).toMatchObject({
      file_id: 9,
      params: ['Vth'],
      range_type: 'DR',
      selection: { kind: 'value_range', lo: 1, hi: 2 },
      include_kde: false,
      // 同口径请求体：store 是排除规则的唯一所有者，跳转不得绕过它
      exclusions: rules,
    })
    expect(opts).toEqual({ silent: true })
    expect(ElMessage.info).not.toHaveBeenCalled()
    expect(push).toHaveBeenCalledWith({
      path: '/data',
      query: {
        tab: 'view', fileId: '9', serial: '2', serialCol: 'Serial_No', param: 'Vth',
      },
    })
  })

  it('serials：不发请求，直接 push（第一颗芯片 + 列名）', async () => {
    const store = useSingleTabStore()
    store.fileId = 9
    store.selectedParam = 'Vth'

    await useViewDataJump().jump({ kind: 'serials', serials: [12, 3], serial_col: 'Dut_No' })

    expect(post, 'serials 选区序列号已知，不得再发请求').not.toHaveBeenCalled()
    expect(push).toHaveBeenCalledWith({
      path: '/data',
      query: {
        tab: 'view', fileId: '9', serial: '3', serialCol: 'Dut_No', param: 'Vth',
      },
    })
  })

  it('chips：不发请求，直接 push 点级深链', async () => {
    const store = useSingleTabStore()
    store.fileId = 9
    store.selectedParam = 'Vth'

    await useViewDataJump().jump({
      kind: 'chips',
      chips: [{ site: 2, serial: 4 }],
      serial_col: 'PART_ID', site_col: 'SITE_NUM',
    })

    expect(post, 'chips 选区序列号已知，不得再发请求').not.toHaveBeenCalled()
    expect(push).toHaveBeenCalledWith({
      path: '/data',
      query: {
        tab: 'view', fileId: '9', serial: '4', site: '2',
        serialCol: 'PART_ID', siteCol: 'SITE_NUM', param: 'Vth',
      },
    })
  })

  it('缺文件或参数 → 提示且不发请求、不跳转', async () => {
    const store = useSingleTabStore()
    store.fileId = null
    store.selectedParam = ''

    await useViewDataJump().jump({ kind: 'serials', serials: [1] })

    expect(post).not.toHaveBeenCalled()
    expect(push).not.toHaveBeenCalled()
    expect(ElMessage.info).toHaveBeenCalledWith('无法定位：缺少文件或参数')
  })

  it('定位不到芯片（请求失败/响应无序列号）→ 提示「无法定位」，不跳转', async () => {
    const store = useSingleTabStore()
    store.fileId = 9
    store.selectedParam = 'Vth'
    post.mockRejectedValue({ response: { status: 400, data: { code: 'empty_selection' } } })

    await useViewDataJump().jump({ kind: 'value_range', lo: 1, hi: 2 })

    expect(push).not.toHaveBeenCalled()
    expect(ElMessage.info).toHaveBeenCalledWith('该选区无法定位到芯片')
  })
})
