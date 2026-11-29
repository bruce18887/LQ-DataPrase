import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import { authApi } from '../api/auth'
import { useAnalysisStore } from './analysis'
import { useUserSettingsStore } from './userSettings'
import { resetChartMemoryCache } from '../composables/useChartMemory'
import { resetChartDockMemoryState } from '../pages/analysis/composables/useChartDock'
import { resetSubsetPanels } from '../pages/analysis/composables/useSubsetPanels'
import { resetSerialHighlight } from '../pages/analysis/composables/useSerialHighlight'
import { safeGetItem, safeSetItem, safeRemoveItem } from '../utils/safeStorage'
import { clearActivity, clearRemember, writeRemember } from '../utils/idle'
import type { User } from '../types'

/**
 * 账号级 /auth/settings/ 缓存的失效点（登录与登出各一次）。
 * - store.reset() 覆盖**所有**账号设置本身（四个 scalar + analysis_chart_* + 网格读的
 *   page_size/default_hidden_columns）——自 Task 6a 起由 stores/userSettings.ts 唯一持有，
 *   6b 起网格与 useChartMemory 也不再各自缓存，没有第二份设置可清。
 * - resetChartMemoryCache() 清的是 useChartMemory **自己的运行时态**（不是设置）：
 *   analysis_chart_memory 的三态 memoryEnabled、800ms 防抖窗口里待冲刷的 latest + timer、
 *   以及 loadChartMemory 的结果 memo loadPromise（useChartMemory.ts:38-42,152-160）。
 *   这三样 store 管不到，摘掉这次调用就给图表记忆留一个 SPA 内跨账号串值的窗口，故保留。
 * - resetChartDockMemoryState() 与本项无关：纯 localStorage 会话态，从不请求
 *   /auth/settings/（pages/analysis/composables/useChartDock.ts:337），保持原样。
 * - useAnalysisStore().reset() 清的是**分析页四个 tab 子 store**（文件/参数/筛选/
 *   排除规则）：排除面板文案承诺「换账号清空」，而规则住 tab store，不在
 *   userSettings 里；reset 的 docstring 本就写明「保留给清空会话类入口」，这里就是。
 */
function resetUserSettingsCaches(): void {
  useUserSettingsStore().reset()
  useAnalysisStore().reset()
  resetChartMemoryCache()
  resetChartDockMemoryState()
  resetSubsetPanels()
  resetSerialHighlight()
}

export const useAuthStore = defineStore('auth', () => {
  // safeGetItem 替代裸 localStorage.getItem：Electron 磁盘满/权限异常时不白屏
  const token = ref<string | null>(safeGetItem('access_token'))
  const refreshToken = ref<string | null>(safeGetItem('refresh_token'))
  const user = ref<User | null>(null)

  const isLoggedIn = computed(() => !!token.value)
  const isAdmin = computed(() => user.value?.role === 'administrator')

  async function login(username: string, password: string, remember = false) {
    resetUserSettingsCaches()
    const { data } = await authApi.login(username, password, remember)
    token.value = data.token
    refreshToken.value = data.refresh
    safeSetItem('access_token', data.token)
    safeSetItem('refresh_token', data.refresh)
    // 记住我标记要与令牌同批落盘：空闲门（utils/idle.ts）靠它决定豁免。
    // 登录请求本身经 axios 请求拦截器已刷新过活动时间戳，这里不重复写。
    writeRemember(remember)
    const { data: profile } = await authApi.getProfile()
    user.value = profile
  }

  /**
   * Replace both tokens at once. Used by the axios 401 interceptor
   * after a successful /auth/refresh/ call so the in-memory refs and
   * localStorage stay in sync without going through login() again.
   */
  function setTokens(accessToken: string, newRefreshToken: string) {
    token.value = accessToken
    refreshToken.value = newRefreshToken
    safeSetItem('access_token', accessToken)
    safeSetItem('refresh_token', newRefreshToken)
  }

  // Restore the in-memory profile after a hard refresh: the token persists in
  // localStorage (so isLoggedIn stays true), but `user` does not, which would
  // otherwise leave the UI showing the "用户" fallback and isAdmin=false.
  async function fetchProfile() {
    if (!token.value) return
    try {
      const { data: profile } = await authApi.getProfile()
      user.value = profile
    } catch (err) {
      // Token expired / invalid → drop the stale session.
      logout()
      throw err
    }
  }

  /**
   * 让内存里的 profile 失效，但**保留令牌**。
   *
   * 供 axios 拦截器的 403 `password_change_required` 分支调用：Electron 下
   * `redirectApp` 只改 hash 不重载页面，路由守卫看到上一个旧 profile（可能是在
   * 管理员打开 must-change 标记之前拿到的，没有 flag）就会把强制改密页弹回
   * `/dashboard`，业务请求持续 403 且不弹 toast，用户只能手动重载。
   *
   * `user=null` 后守卫会重新 `GET /auth/profile/`（后端 gate 的放行名单里有它，
   * 200 返回带 `password_change_required`），从而停在强制页。**不要**清 token：
   * 强制页还需要它去 POST `/auth/change-password/`。
   */
  function invalidateProfile() {
    user.value = null
  }

  /**
   * 仅清空会话（内存态 + localStorage），不发起 /auth/logout/ 请求。
   * 供 axios 401 拦截器的 forceLogout 使用：此前只清 localStorage 不清
   * store，导致 isLoggedIn 仍为 true，路由守卫把 /login 弹回 dashboard，
   * dashboard 的请求再次 401 → 无限跳转循环。
   */
  function clearSession() {
    token.value = null
    refreshToken.value = null
    user.value = null
    safeRemoveItem('access_token')
    safeRemoveItem('refresh_token')
    // 记住我与活动时间戳都是会话态：留着会让下一次登录被旧值误判
    // （记住我残留 = 空闲门被永久绕过；旧时间戳残留 = 登录后立刻被判空闲）。
    clearRemember()
    clearActivity()
    resetUserSettingsCaches()
  }

  function logout() {
    const access = token.value ?? undefined
    if (refreshToken.value) {
      authApi.logout(refreshToken.value, access).catch(() => {
        // silently ignore logout errors
      })
    }
    clearSession()
  }

  return {
    token, refreshToken, user, isLoggedIn, isAdmin,
    login, logout, clearSession, fetchProfile, setTokens, invalidateProfile,
  }
})
