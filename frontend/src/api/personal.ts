/**
 * `/api/v1/personal/` 客户端：本人活动/产物、产物下载、管理员跨用户只读视图与配额写入
 * （接口契约见 spec 2026-12-08 §4，视图在 `apps/personal/views.py`）。
 *
 * 四条口径：
 * - **参数一律原样透传**，本层不做钳制：`days` 超界由后端夹到 1–30，未知 `action`/`kind`
 *   换回 400 统一信封（静默改写会把「填错了」变成「什么都没有」，同 `api/audit.ts`）。
 * - **错误交给 axios 拦截器**（`api/index.ts`）：不吞、不二次加工；`silent` 只在调用方
 *   明确要自己组织文案时才加。
 * - **下载必须带 Authorization**：后端是 JWT 鉴权（localStorage），裸 URL 在新标签页里
 *   没有请求头 ⇒ `downloadArtifactUrl` 只用于「需要地址」的场景（如复制/外链配置），
 *   页面上的下载走 `downloadArtifact`（axios blob + 浏览器保存，与 `api/jobs.ts` 的
 *   `downloadJob` 同范式）。
 * - `usage` 可能为 null：用户名拼不出安全数据目录时后端**拒绝计算**而不是谎报 0
 *   （口径见 `apps/datafiles/storage_usage.py`），调用方必须把 null 读成「--」。
 */
import api from './index'
import type { FileUsage } from './datafiles'
import { downloadBlob, extractFilenameFromContentDisposition } from '../utils/download'

/** 活动行（`GET /personal/activity/` 的 `results[]`，后端只给 `values()` 里那七键）。 */
export interface ActivityRow {
  id: number
  /** 码表见 `pages/personal/constants.ACTION_LABELS`（唯一事实来源 models.ACTION_CHOICES） */
  action: string
  /** `file` / `batch` / `weight`（models.SUBJECT_TYPE_CHOICES） */
  subject_type: string
  /** 动作主体的展示名快照（文件删除后仍可读） */
  subject_name: string
  /** 只有文件类动作才有；文件删除后后端置 null，行保留「当时对谁做了什么」 */
  datafile_id: number | null
  /** YYYY-MM-DD（后端按本地日期分组） */
  day: string
  /** ISO 8601；视图对 None 有兜底（`auto_now_add` 实际上不会有） */
  created_at: string | null
}

/** 活动列表信封：超出上限（1000 行）只会截断，`truncated` 是唯一信号。 */
export interface ActivityPage {
  results: ActivityRow[]
  truncated: boolean
}

/** 产物行（`services.artifact_payload` 的返回，列表与筛选共用）。 */
export interface ArtifactRow {
  id: number
  /** 码表见 `pages/personal/constants.ARTIFACT_KIND_LABELS`（唯一事实来源 Artifact.KINDS） */
  kind: string
  display_name: string
  /** 登记值；文件已不在磁盘时后端置 null（行仍保留） */
  size_bytes: number | null
  /** 来源描述（哪个文件/批次/作业），空串 = 没填 */
  source_label: string
  /** ISO 8601；视图对 None 有兜底 */
  created_at: string | null
  /**
   * 磁盘上还在（后端 `os.path.isfile` 判定）。注意它是**列表侧**判据：真正的下载还会过
   * `MEDIA_ROOT/jobs/<owner>/` 围栏，围栏外的行这里可能是 true 而下载回 404 `result_missing`。
   */
  downloadable: boolean
}

/** 产物列表分页（count + 简单切片，不引入 DRF 分页器；page_size 后端钳 1–200）。 */
export interface ArtifactsPage {
  count: number
  page: number
  page_size: number
  results: ArtifactRow[]
}

/** 管理员跨用户摘要（`GET /personal/admin/users/<id>/summary/`）。 */
export interface AdminUserSummary {
  username: string
  display_name: string
  /** null = 用户名拼不出安全数据目录，后端拒绝计算（不是 0） */
  usage: FileUsage | null
  artifact_retention_days: number
  /** null = 不限；只读键，只有本文件的 `putAdminUserQuota` 能改 */
  storage_quota_bytes: number | null
}

export interface ActivityQuery {
  /** 七码之一；空串/缺省 = 不筛。未知码后端 400。 */
  action?: string
  /** 回看天数，后端钳 1–30（默认 30） */
  days?: number
}

export interface ArtifactsQuery {
  /** 从 1 起 */
  page?: number
  /** 后端钳 1–200（默认 50） */
  page_size?: number
  /** 十一码之一；空串/缺省 = 不筛。未知码后端 400。 */
  kind?: string
}

/** 本人活动时间线（`day DESC, created_at DESC`，上限 1000 行）。 */
export async function getMyActivity(params: ActivityQuery = {}): Promise<ActivityPage> {
  const { data } = await api.get<ActivityPage>('/personal/activity/', { params })
  return data
}

/** 本人产物列表（`created_at DESC, id DESC`）。 */
export async function getMyArtifacts(params: ArtifactsQuery = {}): Promise<ArtifactsPage> {
  const { data } = await api.get<ArtifactsPage>('/personal/artifacts/', { params })
  return data
}

/**
 * 产物下载地址（与 axios 实例同一 baseURL，Electron 下随 `setApiBaseURL` 变化）。
 *
 * ⚠ 该 URL **不带** Authorization 头，后端 JWT 鉴权 ⇒ 直接 `window.open`/`<a href>`
 * 会拿到 401。页面下载请用 `downloadArtifact`；本函数留给「需要把地址交给别处」的场景。
 */
export function downloadArtifactUrl(id: number): string {
  const base = (api.defaults.baseURL ?? '/api/v1').replace(/\/$/, '')
  return `${base}/personal/artifacts/${id}/download/`
}

/**
 * 下载产物并触发浏览器保存，返回落盘文件名。
 *
 * 与 `api/jobs.ts::downloadJob` 同范式：axios blob（带 Authorization）+ 解析
 * Content-Disposition（`utils/download`，中文名走 RFC 5987 分支）+ `downloadBlob`。
 * 超时给 10 分钟：产物可能是整批图表/Excel，30s 默认值会把大文件腰斩。
 * 失败（404 `result_missing` / 403）由调用方 catch 后 `formatError`；错误体是 Blob 时
 * 拦截器已解回 JSON 信封（`api/index.ts::normalizeErrorData`）。
 */
export async function downloadArtifact(id: number, fallbackName = ''): Promise<string> {
  const resp = await api.get(`/personal/artifacts/${id}/download/`, {
    responseType: 'blob',
    timeout: 10 * 60 * 1000,
  })
  const filename = extractFilenameFromContentDisposition(
    String(resp.headers?.['content-disposition'] ?? ''),
  ) || fallbackName || `artifact-${id}`
  downloadBlob(resp.data as Blob, filename)
  return filename
}

/** 管理员：目标用户的活动时间线（`user_management` 权限，非管理员 403）。 */
export async function getAdminUserActivity(
  userId: number,
  params: ActivityQuery = {},
): Promise<ActivityPage> {
  const { data } = await api.get<ActivityPage>(`/personal/admin/users/${userId}/activity/`, {
    params,
  })
  return data
}

/** 管理员：目标用户的产物列表。 */
export async function getAdminUserArtifacts(
  userId: number,
  params: ArtifactsQuery = {},
): Promise<ArtifactsPage> {
  const { data } = await api.get<ArtifactsPage>(`/personal/admin/users/${userId}/artifacts/`, {
    params,
  })
  return data
}

/** 管理员：目标用户的摘要（占用/保留期/配额；缺设置行时后端给默认值，不建行）。 */
export async function getAdminUserSummary(userId: number): Promise<AdminUserSummary> {
  const { data } = await api.get<AdminUserSummary>(`/personal/admin/users/${userId}/summary/`)
  return data
}

/**
 * 管理员：写目标用户的共享存储配额（`null` = 不限）。
 *
 * 只发这一个键：后端 `_valid_quota` 拒 bool/负数/nil 缺失，返回写回值。
 * 普通设置 PUT 里 `storage_quota_bytes` 是 read_only —— 改配额只有这一条通路。
 */
export async function putAdminUserQuota(
  userId: number,
  storageQuotaBytes: number | null,
): Promise<{ storage_quota_bytes: number | null }> {
  const { data } = await api.put<{ storage_quota_bytes: number | null }>(
    `/personal/admin/users/${userId}/quota/`,
    { storage_quota_bytes: storageQuotaBytes },
  )
  return data
}
