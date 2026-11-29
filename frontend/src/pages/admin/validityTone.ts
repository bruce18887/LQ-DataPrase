/**
 * 有效期紧迫度的唯一判据（spec 2026-11-28 §3.5）。
 *
 * 抽成纯函数不是为了少写三行：阈值（≤7 红、≤30 橙）原先只存在于
 * `ValidityCell.vue` 的 computed 里，没有任何用例钉住 —— 0/7 与 8/30/31 这几条
 * 边界一旦被「顺手优化」（把 `<=` 改成 `<`、把 30 挪成 29），界面只会安静地错色。
 * 判据留在 T2（vitest，`frontend/test/unit/validityTone.spec.ts`），组件只消费结果。
 *
 * `null` = 不限（管理员豁免或运维显式建的不限期账号）⇒ `'none'`：不表达紧迫度。
 * 负数（已过期）与 0 同档：后端 `lifecycle.days_remaining` 把两者都夹到 0，
 * 这里不再造第二种解释。
 */
export type ValidityTone = 'none' | 'danger' | 'warn' | 'normal'

export function validityTone(days: number | null): ValidityTone {
  if (days === null) return 'none'
  if (days <= 7) return 'danger'
  if (days <= 30) return 'warn'
  return 'normal'
}
