/**
 * 「查看数据」跳转的纯函数层（T2 承载，无 DOM 无网络）。
 *
 * 选区 → 目标芯片的选取规则（spec 2026-11-28 §6.2）：全部序列号可数值化时
 * 取数值最小，否则按字符串最小；空集合（或全是空串/NaN）= 无法定位 → null。
 * 深链字段是 DataManagement 读 query 的契约（Task 13）：
 * `/data?tab=view&fileId=…&serial=…&serialCol=…&param=…`，序列列未知时省略该键。
 */
import type { RouteLocationRaw } from 'vue-router'

export type Serial = number | string

/** 可定位的序列号：有限数或非空的文本标签。NaN/±Infinity/空串一律剔除，
 *  否则会拼出 `serial=NaN` 这类定位不到任何行的深链。 */
function isLocatable(v: Serial): boolean {
  if (typeof v === 'number') return Number.isFinite(v)
  const s = v.trim()
  if (s === '') return false
  // 文本形式的非有限数同样不可定位（"NaN"/"Infinity"/"-Infinity"）
  return !/^[+-]?(nan|infinity)$/i.test(s)
}

/** 可数值化的序列号 → number；空串/非有限数 → null（不参与数值比较）。 */
function asFiniteNumber(v: Serial): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  const s = v.trim()
  if (s === '') return null
  const n = Number(s)
  return Number.isFinite(n) ? n : null
}

/**
 * 选区里的「第一颗芯片」：先剔除不可定位的值（NaN/±Infinity/空串），
 * 剩余全部可数值化 → 数值最小；否则字符串最小。
 * 返回选区里的原值（不转类型，后端按列 dtype 归一），全非有限 → null。
 */
export function firstSerial(serials: readonly Serial[]): Serial | null {
  const valid = serials.filter(isLocatable)
  if (!valid.length) return null
  const nums = valid.map(asFiniteNumber)
  let best = 0
  if (nums.every((n) => n !== null)) {
    for (let i = 1; i < valid.length; i++) {
      if ((nums[i] as number) < (nums[best] as number)) best = i
    }
  } else {
    for (let i = 1; i < valid.length; i++) {
      if (String(valid[i]) < String(valid[best])) best = i
    }
  }
  return valid[best]
}

export interface ViewDataLocationInput {
  fileId: number
  param: string
  serial: Serial
  /** 序列列名；未知/空串 → 深链省略 serialCol 键 */
  serialCol?: string | null
}

/** 选区 → `/data` 查看标签深链（query 值一律字符串化，路由序列化不依赖数字型）。 */
export function buildViewDataLocation(input: ViewDataLocationInput): RouteLocationRaw {
  const query: Record<string, string> = {
    tab: 'view',
    fileId: String(input.fileId),
    serial: String(input.serial),
  }
  const col = input.serialCol?.trim()
  if (col) query.serialCol = col
  query.param = input.param
  return { path: '/data', query }
}
