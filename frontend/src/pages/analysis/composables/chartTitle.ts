/**
 * 图表标题的 rich 分段（ECharts title）。
 *
 * 直方图先有的输出形状，序列分布（原先走 `text + subtext`，副标题还塞了
 * `Pass: n · Fail: m`）接过来后两图同构——参数名、单位、规格限徽标共用这一份，
 * 改文本模板或徽标配色只改这里。ECharts 不认 CSS 变量（R7②），颜色只能由调用方
 * 从 `useEChartsTheme()` 取好再传（`isDark` 决定徽标的双主题取值）。
 *
 * 注意：顶层 `textStyle` **故意只放 `rich`**（为与直方图逐字同构）。字号与颜色只在
 * `rich.name.fontSize` / `rich.name.color` 上；探针请读这两处，**不要读顶层 textStyle**
 * ——它没有这些键，`getOption()` 读到的是 ECharts 补的默认值（fontSize 18、默认字色），
 * 与主题和九档字号都无关。
 */
export interface LimitTitleArgs {
  title: string
  unit?: string
  lower?: number | null
  upper?: number | null
  top?: number
  isDark: boolean
  textColor: string
  fontSizeBase: number
  fontSizeDense: number
}

/**
 * `{name|<title>}  {unit|(<unit>)}  {limit|Limit [lsl, usl]}`
 *
 * - 限值按 4 位小数（与直方图及 tooltip/统计卡同精度）；
 * - 判据是 `!= null` 而非真值：0 是合法下限（`!lower` 会把它判成缺失）；
 * - 只有一侧限值缺失时整块 limit 不画——半截 `Limit [0.0000, ]` 比不画更误导；
 * - 限值两侧都缺失时仍保留 `{limit|}` 空段（带淡色块）：这是与直方图逐字同构的既定外观，
 *   不做按段省略（加 omitEmptyLimit 会让两图在这一档分叉）；
 * - unit 为空时同样保留 `{unit|}` 空段：它只维持「名称 / 单位 / 限值」三段布局，
 *   不参与任何位置纠错（rich 段缺失并不会串行）。
 * - limit 配色沿用直方图既定值：night `#FFB74D` / 15% 半透明底，light `#E65100` / `#FFF3E0`。
 */
export function buildLimitTitleOption(args: LimitTitleArgs) {
  const unitStr = args.unit ? `(${args.unit})` : ''
  const limitStr = args.lower != null && args.upper != null
    ? `Limit [${args.lower.toFixed(4)}, ${args.upper.toFixed(4)}]`
    : ''
  return {
    text: `{name|${args.title}}  {unit|${unitStr}}  {limit|${limitStr}}`,
    left: 'center' as const,
    top: args.top ?? 6,
    textStyle: {
      rich: {
        name: { fontSize: args.fontSizeBase, fontWeight: 'bold', color: args.textColor },
        unit: { fontSize: args.fontSizeDense, color: args.textColor, fontWeight: 500 },
        limit: {
          fontSize: args.fontSizeDense,
          color: args.isDark ? '#FFB74D' : '#E65100',
          fontWeight: 600,
          backgroundColor: args.isDark ? 'rgba(255, 183, 77, 0.15)' : '#FFF3E0',
          padding: [2, 6],
          borderRadius: 3,
        },
      },
    },
  }
}
