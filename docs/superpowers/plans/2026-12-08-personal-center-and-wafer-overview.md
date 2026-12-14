# 个人中心与晶圆图缩略图实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 新增「个人中心」（活动历史+产物重复下载+上传/产物共享存储配额）并在用户管理页复用同一套面板；晶圆图单图加角落常驻可拖动缩略图。

**Architecture:** 新 Django app `apps/personal`（FileActivity/Artifact 两模型 + 服务 + 清洗命令）；产物统一落 `MEDIA_ROOT/jobs/<owner_id>/artifacts/…`；活动在服务端共享加载入口挂钩；前端新增 `/me` 页与共用面板组件，用户管理页加详情抽屉；缩略图为独立 ECharts 小实例 + graphic 视窗框。

**Tech Stack:** Django 6 + DRF、Vue3 + Element Plus + ECharts（canvas）、vitest（T2）、Playwright（T3）、Django TestCase（T1）。

**Spec:** `docs/superpowers/specs/2026-12-08-personal-center-and-wafer-overview-design.md`

## Global Constraints

- 单文件（.py/.ts/.vue 整文件）≤600 行；`.vue` 数整个 SFC。测试文件也在约束内。
- 前端改动必须维护 dark+light 双主题；颜色只认 CSS token / `useEChartsTheme`。
- 记录类写入一律 best-effort：`try/except` + `logger.warning(exc_info=True)`，不阻断业务。
- 新增/修改功能必须有测试；先选层（T1 后端契约 / T2 前端纯函数 / T3 浏览器）。
- 提交信息用 `feat:/fix:/test:/docs:` 前缀；不 push；分支 `feat/personal-center-wafer-mini`。
- 错误码只走 `apps/common/errors.py:error_response()`；新码 `storage_quota_exceeded` 同步进 `frontend/src/utils/error.ts` 的 `ERROR_CODE_MAP`。
- 产物写盘必须 `.part` + `media_guard` + `os.replace`，并同步 `test/backend/test_media_guard_sites.py` 站点账本。
- 运行后端测试的命令：`python manage.py test <label>`；前端 T2：`cd frontend && npx vitest run <file>`。

## 共享接口契约（后续任务引用）

`apps/personal/services.py` 导出：
- `ACTION_BY_VIEW_ACTION: dict[str, str]`（DRF action 名 → 活动码）
- `record_request_activity(request, datafile)`（best-effort，内部解析 view.action）
- `record_activity(user, action, *, subject_type, subject_key, subject_name, datafile=None)`（best-effort 核心）
- `persist_artifact(owner, kind, filename, content: bytes, source_label='') -> Artifact | None`
- `register_job_artifact(job, out_path) -> Artifact | None`
- `artifact_payload(artifact) -> dict`（`{id, kind, display_name, size_bytes|null, source_label, created_at, downloadable}`）
- `artifacts_root(owner_id) -> str`（绝对路径 `MEDIA_ROOT/jobs/<id>/artifacts`）

`apps/personal/quota.py`：`quota_exceeded_response(user) -> Response | None`（413 信封，含 `used`/`quota`）。
`apps/personal/pruning.py`：`effective_retention_days(user, cap_days) -> int`；`prune_user(user, cap_days) -> dict`；`prune_all(cap_days) -> list[dict]`。
模型 `apps/personal/models.py`：`FileActivity`、`Artifact`（字段见 spec §2；`Artifact.KINDS` 常量是唯一词表，T2 钉前端标签表）。
`apps/personal/views.py` 路由（挂在 `config/urls.py` 的 `/api/v1/personal/` 前缀下，由 `apps/personal/urls.py` 提供）：
- `GET personal/activity/`（本人；参数 `action` 可选、`days` 默认 30）
- `GET personal/artifacts/`（本人；`page`/`page_size`；`kind` 可选）
- `GET personal/artifacts/<id>/download/`
- `GET personal/admin/users/<id>/activity|artifacts|summary/`、`PUT personal/admin/users/<id>/quota/`（`FeaturePermission('user_management')`）

前端：`api/personal.ts`、`pages/personal/constants.ts`（`ACTION_LABELS`/`ARTIFACT_KIND_LABELS`）、
`pages/personal/components/{ActivityTimeline,ArtifactsTable,StoragePanel,ProfileCard}.vue`、
`pages/personal/PersonalCenterPage.vue`、`pages/admin/components/UserPersonalDrawer.vue`、
`pages/analysis/components/WaferOverviewMiniMap.vue`、`pages/analysis/composables/wafer-overview.ts`
（`rectFromWindow` / `windowFromDrag` / `centerWindowOn`）。

---

### Task 1: personal app 骨架 + 模型 + UserSetting 字段

**Files:**
- Create: `apps/personal/__init__.py`、`apps.py`、`models.py`、`migrations/0001_initial.py`（生成）、`admin.py`、`urls.py`（空路由占位）、`tests_models.py`
- Modify: `apps/accounts/models.py`（UserSetting 两字段）、`apps/accounts/serializers.py`（`artifact_retention_days` 可写 + 钳位校验；`storage_quota_bytes` 只读）、`apps/accounts/migrations/`（生成）
- Modify: `config/settings/base.py` 的 `INSTALLED_APPS` 加 `apps.personal`

**Interfaces:** 产出 `FileActivity`、`Artifact`（字段与约束见 spec §2）；`UserSetting.artifact_retention_days`（default 7）、`storage_quota_bytes`（null）。

- [ ] Step 1: 写失败测试 `apps/personal/tests_models.py::ActivityDedupeTests.test_same_day_same_action_same_file_is_one_row`（两次 `get_or_create` 后 `count()==1`；`subject_name` 更新到新值）。
- [ ] Step 2: 跑 `python manage.py test apps.personal.tests_models` 预期 ERROR（app 不存在）。
- [ ] Step 3: 建 app 骨架、模型（`UniqueConstraint(user, day, action, subject_type, subject_key)`、`datafile SET_NULL`）、`makemigrations personal accounts`；序列化器字段与钳位（`artifact_retention_days` 超 30 → 校验错误）。
- [ ] Step 4: 补测试：`ArtifactTests.test_job_cascade_deletes_artifact`、`RetentionSettingTests.test_clamped_to_1_30`；跑 `python manage.py test apps.personal.tests_models` 全绿。
- [ ] Step 5: Commit `feat(personal): 活动与产物模型及保留期设置字段`。

### Task 2: 活动留痕服务与挂钩

**Files:**
- Create: `apps/personal/services.py`
- Modify: `apps/analysis/views/_helpers.py`（`_load_df_from_request`、`_load_files_from_request` 成功返回前各一行挂钩，函数内 import 防环）、`apps/datafiles/views/browse_views.py`（`DataBrowserView.get` 解析出 datafile 后记 `view_data`）、`apps/datafiles/views/file_views.py`（`list` 带 `batch_name` 时记 `batch`，备用面——前端不传参）、`apps/batch_report/views.py`（`batch_yield_data` 计算成功后记 `batch`，批次活动的真实入口）、`apps/weight/views.py`（parse 成功后记 `weight`）
- Test: `apps/personal/tests_activity.py`

**Interfaces:** `record_request_activity(request, datafile)`、`record_activity(...)`、`ACTION_BY_VIEW_ACTION`（histogram/qqplot/boxplot/serial_distribution/site_stats/param_trend/multi_lot/low_cpk…→`analysis`；`wafer_map/wafer_map_multi/zonal_yield`→`wafer`；`spc_capability/spc_imr`→`spc`；`file_correlation*`→`correlation`；未知→`analysis`）。共五处挂钩：分析 loader 两处 / `/browse/` / `batch_yield_data` / weight。

- [ ] Step 1: 写失败测试：`test_analysis_endpoint_records_one_row`（force_authenticate + POST histogram 两次，`FileActivity.objects.count()==1`，action='analysis'）；`test_browse_records_view_data`；`test_batch_list_with_batch_name_records_batch`；`test_unknown_view_action_falls_back_to_analysis`（直接调 `record_activity` 前的映射函数）。
- [ ] Step 2: 跑测试预期红（无 services / 无记录）。
- [ ] Step 3: 实现 services 与五处挂钩（全部 try/except warning；hook 内 `request.parser_context.get('view')` 取 action）。
- [ ] Step 4: 跑 `python manage.py test apps.personal apps.analysis.tests_api_contract apps.datafiles.tests` 绿。
- [ ] Step 5: Commit `feat(personal): 文件活动服务端留痕与去重`。

### Task 3: 产物落盘服务 + 同步导出接入

**Files:**
- Create: `apps/personal/services.py` 追加 `persist_artifact` / `artifacts_root` / `artifact_payload`；`apps/personal/tests_artifacts.py`
- Modify: `apps/gage/views.py`、`apps/buyoff/views.py`、`apps/batch_report/views.py`（两处）、`apps/weight/views.py`、`apps/analysis/views/file_correlation_views.py`、`apps/export/views.py`（保留的同步分支）
- Modify: `test/backend/test_media_guard_sites.py`（站点账本 + `HELPER_CALL_TOTAL` 按实测更新）

**Interfaces:** `persist_artifact(owner, kind, filename, content: bytes, source_label='') -> Artifact | None`；写盘路径 `artifacts_root(owner_id)/<stamp>-<uuid>/<filename>`，`.part` + `media_guard(context='personal_artifact')` + `os.replace`。

- [ ] Step 1: 写失败测试：`persist_artifact` 落盘 → Artifact 行+文件+size 相符；`test_gage_export_registers_artifact`（client 登录 POST gage 导出 → 200 且 Artifact(kind='gage_report') 存在、文件在盘）；`test_write_failure_degrades`（mock `os.replace` 抛 OSError → 响应仍 200，无行）。
- [ ] Step 2: 跑测试预期红。
- [ ] Step 3: 实现服务与 7 处接入（每处：先 `quota_exceeded_response`（Task 6 落地前可暂留 TODO 注释——本节只接落盘；若 Task 6 未完成则先不加闸）→ `persist_artifact` 成功则 `FileResponse(open(path))`，失败回退 BytesIO；kind 按 spec §2 词表）。
- [ ] Step 4: 跑 `python manage.py test apps.personal.tests_artifacts apps.gage apps.weight apps.buyoff test.backend.test_media_guard_sites` 绿。
- [ ] Step 5: Commit `feat(personal): 同步导出统一落盘登记产物`。

### Task 4: 作业完成登记 + 历史回填

**Files:**
- Modify: `apps/jobs/executor.py`（`_write_back` 成功分支）、`apps/personal/services.py`（`register_job_artifact`）
- Create: `apps/personal/management/__init__.py`、`management/commands/__init__.py`、`backfill_job_artifacts.py`
- Test: `apps/personal/tests_job_artifacts.py`

**Interfaces:** `register_job_artifact(job, out_path)`（`kind=job.kind`、`source_label` 由 `job.params` 的 `file_id`/`file_ids` 查 DataFile 文件名，最多拼 3 个；`sftp_download` 直接返回 None）；`backfill_job_artifacts` 幂等（按 `job_id` 跳过）。

- [ ] Step 1: 写失败测试：作业完成后 `Artifact.objects.filter(job=job)` 一行、`rel_path` 指向存在的文件；回填命令跑两次第二次新增 0。
- [ ] Step 2: 跑红。
- [ ] Step 3: 实现登记与命令；`_write_back` 里 try/except warning。
- [ ] Step 4: 跑 `python manage.py test apps.personal.tests_job_artifacts apps.jobs.tests_jobs test.backend.test_prune_jobs_dir` 绿。
- [ ] Step 5: Commit `feat(personal): 作业产物登记与历史回填命令`。

### Task 5: 个人/管理员 API + 下载

**Files:**
- Create: `apps/personal/views.py`、`urls.py`、`tests_api.py`
- Modify: `config/urls.py`（`path('personal/', include('apps.personal.urls'))`）

**Interfaces:** 六个读 + 一个写接口（见「共享接口契约」）；管理员接口 `permission_classes=[IsAuthenticated, FeaturePermission]`、`required_feature='user_management'`；下载本人或管理员，他人一律 404 `not_found`；路径必须落在 `MEDIA_ROOT/jobs/<owner_id>/` 前缀内（规范化 + `os.path.normcase` 包含判定；该前缀覆盖同步产物的 `artifacts/` 子树与作业类产物目录 `jobs/<owner_id>/<job_pk>/`），否则 404 `result_missing`；`size_bytes` 文件丢失时返回 null + `downloadable=false`。

- [ ] Step 1: 写失败测试：`test_my_artifacts_lists_own_only`、`test_download_own_200_other_404_admin_200`、`test_download_path_escape_404`（手工构造 rel_path 越界行）、`test_admin_endpoints_require_feature`（普通用户 403）、`test_quota_put_persists`、`test_summary_includes_usage_and_settings`。
- [ ] Step 2: 跑红。
- [ ] Step 3: 实现视图与路由（分页 `page`/`page_size` 钳 1–200；活动按 `days` 过滤按 `day DESC, created_at DESC`）。
- [ ] Step 4: 跑 `python manage.py test apps.personal.tests_api` 绿；`python manage.py check`。
- [ ] Step 5: Commit `feat(personal): 个人与管理员活动/产物 API 及下载`。

### Task 6: 共享配额服务 + 六个强制点

**Files:**
- Create: `apps/personal/quota.py`、`apps/personal/tests_quota.py`
- Modify: `apps/datafiles/views/_helpers.py`（`FileUploadView` 或上传入口视图，先 grep `class FileUploadView`）、`apps/jobs/views.py`（`_submit_sftp`/`_submit_export`/`_submit_wafer_maps` 建行前）、`apps/datafiles/views/combine_views.py`（`CombineFilesView`）、`apps/datafiles/views/batch_views.py`（`BatchDirImportView`）、Task 3 的 7 处同步导出（生成前一行闸）
- Modify: `frontend/src/utils/error.ts`（`storage_quota_exceeded` 文案，T2 或随 Task 9 验证）

**Interfaces:** `quota_exceeded_response(user) -> Response | None`：`storage_quota_bytes` 为 null → None；`get_user_usage(user)['total_bytes'] >= quota` → `error_response('storage_quota_exceeded', None, 413, used=..., quota=...)`；判定前若缓存可能陈旧（同用户 30s 内刚写入）调 `get_user_usage(user, fresh=True)` 一次。

- [ ] Step 1: 写失败测试：设配额=当前占用 → 上传 400/413 `storage_quota_exceeded`；导出作业提交 413；合并 413；未超限各点均通过（对照）。
- [ ] Step 2: 跑红。
- [ ] Step 3: 实现 quota 与各点一行闸（统一 `resp = quota_exceeded_response(request.user); if resp: return resp`）。
- [ ] Step 4: 跑 `python manage.py test apps.personal.tests_quota apps.jobs apps.datafiles.tests_import_tx` 绿。
- [ ] Step 5: Commit `feat(personal): 上传与产物共享存储配额`。

### Task 7: 保留期清理（prune_jobs 改造 + prune_personal）

**Files:**
- Create: `apps/personal/pruning.py`、`management/commands/prune_personal.py`、`tests_pruning.py`
- Modify: `apps/jobs/management/commands/prune_jobs.py`（选行按 owner 有效保留期 = `min(用户设置, --days)`；默认 `--days` 不变）、`apps/personal/views.py`（本人 activity/artifacts GET 入口的跨天惰性清理挂钩）、`deploy/lqdp-prune-jobs.service`（`--days=30` + 追加 `prune_personal --days=30`）、`docs/reference/server-deployment.md` §4

**Interfaces:** `effective_retention_days(user, cap_days)`；`prune_user(user, cap_days) -> {'artifacts': n, 'activities': m}`（同步产物行+目录（`media_guard(context='prune_personal')`，父目录空则 rmdir）；活动行 `day < today - effective` 整批 delete；不碰 `job IS NOT NULL` 的产物行）；`maybe_lazy_sweep(user)`（进程内 `(user_id, localdate)` 去重 + 锁，跨天首次对**当前用户**执行 `prune_user(user, 30)`，失败只 warning；只在本人 GET 入口调用，不在管理员跨用户读取时触发）。

- [ ] Step 1: 写失败测试：用户 A 设 7、B 设 30，构造 20 天前同步产物 → A 删 B 留；活动行同日界限；`--days=10` 上限把 B 压到 10；作业类产物行不被 `prune_personal` 删除。
- [ ] Step 2: 跑红。
- [ ] Step 3: 实现 pruning + 命令 + prune_jobs 的 per-owner 选行（现有目录定位逻辑不动）。
- [ ] Step 4: 跑 `python manage.py test apps.personal.tests_pruning test.backend.test_prune_jobs_dir` 绿。
- [ ] Step 5: Commit `feat(personal): 按用户保留期清理产物与活动，prune_jobs 按用户生效`。

### Task 8: 晶圆图缩略图（纯函数 + 组件 + 集成）

**Files:**
- Create: `frontend/src/pages/analysis/composables/wafer-overview.ts`、`frontend/src/pages/analysis/components/WaferOverviewMiniMap.vue`、`frontend/test/unit/waferOverview.spec.ts`
- Modify: `frontend/src/pages/analysis/components/WaferMapPanel.vue`（图表卡内挂缩略图 + `onMiniNavigate` dispatchAction）

**Interfaces:**
- `rectFromWindow(win: WaferZoomWindow, grid)` → `{leftPct, topPct, widthPct, heightPct}`（y 轴反相：`topPct = 100 - win.yEnd`）。
- `windowFromDrag(win, dxPct, dyPct)` → 新窗口（保持跨度，0–100 夹紧，跨度不变）。
- `centerWindowOn(xPct, yPct, win)` → 新窗口（以点击点为中心，夹紧）。
- 组件 props `{ data, colorBy, window }`，emit `navigate(window)`；`useEChartsTheme` 取色；`buildWaferOption` + `diePx: 2`、`showBinLabels: false`，删 `dataZoom/toolbox/title/legend`；`graphic` 矩形随 `window` prop 更新；pointer 拖动节流 rAF。

- [ ] Step 1: T2 先红：`waferOverview.spec.ts` 覆盖矩形换算（满窗=整张、y 反相、50%–60% 窗口）、拖动夹紧（左边界、右边界）、居中换算。
- [ ] Step 2: 跑 `npx vitest run test/unit/waferOverview.spec.ts` 预期红。
- [ ] Step 3: 实现纯函数 + 组件 + 面板集成（缩略图 `data-testid="wafer-overview-mini"`；主图 dispatch 用 `wafer-zoom-x/wafer-zoom-y` 双轴，`start/end` 换算为各轴百分比）。
- [ ] Step 4: T2 绿 + `npm run build` 退出码 0。
- [ ] Step 5: Commit `feat(analysis): 晶圆图角落常驻可拖动全局缩略图`。

### Task 9: 前端 API 客户端 + 标签表钉死

**Files:**
- Create: `frontend/src/api/personal.ts`、`frontend/src/pages/personal/constants.ts`、`frontend/test/unit/personalLabels.spec.ts`
- Modify: `frontend/src/utils/error.ts`（若无 `storage_quota_exceeded` 由 Task 6 加，此处核对）

**Interfaces:** `getMyActivity(params)`、`getMyArtifacts(params)`、`downloadArtifactUrl(id): string`、`getAdminUserActivity/Artifacts/Summary`、`putAdminUserQuota(userId, bytes|null)`；`ACTION_LABELS`、`ARTIFACT_KIND_LABELS` 每个码都有中文标签。

- [ ] Step 1: T2 先红：spec 用 `fs.readFileSync` 刮 `apps/personal/models.py` 的 `KINDS` 与 `ACTION_CHOICES`，断言与前端标签表集合相等（双向）；标签全部非空。
- [ ] Step 2: 跑红（文件不存在）。
- [ ] Step 3: 实现 api/constants。
- [ ] Step 4: `npx vitest run test/unit/personalLabels.spec.ts` 绿。
- [ ] Step 5: Commit `feat(personal): 前端个人中心 API 客户端与标签表`。

### Task 10: 个人中心页 `/me`（资料/活动/产物/存储）

**Files:**
- Create: `frontend/src/pages/personal/PersonalCenterPage.vue`、`components/{ProfileCard,ActivityTimeline,ArtifactsTable,StoragePanel}.vue`
- Modify: `frontend/src/router/index.ts`（`/me` requiresAuth）、`frontend/src/components/layout/Sidebar.vue`（或菜单枚举处，先 grep `系统设置` 的菜单项来源）
- Test: `frontend/test/unit/personalPanels.spec.ts`（分组/体积格式化等纯函数）

**Interfaces:** `ActivityTimeline` props `{ userId?: number | null }`；`ArtifactsTable` props `{ userId?: number | null }`；`StoragePanel` props `{ userId?: number | null, isAdmin?: boolean }`；个人页自行取 `auth.user` 与 `/files/usage/`；存储卡显示 上传/产物/合计 + 配额进度（无限额显示「未设上限」）；本人保留期保存走既有 `PUT /auth/settings/`（只 PUT `artifact_retention_days`）。

- [ ] Step 1: T2 先红：`groupActivityByDay(rows)`（日期头顺序、同日去重）、`usagePercent(total, quota)`（null 配额回 null、超限夹 100）、`formatBytes` 复用既有 util（先 grep `formatBytes`，存在则直接用）。
- [ ] Step 2: 跑红。
- [ ] Step 3: 实现四个组件 + 页面 + 路由/菜单；活动行显示日期头 + 动作标签 + 文件名；产物行含大小与下载（`downloadArtifactUrl` + `window.open` 或 axios blob，按上传下载既有范式）；双主题 token。
- [ ] Step 4: `npx vitest run test/unit/personalPanels.spec.ts` 绿；`npm run build` 退出码 0。
- [ ] Step 5: Commit `feat(personal): 个人中心页面（资料/活动/产物/存储）`。

### Task 11: 用户管理页详情抽屉（复用面板 + 配额编辑）

**Files:**
- Create: `frontend/src/pages/admin/components/UserPersonalDrawer.vue`
- Modify: `frontend/src/pages/admin/UserManagement.vue`（操作列加「详情」图标按钮 + 抽屉挂载；不改其它逻辑）、`frontend/src/pages/admin/components/UserRowActions.vue`（新增 `detail` 事件）

**Interfaces:** 抽屉 props `{ userId: number | null, username: string }`；标签页 活动/产物/存储；`StoragePanel` 传 `isAdmin=true`，配额编辑调 `putAdminUserQuota`，MB/GB 选择器（空=不限），保存后回读 `getAdminUserSummary`。

- [ ] Step 1: 写组件接入；先跑 `npm run build` 确认类型通过（本任务无新纯函数，T3 在 Task 12 覆盖行为）。
- [ ] Step 2: `UserManagement.vue` 行数检查（<600）；抽屉独立文件。
- [ ] Step 3: `npm run build` 退出码 0。
- [ ] Step 4: Commit `feat(admin): 用户管理详情抽屉复用个人中心面板并支持配额编辑`。

### Task 12: T3 e2e（缩略图 / 个人中心 / 管理抽屉）

**Files:**
- Create: `frontend/e2e/analysis/wafer-overview-mini.spec.ts`、`frontend/e2e/personal/personal-center.spec.ts`、`frontend/e2e/admin/user-personal-drawer.spec.ts`
- Modify: 如需 seed 用户/配额，沿用 `frontend/e2e/fixtures/` 既有账号与 `000_E2E_` 命名前缀自建自清

**Interfaces:** 缩略图锚 `[data-testid=wafer-overview-mini]`；个人页锚 `[data-testid=personal-center]`；抽屉锚 `[data-testid=user-personal-drawer]`。

- [ ] Step 1: `wafer-overview-mini.spec.ts`：加载晶圆图 → 缩略图可见；`dispatchAction` 把 x/y 缩到 40–50% → 视窗框位置变化（读主图 `getOption().dataZoom` + 缩略图 graphic）；在缩略图上拖动（`mouse.down/move/up`）→ 主图窗口 start 变化；暗亮两主题各断一次可见性。
- [ ] Step 2: `personal-center.spec.ts`：分析页打开文件 → `/me` 当天活动行含文件名；导出一份小文件（用既有 quick 导出夹具）→ 产物行出现、大小非空；点击下载 → `waitForEvent('download')`；保留期输入 10 → 保存 → 回读。
- [ ] Step 3: `user-personal-drawer.spec.ts`：管理员打开用户详情 → 三个页签渲染；配额填 1GB 保存 → `getAdminUserSummary` 回读一致（finally 复位为原值）。
- [ ] Step 4: 定向跑三文件（分三条命令，各自 `E2E_PORT`/`E2E_FRONTEND_PORT` 空闲）：`npx playwright test e2e/analysis/wafer-overview-mini.spec.ts --project=P1 --workers=1` 等，全绿。
- [ ] Step 5: Commit `test(personal): 缩略图与个人中心/管理抽屉 e2e`。

### Task 13: 文档、介绍书与门禁收口

**Files:**
- Modify: `docs/intro/guide/`（新章节「个人中心」）、`docs/intro/.vitepress/theme/features/data.ts`（新功能项）、`docs/intro/index.md`（首页计数同步；check.mjs 不查这条，只有 e2e `intro-layout.spec.ts` 会红）、`docs/intro/guide/11-versions.md`（如需版本行）
- Modify: `docs/tasks/todo.md`（本任务「完成/验证」回写）、`docs/tasks/lessons.md`（只在有可复发教训时追加）
- 门禁：`node scripts/intro/check.mjs` → PASS；`npm run test:e2e:affected`（预计全量档：路由/迁移命中全局清单）→ `RESULT: PASS`；`node scripts/e2e_pool.mjs --slots=3` + 后端全套（label 用 `scripts/e2e_nightly.mjs:129-136` 的枚举方式）

- [ ] Step 1: 介绍书章节与功能项；`npm run intro:build` 链入 app build。
- [ ] Step 2: `node scripts/intro/check.mjs` PASS；`npm run build` 退出码 0。
- [ ] Step 3: 后端全套 `python manage.py test apps.personal apps.accounts apps.jobs apps.datafiles test.backend`（先跑本批相关，收口再全量）。
- [ ] Step 4: affected 门禁与全量池（按 `docs/reference/testing-gates.md`；一条命令只跑一个档、跑前查端口、判据取末尾 `RESULT:`）。
- [ ] Step 5: todo 回写 + Commit `docs(intro,tasks): 个人中心章节与实施回写`。

## 自审记录

- 规格 §1–§11 均有任务覆盖：模型 §2→T1；活动 §3→T2；产物 §4→T3/T4；配额 §5→T6；清理 §6→T7；页面 §7→T9–T11；缩略图 §8→T8；测试 §9→T12/T13；风险 §10 无需代码。
- 无占位符；类型名在各任务间一致（`persist_artifact`/`record_request_activity`/`effective_retention_days`/`rectFromWindow` 等）。
- 已知顺序依赖：T3 的同步导出闸依赖 T6——执行时 T3 只接落盘，T6 完成后统一加闸并复跑 T3 用例（T6 Step 3 已包含）。

