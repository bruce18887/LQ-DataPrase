/**
 * 空闲登出的安装器（spec 2026-11-28 §3.7）。
 *
 * 判据不在本文件：`shouldIdleLogout` 在 `utils/idle.ts`，由 T2 钉住。
 * 这里只负责「每 30s 看一次」并把超时会话退回登录页：
 * - 只判**已登录**会话（未登录时 localStorage 里可能残留时间戳）；
 * - `remember=true` 由判据自己豁免；
 * - 登出沿用 `auth.logout()`：best-effort 打 `/auth/logout/`（吊销 refresh）
 *   再清会话，失败静默 —— 与用户手动退出同一条路。
 *
 * ⚠ 客户端行为门，不是安全边界（真正的边界是 access 30min + refresh 轮换）。
 */

import type { Router } from 'vue-router'

import { useAuthStore } from '../stores/auth'
import {
  getLastActivityAt,
  readIdleLimit,
  readRemember,
  shouldIdleLogout,
} from '../utils/idle'

/** 检查节奏：30s 一次，代价与「一次 setInterval + 两次 localStorage 读」同量级。 */
export const IDLE_CHECK_INTERVAL_MS = 30_000

/**
 * 当前时刻是否已因空闲应登出。
 *
 * 路由守卫的**启动判定**与定时器共用这一个函数：口径只有一份。
 * 守卫在 `fetchProfile` 之前调用，因此「关掉 2 小时再打开」读到的是
 * 持久化时间戳，而不是随后请求刷新出来的现在。
 */
export function idleExpiredNow(now: number = Date.now()): boolean {
  const auth = useAuthStore()
  if (!auth.isLoggedIn) return false
  return shouldIdleLogout(getLastActivityAt(), now, readRemember(), readIdleLimit())
}

/**
 * 安装空闲检查。返回卸载函数（测试/热更新用；生产由 main.ts 持有到页面关闭）。
 */
export function installIdleLogout(router: Router): () => void {
  const timer = setInterval(() => {
    if (!idleExpiredNow()) return
    const auth = useAuthStore()
    // 先清会话再跳转：守卫看到 isLoggedIn=false 才放行 /login，
    // 否则 `to.path === '/login' && isLoggedIn` 会把用户弹回 dashboard。
    auth.logout()
    void router.replace({ name: 'Login', query: { reason: 'idle' } })
  }, IDLE_CHECK_INTERVAL_MS)
  return () => clearInterval(timer)
}
