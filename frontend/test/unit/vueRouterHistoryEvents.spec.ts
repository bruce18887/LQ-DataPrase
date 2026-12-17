/**
 * T2：vue-router 浏览器 history 事件注册的 Edge 最小化回弹回归门。
 *
 * vue-router 4.6.x 在 createWebHistory() 里注册 document 的 visibilitychange 监听，
 * 窗口最小化（visibilityState → hidden）时调用 history.replaceState 保存滚动位置；
 * Windows Edge 会把它当作页面激活，把刚最小化的窗口拉回前台（vuejs/router#2644）。
 * v5.7.2 已移除该监听（PR #2704），只保留 pagehide。
 *
 * 这里在 node 环境用最小 window/document 桩构造一次 history，按实际注册的事件断言，
 * 依赖回退到带 visibilitychange 监听的版本时直接红。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

function installBrowserStubs() {
  const docEvents: string[] = []
  const winEvents: string[] = []
  const history = {
    state: null as unknown,
    length: 1,
    replaceState: vi.fn(),
    pushState: vi.fn(),
  }
  vi.stubGlobal('document', {
    visibilityState: 'visible',
    querySelector: () => null,
    createElement: () => ({ innerHTML: '', content: { firstChild: null } }),
    addEventListener: (type: string) => { docEvents.push(type) },
    removeEventListener: () => {},
  })
  const location = { protocol: 'http:', host: 'localhost', pathname: '/', search: '', hash: '' }
  vi.stubGlobal('location', location)
  vi.stubGlobal('history', history)
  vi.stubGlobal('window', {
    history,
    location,
    scrollX: 0,
    scrollY: 0,
    addEventListener: (type: string) => { winEvents.push(type) },
    removeEventListener: () => {},
  })
  return { docEvents, winEvents, history }
}

describe('vue-router createWebHistory 事件监听', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  it('不注册 visibilitychange（避免 Edge 最小化时 replaceState 把窗口拉回前台）', async () => {
    const { docEvents, winEvents } = installBrowserStubs()
    vi.resetModules()
    const { createWebHistory } = await import('vue-router')

    createWebHistory('/')

    expect(docEvents).not.toContain('visibilitychange')
    expect(winEvents).toContain('pagehide')
    expect(winEvents).toContain('popstate')
  })
})
