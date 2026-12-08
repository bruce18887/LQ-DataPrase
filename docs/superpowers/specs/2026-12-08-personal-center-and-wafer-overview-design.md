# 个人中心（活动历史 / 产物下载 / 共享配额）与晶圆图全局缩略图 — 设计

日期：2026-12-08　分支：`feat/personal-center-wafer-mini`（本地）

## 0. 用户决策（2026-12-08 已拍板）

1. 晶圆图缩略图：**角落常驻 + 可拖动导航**（拖动缩略图上的视窗框移动主图缩放窗口，点窗外居中）。
2. 个人管理页面：**与管理员页合并复用**——增强现有「用户管理」页（管理员点用户可看其活动/产物/存储），另新增「个人中心」页复用同一套面板组件，普通用户只看自己。
3. 活动历史：**扩展到全部分析动作**，按「日期 + 动作 + 文件」去重（一天一条）。
4. 产物：**全部导出统一落盘登记**（现有作业类 + gage/buyoff/批次报告/权重/相关性等同步导出），可重复下载、不重新生成，展示文件大小。
5. 空间池：**硬配额共享**——上传数据与作业产物合计判定，管理员给每用户设上限，超限拒绝新上传/新产物。
6. 保留期：默认 **7 天**，用户可设 **1–30 天**；活动历史行与产物文件按同一天数清理。
7. 管理员跨用户权限：**查看 + 下载**他人产物。
8. 页面落点：**增强「用户管理」页 + 新增「个人中心」页复用组件**。

## 1. 架构总览

新增 Django app `apps/personal`：

```
apps/personal/
  __init__.py  apps.py  admin.py  urls.py
  models.py        FileActivity / Artifact
  migrations/0001_initial.py
  services.py      record_file_activity / persist_artifact / register_job_artifact / storage helpers
  quota.py         quota_exceeded_response（413 统一信封）
  views.py         本人三个读接口 + 下载 + 管理员四个跨用户接口
  pruning.py       按用户保留期清理（纯编排，供命令调用）
  management/commands/prune_personal.py
  management/commands/backfill_job_artifacts.py
```

- 产物落盘位置：`MEDIA_ROOT/jobs/<owner_id>/artifacts/<stamp>-<uuid>/<文件名>`。选它因为
  `storage_usage.py` 已把 `jobs/<owner_id>/` 全树计入 `jobs_bytes`，共享空间池口径零改动；
  且 `prune_jobs` 的形状闸只认 `<jobs_root>/<owner>/<jobpk>` 两级数字目录，不会误删 artifacts 子树。
- 所有记录/登记均 **best-effort**：写失败只 `logger.warning(exc_info=True)`，绝不阻断业务（与 `apps/accounts/audit.py` 同口径）。
- 配额是**软上限**（count→check 无事务锁），与现有 `_active_job_limit_error` 同语义。

## 2. 数据模型

### FileActivity

| 字段 | 类型 | 说明 |
|---|---|---|
| user | FK User, CASCADE | 归属 |
| action | CharField(16), choices | `view_data / analysis / wafer / spc / correlation / batch / weight` |
| subject_type | CharField(8), choices | `file / batch / weight` |
| subject_key | CharField(128) | `str(datafile_id)` / `batch:<批次名>` / `weight:<文件名>`；**不用 NULL 去重**（SQLite 唯一键不约束 NULL） |
| subject_name | CharField(255) | 动作发生时的文件名/批次名快照 |
| datafile | FK DataFile, null, SET_NULL | 文件类动作才有；删除文件后行仍可读 |
| day | DateField(db_index) | `timezone.localdate()` |
| created_at | DateTimeField(auto_now_add) | |

约束：`UniqueConstraint(user, day, action, subject_type, subject_key)`。
写作路径：`get_or_create` 命中后若 `subject_name` 变了则更新一次；`IntegrityError` 吞掉（并发去重）。
索引：`(user, day)` 供按日期分组查询。

### Artifact

| 字段 | 类型 | 说明 |
|---|---|---|
| owner | FK User, CASCADE | 归属 |
| kind | CharField(32), choices | 作业 5 类 + `gage_report / buyoff_report / batch_report_html / batch_report_excel / weight_export / correlation_export`；`sftp_download` **不**登记（产物已入库为数据文件） |
| display_name | CharField(255) | 下载名 |
| rel_path | CharField(512) | 相对 `MEDIA_ROOT`，唯一 |
| size_bytes | BigIntegerField | 登记时 `os.path.getsize`；文件丢失时列表显示 `--` |
| source_label | CharField(255), blank | 源文件/批次名快照（作业类在 `_write_back` 补查） |
| job | OneToOne(Job), null, CASCADE, related_name='artifact' | 作业类回链；行删除级联删产物行（文件由 prune_jobs 清） |
| created_at | DateTimeField(db_index) | |

### UserSetting 新字段

- `artifact_retention_days = IntegerField(default=7)`：序列化层钳 1–30。
- `storage_quota_bytes = BigIntegerField(null=True, default=None)`：null = 不限；**仅管理员**可写（普通用户 PUT 忽略该键）。

## 3. 活动挂钩点（服务端五处，全部共享入口）

| 动作 | 挂钩位置 | 备注 |
|---|---|---|
| analysis / wafer / spc / correlation | `_load_df_from_request`、`_load_files_from_request` 成功后按 DRF `view.action` 名映射（第一、二处） | 映射表 `ACTION_BY_VIEW_ACTION`（histogram…→analysis；wafer_map/wafer_map_multi/zonal_yield→wafer；spc_*→spc；file_correlation*→correlation）；未知 action 归 analysis |
| view_data | `DataBrowserView.get` 且 `file_id` 有效（第三处） | 分析页表格 tab 也走 `/browse/` ⇒ 同一文件可能出现 view_data + analysis 两条，属真实动作，不视为重复 |
| batch | `BatchReportViewSet.batch_yield_data`（`/batch-report/batch_yield_data/`）计算成功（200）后（第四处） | subject 为批次名；**这是批次活动的真实入口**：仪表板批次页签每选一批发一次。缺参（400）/ 批次不可用（404）都不记。`DataFileViewSet.list` 带 `batch_name` 的挂钩保留为备用面（前端从不传参，不产生数据） |
| weight | `weight` 解析端点（POST parse）成功后（第五处） | subject 为上传文件名；不落 DataFile |

五处挂钩全部 best-effort：`record_activity` 自己吞异常（并发撞唯一键的 `IntegrityError` 静默忽略，其余 warning + `exc_info`），记账失败最多丢一行活动，绝不阻断业务响应。

## 4. 产物登记与下载

- 统一入口 `persist_artifact(owner, kind, filename, content: bytes, source_label) -> Artifact | None`：
  1. 配额闸（见 §5）由调用方在**生成前**做一次（`quota_exceeded_response`）；
  2. 写 `.part` → `media_guard` → `os.replace` 发布（沿用 OPS-6 纪律，站点登记进 `test/backend/test_media_guard_sites.py` 账本）；
  3. `Artifact.objects.create`（rel_path 相对化）；
  4. 任一步失败：warning + 返回 None，调用方降级为直接流回内存响应（导出照常成功）。
- 同步导出接入点（7 处）：`apps/export/views.py`（保留的同步分支）、`apps/gage/views.py`、`apps/buyoff/views.py`、`apps/batch_report/views.py`（HTML 与 Excel 两处）、`apps/weight/views.py`、`apps/analysis/views/file_correlation_views.py`。
- 作业类：`executor._write_back` 成功分支调 `register_job_artifact(job, out_path)`；`source_label` 从 `job.params` 的 `file_id`/`file_ids` 查 DataFile 文件名（文件已删则留空）。
- 历史回填：`manage.py backfill_job_artifacts`（幂等：`job_id` 已存在则跳过；文件不在盘上跳过并计数）。
- 下载 `GET /api/v1/personal/artifacts/<id>/download/`：
  - 本人：owner 匹配；他人：需 `FeaturePermission('user_management')`（管理员），否则 404（不是 403，与作业下载同口径）。
  - 路径校验：`resolve_file_path(rel_path)` 规范化后必须位于 `MEDIA_ROOT/jobs/<owner_id>/` 前缀内（规范化 + `os.path.normcase` 包含判定；该前缀同时覆盖同步产物的 `artifacts/` 子树与作业类产物的 `jobs/<owner_id>/<job_pk>/` 目录），且文件存在，否则 404 `result_missing`。
- 列表 `GET /api/v1/personal/artifacts/?page=&page_size=`（本人）与 `/personal/admin/users/<id>/artifacts/`：
  返回 `{results: [{id, kind, kind_label由前端映射, display_name, size_bytes|null, source_label, created_at, downloadable}]}`，按 `created_at DESC` 分页（默认 50/页，上限 200）。`size_bytes` 为登记值；文件不存在时置 null（`downloadable=false`）。

## 5. 共享存储配额

- 判定 `is_over_quota(user) -> bool`：取 `UserSetting.storage_quota_bytes`；null ⇒ False；否则 `get_user_usage(user)['total_bytes'] >= quota`（30s TTL 缓存；写路径调用带 `fresh=True` 的探针以避免刚上传后立刻再传被缓存蒙过——**只在拒绝判定前刷新，不每次刷新**）。
- 拒绝信封：`error_response('storage_quota_exceeded', None, 413, used=..., quota=...)`；前端 `ERROR_CODE_MAP` 增加中文文案。
- 强制点（每处一行闸 + 一条 T1）：
  1. 单文件上传 `FileUploadView`；
  2. SFTP 批量下载提交 `JobSubmitView._submit_sftp`（在建 Job 行之前）；
  3. 合并文件 `CombineFilesView`；
  4. 批次导入 `BatchDirImportView`；
  5. 导出作业提交（`_submit_export` / `_submit_wafer_maps`）；
  6. 同步导出 7 处（§4 列表，生成前）。
- 管理员设置配额：`PUT /api/v1/personal/admin/users/<id>/quota/` body `{"storage_quota_bytes": int|None}`；`FeaturePermission('user_management')`；序列化校验非负。

## 6. 保留期与清理

- 有效保留天数：`effective = clamp(UserSetting.artifact_retention_days or 7, 1, 30)`；
  `prune_jobs` 的 `--days` 视为**全局上限**：`effective = min(effective, --days)`。
- `prune_jobs` 改动：选行判据从「行 age > --days」改为「行 age > 该 owner 的 effective」；行删除继续按 owner+pk 定位目录（原逻辑不动）；`Job.artifact` 级联删产物行。默认 `--days` 保持 7 不变（无参数时行为不变），**部署 timer 的 ExecStart 改为 `--days=30`**（用户设置才有 8–30 的空间）。
- 新命令 `prune_personal [--days=30]`：逐用户按 effective 保留期
  1) 删 `Artifact(job=null)` 超期行 + 其文件目录（父目录空则 rmdir；用 `media_guard`）；
  2) 删 `FileActivity.day < today - effective` 的行（整批 delete，不逐行）。
  输出汇总行：`用户 <username>：产物 <n> 条 / 活动 <m> 行`。
- 部署：`deploy/lqdp-prune-jobs.service` 的 ExecStart 改为 `--days=30` 并在其后追加一条 `prune_personal --days=30`（`ExecStartPost` 或第二个 `-` 前缀行），文档 `docs/reference/server-deployment.md` §4 同步。
- 桌面形态（Electron 无 systemd）：`GET /personal/activity|artifacts` 入口做惰性清理——进程内 `last_sweep` 标记，跨天首次调用时对**当前用户**执行一次相同清理（`pruning.prune_user(user)`），失败只 warning。

## 7. 前端页面

### 路由与入口
- `/me` → `PersonalCenterPage.vue`（requiresAuth，所有用户）；侧栏加「个人中心」（EP `Avatar` 图标），置于「系统设置」之前。
- 「用户管理」页每行操作区加「详情」（图标按钮，`View` 图标），打开 `UserPersonalDrawer.vue`（宽度约 900px，标签页：活动历史 / 作业产物 / 存储与配额）。

### 共用组件（本人页与管理员抽屉复用）
- `pages/personal/components/ActivityTimeline.vue`：props `{ userId: number | null }`（null = 本人）；按 `day` 分组渲染（日期头 + 动作标签 + 文件名）；动作筛选下拉；空态「暂无活动记录」。
- `pages/personal/components/ArtifactsTable.vue`：props `{ userId }`；列：时间 / 类型（标签映射）/ 名称 / 大小（`formatBytes`）/ 来源 / 操作（下载）；分页；`downloadable=false` 时按钮禁用并提示文件已过期清理。
- `pages/personal/components/StoragePanel.vue`：props `{ userId, isAdmin }`；展示 上传数据/作业产物/合计 三项与配额进度条（无限额显示「未设上限」）；本人可改保留期（1–30 slider+数字），管理员可改配额（`el-input-number` + MB/GB 单位，留空=不限）。
- `pages/personal/components/ProfileCard.vue`：头像/显示名/角色/有效期，按钮「编辑资料」（打开既有 `AccountDialog`）与「修改密码」（既有改密入口）。
- `pages/personal/constants.ts`：`ACTION_LABELS`、`ARTIFACT_KIND_LABELS`；与后端 choices 双向钉死（T2，仿 `frontend/test/unit/audit.spec.ts` 刮码范式）。

### API 客户端
- `api/personal.ts`：`getMyActivity(params)`、`getMyArtifacts(params)`、`downloadArtifactUrl(id)`、`getAdminUserActivity(userId, params)`、`getAdminUserArtifacts(userId, params)`、`getAdminUserSummary(userId)`、`putAdminUserQuota(userId, bytes|null)`。
- `api/index.ts` 无需改动（沿用统一 axios 实例）；`utils/error.ts` 增 `storage_quota_exceeded`。

### 用户管理页改造（<600 行约束）
- `UserManagement.vue` 只加一颗「详情」按钮与抽屉挂载；`UserPersonalDrawer.vue` 独立文件；配额编辑在 `StoragePanel.vue`。

## 8. 晶圆图全局缩略图

- 新组件 `pages/analysis/components/WaferOverviewMiniMap.vue`：
  - props：`{ data, colorBy, isDark?通过 useEChartsTheme, window: WaferZoomWindow }` + `@navigate(window)`。
  - 独立小 ECharts（`useChart`），`buildWaferOption` 复用（diePx 固定 2、无标签、删 toolbox/dataZoom/title/legend）；建议加 `large: true` 降开销（实现处按实测决定，e2e 断言点不变）。
  - 叠加视窗框：`graphic` 矩形，坐标由纯函数 `rectFromWindow(win, grid)` 计算（百分比→缩略图 grid 像素）。
  - 交互：pointerdown/pointermove/pointerup 换算为窗口平移，纯函数 `windowFromDrag(win, dragDeltaPct)`（含 0–100 夹紧）；窗口外单击 `centerWindowOn(pctX, pctY, win)` 居中。`@navigate` 由面板 `dispatchAction` 给主图双轴 dataZoom。
- 集成 `WaferMapPanel.vue`：卡片内主图容器下方/角上加 `<WaferOverviewMiniMap :window="zoomWindow" @navigate="onMiniNavigate">`；`onDataZoom` 已有 `zoomWindow` 状态直接下行；`onMiniNavigate` 调主图 `dispatchAction({type:'dataZoom', dataZoomId:'wafer-zoom-x'|'y', start, end})`（两轴各一发，start/end 保持窗口跨度的百分比按轴换算）。
- 多图模式（WaferMultiMapSection）不加速略图。
- 双主题：颜色取 `useEChartsTheme().colors`；缩略图 DOM 边框/底走 CSS token。
- 缩略图不进主图导出（独立 canvas，`getDataURL` 天然不含）。

## 9. 测试策略（先选层）

- T1（`test/backend/test_personal_*.py` 或 `apps/personal/tests*.py`）：
  - 模型：唯一键去重同日重复调用只一行；subject_name 更新；文件删除 SET_NULL 后行保留。
  - 活动挂钩：分析端点一次调用产生一条；`/browse/` 产生 view_data；批次 list 带 batch_name 产生 batch；映射表覆盖七动作。
  - 产物：同步导出产生 Artifact + 文件存在 + size 正确；`persist_artifact` 写失败不破坏响应（mock OSError）。
  - 作业完成登记 + `backfill_job_artifacts` 幂等。
  - 下载：本人 200；他人 404；管理员 200；路径越界 404。
  - 配额：over-quota 时六强制点各回 413 + `storage_quota_exceeded`；管理员 PUT 配额生效，普通用户 PUT 设置被忽略。
  - 清理：per-user 7 天默认；设置 30 天时保留；`--days` 上限生效；`prune_personal` 只删超期行与同步产物，不碰作业类目录。
- T2（`frontend/test/unit/`）：标签表与后端 choices 双向钉死；`rectFromWindow` / `windowFromDrag` / `centerWindowOn` 边界；日期分组；`formatBytes` 复用既有实现（先 grep 是否已有）。
- T3（`frontend/e2e/`）：
  - `analysis/wafer-overview-mini.spec.ts`：加载晶圆图 → 缩略图可见；dispatch 缩放 → 视窗框变化；拖动缩略图 → 主图 dataZoom 窗口变化（读 `getOption().dataZoom`）；暗亮双主题。
  - `personal/personal-center.spec.ts`：访问分析页产生活动 → `/me` 显示当日活动行；导出一次 gage/Excel 后产物列表出现且下载返回 200（`page.waitForEvent('download')`）。
  - `admin/user-personal-drawer.spec.ts`：管理员打开用户详情 → 三个面板渲染，配额保存回读。
- 门禁：批次收口 `npm run test:e2e:affected`（路由/stores 命中全局清单 ⇒ 预计全量档）；合并前 `node scripts/e2e_pool.mjs --slots=3`（本机内存口径）+ 后端全套。

## 10. 边界与风险

- `/browse/` 同时服务查看数据与分析表格 ⇒ 活动出现 view_data+analysis 双条，已注明为真实动作。
- 配额为软上限；并发提交可能短暂超出，下一次收敛（同作业队列）。
- 同步导出落盘使盘占用约翻倍（原为一次性流），这是「可重复下载」的直接代价；由保留期回收。
- `jobs/<owner>/artifacts/` 不进 `prune_jobs` 的形状闸 ⇒ 谁写谁清（`prune_personal`）；两者清理的是不相交子树。
- 历史作业产物在 `backfill_job_artifacts` 跑之前不出现在个人产物页。
- 活动/产物接口均为本人或管理员；普通用户之间互不可见。
- 600 行约束：`UserManagement.vue` 只加按钮+抽屉挂载；新组件全部独立文件；`services.py` 若超限按职责拆 `services.py`（记录）+ `artifacts.py`（产物）+ `quota.py`。

## 11. 不在本批

- SFTP 取回数据文件的保留策略（另一次拍板，见 feature-gap-review §4.4-3）。
- 活动历史的文件深链跳转（分析页预设 file_id 参数）——列表先只展示名称。
- 产物按类型/日期区间的复杂检索（先分页 + 类型筛选）。
- 配额超限的告警通知（邮件/横幅），先只做拒绝与进度展示。
