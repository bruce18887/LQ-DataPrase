/**
 * 默认渲染的 el-select-v2 选项没有自定义模板，直接用全局捕获阶段的 contextmenu
 * 复制选项文本。只处理**当前实例的 popper**（按 popper-class 认领），
 * 不改变任何选项 DOM 与视觉。
 */
import { onBeforeUnmount } from 'vue'

import { copyOptionName } from '../../../utils/clipboard'

export function usePopperOptionCopy(popperClass: string, kind = '名称') {
  let attached = false

  function onContextMenu(event: MouseEvent) {
    const target = event.target as HTMLElement | null
    const item = target?.closest?.('.el-select-dropdown__item') as HTMLElement | null
    if (!item) return
    if (!item.closest(`.el-popper.${popperClass}`)) return
    const text = item.textContent?.trim() ?? ''
    if (text) void copyOptionName(event, text, kind)
  }

  function sync(visible: boolean) {
    if (visible === attached) return
    attached = visible
    if (visible) document.addEventListener('contextmenu', onContextMenu, true)
    else document.removeEventListener('contextmenu', onContextMenu, true)
  }

  onBeforeUnmount(() => sync(false))

  return { sync, onContextMenu }
}
