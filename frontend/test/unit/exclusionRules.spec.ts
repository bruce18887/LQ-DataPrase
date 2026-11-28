import { describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import { createPinia, setActivePinia } from 'pinia'

// useHistogram 早退用例：T2 是 node 环境（无 DOM），ElMessage 与 api / theme 都要打桩；
// 其余用例只消费纯函数与 useSingleExclusions，不受影响。
vi.mock('element-plus', () => ({ ElMessage: { success: vi.fn() } }))
const post = vi.fn()
vi.mock('../../src/api', () => ({ default: { post: (...args: any[]) => post(...args) } }))
vi.mock('../../src/stores/theme', () => ({ useThemeStore: () => ({ currentTheme: 'light' }) }))

import {
  appendExclusionRule,
  createLimitFailRule,
  createRangeRule,
  exclusionLabel,
  parseSerialInput,
  removeExclusionAt,
  toRequestExclusions,
} from '../../src/pages/analysis/exclusionRules'
import { useSingleExclusions } from '../../src/pages/analysis/composables/useSingleExclusions'
import { useHistogram } from '../../src/pages/analysis/composables/useHistogram'

describe('exclusionRules', () => {
  it('parseSerialInput 按空白/中英文逗号切分、去重保序', () => {
    expect(parseSerialInput('1, 2 2\nA，B')).toEqual(['1', '2', 'A', 'B'])
    expect(parseSerialInput('   ')).toEqual([])
  })

  it('createRangeRule 校验边界', () => {
    expect(createRangeRule('', '1', '2')).toEqual({ error: '请先选择测试项' })
    expect(createRangeRule('VCC', 'x', '2')).toEqual({ error: '范围必须是有限数值' })
    expect(createRangeRule('VCC', '', '')).toEqual({ error: '至少填写一个边界' })
    expect(createRangeRule('VCC', '2', '1')).toEqual({ error: '下限不能大于上限' })
    expect(createRangeRule('VCC', '1', '')).toEqual({
      rule: { kind: 'value_range', param: 'VCC', lo: 1, hi: null },
    })
  })

  it('appendExclusionRule 去重且不修改原数组', () => {
    const base = [{ kind: 'serials' as const, serials: [1] }]
    const rule = { kind: 'value_range' as const, param: 'VCC', lo: 1, hi: 2 }
    const next = appendExclusionRule(base as any, rule)
    expect(next).toEqual([...base, rule])
    expect(base).toEqual([{ kind: 'serials', serials: [1] }])
    expect(appendExclusionRule(next, { ...rule })).toBe(next)
  })

  /**
   * 判重键是「类型 + 值」而不是「字符串化后的值」：后端的 serials 掩码按列 dtype
   * 归一（数值列 `to_numeric`、文本列 `astype(str)`），所以 UI 侧把 1 与 "1" 当
   * 两条规则保留不会改变过滤结果，却避免了「用户粘贴混排输入时规则被静默吞掉」。
   * 这条同时钉住 serial_col 参与判重：同一批序列号换列 = 另一条规则。
   */
  it('appendExclusionRule 序列号判重：同集合乱序去重、数值与字符串不合并、换列不合并', () => {
    const numeric = [{ kind: 'serials' as const, serials: [1, 2] }]
    expect(appendExclusionRule(numeric, { kind: 'serials', serials: [2, 1] })).toBe(numeric)
    expect(appendExclusionRule(numeric, { kind: 'serials', serials: ['1', 2] })).toHaveLength(2)
    expect(appendExclusionRule(numeric, { kind: 'serials', serials: [1, 2], serial_col: 'Dut_No' }))
      .toHaveLength(2)
  })

  it('removeExclusionAt 删除指定规则', () => {
    const rules = [
      { kind: 'serials' as const, serials: [1] },
      { kind: 'value_range' as const, param: 'VCC', lo: 1, hi: 2 },
    ]
    expect(removeExclusionAt(rules, 0)).toEqual([rules[1]])
  })

  it('toRequestExclusions 只保留后端字段', () => {
    const rules = [{ kind: 'serials' as const, serials: [1, 'A'], serial_col: 'Serial_No' }]
    expect(toRequestExclusions(rules)).toEqual(rules)
  })

  /**
   * 请求体映射的两条硬约束（后端 `_parse_serials_rule` / `_parse_range_rule` 只认
   * 白名单键）：
   *  ① **重建**：返回的每条规则都是新对象，UI 侧多挂的字段（禁用态、展示用 label 等）
   *     一个都不能漏进请求体；
   *  ② **拷贝**：serials 数组必须复制，否则请求发出后 store 里的规则再被改动
   *     （面板增删 chip）会改到「已经发出去的那份 payload」。
   */
  it('toRequestExclusions 重建规则并拷贝 serials，剔除 UI 侧字段', () => {
    const serials = [1, 'A']
    const serialRule: any = { kind: 'serials', serials, serial_col: 'Serial_No', uiOnly: 'x' }
    const rangeRule: any = { kind: 'value_range', param: 'VCC', lo: 1, hi: 2, uiOnly: 'y' }

    const out: any[] = toRequestExclusions([serialRule, rangeRule])

    expect(out).toEqual([
      { kind: 'serials', serials: [1, 'A'], serial_col: 'Serial_No' },
      { kind: 'value_range', param: 'VCC', lo: 1, hi: 2 },
    ])
    expect(out[0]).not.toBe(serialRule)
    expect(out[1]).not.toBe(rangeRule)
    expect(out[0].serials).not.toBe(serials)
    expect(out.every((r) => !('uiOnly' in r))).toBe(true)
    // 没指定序列列时不带 serial_col 键（后端按该键是否存在决定是否走 preferred 列）
    expect(toRequestExclusions([{ kind: 'serials', serials: [1] }])).toEqual([
      { kind: 'serials', serials: [1] },
    ])
  })

  it('exclusionLabel 展示范围与序列号条数', () => {
    expect(exclusionLabel({ kind: 'serials', serials: [1, 2] })).toBe('序列号 2 条')
    expect(exclusionLabel({ kind: 'value_range', param: 'VCC', lo: 1.2, hi: null }))
      .toBe('VCC ∈ [1.2, +∞]')
  })

  it('createLimitFailRule 校验当前参数，三种 side 文案固定', () => {
    expect(createLimitFailRule('', 'below')).toEqual({ error: '请先选择测试项' })
    expect(createLimitFailRule('VCC', 'below')).toEqual({
      rule: { kind: 'limit_fail', param: 'VCC', side: 'below' },
    })
    expect(exclusionLabel({ kind: 'limit_fail', param: 'VCC', side: 'below' }))
      .toBe('VCC < Min')
    expect(exclusionLabel({ kind: 'limit_fail', param: 'VCC', side: 'above' }))
      .toBe('VCC > Max')
    expect(exclusionLabel({ kind: 'limit_fail', param: 'VCC', side: 'any' }))
      .toBe('VCC 全部 Fail')
  })

  it('limit_fail 按参数+方向判重，方向不同不合并', () => {
    const base = [{ kind: 'limit_fail' as const, param: 'VCC', side: 'below' as const }]
    expect(appendExclusionRule(base, { kind: 'limit_fail', param: 'VCC', side: 'below' })).toBe(base)
    expect(appendExclusionRule(base, { kind: 'limit_fail', param: 'VCC', side: 'above' }))
      .toHaveLength(2)
  })

  it('limit_fail 请求体只保留 kind/param/side', () => {
    const rule: any = { kind: 'limit_fail', param: 'VCC', side: 'any', uiOnly: 'x' }
    expect(toRequestExclusions([rule])).toEqual([
      { kind: 'limit_fail', param: 'VCC', side: 'any' },
    ])
  })
})

describe('useSingleExclusions', () => {
  it('useSingleExclusions 文件切换清空，框选转当前参数范围', async () => {
    const fileId = ref<number | null>(1)
    const param = ref('KELVIN_VIN')
    const rules = ref<any[]>([])
    const { excludeSelection } = useSingleExclusions(fileId, param, rules)
    excludeSelection({ kind: 'value_range', lo: 1.0, hi: 2.0 })
    expect(rules.value).toEqual([
      { kind: 'value_range', param: 'KELVIN_VIN', lo: 1.0, hi: 2.0 },
    ])
    fileId.value = 2
    await nextTick()
    expect(rules.value).toEqual([])
  })

  /**
   * 空规则时换文件必须**保持原数组引用**：`useTabFileParams` 对 filters 做 deep watch，
   * 换成新的 `[]` 会被判定为「变了」并重拉参数列表，和用户随后点参数赛跑（T3
   * `chart-error-state.spec.ts` 的 detached DOM 就是这么来的）。非空才需要清成新的空数组。
   */
  it('文件切换时空规则保持同一引用，非空规则清成新的空数组', async () => {
    const fileId = ref<number | null>(1)
    const param = ref('KELVIN_VIN')
    const rules = ref<any[]>([])
    useSingleExclusions(fileId, param, rules)
    // `ref` 会把数组包成 reactive 代理，比较的基准取 rules.value 本身而不是原始数组字面量。
    const emptyRef = rules.value

    fileId.value = 2
    await nextTick()
    expect(rules.value).toBe(emptyRef)

    rules.value = [{ kind: 'serials' as const, serials: [1] }]
    const filledRef = rules.value
    fileId.value = 3
    await nextTick()
    expect(rules.value).toEqual([])
    expect(rules.value).not.toBe(filledRef)
  })
})

describe('useHistogram 早退分支', () => {
  /**
   * 早退分支（无文件 / 无参数）一直清 histError 与 excludedRowCount，但漏了
   * histErrorCode：参数列表被全排除清空后，规则再被清掉时直方图那一发走早退，
   * 旧的 `empty_exclusions` 机器码会让 `exclusion-exhausted` 空态在规则已清空后
   * 继续挂着（直到用户重新选中参数真正发一次请求）。这里钉住三者同进同退。
   */
  it('清空参数后的早退同时清 histErrorCode，排除空态不能外溢', async () => {
    setActivePinia(createPinia())
    const param = ref('KELVIN_VIN')
    const hist = useHistogram(() => 1, param, ref(false), ref('RDL'), ref(null), ref(null))
    post.mockRejectedValueOnce(Object.assign(new Error('empty'), {
      response: { data: { code: 'empty_exclusions', message: '排除后没有剩余数据' } },
    }))
    hist.loadHistogram()
    await vi.waitFor(() => expect(hist.histErrorCode.value).toBe('empty_exclusions'))

    param.value = ''
    await vi.waitFor(() => expect(hist.histErrorCode.value).toBeNull())
    expect(hist.histError.value).toBeNull()
    expect(hist.excludedRowCount.value).toBe(0)
  })
})
