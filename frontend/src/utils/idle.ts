/**
 * 空闲登出判据（spec 2026-11-28 §3.7）。
 *
 * 这一层全是纯函数 + 安全存储读写，不依赖 Pinia / router：
 * - `shouldIdleLogout` 是唯一判据，单测在 `test/unit/idle.spec.ts`；
 * - 内存里的 `lastActivityAt` 与 localStorage 的 `ACTIVITY_KEY` 分工：
 *   内存实时（每个请求都更新），持久化最多 30s 写一次 —— 关掉浏览器再打开时
 *   靠持久化那份做启动判定；
 * - `REMEMBER_KEY` 是「记住我（30 天免登录）」的会话标记，由登录写入、
 *   `clearSession()` 清除。**记住我 = 空闲门豁免**，与令牌寿命无关。
 *
 * ⚠ 这是**客户端行为门**，不是安全边界：真正的令牌边界是 access 30 分钟 +
 * refresh 轮换/黑名单（spec §3.7 末段）。不做服务端 last-seen 表。
 */

import { safeGetItem, safeRemoveItem, safeSetItem } from './safeStorage'

/** 默认空闲上限：60 分钟。 */
export const IDLE_LIMIT_MS = 60 * 60 * 1000

export const REMEMBER_KEY = 'lqdpr_remember_session'
export const ACTIVITY_KEY = 'lqdpr_last_activity_at'

/**
 * 空闲上限的测试覆盖键（e2e 用 `page.clock` 快进时把 60 分钟缩到秒级）。
 * 注释写死「客户端行为门」：能被用户改掉的闸不能当安全边界。
 */
export const IDLE_LIMIT_KEY = 'lqdpr_idle_limit_ms'
export const IDLE_LIMIT_MIN_MS = 1_000
export const IDLE_LIMIT_MAX_MS = 24 * 60 * 60 * 1000

/** 持久化节流：每个请求都写 localStorage 在 1s 轮询页上是纯浪费。 */
const PERSIST_INTERVAL_MS = 30_000

/**
 * 是否该因空闲登出。
 *
 * - `remember=true` 恒 false（登录页承诺 30 天免登录）；
 * - `lastAt=null` / 非有限数 = 没有可比的时间戳，不判；
 * - 边界取 `>=`：整 60:00 即登出，59:59 不登出。
 * - 未来时间戳（系统时钟回拨）差值为负，自然不判。
 */
export function shouldIdleLogout(
  lastAt: number | null,
  now: number,
  remember: boolean,
  limit: number = IDLE_LIMIT_MS,
): boolean {
  if (remember) return false
  if (lastAt === null || !Number.isFinite(lastAt)) return false
  return now - lastAt >= limit
}

/**
 * 解析测试覆盖键。缺失 / 非正数 / 非数字一律回退默认值；
 * 合法值钳到 [1s, 24h]，防止「设成 1ms」把整个应用变成不可用。
 */
export function clampIdleLimit(raw: string | null | undefined): number {
  if (raw === null || raw === undefined || raw === '') return IDLE_LIMIT_MS
  const parsed = Number(raw)
  if (!Number.isFinite(parsed) || parsed <= 0) return IDLE_LIMIT_MS
  return Math.min(IDLE_LIMIT_MAX_MS, Math.max(IDLE_LIMIT_MIN_MS, parsed))
}

/** 当前生效的空闲上限（默认 60 分钟，e2e 可经 IDLE_LIMIT_KEY 缩短）。 */
export function readIdleLimit(): number {
  return clampIdleLimit(safeGetItem(IDLE_LIMIT_KEY))
}

export function readRemember(): boolean {
  return safeGetItem(REMEMBER_KEY) === '1'
}

export function writeRemember(remember: boolean): void {
  safeSetItem(REMEMBER_KEY, remember ? '1' : '0')
}

export function clearRemember(): void {
  safeRemoveItem(REMEMBER_KEY)
}

/** 持久化的最后活动时间；非法值按「无记录」返回 null。 */
export function readPersistedActivityAt(): number | null {
  const raw = safeGetItem(ACTIVITY_KEY)
  if (!raw) return null
  const parsed = Number(raw)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null
}

/**
 * 内存态的最后活动时间（模块级单例）。
 *
 * **惰性加载**而不是模块顶层读：本模块被 `api/index.ts` 引入，而
 * `api/auth.ts` 的单元测试会在 node 环境（无 localStorage）里 import 整条链路，
 * 顶层读会借 safeStorage 的 DEV warn 打一行噪音。首次 `getLastActivityAt()`
 * 发生在**任何请求之前**（路由守卫第一条），因此「关掉 2 小时再打开」的启动
 * 判定仍读得到上次持久化的时间戳，不会被后续请求提前刷新。
 */
let lastActivityAt: number | null = null
let loaded = false
let lastPersistedAt = 0

function ensureLoaded(): void {
  if (loaded) return
  loaded = true
  lastActivityAt = readPersistedActivityAt()
  lastPersistedAt = lastActivityAt ?? 0
}

export function getLastActivityAt(): number | null {
  ensureLoaded()
  return lastActivityAt
}

/**
 * 记录一次活动。axios 请求拦截器在每个请求上调用（含登录本身）。
 * 持久化节流 30s；`now` 可注入以便测试。
 */
export function touchActivity(now: number = Date.now()): void {
  ensureLoaded()
  lastActivityAt = now
  if (now - lastPersistedAt >= PERSIST_INTERVAL_MS || now < lastPersistedAt) {
    lastPersistedAt = now
    safeSetItem(ACTIVITY_KEY, String(now))
  }
}

/** 清会话时一并清掉活动时间戳与内存态，避免下一次登录被旧时间戳误判。 */
export function clearActivity(): void {
  loaded = true
  lastActivityAt = null
  lastPersistedAt = 0
  safeRemoveItem(ACTIVITY_KEY)
}
