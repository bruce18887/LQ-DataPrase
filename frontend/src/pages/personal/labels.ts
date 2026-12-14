/**
 * 个人中心标签的查表助手（活动动作 / 产物类型）。
 *
 * 标签表本身在 `./constants.ts`（与后端 choices 双向钉死的第二副本）；这里只负责
 * 「怎么查」——必须走 own-property，理由同 `utils/audit.ts::auditEventLabel`：
 * `TABLE['toString']` 会从原型上取到一个 Function，而 `??` 只挡 null/undefined，
 * 未登记的码（后端只留 warning、不拒写）撞上原型名时页面会把
 * `function toString(){…}` 当标签渲染出来。
 *
 * 未登记的码原样回退裸码而不是「未知」：取证场景里那个码本身就是信息，
 * 静默吞掉会让「后端加了新动作而前端没跟上」变得不可见。
 * 空码给占位符，避免渲染出一行没有动作名的历史。
 */

import { ACTION_LABELS, ARTIFACT_KIND_LABELS } from './constants'

export const PERSONAL_LABEL_PLACEHOLDER = '—'

export function actionLabel(code: string | null | undefined): string {
  if (!code) return PERSONAL_LABEL_PLACEHOLDER
  return Object.hasOwn(ACTION_LABELS, code) ? ACTION_LABELS[code] : code
}

export function artifactKindLabel(code: string | null | undefined): string {
  if (!code) return PERSONAL_LABEL_PLACEHOLDER
  return Object.hasOwn(ARTIFACT_KIND_LABELS, code) ? ARTIFACT_KIND_LABELS[code] : code
}
