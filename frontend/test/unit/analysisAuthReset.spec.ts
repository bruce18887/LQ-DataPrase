/**
 * 换账号必须清空分析 tab 状态（Task 8 修复轮，T2 / node）。
 *
 * 排除面板文案承诺「换账号清空」，但 `resetUserSettingsCaches()` 只清了设置与
 * 图表记忆，分析 tab 子 store（排除规则、仅失败测试项标记等）原样跨账号残留。
 * `useAnalysisStore().reset()` 的 docstring 本就写明「保留给清空会话类入口」，
 * 这里钉住它就是那个入口：clearSession 后单文件 tab 的排除规则与标记全部归零。
 *
 * mock 说明：node 环境无 localStorage/document，这里只需切断 `api` 模块的
 * import 期副作用链（axios 拦截器 / element-plus），并把 vue-router 的
 * useRoute/useRouter 打桩——useAnalysisStore().reset() 会顺带实例化多文件 tab
 * store，它在 setup 里 inject 路由（无组件上下文时只会告警）。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'

vi.mock('../../src/api', () => ({ default: { post: vi.fn() } }))
vi.mock('vue-router', () => ({
  useRoute: () => ({ query: {}, name: 'Analysis' }),
  useRouter: () => ({ replace: () => {} }),
}))

import { useAuthStore } from '../../src/stores/auth'
import { useSingleTabStore } from '../../src/stores/analysisTabs'

describe('换账号重置分析 tab 状态', () => {
  beforeEach(() => {
    // node 环境没有 localStorage：给 safeStorage 一个最小内存桩，别让 DEV 警告刷屏
    const memory = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => memory.get(k) ?? null,
      setItem: (k: string, v: string) => { memory.set(k, v) },
      removeItem: (k: string) => { memory.delete(k) },
    })
    setActivePinia(createPinia())
  })

  it('clearSession 清空单文件 tab 的排除规则与仅失败测试项标记', () => {
    const single = useSingleTabStore()
    single.exclusionRules = [{ kind: 'serials', serials: [1] }]
    single.siteOnlyItemFail = true
    expect(single.exclusionRules).toHaveLength(1)

    useAuthStore().clearSession()

    expect(single.exclusionRules).toEqual([])
    expect(single.siteOnlyItemFail).toBe(false)
  })
})
