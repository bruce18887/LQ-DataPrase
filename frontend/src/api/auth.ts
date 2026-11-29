import axios, { AxiosError, isAxiosError } from 'axios'
import api from './index'
import { safeGetItem } from '../utils/safeStorage'

/**
 * Refresh tokens are NOT routed through the shared `api` instance.
 *
 * The shared instance's response interceptor catches 401s and triggers a
 * refresh — if we went through it for the refresh call itself, a failed
 * refresh would recurse and never return. Using a bare axios.post with
 * the same baseURL keeps the refresh endpoint on the standard URL but
 * out of the interceptor's reach.
 *
 * The baseURL is read lazily (function, not top-level const) to avoid a
 * circular-import trap: `api/defaults` is populated by the body of
 * `api/index.ts`, which itself imports from this file.
 */
const getBaseURL = (): string => (api.defaults.baseURL ?? '/api/v1').replace(/\/$/, '')

export interface RefreshResponse {
  access: string
  /** Only present when SIMPLE_JWT.ROTATE_REFRESH_TOKENS=True. */
  refresh?: string
}

/** Stable error codes the LoginView returns. Keep in sync with
 * ``LOGIN_ERROR_CODES`` in ``apps/accounts/views.py``. */
export type LoginErrorCode =
  | 'missing_credentials'
  | 'user_not_found'
  | 'invalid_credentials'
  | 'account_disabled'
  | 'account_locked'
  /** 有效期已过（spec 2026-11-28 §3.4）：登录在发 token 前就被拒。 */
  | 'account_expired'

/** Error payload shape for the LoginView. */
export interface LoginErrorPayload {
  code: LoginErrorCode
  detail: string
  /** Wrong-password path: how many more attempts before lockout. */
  remaining_attempts?: number
  /** Locked path: minutes until the user can try again. */
  retry_after_minutes?: number
  /** Locked path: ISO 8601 timestamp. */
  locked_until?: string
  /** Missing-credentials path: which fields were absent. */
  missing_fields?: string[]
}

/** Categories that the LoginPage maps to distinct Chinese messages.
 * These are frontend-side only — they are NOT returned by the API. */
export type LoginFailureCategory =
  | LoginErrorCode
  | 'network_error'
  | 'timeout'
  | 'server_error'
  | 'unknown'

/** Parsed error info, ready for the LoginPage to display. */
export interface LoginErrorInfo {
  category: LoginFailureCategory
  /** User-facing message (already translated to Chinese). */
  message: string
  /** The raw API code, if any. */
  code?: LoginErrorCode
  /** Optional structured fields. */
  remaining_attempts?: number
  retry_after_minutes?: number
}

/** Pull a structured error description out of an arbitrary thrown value.
 * Used by the LoginPage to render a meaningful Chinese message even
 * when the server is down or the network times out. */
export function parseLoginError(err: unknown): LoginErrorInfo {
  if (isAxiosError(err)) {
    const ax = err as AxiosError<LoginErrorPayload>
    // No response = the request never reached the server, or never
    // got back. Distinguish "no response at all" (network down) from
    // "response took longer than the timeout".
    if (!ax.response) {
      if (ax.code === 'ECONNABORTED') {
        return {
          category: 'timeout',
          message: '服务器响应超时，请检查网络后重试',
        }
      }
      return {
        category: 'network_error',
        message: '无法连接服务器，请确认网络正常',
      }
    }
    const payload = ax.response.data
    if (payload && typeof payload === 'object' && 'code' in payload) {
      // Server returned a structured login error. Map to Chinese
      // user-facing message; fall back to server-supplied detail.
      const code = payload.code as LoginErrorCode
      return {
        category: code,
        code,
        message: translateLoginCode(code, payload.detail),
        remaining_attempts: payload.remaining_attempts,
        retry_after_minutes: payload.retry_after_minutes,
      }
    }
    // Response came back but isn't a structured login error — likely
    // a 5xx or proxy/CDN page.
    const status = ax.response.status
    if (status >= 500) {
      return {
        category: 'server_error',
        message: '服务器异常，请稍后重试',
      }
    }
    return {
      category: 'unknown',
      message: ax.message || '登录失败，请检查用户名和密码',
    }
  }
  return {
    category: 'unknown',
    message: '登录失败，请稍后重试',
  }
}

function translateLoginCode(code: LoginErrorCode, fallback: string): string {
  switch (code) {
    case 'missing_credentials':
      return fallback || '请填写用户名和密码'
    case 'user_not_found':
      return fallback || '用户名不存在，请确认后重试'
    case 'invalid_credentials':
      return fallback || '密码错误，请重试'
    case 'account_disabled':
      return fallback || '账号已被禁用，请联系管理员'
    case 'account_locked':
      return fallback || '登录失败次数过多，账号已被锁定'
    case 'account_expired':
      return fallback || '账号已过期，请联系管理员延长有效期'
  }
}

export const authApi = {
  login(username: string, password: string, remember = false) {
    return api.post('/auth/login/', { username, password, remember })
  },
  logout(refresh: string, access?: string) {
    // 显式带 access：store.logout() 紧接着会 clearSession()，而 axios 请求
    // 拦截器是异步执行的，靠 localStorage 取 token 时会读到已被清空的值。
    return api.post(
      '/auth/logout/',
      { refresh },
      access ? { headers: { Authorization: `Bearer ${access}` } } : undefined,
    )
  },
  /**
   * Exchange a refresh token for a new access token.
   * With ROTATE_REFRESH_TOKENS=True the response also contains a new
   * refresh token; the old one is blacklisted by the server.
   */
  refresh(refresh: string) {
    return axios.post<RefreshResponse>(
      `${getBaseURL()}/auth/refresh/`,
      { refresh },
      // 必须带超时：这条走裸 axios 是为了不再进 401 管线，但连带丢了实例的 30s 默认值。
      // 一次挂起会让 api/index.ts 的 refreshPromise 永不 settle ⇒ 之后每个 401 请求都
      // 卡在 await 上（表现为「界面还在转，但再也不发请求」）。
      { headers: { 'Content-Type': 'application/json' }, timeout: 10_000 }
    )
  },
  getProfile() {
    return api.get('/auth/profile/')
  },
  updateProfile(data: { display_name?: string; email?: string }) {
    return api.put('/auth/profile/', data)
  },
  /**
   * 上传头像（multipart `file`）→ `{avatar: 'data:image/jpeg;base64,…'}`。
   * 不手写 Content-Type：浏览器/axios 会带 boundary，手写 multipart/form-data
   * 少 boundary 时后端直接解不出文件（表现成 invalid_avatar）。
   */
  uploadAvatar(file: File) {
    const form = new FormData()
    form.append('file', file)
    return api.post<{ avatar: string }>('/auth/avatar/', form)
  },
  /** 移除头像 → `{avatar: null}`（幂等：没有头像也返回 200）。 */
  deleteAvatar() {
    return api.delete<{ avatar: null }>('/auth/avatar/')
  },
  changePassword(data: {
    old_password: string
    new_password: string
    confirm_password: string
  }, options?: { silent?: boolean }) {
    // silent：强制改密页把失败直接写进页面内联提示，避免「toast + 内联」两份同一句话。
    return api.post('/auth/change-password/', data, options)
  },
  getSettings() {
    return api.get('/auth/settings/')
  },
  updateSettings(data: Record<string, unknown>) {
    return api.put('/auth/settings/', data)
  },
  /**
   * 卸载期冲刷专用（pagehide）：XHR 在 unload 中会被浏览器取消，只有
   * fetch keepalive（≤64KB）能存活到发送完成。fire-and-forget，失败静默
   * （下一会话以服务端/本机各自的最后一致态为准）。
   */
  updateSettingsKeepalive(data: Record<string, unknown>): void {
    const base = (api.defaults.baseURL ?? '/api/v1').replace(/\/$/, '')
    // safeGetItem 内部 try/catch 已经护住「localStorage 这个全局压根不存在」
    // （非浏览器环境）与「磁盘满/权限异常抛 DOMException」两种，不必再套一层 typeof。
    const token = safeGetItem('access_token')
    try {
      void fetch(`${base}/auth/settings/`, {
        method: 'PUT',
        keepalive: true,
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(data),
      }).catch(() => {})
    } catch {
      /* 卸载期构造失败即放弃 */
    }
  },
}
