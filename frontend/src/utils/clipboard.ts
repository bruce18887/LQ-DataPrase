/// <reference lib="dom" />
/**
 * 统一剪贴板：文本 + PNG 图片。
 *
 * Electron `file://` 形态不是安全上下文，`navigator.clipboard` 可能不存在，
 * 所以先走 preload 暴露的原生桥；浏览器/localhost 再走异步剪贴板 API，
 * 文本最后回退临时 textarea。图片没有 DOM 回退，失败由调用方提示改用「保存图片」。
 */
import { ElMessage } from 'element-plus'

const PNG_PREFIX = 'data:image/png;base64,'

function electronBridge() {
  return typeof window !== 'undefined' ? window.electronAPI : undefined
}

export async function copyText(text: string): Promise<boolean> {
  if (!text) return false
  const bridge = electronBridge()
  if (bridge?.copyText) {
    try {
      if (await bridge.copyText(text)) return true
    } catch {
      // 原生桥失败时继续走浏览器 API
    }
  }
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // 继续走 DOM 回退
  }
  return copyViaTextarea(text)
}

function copyViaTextarea(text: string): boolean {
  if (typeof document === 'undefined' || !document.body) return false
  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.setAttribute('readonly', '')
  textarea.style.position = 'fixed'
  textarea.style.opacity = '0'
  document.body.appendChild(textarea)
  textarea.select()
  try {
    return document.execCommand('copy')
  } catch {
    return false
  } finally {
    document.body.removeChild(textarea)
  }
}

export async function copyImageDataUrl(dataUrl: string): Promise<boolean> {
  if (!dataUrl.startsWith(PNG_PREFIX)) return false
  const bridge = electronBridge()
  if (bridge?.copyImageToClipboard) {
    try {
      if (await bridge.copyImageToClipboard(dataUrl)) return true
    } catch {
      // 原生桥失败时继续走浏览器 API
    }
  }
  try {
    if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) {
      return false
    }
    const blob = await (await fetch(dataUrl)).blob()
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
    return true
  } catch {
    return false
  }
}

/**
 * 下拉/芯片选项的右键复制：拦截浏览器菜单、去首尾空白、复制并提示。
 * 返回是否成功，便于 T2 直接 await；模板里不关心返回值。
 */
export async function copyOptionName(
  event: Pick<MouseEvent, 'preventDefault' | 'stopPropagation'>,
  text: string,
  kind = '名称',
): Promise<boolean> {
  event.preventDefault()
  event.stopPropagation()
  const value = text.trim()
  if (!value) return false
  const ok = await copyText(value)
  if (ok) ElMessage.success(`已复制${kind}`)
  else ElMessage.error('复制失败，请检查剪贴板权限')
  return ok
}
