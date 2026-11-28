export interface WeightSeries {
  name: string
  sourceIndex: number
  declaredLength: number
  decimals: number
  values: (number | null)[]
}
export interface WeightGroup {
  index: number
  name: string
  series: WeightSeries[]
  mean: WeightSeries
}
export interface WeightDoc {
  filename: string
  groups: WeightGroup[]
  seriesCount: number
  codeMax: number
}

export const WEIGHT_DEMO = `double VREF_TRIM[4] = {1.190911, 1.192523, 1.205730, 1.212400};
double VREF_TRIM[4] = {1.191200, 1.193100, 1.205800, 1.212600};
double IBIAS_TRIM[3] = {10.30453, 10.51200, 10.72426};
double DAC_GAIN[5] = {0.99820, 1.00110, 1.00480, 1.00230, 0.99970};`

export function parseWeight(text: string, filename = '粘贴演示'): WeightDoc {
  if (text.length > 2_000_000) throw new Error('文件超出可处理范围（上限 2,000,000 字符）')
  const re = /double\s+([A-Za-z_]\w*)\s*\[\s*(\d+)\s*\]\s*=\s*\{([^}]*)\}/g
  const matches = [...text.matchAll(re)]
  if (!matches.length) throw new Error('文件里没有找到 double 权重声明')
  if (matches.length > 2000) throw new Error('声明数超出可处理范围（上限 2,000 条）')
  const order: string[] = []
  const buckets = new Map<string, WeightSeries[]>()
  matches.forEach((m, i) => {
    const line = text.slice(0, m.index ?? 0).split('\n').length
    const declared = Number(m[2])
    if (declared > 1024) throw new Error(`第 ${line} 行 ${m[1]}：声明长度 ${declared}，上限 1,024`)
    const values: number[] = []
    let decimals = 0
    for (const raw of m[3].split(',')) {
      const token = raw.trim()
      if (!token) continue
      if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(token)) throw new Error(`第 ${line} 行有无法解析的数值「${token}」`)
      const value = Number(token)
      if (!Number.isFinite(value)) throw new Error(`第 ${line} 行有无法解析的数值「${token}」`)
      values.push(value)
      const mantissa = token.toLowerCase().split('e')[0]
      decimals = Math.max(decimals, mantissa.includes('.') ? mantissa.split('.')[1].length : 0)
    }
    if (values.length !== declared) throw new Error(`第 ${line} 行 ${m[1]}：声明长度 ${declared}，实际数值 ${values.length}`)
    const name = m[1]
    if (!buckets.has(name)) { buckets.set(name, []); order.push(name) }
    buckets.get(name)!.push({ name, sourceIndex: i + 1, declaredLength: declared, decimals, values })
  })
  const groups: WeightGroup[] = order.map((name, index) => {
    const original = buckets.get(name)!
    const series = original.length > 1
      ? original.map((s, i) => ({ ...s, name: `${name}_${i + 1}` }))
      : original
    const width = Math.max(0, ...series.map(s => s.values.length))
    const mean: WeightSeries = {
      name: `${name}_Avg`, sourceIndex: 0, declaredLength: width, decimals: 5,
      values: Array.from({ length: width }, (_, i) => {
        const pool = series.map(s => s.values[i]).filter((v): v is number => v != null)
        return pool.length ? pool.reduce((a, b) => a + b, 0) / pool.length : null
      }),
    }
    return { index, name, series, mean }
  })
  return {
    filename, groups, seriesCount: groups.reduce((n, g) => n + g.series.length, 0),
    codeMax: Math.max(0, ...groups.flatMap(g => g.series.map(s => s.values.length - 1))),
  }
}

export function formatWeight(value: number | null, decimals: number): string {
  if (value == null || !Number.isFinite(value)) return ''
  const fixed = value.toFixed(Math.min(5, Math.max(0, decimals)))
  return /^-0(\.0+)?$/.test(fixed) ? fixed.slice(1) : fixed
}
