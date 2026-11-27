/**
 * 登录欢迎语的纯函数层。
 *
 * 时段固定为五档（与产品口径 2026-11-28 一致）；同一时段内按「日期」轮换文案，
 * 因此同一天多次登录看到的是同一句，第二天才换。不要在组件里再写一份时段判断。
 */
export type GreetingPeriod = 'morning' | 'noon' | 'afternoon' | 'evening' | 'lateNight'

const SALUTATIONS: Record<GreetingPeriod, string> = {
  morning: '早上好',
  noon: '中午好',
  afternoon: '下午好',
  evening: '晚上好',
  lateNight: '夜深了',
}

const MESSAGES: Record<GreetingPeriod, string[]> = {
  morning: [
    '新的一天，愿你今天测得的每一片都稳稳落在规格内。',
    '早上好，今天也一起把数据看明白。',
    '清晨的第一杯茶，配一份清晰的数据。',
  ],
  noon: [
    '中午好，记得休息一下，数据不会跑。',
    '忙了一上午，先吃口饭再看图。',
    '午间的阳光和稳定的良率都很重要。',
  ],
  afternoon: [
    '下午好，保持节奏，慢慢来比较快。',
    '下午时段，愿所有曲线都听话。',
    '累了就伸个懒腰，数据这边我看着。',
  ],
  evening: [
    '晚上好，今天辛苦了，剩下的交给图表。',
    '夜色渐深，愿你收工时心情轻松。',
    '晚上好，愿今天的数据都有个好结论。',
  ],
  lateNight: [
    '夜深了，注意休息，明天再看也不迟。',
    '这么晚还在，记得给自己留点睡眠。',
    '深夜的坚持很珍贵，但身体更重要。',
  ],
}

export function greetingPeriod(now: Date): GreetingPeriod {
  const hour = now.getHours()
  if (hour >= 5 && hour < 11) return 'morning'
  if (hour >= 11 && hour < 13) return 'noon'
  if (hour >= 13 && hour < 18) return 'afternoon'
  if (hour >= 18 && hour < 23) return 'evening'
  return 'lateNight'
}

/** 本地日期的「年内第几天」，用 UTC 计算避免夏令时把两个日期压成同一天。 */
function dayOfYear(now: Date): number {
  const start = Date.UTC(now.getFullYear(), 0, 1)
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())
  return Math.floor((today - start) / 86_400_000)
}

export interface Greeting {
  period: GreetingPeriod
  salutation: string
  message: string
}

export function greetingFor(now: Date): Greeting {
  const period = greetingPeriod(now)
  const list = MESSAGES[period]
  const message = list[dayOfYear(now) % list.length]
  return { period, salutation: SALUTATIONS[period], message }
}
