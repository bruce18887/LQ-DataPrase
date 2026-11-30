import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AxiosError } from 'axios'

/**
 * Task UI-1（风险 F1）：`responseType: 'blob' / 'arraybuffer'` 的生命周期 403
 * 必须先解码错误体、再走状态跳转（T2 / node 档，零 DOM）。
 *
 * 后端 `apps/accounts/authentication.py:64` 对**任何**带 token 的请求都可能抛
 * `AccountExpired` / `PasswordChangeRequired`（403 + `{code,…}`），导出端点也不例外。
 * 但 axios 在 responseType 下把那份 JSON 读成 Blob/ArrayBuffer，`src/api/index.ts`
 * 的 `lifecycleForbiddenCode` 直接读 `error.response.data.code` 就永远取不到 →
 * 过期账号点导出不会被送回 `/login?reason=expired`，待改密账号也不会被送去强制页，
 * 用户只看到一条通用失败。
 *
 * 承重方式：断言**拦截器的出口**（store 方法 + 落点 URL），不是「promise 有 reject」。
 * `rejects.toBeDefined()` 那种写法在没修的时候也是绿的（任何错误都 reject），钉不住行为。
 *
 * mock 说明（node 环境无 localStorage/document，手法同 analysisAuthReset /
 * exportTimeoutWiring）：
 * - `../../src/stores/auth` 打桩 → 既避开 `clearSession()` 经
 *   `resetUserSettingsCaches()` 拖进整条 store 链，又把「调了哪个方法」变成可断言的 spy；
 * - `element-plus` 打桩 → 生命周期 403 的判据之一就是**不弹**通用 toast；
 * - `window.location` 打桩 → `redirectApp` 浏览器档写 `href`、Electron 档写 `hash`，
 *   node 下不桩会直接 ReferenceError。
 * factory 里引用的 spy 走 `vi.hoisted`（factory 被提到文件最顶，否则 TDZ）。
 */
const env = vi.hoisted(() => ({
  clearSession: vi.fn(),
  invalidateProfile: vi.fn(),
  toast: vi.fn(),
  /** 拦截器读的是 `auth.user?.password_change_required`，逐例翻。 */
  authUser: null as { password_change_required?: boolean } | null,
}))

vi.mock('../../src/stores/auth', () => ({
  useAuthStore: () => ({
    user: env.authUser,
    clearSession: env.clearSession,
    invalidateProfile: env.invalidateProfile,
  }),
}))
vi.mock('element-plus', () => ({
  ElMessage: { error: env.toast, success: vi.fn() },
}))

import api from '../../src/api'
import { describeExportError } from '../../src/pages/weight/composables/weightErrorText'

/** 响应拦截器的 rejected 处理器（axios 1.20 把它挂在 `handlers[0]` 上，
 *  `interceptors.response.rejected` 这个属性不存在）。 */
function rejectHandler() {
  const handler = api.interceptors.response.handlers?.[0]
  if (!handler?.rejected) throw new Error('响应拦截器未注册，本文件的断言全是空转')
  return handler.rejected
}

/** 造一个「请求失败」形状：config/response 齐全，但不带 `__CANCEL__`。 */
function httpError(
  status: number,
  data: unknown,
  opts: { url?: string; responseType?: string; silent?: boolean } = {},
) {
  return {
    isAxiosError: true,
    message: `Request failed with status code ${status}`,
    config: {
      method: 'get',
      url: opts.url ?? '/jobs/export_excel/',
      responseType: opts.responseType,
      silent: opts.silent,
    },
    response: { status, data },
  } as unknown as AxiosError
}

const utf8 = (text: string) => new TextEncoder().encode(text).buffer
const jsonBlob = (text: string) => new Blob([text], { type: 'application/json' })

/** 装最小 window 桩并把 location 交回调用方断言（`electron: true` 走 hash 分支）。 */
function stubLocation(opts: { electron?: boolean } = {}) {
  const location = {
    pathname: '/data',
    hash: opts.electron ? '#/dashboard' : '',
    href: '',
  }
  vi.stubGlobal('window', {
    location,
    ...(opts.electron ? { electronAPI: {} } : {}),
  })
  return location
}

beforeEach(() => {
  vi.clearAllMocks()
  env.authUser = null
  // 空存储 = 「没有 refresh_token」这个前提写死在测试里，而不是靠 safeStorage
  // 的 try/catch 吞掉 node 下的 ReferenceError（手法同 analysisAuthReset.spec.ts:30）。
  vi.stubGlobal('localStorage', {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  // 只还原下面 `vi.spyOn(console, 'warn')` 这类间谍；`vi.fn()` 造的 env 桩与
  // element-plus 模块桩不受影响，调用计数仍由上面的 clearAllMocks 管。
  vi.restoreAllMocks()
})

describe('生命周期 403 的二进制错误体解码', () => {
  it('arraybuffer 体：解出 account_expired → 清会话 + 跳 /login?reason=expired，且不弹通用 toast', async () => {
    const location = stubLocation()
    const err = httpError(403, utf8(JSON.stringify({ code: 'account_expired' })), {
      responseType: 'arraybuffer',
    })

    // 出口是解码后的对象：调用方（useAsyncData 的 code 抽取等）读得到同一份 data
    await expect(rejectHandler()(err)).rejects.toBe(err)
    expect((err.response as { data: unknown }).data).toEqual({ code: 'account_expired' })
    expect(env.clearSession).toHaveBeenCalledTimes(1)
    expect(location.href).toBe('/login?reason=expired')
    expect(env.toast).not.toHaveBeenCalled()
  })

  it('blob 体：解出 password_change_required → 失效内存 profile + 跳强制页，但保留会话', async () => {
    const location = stubLocation()
    const err = httpError(
      403,
      jsonBlob(JSON.stringify({ code: 'password_change_required', detail: '请先修改密码' })),
      { responseType: 'blob' },
    )

    await expect(rejectHandler()(err)).rejects.toBe(err)
    // 强制页还要这个 token 去 POST /auth/change-password/ → 绝不清会话
    expect(env.invalidateProfile).toHaveBeenCalledTimes(1)
    expect(env.clearSession).not.toHaveBeenCalled()
    expect(location.href).toBe('/force-password-change')
    expect(env.toast).not.toHaveBeenCalled()
  })

  it('blob 体（Electron 形态）：只改 hash 落强制页，不整页导航', async () => {
    const location = stubLocation({ electron: true })
    const err = httpError(403, jsonBlob(JSON.stringify({ code: 'password_change_required' })), {
      responseType: 'blob',
    })

    await expect(rejectHandler()(err)).rejects.toBe(err)
    expect(location.hash).toBe('#/force-password-change')
    expect(location.href).toBe('')
  })

  it('内存 profile 已带 flag 时不再置空（一批并发 403 后到时），但照样跳转', async () => {
    env.authUser = { password_change_required: true }
    const location = stubLocation()
    const err = httpError(403, jsonBlob(JSON.stringify({ code: 'password_change_required' })), {
      responseType: 'blob',
    })

    await expect(rejectHandler()(err)).rejects.toBe(err)
    expect(env.invalidateProfile).not.toHaveBeenCalled()
    expect(location.href).toBe('/force-password-change')
  })

  // --- 以下为护栏：本次改动只允许「先解码」，不许动既有次序 ---

  it('普通 JSON 403 account_expired（无 responseType）仍然路由（改动前就成立，防重构打偏）', async () => {
    const location = stubLocation()
    const err = httpError(403, { code: 'account_expired' })

    await expect(rejectHandler()(err)).rejects.toBe(err)
    expect(env.clearSession).toHaveBeenCalledTimes(1)
    expect(location.href).toBe('/login?reason=expired')
  })

  // ⚠ toast 断言的共享前提：`src/api/index.ts:24-25` 的模块级去重本文件不重置，各处断言的文案互不相同才没被压住 —— 将来若在 2s 窗口内加两例断言**同一句**文案，后一例会假红（到那时才需要重置）。
  it('非生命周期的 blob 403：解码后交回通用提示，文案取后端中文而不是英文状态行', async () => {
    stubLocation()
    const err = httpError(403, jsonBlob(JSON.stringify({ code: 'file_not_found' })), {
      responseType: 'blob',
      url: '/export/to_source/',
    })

    await expect(rejectHandler()(err)).rejects.toBe(err)
    expect(env.clearSession).not.toHaveBeenCalled()
    expect(env.invalidateProfile).not.toHaveBeenCalled()
    expect(env.toast).toHaveBeenCalledWith('文件不存在或已删除')
  })

  it('blob 体不是 JSON 时不抛，退回 err.message 提示', async () => {
    stubLocation()
    const err = httpError(503, new Blob(['<html>502</html>'], { type: 'text/html' }), {
      responseType: 'blob',
      url: '/jobs/1/download/',
    })

    await expect(rejectHandler()(err)).rejects.toBe(err)
    expect(env.toast).toHaveBeenCalledWith('Request failed with status code 503')
  })

  // --- 2026-11-30 spec 评审的两个钉（Finding 1 / Finding 2）。---

  it('非 JSON 的 blob 体不被换成字符串：weight 导出 lane 的 Blob 判型与中文兜底仍在', async () => {
    stubLocation()
    const blob = new Blob(['<html>500</html>'], { type: 'text/html' })
    const err = httpError(500, blob, { responseType: 'blob', url: '/weight/export/' })

    await expect(rejectHandler()(err)).rejects.toBe(err)
    // 承重的是可观察契约（回归形状即 weightErrorText.spec.ts 单独测不到的那半截）：
    // 拦截器跑完后 describeExportError 仍走 `instanceof Blob` 分支给中文兜底。
    // 写回若少了「解出对象才回写」这道闸，data 会被换成解码字符串 → 判型失效 →
    // 页面显示 `Request failed with status code 500`，而不是改前的「导出失败，请稍后重试」。
    await expect(describeExportError(err)).resolves.toBe('导出失败，请稍后重试')
    expect((err.response as { data: unknown }).data).toBe(blob)
  })

  it('blob.text() 被拒（磁盘后备体被驱逐）：交回原始错误继续未解码路径，不跳转不抛新错', async () => {
    const location = stubLocation()
    // 解码失败走的是开发者声道，不是用户声道 —— spy 掉并收进断言（顺带不让它刷测试输出）。
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const poison = new Blob([JSON.stringify({ code: 'account_expired' })], {
      type: 'application/json',
    })
    // Chrome 上磁盘后备 Blob 的临时文件被系统清掉时 text() 会 reject；node 无此形状，桩出来。
    poison.text = () => Promise.reject(new Error('blob temporary file evicted'))
    const err = httpError(403, poison, { responseType: 'blob', url: '/jobs/export_excel/' })

    // 修复前：await data.text() 抛在拒绝处理器里面 → 调用方拿到的是那个读体错误而不是
    // AxiosError → formatError 误诊「无法连接服务器，请检查网络」，生命周期判定一起丢。
    await expect(rejectHandler()(err)).rejects.toBe(err)
    expect(err.response).toBeDefined()
    expect((err.response as { data: unknown }).data).toBe(poison)
    // 解不出 code 就不是生命周期状态：不清会话、不导航，普通 403 按 message 提示。
    expect(env.clearSession).not.toHaveBeenCalled()
    expect(env.invalidateProfile).not.toHaveBeenCalled()
    expect(location.href).toBe('')
    expect(env.toast).toHaveBeenCalledWith('Request failed with status code 403')
    // 兜底必须**看得见**：静默交回未解码路径会让「磁盘后备体被驱逐 ⇒ 过期跳转被跳过」这类
    // 事故在日志里查无此事（UI-1 评审 Item 1）。
    expect(warn).toHaveBeenCalledWith('[api] 错误体解码失败，按未解码路径处理', '/jobs/export_excel/')
    expect(warn).toHaveBeenCalledTimes(1)
    // 用户声道单声源：这条兜底只补 console，不许再多弹一个 toast。
    expect(env.toast).toHaveBeenCalledTimes(1)
  })

  it('401 带 arraybuffer 体仍进刷新管线（无 refresh token → 直接登出），不被生命周期分支截走', async () => {
    const location = stubLocation()
    const err = httpError(401, utf8(JSON.stringify({ code: 'account_expired' })), {
      responseType: 'arraybuffer',
      url: '/analysis/histogram/',
    })

    await expect(rejectHandler()(err)).rejects.toBe(err)
    expect(location.href).toBe('/login')
    expect(env.clearSession).toHaveBeenCalledTimes(1)
    expect(env.toast).not.toHaveBeenCalled()
  })
})
