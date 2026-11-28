// frontend/test/unit/clipboardShared.spec.ts
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('element-plus', () => ({ ElMessage: { success: vi.fn(), error: vi.fn() } }))

import { ElMessage } from 'element-plus'
import {
  copyImageDataUrl,
  copyOptionName,
  copyText,
} from '../../src/utils/clipboard'

const PNG = 'data:image/png;base64,iVBORw0KGgo='

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('copyText', () => {
  it('Electron 桥存在时优先走原生剪贴板', async () => {
    const bridge = vi.fn().mockResolvedValue(true)
    const navigatorWrite = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('window', { electronAPI: { copyText: bridge } })
    vi.stubGlobal('navigator', { clipboard: { writeText: navigatorWrite } })

    await expect(copyText('文件名.csv')).resolves.toBe(true)
    expect(bridge).toHaveBeenCalledWith('文件名.csv')
    expect(navigatorWrite).not.toHaveBeenCalled()
  })

  it('Electron 桥失败时回退到 navigator.clipboard', async () => {
    const bridge = vi.fn().mockResolvedValue(false)
    const navigatorWrite = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('window', { electronAPI: { copyText: bridge } })
    vi.stubGlobal('navigator', { clipboard: { writeText: navigatorWrite } })

    await expect(copyText('P1')).resolves.toBe(true)
    expect(navigatorWrite).toHaveBeenCalledWith('P1')
  })
})

describe('copyImageDataUrl', () => {
  it('只接受 PNG data URL', async () => {
    await expect(copyImageDataUrl('data:text/plain;base64,QQ==')).resolves.toBe(false)
  })

  it('Electron 桥存在时写原生剪贴板', async () => {
    const bridge = vi.fn().mockResolvedValue(true)
    vi.stubGlobal('window', { electronAPI: { copyImageToClipboard: bridge } })

    await expect(copyImageDataUrl(PNG)).resolves.toBe(true)
    expect(bridge).toHaveBeenCalledWith(PNG)
  })

  it('浏览器走 ClipboardItem + navigator.clipboard.write', async () => {
    class FakeClipboardItem {
      constructor(public items: Record<string, Blob>) {}
    }
    const blob = new Blob(['x'], { type: 'image/png' })
    const write = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('ClipboardItem', FakeClipboardItem)
    vi.stubGlobal('navigator', { clipboard: { write } })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ blob: async () => blob }))

    await expect(copyImageDataUrl(PNG)).resolves.toBe(true)
    const item = write.mock.calls[0][0][0] as FakeClipboardItem
    expect(item).toBeInstanceOf(FakeClipboardItem)
    expect(item.items['image/png']).toBe(blob)
  })
})

describe('copyOptionName', () => {
  it('拦截浏览器右键菜单、复制去空白文本并提示', async () => {
    const write = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText: write } })
    const event = { preventDefault: vi.fn(), stopPropagation: vi.fn() }

    await expect(copyOptionName(event as any, '  P1  ', '参数名')).resolves.toBe(true)
    expect(event.preventDefault).toHaveBeenCalled()
    expect(event.stopPropagation).toHaveBeenCalled()
    expect(write).toHaveBeenCalledWith('P1')
    expect(ElMessage.success).toHaveBeenCalledWith('已复制参数名')
  })
})
