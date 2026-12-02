/**
 * T2：序列分布与直方图共用的标题 rich 分段（`composables/chartTitle.ts`）。
 *
 * 钉住的是「两图标题同构」这条根：直方图原有的 `{name|参数}  {unit|(单位)}  {limit|Limit [lsl, usl]}`
 * 已是既定输出，序列图接过来后必须**逐字**同形——文本模板、4 位小数、limit 徽标的双主题
 * 颜色/底色/padding/圆角都只有一份实现，改一处两图一起变。
 *
 * 四条最容易读漏的承重：
 * ① `lower=0` 是合法下限，不能被 `!lower` 判成缺失（真值守卫会吞掉 0，与 `!= null` 不同）；
 * ② 只有一侧限值缺失时**整块 limit 不画**（半截 `Limit [0.0000, ]` 会误导读者）；
 * ③ unit/limit 为空时占位段保留（`{unit|}` / `{limit|}`）：只维持「名称 / 单位 / 限值」
 *    三段布局，不参与位置纠错（没有「缺段会串行」的机制）；`{limit|}` 空段仍带淡色底块，
 *    这是与直方图逐字同构的既定外观，不做按段省略；
 * ④ dark/light 的 limit 颜色与底色必须成对，缺一档就是单主题白字/浅底不可读。
 */
import { describe, expect, it } from 'vitest'

import { buildLimitTitleOption, type LimitTitleArgs } from '../../src/pages/analysis/composables/chartTitle'

const BASE: LimitTitleArgs = {
  title: 'KELVIN_VIN',
  unit: 'ohm',
  lower: 0,
  upper: 2,
  isDark: false,
  textColor: '#333333',
  fontSizeBase: 14,
  fontSizeDense: 12,
}

function args(over: Partial<LimitTitleArgs> = {}): LimitTitleArgs {
  return { ...BASE, ...over }
}

describe('buildLimitTitleOption — 文本模板与直方图逐字同构', () => {
  it('参数名 + 单位 + Limit 三段按 `{name|}  {unit|}  {limit|}` 拼装', () => {
    const opt = buildLimitTitleOption(args())
    expect(opt.text).toBe('{name|KELVIN_VIN}  {unit|(ohm)}  {limit|Limit [0.0000, 2.0000]}')
  })

  it('lower=0 视为有效下限（不是缺失）', () => {
    const opt = buildLimitTitleOption(args({ lower: 0, upper: 2 }))
    expect(opt.text).toContain('Limit [0.0000, 2.0000]')
  })

  it('限值按 4 位小数格式化', () => {
    const opt = buildLimitTitleOption(args({ lower: 1.23456789, upper: 2.5 }))
    expect(opt.text).toContain('Limit [1.2346, 2.5000]')
  })

  it('unit 缺失时保留空占位段', () => {
    const opt = buildLimitTitleOption(args({ unit: '' }))
    expect(opt.text).toBe('{name|KELVIN_VIN}  {unit|}  {limit|Limit [0.0000, 2.0000]}')
  })

  it('unit 未传（undefined）与空串同形', () => {
    const opt = buildLimitTitleOption(args({ unit: undefined }))
    expect(opt.text).toBe('{name|KELVIN_VIN}  {unit|}  {limit|Limit [0.0000, 2.0000]}')
  })

  it('lower 为 null 时整块 limit 不画', () => {
    const opt = buildLimitTitleOption(args({ lower: null }))
    expect(opt.text).toBe('{name|KELVIN_VIN}  {unit|(ohm)}  {limit|}')
  })

  it('upper 为 null 时整块 limit 不画', () => {
    const opt = buildLimitTitleOption(args({ upper: null }))
    expect(opt.text).toBe('{name|KELVIN_VIN}  {unit|(ohm)}  {limit|}')
  })

  it('两侧都缺失时同样不画', () => {
    const opt = buildLimitTitleOption(args({ lower: null, upper: null }))
    expect(opt.text).toBe('{name|KELVIN_VIN}  {unit|(ohm)}  {limit|}')
  })
})

describe('buildLimitTitleOption — 版式与双主题', () => {
  it('居中、top 默认 6', () => {
    const opt = buildLimitTitleOption(args())
    expect(opt.left).toBe('center')
    expect(opt.top).toBe(6)
  })

  it('显式 top 覆盖默认值', () => {
    const opt = buildLimitTitleOption(args({ top: 4 }))
    expect(opt.top).toBe(4)
  })

  it('light：limit 用 #E65100 深橙 + #FFF3E0 浅底', () => {
    const limit = buildLimitTitleOption(args({ isDark: false })).textStyle.rich.limit
    expect(limit.color).toBe('#E65100')
    expect(limit.backgroundColor).toBe('#FFF3E0')
  })

  it('night：limit 用 #FFB74D 提亮 + 15% 半透明底', () => {
    const limit = buildLimitTitleOption(args({ isDark: true })).textStyle.rich.limit
    expect(limit.color).toBe('#FFB74D')
    expect(limit.backgroundColor).toBe('rgba(255, 183, 77, 0.15)')
  })

  it('limit 徽标 padding [2,6]、圆角 3、字重 600（沿用直方图）', () => {
    const limit = buildLimitTitleOption(args()).textStyle.rich.limit
    expect(limit.padding).toEqual([2, 6])
    expect(limit.borderRadius).toBe(3)
    expect(limit.fontWeight).toBe(600)
    expect(limit.fontSize).toBe(12)
  })

  it('name 段用基础字号 + 粗体，unit/limit 用密集字号（与直方图同源）', () => {
    const rich = buildLimitTitleOption(args({ fontSizeBase: 16, fontSizeDense: 11 })).textStyle.rich
    expect(rich.name.fontSize).toBe(16)
    expect(rich.name.fontWeight).toBe('bold')
    expect(rich.unit.fontSize).toBe(11)
    expect(rich.unit.fontWeight).toBe(500)
    expect(rich.limit.fontSize).toBe(11)
  })

  it('name 与 unit 取传入的 textColor（主题文字色，不写死）', () => {
    const rich = buildLimitTitleOption(args({ textColor: '#ABCDEF' })).textStyle.rich
    expect(rich.name.color).toBe('#ABCDEF')
    expect(rich.unit.color).toBe('#ABCDEF')
  })
})
