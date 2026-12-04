/**
 * KDE 选条：按响应回带的 `kde_variant` 判定这条响应算的是哪条曲线。
 *
 * 为什么不能按当前开关直接选：后端为省单价一次只算一条曲线（`all` → 只有
 * `kde_curve`，`filtered` → 只有 `filtered_kde_curve`）。开关刚翻转、新响应
 * 未到时，旧结果里只有上一口径那条；按当前开关硬选会拿错口径的曲线顶替
 * （勾选方向曲线先消失再出现；取消方向继续画含异常值那条，随后才跳变）。
 *
 * 返回 null = 响应与当前开关口径不一致（或曲线不可用），调用方应隐藏 KDE
 * 曲线，等重发请求的响应到达。
 */
export function resolveKdeCurve(result: any, includeFail: boolean): any[] | null {
  if (!result) return null
  const wanted = includeFail ? 'all' : 'filtered'
  if (result.kde_variant != null && result.kde_variant !== wanted) return null
  // filtered 请求在没有异常值时后端回退算全量那条，界面照旧展示它（主峰口径不变）
  const curve = includeFail ? result.kde_curve : (result.filtered_kde_curve ?? result.kde_curve)
  return Array.isArray(curve) && curve.length > 1 ? curve : null
}
