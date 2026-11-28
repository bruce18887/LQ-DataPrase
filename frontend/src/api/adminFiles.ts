import api from './index'
import type { FileUsage } from './datafiles'

/**
 * 管理员跨用户只读面（`GET /api/v1/admin/files/users/`）的客户端。
 *
 * 唯一事实来源是 `apps/datafiles/views/admin_usage_views.py` 的返回 dict 与
 * `apps/accounts/permissions.py` 的 `FEATURE_PERMISSIONS['data_view_all']`
 * （只有 administrator）——字段改名而这里没跟上时页面渲染的是空白列而不是错误，
 * 所以形状由 T1 的 `test/backend/test_admin_files_api.py::AdminUserUsageListTests`
 * 逐键钉着（`ROW_FIELDS`），本层不做二次加工、也不吞错误：失败交给 axios 拦截器。
 *
 * `usage` 可能是 `null`：用户名拼不出安全的数据目录时后端**拒绝计算**而不是谎报 0
 * （口径见 storage_usage.py）。页面因此必须把 null 读成「--」。
 */
export interface AdminUserUsage {
  id: number
  username: string
  display_name: string
  role: string
  is_active: boolean
  usage: FileUsage | null
}

export interface AdminUserUsagePage {
  results: AdminUserUsage[]
}

/**
 * 单个用户的文件统计（`GET /api/v1/admin/files/stats/?owner_id=`）。
 *
 * 三个键与 `apps/datafiles/views/admin_file_stats_views.py` 的响应逐键一致，
 * 由 T1 的 `test/backend/test_admin_file_stats_api.py` 钉着：
 * - `file_count` **含隐藏文件**（与表格 list 的 `include_hidden: 1` 同口径）；
 * - `by_format` 只含非零键（`format_type` 分组），空用户是 `{}` —— 前端不得假设四个格式都在；
 * - 未知/已删用户 id 返回 200 + 全 0，**不能拿它当用户存在性判据**：只对 users 清单里
 *   的用户调这个接口（页面里的 ownerId 只能来自那个下拉，天然满足）。
 */
export interface AdminFileStats {
  file_count: number
  hidden_count: number
  by_format: Record<string, number>
}

export const adminFilesApi = {
  /** 只列启用账号、按 id 升序（后端钉的次序，前端不重排）。 */
  listUsers() {
    return api.get<AdminUserUsagePage>('/admin/files/users/')
  },
  getStats(ownerId: number) {
    return api.get<AdminFileStats>('/admin/files/stats/', { params: { owner_id: ownerId } })
  },
}
