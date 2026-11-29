# 任务：功能增强批十项（2026-11-29，已实施）

- 分支 / 工作树：`feat/enhance-10`，`.worktrees/enhance-10`，基线 `808e4e12`。
- 设计：`docs/superpowers/specs/2026-11-28-enhance-10-design.md`；
  计划：`docs/superpowers/plans/2026-11-28-enhance-10.md`。
- 实施台账（SDD scratch，未入库）：`.superpowers/sdd/2026-11-28-enhance-10/progress.md`
  （含 deferred minors 与 rulings，下文的「出处」都指这份）。
- 提交区间：`808e4e12..61e8fc51`，30 个提交 = 1 个计划文档 + 13 个功能任务的实现与修复。
- **为什么本批不往 `docs/tasks/todo.md` 追加**：主检出另一会话正在改该文件，追加会与它冲突；
  本批台账独立成本文件。**待主检出 `todo.md` 干净后补一行指针**（指向本文件）。

## 1. 用户 10 项需求

| # | 需求 | 本批落地形态 |
|---|---|---|
| 1 | 查看数据页导出 CSV 改为导出原始 CSV | `GET /api/v1/export/to_source/?file_id=` 流式返回上传时的源文件；按钮「导出原始CSV」，不受筛选影响 |
| 2 | 上传超时延长（150MB 常传不上） | 仅上传/批量上传请求 `timeout` → `UPLOAD_TIMEOUT_MS`（30 分钟）；其它请求仍 30s |
| 3 | 上传时校验数据行数与表头 Total | 解析器提取 `Total` → `DataFile.declared_row_count`；`row_count_mismatch` 在列表/详情/上传提示中标注 |
| 4 | 头像设置 | 上传 + 前端裁剪 + 服务端统一 256×256 JPEG；无图回退首字母 + 名字哈希配色 |
| 5 | 60 分钟无服务器请求回登录页 | 客户端活动门（`utils/idle.ts` + `useIdleLogout`）；「记住我」会话豁免 |
| 6 | 首次登录必须改密、此后每 6 个月、管理员除外 | 认证门 403 `password_change_required` + `/force-password-change` 页；`password_changed_at` 180 天到期 |
| 7 | UI 图标化 | 文件列表操作列、用户管理操作列改纯图标 + tooltip + aria-label；主操作保留图标+文字 |
| 8 | 文件列表操作列增加「分析」 | `FileRowActions` 的「分析」→ 预选单文件 tab → `/analysis` |
| 9 | 账号有效期：新账号 3 个月、存量 6 个月、管理员可延期 | 登录与已登录接口 403 `account_expired`；管理员列表新增「有效期/延期」 |
| 10 | 图表圈选右键跳转查看数据 | 直方图/序列分布右键「查看数据」→ `/data?tab=view&fileId&serial&serialCol&param`，定位行 + 参数列并 flash |

已拍板的四个口径（设计 §1）：

1. **记住我豁免空闲超时**；普通会话 60 分钟无请求回登录页。
2. 行数不一致：**警告但允许上传**，列表/详情标注 `Total=X / 实际=Y`。
3. 有效期到期：**管理员账号豁免**；普通账号登录与已登录接口一律 403 `account_expired`。
4. **存量账号不强制**下次登录改密；6 个月周期从本版本上线时刻起算。

## 2. 四个批次与任务台账

### 批次 1：账号认证（#4 #5 #6 #9）

| 任务 | 提交 | 落地要点 | 测试覆盖 |
|---|---|---|---|
| T1 生命周期字段与纯函数 | `44464240` `0a73b28a` | User 五字段 + 迁移回填（非管理员 180 天、管理员不限）；`apps/accounts/lifecycle.py` 四个纯函数；`ACCOUNT_PASSWORD_MAX_AGE_DAYS=180` / `ACCOUNT_DEFAULT_VALIDITY_DAYS=90` | T1 `apps/accounts/tests_lifecycle.py`：两端 gate 边界、`days_remaining` 进位/夹零、superuser 豁免 |
| T2 认证门与登录/刷新/改密/重置 | `ba01f6a7` `b27bf804` `f2c44b28` | `UserManagementViewSet` 拆到 `views_users.py`；`LifecycleJWTAuthentication` 替换默认认证类；登录/资料返回标记；refresh 拒绝过期账号；改密拒绝同口令；管理员重置置 `must_change_password`；创建默认 +90 天且强制改密 | T1 `apps/accounts/tests_lifecycle_api.py`（**真实 JWT**：403 两种码、refresh 拒绝、`same_password`、重置、创建默认值）；既有审计/分页契约同步 |
| T3 管理员有效期 UI 与延期 | `d1cc2de5` `a2cba0cc` `2f3bd067` `983bf03d` | `ValidityCell` + `ExtendValidityDialog`（+3/+6/+12 月或自定义）；提升为管理员时清 `valid_until`/`must_change_password`（同一次 UPDATE）；审计扫描面补 `views_users.py` | T2 `validityTone.spec.ts`（≤7 红 / ≤30 橙表驱动）、`audit.spec.ts`；T3 `e2e/admin/user-validity.spec.ts`（延期后 ≈180 天、过去日期被拒、管理员「延期」禁用） |
| T4 头像 | `04b8d311` `646a69a1` | `apps/accounts/avatar.py`（2MB / 40MP / verify / 居中裁方 / 256×256 JPEG q85）+ `views_avatar.py` 原子写；profile 返回 data URL；`UserAvatar` / `AvatarCropDialog` / `avatarCrop.ts` | T1 `tests_avatar.py`（非法图、超 2MB、512×256→256×256、覆盖、删除、data URL 前缀、像素/结构闸）；T2 `avatarCrop.spec.ts`；T3 `e2e/auth/avatar.spec.ts`（双主题回显） |
| T5 空闲超时 + 强制改密页 | `9256c93f` `773a7090` `36fcbee3` | `utils/idle.ts` 纯函数 + 30s 检查 + 请求即活动；登录写 remember 标记；`/force-password-change` 路由与守卫；403 两码分别跳转（Electron hash 也覆盖）；登录页 idle/expired/password_changed 提示 | T2 `idle.spec.ts`；T3 `e2e/auth/idle-timeout.spec.ts`（clock 快进）、`password-lifecycle.spec.ts`（建号→强制改密→新密码登录）、`account.spec.ts` 改走首次改密 |

### 批次 2：上传链路（#2 #3）

| 任务 | 提交 | 落地要点 | 测试覆盖 |
|---|---|---|---|
| T6 上传超时 | `8eb76947` | `frontend/src/utils/uploadLimits.ts` 导出 `UPLOAD_TIMEOUT_MS = 30 * 60 * 1000`；`api/datafiles.ts` 两处上传使用它；上传区静态提示大文件需保持页面打开 | T2 `uploadTimeout.spec.ts`（钉常量；两个调用点的使用不入断言，见延后项） |
| T7 表头 Total 与行数校验 | `ab3138db` `64760d44` `b4afc996` | `extract_declared_total`（`^Total\s*[,:]\s*(\d+)`，扫描前 `HEADER_KEEP=80` 行）；`DataFile.declared_row_count` + 迁移；创建/同路径重传都更新；序列化器 `row_count_mismatch`；前端 toast + 行内警告 + 详情两数 | T1 `apps/datafiles/tests_declared_total.py`（三格式提取、截短文件 201+mismatch、重传两数更新、refresh no-op、只读计数列）、`test/backend/test_combination_file_queries.py`、`test_parser_bounded_read.py`；T3 `e2e/data/row-count-warning.spec.ts` |

### 批次 3：数据页（#1 #7 #8）

| 任务 | 提交 | 落地要点 | 测试覆盖 |
|---|---|---|---|
| T8 导出原始 CSV | `a22506c0` | `ExportViewSet.to_source`：所有者校验（不加载 DataFrame）→ `resolve_file_path` → `FileResponse` 原名下载；缺失 404 `file_not_found`；前端改 GET blob，按钮文案「导出原始CSV」 | T1 `apps/export/tests_to_source.py`（响应字节与磁盘字节相等、Content-Disposition 原名、他人/不存在 404）；T3 `e2e/exports/source-csv.spec.ts`（筛选态仍导源文件）、`e2e/data/view-data.spec.ts` |
| T9 文件操作图标化 + 分析入口 | `2a642b87` `2abc4330` | `FileRowActions.vue` 四颗纯图标（查看/分析/隐藏/删除，`file-action-*` + aria-label + tooltip）；操作列 240→140；「分析」写 `singleTab.fileId` + `presetFileId` → `/analysis`；keep-alive 预设权威窗口在 `useTabFileParams.ts` | T3 `e2e/data/file-actions.spec.ts`（4 钮可见、aria、分析跳转预选、keep-alive 回访不被旧列表覆盖）；`data.spec.ts` 等选择器从 `hasText` 迁到 `getByTestId` |
| T10 用户管理操作图标化 | `d526f2f5` `374f1764` | `UserRowActions.vue` 五颗纯图标（编辑/重置/解锁/停用启用/删除，`user-action-*`）；操作列 340→200；权限与确认弹窗不变 | T3 `e2e/admin/admin.spec.ts`（图标选择器、解锁点击+toast+计数）、`user-table-layout.spec.ts` 列宽；T2 `e2eTempAccounts.spec.ts` 同步 |

### 批次 4：图表跳转查看数据（#10）

| 任务 | 提交 | 落地要点 | 测试覆盖 |
|---|---|---|---|
| T11 `/browse/` 定位序列号 | `53f83dbb` `e7d95256` | 新参数 `locate_serial` / `locate_serial_col`（仅 `page==1`）；在已应用 filter/sort/pass_filter 的 df 上精确匹配；响应 `locate_index` / `locate_serial` / `locate_col`；逻辑抽 `browse_locate.py` | T1 `test/backend/test_browse_locate.py`（数值/字符串命中、未命中 null、筛选后索引、`page_size=2` 绝对下标、page>1 无 locate 字段、列缺失回退不 500） |
| T12 分析页右键「查看数据」 | `4dfeb571` `824a82bc` | `ChartContextMenu` 新增「查看数据」；`viewDataJumpGeometry`（`firstSerial` / `buildViewDataLocation`）；直方图值域走 UI 请求抄同一 payload（含排除项、`include_kde=false`），序列图只用本次刷选取 | T2 `viewDataJump.spec.ts`（数值最小/字符串兜底、深链 query、请求 payload、非有限值过滤、缺上下文 toast）；T3 `e2e/analysis/jump-to-view-data.spec.ts`（直方图 + 序列图各一次） |
| T13 查看数据深链与定位高亮 | `c78b1c30` `61e8fc51` | `DataManagement` 读 query 开标签并下发一次性 `gotoTarget`；首包带 locate 参数；`useSerialGoto` 滚动 + 补参数列 + 轮询到「行已渲染」再 flash + toast；消费后清 query | T2 `serialGoto.spec.ts`（`gotoQuery` / `paramColumnMissing` / `isRowReadyForFlash`、假 api 轮询分支）；T3 `jump-to-view-data.spec.ts` 完整闭环（`waitForRequest` 含 `locate_serial`、目标行与参数列可见、toast） |

## 3. 已知延后项（逐条带出处）

均为「不影响本批验收、记录待后续」的 minor；出处为 SDD 台账对应任务行。

- T1：`days_remaining` 的 0 同时表示「今天到期」与「已过期」，UI 只能把 0 当紧迫、判过期必须走 `account_gate_reason`
  —— 出处：progress.md Task 1 minor (deferred)。
- T1：迁移回填只有 scratch 库手工证据，没有 CI 红灯钉住
  —— 出处：progress.md Task 1 minor (deferred)。
- T2：`/auth/settings/` 与「精确路径」两条门控测试没有鉴别力（不存在同前缀路由，旧实现也能过）；管理员被重置时 `must_change_password=True` 是死标记（管理员豁免该门）
  —— 出处：progress.md Task 2 minor (deferred)。
- T3：`ValidityCell` 文案仍用 `props.daysRemaining ?? 0`（后端缺字段时显示「剩余 0 天」而不是「—」）
  —— 出处：progress.md Task 3 minor (deferred)。原条目中的「API 仍可写回管理员 `valid_until`」已由 `983bf03d` 关闭（`perform_update` 注入清空）。
- T4：不处理 EXIF 方向（拍摄方向可能被忽略）；`DELETE` 的非 `FileNotFoundError` 分支没有直接用例
  —— 出处：progress.md Task 4 minor (deferred)。
- T5：空闲提示文案在安装时读一次限值（改设置不实时刷新）；限值 <1 分钟时会显示「超过 1 分钟」；未做打包后 Electron 的人工实跑
  —— 出处：progress.md Task 5 minor (deferred)。
- T6：T2 只钉常量，调用点被改回 120s 仍会绿
  —— 出处：progress.md Task 6 minor (deferred)。
- T7：refresh 的 UPDATE 会把未变化的 `row_count` / `col_count` 与 `declared_row_count` 一起 SET；解析器头部窗口在 CTA（Total 在第 71 行、`HEADER_KEEP=80`）只剩 9 行余量
  —— 出处：progress.md Task 7 minor (deferred)。
- T8：无管理员访问他人文件的 404 用例；`exists()` 后 `open()` 之间仍可能 500；新错误码未进前端错误码映射表；e2e 无法证明 `Content-Disposition` 优先级。tooltip 用原生 `title`（保住 `DataBrowserAgGrid.vue` ≤600 行）
  —— 出处：progress.md Task 8 minor (deferred)。
- T9：文件选项永久失败时预设标记不被释放；原生 `title` 只做属性断言；125%/150% 缩放未目检
  —— 出处：progress.md Task 9 minor (deferred)。
- T12：仅高亮状态（subset 面板 + 清除高亮后）仍可能给出「查看数据」；两次不可复现的首跑 e2e flake（14+ 次重跑全绿）
  —— 出处：progress.md Task 12 minor (deferred)。
- T13：SDD 台账止于 Task 12，Task 13 的评审记录未回写；本表以提交与测试为准
  —— 出处：progress.md 文件末尾。

### 3.1 四条需要单独记住的取舍

1. **`data/combine.spec.ts` 是存量上传时序红，与本批无关，收口待定。**
   Task 4 全量池里唯一真红；该文件自基线 `d0d99b94` 起未改动、隔离复跑仍红（21→20），
   内存压力下放大。Ruling 见 progress.md（Task 4「not caused by Task 4; revisit at Task 14」）。
   本条不阻塞本批其余功能，但收口判绿前必须先定性/修复它。
2. **种子/存量文件不写 `declared_row_count`，只有重传后才告警。**
   Ruling：需求 #3 是上传时校验，不做存量回填；代价是 `Data/SampleData` 等既有文件永远不显示行数警告
   （progress.md Task 7 Ruling）。
3. **介绍书 `docs/intro/` 本批未同步**：另一会话在主检出改这个目录，本批按计划不碰；
   收口后按 `.claude/CLAUDE.md`「产品介绍书定期维护」的触发项补（数据管理操作列图标、分析入口、
   账号有效期/头像/强制改密、登录空闲提示）。
4. **`docs/user-guide/` 整目录被 gitignore**（`.gitignore:172`），计划 Task 14 Step 1 的四篇用户指南
   改了也不入库，本批未改。

### 3.2 其它已记录的口径（rulings）

- `UPLOAD_TIMEOUT_MS` 放 `frontend/src/utils/uploadLimits.ts` 而非 `api/datafiles.ts`：避免 T2 把 axios 模块副作用拉进 node 测试环境（progress.md Rulings 第 1 条）。
- 认证门被 DRF `force_authenticate` 绕过是**有意**的（既有 3000+ 用例依赖它），门控测试必须用真实 JWT（同处第 2 条）。
- T9/T13 顺序改同一批文件时必须保留前序任务增量（行数警告、`analyzeFile`、原始 CSV 按钮），由评审复核合并结果（同处第 3 条）。
- 新增两个 NOT NULL 列用 `db_default`（`avatar_path=''`、`must_change_password=False`），兼容历史迁移状态建库的用例（progress.md Task 1 regression 行）。
- API 创建/提升的管理员一律 `valid_until=None`、`must_change_password=False`，即使请求显式带了日期——管理员 gate 恒放行，存日期只会显示一个永不生效的倒计时（progress.md Task 2 Ruling）。

## 4. 门禁

实跑结果（2026-11-29）：

1. **后端全套**：`Ran 3181 tests in 1168.694s / OK (skipped=17)`，0 FAIL/ERROR。该轮在 `b9ed8e3b` 树上；随后 `standalone.py` 的两处启动修复（`037634a0`、`860bcf5b`）是隔离改动，最终树定向复验：`test_accounts_bootstrap + test_server_settings_profile + test_seed_users_guard + apps.accounts` = **155 OK**（其中 `test_accounts_bootstrap` 18、`apps.accounts` 119、`BootstrapInterlockTests` 2）。
2. **e2e 全量池**：628 例 / 11.8min / 单价 3.14s / unexpected 3 / flaky 2 / skipped 20 / **真红 1**（`data/combine.spec.ts`，存量，见 §5）。负载抖动 2：`analysis/histogram-degraded.spec.ts`、`exports/exports.spec.ts`。效率 2.70 因本轮有重跑不参与判级（`testing-gates §4`）。
3. **前端**：`npx vitest run` → 1266 passed（103 files）；`lineLimit` 15 passed；`npm run build` PASS；`npm run lint:e2e` exit 0。
4. 本批不 push；`prepush-history-check` 未跑（无 push）。

「验过的树=提交的树」：后端全套覆盖到 `b9ed8e3b`；之后只有 `standalone.py` + `test/backend/test_accounts_bootstrap.py` 两文件（启动期 admin 保障），由定向 155 例复验；e2e 池覆盖到同一 `b9ed8e3b`（standalone 不在 web 链路）。

## 5. Review

- 提交：`808e4e12..860bcf5b`，含设计与计划文档、13 个功能任务、各评审修复轮与 Task 14 文档。
- 四个批次全部完成：账号认证（生命周期字段/认证门/有效期/头像/空闲门/强制改密）、上传（30 分钟超时/Total 行数警告）、数据页（原始 CSV/图标化/分析入口）、图表跳转（browse 定位/右键跳转/深链定位高亮）。
- 最终整枝评审：修 3 条后合并；3 条 + 复查发现的 browse 首包键回归 + standalone 启动同名 + 默认口令互锁均已修。
- 已知红（不阻断合并，最终评审裁定）：`data/combine.spec.ts` 存量上传时序红——文件自 `d0d99b94` 未变，独占 slot 复跑仍红，本批无代码交集；`test_column_profile_cache` 的首包键回归已由 `b9ed8e3b` 修掉。
- 延后项：见 §3；`docs/tasks/todo.md` 未改（主检出一会话在途），待其干净后补一行指针；`docs/intro/` 待另一会话收口后同步；`docs/user-guide/` 整目录 gitignore。
- 合并：本地 squash 到 master，不 push。
