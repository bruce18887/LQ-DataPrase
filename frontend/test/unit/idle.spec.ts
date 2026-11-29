/**
 * T2：空闲登出的纯判据（spec 2026-11-28 §3.7）。
 *
 * 这一层只钉「是否该登出」的形状，不碰 Pinia / 定时器 / localStorage：
 * - 记住我会话**永不**被判空闲（30 天免登录的承诺在登录页上）；
 * - 没有活动时间戳（从没登录过 / 已被 clearSession 清掉）不判；
 * - 边界取 `>=`：整 60 分钟即登出，59:59 不登出。
 *
 * ⚠ 这是**客户端行为门**，不是安全边界：真正的令牌边界是 access 30 分钟 +
 * refresh 轮换/黑名单（spec §3.7 末段）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  ACTIVITY_KEY,
  IDLE_LIMIT_MS,
  IDLE_LIMIT_MAX_MS,
  IDLE_LIMIT_MIN_MS,
  IDLE_LIMIT_KEY,
  REMEMBER_KEY,
  clampIdleLimit,
  shouldIdleLogout,
} from '../../src/utils/idle'

const T0 = 1_700_000_000_000

describe('shouldIdleLogout：记住我与空时间戳豁免', () => {
  it('remember=true 恒 false（哪怕时间戳在两年前）', () => {
    expect(shouldIdleLogout(T0 - 2 * 365 * 24 * 3600_000, T0, true)).toBe(false)
    expect(shouldIdleLogout(T0 - IDLE_LIMIT_MS * 1000, T0, true, 1)).toBe(false)
  })

  it('lastAt=null 恒 false（没有登录记录可判）', () => {
    expect(shouldIdleLogout(null, T0, false)).toBe(false)
  })

  it('lastAt 非有限数按「无记录」处理', () => {
    expect(shouldIdleLogout(Number.NaN, T0, false)).toBe(false)
    expect(shouldIdleLogout(Number.POSITIVE_INFINITY, T0, false)).toBe(false)
  })
})

describe('shouldIdleLogout：默认 60 分钟边界', () => {
  it('59:59 未超时不登出', () => {
    expect(shouldIdleLogout(T0 - (IDLE_LIMIT_MS - 1000), T0, false)).toBe(false)
  })

  it('整 60:00 即登出（>= 语义）', () => {
    expect(shouldIdleLogout(T0 - IDLE_LIMIT_MS, T0, false)).toBe(true)
  })

  it('未来时间戳（时钟回拨）不判超时', () => {
    expect(shouldIdleLogout(T0 + 60_000, T0, false)).toBe(false)
  })
})

describe('shouldIdleLogout：自定义 limit', () => {
  it('自定义 limit 生效且仍是 >= 边界', () => {
    expect(shouldIdleLogout(T0 - 4_999, T0, false, 5_000)).toBe(false)
    expect(shouldIdleLogout(T0 - 5_000, T0, false, 5_000)).toBe(true)
  })
})

describe('clampIdleLimit：测试覆盖键的读取口径', () => {
  it('缺失/非法值回退默认 60 分钟', () => {
    expect(clampIdleLimit(null)).toBe(IDLE_LIMIT_MS)
    expect(clampIdleLimit('')).toBe(IDLE_LIMIT_MS)
    expect(clampIdleLimit('abc')).toBe(IDLE_LIMIT_MS)
    expect(clampIdleLimit('0')).toBe(IDLE_LIMIT_MS)
    expect(clampIdleLimit('-5')).toBe(IDLE_LIMIT_MS)
  })

  it('区间内原样返回', () => {
    expect(clampIdleLimit('2000')).toBe(2_000)
    expect(clampIdleLimit(String(IDLE_LIMIT_MS))).toBe(IDLE_LIMIT_MS)
  })

  it('越界钳到 [1s, 24h]', () => {
    expect(clampIdleLimit('1')).toBe(IDLE_LIMIT_MIN_MS)
    expect(clampIdleLimit(String(IDLE_LIMIT_MAX_MS + 1))).toBe(IDLE_LIMIT_MAX_MS)
  })
})

// ---------------------------------------------------------------------------
// 存储侧读写：readIdleLimit / remember 标记 / 活动时间戳的内存态与 30s 节流。
//
// 这里必须换成假 localStorage 并**重建模块实例**：`idle.ts` 的内存态
// （lastActivityAt / loaded / lastPersistedAt）是模块级单例，静态 import 的那份
// 会在测试之间共享 —— 不 resetModules 就测不出「30s 内不落盘」「clearActivity
// 之后重新开始节流窗口」这两条状态机行为。不依赖真实浏览器（node 环境无 DOM）。
// ---------------------------------------------------------------------------

function createFakeStorage() {
  const map = new Map<string, string>()
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, String(value))
    },
    removeItem: (key: string) => {
      map.delete(key)
    },
    clear: () => {
      map.clear()
    },
    key: (index: number) => Array.from(map.keys())[index] ?? null,
    get length() {
      return map.size
    },
  }
}

let storage: ReturnType<typeof createFakeStorage>

beforeEach(() => {
  storage = createFakeStorage()
  // safeStorage 读的是全局名 localStorage；node 环境本来没有它，这里注入假的。
  vi.stubGlobal('localStorage', storage)
  vi.resetModules()
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

/** 取一份全新的 idle 模块实例（模块级内存态归零）。 */
async function freshIdle() {
  vi.resetModules()
  return import('../../src/utils/idle')
}

describe('readIdleLimit / remember：localStorage 口径', () => {
  it('readIdleLimit 读覆盖键；缺失/非法值回退默认 60 分钟', async () => {
    const idle = await freshIdle()
    expect(idle.readIdleLimit()).toBe(IDLE_LIMIT_MS)

    storage.setItem(IDLE_LIMIT_KEY, '2000')
    expect(idle.readIdleLimit()).toBe(2_000)

    storage.setItem(IDLE_LIMIT_KEY, 'not-a-number')
    expect(idle.readIdleLimit()).toBe(IDLE_LIMIT_MS)

    storage.setItem(IDLE_LIMIT_KEY, '1')
    expect(idle.readIdleLimit()).toBe(IDLE_LIMIT_MIN_MS)
  })

  it('readRemember 只认 "1"；writeRemember 落盘、clearRemember 删除', async () => {
    const idle = await freshIdle()
    expect(idle.readRemember()).toBe(false)

    idle.writeRemember(true)
    expect(storage.getItem(REMEMBER_KEY)).toBe('1')
    expect(idle.readRemember()).toBe(true)

    idle.writeRemember(false)
    expect(storage.getItem(REMEMBER_KEY)).toBe('0')
    expect(idle.readRemember()).toBe(false)

    idle.writeRemember(true)
    idle.clearRemember()
    expect(storage.getItem(REMEMBER_KEY)).toBeNull()
    expect(idle.readRemember()).toBe(false)
  })
})

describe('touchActivity / clearActivity：内存实时 + 持久化 30s 节流', () => {
  const T0 = 1_700_000_000_000

  it('每个请求都更新内存时间，持久化最多 30s 一次', async () => {
    const idle = await freshIdle()
    idle.touchActivity(T0)
    expect(idle.getLastActivityAt()).toBe(T0)
    expect(storage.getItem(ACTIVITY_KEY)).toBe(String(T0))

    idle.touchActivity(T0 + 10_000)
    expect(idle.getLastActivityAt(), '内存态每个请求都实时更新').toBe(T0 + 10_000)
    expect(storage.getItem(ACTIVITY_KEY), '不足 30s 不写盘').toBe(String(T0))

    idle.touchActivity(T0 + 29_999)
    expect(storage.getItem(ACTIVITY_KEY), '29.999s 仍未到窗口').toBe(String(T0))

    idle.touchActivity(T0 + 30_000)
    expect(storage.getItem(ACTIVITY_KEY)).toBe(String(T0 + 30_000))
    expect(idle.getLastActivityAt()).toBe(T0 + 30_000)
  })

  it('时钟回拨（now < 上次落盘）强制刷新，不让旧时间戳永久停留', async () => {
    const idle = await freshIdle()
    idle.touchActivity(T0)
    idle.touchActivity(T0 - 60_000)
    expect(idle.getLastActivityAt()).toBe(T0 - 60_000)
    expect(storage.getItem(ACTIVITY_KEY)).toBe(String(T0 - 60_000))
  })

  it('首次读取从持久化时间戳懒加载（关掉再打开的启动判定）', async () => {
    storage.setItem(ACTIVITY_KEY, String(T0))
    const idle = await freshIdle()
    expect(idle.getLastActivityAt()).toBe(T0)
  })

  it('非法持久化值按「无记录」处理', async () => {
    storage.setItem(ACTIVITY_KEY, 'garbage')
    const idle = await freshIdle()
    expect(idle.getLastActivityAt()).toBeNull()
  })

  it('clearActivity 同时清内存与落盘，之后重新开始节流窗口', async () => {
    const idle = await freshIdle()
    idle.touchActivity(T0)
    idle.clearActivity()
    expect(idle.getLastActivityAt()).toBeNull()
    expect(storage.getItem(ACTIVITY_KEY)).toBeNull()

    // clear 后 lastPersistedAt 归零：下一次活动立刻落盘，不被旧窗口吞掉
    idle.touchActivity(T0 + 5_000)
    expect(idle.getLastActivityAt()).toBe(T0 + 5_000)
    expect(storage.getItem(ACTIVITY_KEY)).toBe(String(T0 + 5_000))
  })
})
