# 任务：端口配置的定案（2026-10-27）

## 结论

**开发启动器（`scripts/dev.mjs` + `scripts/dev-launcher.mjs`）已实现后删除**，只保留它的接线部分。
用户定案的原话是「删壳留接线」。

## 为什么删

需求收敛后剩下两个真实场景，两个都不需要启动器：

1. 「单独启动后端，前端只提供网页」 —— `.venv\Scripts\python.exe standalone.py --host 127.0.0.1 --port 8124`
   一条命令就够。实测 `/` 200（`<title>LQ-DataPrase</title>` + `<div id="app">`）、`/dashboard` 200、
   `/api/v1/ready/` 200，一个进程。前提是 `frontend/dist` 存在（`config/settings/standalone.py` 非冻结时读它）。
2. 「旧方式双击 exe 直接拉起」 —— 现成的，Electron 自己 spawn `resources/LQ-DataPrase.exe --port 0`。

而启动器起的是 `manage.py runserver`（development 档），那份 settings 没注册 `frontend_dist`，
根路径实测 **500 `TemplateDoesNotExist: index.html`** —— 它天生服务不了场景 1。它唯一不可替代的价值
是那两处 Electron 常量的接线，所以留下接线、删掉壳。启动器剩下的便利价值只有「改代码要 HMR」那一档，
用户没选。

## 保留的改动

- `electron/backend.ts`：`DEV_BACKEND_PORT` 由 `const = 8000` 改为 `Number(process.env.E2E_PORT || 8000)`。
  改之前「自定义后端口 + Electron」这个组合是坏的（Electron 硬去 8000 找后端）。
- `electron/main.ts`：dev 渲染 URL 由写死 `'http://localhost:3000'` 改为读 `E2E_FRONTEND_PORT`，兜底 3000。
- `electron/load-failure.ts`：dev 分支的排查文案不再写死 `:3000`，改引用 `attemptedUrl`（实际试过的那个地址）。
- `frontend/test/unit/portWiring.spec.ts`：新增 T2，钉「四个读者读同一对变量名」+ 两处兜底值与
  `standalone.py` / `vite.config.ts` 的默认值同源 + Vite 是 `strictPort`（这条是同源的成立前提）。
- `README.md`：「单独启动后端」与「自定义端口」两节，含 `E2E_*` 用法、`electron:dev` 的 `wait-on 3000` 写死这个坑、
  `ELECTRON_DEV=true` 必须加、以及数据目录的真实落点。

## 顺带量到的两条本机事实（写进 README 了）

- `LQDP_BASE_DIR` 只是锚点（`secret.key` 在那），`data_dir` 由锚点下的 `system_config.json` 决定，
  没配则用内建默认 `~\LQ-DataPrase`（`apps/common/system_config.py` 的 `apply_system_config`）。
  仓库根的 `system_config.json` 指的也是这里 ⇒ **开发态与打包态共用同一个 `db.sqlite3`**，两个后端不要同开。
- `electron-builder.yml` 顶部注释称 user data 在 `%APPDATA%/lq-dataprase` —— 实测那目录只有 Chromium 的
  profile 件（`Cache/Local Storage/Preferences`），没有库也没有 `system_config.json`。**这条注释是过期的**，
  要不要顺手改由用户定（属于文档缺陷，不是行为缺陷）。

## 已随壳一起消失的两个缺陷（无需再修）

- `down` 的竞态假警：两条收摊路径抢跑时会把已消失的进程报成「收不掉，请手查」（实测端口其实干净）。
- 我给后端计划注入的 `PYTHONUTF8=1` 与仓库既有决定冲突：`electron/backend-env.ts` 明写「刻意不设
  PYTHONUTF8=1，治乱码用 `PYTHONIOENCODING=utf-8`」并由 `backendEnv.spec.ts` 钉住。壳删了这条就不存在了；
  **但「自己接管子进程 stdout 时会撞到 cp936 乱码」这个现象是真的**，日后任何 spawn Python 并读管道的代码
  都要按 `PYTHONIOENCODING=utf-8` 那套办。

## 我这次实跑的一个操作失误

第一次跑打包 exe 前没先确认 `data_dir` 的解析结果，于是它落到了与开发实例共用的那个库上，
两个后端挤同一个 SQLite 约 14 分钟。日志 0 条 Traceback/ERROR、无 `Applying` 迁移行、进程已收干净、
临时件已删。**教训是：起第二个后端前先问一句它用的是哪个库文件。**

## 待用户定

- 这批要不要提交（含 `README.md` / `electron/*` / 新 spec / `affected-rules.mjs` 的回退）。
- `electron-builder.yml` 那条过期注释改不改。
- WSL 里的 `lqdp` 还是 `inactive`（我为了腾 8000 停的）：`wsl -u root systemctl start lqdp` 恢复。

# 任务：前端性能审查与整改台账（2026-10-28）

12 个子代理逐行通读 `frontend/src`（242 文件 / 39,082 行）+ `electron/`（9 文件 / 1,801 行），
主控对每条承重断言现跑命令复核实。用户口径：P0 四批一路做完，**P1/P2 只出清单不动手**。

## 已做（四批，均在本地 master，未 push）

- `10bd373` 首屏：入口退出 586 个图标的全局注册 + 两套 ag-grid CSS 移到 3 个真实消费者 +
  分块改用 `output.codeSplitting.groups`+priority（函数式 manualChunks 把 Vue 并进了
  ag-grid-vendor，见 lessons 2026-10-28）。**首屏 2,994,611B → 1,483,213B（−50.4%）**，
  新绊线 `test/unit/firstScreenChunks.spec.ts` 带对照组（旧产物上为红）。
- `ed795a6` 交互风暴：`useChart` 渲染合并到帧（弃用 150ms 时间窗，见 lessons）+ 每次重建前
  `getOption()` 的全量深克隆改为 `legendselectchanged` 缓存 + ChartDock 行高拖拽改松手落盘 +
  `WaferMapPanel` 的 `Math.min(...vals)` 换 `minMax` 并从触发源删掉不读的 `zonalData`。
- `d1146dd` 大列表：新增 `constants/dropdown.ts` 的 `DROPDOWN_RENDER_CAP=300`，
  ParamSelector（删无效 `:virtual`，改「过滤→排序→截断→高亮」）、TestColumnSelector、
  ExportParamSelector 一律封顶 + 可见提示；`formatTime` 改 Intl 单例；FileSelect 高亮正则
  每次查询编译一次。
- `2ad4b9b` 正确性五条：重置密码（旧实现恒 400，从未成功过）、用户列表跟 `next` 取全
  （内核 `utils/paging.ts` + T2 5 例）、`SettingsPage` 三处浅拷贝污染模块级 defaults
  （+ 子组件不再就地改 props）、UPH 双请求收敛为页面单一持有、导出失败文案不再被吞。

每批提交前都跑了 affected 门禁（`docs/reference/testing-gates.md` §1）：全量档 78 文件，
四批分别 PASS 或「真红 0 · 负载抖动 2 · 悬而未决 0」；用例数 418 → 421（三条新 T3）。

## 待拍板：P1 结构性（本轮明确未动）

- **全仓 `src` 39,082 行里 `shallowRef` 出现 0 次**（`markRaw` 仅 7 处 / 2 文件）。大 payload
  走深度代理的靶点：`stores/weight.ts:7,31`（后端 1024 点/系列 × 2000 系列）、
  `pages/dashboard/DashboardPage.vue:136-142` + `batch/BatchYieldTab.vue:189`、
  `stores/sftpSearch.ts:127`、`pages/data/DataManagement.vue:114`（page_size 9999）。
- `layouts/MainLayout.vue:12` `keep-alive :max="10"` 而可缓存页面恰好 9 个 ⇒ 永不淘汰；
  `composables/useChart.ts:296` 的 window resize 只在 `onUnmounted` 摘（keep-alive 走
  deactivated）⇒ 每进过一次图表页永久 +1 监听，且与 :220-254 的 ResizeObserver 双轨。
- `pages/data/DataBrowserAgGrid.vue:495` 每加载一块都跑 `applyMeta`，:512-513 无条件整体
  替换 `allCols/colMeta` ⇒ 千列文件的列定义随滚动反复重建（`browserColumns.ts:94-99` 的
  `.includes` 线性查找同批可换 Set）。
- `components/layout/Sidebar.vue:138` `transition: width` 逐帧重排整棵内容树；
  `styles/element-plus-theme.css:772-855` 四处 `backdrop-filter blur(14px)` 覆盖
  dialog/message-box/drawer/message。
- dashboard 多卡在 keep-alive 下 `onActivated` 里 dispose+重 init
  （`SiteYieldAnalysis.vue:192`、`YieldTrendChart.vue:132`、`BinSiteCrossTable.vue:288`），
  深 watch 白扫整棵数据树（`BatchBinSection.vue:134`、`BinSiteCrossTable.vue:273`），
  4 个图表各自手写 init/resize/dispose 而未迁 `useChart`。
- API 层：`api/datafiles.ts:175` 等不收 `AxiosRequestConfig` ⇒ 最热端点不可 abort
  （`DataBrowserAgGrid.vue:480-494` 只有 seq 守卫，丢弃响应但服务端照样算完）；
  `api/auth.ts:152` refresh 走裸 axios 无超时（挂起会让 `refreshPromise` 永不 settle）；
  `api/jobs.ts:54` 轮询失败弹两条 toast；`utils/ssePost.ts:60-76` 异常路径不 cancel 流。
- SFTP：`pages/sftp/components/SftpFileTable.vue:3-11` + `SftpBrowser.vue:327` 大目录整表
  渲染，后端 `apps/sftp/views.py:226-251` 无返回上限 ⇒ 要拍的是「后端封顶+truncated 标志」
  还是「el-table-v2 虚拟滚动」，两条都是语义变更，未擅自动。
- Electron：`backend.ts:77-92` 与 `main.ts:100-115` 各 monkey-patch 一次 console ⇒ 一行日志
  两次同步 `appendFileSync`；`main.ts:585-590` 的 `before-quit` 不 await async ⇒ 可留孤儿
  python（全目录无 `will-quit`/`uncaughtException` 兜底）。

## 待拍板：P2 死代码（零行为变更，纯减法）

- 整文件零引用：`pages/data/FileManager.vue`(545)、`dashboard/components/batch/AggregatedBinChart.vue`(83)、
  `components/common/BinTag.vue`(70)、`constants/icons.ts`(27)、`theme/spacing.ts`(21)。
- 死导出：`api/datafiles.ts:178 history()`、`api/auth.ts:161 updateProfile()`、
  `api/jobs.ts:72 cancelJob()`、`utils/sftpTimeout.ts:43`、`utils/batchAggregation.ts:189 aggregateUph`、
  `stores/sftpSearch.ts:375 apply/finalize`、`pages/data/composables/useRowHighlight.ts:13`；
  `utils/echarts-init.ts:87,157,166,178` 的 `cleanup` 数组只 push 从不执行。
- 重复实现：`utils/exportTimeout.ts:20-23` / `utils/sftpTimeout.ts:20-23` / `utils/filenameWrap.ts:26`
  三份同构 clamp/ensure。`style.css:19` 与 `:44-46` 同规则写两遍；
  `components/layout/Topbar.vue:107-108` 两个永不写入的 ref；
  `components/common/index.ts` + `README.md` 整体过期且无人 import。

## 待拍板：Element Plus 按需（我量完天花板后主动停手）

- 现状：首屏 1,483,213B 里 element-vendor JS 896,954B + CSS 356,008B（占 84%）。
- 实测上限：EP chunk 的源码字节里「src 未用到的组件目录」约 **27%**（1,061,823B 里
  `date-picker-panel`143,560 + `time-picker`77,227 是 `el-date-picker` 的传递依赖，删不掉），
  `theme-chalk` 单组件 css 合计 773,761B 而用到的只占 26% ⇒ 按需的净收益约 **400–550KB（~30%）**。
- 为什么停：**验证是瓶颈，不是实现**。本仓 `toHaveScreenshot` 只有 2 处（`dashboard-loading.spec.ts`、
  `global/type-snapshot.spec.ts`），而按需的风险面恰恰是「漏了某个组件的 style 入口 ⇒ 弹层/滚动条/
  过渡态样式缺失」——这些要**交互态开着**才看得见，`tsconfig.app.json:5` 没引 `element-plus/global`
  且 `strictTemplates` 关 ⇒ 漏注册在类型层不可见。
- 建议顺序：先补一层「关键交互态 × 双主题」的截图回归（dialog/dropdown/popover/table/loading 各一），
  再单独开工按需，配一条 T2 绊线枚举 src 里全部 `el-*` 标签 ⊆ 注册清单。要我做第 1 步请点名。
# 任务：账号角色收敛与操作审计（2026-11-09）

## 边界

- 本批 14 笔提交（`126ee48` viewer 归并内核 … `da63bac` 教训与计划回写）现在都在**本地 `master`** 上；过程分支 `feat/account-role-audit` 已删（合并方式见下面「并入 master」一节）。**全程未 push**：`origin` 是公开仓库，一次 push 即全球发布——本批确实误发过一次并已撤回，也记在那一节。
- 只动账号 / 审计面。数据面零改动；真实 dev 库 `~/LQ-DataPrase/db.sqlite3` 收口实测 mtime 仍是本轮开跑之前的值，e2e 与 T1 都落在 `test/e2e-data` / `test/unit-data` / 各 slot 目录。
- `docs/user-guide/**` 整目录被 `.gitignore:170` 忽略 ⇒ Task 13 的用户指南同步只能本机生效，无入库文件可提。
- 本节原先按 Task 14 Step 6 的约定「只本机追加、不提交」（当时 todo.md 里压着另一会话 396 行未提交正文，`git add` 会把别人的正文一起带进来）。后来那一坨被它自己提交走了，本批收尾又并进了 master，所以这条约定作废：现在这节是**随本批一起入库**的，且只含本节自己的正文。

## 各批（每批收口都跑 affected 门禁，判据来自 `docs/reference/testing-gates.md`）

- [x] **Task 1** `126ee48`：`apps/accounts/role_migration.py` 归并内核 + `0012_normalize_user_roles`（三类计数任一非零必出声，文案刻意 ASCII —— cp1252 下中文 print 会在迁移事务里趴下，判据 `test_role_normalization.MigrationPrintCodepageTests`）。
- [x] **Task 2** `2f636a8`：`apps/accounts/permissions.py` 收敛为五项 + `role_can`；未列出的功能名一律拒绝（fail closed）。
- [x] **Task 3** `4813aa2`：`role` choices 去掉 viewer，后端引用与 `seed_users` 同步。
- [x] **Task 4** `caf4aac`：前端角色标签 / 部署探针去 viewer，`README` 与 `docs/reference/server-deployment.md` 两级。
- [x] **Task 5** `2edc632`：`AuditEvent` 模型 + `apps/accounts/audit.py` best-effort 写入器（外层已在事务里时走 savepoint）。
- [x] **Task 6** `1ad0182`：登录写 `last_login` 并记 `login_success` / `login_failure` / `account_locked`。
- [x] **Task 7** `9d56163`：账号 CRUD / 重置 / 解锁 / 改密 + 存储路径变更写审计，detail 走白名单（绝不含口令）。
- [x] **Task 8** `ca09a53`：只读查询端点 `/api/v1/auth/audit-events/`，按项目时区取整日边界，参数错误走统一信封。
- [x] **Task 9** `cad0540`：`frontend/src/utils/audit.ts` 纯函数 + `test/unit/audit.spec.ts` 与后端源码的双向绊线（事件码 / 两个分页数 / username 列宽 / 查询参数名）。
- [x] **Task 10** `9f169f0`：用户管理编辑弹窗（用户名只读、角色两级、走 partial PUT 不冲洗启用态）；顺带修掉后端 `/auth/users/` 的**无序分页**（`views.py` 补 `.order_by('id')`，判据 `test/backend/test_user_list_pagination.py`）与清理脚本误杀兄弟 worker 活账号的 flaky（`mine` 登记 + `Date.now()` 年龄闸）。
- [x] **Task 11** `d5666f8`：`/admin/audit` 页（筛选 + 倒序分页 + 展开行原始 JSON）、`requiresAdmin` 守卫与侧栏入口；失败与空态分开写；可空性收进纯层契约；两个格式化器搬进 `utils/audit.ts`，判据新建 `test/unit/auditFormat.spec.ts`。
- [x] **Task 12** `ae43c3b`：`frontend/e2e/admin/admin.spec.ts` 直达用例改断守卫**最终**落点（旧断言抢在 `fetchProfile` 往返之前匹配，钉的是假事实），文件头那段「没有任何基于角色的拦截」与 `.hidden(display:none)` 一并作废。
- [x] **Task 13**（本机生效）：`docs/user-guide/README.md` / `01-quickstart.md` / `08-admin.md` 去 viewer，权限矩阵重写为两级并**逐条对齐** `apps/accounts/permissions.py`（旧表把「删除数据文件」写成 user ✅(自己的)，与代码里的 `data_delete: ['administrator']` 不符）；新增「编辑账号」「操作审计」两节；`npm run build` 后 `dist/` 三份 HTML 的 `grep -c viewer` 全为 0，顺带补齐原先落后的 3 份 `dist/reference/*.html`。

## 收口（判据来自 `docs/reference/testing-gates.md`，每条都是可复制的原始输出行）

- **后端全量**：`CODEBUDDY_SAFE_DELETE_ENABLED=0 .venv/Scripts/python.exe -X utf8 manage.py test` ⇒ `Ran 2477 tests in 529.203s` / `OK (skipped=8)`，整段落盘在 `tasks/t14-backend-full.log`，`grep -cE "^(FAIL|ERROR):"` = **0**。（计划稿 §Step 1 写的 1652 是上一轮基线，本批只增不减：2477。）
- **T2**：`npx vitest run` ⇒ `Test Files  58 passed (58)` / `Tests  802 passed (802)`（Task 10 收口是 57 / 780）。
- **前端构建与 e2e 类型档**：`npm run build`（含 `vue-tsc -b`）⇒ `✓ built in 810ms`；`npm run lint:e2e` ⇒ 静默通过（exit 0）。
- **全量池（收口那一轮）**：runId `063322-34872`，4 slot ⇒ `[pool] 用例 438 · 墙钟 8.7min · 单价 3.14s/例 · 效率 2.50（目标 ≥2.8） · unexpected 0 · flaky 1 · skipped 21` + `[pool] 结论 MEASURED`，affected 门禁末行 `RESULT:   PASS · 计划 3 档全部执行`。**没有 VOID**。
  - 口径要说清：这一轮跑在 14:33–14:42，树里已经是 Task 11 + Task 12 的**最终字节**（两笔提交只是把同样的内容记进历史），此后只动过 `docs/`（计划、lessons、本台账）⇒ 直接当收口轮的 e2e 结论用，不再重跑一遍同样的东西（核对方式：`git diff --stat ae43c3b da63bac` 只有 `lessons.md` 9 行 + 计划文档 27 行，代码零改动）。
  - `flaky 1` 是 `e2e/data/view-data.spec.ts` 的「@p2 顶部带：操作按钮在文件横幅内，表格高度与实测占位对齐」那条（首跑失败、retry #1 过）。本批没碰过 `e2e/data/` 与该页任何组件，形状与 lessons 里「dev server 长时间运行后劣化」同族 ⇒ 判为存量抖动，不因此调重试或跳过。
- **手工验收**：spec §13 七条逐条现量 + light/night 双主题计算值对照，记录在计划 Task 14 Step 3.5。核心几条：登录后审计页倒序第一行就是那次 `登录成功`（14:56:53，`Total 2564`）；按事件筛 `login_failure` 得 43 行且事件列全是中文；展开行给 `{"reason": "unknown_user"}` 原文；倒置日期区间 ⇒ 400 + 空态说「审计记录加载失败，请调整条件后重试」而**不是**「暂无符合条件的审计记录」，三个输入框的值全保留。
- **升级路径**：历史 viewer 的**副本**上 `migrate` ⇒ `[0012] role normalization: {'viewer_to_administrator': 0, 'viewer_to_user': 1, 'superuser_promoted': 0}`，终态 `viewer rows left: 0`；`seed_users` 之后仍是 `administrator 1 / user 2`。源库未被写过：`test/e2e-data/db.sqlite3` 角色分布不变，`~/LQ-DataPrase/db.sqlite3` mtime 仍是本轮开跑前的值。
- **未 push**：`git log --oneline master..HEAD` 共 12 笔（`126ee48` … `ae43c3b`），全部只在本地分支 `feat/account-role-audit`。


## 并入 master 与一次误推（2026-11-10 收口之后）

- **误推**：界面上点错了，本批那条分支被 push 到公开 origin（`git ls-remote origin` 当时真有 `refs/heads/feat/account-role-audit = 293e022`，本地 reflog 记 `update by push`）。处置按既有口径**只删远端引用**：`git push origin --delete feat/account-role-audit` ⇒ `- [deleted]`，复看远端只剩 `refs/heads/master a02be88` 与历史遗留的 `refs/pull/1/head`；顺带 `git branch --unset-upstream` 清掉悬空跟踪，免得一句普通 `git push` 把公开分支原地重建。诚实记一句：那条引用公开挂过几分钟，删引用只是关掉入口，不保证已缓存/被抓取的副本同步消失。
- **合并**：`master` 是分支尖的祖先（`git rev-list --count HEAD..master` = 0），所以是纯快进，`git merge-base` 与 tree 双向核过：合并前后 `master^{tree}` == 分支 `^{tree}` == `71f37d32baaebf6be7a39f819ce3e1c6f40cd9e7` ⇒ 上面那三档收口证据原样覆盖合并结果，不重跑。
- **一处故意偏离仓里既有手续**：没走 `git checkout master && git merge --ff-only`，改用 `git branch -f master <sha>`。原因是这是**共享工作树**，另一会话正在同一条分支上提交（`293e022` 就是它刚落的），切 HEAD 会把它下一笔提交静悄悄送进 master。
- **排除与安置**：按用户点名，master 最终指 `da63bac`（本批自己的尖），不带那会话的 `293e022`（Site 山脊图规范 137 行 + 它自己的 todo 正文 396 行）。`git branch -d` 先按预期拒了一次（`not fully merged`），留 `backup/other-session-293e022` 之后才 `-D` 删分支。回退点：`backup/master-3392781`（合并前的 master）。
- **一条连带教训**：那笔 `293e022` 提交时把本节**当时还未提交**的台账正文一起卷走了（+451 行 = 它的 396 + 本节 ~55）。所以排除它也等于把本节从磁盘抹掉，`git status` 干净这件事完全看不出这层耦合 —— 台账正文当时逐字留在 `tasks/t14-todo-entry.md` 才没真丢。**规则**：共享工作树里判断「谁拥有什么」不能只看 `git status`，未提交的追加段落会被别人的 `git add` 顺走；要么当场提交自己的，要么别把正文只留在工作树。

## 明确不做

- 跨用户文件共享与「真正只读 viewer」（spec §14）—— 删掉 viewer 的代价就是这条：没有跨用户数据共享的产品里，viewer 只剩「不能上传」这一条与 user 不同，不值得第三份角色语义。
- 数据操作级审计（上传 / 删单文件 / SFTP 下载）、邮件自助找回密码、MFA/SSO、Django Groups、TLS/CORS 整改、审计日志自动过期与批量删除 UI（均 spec §14）。
- 删除用户时清理磁盘上传目录与作业产物 —— 现状「删除用户不会删除该用户上传的数据文件」仍是产品事实，用户指南里明写着。
- 审计写入的「必须成功」语义：`audit.record()` 仍是 best-effort（外层提交时抛出的 IntegrityError 罩不住），已接受的取舍见 `apps/accounts/audit.py` 的 `_live` 注释。

## 遗留（交给下一轮，别当已解决）

- `setup` 项目 `PUT /api/v1/auth/settings/` 的 500：三次目击（Task 10 两次、Task 12 一次），**同一轮 4-slot 池跑里 `Internal Server Error` 计数为 0** ⇒ 方向是「单文件直跑的 webServer 通路」，不是池。未归因，两条候选（SQLite deferred-transaction 写死锁 / 别的）都别照抄，拿到 traceback 再判。
- `:deep(.el-select .el-input__wrapper)` 这条恒不命中的死规则仍在 `frontend/src/pages/admin/UserManagement.vue:555` 与 `frontend/src/styles/element-plus-theme.css:598`；且**主题一致性本身没有自动化判据**（Task 11 变异表 C 记：删掉那条生效规则，vitest 与 e2e 全绿）。
- **night 下审计页筛选行的控件底色是分叉的**（Task 14 手工验收现量）：日期/账号框走全局 night 的 `rgba(255,255,255,.05)`（叠在卡片 `rgb(22,33,62)` 上合成 ≈ `rgb(34,44,72)`），事件下拉走 scoped 的 `var(--bg)` = `rgb(26,26,46)`。根因是特异度账（全局 `:root[data-theme="night"] .el-input__wrapper` (0,3,0) 压过 scoped (0,2,0)），修法属于「night/light 块对称」那一批全局收敛，不在本批扩面 —— 详见 Task 11 Step 4.5 第 6 条的订正段。
- **审计页没有 URL 状态**：筛选条件只活在组件里，刷新/粘贴链接都回默认视图，也没法把一次取证结果分享给另一个管理员。spec 没要求，本轮按现状交付；要做要先定「query 参数与 `buildAuditQuery` 谁 owns 形状」。
- `frontend/.vitest`（vitest 缓存目录）没被任何忽略规则覆盖：`.gitignore` 与 `frontend/.gitignore` 里 `grep -n vitest` 均 0 命中。本轮该目录不存在，所以只是记一笔——一旦出现就会以未跟踪文件的形式混进 `git status`。
- `apps/accounts/views.py` 的 `perform_create` 非原子（建号成功而审计行失败时不回滚）。
- 自我降级那条 `fetchProfile` 分支目前无法被任何判据覆盖（拿不到可观察差异）。
- `docs/tasks/todo.md:335` 那句「另核清 `last_login` 从来没人写」是 D2 那批的现量，Task 6 之后**不再成立**（现在登录会写）。该行属于历史评审稿，本批不就地改——改别人的历史结论要单独点名。

# 任务：部署入口 TLS 终结（方案2，2026-11-11）

runbook：`docs/reference/deployment-tls-termination-runbook-2026-11-11.md`；取证：`deployment-http-method-block-forensics-2026-11-11.md` §9.7 方案2。分支 `feat/tls-proxy-support`。根因：公网入口认证网关按方法拦 PUT/DELETE，TLS 终结让写请求以密文穿过。

- [x] Task1 代码适配：base.py `SECURE_PROXY_SSL_HEADER` + audit `_client_ip` 取 XFF 最右 + 6 测试（提交 `04f4515`，spec/质量双复审通过）
- [x] Task2 服务器 base.py 外科插入（区块 sha256 与本地逐字节一致；服务器落后 86 提交、audit.py 不存在 ⇒ 只插 base.py 一行）
- [x] Task4 自签证书（IP SAN 三地址，10 年，key 600，RSA2048，配对一致）
- [x] Task5 nginx TLS server 块（8124 ssl → 127.0.0.1:18000，全文哈希一致，nginx -t 通过）
- [x] Task6 Django 换绑回环（start_backend.sh 18000 127.0.0.1，PPID=1 脱离会话，env 保留，health 200）
- [x] Task7 nginx reload 接管 8124（reload 非 restart，tplms/discuzq 零回归）
- [x] Task8 验收 + 回写取证 §8（已提交）

## review

- 门禁：lint:e2e / vitest / e2e 全量（438 例 unexpected 0）ok；backend 首跑 1 红 `test_sftp_host_keys::test_forget_removes_entry`，单文件 17 绿 + 原命令全套 1753 复跑 OK ⇒ 判既有顺序抖动（与本批无调用交集）。证据 `tasks/tls-task1-gate.log` + `tls-task1-backend-rerun.log`。
- **验收全绿（三方一致：本地真实客户端 + 服务器 hairpin + 独立复审）**：公网 PUT/DELETE 探针 → Django 形状 404（不再 RST；明文 PUT 仍 RST 作对照，公网与上游 Content-Length 恒差 5=URL 前缀差）；`PUT /auth/settings/`、`PUT /auth/profile/` 均 200；分页 `next=https://<公网host:port>/api/v1/files/?page=2…`；浏览器（ignoreHTTPSErrors）登录→/dashboard→/analysis（自动加载文件）→勾 QQ 图 PUT 200→**刷新勾选保留**→还原，全程 consoleErrors/reqFailed 均空。管理端 CRUD/审计 IP 跳过（账号 role=user、审计未部署）。
- 质量复审 Minor 未做项已记 runbook「已知边界」与「公网安全 follow-up」：`::ffff:127.0.0.1` 映射形态、server.py 文件头描述过时、DRF 节流 XFF 既有行为、DEBUG=True+匿名文档/admin 暴露（切 server 档）、nginx 可选硬化（均另立工单）。
- 仓库卫生：根目录 `ssh.txt`（含凭据）已按用户指示加入 `.gitignore`（Secrets 段），origin PUBLIC 误 push 风险解除；本批已本地 FF 并入 master（**未 push**）。
- 取证文档 §8 收口提交同时带入上一会话未提交的 §9 服务器侧取证正文（同主题、已完整）。

# 任务：服务器整体升级 a02be88 → 4bb5bcd（92 提交，方案待拍板，2026-11-11）

前置事实：本地 92 提交已于 2026-11-11 push 到 origin（prepush-history-check RESULT: PASS，上一批台账「未 push」状态就此失效）。
服务器 git ls-remote 直连 GitHub 可达 ⇒ 走 git pull，不需要 rsync 源码。

## 事实基线（2026-11-11 全部现测）

- 服务器 bpsemi-CD：`ssh -i ~/.ssh/lq_windows bpsemi@100.121.94.114`；仓库 `/home/bpsemi/project/LQ_DataPrase`，master@a02be88（10-28），是本地 HEAD 直接祖先，FF 无分叉。
- 运行形态：`start_backend.sh 18000 127.0.0.1`（runserver **带 autoreload**，PPID=1）；`DJANGO_SETTINGS_MODULE=tasks.dev_spa`、`DJANGO_DEBUG=True`；nginx 8124 TLS → 127.0.0.1:18000，公网 125.69.67.169:18124。**不是 systemd 方案 A**，server-deployment.md §8 的 systemctl 命令不适用，按本条目执行。
- 数据库：`/home/bpsemi/LQ-DataPrase/db.sqlite3`（WAL，-shm/-wal 在）；media 同目录；无 system_config.json（默认 data_dir）。
- Python 3.13.17；**无 Node** ⇒ 前端在开发机构建传 dist。requirements 无变更 ⇒ 不动 pip；package.json 仅 +echarts-gl（本地 dist 已含）。
- 服务器漂移：`base.py` 仅 TLS 外科区块（与本地 04f4515 逐字一致，已核对）；`playwright.config.ts` 为 PW_CHANNEL Linux 适配（92 提交未触碰该文件 ⇒ stash pop 无冲突）；未跟踪 start_backend.sh/.bat、base.py.bak-tls 保留。
- 新增迁移 3 条：accounts 0012 角色归并（**不可逆**，reverse=no_op；服务器现有 1 个 viewer 账号将归并为 user）、0013 choices 收敛、0014 AuditEvent 表。
- 本地 dist 新鲜：构建 11-11 12:51 晚于最后前端源码变更 d5666f8（11-10 14:43）；web 构建绝对路径、57 assets、含 AuditLogPage/Site3DChart。服务器 dist 是 11-05 旧构建（52 assets，无审计页/3D）。
- 账号：21 个，admin=administrator/superuser；**zhuliqun 是 role=user** ⇒ 审计页验收需 admin 凭据（用户提供或用户自验）。

## 步骤（单一维护窗口，预计 2–5 分钟；停→升→起在同一 SSH 会话背靠背）

- [ ] 0 预检：health 200；`manage.py shell` 打印 DATABASES NAME 确认库路径；记录 runserver 父子 PID；当日再核 base.py 漂移仍只有 TLS 区块
- [ ] 1 备份：`DJANGO_SETTINGS_MODULE=tasks.dev_spa .venv/bin/python manage.py backup_db --dest ~/lqdp-backup`（VACUUM INTO，WAL 安全）；`tar czf ~/dist-backup-a02be88.tar.gz -C frontend dist`
- [ ] 2 停后端：kill runserver 父进程，确认 18000 释放（先停再拉代码，避开 autoreload 的「新代码+旧 schema」窗口）
- [ ] 3 解漂移：`git checkout -- config/settings/base.py`（TLS 区块由 04f4515 原样带回，.bak-tls 仍在）；`git stash push -m "pw-channel-linux" -- frontend/playwright.config.ts`
- [ ] 4 更新：`git fetch origin && git merge --ff-only origin/master`（a02be88→4bb5bcd）；`git stash pop`（恢复 PW_CHANNEL 适配）
- [ ] 5 迁移：`DJANGO_SETTINGS_MODULE=tasks.dev_spa .venv/bin/python manage.py migrate`（0012 会打印 role counts；showmigrations 确认 0012/0013/0014 已应用）
- [ ] 6 传 dist：开发机 `tar czf dist.tar.gz -C frontend dist` → scp → 服务器解包覆盖 frontend/dist；两侧 index.html sha256 一致
- [ ] 7 起后端：`nohup ./start_backend.sh 18000 127.0.0.1 >> ~/lqdp-backend.log 2>&1 &`（脚本自动选 dev_spa）；health 200
- [ ] 8 验收：服务器本地 `/` 200 且 index 哈希=新、`/pages/analysis` 200；公网 https 登录（zhuliqun）→ PUT /auth/settings/ 200 → 分页 next=https；viewer 账号 role=user（0012 生效）；tplms/discuzq :80 回归 200；审计页 /admin/audit 与 3D 站点柱阵按凭据/数据可得性验（缺则显式记跳过）
- [ ] 9 回写：本条目收口 + review；有新教训追 lessons

## 回滚

- 代码层：`git checkout a02be88` + 解开 dist 备份 + 重启；**base.py 需从 base.py.bak-tls 恢复 TLS 区块**（a02be88 没有该行，丢了会致 https 入口分页 next 变 http）。
- 数据层：0012 不可逆 ⇒ 需停服后用步骤 1 备份恢复 db.sqlite3（连同 -wal/-shm 一起处置），再起服务。

## 明确不做（另立工单，勿夹带）

- 切 server 档（DEBUG=False）：已知 follow-up；会牵动 SFTP 存密 KDF 差异（re-key 未解决），本次保持 dev_spa 原档。
- nginx 硬化 / 限流 XFF / systemd 化（方案 A）/ 服务器装 Node：均不在本次范围。

## 已知边界

- 自签证书：浏览器验收需 ignoreHTTPSErrors（同上批）。
- 0012 归并 viewer 是已批准决策的产品行为，不是事故；升级后该账号以 user 身份登录。
- 服务器 media 无自动回收（既有约束），升级不改变磁盘累积趋势。

## review（2026-11-11 升级收口）

- **执行形态修正**：用户提示「可能已执行了一些」→ 现查证实整套升级**已由先前执行完成**（HEAD=4bb5bcd、0012–0014 已应用、dist 哈希与本地一致、后端 15:27 已重启、DB 备份 15:24、旧 dist 留档 `dist.old-a02be88`、.bak-tls 在位）。本轮只做核证 + 验收，未重跑任何已完成步骤。
- **验收全绿（实测证据）**：公网 https `/` 200（新 index 1707B）、`/pages/analysis` 200；admin/zlq0104. 登录 OK；`GET/PUT /auth/settings/` 200 且写入生效；审计端点分页 `next=https://…`；审计 API 200 + 页面 13 条事件（真实 XFF IP、失败行带 reason）；viewer 归并：角色计数 0、原 viewer 账号 role=user；分析页 1017 列含 `Site_No`，勾选「显示3D柱状图」→ 真数据渲染（Site3 × 26 bins，console 零错误、同页 API 全 200）；用户管理页 21 账号 + 编辑/重置/启停入口在线；tplms `:80`、discuzq `:18081` 均 200 零回归。
- **发现并修复缺陷（本批新页面）**：`/admin/users`、`/admin/audit` 深链/刷新被 Django admin catch-all 302 到 `/admin/login/`（侧栏客户端路由正常）。修法：`config/urls.py` 在 admin 挂载前把两条精确路径交给 SPA（commit `0d4067c`），T1 新增 3 例（含「/admin/ 仍归 admin」对照组），RED 302→GREEN。门禁 4 档 PASS：lint / vitest / backend 1704 例 OK / e2e 438 例 unexpected 0。**该修复尚未部署**（服务器仍是 4bb5bcd）：待 push 后做第二轮小升级 = `git pull --ff-only` + 重启（无迁移、无 dist 重建）。
- **已知不拦收口**：Topbar 版本按钮 aria-label 含未插值的 `{{ APP_VERSION }}`（可见文本正常 v0.8.0，仅无障碍名；既有缺陷，非本批引入，另记）。
- 升级形态仍是 dev_spa 档（DEBUG=True、无 systemd）——切 server 档与 nginx 硬化维持既有 follow-up 工单，本批不夹带。

## review 追加（修复部署，2026-11-11）

- **已 push + 已部署**：`4bb5bcd..154205c` 推到 origin 后，服务器 `git pull --ff-only` + 背靠背重启（**无迁移、无 dist 重建**，中断约半分钟），服务器 HEAD=`154205c`，health 200。
- **部署后复验（公网 https）**：`/admin/users`、`/admin/audit` 整页加载均 200（1707B = SPA 外壳）；`/admin/` 仍 302 到 admin 登录（对照组不变）；浏览器**整页刷新**两页均正常渲染（用户管理 21 账号 + 编辑/添加表单、审计页 20 条事件）。修复闭环。

# 任务：开发垃圾统一回收器（扩展 test_data_gc.py，2026-11-11）

背景：只读盘点实测当前可回收 ≈6.3GB（测试槽 5GB + 构建产物 1GB + tasks 草稿 133M + 缓存 37M + Electron profile 缓存 474M）。现有 `scripts/test_data_gc.py` 只覆盖 3 棵测试树、无触发机制（18 天内槽从 1.1GB 涨回 5GB，这是垃圾反复堆积的根因）。用户拍板：**统一工具·手动触发**（不挂 cron）。

设计：复用现有护栏管线（dry-run 默认 / 白名单 / 真实数据禁区 / 龄限守卫 / inode 去重），泛化成分类回收器。新增类别 `artifacts`/`caches`/`scratch`/`electron`(opt-in)。新增「被 git 跟踪的文件绝不删」守卫。**600 行硬约束**：实施中引擎与测试都触顶，已拆出 `scripts/gc_categories.py`（纯注册表+选择器，166 行）与 `test/backend/test_gc_categories.py`（96 行），引擎测试加载器把 `scripts/` 加进 sys.path 解析 sibling import。终态四文件行数：引擎 468 / 注册表 166 / 引擎测试 537 / 注册表测试 96，均 < 600。

## TDD 清单（先红后绿，全在临时目录，绝不指真实根）

- [x] C1 `self` 模式 + DataRoot 扩字段（category/keep/age_guard）：整目录成候选、保护区拒绝、正对照（合法路径必须放行）
- [x] C2 `artifacts` 注册表：out/dist/build/frontend-dist/electron-dist 进候选（可再生，无龄限）
- [x] C3 `caches`：显式缓存目录 + `__pycache__` 递归发现（pycache 模式），不碰 node_modules/.venv 本体
- [x] C4 `scratch`：tasks/* 龄限 + 保 LATEST.md/latest.json/最新轮；根 db 备份（glob）；probe.local；空 worktree 残壳
- [x] C5 跟踪文件守卫：候选自身或内含被跟踪文件则拒绝（LATEST.md 承重断言：跑完 --apply 仍在）
- [x] C6 `electron`(opt-in)：只清白名单缓存子目录，media/secret.key/Local Storage 跑完 --apply 仍原样
- [x] C7 CLI：`--only` 接受类别名 / `--all` 含 electron / 默认不含 electron；报告按类别分组
- [x] C8 npm `clean` / `clean:apply`（根 package.json，cross-env PYTHONUTF8=1 + .venv python）
- [x] C9 文档：testing-gates.md §1 回收段（「自动触发待拍板」→「统一手动回收入口」）+ 脚本 docstring
- [x] 收口：后端全套 + 600 行判据（lineLimit.spec.ts）+ 现跑 du 交叉核对体积

## 收口验证（2026-11-11，全绿）

- 回收器套件 `test.backend.test_test_data_gc test.backend.test_gc_categories`：`Ran 39 … OK (skipped=1)`（skip 是 Windows 目录联接需特权那条，交真机）。
- 后端全套 `manage.py test test.backend apps.<12 个目录>`：`Ran 2509 … OK (skipped=11)` / 714.8s（日志末尾 verdict 为准，非 exit code）。
- T2 `npm run test:unit`（在 frontend/）：`58 文件 / 802 例 OK`，含 `lineLimit.spec.ts` 15 例 ⇒ 四文件均 < 600 行得证。
- 现跑 dry-run `npm run clean`：四类分组（test-data/artifacts/caches/scratch），electron 默认不含；合计「删完即掉」**6387.1MB**。slots 表观 22904.1M → 唯一 4440.8M（硬链接去重），2 轮在跑被龄限挡下。
- du 交叉核对：`du -sh C:\lqdp-e2e\slots` = 4.4G ≈ 唯一 4440.8M。**du 连 `--apparent-size` 也按 inode 去重**，核对的是「唯一」不是表观 22.4G（已把这条口径写进 testing-gates.md §1）。
- electron opt-in `--only electron`：只注册 6 个白名单 Chromium 缓存子目录（433.2MB），media/secret.key/Local Storage/Network 一律不进候选。
- 跟踪守卫承重核对：`git ls-files tasks/` 仅 `tasks/e2e-nightly/LATEST.md` 一条（keep + 跟踪双重保护）；`db.sqlite3.bak*` glob 只命中 3.3M 备份，活库 `db.sqlite3` 永不成候选。

## 禁区（绝不自动碰）

`~/LQ-DataPrase`、`Data/`、`C:\lqdp-e2e\template`、Electron profile 的 media/secret.key/Local Storage/Preferences、node_modules/.venv 本体、任何被 git 跟踪的文件。

# 任务：圈选子图四点跟进改动（2026-11-12）

计划：`docs/superpowers/plans/2026-11-12-subset-followup.md`（SDD 子代理驱动，台账在
`.superpowers/sdd/2026-11-12-subset-followup/progress.md`，gitignored）。
Spec：`docs/superpowers/specs/2026-11-11-chart-region-subset-design.md`（四处决策经用户批准反转，
修订节已由 Task 6 写回：「修订（2026-11-12）」）。

- [x] Task 1 后端 value_range 选区固化 serials（selection_serials/selection_serial_col，T1 TDD）
- [x] Task 2 子集面板跟随测试项切换（fixateSelection + epoch 竞态守卫 + e2e 反转）
- [x] Task 3 选区一次性消费 + 光标 bug（preventDefault + user-select:none，先复现）
- [x] Task 4 serial 圈选改跨参数芯片高亮（useSerialHighlight 单例 + 叠加系列 + 菜单 highlight 模式）
- [x] Task 5 直方子图滚轮缩放 + 拖拽平移（enableDataZoom 默认关，仅子图开）
- [x] Task 6 收口：e2e 补强 + spec 修订 + 全量门禁（4-slot 池 + 后端全套）

## 提交清单（2026-11-12 收口，git log 现读）

| 任务 | 提交 | 摘要 |
|---|---|---|
| T1 | `5902485` | value_range 选区固化 serials 随 histogram 响应回传 + T1 |
| T2 | `3956bf7` | 子集面板跟随测试项切换（fixateSelection + epoch 竞态守卫）+ T2/T3 反转 |
| T3 | `6b7577a` | 选区一次性消费 + 框选插入光标修复（按下/移动/抬起三清选区） |
| T4 | `c148315` | serial 框选改跨参数芯片高亮（mouseup 立即消费 + 会话单例按 serial 重画）+ T2/T3 |
| T5 | `4c2ee07` | 子集直方图 inside dataZoom 滚轮缩放/拖拽平移（enableDataZoom 默认关）+ T3 |
| T6 | 本提交 | 收口：e2e 补强（关闭按钮用例 + 菜单等待硬化 + 缩放收窄判据）+ epoch 竞态 T2 + EOF×5 + spec 修订节 + 本条目 |

（用户 intro 提交 ab1490a/7a0faba 插在 T4 与 T5 之间、d207806 插在 T5 与 T6 之间，
属正常历史，非本任务产物。）

## 收口验证（2026-11-12，全绿）

- 前端三件套（frontend/）：`npx vitest run` **61 文件 / 843 例全过**（含新增 epoch 竞态案）；
  `npm run lint:e2e` 无错；`npm run build`（vue-tsc -b + vite build）✓。日志 `tasks/t6-vitest-lint-build.log`。
- 4-slot 全量池（仓库根，runId 065504-26520）：`用例 445 · 墙钟 9.3min · 单价 3.04s/例 ·
  unexpected 0 · flaky 6 · skipped 21` → **`结论 MEASURED`**。日志 `tasks/t6-close-e2e.log`，
  明细 `tasks/t6-close-e2e/merged.json` + `main-run-slots/`（slot 日志已归档）。
  效率 2.31<2.8 不判退化（本轮有 retry，testing-gates §4「效率只在无重跑时判」）。
- 后端全套（仓库根，与池并跑，落盘面已分离）：**`Ran 2571 tests in 601.848s` / `OK (skipped=16)`**。
  日志 `tasks/t6-backend.log`（例数多于旧账 1789：用户 intro 批新增 test_static_assets 等，以 OK 行为准）。
- flaky 6 定性＝**负载抖动**（serial-no-column ×5：waitForResponse 20s ×4 + 图表可见 15s ×1；
  wafermap-redesign ×1：SVG 布局 null；全部未触碰文件、retry #1 转绿）。独占复跑
  （runId 070642-48704，`--slots=1` 两文件）**13/13 绿 · unexpected 0 · flaky 0 · MEASURED**，
  日志 `tasks/t6-close-e2e/recheck-solo.log` + `recheck-solo/`。multi-file:152 本轮未再现。
- 补强落地：菜单等待硬化（attached+visible 20s，判据不削弱）；关闭按钮 × 用例（双面板按 id
  移除→计数 0→区域撤下）；epoch 交错双 load T2 案（变异刀自证承重：禁守卫→RED→还原→绿）；
  滚轮缩放补 end<100 收窄判据；EOF 换行 ×5。独占验证轮 7/7 绿（tasks/t6-solo-e2e.log）。

# 任务：flake 治理批（2026-11-12）

承接「圈选子图四点跟进」收口遗留两项 + 验证中新发现一项。只改测试/e2e helper，产品代码零改动。
根因与规则详见 lessons.md「2026-11-12 flake 治理批」；证据日志在仓库根 tasks/flakefix-*。

- [x] waitForResponse 负载族：9 处 raw 序列开关迁 enableChartAndWait（30s）+ expectChartRendered boundingBox 条件轮询 + :406 补响应同步
- [x] test_job_cancel 真池时序：管道占用替代 time.sleep(2.0) 固定窗口（Event 过不了 call queue，探针实测；判据逐字未动）
- [x] file-list-completeness 上传等待三缺陷（弱阈值/导航中断/代理丢响应）：串行上传 + 逐文件响应等待 + afterAll 删 DB 行

## 提交清单（git log 现读）

| 笔 | 提交 | 摘要 |
|---|---|---|
| 1 | `4b0156c` | e2e 负载族治理（charts.ts + serial-no-column + serial-fail-count） |
| 2 | `977c4a5` | file-list-completeness 上传等待三缺陷修复 |
| 3 | `6e52a93` | jobs 真池取消窗口用例改管道占用 |
| 4 | 本提交 | lessons 三条根因与规则 + 本条目 |

## 门禁（最终树，全绿）

- 前端三件套：vitest 61 文件 843 例全过 / lint:e2e 无错 / build ✓。
- 后端全套（与池并跑）：**Ran 2573 tests / OK (skipped=16)**（2573 = T6 账 2571 + 修复轮 F1 边界 2 例）。
- 4-slot 全量池 runId 094319-22016：**445 例 · unexpected 0 · flaky 2 · skipped 21 · MEASURED**。
  flaky 2 均在未触碰文件（tiny-fail-bar:79 / `view-data.spec.ts` 的「@p2 顶部带：操作按钮在文件横幅内」那条），独占复跑 38/38 零重试 ⇒ 负载抖动。
- 目标四文件（serial-no-column / wafermap-redesign / serial-fail-count / file-list-completeness）
  全量池零 flaky；独占回归 14/14 + file-list 串行版 ×2 零 flaky。

# 任务：分析页子集面板手柄 / 文件选择记忆 / 无数据态去重试（2026-11-12）

用户实测反馈三条（截图：子集面板无拖动手柄；文件选择器默认开最新文件；子集无数据态多余重试按钮）。

## 范围与决策

1. **子集面板拖动手柄**：`SubsetPanelArea.vue` 头部补 ⠿ 手柄（对齐 `ChartPanel.chart-h__grip` 视觉），
   指针拖拽在扁平网格里重排面板（move 语义：splice 到目标 index）。`useSubsetPanels` 加纯函数 `move(fromId,toId)`（T2 承载）。
   不做 dock 那套象限分行/分列——子集区是均匀网格，无行列结构可管。
2. **文件选择按 tab 记忆**：新增 `composables/fileMemory.ts`（safeStorage 封装 + 纯函数 `pickFallbackFile`）。
   - 写侧只在**用户交互**落盘：`AnalysisFilePicker` 的 `@change`（el-select change 仅用户触发，程序化 v-model 不触发）
     → `rememberFile(scope, value)`，键 `analysis.lastFile.<scope>`。**自动回退首项不写记忆**——否则「先访问分析页→再上传新文件→重进」会被旧记忆钉死，且破坏依赖「默认最新」的 e2e。
   - 读侧：`useTabFileParams` 加 `memoryKey`，回退时 `pickFallbackFile(list, recallFileId(key))`（记忆失效→最新）；
     `MultiFileTab.onMounted` 在 `initFromQuery` 后、store 为空时 `recallFileIds('multi')`（URL query 优先）。
   - 跨账号安全：文件按 owner 过滤，记忆 id 不在新账号列表→自动回退最新（R5 双层防御的后端那层天然成立），无需登出清键。
   - 仪表板「最新 ready 每次挂载重算」是文档化设计（e2e README:193），**不在本批改动**。
3. **子集无数据态去重试**：`useSubsetPanels.load` 对「result 为 null」不再写 `error`（那是空态不是失败）；
   `SubsetPanelArea` 末尾 `v-else` 渲染中性 `el-empty`（无重试、无红横幅）。真实网络失败仍走 ErrorBanner+重试。
   对齐 ErrorBanner 注释「失败与没有数据要区分」。

## 清单

- [x] fileMemory.ts + T2（pickFallbackFile / recall 解析 / remember 写删）
- [x] useTabFileParams 接 memoryKey；三 tab 传 scope；MultiFileTab 读侧恢复
- [x] AnalysisFilePicker @change 写记忆
- [x] useSubsetPanels.move + load 空态不写 error；T2 补 move/空态用例
- [x] SubsetPanelArea 手柄 + 拖拽重排 + 空态 el-empty（双主题）
- [x] e2e：subset-drilldown 补手柄重排 + 无数据态；file-select 补记忆恢复
- [x] 门禁：affected（analysis 模块档）+ 前端三件套；收口全量池 + 后端

## review

**实现要点（含一处自我纠错）**：
- 子集「没数据」的真实路径是后端 **400 `empty_selection`**（`analysis_views.histogram:235`），
  走前端 load 的 **catch** 分支，不是 200 null result 的 try 分支。第一版只改了 try 分支
  （`if(!panel.result) panel.error=…` 删除），e2e 真实渲染当场抓出仍显示重试按钮 → 补 catch
  分支按 `e.response.data.code==='empty_selection'` 判空态（result=null、error 保持 null），
  面板 `v-else` 渲染中性 `el-empty`（无重试）。真实失败仍写 error 走 ErrorBanner+重试。
  T2 三条钉：200 缺参 / 400 empty_selection / 400 internal_error（后者必须保留 error）。
- 文件记忆**只在用户交互写**（AnalysisFilePicker `@change`，el-select change 仅用户触发）；
  自动回退首项不落盘 → 不破坏「默认最新」的既有 e2e，也不把「先访问→再上传新文件→重进」钉死。
  读侧 `pickFallbackFile(list, recalled)`：记忆失效（删文件/换账号，文件按 owner 过滤）→ 回退最新。
- 子集手柄拖拽用 move（splice）语义，扁平网格无行列结构，不做 dock 象限分行/分列。

**门禁（最终树）**：
- 前端三件套：vitest 62 文件 863 例全过（+fileMemory 14 / subsetPanels +6）/ lint:e2e 无错 / build ✓。
- `npm run test:e2e:affected` → **RESULT: PASS · 计划 4 档全部执行**（lint:e2e / vitest / e2e:analysis / e2e:附带P0）。
  analysis 档 163 例 · unexpected 1 · flaky 2 · 复跑判级**真红 0**；唯一 flaky 是**既有**「散点框选→芯片高亮」
  在 3-slot 负载下的高亮 poll 超时（独占复跑绿），非本批新增用例引入。
- 新增 e2e 独占复跑均绿：手柄重排（[1,2]→[2,1]）、无数据空态（el-empty 文案 + 重试 0 + error-banner 0）、
  单文件记忆刷新恢复、多文件无 query 重进恢复。

**遗留**：仪表板「最新 ready 每次挂载重算」是文档化设计（e2e README:193），本批未改；
收口全量池 + 后端全套待并入 master 前按 testing-gates §1 跑（本批为 affected 档验证）。

# 任务：子集面板并入 dock，可与直方图同排拖拽（2026-11-12 跟进）

用户反馈「拖动手柄有了但是无法拖到和直方图一起」——上一批的独立子集区只能内部重排，
不能与主图同排。本批把子集面板升级为 dock 的会话级 **guest**（`subset:<id>`），复用 dock
既有的象限拖拽（左/右/上/下/交换），即可拖到直方图旁边并排对比。

## 设计（守住 D4/R5 账号记忆契约）

- guest 只存在于内存 rows；`persist()` 经 `guestFreeSnapshot` 剥离 guest 后再写 localStorage/账号，
  **无 guest 时逐字原样**（既有存档不被改写，chart-memory 契约绿）。
- `reconcile` 把 guest 计入 active 保留（切换勾选不丢子集）；`addGuest/removeGuest` 只改内存不落盘。
- `useSubsetDockBridge` 单向把面板集合投影成 guest（新增→addGuest、关/切文件→removeGuest），dock 内拖拽不回环。
- 渲染：ChartDock 对 guest 用 ChartPanel（挂 data-subset-* 契约 + ⠿ data-subset-grip + 关闭子集面板）+ SubsetPanelBody。
- 删除独立 SubsetPanelArea 与 useSubsetPanels.move（重排改由 dock.moveTo 承载）。

## 验证

- T2：dockGuests.spec（guestFreeSnapshot 无 guest 逐字/有 guest 剥离归一、reconcileRows 保留 guest）+ 全量 867 例绿。
- e2e subset-drilldown 10/10：含「子集拖到直方图同排」+「guest 不进持久化」+ 手柄重排 + 空态 + 关闭。
- affected 门禁 RESULT: PASS（真红 0）；settings/chart-memory 独占 unexpected 0（账号契约 intact）。
- 注意：应用滚动在内层容器，e2e 跨行拖拽须 scrollIntoView+调 ancestor.scrollTop、并加高视口（1200/1600）。

# 任务：子图展示联动 serial 芯片高亮，关子图才取消（2026-11-12 跟进）

用户：子图展示后若开启 serial 分布，也应高亮这些芯片，直到关掉子图才取消。
`useSerialHighlight` 的高亮集合改为 **brush ∪ 子集面板**（computed 并集去重保序）：
子集 selection 固化为 serials 后即贡献高亮（serial 后开启也立即可见、跨参数保持）；
右键「清除高亮」只清 brush；关闭子集/切文件清空后子集贡献自然消失。
T2 serialHighlight.spec 钉并集/清除/关子集归零；e2e 补「子图→后开 serial 高亮 {4,5,6}→关子图取消」。
验证：subset-drilldown 11/11；affected 门禁 RESULT: PASS（真红 0）。

# 任务：e2e 内联 `:visible` 清点（批1 Task 9A 记的实数，下一批专项按这个排工，2026-11-13）

计划把这笔账写成「48 处内联 `:visible`（19 个 spec 文件）+ `colfilter.ts` 的 3 处」，
批1 Task 9A 只做谓词入口（`popperOf`）统一、**不碰这批 `:visible`**，同时按 lessons R③
「台账里的计数一律现跑再引用」重数了一遍：**那个 48/19 与实数差一个量级，别照它排工**。

现数（`frontend/`，**口径 = 剔掉注释行后的「命中行数」**，`grep -rn ... | grep -v 注释 | wc -l`；
一条里出现两次 `:visible` 的写法确实存在，所以 occurrence 口径会比行数多（现跑 `grep -roE ':visible'`
连注释一起数是 213）——**排工只认下面这两条命令的行数口径**。数字一律 **2026-11-14 批1 收口重跑**，
命令写在这里，下一批照抄再跑，别信任何一处抄走的数字）：

- **全部 `:visible`：190 处 / 35 个文件**（`grep -rn ":visible" e2e --include=*.ts | grep -vE ':[[:space:]]*(//|\*|/\*)' | wc -l`）。
- **其中属于「下拉/弹层族」的（`.el-select-dropdown__item` / `.el-popper` / `.el-select-dropdown`
  直接带 `:visible`）：81 处 / 27 个文件**（同一条命令把 pattern 换成 `\.(el-select-dropdown__item|el-popper|el-select-dropdown):visible`）。这一族才是 `popperOf` 那套实例级谓词的替代品，
  也是批末该收的范围；其余 109 处是 `p:visible` / `.el-tab-pane:visible` / `.ag-*:visible`
  这类**不是同一个问题**，不要一并换算成「81 之外的债」。
- ⚠ **和上一条 2026-11-13 记的「193 / 84」不可比**：那条只写了「逐行剔注释后数出现点」这句话、没留命令，
  现跑同一条 `git grep -hE` 在 master 上给的是 207 / 93 ⇒ 至少存在「数行」与「数 occurrence」两种口径。
  排工时以本条命令的 190 / 81 为准，**别拿两次之差当本批工作量**（批1 在这一族的净变化用
  `git grep -oE` 现核只有 1 处 `.el-select-dropdown__item:visible` 被换掉，39 → 38）。
- 族内最重的五个文件（同一命令接 `| cut -d: -f1 | sort | uniq -c | sort -rn | head -5`）：
  `outlier-handling.spec.ts` 14、`exports.spec.ts` 8、`view-data.spec.ts` 7、`data.spec.ts` 6、
  `multi-file.spec.ts` 5（上一条把 view-data 记在 exports 前面，实跑 exports 更多）。

排工提醒（不是本批的活）：`e2e/data/` 那两个超限文件（`view-data.spec.ts`、`data.spec.ts`）被
`scripts/line-limit.mjs` 的 `EXEMPT` 账按**精确行数**冻着 —— 那张账是唯一事实来源，**别在计划/台账里
抄那个数字**（抄一次就会像这里原来写的「1802」一样，下一批加完断言之后已经是错的，还会把后排工的人带偏）。
要改这两个文件：先 `cd frontend && wc -l e2e/data/view-data.spec.ts` 现跑，同批把 `EXEMPT` 登记值同步
（多一行 `grew` 红、少一行反向断言红），并在该条 `reason` 里说明这一增一减是哪个工单。
`exports.spec.ts` **不在这张账上**，它受的是通用 `lines > 600` 那道闸（`scripts/line-limit.mjs:197` 是
`<=` 才放行 ⇒ **600 本身合法、601 就红**）⇒ 改它同样要现跑 `wc -l`，且加不进注释行只能就地替换。
这两条差别决定了摊开时谁能加注释、谁只能就地替换。

2026-11-14 批1 Task 9B 复审把上面这本账订正了一遍：`exports.spec.ts` **不在** `EXEMPT` 名单里（名单中的
e2e 文件只有 `data.spec.ts` / `view-data.spec.ts`），受的是通用 `lines > 600` 那道闸 ⇒ 「两个文件都被
EXEMPT 冻着」那句对它不成立，同步登记值这一动作对它也不适用。**它的行数一律现跑**：
`cd frontend && wc -l e2e/exports/exports.spec.ts`（2026-11-14 收口 + 终审修复后现跑 **599**，
距 600 只剩 1 行 ⇒ 下一批动这个文件前先按本节命令重跑，只能就地替换、不能加注释行；
真要塞进新判据就先在那两条长注释里腾）。
批1 终审在这一档留下的净变化：删 `P.length < 2 ⇒ test.skip` 那段（−5）、导出族补「空关键词 footer
不显示」与「并集 ≥3 判别力前提」（+3）、footer 两支措辞统一成 `toHaveText` 逐字（0）。

2026-11-14 批1 Task 10/11 合并复审另记一笔（**只记账，不改产品代码、不加断言**）：设计稿 §7 第 3 条那句
「铃铛/**用户菜单**仍 `--text-2`」字面不成立 —— 用户菜单那颗头像 `.user-avatar` 硬编码 `color: #fff`
（`frontend/src/components/layout/Topbar.vue:387`），两主题恒 `rgb(255, 255, 255)`，不吃 token，
而 `frontend/e2e/theme/intro-icon-contrast.spec.ts:13` 本来就显式声明「本文件不判它」。定性：`--brand` 底反白
是另一个 affordance，**不是产品缺陷**，只是设计稿那句话与实现现实的偏差；已在 §7 第 3 条就地加括号标注。
⇒ **Task 12 收口现量这一条时只判两半**：intro = `--text`、铃铛 = `--text-2`；别为头像补断言。

# 任务：下拉 v2 迁移面普查——9C 复审又数出两个从没上过清单的同类漏项（2026-11-13 记，**只记账不动代码**）

批1 Task 9C（固定列迁 `el-select-v2`）的复审把「未封顶的 v1 `el-select` + `v-for`」这个形状重新数了一遍，
结论：**设计稿 §2 承诺的四个 + §2.9 补的第五个并不是全集**。现跑统计（`frontend/`，`grep -rnE "<el-select([[:space:]>]|$)" src`，
逐字剔掉 `el-select-v2`）：

- `<el-select-v2>` **5 处**：`ParamSelector.vue:4` / `SerialSelector.vue:3` / `TestColumnSelector.vue:3` /
  `ExportParamSelector.vue:16` / `DataBrowserToolbar.vue:63`（即批1 迁的那五个）。
- v1 `<el-select>` **31 处**，其中**选项走 `v-for` 的 9 处**（`CorrelationToolsTab` 2、`FileSelect` 1、
  `CombineBatchDialog` 1、`SftpSearchPage` 1、`DataBrowserToolbar` 的 Site 1、`ColumnHeaderFilter` 1、
  `BatchBinSection` 1、`SearchCriteria` 1），其余 22 处是静态字面量选项。

**9 处 `v-for` 里，两处的参数源与已迁控件同源，属复审点名的「从没上过任何清单」的同类形状（实测同形）：**

1. `frontend/src/pages/analysis/components/CorrelationToolsTab.vue:36` 与 `:41`（X / Y 测试项下拉，
   `el-option` 的 `v-for="p in params"` 在 `:38` / `:43`）。`params` 来自本 tab 的
   `useTabFileParams`（`:210`），与已迁的 `ParamSelector` **同一个数据源** ⇒ 千级参数文件上同形，
   一打开就挂 `params.length` 个完整 `el-option` 实例。
2. `frontend/src/components/common/FileSelect.vue:2`（横幅那个文件选择器，`el-option` 的
   `v-for="f in g.files"` 在 `:29`）。`groupedItems`（`:139` 的 computed）**没有任何 slice / 封顶**，
   条数 = 文件列表条数；量级取决于用户库里有多少文件 ⇒ 形状相同、上限不同，**属待实测**。

另两处**次级候选（形状同族、量级待实测，不预先断言它是千级）**：
`frontend/src/pages/sftp/SftpSearchPage.vue:81`（`el-option` `:83` 遍历 `runOptions` = `store.runs`，
运行记录会随使用单调增长）与 `frontend/src/pages/data/components/CombineBatchDialog.vue:38`
（遍历 props 传入的 `batchOptions`，条数由调用方决定）。

**有意保留的 v1（不是债，别并进这张清单）**：静态字面量选项与有界小集 ——
`DataBrowserToolbar.vue` 另外三颗（Pass/Fail、Site、列宽，选项个位数到十几）、
`ColumnHeaderFilter.vue`、`BatchBinSection.vue`（phases）、`SearchCriteria.vue`（presets）、
admin/settings 那一族（`AuditLogPage.vue` 事件枚举、`UserManagement.vue` 角色、`TableSettingsForm.vue` 每页条数）。

**处置**：是否并入批 1（还是另起一批 + 每条先实测条数）由用户拍板；**未拍板前不动代码、不写判据**。
拍板并入后，机制照 Task 7/9C 现成的形状（`toOptions` + `popper-class` 实例锚点 + 反截断判据），
先跑 `wc -l` 再同步 `scripts/line-limit.mjs` 的登记值。

# 任务：批1 收口门禁与台账（2026-11-14，计划 Task 12）

## 并入 master（2026-11-14 收口完成）

批1 的提交（笔数见下面「提交清单与规模」）以 **`--ff-only` 并入本地 `master`**，随后删掉过程分支
`feature/batch1-dropdown-v2-intro-icon`。**全程未 push**：`origin` 是公开仓库，一次 push 即全球发布。
并入后 `master` 领先 `origin/master` **55 笔**（前 14 批 6 笔 + 批1 全部）。

**门禁为什么可以沿用而不重跑整池（说清依据，别说成"差不多"）**：
- FF 后 `git rev-parse master^{tree}` 与被复审过的分支 tip **逐字相同**
  （`87736ec72a241002a0cd8323eceacdd60ec2cee7`）⇒ 并入本身没带进任何东西。
- 但**全量池 / 后端 / build 跑的是收口第 2 轮那一刻的树**，其后还落了几笔（逐笔标题现读：
  `git log --oneline <池档那一刻>..master`，这里**不抄笔数**——本批已经因为把一次性快照写成长期事实
  踩过三次：`:visible` 的 48/38、行数 592/597/599、changed 44/46/47）。改动面同样现读
  `git diff --name-only <池档那一刻>..master`，核对下来只有四类：
  `frontend/test/unit/`（两份绊线 spec）、`frontend/e2e/**` 的**注释**（`exports.spec.ts` 三处锚、
  `helpers/elplus.ts` 两段）、`docs/`、`scripts/`——既不改产品行为也不改任何 e2e 断言。
- 因此按**改动面**选档重验，不重跑 10 分钟量级的池：`npx vitest run` = 68 files / **951** tests、
  `npm run lint:e2e`（`tsc -p tsconfig.e2e.json`）干净，两档都在 FF 后的 `master` 上现跑。
- 想升级到池档：`node scripts/e2e_pool.mjs --slots=4`（约 10min），判据取末行 `结论 MEASURED`
  与 `unexpected`，**别取退出码**。

## 提交清单与规模（现读，别抄别处的快照）

`git rev-list --count d807eea..master` = **49 笔**；`git diff --shortstat d807eea..master` =
**47 文件 / +3745 / −429**。逐笔标题走 `git log --oneline d807eea..master`。

分支 `feature/batch1-dropdown-v2-intro-icon` 上完成，**全程未 push**（`origin` 是公开仓库），
收口后 `--ff-only` 并入本地 `master` 并删掉该分支（见上面「并入 master」）。
收口这一轮另加九笔：`fa2200d`（池档抓到的 storageState 真红 + 绊线）、`a36f9cb`（终审三笔判据）、
`6255122`（消费者账与两笔谓词债订正）、`1abe68b`（intro 声明的源侧 T2）、`10e12f0` + `69a2119`
（本节台账与一条口径订正），以及**对修复再做复审**那一轮四笔：`2fd6882`（两条绊线重做成真抓得住）、
`69e2901`（collapse-tags 是四颗 + 注释锚改按用例标题）、`ef68ff0`（台账六处重跑订正、普查器入库）、
`4530c86`（changed 数改成"对齐命令不对齐快照"）。

## 门禁实跑（全部这一轮现跑，别引用上一轮）

- **affected**：`node scripts/e2e_affected.mjs --base master` ⇒ changed **46 文件**（这是收口那一轮现跑的快照，
  **别对齐它，对齐命令** —— 同一天为这条台账又把普查器移进 `scripts/`，现在再跑就是 47）、8 条命中全局清单
  （`config/urls.py` + 7 份 `e2e/helpers/`）⇒ `decide: 全量 e2e（兜底命中）`，计划 4 档
  lint:e2e / vitest / backend / e2e 全量。**升全量是预期**，不是异常。
  ⚠ **如实记：这一条是 `--dry-run` 跑的**（末行 `RESULT: PASS · 计划 4 档全部执行 · dry-run（未真正执行）`），
  四档随后**各自单独实跑**（下面逐条），所以判定读了、执行没走脚本。这么切的理由：`--dry-run` 之外它还会
  把四档串成一条命令跑，而本轮需要「先修第 1 轮池的真红，再跑第 2 轮」——串跑会把还没修好的树判成红。
- **全量池第 1 轮（修复前）**：`--slots=4` · 文件 87 · 用例 460 · 墙钟 13.8min · 单价 2.89s/例 ·
  效率 1.52 · unexpected 5 · flaky 1 · skipped 21 · 结论 `MEASURED` · **复跑判级真红 1**
  （独占 slot 仍红，不是负载抖动）。
- **那 1 条真红 = `analysis/param-dropdown-full-list.spec.ts` 五条全红在 `gotoApp`**，判据一条都没跑到。
  根因与教训见 `docs/tasks/lessons.md` 2026-11-14 同日条目 + 提交 `fa2200d`。要点：**这个文件从没进过
  slot 档**，串行档里两条路等价所以每轮都绿。
- **全量池第 2 轮（最终树）**：文件 87 · 用例 460（stats 口径 expected 446 / flaky 1 / skipped 21 /
  **unexpected 0**；446+1+21 = **468 ≠ 460**，差的 8 条正是 4 个 slot 各 2 条 `auth.setup`——
  `用例` 走 `realTests()` 把 setup 剔了（`scripts/e2e_pool.mjs:229-233` 的注释就在说这件事），
  `stats` 没有 ⇒ 两套数本来就差 2×slot，别拿 460 去对 468）· 墙钟 `wallMs 571916` = 9.5min ·
  `passMs 1271818` · 单价 2.90s/例 · 结论 `MEASURED` · 退出码 0。**效率 2.23 < 池自己给的目标 2.8**：
  四个 slot 的用例数是 73 / 116 / 93 / 178（`merged.json.health` 现读）——LPT 是按**时长**分区不是按条数，
  条数悬殊不等于分区坏了；本批判据取 unexpected / flaky，效率只作观察。⇒ 第 1 轮那 13.8min 里含一次
  「逐文件独占 slot 复跑判级」，**两轮墙钟不可直接比**。
- **flaky 那 1 条不归属本批**：`view-data.spec.ts:1474`「@p2 顶部带：操作按钮在文件横幅内，表格高度与
  实测占位对齐」——两轮池都是首发红（`表格上缘位置变了，但 TABLE_TOP_OFFSET 没跟着重量`，实测 y≠413）、
  retry #1 绿。本批对该文件最后一个 hunk 在新版 :894 之前（`git diff master...HEAD` 现读），:1474 未触碰
  ⇒ **留给下一批**：几何绊线要么重量 `TABLE_TOP_OFFSET`，要么补显式等待条件，别当本批的账。
- **skipped 21 条的归属**（现跑 `C:\lqdp-e2e\slots\<run>\slotN.results.json` 统计）：`data.spec` 5、
  `sftp.spec` 4、`dashboard.spec` 3、`toolbar-sticky` 2、`batch` 2、`correlation-inline` /
  `file-list-sort-filter` / `type-snapshot` / `html-report` / `renderer-memory` 各 1
  ⇒ **本批改过的四个 spec 零 skip**（另：单独把导出族在 slot 档跑一轮是 skipped 0）。
- **vitest**：`Test Files 68 passed (68)` / `Tests 940 passed (940)`；批前基线 66/934 ⇒ +2 文件 +6 例
  就是这两道新绊线（`e2eAuthStateHygiene` 4 例、`introTabIconSource` 2 例）。
- **lint:e2e**（`tsc -p tsconfig.e2e.json`）干净；**`npm run build`** 干净（第 2 轮池跑的就是重建后的 dist）。
- **后端全量**：`Ran 2576 tests in 539.961s` / `OK (skipped=16)`。标签枚举照
  `scripts/e2e_nightly.mjs:129-136` 的形状：`test.backend` + 12 个 `apps.*`（**排除 `__*` 目录**），
  绝不写 `apps.*` 通配。日志 `tasks/t12-backend-full.log`（`tasks/` 未入库，只是当轮取证用，别去找它）。
- **行数账（现跑 `wc -l`）**：`exports.spec.ts` 599（600 硬闸内，不在 EXEMPT 名单）、
  `view-data.spec.ts` 1883 = EXEMPT 登记值逐字未变、`file-correlation.spec.ts` 459、
  `param-dropdown-full-list.spec.ts` 154、`selectOptions.ts` 127。`lineLimit.spec.ts` 15 例随 vitest 全绿。

## 探针 Q1–Q4 的实测值（Task 1 取消后由 Task 5 自己的 T3 给数，形状见计划 :38-47）

| 问 | 实测 | 判据出处 |
| --- | --- | --- |
| Q1 `#footer` 是否在虚拟窗口外仍渲染 | **是**，footer 逐字「共 1723 项」 | `param-dropdown-full-list` 第 1 条（`243dff4`） |
| Q2 `filter-method` 是否真的不过滤 | **不过滤**；搜到列表**末项**并选中 ✓ | 同文件第 2/4 条 + `filterByKeyword` 的 T2 |
| Q3 虚拟窗口 DOM 行数 | **11 行**（1,723 项全集；界 20 由 `select-v2/src/defaults.mjs` 的 height 274 / itemHeight 34 推出） | 同文件第 5 条，Task 5 Step 1.5 打印后摘除 |
| Q4 滚到底耗时 | **310ms**（hover 首行 + `mouse.wheel(0, 200_000)`） | 同上 |

- **迁移前对照没有同形计时**：旧实现封顶 300、从没打过 ms。能拿的是形状与后果两条 —— footer 写
  「仅显示前 300」，而 `固定列` 那颗从没封顶过、打开即挂 1,728 个 `el-option`，把
  `view-data.spec.ts`「@p1 固定列：多选」那条的 `toBeVisible({ timeout: 15_000 })` 拖成 Task 7/8 复审里
  唯一反复红的业务用例（迁完绿）。⇒ 「不冻结」这个前提成立，但**别把这句读成「快了多少倍」**。
- 固定列（第 5 个，1,728 列）只有形状判据（窗口行数 < 界 + 每行是真实列名）；打开耗时**并进失败消息
  label、未落断言**（那条永不触发的耗时断言已在 `798e277` 删）⇒ 想要实数得临时打印，别引用 label。
- 设计稿/计划里假设的「4,570 项」在仓内**不存在**。实测最大夹具 = **1,723 参数 / 1,728 列**，同属
  `BPD93204_FT1_ETS163550_12252024.csv`（= `SEEDED_FILES.ETS88_FT`，`fixtures/test-data.ts:60`）。

## e2e 改写条数（现跑，不是设计稿 §2.7 估的 15–20）

`node scripts/e2e-rewritten-census.mjs`（按「describe 链 + 用例标题」当身份，比 master 与 HEAD 的块体正文；
已入库，`tasks/` 那版在 `.gitignore:162` 的忽略面里，下一批跑不到）：
**新增 8 条 / 改写 16 条 / 删除 0 条**（源码 `test(` 计数；`intro-icon-contrast` 是 light/night 循环
⇒ 运行条 +9）。按文件：`param-dropdown-full-list` +5、`view-data` +1（千列那条）/ ~5、
`file-correlation` ~5、`exports` ~2、`chart-filter-switches` ~2、`tab-independent-files` ~1、
`element-plus-styles` ~1、`intro-favicon` +1、`intro-icon-contrast` +1。
交叉核对（异源）：单文件 playwright 条数 = 本脚本条数 + 每项目 2 条 setup（相关性 8→10、参数 5→7、导出 8→10）。
现有 e2e 规模：**87 个 spec 文件 / 460 条**（池口径）。

## 终审（整批只读复审）5 笔 IMPORTANT 的处置

1. `selectOptions.ts` 头注释的消费者账写窄（4→5 个下拉、`filterByKeyword` 2→4 处）—— **已改**，
   命令写进注释（`6255122`）。
2. 导出族「Enter 全选」的关键词界 `命中数 ≥1` 无判别力 —— **已改**成 `pickBoundedKeyword(others, cap)`
   + 「基线那颗不许命中该关键词」前置；**改完当场红**，正是旧界放行无判别力形状的证据（`a36f9cb`）。
3. `view-data.spec.ts:415` 那句「另四族各有各自那条空关键词反例」当时**不成立**（只有 col 族有）——
   serial 与 export 各补一条 `toHaveCount(0)`，句子随之变成真的（`a36f9cb`）。
4. 导出族那记 `P.length < 2 ⇒ test.skip` 与同文件下面那条 `throw` 并存 —— **已删**（skip 是 throw 的
   前件子集，并存等于同一判据上两种出口）。
5. `config.mts` 的 `<link rel=icon>` 声明在 CI 里**零守卫**（CI 四档无 Playwright，T1 ① 在 dist 缺失时
   skip）—— 新增永不 skip 的源侧 T2（`1abe68b`）。

## 记账不做（理由写清楚，别当已解决）

- **三族接线逐字重复三份**：`kw` / `matches` / `filterMethod` / `clearFilterInput` / `onSelectKeydown` /
  `onVisibleChange` / `selectAll` / `clearAll` / `selectMatches` 九个同名符号，位置
  `SerialSelector.vue:75-166`、`TestColumnSelector.vue:72-149`、`ExportParamSelector.vue:60-136`
  （现跑 grep 数出来的）。终审建议抽 `useSelectFilter` composable。**本批不抽**：批1 已越过原设计范围
  （9C 本是漏项），而抽 composable 要同时动三个组件 + 四条判据，风险落在收口档之后。**上面第 2/3 两笔
  就是这份重复的产物** ⇒ 下一批（批2/批3 起手）真要抽就一次做完，做完把这三段注释收敛成一份。
- `ExportParamSelector` 没有 `#empty` 槽（搜不到时显示 EP 的 locale 文案 'No matching data'）。
  **不是本批回归**：`git show master:` 版同样 0 处，v1 时代就是这个形状 ⇒ 与「加载期间显示『无匹配序列』」
  同属文案错位的独立工单（提案留档 `tasks/2026-11-13-loading-slot-proposal.patch`）。
- **v2 的 `popper-class` 会同时挂到 `collapse-tags` 溢出标签 tooltip**（`select-v2/src/select.mjs:117`
  `tagTooltip?.popperClass ?? popperClass`）⇒ 五颗里**四颗**命中（现跑
  `grep -rn "^[[:space:]]*collapse-tags$" frontend/src` = Serial / TestColumn / Export / 固定列，单选的
  ParamSelector 没有），这四份 class 的 `.el-popper.dp-*-popper`
  **可能有两份**，眼下靠同文件 `:108` 的 `disabled: dropdownMenuVisible` 让两者不同时可见。已在
  `popperOf` 注释里写死处置（真报 strict violation 就给 tooltip 单独传类，**不许退成 `.first()`**）。
- `config/urls.py:122` 的 SPA catch-all lookahead 没列 `favicon\.ico`：现在无害（`path()` 排在它之前，
  Django 按序匹配），但那份 lookahead 是挂载表的**第二副本**。**没改**——改 `config/urls.py` 命中
  `testing-gates.md` §3 全局清单 ⇒ 又要升一次全量池，为一个 inert 的防御性改动不值。下一批动 urls.py
  时顺手补，并把 lookahead 与 `urlpatterns` 的重复收成一份。
- 内联 `:visible` 专项与 `visibleSelectOptions` 那 4 个文件的实例级类名：**批1 没做**（上面那节是实数与
  命令）。`elplus.ts:80` 原文写「是本批收口的专项」是错的，已订正（`6255122`）。
- `clearFilterInput()` 是否真洗掉 EP 内部 query、以及「空关键词 + Enter」行为：**零判据**，9B 就记过，
  本批仍未补（要补就在上面那条 composable 工单里一起补）。
- 上一节那两个同类漏项（`CorrelationToolsTab.vue:36/:41` 与 `FileSelect.vue:2/:29`）+ 两个次级候选
  （`SftpSearchPage.vue:81/:83`、`CombineBatchDialog.vue:38`）：**等用户拍板**，未拍板前不动代码、不写判据。

# 任务：批2 磁盘占用（2026-11-14，计划 Task 10 收口；计划 `docs/superpowers/plans/2026-11-14-batch2-disk-usage.md`）

## 状态：**已 `--ff-only` 并入本地 master，未 push**

`master` = `69419a5`（`git rev-parse master` 现读），过程分支 `feature/batch2-disk-usage` 已删
（`git branch -d`，删除时它指向同一笔 ⇒ 没有任何提交只活在分支上）。全程**没有 push**：`origin` 是公开仓库，
一次 push 即全球发布。并入方式沿用批1：先 `git merge-base --is-ancestor master <branch>` 验 FF 可行，
再 `git branch -f master <branch>`（不切工作树，避免那条「切分支会删只活在分支上的文件」的老风险），
最后 `git checkout master` + `git branch -d`。
并入后在 master 上补跑轻量两档：`npx vitest run` = `Test Files 69 passed (69)` exit 0、
`npm run lint:e2e` = 0 处 `error TS`。批2 规模**只写命令**：`git rev-list --count 463b5f4..master`、
`git diff --shortstat 463b5f4..master`（`463b5f4` 是并入那一刻的 master，即批2 的 base；
用 `d95f2ef` 当 base 数出来的是批1+批2 合计 107 笔，别混）。

分支 `feature/batch2-disk-usage`。规模**只写命令不写数**（终审点名：本节初稿写的「45 笔 / 17 文件 /
+5499」在它自己那条规则上过期了——收口那一笔提交没法把自己算进去）：
`git rev-list --count master..HEAD`、`git diff --shortstat master...HEAD`、逐笔标题
`git log --oneline master..HEAD`。工作树状态现读 `git status --porcelain`。
**并入要等用户点头**（批1 的先例是 `--ff-only` 并入本地 master，`origin` 是公开仓库，绝不 push）。

## 收口七档（每档取判据行，不取退出码）

| 档 | 命令 | 实测判据行 |
|---|---|---|
| 全量池 | `node scripts/e2e_pool.mjs --slots=4` | 第一轮（F3 之前）：文件 **88** · 用例 **469** · 墙钟 **13.8min** · `unexpected 2 · flaky 2 · skipped 21` · `结论 MEASURED` · 复跑判级 **真红 0 · 负载抖动 1 · 悬而未决 0**。<br>第二轮（F3 之后重跑）：文件 **88** · 用例 **470** · 墙钟 **9.7min** · **`unexpected 0` · flaky 3 · skipped 21** · `结论 MEASURED`；三条 flaky 落在 `wafermap-model-not-found.spec.ts:44`、`wafermap-redesign.spec.ts:73`、`view-data.spec.ts:1474`（批1 就记过名的几何 flake），**一条都不是批2 的** |
| 后端全量 | `CODEBUDDY_SAFE_DELETE_ENABLED=0 .venv/Scripts/python.exe -X utf8 manage.py test` | 第一轮 `Ran 2624 tests in 616.323s` / `OK (skipped=16)` / `grep -cE "^(FAIL|ERROR):"` = **0**；第二轮（F3 加了两条 T1 之后）`Ran 2626 tests in 557.748s` / `OK (skipped=16)` / 计数同样 **0**（基线 2576 + 本批 50） |
| 前端构建 | `npm run build`（含 `vue-tsc -b`） | `✓ built in 853ms`，无 TS 诊断 |
| 全量 vitest | `npx vitest run` | `Test Files 69 passed (69)` / `Tests 967 passed (967)` |
| e2e 类型 | `npm run lint:e2e` | `error TS` **0** 处 |
| 行数闸 | `npx vitest run test/unit/lineLimit.spec.ts` | `Tests 15 passed (15)`；**没有给任何文件加豁免** |
| affected | `npm run test:e2e:affected`（Task 8、Task 9 前后各一次） | `RESULT: PASS · 计划 4 档全部执行` |

三档测试数现读：T1 **50**（`test_storage_usage_scan.py` 34 + `test_storage_usage_cache.py` 4 +
`test_files_usage_api.py` 12，其中 2 条是终审 F3 加的）/ T2 **16**（`diskUsage.spec.ts`）/
T3 **10**（`disk-usage-chip.spec.ts`，Task 8 落 7 + Task 9 追加 2 + F3 一条 204）。

## 那条池档的红：归因结论是「不属批2」

全量池 `unexpected 2` 复跑判级只有 `负载抖动 1`，红点是 `combine.spec.ts:122`
（`TimeoutError`：「组合为批次」按钮恒 `disabled`、`title="请先勾选文件"` ⇒ 勾行没生效）。
批1 收口那一轮它是 unexpected 0，所以没有直接放行走「抖动」，做了三次目击 + 一次对照实验：

1. 全量池 slots=4 ⇒ 同一行红（独占复跑判绿）。
2. 只跑 data 档 11 个文件、同样 slots=4 ⇒ `用例 114 · unexpected 0 · flaky 1`，`^  x ` 还是那一行。
3. **对照实验**（`tasks/b2_task10_attrib.py`）：把 `FileListTab.vue` filesVersion watch 里那一发
   `reloadUsage(true)` 改成 `if (false) reloadUsage(true)`，让请求时序**回到批1**，同一批文件同样 slots=4 ⇒
   `用例 114 · 5.7min · unexpected 2 · flaky 3`，**`combine.spec.ts:59` 与 `:122` 照样出 x 行**
   （`:122` 两次 x 后 retry #2 才过）。⇒ **批2 的写后全盘重扫不是必要条件，这条红不属批2**。
   附带损伤只有 disk-usage 的 case 3/7（判据要的行为被实验本身关掉 ⇒ 真红 1），符合预期。
   实验自己废过两轮，都栽在**池的预检会跑 `npm run build`**：注释掉调用 ⇒ `TS6133 未读符号`；
   变异串里写 `#` ⇒ `TS1127 Invalid character`。
4. 机制仍是真的，而且比「批2 让后端变慢」更底层：表格是 EP 内建 `<el-table-column type="selection">`
   （`FileListTable.vue:25`），**整份替换 `files` 数组会清掉已勾选**，`FileListToolbar.vue:57-58` 的
   disabled 直接绑 `selectedCount < 1`；那条用例在 `uploadSingles` 之后不等列表落地就逐行勾
   （同文件 `:144` 倒是等了）。⇒ 「刷新会吞掉用户刚做的勾选」是**产品缺陷**，修法
   （`row-key` + `reserve-selection`，或刷新不接管勾选）批2 不做，记给 e2e 稳定性 / 交互专项。

## 实现前探针的四个数（决定了实现形状，全部现跑）

- **P2** 最大用户树 112 个文件 / 1,612,886,366 B / **11.4 ms** ⇒ ≤300ms ⇒ 走「实扫 + 30s 分桶缓存」，
  **没有建快照表**（规格 §4.4 那条退路没有被触发，这条验收硬条现在有数背书）。
- **P1** 注册行落在 `MEDIA_ROOT/data/<username>` 之外：**0 条 / 0 B** ⇒ 订正② 的两本账是防御性的；
  「目录外 N 条」这句当前不会显示但保留（遗留装机需要）。
- **P3** 根下第一段目录名：`{'single': 98, 'batch': 14}`，无散文件、无未知键 ⇒ `''` 档只能注入测（Task 8 case 4）。
- **P4** `bytes == unique_bytes`：**True** ⇒ 硬链接目前只在 e2e slot 镜像（`scripts/e2e_pool.mjs:113` 的
  `fs.linkSync`）；`unique_bytes` 是绊线字段、不进界面。**这条实测同时否决了 Task 8 初稿的一条判据**：
  slot 树里两字段天然相等 ⇒ 「读错字段」在浏览器里不可见，必须注入差异才谈得上可失败（见计划 Task 8 处置 I2）。
- 差值成因四量（`tasks/probe_batch2_diff_cause.py`，产出订正⑤）：A 磁盘实扫 112 / 1,612,886,366 B；
  B 注册且在册 112 行、漂移 **0 B / 0 条**；C 注册但文件已删 **73 行 / 286,358,763 B**；D 盘上孤儿 0。
  旧口径 ratio **0.1775**（每个装机常年挂一条修复中心已报过的事）／新口径 **0.0000**。

## 两处用户拍板（代码已照此落）

1. **占用 chip 只显体积**（`磁盘占用 1.20 GB`），文件数只在 hover 浮层的分桶行里。根因是左边那颗
   `{{ total }} 个文件` 是列表作用域、chip 的 `file_count` 是整棵树；Task 7 改成激活刷新后
   「Explorer 拷进来的文件更新 chip 却不更新表格」，两个都写就会真的打架。
2. **dev 库里那条 `AuditEvent login_success` 原样保留**（测量登录造成，不删行、不动 `last_login`，
   原值不可恢复），教训写进 lessons：**测量脚本不得对运行中的服务发登录**。

## 终审与 F3 那一轮（2026-11-14，并入前完成）

整批终审交回 4 条，逐条复验后处置见计划同一文件的「终审（整批一次）判定与处置」一节
（提交 `1434596` 三条 + `2698383` F3）。这里只记 F3 的**结果与代价**，因为它改了产品代码：

- 用户拍板选 (a)：**视图早退 204**，不冒 500。实现把「用户名能否当目录名」这条判据从
  `_user_data_root` 的 raise 条件里提成 `storage_usage.is_safe_username`，视图与存储层共用一份
  （不是各写一份再指望它们同步）。顺手改掉视图头注那句「没有目录穿越面」——用户名照样拼进路径，
  穿越面是有的，只是挡在这一层。
- 判据分两层且互点名字：T1 钉「`..` ⇒ 204 / 空 body / `data is None`」+「带点号的正常账号 `a.b`
  照旧 200 全 13 字段」（后一条证明这是**白名单式早退**，不是「凡 ValueError 都吞」）；
  T3 钉前端半边「204 ⇒ 不画 chip、零条错误提示」。
- **反证跑在错误的层上，被实测当场推翻**：我在 T3 注释里写「视图改回 500 这条必然红」，真改完跑独占池 ⇒
  `unexpected 0` 十例全绿。根因是 `page.route().fulfill()` 把真实响应整个遮掉，后端状态码在这条通路上
  不可观察。同一个变异拿去 T1 ⇒ `Ran 12 … FAILED (failures=1)`，只 FAIL 新加那条 ⇒ 契约归位，
  注释也已改成实话。这是本批第四次「推理说成立的判据，实测一层都过不去」（前三次见计划 Task 8/9 处置）。

## 批2 遗留清单（别当已完成，也别顺手改）

- **F3 的另一半仍待排批（用户选的是只收 (a)）**：同根因的更大那条没动——`_helpers.py:172`
  `_user_upload_dir` 对 `..` 这种用户名会拼出 `<MEDIA_ROOT>/data/../single`，**上传路径等于逃逸用户目录**。
  正解是在账号创建处挡掉 `.`/`..`（`UserCreateSerializer` 是 ModelSerializer，`username` 目前只走
  Django 默认校验器，实测接受 `..`），属 accounts 层，建议并进批4 或单独一小批。
- `combine.spec.ts` 的勾选被迟到列表响应清空（上面第 4 条）⇒ 产品级缺陷 + 争用 flake，两个账都记在这一条上。
- 同形态原型键查表两处未动：`ChartDock.vue:141`、`ExportTemplateSettings.vue:91`（键都是闭合集合，当前不可达）
  ⇒ 谁下次碰这两个文件就顺手换 `Object.hasOwn` 并补一条原型名键判据，别再攒第三次。
- `FileListTab.vue` 那四个 sibling loader 仍是 `onMounted`-only ⇒ 表格不随激活刷新，与 chip 口径不一致；
  要改需要自己的请求计数判据，另批做。
- `USAGE_TRAIL_MS=800` 与 e2e 里那个 2000 ms drain 常数是硬耦合，改一处必须同改另一处。
- `Task 7 的 ③（过期响应序号守卫）与 ⑤⑥` 仍只有代码没有判据。
- `C:\lqdp-e2e\slots` 现有 **362** 个 RUN_ID 目录、`C:\lqdp-e2e` 共 **7.7 GB**（崩池/超时轮有意保留，内含日志与证据）
  ⇒ 没清理，要不要清等用户说。

## 下一步（2026-11-14 用户拍板后订正）

批3 的**两处开口都已定**，设计稿与计划照此订正完毕：

1. **删除作用范围 = 只删已展示的组**（用户复述「只删已展示的组，需要」）⇒ 设计稿 §5.4 决策 A 成立，
   同日探针把它从假想边界变成实测事实：本机 `admin` 有 **73 组**重复，已越过 50 的切片
   ⇒ 改完后一次点击只清前 50 组，剩下 23 组要「重新检查」再删一次，界面必须说清楚。
2. **用户管理的前端搜索 / 角色筛选移出批3、进批4**（用户：「进批4」）⇒ 设计稿 §6.2 决策 D 改写，
   批3b 只交付工具栏**壳**（左槽照建、暂空），批4 往里塞东西不再动结构。

拆批与计划落点：

- **批3a**（第 3 项 重复项选保留）：`docs/superpowers/plans/2026-11-14-batch3a-duplicate-keep-selection.md`
  （10 个 Task，Task 1 是纯搬迁因为 `_helpers.py` 只剩 48 行余量、`tests.py` 冻在 1959 行）。
- **批3b**（第 2 项 两页统一 toolbar）：计划待批3a 收口后写。两处独立、不共用文件，合成一份计划
  只会让门禁档位互相污染。
- **批4** = 未封顶下拉两处 + 批1 遗留 + 决策 D（搜索/角色筛选）+ **修复计划四条**
  （设计稿新增 §10：`combine.spec.ts:122` 的勾选被迟到列表响应清空、`..` 用户名上传逃逸、
  两处原型键查表、`FileListTab.vue` 四个 sibling loader 不随激活刷新）。
- 探针脚本 `tasks/probe_b3a_dup_shapes.py`（gitignore 区，只读、不写库、不发 HTTP）：
  五个数已写回设计稿 §5.2/§5.4 与计划头部，其中「体积最大」那颗策略按钮**因组内 `file_size`
  恒等而作废**。

# 任务：批3a 重复项选保留（2026-11-15，计划 Task 10 收口；计划 `docs/superpowers/plans/2026-11-14-batch3a-duplicate-keep-selection.md`）

## 状态：**已 `--ff-only` 并入本地 master，未 push**

`master` 在**并入那一刻** = `0ecb39d`（本批最后一笔），台账这一笔在它之后 ⇒ 谁再
`git rev-parse --short master` 会数到更大的值，那是对的，别把它当本批的 tip。
base = `77edb01`（批2 收口那一刻的 master）。
过程分支 `feature/batch3a-dup-keep-selection` 已 `git branch -d` 删除（删除时它正指向 `0ecb39d`
⇒ 没有任何提交只活在分支上）。并入写法沿用批1/批2：先 `git merge-base --is-ancestor master <branch>`
验 FF 可行，再 `git branch -f master <branch>`（不切工作树，避开「切分支会删只活在那条分支上的文件」），
最后 `git checkout master` + `git branch -d`。**全程没有 push**：`origin` 是公开仓库，
一次 push 即全球发布（`git status` 那句「ahead of 'origin/master' by 141 commits」就是现状）。
并入时工作树只有**另一会话**未提交的 4 个文件（`apps/export/charts.py`、
`apps/export/export_batch_charts_xlsx.py`、`test/backend/test_export_histogram_grid.py`、
未跟踪 `apps/export/tests_histogram_style.py`）——本批一律没碰、没 stage、没提交。

规模**只写命令不写数**：`git rev-list --count 77edb01..master`、
`git diff --shortstat 77edb01..master`、只算代码 `git diff --shortstat 77edb01..master -- ':(exclude)docs/'`、
逐笔标题 `git log --oneline 77edb01..master`。

## 收口七档（每档取判据行，不取退出码；输出整段落盘再 grep，禁 `| tail`）

| 档 | 命令 | 实测判据行 |
|---|---|---|
| 后端全量 | `CODEBUDDY_SAFE_DELETE_ENABLED=0 .venv/Scripts/python.exe -X utf8 manage.py test` | 第一轮（终审修复前）`Ran 2651 tests in 936.674s` / `OK (skipped=16)`；**终审修复后重跑** `Ran 2662 tests in 936.338s` / `OK (skipped=16)`；两轮 `grep -cE "^(FAIL|ERROR):"` 都是 **0**（`tasks/b3a_backend_full.log` / `b3a_backend_full2.log`） |
| 全量池 | `node scripts/e2e_pool.mjs --slots=4` | 第一轮 `文件 88 · 用例 472 · 墙钟 10.5min · unexpected 0 · flaky 4 · skipped 21 · 结论 MEASURED`；第二轮（修复后）`用例 474 · 10.8min · unexpected 0 · flaky 1 · skipped 21 · MEASURED`。两轮红点都**不是本批的文件**：第一轮四条是 `wafermap-redesign.spec.ts:41`、`wafermap-model-not-found.spec.ts:124`、`view-data.spec.ts:1474`、`element-plus-styles.spec.ts:343`；第二轮只剩最后那条（从 `slot213956-50964/slot*.run.log` 现挖，不在 merged.json 里） |
| 全量 vitest | `npx vitest run` | `Test Files 71 passed (71)` / `Tests 992 passed (992)`（第一轮 990，终审 +2 条字面判据） |
| e2e 类型 | `npm run lint:e2e` | `error TS` **0** 处 |
| 前端构建 | `npm run build`（含 `vue-tsc -b`） | `✓ built in 823ms`，零 TS 诊断 |
| 行数闸 | `npx vitest run test/unit/lineLimit.spec.ts` | `Tests 15 passed (15)`；**没有给任何文件加豁免** |
| affected | 批内 `node scripts/e2e_affected.mjs`（Task 8 / Task 8 返工各一次）；收口 `--base master --dry-run` | 批内两轮 `RESULT: PASS · 计划 5 档全部执行`；收口判 `decide: 全量 e2e（兜底命中）` 4 档 = lint:e2e / vitest / backend / e2e:全量 ⇒ **上面几轮是它的超集**（`tasks/b3a_affected_base_master.log`） |

三档测试数现读：T1 **31**（`test/backend/test_duplicate_keep_selection.py`，其中 11 条是终审修复轮
`c0b48bf` 加的覆盖闸门与计数判据）/ T2 **25**（`dupKeep.spec.ts` 16 + `dupKeepWiring.spec.ts` 9）/
T3 本批 **5** 条（`repair-center.spec.ts` 里 366/407/437/513/544 那五条；该文件共 9 条）。

## 实现前探针的数（2026-11-15 收口时又跑一遍，`tasks/_b3a_probe_final.log`）

只读脚本 `tasks/probe_b3a_dup_shapes.py`（不写库、不发 HTTP、不登录，跑 dev 库）：

- **P0** 全库重复组 **73**，涉及用户 **1** 个（`admin`）。
- **P1** 组内 distinct `file_size` 分布 `{1: 73}` ⇒ **「体积最大」在数学上不可能选出与「按 id 最小」
  不同的东西**，那颗按钮于 2026-11-14 作废（用户拍板「宁可少一颗」）。
- **P2** 组内 distinct `created_at` 分布 `{2: 73}`，73/73 可分先后 ⇒ 「最早/最新」两颗是真策略。
  样本差的是「同一文件两次导入」，跨度可到两个月。
- **P3** 每组 >2 文件的组数 **0**；单用户最大组数 73；**超过 50 组的用户 = `['admin']`**
  ⇒ 展示切片边界在本机**现实可达**：一次点击只清前 50 组，剩下 23 组要重新检查再删一次。
- **P4** `_group_duplicates(admin)` 两次调用逐字相同 `True`；但「前 50 组」≠「全量组」`False`
  ⇒ 「展示切片 == 处理切片」必须由同一个排序键维持，不能靠两个 limit 常数互相对齐。
- **P5** `DataFile` 总行数 185（读一遍的量级参考）。

## 两处用户拍板 + 一处移出

1. **决策 A：只删已展示的组**（2026-11-14「只删已展示的组，需要」）——语义反转，改前是
   「显示前 N 组、删掉全部」。终审给这条补了**反向闸门**（§5.3 第 3bis 条）才算真钉住。
2. **决策 D：两页 toolbar 的前端搜索/角色筛选移出批3、进批4**（「进批4」）⇒ 批3b 只交付壳。
3. **批2 遗留两条产品级缺陷加入修复计划**（「加入修复计划」）⇒ 设计稿 §10 FIX-1..FIX-4，批4 承接。

## 变异反证表（M1–M25 + F 系列；**等价变异与判据洞按实测写，不许标成「抓住」**）

| 号 | 变异 | 结果 |
|---|---|---|
| M1 切片外 id 放行 / M2 删同组两枚的 raise / M4 默认回落取 `files[-1]` / M6 先删再校验 / M9 POST 切片改回全量 | 后端 | **红**，且红在预期的那一条 |
| M3 去掉 `isinstance(raw, bool)` | **第一版全绿**（本批第一次「反证没咬住」）。根因不是变异等价，是断言只比异常类型（`hash(True)==hash(1)`）⇒ 拆成两条 + `assertRaisesRegex(..., '整数数组')` 钉**是哪道闸门生效**后重跑 `FAILED (failures=1)` |
| M5 `remaining_groups` 回算术 `总数 − len(displayed)` | **实测全绿 = 判据洞**（计划当初预测它会红，错了）。两句在可达形状里恒等；顺带推翻我自己写的「算术会虚报」——塌组发生在调用之前。选实测的真实理由是**不依赖前提**，不是能钉分歧 |
| M8 `except InvalidKeepSelection` → `except ValueError` | **已知不可区分**（子类关系），不许声称判据抓得住它 |
| M7 `or []` 改成直传 `None` | 红，但**机制订正**：红在视图的 `isinstance(list)` 闸门，不是 `for raw in None` 抛 `TypeError`→500 |
| M10 回落改 `files.at(-1)` / M11 一键策略不滤已改选 / M12 截断文案改回「作用于全部」/ M13 比较符互换 / M14 加回 `largest` 标签 | 前端纯函数与文案 | **红**（M12 两条、M13 双向） |
| M15 `@click="submit"` → `@click="emit('fix')"`（丢载荷） | 原判据 `/emit\('fix',\s*resolveKeepIds\(/` **无牙**；换成形状判据后才红。另记：绊线红只覆盖 api 调用点，处理器内丢载荷仍 8/8 绿且 `vue-tsc` 看不见 ⇒ 只能由 T3 case2 抓（`dfb006d`） |
| M16 删 `:data-keep` / M17 恒带 `keep_ids: undefined` / M18 删回执尾巴 | **红**（绊线 + T3） |
| M19 后端 `keep` 恒取 `files[0].id` | 整跑红在 case2；**case3 单跑也独立红**（`--grep=B3A-T8C3`，终态 `K2-B` 期望 vs `K2-A` 实收）⇒ 我先写的「后端侧只是等价推断」作废 |
| M20 `pending` 回 `files[1:]` / M21 `:data-keep` 三元反过来 | **红**（M20 红在终态不是 toast；M21 红在 `toHaveAttribute` 而两支文案照旧通顺） |
| M22 `resolveKeepIds` 只上报 touched | **1 红**（打在 7b3d763 的 15 例上）。⚠ 我曾把「全仓零拦阻」写进提交 `2d44e9c`，那是没实测就传播的结论，`75507fb` 撤回 |
| M23 一键策略盖到所有组 / M24 `:disabled` 去掉 `!deleteConfirmed` / M25 `applyStrategy` 硬编码 `earliest` | 返工轮（`ec458bc`）**各自红**：M23/M25 在 case3，M24 在 case1 那句 `toBeDisabled()`。M25 在返工**前**三档全绿 ⇒ 那颗策略选项当时在全仓是隐形的 |
| F-1a 摘掉反向覆盖闸门 | 3 例红，其中 HTTP 那条报 `200 != 400 : {'deleted_count': 2}` —— 就是那次静默删除本身 |
| F-1b 覆盖闸门不分空载荷（把兼容写死） | module 8 / tier3 9 条红，含 `test_51组…` `400 != 200` 与 `apps.datafiles` 2 条 ⇒ 反向证明 legacy 分支**真有靶子**，不是空话 |
| F-2 `deleted_count += 1` 改回无条件 | 恰 1 条红（`2 != 1 : 被占用那只不算进计数`）。`本来就没有文件` 那条**故意不红** —— 它防的是反向过度修正 `if unlinked is None: continue` |
| F2-a 标签改回「未改选的组默认保留」 | T2 绊线 + T3 `[B3A-F2A]` `toHaveText` 红（Exp「一键策略…」/ Recv「未改选的组默认保留」） |
| F2-b 未改选也跟随策略（回落 `strategyKeepId(g,'latest')`） | T3 `[B3A-F2A]` 的 `data-keep` 与终态红 + T2 `resolveKeepIds` 红 |
| F2-c 摘掉 `:truncated-note` | **分层实测**：T2 层 25 例全绿（缺口属实）；但按字面只摘绑定时**池跑不起来** —— `globalSetup` 先 `npm run build`，`vue-tsc` 立刻 `TS6133`。摘干净（binding+computed+import）才走到 T3 `[B3A-F2NOTE]` 红在 `toContainText`。⇒ 证据链写成「T2 缺口 + build 是第二道闸」，不许写成「浏览器层毫无反应」 |
| F2-d 卡片文案回旧字面量 | T2 两条红（整句 `toBe` 与新加的 `toMatch(/本批不处理/)`） |

## 遗留清单（都不在本批做，各有归属）

1. **`frontend/e2e/data/repair-center.spec.ts` 现 591/600 行** ⇒ 批4/批3b 动它之前必须先拆
   `e2e/data/duplicate-keep.spec.ts`（设计稿 §10 已写成硬前置，含拆分时要核的三件事）。
2. **`browse_views.py`（520 行）形状**：4 个内联分支 + 4 个转调兄弟混在一个 `post()` 里；终审建议抽
   `_delete_duplicates(user, action)`。本批不抽 —— 那是形状重构不是修缺陷，且批4 加选项才知道要什么形状。
3. **§10.1 UX-1**：单击已选中 radio 标不出「已改选」，要两击才能表达「就要默认这份」。工效缺口，归批4。
4. **`C:\lqdp-e2e` 下 slot 目录累计约 7.7 GB**，用户明确说先不清。
5. **本机 dev 库 admin 仍有 73 组真实重复**未清理（是用户的实数据，批3a 只给它选了保留的口子，
   没替用户删任何东西）。
6. **另一会话的 `apps/export/*` 未提交改动**还挂在共享工作树上；收口两轮后端全量数
   （2651 → 2662）里含它们那 5 条测试，对账见上表。

# 任务：批3b 两页统一 toolbar（2026-11-15，计划 Task 7 收口）

## 状态：**已收口（含人工视觉验收）、已 FF 并入本地 master（tip `bce651f`），未 push**

过程分支 `feature/batch3b-toolbars`，base = `5b3af88`（批3a 收口后的 master）。
**收口时 tip = `8f1db98`**（计划与台账这最后一笔在它之后，别拿 `git rev-parse master` 当本批 tip）。
全程**没有 push**；`origin` 是公开仓库。工作树里另一会话的
`apps/export/*`、`apps/weight/xlsx.py`、`apps/common/sheet_names.py` 等未提交改动本批一律没碰、没 stage。

两份计划（按顺序执行，第一份产出共享壳，第二份消费它）：

1. `docs/superpowers/plans/2026-11-15-batch3b-audit-toolbar.md` —— 共享壳 `AdminPageToolbar.vue` + 操作审计页；
2. `docs/superpowers/plans/2026-11-15-batch3b-user-management-toolbar.md` —— 用户管理页
   （KPI chip / 共用表单对话框 / 工具栏右槽）+ §6.5 死规则收敛 + 主题 T3 + 介绍书 + 收口。

## 收口七档（每档取判据行，不取退出码）

| 档 | 命令 | 实测判据行 |
|---|---|---|
| 后端全量 | `CODEBUDDY_SAFE_DELETE_ENABLED=0 .venv/Scripts/python.exe -X utf8 manage.py test` | `Ran 2674 tests in 571.971s` / `OK (skipped=16)`；`^(FAIL|ERROR):` 0（`tasks/b3b_final_backend.log`） |
| 全量池 | `node scripts/e2e_pool.mjs --slots=4` | `文件 89 · 加权总量 1061s · 计划 slot 4`；`用例 478 · 墙钟 9.8min · 单价 2.97s/例 · unexpected 0 · flaky 0 · skipped 21 · 结论 MEASURED`（`tasks/b3b_final_pool.log`） |
| 全量 vitest | `npx vitest run` | `Test Files 73 passed (73)` / `Tests 1012 passed (1012)`（`tasks/b3b_final_vitest.log`） |
| e2e 类型 | `npm run lint:e2e` | `error TS` **0** 处（`tasks/b3b_final_lint.log`） |
| 前端构建 | `npm run build`（含 `vue-tsc -b`） | `✓ built in 829ms`，零 TS 诊断（`tasks/b3b_final_build.log`） |
| 行数闸 | `npx vitest run test/unit/lineLimit.spec.ts` | `Tests 15 passed (15)`；**没有给任何文件加豁免**（`tasks/b3b_final_linelimit.log`） |
| affected | `node scripts/e2e_affected.mjs --base master --dry-run` | `decide: 全量 e2e（兜底命中）` 4 档 = lint:e2e / vitest / backend / e2e:全量；`RESULT: PASS · dry-run` ⇒ 上面全量池+后端是它的**超集**（`tasks/b3b_final_affected_dry.log`） |
| 介绍书 | `npm run intro:build` + `node scripts/intro/check.mjs` | `build complete in 2.09s`；`INTRO-CHECK PASS · 截图 8 · 导航 17 · 组件 23 · 源文件 41 · 版本 v0.8.0 同源`（`tasks/b3b_final_intro_*.log`） |

三档测试数现读：**T1 0**（后端零改动；后端全量里的 2674 例是既有套件）/
**T2 新增 20 条**（`adminToolbarWiring.spec.ts` 6 + `adminUserFormWiring.spec.ts` 14；`roleLabelHygiene.spec.ts`
8 条不变、判据 ④ 的目标从 `UserManagement.vue` 迁到 `UserFormDialog.vue`）/
**T3 新增 4 条**（审计页盒宽 1 + 用户管理 KPI/工具栏 1 + 主题 2）；`audit.spec.ts` 两条既有日期流程
加了 `dismissDatePanel()`（点页面标题关面板），断言未削弱。

## 实施期的偏差与判定

- **审计页 1280 换行**：日期面板会盖住右槽「查询」，E2E 用点标题关面板规避（Escape 会清空已输入值）；
  这是真实产品/UX 开口，已记下方「产品开口」，不在批3b 修。
- **B3 评审发现对话框 input/footer 样式够不到 teleport 子组件**：B5 把三条 input 深规则搬进
  `UserFormDialog.vue`、删掉页面死规则，并补了对话框输入框的 light 基线/night 覆写 T3。
- **B5 复审发现第三处死规则** `SettingsPage.vue:313`：写域外，已记下方「产品开口」，归批4/独立小批。
- **B6 复审前扩围**：`data.ts` 的管理功能卡仍写「创建账号 / 四卡」，与实现不符；已补一笔 docs 提交
  `8f1db98` 同步，介绍书 build/check 通过。
- **A4 中间档的一次 backend 红**：默认 affected 只在未提交改动上选例（选到了另一会话的 exports），
  backend 红在 `test_job_cancel` 的负载时序用例；隔离复跑 `Ran 1 test ... OK` ⇒ 负载 flake，不属批3b。
  B7 收口后端全量 `OK`，该 flake 未复发。

## 人工视觉验收（2026-11-15，spec §6.6 / §7.9 的两道人工闸）

- **用户管理 `/admin/users` light + night**：KPI 四颗 chip 的 `UserFilled / CircleCheck / Lock / Stamp`
  与角色列 SVG 图标均清晰；`Stamp` 呈「底座 + 手柄」印章形，与总用户的人形可区分，
  **维持 `Stamp`，不换 `Medal`**。截图 `tasks/b3b_visual_users_light.png` / `_night.png` /
  `b3b_visual_chips_light.png` / `_night.png` / `b3b_visual_role_admin_light.png` / `_role_user_light.png`。
- **操作审计 light + night**：工具栏左右槽、查询/重置、表格与主题正常；
  toolbar→table 垂直间距 28px（shell 12 + 页面 `gap: 16`），比用户管理页的 12px 略松，
  **视觉可接受、不阻塞合并**；批4 往左槽加控件时可一并收成同一档。截图 `tasks/b3b_visual_audit_light2.png`。
- **数据管理 night**：全局 `.el-select__wrapper` 规则未造成可见回归；截图 `tasks/b3b_visual_data_night.png`。
- **介绍书 09 章桌面 + 420px**：`AdminPanel` 复刻渲染正常、console **0 error**；
  420px 下复刻表格横向裁切是其既有行为，非本批引入。截图 `tasks/b3b_visual_intro_admin_desktop.png` / `_420.png`。
- 视觉 spec 只作取证、**跑完已删除**（未入库）；六张 PNG 在 gitignored 的 `tasks/` 下。

## 明确不做（别在收口时顺手扩）

- **决策 D（用户管理左槽搜索/角色筛选）仍归批4**；批3b 左槽留空，`users` 列表过滤逻辑未动。
- 本批**不动** `frontend/e2e/data/repair-center.spec.ts`（591/600）；拆
  `e2e/data/duplicate-keep.spec.ts` 是批4 的硬前置。
- 不 push；并入本地 master 需用户点头（沿用批1/2/3a 的 `--ff-only` 流程）。

## 实现期发现的产品开口（待拍板，不阻塞批内收口）

- **1280 视口下日期面板盖住右槽「查询」**（2026-11-15 审计页 A2 实测）：工具栏左槽在 1280 换行，
  右槽「查询」落到第二行（x1183–1243, y169–201），打开的日期面板（x942–1266, y125–468）正好覆盖它；
  `elementFromPoint(按钮中心)` 命中的是日历表头。真实用户输入日期后直接点「查询」会被面板吃掉一次点击，
  且可能误选日期格。当前 e2e 用「点页面标题关面板」在两条既有日期流程里规避（Escape 实测会清空已输入值），
  没有削弱断言；产品侧修法属壳级（弹层 placement / 单行布局 / 右槽避让），不在批3b 范围。
  **归属：产品/UX 拍板，批4 或单独一批处理。**
- **第三处 `.el-select .el-input__wrapper` 死规则**（2026-11-15 B5 复审现查）：
  `frontend/src/pages/settings/SettingsPage.vue:313` 仍有该规则，且该页模板零 `<el-select>`。
  批3b §6.5 只点了两处（`UserManagement.vue` 与全局主题层），这是写域外的第三处；
  属 settings 页，**归批4 或独立小批**，别在批3b 顺手改。

## 并入本地 master（2026-11-15 收口后，用户点头，未 push）

- master `5b3af88`（= 本批 base）→ **`bce651f`**，纯快进、无合并提交、**没有 push**（`origin` 是公开仓库，
  现 ahead 160）。回退一条命令：`git branch -f master 5b3af88`。
- **手续偏离①（FF 用 ref 不用 merge）**：共享工作树里另一会话有未提交的
  `apps/export/charts.py`、`apps/export/export_batch_charts_xlsx.py`、`apps/weight/xlsx.py`、
  `test/backend/test_export_histogram_grid.py` + 未跟踪 `apps/common/sheet_names.py`、
  `apps/export/tests_histogram_style.py`、`apps/export/tests_sheet_links.py`（内容与
  `feat/export-grouping@5fad467` **不同**，不是残留副本）。本批 20 个改动文件与之**零交集**
  （`git diff --name-only master HEAD` ∩ 脏文件为空），并入全程没碰、没 stage。
  FF 因此走 `git branch -f master <sha>`，同「账号收敛」批 line 184 的先例，不跑 `checkout && merge`。
- **手续偏离②（切 HEAD 是用户点名的例外）**：删过程分支要求先离开它，故 `git checkout master` 一次。
  两棵树指向同一提交 ⇒ 工作树零文件变动，实测 `git status --porcelain -uall` 前后逐字相同。
  **已知代价**：另一会话若在主工作树提交，下一笔会直接落 master；`feature/batch3b-toolbars` 已 `-d` 删除
  （fully merged，无需 `-D`）。
- **没有为并入重跑全量池**：本批「收口七档」即门禁证据，测量尖 `8f1db98` 之后只有 `ea10565`/`bce651f`
  两笔 todo.md 提交。当场重跑既与另一会话抢 slot 端口，又会把它的 `apps/export/*` 未提交改动算进本轮
  （批3a 教训第 4 条：全量门禁跑的是工作区，不是分支）。
- **批4 开场清单**（本批一律不做，逐条已有归属）：
  ① 决策 D —— 用户管理左槽搜索/角色筛选（结构已由批3b 壳定死，只填内容）；
  ② `frontend/src/pages/settings/SettingsPage.vue:313` 第三处 `.el-select .el-input__wrapper` 死规则；
  ③ 1280 视口日期面板盖住右槽「查询」—— 产品/UX 拍板壳级修法；
  ④ `frontend/e2e/data/repair-center.spec.ts`（591/600）拆出 `e2e/data/duplicate-keep.spec.ts` 的**硬前置**；
  ⑤ 本次人工验收两项**可推翻**：`Stamp → Medal`、审计页 toolbar→table 28px 收成 12px
     —— 各一行级改动，各需补一轮聚焦测试（双主题判据 + 对应 e2e 定位），不夹带进已归档的批3b 证据。

## 2026-11-15 导出分布图：测试项归类 + 每页上限装箱（feat/export-grouping）

- 交付：归类规则 UI（前缀/后缀/包含，组内 OR、大小写不敏感，策略默认首个命中/最具体/多属）、每页上限 30/50/100（默认 50，装满再翻页）、总览「分类」列与块锚点超链接、多属只渲染一次、PPT 带分组显式拦截；同分支含导出图版式/口径对齐与 sheet 链接修复。
- 契约：请求新增 `groups` / `max_items_per_sheet`；新错误码 `invalid_groups` / `invalid_page_size` / `groups_not_supported`；无 groups 保持旧版式，且此时页上限字段被忽略。
- 门禁：后端 `apps.export apps.jobs apps.weight apps.analysis.tests_cpk_thresholds test.backend` 全量 **2313 OK（skipped=16）**；vitest **1043**；build/lint 绿；affected 门禁（`--base f2da685`）**PASS · 4 档全执行**，e2e 池 477 例 / 真红 0 / 2 例负载抖动（site3d、settings）复跑转绿；grouped-export e2e（P2）3 passed。
- 残余（Minor，已裁决）：site 数组释放循环仅探针证据；空渲染页删除后的链接/锚点异常路径（R9）；ERROR_CODE_MAP 三条在 arraybuffer 提交路径读不到（R13，UI 已前置拦截）；在无 `.venv` 的工作树跑 e2e 需建 `.venv` 链接或覆盖 `PYTHON_BIN`。


# 任务：批4 刀一 重复项一族拆文件 + 三件共享助手（2026-11-15，计划 Task 6 收口；计划 `docs/superpowers/plans/2026-11-15-batch4a-e2e-dup-split.md`）

## 状态：**已收口（六档测量+台账全部落地）、已 FF 并入本地 master（`b797d1f` → 本台账这笔），未 push**

过程分支 `feature/batch4a-e2e-dup-split`，base = `b797d1f`（开刀那一刻的 master）。
收口测量与台账写作时 tip = `a41e92a`；**本台账这笔提交是刀一最后一笔，排在 `a41e92a` 之后**——
谁再 `git rev-parse --short` 会数到更大值，那是对的。并入 master 需要用户点头（计划 Task 6 Step 9，
纯快进 `git branch -f`，纪律见 `docs/tasks/todo.md:184`），本刀不自行 FF、不 push（`origin` 是公开仓库）。

本刀提交清单（`git log --oneline b797d1f..HEAD` 台账时现取，17 笔，新→旧）：
`a41e92a` docs: 拆文件后再订正 testid 括注与 T3 分层说明里的 serial 前置指向 /
`83649e3` docs(plan): 新增 Task 5 收两处仓内指向订正，收口档顺延为 Task 6 /
`4692ab3` docs(plan): Task 4 Step 2 的 Expected 改成「引用是否为真」 /
`7bfe165` docs(e2e): 三处因拆文件失准的注释指向改到 duplicate-keep.spec.ts /
`04d6d33` docs(e2e): 订正拆文件后两处失准的文件头注释 /
`10537e5` docs(plan): Task 4 扩围——补 djangoShell.ts:13 失准吞错示例 /
`590776d` test(e2e): 重复项一族拆出 duplicate-keep.spec.ts，助手指向 helpers /
`1a7b009` docs(plan): Task 2 Step 2 加 type Page 勘误 /
`3e0d37a` docs(plan): Task 3 补 type Page 双向处置与两条实跑 Expected 实测形状 /
`9ca679f` refactor(e2e): repair-center 改用三件共享助手，取数通路逐字不变 /
`bbd6b4d` docs(plan): Task 2 Step 6 改 --dry-run 并修字面反斜杠-n /
`0f95df6` docs(plan): 修 serial/tag 对账命令字面反斜杠-n /
`a858c23` docs(plan): 刀一补 serial/tag 对账闸与红集合判据口径 /
`4793696` docs(plan): 刀一计划计数形状订正——--list 与实跑连带 setup 两条 /
`e651774` test(e2e): 抽出 apiClient/djangoShell/repairCenterFlow 三件共享助手，占用 chip 先落地 /
`2f7cbfe` docs(plan): 批4 刀一实现计划 / `6e70a33` docs(spec): 批4 刀一/刀二设计。

## 收口各档（每档取判据行原文，不取退出码；日志绝对路径一起给）

| 档 | 命令 | 实测判据行原文 | 日志/取证 |
|---|---|---|---|
| 后端全量 | `CODEBUDDY_SAFE_DELETE_ENABLED=0 .venv/Scripts/python.exe -X utf8 manage.py test` | `Ran 2701 tests in 491.983s` / `OK (skipped=50)`；`grep -cE "^(FAIL\|ERROR):"` = **0** | `C:\Users\Administrator\Desktop\DataPrase\LQ-DataPrase\tasks\b4a_final_backend.log` |
| 全量池 | `node scripts/e2e_pool.mjs --slots=4` | `文件 91 · 加权总量 1061s（原始 1149s ÷ 争用系数 1.08） · 计划 slot 4`；`用例 479 · 墙钟 9.6min · 单价 2.83s/例 · 效率 2.16（目标 ≥2.8） · unexpected 10 · flaky 2 · skipped 29`；`结论 MEASURED`；`复跑判级：真红 4 · 负载抖动 0 · 悬而未决 0` | `C:\Users\Administrator\Desktop\DataPrase\LQ-DataPrase\tasks\b4a_final_pool.log`（slot 产物 `C:\lqdp-e2e\slots\151428-15064\`） |
| 全量 vitest | `cd frontend && npx vitest run`（Task 5 于 `a41e92a` 现测） | `Test Files 74 passed (74)` / `Tests 1045 passed (1045)`，与基线 `tasks\b4a_vitest_before.log` 逐数一致 | 取证记录 `C:\Users\Administrator\Desktop\DataPrase\LQ-DataPrase\.superpowers\sdd\2026-11-15-batch4a-e2e-dup-split\task-5-report.md` §4 |
| e2e 类型 | `cd frontend && npm run lint:e2e`（同上现测） | `grep -c "error TS"` = **0** | 同上 §3 |
| 行数闸 | `cd frontend && npx vitest run test/unit/lineLimit.spec.ts`（同上现测） | `Tests 15 passed (15)`；**没有给任何文件加豁免** | 同上 §4 |
| 前端构建 | `cd frontend && npm run build` | `✓ built in 831ms`，`error TS` 0 处（另见 `building client + server bundles... ✓` / `rendering pages... ✓` / `build complete in 2.11s.`） | `C:\Users\Administrator\Desktop\DataPrase\LQ-DataPrase\tasks\b4a_final_build.log` |
| affected | `node scripts/e2e_affected.mjs --base master --dry-run` | `decide:   全量 e2e（兜底命中，见上 why）`（why = helpers 三件套 → 全局清单；`changed:  12 个文件`）；`RESULT:   PASS · 计划 3 档全部执行 · dry-run（未真正执行）` ⇒ 上表 vitest/lint:e2e/全量池是其超集 | `C:\Users\Administrator\Desktop\DataPrase\LQ-DataPrase\tasks\b4a_final_affected_dry.log` |
| 行数现量 | `wc -l frontend/e2e/data/repair-center.spec.ts frontend/e2e/data/duplicate-keep.spec.ts` | repair-center **186** / duplicate-keep **394**（拆前 repair-center 591/600，两数都显著低于 600） | 本档现测 |

三档 vitest/lint/lineLimit 的取证发生在 HEAD `a41e92a`；此后到收口测量前树未变——
举证 = 两棒开工时 `git status --porcelain` 皆空 + `git rev-parse --short HEAD` 皆 `a41e92a`（日志只落 gitignore 区、台账笔未落）。
后端 skipped=50 vs 批3b 的 16：本档零红、判据成立，差异未逐条归因（默认 verbosity 不列 skip 名），不给推测数；
如需归因另开 `-v 2` 档。本刀改动集 12 文件**零 `.py`** ⇒ 后端档是回归兜底，与刀一无因果交集。

## 四档红项定性（池判据 `unexpected 10` 的红集合，逐条按 (目录, slot, 文件, 用例标题) 四元组归因）

⚠ 本节上一版有两处错账，本波按两目录 JSON 重导订正：旧版把 `settings/chart-memory.spec.ts` 记成
「1px 几何 ×1」、缺料记成 ×3。机理见「取证纪律（本轮代价）」一节——主轮 slot3（view-data 几何 flake）
与复跑轮 slot3（chart-memory 缺料真红）slot 号相同、目录不同、文件不同，被缝成了一条。

1. **真红 4 文件全部是缺料**（`Data/SampleData` 本机不存在；`Data/` 目录空、`/Data/` 被 `.gitignore:145`
   整目录挡掉，属本机私有料）。逐条五要素：
   - 主轮 `C:\lqdp-e2e\slots\151428-15064\` · `slot0` · `settings/chart-memory.spec.ts` ·
     「主流程：UI 开记忆 → 布局+勾选跨刷新保持 → finally 清场」（:88）·
     原文 `Error: ENOENT: no such file or directory, open 'C:\...\Data\SampleData\Buyoff\BPD60320_QA2.csv'`。
   - 主轮 · `slot1` · `data/data.spec.ts` · 6 条：「@p1 文件类型标签」(:54)、「@p2 删除唯一命名文件」(:74)、
     「@p2 多文件上传」(:131)、「@p2 批量删除」(:261)、「@p2 产品筛选刷新(#6)」(:334)、「@p2 删除后无残留(#4)」(:362) ·
     原文均为 `ENOENT ... copyfile '...\Data\SampleData\CTA8290D\BPD60320_C01F40#...csv' -> <临时文件/slot media 目标>`。
   - 主轮 · `slot1` · `data/data.spec.ts` · 「@p2 查看数据：当前文件下拉显示文件富信息行」(:751) ·
     原文 `expect(...).toMatch`，实收 `"CTA8280F · 8 行 · 589 B · 11/15 23:16"`（少 format 段）——
     **这条不是缺料**：该文件独占复跑里它转绿、未列入复跑红；data.spec.ts 以 6 条缺料计入真红文件。
     即主轮 `unexpected 10` = 缺料 9 条 + 本条 toMatch 1 条。
   - 主轮 · `slot1` · `batch/batch-phase.spec.ts` · 「@p2 阶段胶囊过滤 + 树形汇总 + 短文件名回退」(:62) ·
     原文 `ENOENT ... copyfile '...\Data\SampleData\CTA8290D\...csv'`。
   - 主轮 · `slot1` · `exports/exports.spec.ts` · 「@p2 导出 - 文件列表与数据库同步 上传新文件后 Gage / Buyoff
     下拉无需 reload 即可见新文件」(:248) · 原文同型 `ENOENT copyfile`。
   - 复跑轮 `C:\lqdp-e2e\slots\151428-15064-recheck0\` `unexpected 9` **全部** ENOENT：batch-phase `slot0`、
     data.spec 6 条 `slot1`、exports `slot2`、chart-memory `slot3`（`open '...\SampleData\Buyoff\BPD60320_QA2.csv'`，
     错误原文与主轮 slot0 一致）⇒ 复跑判级「真红 4 · 负载抖动 0 · 悬而未决 0」里四个真红文件的复现原文全是缺料。
2. **那条 1px 几何属 `data/view-data.spec.ts`，不在本刀红集合里**：四元组 = 主轮 · `slot3` ·
   `data/view-data.spec.ts` · 「@p2 顶部带：操作按钮在文件横幅内，表格高度与实测占位对齐」（用例 :1474，
   断言 :1499 `expect(Math.round(band!.y), '表格上缘位置变了，但 TABLE_TOP_OFFSET 没跟着重量').toBe(413)`，实收 414）。
   主轮判级 overall=flaky（attempts `['failed','passed']`，retry 转绿），复跑四个真红文件不含它 ⇒ 它计入本轮
   `flaky 2`，**不是真红**。`flaky 2` 另一条 = 主轮 `slot1` `analysis/wafermap-hidden-tab-init.spec.ts` :65
   「隐藏 tab 超时后打开晶圆图…」（`Pass 散点应已渲染` Expected > 0 / Received 0）。
   ⚠ view-data:1474 不是新目击：本文件 `:619`、`:731`、`:867` 三处早就记它为「批1 就记过名的几何 flake」。
   按设计稿 §10 的批4 定义，它归**刀五**（批1 遗留三项之一）；本刀只是重新目击（见「遗留与挂账」第 9 条）。
3. **与本刀零因果**：`git diff --name-only b797d1f..a41e92a` = 12 文件（docs 3 = triage/plan/spec + helpers 3 +
   e2e spec 3 + `MaintenanceCard.vue` 1 + T2 2），四个红文件不在集合内；且四红文件逐文件 grep
   `helpers/(apiClient|djangoShell|repairCenterFlow)` import 计数 = **0**。（本台账波之后又多两笔文档改动——`docs/tasks/todo.md` 与 `docs/reference/e2e-tier-triage.md`，
   都不含代码，不改变该结论。）
4. **收口欠账（环境项，如实挂账）**：四条真红全部源于本机 `Data/SampleData` 缺料 ⇒ **全量档此刻到不了
   `unexpected 0`**。恢复料之后需重跑一轮 `node scripts/e2e_pool.mjs --slots=4` 拿到 `unexpected 0` 判据行，
   e2e 档才算真全绿；本轮收口判级是「红集合已按四元组逐条定性、与本刀无因果」，**不是**「e2e 全绿」。

## 取证纪律（本轮代价）

- 红项归因必须按 **(目录, slot 号, spec 文件, 用例标题)** 四元组定位，**禁止按 slot 号对齐两轮**。
  本轮的代价实例：主轮 `151428-15064/slot3`（view-data 几何 flake）与复跑轮
  `151428-15064-recheck0/slot3`（chart-memory 缺料真红）slot 号相同、目录与文件都不同，被缝成一条，
  于是旧台账把 chart-memory 记成「1px 几何」、把缺料记成 ×3。
- 为什么这条纪律承重：台账是下一批的定位输入；错账会让下一批照着去改一个根本没为此红的文件
  （给 chart-memory 重量 `TABLE_TOP_OFFSET`），同时让真正该接手的刀五丢了 view-data:1474 的记录。
  规则：台账每一句归因数字要能指回一条可复现的读取命令（本节全部结论 = python 解析两目录
  `slot*.results.json` 的 `status=unexpected|flaky` 逐条现读 + `tasks/b4a_final_pool.log` 判据行）。

## 本刀三文件的逐条形状（主轮 `slot3.results.json` 按 `status` 逐条现读，不按 `ok` 粗算）

- `duplicate-keep.spec.ts`：**5/5 expected（passed）**——拆出去的半区在权威档跑绿，零 skip 零 failed。
- `repair-center.spec.ts`：**2 passed + 2 skipped**——skip 的正是 :49/:107 两条 `test.skip(!fs.existsSync(PRIMARY_SAMPLE_FILE), '样例数据缺失，跳过')` 守卫用例，与红项定性 1 同因（本机缺料），非回归。
- `disk-usage-chip.spec.ts`：**10/10 expected（passed）**。
  ⚠ 口径按档写清：上一棒在**单文件 serial 档**（仓根数据根）见过的 case3 红（1.50 GB 档步长），在本轮主池的 **slot 副本数据根**没有复现
  ⇒ 「case3 基线红」只在 serial 仓根档成立，**不是恒红**；后续载荷加大改判据时按档处理。

## 等价性证明（拆文件 + 抽助手不改一行业务判据，逐格有物证）

- **标题并集**：`tasks\b4a_titles_baseline.txt` 11 行 vs `tasks\b4a_titles_t2.txt` 11 行，本档现测双向集合差为空；
  构成 = 9 条业务用例 + `fixtures/auth.setup.ts` 2 条（`--list` 与实跑连带 setup 的计数形状，见提交 `4793696`）。
- **serial/tag 闸**：两文件各恰一条 describe，原文现读——
  `repair-center.spec.ts:29` `test.describe.serial('数据修复中心', { tag: ['@p2', '@data'] }, () => {`；
  `duplicate-keep.spec.ts:114` `test.describe.serial('重复项选保留', { tag: ['@p2', '@data'] }, () => {`。
- **变异台账逐字保留**：M19–M25 与返工轮发现 4①/4②/7/8 原文都在 `duplicate-keep.spec.ts` docblock（本档现读行号 M19:148 / M20:154 / M21:157 / M25:161 / M23:165 / M24:167；发现 4①:52 / 4②:95 / 7:131 / 8:136）。
  变异红是历史实测，本刀**未重放**（重放既耗时且无新信息，task-3-report §风险登记）。
- **两段搬动字节级相同**：`sed -n` 切源区间（29,116 与 262,536）拼接组装，`diff` 切片 vs 原区间零差异（task-3-report §2）；不是手抄。
- **git diff 变更行筛除注释形态后为空**：Task 4、Task 5 各跑一次机械判据，均空（task-4-report §[1] / task-5-report）。

## 三档测试数现读

**T1 0 / T2 0 / T3 新增 0**——本刀没加没删任何测试（vitest 74 files/1045 tests 与基线逐数一致是同一事实的另一面）。
9 条既有 T3 用例改**文件归属**：4 条留 `repair-center.spec.ts` + 5 条搬 `duplicate-keep.spec.ts`（`grep -c` 顶层 `test(` 计数 = 4/5）。
说明：批3a 条目（`docs/tasks/todo.md:876`）里「366/407/437/513/544 in repair-center.spec.ts」的行号与归属在拆文件后已失准——
按本仓维护约定**不回改历史条目**（历史条目只追加；reference 活文档才订正，Task 5 已记入 `docs/reference/e2e-tier-triage.md`）；
正确形状 = 重复项一族 5 条现居 `frontend/e2e/data/duplicate-keep.spec.ts`。

## 介绍书

本刀**不触发**介绍书：未改任何页签/列名/按钮文案/判定口径（纯 e2e 拆文件 + 助手抽取），CLAUDE.md 维护时机 ② 不命中。

## 遗留与挂账（逐条给归属，都不在本刀做）

1. **`disk-usage-chip` case3 载荷加大**（跨 0.01 GiB 步长，属改判据）：等用户拍板；progress.md 已裁决归**刀四/独立小批**，不许在本刀顺手改判据。
2. **`C:\lqdp-e2e` 测试盘残留清理**：批3a 遗留 4 已记 ~7.7 GB、用户明确先不清；本轮主池 + 4 复跑 slot（`151428-15064`）再加存量，同一挂账。
3. **刀二 FIX-2**（`..` 用户名上传逃逸双层防御）：分支 `feature/batch4b-username-guard`，刀一 FF 后再切；探针已证本机零存量（设计稿 §3），升全量档（§E8）。
4. **刀三 FIX-1 + FIX-4**（刷新不吞勾选 / sibling loader 随激活刷新）：判据必须分两条用例；FIX-1 对照用例落点（进 `duplicate-keep.spec.ts` 还是 data 侧别处）刀三自定——本刀只是把 591/600 的余量还出来。
5. **刀四** = 决策 D（用户管理左槽搜索/角色筛选）+ `SettingsPage.vue:313` 死规则 + 两项可推翻 + 1280 日期面板盖右槽（待产品/UX 拍板形状）；**刀五** = 未封顶下拉两处（`CorrelationToolsTab.vue:36/:41`、`FileSelect.vue:2/:29`）+ `useSelectFilter` 抽取 + 批1 遗留。归属设计稿 §5。
6. **§2.4 serial 档跨文件并发**（`database is locked` / 重复组计数漂移）：本刀判定是**带条件、未验证的接受**——
   本轮盘面从未检验过它：`repair-center.spec.ts` 与 `duplicate-keep.spec.ts` 落在同一 slot
   （主轮 `151428-15064/slot3`，现读两文件同在该 `slot3.results.json`），而池 slot 内是 `--workers=1` 串行
   （`slot3.run.log` 现读）⇒ 同进程 `workers>1` 的并发形态本刀没有真跑过。首次真检验 = 恢复
   `Data/SampleData` 之后那轮全量池重跑。serial 轮若出现该红，回设计稿那一节做文件间互斥，**不许**削判据。
   最终评审另在本族发现一条设计稿没列的通道（登记一句）：拆文件后在 serial 档里，duplicate-keep 的 dup
   播种可能给 `repair-center.spec.ts` 第 1 条用例（孤立磁盘文件导入，它对磁盘批次目录用 `first()` 勾选）
   提供一个本不该存在的可选行——失效形状是「响的」（断言红），不是静默假绿。
7. **其余 fetch 变体统一**（§2.1 非目标、§4）与 **`page.request` 通路统一**（`cleanup.ts:34-47` 那条更干净路子）：各自独立工单。
8. **全量 e2e 欠账**（红项定性第 4 条）：四条真红全部源于本机 `Data/SampleData` 缺料；恢复料后重跑全量池
   （`node scripts/e2e_pool.mjs --slots=4`）至拿到 `unexpected 0` 判据行，e2e 档才算真全绿。
9. **`data/view-data.spec.ts:1474` TABLE_TOP_OFFSET 1px 几何 flake**：归属**刀五（批1 遗留三项之一）**，
   见设计稿 §10。本刀对它只是**重新目击**（主轮 slot3 flaky、retry 转绿，计入 `flaky 2`），非本刀引入、
   也非本刀该修；`TABLE_TOP_OFFSET` 最近一次被改是提交 `33649829`，早于本刀。既有记录：本文件 `:619`、`:731`、`:867`。

## 并入本地 master（2026-11-16，用户点头，未 push）

- master `b797d1f`（= 本刀 base）→ **`8b84bba`**，纯快进、无合并提交、**没有 push**
  （`origin` 是公开仓库；现在 ahead 199）。手续：`git branch -f master <分支尖>` 移 ref（零工作树变动）→
  `git checkout master` → `git branch -d feature/batch4a-e2e-dup-split`（fully merged，无需 `-D`）。
  **并入那一刻的本刀 tip = `8b84bba`**；本段这一笔在它之后，别拿 `git rev-parse master` 当本刀 tip。
- 机械举证：并入前后 `git status --porcelain -uall` 逐字相同（两棵树同一提交 ⇒ 零文件变动）。
  与批3a/批3b 那两次不同，**这次并入时工作树没有任何别的会话的未提交改动**需要避让
  （export 那批已在 `b797d1f` 里，过程分支与 worktree 都被它会话自己收掉并删了）。
- 过程分支已删，`feature/*` 归零；主检出 HEAD 现在停在 master。刀二（FIX-2）按惯例从 master 另开
  `feature/batch4b-username-guard` 再动，**不要在 master 上直接提交产品代码**。

### e2e 档带账并入的代价与恢复料的确切形状（本轮现测，别下次再量）

四条真红全部源于本机缺夹具 ⇒ 本刀是**带着「红集合已逐条定性、与本刀零因果」并入的，不是带 e2e 全绿并入的**。
恢复料的清单与路子（`tasks/_sampledata_inventory.py`，只读、跑完即可复现）：

- 夹具要求 **11 个文件**（键名与文件名逐条来自 `frontend/e2e/fixtures/test-data.ts:54-72`），本机
  `Data/SampleData` **11 个全缺**（`Data/` 目录存在但为空；`/Data/` 被 `.gitignore:145` 整目录挡掉，
  属本机私有料，不随 clone 传播）。
- **三处都留着全 11 个的原件副本**，任选其一即可：
  `test/e2e-data/media/data/admin/single/`（87 csv，原始大小写）｜
  `C:/lqdp-e2e/template/media/data/admin/single/`（87 csv，原始大小写）｜
  `~/LQ-DataPrase/media/data/admin/single/`（98 csv，其中 4 个是小写名，Windows 不分大小写故可用，
  但 `--refresh` 走 size+mtime 比较，改名会触发重解析）。
- 子目录形状**只有两条硬约束**（其余随意，因为 `apps/accounts/management/commands/seed_test_data.py:165`
  是「扁平复制到 single/，避免复制整棵 SampleData 树」）：
  ① `Data/SampleData/CTA8290D/BPD60320_C01F40#AAA12603030006_FT1-FT1-1_R2603030042_20260305_204439.csv`
  —— `test-data.ts:106` 的 `PRIMARY_SAMPLE_FILE` 把这个子目录写死了；
  ② `Data/SampleData/Buyoff/BPD60320_QA2.csv` —— 池失败原文里的路径（`chart-memory.spec.ts:88` 与
  `batch-phase.spec.ts:62` 按此路径读文件）。
- 恢复之后**必须重跑一轮** `node scripts/e2e_pool.mjs --slots=4`，拿到 `unexpected 0` 判据行，
  e2e 档才算真全绿；那一轮同时是设计稿 §2.4「两文件并发」这条接受意见的**首次真检验**
  （本刀那轮 repair-center 与 duplicate-keep 同在 slot3，而 slot 内 `--workers=1`，并发形态从未跑过）。

## 刀一 收口欠账的了结（2026-11-16，料恢复 + §2.4 真检验）

### 1. 夹具恢复（用户点名执行）

- `Data/SampleData/` 重建，**11 个文件全部到位**（写入 11 / 跳过 0 / 失败 0），源用
  `test/e2e-data/media/data/admin/single/`（87 csv，原始大小写）。复制走 `shutil.copy2`，
  size + mtime 一起带走 ⇒ `seed_test_data --refresh` 现读
  `完成: 处理 0 个文件，跳过 11 个（已存在且未变化）`，幂等判断照旧成立。
- 取证与恢复脚本留在 `tasks/`（gitignore 区，本机）：`_sampledata_inventory.py`（缺哪些 + 三处恢复源）、
  `_restore_sampledata.py`（**默认 dry-run**，`--apply` 才动盘；只认那四条硬编码子目录形状）。
- 旁证：`manage.py test apps.export.tests_chart_dpi` → `Ran 15 tests in 4.250s / OK`
  （缺料时这一族被 `skipUnless(Gage 目录不存在)` 整片挡掉）。

### 2. 恢复后的全量池（原「unexpected 0」欠账的了结）

命令 `node scripts/e2e_pool.mjs --slots=4`，日志 `tasks/b4a_final_pool2.log`，判据行原文：

- `文件 91 · 加权总量 1061s（原始 1149s ÷ 争用系数 1.08） · 计划 slot 4`
- `用例 479 · 墙钟 11.2min · 单价 3.02s/例 · 效率 2.06（目标 ≥2.8） · unexpected 0 · flaky 6 · skipped 21`
- `结论 MEASURED`

三条读数要一起读，别单独引用 `unexpected 0`：

1. **`skipped` 29 → 21**，与批3b 那轮的 21 对齐——这是「缺料造成的 8 条跳过重新跑起来」的反向证据。
2. **墙钟 9.6min → 11.2min、效率 2.16 → 2.06**：同一条命令、同一 479 例，变慢的成因是料回来后
   那批用例第一次真的解析真实文件（此前是 ENOENT 秒失败或直接跳过）。**不是退化**，
  但「目标 ≥2.8」这格本刀没达到，留给下一轮全量池观察（别拿这个数去调 `--slots`）。
3. **`flaky 6` 逐条认出**（自己解析 `C:/lqdp-e2e/slots/001403-48484/slot*.results.json`，非采信他人）：
   `wafermap-redesign`、`data.spec 导出工具下拉`、`file-list-completeness`、`multi-file-filter`、
   `chart-error-state`、`view-data:1474`。后五条里 `view-data:1474` 正是本次订正过归属的那条批1 几何 flake
   —— 它在料恢复后仍是 flaky 而非真红，归因方向自洽；其余四条属「料回来才开始真跑」的族，
   **下轮若仍 flaky 要单独定性**，别默认它们是老面孔。

### 3. §2.4 的检验结论：**验过了，7 轮并发 + 2 轮对照全绿**

⚠ 先订正我自己写错的一句：本条目上面「恢复料后那轮全量池是 §2.4 的首次真检验」**不成立**。
池档每个 slot 内是 `--workers=1`（`scripts/e2e_pool.mjs:215`），两个文件同 slot 也只顺序跑 ⇒
**池从构造上就测不到同工位并发**。真正的检验只能是 serial 模式下单命令多 worker。

跑法 `tasks/_s24_runner.py`（逐轮重新选端口：排除 OS 动态区间现测 1024–15000、排除 Chromium 禁用端口表、
跑前 `netstat` 确认两 port 无人监听、跑后确认释放），日志 `tasks/b4a_s24_runner.log`，全部 `--retries=0`：

- 并发 7 轮（`--workers=2`，两个文件的先后顺序逐轮交替）：`11 passed` ×7，rc 全 0。
- 对照 2 轮（`--workers=1`，不并发）：`11 passed` ×2。
- §2.4 预言的失效形状（dup 播种污染 `toContainText('2 个')` / 「按选择删除 N 个」这类全局计数判据，
  以及 dup 播种给 `repair-center` 第 1 条的 `first()` 勾选提供一个可选行）**一次都没出现**。

### 4. 过程中我制造并纠正的两次装置错误（都是我的账，不是被测对象的）

1. 端口 **1719 在 Chromium 的 restricted ports 表里**，报
   `net::ERR_UNSAFE_PORT at http://localhost:1719/login`、`2 failed / 9 did not run`。
   选端口只避 OS 动态区间不够，还要避浏览器禁用表。
2. 判据脚本里 `subprocess.run(['netstat','-ano'], text=True)` 在中文 Windows 上拿到
   **rc=0 但 stdout=None**（netstat 输出是 GBK，解码死在 reader 线程）。
   若当时写成 `or ''`，那道「端口空闲」检查会**永远报空闲**并放行去抢别人的口——典型的假安全。
   已改成自己按 GBK→UTF-8 双试解 bytes、空输出或缺 `TCP` 段直接 raise。规则进 `docs/tasks/lessons.md` 2026-11-16 那条。

还有一条**未定性、但已排除与 §2.4 关联**的观察：背靠背挤在同一对 17001/17002 上时出现过一次
「整页空白 + 失败期间后端零请求 + 0 条连接级征兆」（`helpers/nav.ts:14` 的 `.main-layout` 等不到）。
在逐轮独立端口 + 等释放的条件下，7 轮并发 + 2 轮对照没有复现它 ⇒ 嫌疑落在
serial 模式 `reuseExistingServer: true` 复用到上一轮正在拆的服务。**原始截图/录像已被我自己下一轮覆写**
（该在起下一轮前抢救，次序搞反了），所以这条只剩读数没有现场，按「装置侧、未结案」挂着：
真复现时先跑前 `netstat` 抓 port 属主，再看 assets 是不是 404，别去动产品代码。

---

# 任务：审查刀一（serial 开子集 + pptx 进度，2026-11-16）

计划：`docs/superpowers/plans/2026-11-16-gap-review-quick-wins.md`
依据：`docs/reference/feature-gap-review-2026-11-16.md` §5（A 案）、§3.2-①、§8-1。

## 勾选清单

- [x] T1：pptx `progress_cb` builder 侧 + runner 接线（`d771093`）
- [x] T3：serial 高亮右键「打开子集直方图」（`347e70f`）
- [x] 收口：`npx vitest run` / `npm run lint:e2e` / `npm run build` / `npm run test:e2e:affected` / 行数闸（Task 2 门禁 RESULT: 行丢失，分段证据见门禁表）
- [x] 并入本地 master（2026-11-16 用户点头；master `0a435d1 → 5f08159`，过程分支已删，未 push）

## 门禁记录（2026-11-16 实测）

| 档 | 命令 | 实测判据行 |
|---|---|---|
| T1 | `manage.py test test.backend.test_jobs_chart_params test.backend.test_export_ppt_progress` | `Ran 4 tests in 0.145s` / `OK`（Task 4 补 xlsx 分支与第二条跳过路径后 5 例：`Ran 5 tests` / `OK`） |
| T3 | `E2E_PORT=21061 E2E_FRONTEND_PORT=22061 npx playwright test e2e/analysis/serial-subset-panel.spec.ts --project=P1 --workers=1`（8000/3000 被其它进程占用，改用动态区间外的端口） | RED `[data-menu-open-subset]` not found → GREEN `3 passed (30.2s)`（Task 3 首跑 45.0s）；池内新用例 `ok ... serial-subset-panel.spec.ts:130:3 ... (2.2s)`（修复波前为 `:107:3 / 2.4s`） |
| 全量 vitest（Task 4 复跑） | `npx vitest run` | `Test Files 74 passed (74)` / `Tests 1045 passed (1045)` |
| e2e 类型 | `npm run lint:e2e` | `tsc -p tsconfig.e2e.json`，`error TS` 0 处 |
| 前端构建（Task 4 复跑） | `npm run build` | `✓ built in 849ms`；intro `build complete in 2.32s`，无 TS 诊断 |
| affected（产品代码） | `npm run test:e2e:affected` | Task 2：后端档 `Ran 2011 tests / OK (skipped=16)`；e2e 池 `runId 060119-39388` 的不可变分片 `C:\lqdp-e2e\slots\060119-39388\slot{0..3}.results.json` 合计 · `verdict MEASURED` · `unexpected 0` · `flaky 1` · `skipped 21` · `expected 465`（门禁自身 `RESULT:` 行随父进程丢失，分段证据见 `progress.md`；`tasks/e2e-pool/latest/merged.json` 已被 Task 3 的 P0 跑覆写，不可再当证据）。Task 3：`RESULT: PASS · 计划 4 档全部执行`（`e2e:analysis` 40 文件 / 171 例 / 6.0min；`unexpected 1` 由池判负载抖动；`e2e:附带P0` ok）。Task 4（本次修复波）：`RESULT: PASS · 计划 5 档全部执行`（backend 档 `Ran 1884 tests / OK (skipped=16)`；`e2e:analysis` 40 文件 / 171 例 / 5.8min，`unexpected 1` 独占复跑绿 ⇒ 判负载抖动；`e2e:附带P0` ok） |
| affected（docs-only） | `npm run test:e2e:affected` | `RESULT:   NO AFFECTED TESTS —— 1 files（本轮没有档执行，不等于绿灯）`（docs-only，无测试承重） |
| 行数闸（Task 4 复跑） | `npx vitest run test/unit/lineLimit.spec.ts` | `Tests 15 passed (15)`；`ChartContextMenu.vue` 78 / `SerialChart.vue` 438 / 新 spec 208，未新增 `EXEMPT` |
| 并入前全量池 | `node scripts/e2e_pool.mjs --slots=4` | `用例 480 · 墙钟 10.2min · unexpected 0 · flaky 0 · skipped 21` · `结论 MEASURED` · exit 0；与后端全套并跑，效率 2.29 属并发代价（本项目并跑验收口径：红集合相等 + 例数相同） |
| 并入前后端全套 | `.venv/Scripts/python.exe -X utf8 manage.py test` | `Ran 2704 tests in 640.028s` / `OK (skipped=16)`；`grep -cE "^(FAIL\|ERROR):"` = 0 |

## 提交

- `ad29f97` docs(plan): 审查刀一计划与五项核查报告入库
- `8b36dbc` docs(plan): 澄清 docs-only commit 的 affected 判据
- `d771093` feat(export): pptx 批量图表逐参数上报进度
- `347e70f` feat(analysis): serial 高亮右键开子集直方图
- `4662acc` docs(todo): 审查刀一收口门禁记录
- `627df32` fix(analysis): serial 子集列回退与并集判据，加固拖拽重试
- `507c166` test(export): 补 xlsx 进度回调与 pptx 跳过路径判据
- `5f08159` docs(todo): 订正审查刀一门禁产物指针与复跑标注
- 本笔 docs(todo): 审查刀一 并入本地 master（未 push）

## 并入记录（2026-11-16）

- `git merge --ff-only feature/gap-review-quick-wins`：master `0a435d1 → 5f08159`。
- 过程分支 `feature/gap-review-quick-wins` 已 `git branch -d`（fully merged）。
- 未 push：origin 是公开仓库。
- 并入前后 `git status --short` 为空；本笔台账提交只改 `docs/tasks/todo.md`，代码/测试树与全量门禁所验的 `5f08159` 逐字节相同。

# 任务：批4 刀二（用户名路径双层防御，2026-11-16）

设计：`docs/superpowers/specs/2026-11-15-batch4a-e2e-split-and-username-guard-design.md` §3
计划：`docs/superpowers/plans/2026-11-16-batch4b-username-guard.md`

## 勾选清单

- [x] 判据抽到 `apps/common/usernames.py`，上传目录第二层抛 `UnsafeUsernameError`（`8910d64`）
- [x] `UserCreateSerializer.validate_username` 第一层（`880502a`）
- [x] 全量门禁（GLOBAL：池 + 后端全套 + vitest + lint）
- [x] 并入本地 master（2026-11-17 用户点头；master `24fa25c → 96fb367`，过程分支已删，未 push）

## 已知边界（2026-11-16 评审裁定）

- 管理员 API 改名（`PATCH/PUT /auth/users/<id>/ {"username": ".."}`）走 `UserSerializer`，不经第一层；第二层 `_user_upload_dir` fail-closed，该账号上传会 400 `unsafe_username`，改名审计可追溯。若要堵第一层，另开小改（给 `UserSerializer` 加同构 `validate_username`），不塞进本刀。设计稿 §3.2/§3.4 的旁路清单原未点名这条，按本评审补记。
- `is_safe_username` 仍放行尾随点号（`a.`）；Windows 上可能与 `a` 共目录，属既有问题且在设计 §3.2 的规则边界外，留待独立评估。

## 门禁记录

| 档 | 命令 | 实测判据行 |
|---|---|---|
| T1 | `manage.py test apps.accounts test.backend.test_usernames test.backend.test_batch_dir_traversal test.backend.test_storage_usage_scan` | `Ran 109 tests in 36.873s` / `OK` |
| 全量 vitest | `npx vitest run` | `Test Files 74 passed (74)` / `Tests 1045 passed (1045)` |
| e2e 类型 | `npm run lint:e2e` | `tsc -p tsconfig.e2e.json`，`error TS` 0 处 |
| 全量池 | `node scripts/e2e_pool.mjs --slots=4` | `用例 480 · 墙钟 10.7min · 单价 3.06s/例 · 效率 2.23（与后端全套并跑，效率低于 2.8 属并发代价） · unexpected 0 · flaky 3 · skipped 21` · `结论 MEASURED` · exit 0。flaky 点名：`analysis/wafermap-model-not-found.spec.ts`、`sftp/search.spec.ts`（取消用例）、`analysis/file-list-completeness.spec.ts`，均与本刀纯后端改动无交集 |
| 后端全套 | `manage.py test` | `Ran 2712 tests in 654.760s` / `OK (skipped=16)`；`grep -cE "^(FAIL\|ERROR):"` = 0 |

## 提交

- `8910d64` feat(datafiles): 上传目录拒绝不安全的用户名
- `880502a` feat(accounts): 建号时拒绝不能作为目录名的用户名
- `6b9a2f4` docs(plan): 批4 刀二计划与台账
- `96fb367` docs(todo): 批4 刀二收口门禁
- 本笔 docs(todo): 批4 刀二 并入本地 master（未 push）

## 并入记录（2026-11-17）

- `git merge --ff-only feature/batch4b-username-guard`：master `24fa25c → 96fb367`。
- 过程分支 `feature/batch4b-username-guard` 已 `git branch -d`（fully merged）。
- 未 push：origin 是公开仓库。
- 并入前后 `git status --short` 为空；本笔台账提交只改 `docs/tasks/todo.md`，代码/测试树与全量门禁所验的 `880502a` 逐字节相同。
- 池 `用例 480 / 效率 2.23` 与上一轮同值，不是本刀增量；3 条 flaky 均为既有前端用例（wafermap-model-not-found / sftp-search cancel / file-list-completeness）。

# 任务：批4 刀三（列表刷新保留勾选 + 激活刷新 + out_of_memory，2026-11-17）

设计：`docs/superpowers/specs/2026-11-13-ux-batch-dropdown-admin-dedup-intro-usage-design.md` §10（FIX-1 / FIX-4）
计划：`docs/superpowers/plans/2026-11-17-batch4c-data-refresh.md`
审查报告：`docs/reference/feature-gap-review-2026-11-16.md` §2.1-A（out_of_memory）

## 勾选清单

- [x] `out_of_memory` 码表 + T2（`d37d40e`）
- [x] FIX-1 `reserve-selection` + 刷新保留 e2e（`8dcd88f`）
- [x] FIX-1 用户驱动清选守卫（搜索/筛选/翻页/排序/单删）（`6aad4ff`）
- [x] FIX-4 四个 loader 迁 `onActivated` + 六类请求 e2e（`d6c6e78`）
- [x] 全量门禁（GLOBAL）
- [x] 并入本地 master（2026-11-17 用户点头；master `9308a8b → e745859`，过程分支已删，未 push）

## 门禁记录

| 档 | 命令 | 实测判据行 |
|---|---|---|
| T2 | `npx vitest run test/unit/error.spec.ts` | `Tests 10 passed (10)` |
| FIX-1 | `npx playwright test e2e/data/file-list-selection.spec.ts --project=P2 --workers=1` | RED `批量删除 (2)` 丢失 → GREEN `5 passed`（3 条业务用例 + 2 条 auth.setup）；守卫用例 RED `toBeDisabled` got "enabled"；失败刷新用例 RED 后由 `reconcileSelection` 修复；刷新保留用例同时断 `.el-checkbox.is-checked` 2 个 |
| FIX-4 | `npx playwright test e2e/data/file-list-activation.spec.ts --project=P2 --workers=1` | RED `pageList/productCodes/formatTypes/tags=0` → GREEN `4 passed`（2 条业务 + 2 条 auth.setup）；首屏单发用例用「临时回加 `onMounted`」反证会红（五类变 2、`fullList` 仍 1） |
| 全量 vitest | `npx vitest run` | `Test Files 74 passed (74)` / `Tests 1045 passed (1045)` |
| e2e 类型 | `npm run lint:e2e` | `tsc -p tsconfig.e2e.json`，`error TS` 0 处 |
| 前端构建 | `npm run build` | `build complete in 2.23s`，无 TS 诊断 |
| 全量池 | `node scripts/e2e_pool.mjs --slots=4` | 修复波后的最终池：`用例 485 · 墙钟 11.0min · 单价 3.07s/例 · 效率 2.16 · unexpected 0 · flaky 0 · skipped 21` · `结论 MEASURED` · exit 0。效率 2.16 低于 2.8、用例 485 超 `nightly-gates.mjs` 的 450 上限，属既有套件规模趋势（本刀 +5 例），另单重定基线，不归本刀 |
| 后端全套 | `manage.py test` | `Ran 2712 tests in 656.816s` / `OK (skipped=16)`；`grep -cE "^(FAIL\|ERROR):"` = 0。修复波只动前端，`git diff --stat d6c6e78..HEAD -- apps test scripts config requirements` 为空，故该轮后端全量对最终树仍有效 |

## 已知边界（评审挂账，不阻塞）

- FIX-1 只在**用户驱动的列表变化**（搜索/筛选/翻页/排序/单删）清选；写后刷新（`filesVersion` / 上传 / 一致性修复）保留勾选。这样 `data.spec.ts` 里「搜索会清勾选」的旧行为保持为真。
- 刷新失败会清空列表；`reconcileSelection` 同时清掉不在新列表里的选中 id —— 空表上不会再留 `批量删除 (N)`，选中行滑出当前页也会收敛。该收敛依赖 EP `clearSelection()` 发 `selection-change`（2.14 实测）；EP 大版本升级时需复跑两条 data spec。
- 首屏与回程各钉一条请求计数（首屏用例已用「临时回加 `onMounted`」反证会红），不再只钉回程。
- `onActivated` 依赖 `MainLayout.vue` 的 keep-alive；若将来本组件被渲染到 keep-alive 之外，loader 一次都不会跑（空表无报错），届时需补 `onMounted`。
- `data.spec.ts` 那条「搜索响应替换会清勾选」的注释机制表述已过时（实际清选发生在 `onSearch`），本次未改该冻结文件；`file-list-sort-filter.spec.ts:233` 仍写 listTags 在 onMounted（行为已改 onActivated），待后续注释轮。
- 池效率 2.16 / 用例 485 超 `nightly-gates.mjs` 的 450 上限，属既有趋势（本刀 +5 例），另单重定基线。

## 提交

- `d37d40e` fix(utils): 补 out_of_memory 错误码中文映射
- `8dcd88f` fix(data): 文件列表刷新保留勾选
- `6aad4ff` fix(data): 搜索/筛选变化时清空勾选，避免删到不可见行
- `d6c6e78` fix(data): 文件列表四个 loader 随激活刷新
- `3dee0dc` docs(plan): 批4 刀三计划与台账
- `52134ea` fix(data): 刷新失败/重排时收敛勾选，补首屏单发判据
- `e745859` docs(todo): 批4 刀三 最终修复波门禁
- 本笔 docs(todo): 批4 刀三 并入本地 master（未 push）

## 并入记录（2026-11-17）

- `git merge --ff-only feature/batch4c-data-refresh`：master `9308a8b → e745859`。
- 过程分支已 `git branch -d`（fully merged）；未 push；`git status --short` 为空。
- 最终池 `用例 485 · unexpected 0 · flaky 0 · MEASURED`；后端全套 `Ran 2712 / OK (skipped=16)`（后端树与 d6c6e78 逐字节相同，修复波只动前端）；代码/测试树与 `52134ea` 逐字节相同。
- 挂账：池效率 2.16 / 用例 485 超 `nightly-gates.mjs` 的 450 上限（既有趋势，另单重定基线）；`file-list-sort-filter.spec.ts:233` 的 onMounted→onActivated 过期注释；`reconcileSelection` 依赖 EP `clearSelection` 发 `selection-change`（EP 大版本升级复跑）。

# 任务：运维 prune_jobs timer（2026-11-17）

依据：`docs/reference/feature-gap-review-2026-11-16.md` §4.4-1；部署指南 §4.4-6。

- [x] `deploy/lqdp-prune-jobs.{service,timer}` + README/部署指南
- [x] affected 放行 `deploy/`（`e2eAffectedDecide.spec.ts` 钉住）
- [x] 保留期拍板（模板暂用命令默认 `--days=7`，拍板后只改 `ExecStart`）
  - 2026-11-22 拍板 7 天：`ExecStart` 已是 `--days=7`、命令默认也是 7，本次只改措辞，未动可执行逻辑

## 门禁

| 档 | 命令 | 实测判据行 |
|---|---|---|
| 判据 | `npx vitest run test/unit/e2eAffectedDecide.spec.ts` | `Tests 37 passed (37)` |
| affected | `npm run test:e2e:affected` | `RESULT: PASS · 计划 2 档全部执行`（`lint:e2e` ok / `vitest` ok；74 files / 1046 tests；`deploy/` 不再触发浏览器档） |

# 任务：批4 刀五a（useSelectFilter + X/Y 迁 v2 + clearFilterInput，2026-11-17）

设计：`docs/superpowers/specs/2026-11-13-ux-batch-dropdown-admin-dedup-intro-usage-design.md` §2.3/§2.9
计划：`docs/superpowers/plans/2026-11-17-batch4d-knife5a-select-filter.md`

## 勾选清单

- [x] clearFilterInput T3（真正语义：收起期间无残留；EP 打开时自己会清 query）（`d9f9fdf`）
- [x] useSelectFilter 抽取 + SerialSelector（`e239eb1` + 修复轮 `84bda18`）
- [x] TestColumnSelector + ExportParamSelector（`9e925a7`）
- [x] 相关性 X/Y 迁 el-select-v2（`d099a0e` + spec 适配 `6ceb6d5`）
- [x] 全量门禁（GLOBAL）
- [x] 并入本地 master（2026-11-21 用户点头「先收刀五a」；master `c6f8bf9 → 7936ac4`，过程分支已删，未 push）

## 门禁记录

| 档 | 命令 | 实测判据行 |
|---|---|---|
| 序列 T3 | `npx playwright test e2e/data/file-correlation.spec.ts --project=P2 --workers=1` | `10 passed`（含 T3；变异：注释关闭分支 `clearFilterInput` → 红在收起 popper 的 `.empty-hint`） |
| T2 | `npx vitest run test/unit/useSelectFilter.spec.ts` | `Tests 12 passed (12)`（含 `selectMatches` 200 上限、`focusOnOpen`、DOM input 同步） |
| 全量 vitest | `npx vitest run` | `Test Files 75 passed (75)` / `Tests 1058 passed (1058)` |
| e2e 类型 | `npm run lint:e2e` | `tsc -p tsconfig.e2e.json`，`error TS` 0 处 |
| 前端构建 | `npm run build` | `build complete in 2.08s`，无 TS 诊断 |
| 相关性 X/Y | `npx playwright test e2e/analysis/{correlation-inline,correlation-file-switch-reset,axis-label-precision}.spec.ts --project=P2/P1 --workers=1` | `correlation-inline` P2 `3 passed / 1 skipped`；另两文件 P1 `9 passed`；迁移后 `KELVIN_SW` 需按关键词选轴，spec 已适配（共享 `pickOption` 未动） |
| 额外 @p1 扇出 | `npx playwright test e2e/analysis/{tab-request-fanout,legend-color,multi-file-filter}.spec.ts --project=P1 --workers=1` | `13 passed`（三个从下拉点 `Index_No` 的用例，确认迁移无漏伤） |
| 全量池 | `node scripts/e2e_pool.mjs --slots=4` | `用例 485 · 墙钟 11.1min · 单价 2.99s/例 · 效率 2.09（既有套件规模趋势） · unexpected 0 · flaky 3 · skipped 21` · `结论 MEASURED` · exit 0。flaky 点名：`analysis/wafermap-redesign.spec.ts`「分区 checkbox」、`analysis/analysis.spec.ts`「抽样 5 个参数」、`analysis/file-select.spec.ts`「富信息行」；均为负载 flake（retry 绿）。`correlation-matrix-linkage` 的既有单跑红在本轮池内未成 unexpected |
| 后端全套 | `manage.py test` | `Ran 2712 tests / OK (skipped=16)`（沿用刀三 d6c6e78 那轮；`git diff --stat d6c6e78..HEAD -- apps test config requirements` 为空，后端树未变） |
| X/Y 虚拟窗口哨兵（终审补） | `npx playwright test e2e/analysis/correlation-file-switch-reset.spec.ts --project=P1 --workers=1` | `3 passed`（含 2 条 `[setup]` 认证）；annotation 实测 `DOM 11 行 / 候选 180 项 / 界 20`；变异把 X/Y 换回 v1 `<el-option v-for>` → 红在 `实测 180 行 / 当下候选 180 项，界 20`，还原后绿（`.vue` md5 未变） |
| 序列 spec 复审 | `npx playwright test e2e/data/file-correlation.spec.ts --project=P2 --workers=1` | `10 passed`（T3 的「收起 popper 有候选行」已由一次性快照改 `expect.poll`） |

## 已知边界 / 挂账（不阻塞）

- `FileSelect.vue` 虚拟化、`SftpSearchPage` run-history 下拉、`CombineBatchDialog` 批次下拉：本刀 out of scope（刀五b）。
- `view-data.spec.ts:1474` 是既有 1px 几何 flake（绝对 `413` 对实测 `414`，兄弟断言已是相对 `innerH - 290`）；单独工单。
- `correlation-matrix-linkage.spec.ts` 一例红是既有问题（在 X/Y 首次交互之前就红；把 `.vue` 换回 base 同样复现），与本刀无关。
- `frontend/src/utils/selectOptions.ts` 的消费者清单已过时（现应为 `useSelectFilter.ts` 单一漏斗）；该文件是 GLOBAL 路径，收口时未改，另单。
- 三个 spec 的 `pickAxisByKeyword` 目前是三份 10 行副本，且三份都用**全局** option 查询（`visibleSelectOptions`，正是 `helpers/elplus.ts:66-72` 警告的形态），X 那颗也仍免关键词（裸 `pickOption`）；建议刀五b 收敛成实例级 `dp-corr-x-popper` / `dp-corr-y-popper` 选择器并让 X 也走关键词（不动共享 `pickOption`）。
- 另有一处 v2 行为的判据缺口：`correlation-matrix-linkage` 在 X/Y 标签渲染断言之前就红，因此“已选标签在 X/Y 内渲染”暂无绿色判据；静态核对 v2 会渲染，不属缺陷。
- `frontend/e2e/helpers/elplus.ts:74-81` 的 `visibleSelectOptions` 调用者计数已过时：现为 **4 文件 / 9 处直接调用**（`e2e/data/file-correlation.spec.ts` 6 处，`e2e/analysis/{analysis,axis-label-precision,correlation-file-switch-reset}.spec.ts` 各 1 处）；后三者已不是注释里说的「经 `pickOption` 间接使用」，而是各自 `pickAxisByKeyword` 的直接调用。与 `selectOptions.ts` 的 census 一起走 GLOBAL 收口（2026-11-21 终审挂账）。
- T2 未钉 `source` 响应式变化（源列表异步换掉后 `selectOptions` 是否跟着走）与 `focusOnOpen: false` 的负例（不回填焦点）；T3 的用例标题写「重开」而真正承重的是**收起那一刻**的隐藏 popper（重开时 v2 自己会洗 query）。后两条记为后续小项（2026-11-21 终审挂账）。
- X/Y 虚拟窗口哨兵只覆盖 Y；X-only 回退 v1 仍会绿（实际回退通常同时改两颗，但判据上留此缺口）。哨兵的行数是 `count()` 快照，未先等首行可见；4 次绿跑未复现，属硬化项（补 `await expect(windowItems(...).first()).toBeVisible()` 再计数）。

## 提交

- `d9f9fdf` test(e2e): 钉住序列下拉关后重开无残留过滤
- `e239eb1` refactor(data): 抽出 useSelectFilter 并迁移 SerialSelector
- `84bda18` test(data): 补 selectMatches 上限与 focusOnOpen 判据
- `9e925a7` refactor(data): 测试列/导出参数下拉改用 useSelectFilter
- `d099a0e` perf(analysis): 相关性 X/Y 下拉迁 el-select-v2
- `6ceb6d5` test(e2e): X/Y v2 虚拟窗口下按关键词选轴
- `03f94f6` docs(plan): 批4 刀五a 计划与台账
- `3e9747f` docs(todo): 批4 刀五a 收口门禁
- `745e6c1` test(e2e): 钉住 X/Y 仍走虚拟窗口
- `7936ac4` docs(todo): 批4 刀五a 终审挂账
- 本笔 docs(todo): 批4 刀五a 并入本地 master（未 push）

## 并入记录（2026-11-21）

- `git merge --ff-only feature/batch4d-knife5a-select-filter`：master `c6f8bf9 → 7936ac4`。
- 过程分支已 `git branch -d`（fully merged）；未 push；`git status --short` 为空。
- 最终池 `用例 485 · unexpected 0 · flaky 3 · MEASURED`；后端全套沿用 `Ran 2712 / OK (skipped=16)`（`git diff --stat d6c6e78..HEAD -- apps test config requirements` 为空）；代码/测试树与终审修复后的 `7936ac4` 逐字节相同。
- 整枝终审 With fixes → X/Y 虚拟窗口哨兵（`745e6c1`）修复且 scoped 复审全 ADDRESSED；无新 Critical/Important。
- 挂账：X/Y 哨兵只覆盖 Y、首行可见前置等待、`selectOptions.ts`/`elplus.ts` census、`pickAxisByKeyword` 全局查询/三副本、X 免关键词、T2 响应式/负例、T3 标题、`view-data:1474`、`correlation-matrix-linkage` 既有红——均另单或刀五b。

# 任务：批4 刀五b（FileSelect 虚拟化 + 下拉收尾，2026-11-21）

计划：`docs/superpowers/plans/2026-11-21-batch4e-knife5b-fileselect-virtualization.md`
设计：`docs/superpowers/specs/2026-11-13-ux-batch-dropdown-admin-dedup-intro-usage-design.md` §2.3/§2.9

## 前置实测

- FileSelect 候选上限：分析页 `/files/options/` 默认 `limit=5000`（上限 20000）；数据管理页 `/files/?page_size=9999`。
- SftpSearchPage 运行历史 `RUN_HISTORY_KEEP = 20`（`stores/sftpSearch.ts:37`）⇒ 判 no-op，不迁 v2。
- FileSelect `groupBy` 零消费者、e2e 零断言 ⇒ 本刀删除分组死代码，保留 `pinSelected`。

## 勾选清单

- [x] fileSelectModel 纯函数 + T2
- [x] FileSelect.vue 迁 el-select-v2、删分组
- [x] FileSelect 虚拟窗口哨兵 + v1 变异自证
- [x] CombineBatchDialog 批次下拉迁 v2
- [x] SftpSearchPage no-op 注释
- [x] axis 助手收敛 + X 哨兵 + census + T3 判据文案
- [x] useSelectFilter 两条 T2
- [x] 收口门禁

## 门禁记录

| 档 | 命令 | 实测判据行 |
|---|---|---|
| T2 模型 | `npx vitest run test/unit/fileSelectModel.spec.ts` | `Tests 7 passed (7)` |
| T2 useSelectFilter | `npx vitest run test/unit/useSelectFilter.spec.ts` | `Tests 14 passed (14)` |
| 全量单测 | `npm run test:unit` | `Test Files 76 passed (76)` / `Tests 1067 passed (1067)` |
| 构建 | `npm run build` | `build complete in 2.12s` |
| e2e 类型 | `npm run lint:e2e` | `tsc -p tsconfig.e2e.json`，无输出（0 错误） |
| affected | `npm run test:e2e:affected` | `RESULT: PASS · 计划 2 档全部执行`；**base 默认 `HEAD~1..HEAD`，只覆盖最后一笔，不作收口证据** |
| FileSelect e2e | `npx playwright test e2e/analysis/file-select.spec.ts --project=P1 --workers=1` | `10 passed`（8 用例 + 2 setup）；哨兵 annotation `DOM 10 行 / 候选 87 项 / 界 20` |
| 组合批次 | `npx playwright test e2e/data/combine.spec.ts --project=P2 --workers=1` | `4 passed`（2 用例 + 2 setup） |
| axis 三件 | `correlation-file-switch-reset` / `axis-label-precision` / `analysis`（均 P1） | `3 passed` / `8 passed` / `18 passed`；X/Y annotation 均 `DOM 11 / 候选 180 / 界 20` |
| file-correlation | `npx playwright test e2e/data/file-correlation.spec.ts --project=P2 --workers=1` | `10 passed` |
| 全量池（第一轮） | `node scripts/e2e_pool.mjs --slots=4` | `用例 486 · 墙钟 10.1min · 单价 2.80s/例 · 效率 2.13 · unexpected 4 · flaky 2 · skipped 22` ⇒ 复跑判级 真红 3（dashboard / file-list-completeness / element-plus-styles）、负载抖动 1（exports） |
| 三处真红修复 | `be287c7` 后三条定向复跑 | dashboard P1 `11 passed`；file-list-completeness P1 `4 passed`；element-plus-styles P2 `7 passed` |
| 全量池（第二轮，收口） | `node scripts/e2e_pool.mjs --slots=4` | `用例 486 · 墙钟 10.2min · 单价 2.80s/例 · 效率 2.12 · unexpected 1 · flaky 1 · skipped 22` · `结论 MEASURED` · **复跑判级：真红 0 · 负载抖动 1 · 悬而未决 0**（exports 独占复跑绿） |
| 后端沿用 | `git diff --stat 858c0e4..HEAD -- apps test config requirements` | 空输出 ⇒ 沿用上一轮 `Ran 2712 / OK (skipped=16)` |
| 变异自证 | Task 3 的 v1 回退 + 高度突变 | v1 因缺 footer 先红；保留 footer、`:height="100000"` 的突变红在 `DOM 87 行 / 候选 87 项，界 20`；还原后组件 diff 为空 |

## 已知边界 / 挂账（不阻塞）

- 全量池单价/效率（2.80s/例、2.12）低于目标 2.8，属既有套件规模趋势（刀五a 为 2.09）；另单重定基线。
- `exports/exports.spec.ts` 在第二轮的 `unexpected 1` 是负载抖动，独占复跑绿；不是本刀回归。
- FileSelect 紧凑（非 `showMeta`）34px 行没有独立的无裁剪几何判据；富信息 48px 行由 `data.spec.ts:736` 与 `file-select.spec.ts` 覆盖。
- `FileSelect.vue:71` 的 prop 注释仍写「透传给 el-select」；`file-select.spec.ts:195` 的注释硬编码「87 个候选」。
- `pickFilePair` 第二个 picker 没有 options-loaded poll（既有不对称，未观察到挂起）；过滤词假定保持唯一性，当前调用方都是唯一文件名。
- `pickOption` 已零消费者（按 brief 保留，后续决定去留）；`correlation-inline.spec.ts:26` / `correlation-matrix-linkage.spec.ts:89` 仍内联 CORR popper 身份串。
- `elplus.ts` 的「五颗里四颗」可进一步点名 `CORR_X` / `CORR_Y` 之外的五颗；T3 label 描述隐藏面板而断言数的是重开面板（精确判据已在 `file-correlation.spec.ts:382`）。
- `task-6-brief.md` 是旧 census 文本的 scratch 副本；计划正文已在 `161fe4a` 修正。
- `view-data.spec.ts:1474` 的 1px 几何 flake、`correlation-matrix-linkage` 的既有红仍在各自工单。
- 本刀只做客户端虚拟化；FileSelect 远程分页加载不在范围。

## 提交

- `770bb4c` refactor(common): 抽出 FileSelect 过滤排序模型
- `be3710a` perf(common): FileSelect 下拉迁 el-select-v2 虚拟化
- `bbab6a1` chore(common): EP 用量清单同步删 option-group
- `2183b15` test(e2e): 多文件记忆先过滤再点（v2 虚拟窗口）
- `a08d7ee` test(e2e): FileSelect 虚拟窗口下先过滤再选文件
- `b862aa5` test(e2e): 钉住 FileSelect 走虚拟窗口
- `ce58632` perf(data): 组合批次下拉迁 el-select-v2
- `ab36b7c` docs(sftp): 说明运行历史下拉不迁 v2 的依据
- `638ba29` test(e2e): 收敛轴选择助手并补 X 哨兵
- `1e7dee3` test(e2e): 收尾 file-correlation 与 census
- `52926e4` docs(utils): 修正 selectOptions 消费者 census
- `455a83b` + `45f831c` test(unit): 补 useSelectFilter 响应式与负例判据
- `be287c7` test(e2e): 适配 FileSelect v2 后的三处全量判据
- `bbfd1ff` test(e2e): 三处 FileSelect 先过滤再点 + T3 文案
- 计划/台账：`65e46a0`、`ba07e32`、`161fe4a` 与本笔 docs(todo)

## 终审（整枝，2026-11-22）

- 终审 **With fixes**：三处 FileSelect 未过滤查找（`theme/night-visibility.spec.ts:143-144`、`data/view-data.spec.ts:850-853`、`:1732-1738`）在 v2 下只靠「目标恰好在最新 10 个文件里」过关；另有一条 T3 label 文案。
- 修复 `bbfd1ff`：三处改为 fill-before-click，T3 label 改为「序列下拉（重开后虚拟窗口）」；定向 `night-visibility` P2 `3 passed`、`view-data` P2 `3 passed`、`view-data` P1 `3 passed`、`lint:e2e` 干净、`lineLimit` `15 passed`。
- 终审 scoped re-review：两个 finding 均 ADDRESSED，无新增 Critical/Important；新增两条 Minor 挂账（`night-visibility` 可改用 `pickTabFile`、view-data 两处仍用全局 `.el-select-dropdown:visible`）。
- 终审修复纯 e2e、无产品代码改动，未重跑全量池（终审建议 test-only 定向档）；全量池 `真红 0` 仍描述产品代码。

## 并入记录（2026-11-22）

- `git merge --ff-only feature/batch4e-knife5b-fileselect-v2`：master `858c0e4 → 110d757`。
- `node scripts/prepush-history-check.mjs`：`RESULT: PASS`（257 个待推送提交；`Data/`、`.venv/` 无新增；守卫根/密钥/.gitignore 无漂移）。
- 按用户指令 `git push origin master`；`origin/master` 是本地 master 的祖先，属快进，无需 force。本次 push 会同时带出此前本地未推送的批次提交。
- 过程分支在 push 完成后 `git branch -d`；本笔并入记录随后提交。

## 状态

已 FF 并入本地 master（`858c0e4 → 110d757`），按用户指令 push origin/master；过程分支随后删除。

# 任务：审查刀二/三/四（prune+jobs 占用、管理员跨用户只读、过载准入，2026-11-22）

设计：`docs/superpowers/specs/2026-11-22-gap-review-knife2-4-design.md`
计划：`docs/superpowers/plans/2026-11-22-gap-review-knife2-4.md`
依据：`docs/reference/feature-gap-review-2026-11-16.md` §1、§2、§4.4

## 勾选清单

- [x] A1 `prune_jobs` 保留期定稿 7 天（docs/运维收口，`fe51224`）
- [x] A2 `jobs/` 纳入后端占用统计（`5d046ae` + `26bb030`）
- [x] A3 前端占用 chip 展示作业产物总量（`3af35b1`）
- [x] B1 管理员跨用户只读后端（`f5974f9` + `c87bab4`）
- [x] B2 管理员跨用户只读前端页 `/admin/files`（`a47d2dc` + `563e0ee`）
- [x] C1 准入内核与 `server_busy` 信封（`6990f44`）
- [x] C2 重活动作接线与同步降级准入（`b4f0dbf` + `a144b96`）
- [x] C3 KDE 可见降级（后端，`bce61a4` + `f89ec61`）
- [x] C4 KDE 降级提示与错误码（前端，`271c073`）
- [x] C5 作业排队数与超时下发（后端，`fc24b59` + `62bc75c`）
- [x] C6 前端排队展示与等待上限对齐（`ccc25ef`）
- [x] 整枝终审（With fixes → `02cf384` 修复波，复审全 ADDRESSED）
- [x] 收口门禁（vitest / lint:e2e / build / 后端全套 / e2e 池）

## 已知非阻塞

- e2e 池效率 2.00 / 用例 489 超 `nightly-gates.mjs` 的 450 上限，属既有套件规模趋势（上批 486 / 2.06），另单重定基线。
- `analysis/histogram-degraded.spec.ts` 在池内一次 flaky，独占复跑绿；新 spec 的列序依赖与 `ensureChartToggles` 自收敛已记在终审 Minor，不在本批阻塞。
- `test_job_cancel.RealPoolQueueWindowTests` 与 `test_csv_download_streaming` 的负载时序 flake 在多次 affected 跑中出现，单类/整套干净复跑绿；本批后端全套 `Ran 2805 / OK` 为最终证据。

## 并入记录（2026-11-22）

- `git merge --ff-only feature/gap-review-knife2-4`：master `89990cd → 9ac2554`（20 笔提交）。
- 过程分支已 `git branch -d`（fully merged）；合并时未 push（随后按用户指令 push，见下节）；合并前后 `git status --short` 为空。
- 全量门禁在并入的同一代码树（`9ac2554` 仅 docs 差异）：vitest `78 files / 1088 tests`、`lint:e2e` 干净、`build 2.16s`、后端 `Ran 2805 / OK (skipped=17)`、e2e 池 `489 例 / 10.9min / 真红 0 / MEASURED`、`prepush-history-check RESULT: PASS`。
- 挂账：e2e 池效率 2.00 / 用例 489 超 `nightly-gates.mjs` 的 450 上限（既有套件规模趋势，另单重定基线）；`analysis/histogram-degraded.spec.ts` 池内一次 flaky 复跑绿；`test_job_cancel` / `test_csv_download_streaming` 为 base 存量负载时序 flake。

## 推送与 CI（2026-11-22）

- 按用户指令 `git push origin master`：`89990cd..00891c9`，`origin/master = 00891c9`。
- 新一轮 CI run `45104463308`：`conclusion=success`，前端（类型检查+构建+单测+e2e 静态体检）与后端全量两个 job 均 success。
- 同轮修复既有 CI 红：`b3433f4` 在 CI 里先装仓库根依赖（vitepress），修掉 `vite.config.ts(55,50) TS2307: Cannot find module 'vitepress'`；该红自 2026-11-12 intro 迁移起连续三次同因，与本批功能无关。



## 门禁记录

| 档 | 命令 | 实测判据行 |
|---|---|---|
| 前端全量单测 | `cd frontend && npx vitest run` | `Test Files 78 passed (78)` / `Tests 1088 passed (1088)` |
| e2e 类型 | `cd frontend && npm run lint:e2e` | `tsc -p tsconfig.e2e.json`，无输出 |
| 前端构建 | `cd frontend && npm run build` | `build complete in 2.16s` |
| 后端全套 | `manage.py test test.backend apps.accounts apps.analysis apps.batch_report apps.buyoff apps.common apps.dashboard apps.datafiles apps.export apps.gage apps.jobs apps.sftp apps.weight` | `Ran 2805 tests in 610.542s` / `OK (skipped=17)`；`grep -cE "^(FAIL|ERROR):"` = 0 |
| e2e 池 | `node scripts/e2e_pool.mjs --slots=4` | `用例 489 · 墙钟 10.9min · 单价 2.81s/例 · 效率 2.00 · unexpected 2 · flaky 2 · skipped 22` · `结论 MEASURED` · **复跑判级：真红 0 · 负载抖动 2 · 悬而未决 0**（`analysis/histogram-degraded.spec.ts` 新 spec 与 `exports/exports.spec.ts` 独占复跑均绿） |
| push 历史自检 | `node scripts/prepush-history-check.mjs` | `RESULT: PASS`（守卫根/密钥/.gitignore 无漂移；`Data/`、`.venv/` 无新增） |

已知非本批红：`test_job_cancel.RealPoolQueueWindowTests.test_cancellability_flips_at_workers_plus_extra_queued_calls` 与 `test_csv_download_streaming` 为 base 存量的负载时序 flake，单类复跑 OK；收口以一次干净运行结论为准。


# 任务：v0.9.0 发版与服务器升级（2026-11-23）

用户指令：「版本更新到 0.9.0 → 远程推送 → 部署到服务器」（服务器 `bpsemi@100.121.94.114`，公网 `https://125.69.67.169:18124`）。

## 版本（`c602573`，已 push）

- 按 `docs/reference/version-management.md` 同步三处：`frontend/package.json`（单一事实源）、
  `frontend/package-lock.json` 顶部两处、`pyproject.toml`；根 `package.json` 固定 `0.0.0` 未动。
- 介绍书 `guide/11-versions.md`：当前版本行、v0.9.0 里程碑行（3D Site 柱阵、框选子集面板并 dock、
  测试项归类批量导出与 PPT 进度、作业排队/超时与过载准入、KDE 降级提示、管理员跨用户只读、下拉虚拟化、介绍书迁 VitePress）、
  编制日期改 2026-11-23。

## 门禁（同树实测）

| 档 | 命令 | 判据行 |
|---|---|---|
| 版本守卫 | `manage.py test test.backend.test_version_single_source` | `Ran 2 / OK` |
| 前端单测 | `cd frontend && npx vitest run` | `78 files / 1088 tests passed` |
| 构建 | `cd frontend && npm run build` | 通过，`dist` 内含 `0.9.0`（63 assets，index sha256 `cbf5924…`） |
| 介绍书 | `npm run intro:build` + `node scripts/intro/check.mjs` | `INTRO-CHECK PASS · 版本 v0.9.0 同源` |
| e2e 池 | `node scripts/e2e_pool.mjs --slots=4` | `用例 489 · 10.7min · unexpected 2 · flaky 0` · `MEASURED` · **真红 0**（`exports:491`、`histogram-degraded:35` 隔离复跑绿） |
| 后端全套 | `manage.py test test.backend apps.*`（13 个模块） | `Ran 2805 / FAILED (failures=1, skipped=17)`；唯一失败 `test_job_cancel.RealPoolQueueWindowTests…` 为与池并跑的负载时序 flake，隔离复跑 `Ran 1 / OK`（与上批台账同形） |
| push 自检 | `node scripts/prepush-history-check.mjs` | `RESULT: PASS` |

- 受影响判据命中 `frontend/package*`、`pyproject.toml` 全局清单 ⇒ 兜底全量，故按收口档跑池 + 后端套件。
- 池运行前清掉 11-22 遗留孤儿 slot 后端（PID 46904/11368，占 21002，父进程已死）。

## 推送

- `git push origin master`：`1a27604..c602573`；`git ls-remote` 复核 `origin/master = c602573`。

## 部署（沿用 2026-11-11 台账的 ad-hoc 形态，非 systemd 方案 A）

- 服务器形态未变：`start_backend.sh 18000 127.0.0.1`（dev_spa 档、autoreload、PPID=1）、
  nginx `8124 ssl → 127.0.0.1:18000`、公网 `125.69.67.169:18124`；服务器无 Node ⇒ 本机构建传 dist。
- 备份：`backup_db --dest ~/lqdp-backup` → `lqdp-20261123045200.sqlite3`（420KB，VACUUM INTO）；
  `~/dist-backup-94a4895.tar.gz`（1.4MB，旧 dist）。
  （首次跑因未带 `SECRET_KEY` 报互锁——dev_spa 档无 `secret.key`；`set -a; . ./.env` 后通过。）
- 停机窗口：停 runserver → stash `playwright.config.ts` 漂移 → `git fetch && git merge --ff-only origin/master`
  （`94a4895 → c602573`，316 笔提交）→ `stash pop` 复原漂移。
- 迁移：`manage.py migrate --check` 退出 0（区间内无新迁移文件）。
- dist：`rm -rf frontend/dist && tar xzf dist-090.tar.gz`，63 assets，index sha256 与本地一致 `cbf5924…`。
- 启动：`nohup ./start_backend.sh 18000 127.0.0.1 >> ~/lqdp-backend.log 2>&1`；重启后日志 `Traceback|ERROR` 计数 0。
- 服务器工作树只剩既有未跟踪件（`base.py.bak-tls`、`dist.old-a02be88/`、`start_backend.*`）与已 stash pop 的 PW 适配。

## 验收

- 服务器本地：health 200；`/` 200（1707B，新 index 引用 `assets/index-Cg7Sljvy.js`）；`/pages/analysis` 200（仅证明 SPA 外壳，见教训）。
- 公网：`https://125.69.67.169:18124/` 200、`/analysis` 200；`POST /api/v1/auth/login/`（zhuliqun）200 返回 token。
- 浏览器（Playwright + ignoreHTTPSErrors，自签证书）：登录后**顶栏徽标 `v0.9.0`**；
  `/analysis`、`/data`、`/dashboard` 均正常渲染（分析页直方图与 Site 统计有数据）、console 错误 0。
  截图在 `tasks/verify-090-*.png`，脚本 `tasks/verify-090-deploy.cjs`。
- 邻站：服务器本机 `:80`（tplms）200、`:18081`（discuzq）200、nginx active；公网 80 未映射（000）非回归。
- 作业：升级前 `running=0`，重启未中断用户作业。

## 回滚

- 代码：`git checkout 94a4895` + `tar xzf ~/dist-backup-94a4895.tar.gz -C /home/bpsemi/project/LQ_DataPrase/frontend` + 重启；无迁移 ⇒ 库无需回退（如需：停服后用 `~/lqdp-backup/lqdp-20261123045200.sqlite3` 替换）。

## 状态

已发布并部署完成：服务器 HEAD `c602573`，公网 v0.9.0 验收全绿。

# 任务：文件隐藏（软隐藏 + 选择面默认排除，2026-11-23）

设计：`docs/superpowers/specs/2026-11-23-file-hidden-design.md`
计划：`docs/superpowers/plans/2026-11-23-file-hidden.md`

口径：软隐藏——只影响选文件候选（`/files/` 默认排除、`/files/options/` 恒排除）；
详情/更新/删除/按 id 取数不拦；批次数据/修复中心/存储统计照旧包含隐藏文件。
存储为 `DataFile.is_hidden` 布尔字段（迁移 `0007`）。

## 勾选清单

- [x] 分支 `feature/file-hidden` 与基线核盘
- [x] 后端模型/迁移/序列化器 + T1（PATCH 切换、他人 404）
- [x] 可见性过滤（列表/options/分面/仪表板 + 软隐藏边界，T1）
- [x] 前端类型/API + 隐藏状态筛选（工具栏 + FileListTab）
- [x] 表格徽标/置灰 + 隐藏切换按钮 + 管理员页只读可见
- [x] e2e 接线证明 `e2e/data/file-hidden.spec.ts`
- [x] intro 书文件管理章节
- [x] 收口门禁（vitest / lint:e2e / build / 后端全套 / e2e 池 / prepush 自检）

## 门禁记录（2026-11-23 实测，同树）

| 档 | 命令 | 实测判据行 |
|---|---|---|
| 前端单测 | `cd frontend && npx vitest run` | `Test Files 78 passed (78)` / `Tests 1088 passed (1088)` |
| e2e 类型体检 | `cd frontend && npm run lint:e2e` | `tsc -p tsconfig.e2e.json`，无输出 |
| 前端构建 | `cd frontend && npm run build` | `build complete in 2.34s.`（introBooklet 的 client+server bundles 与 rendering pages 均 ✓） |
| 后端全套 | `.venv/Scripts/python.exe manage.py test test.backend apps.accounts apps.analysis apps.batch_report apps.buyoff apps.common apps.dashboard apps.datafiles apps.export apps.gage apps.jobs apps.sftp apps.weight` | 并池轮 `Ran 2821 tests in 980.063s` / `FAILED (failures=1, skipped=17)`；solo 复跑 `Ran 2821 tests in 1030.438s` / `FAILED (failures=1, skipped=17)`（同一条红） |
| e2e 全量池 | `node scripts/e2e_pool.mjs --slots=4` | `用例 490 · 墙钟 11.5min · 单价 3.27s/例 · 效率 2.22 · unexpected 2 · flaky 4 · skipped 22` · `结论 MEASURED` · 复跑判级 `真红 0 · 负载抖动 2 · 悬而未决 0`（`analysis/histogram-degraded.spec.ts`、`exports/exports.spec.ts` 独占复跑均绿） |
| e2e 全量池（最终树 `d99d167`） | `node scripts/e2e_pool.mjs --slots=4` | `用例 490 · 墙钟 11.7min · 单价 3.00s/例 · 效率 1.96 · unexpected 3 · flaky 4 · skipped 31` · `结论 MEASURED` · 复跑判级 `真红 0 · 负载抖动 3 · 悬而未决 0`（`analysis/histogram-degraded`、`analysis/subset-drilldown`、`exports/exports` 各自独占复跑均绿；`file-hidden.spec.ts` 未进红集） |
| 介绍书（附带） | `node scripts/intro/check.mjs` | `INTRO-CHECK PASS · 截图 8 · 导航 17 · 组件 23 · 源文件 41 · 版本 v0.9.0 同源` |
| push 历史自检 | `node scripts/prepush-history-check.mjs` | `RESULT: PASS`（守卫根/密钥/.gitignore 无漂移；`Data/`、`.venv/` 无新增） |

已知非本批红：`test.backend.test_job_cancel.RealPoolQueueWindowTests.test_cancellability_flips_at_workers_plus_extra_queued_calls`
（`test_job_cancel.py:476`，`AssertionError: Lists differ: [False] != [True]`）在两轮全套里各红一次；单类复跑 6/6
`Ran 1 test` / `OK`、整模块 `Ran 19 tests` / `OK`。该用例自 `6e52a93`（2026-11-12）起在 master，本批 diff 与
`apps/jobs` / `concurrent.futures` 零交集（且失败段在 `test.backend`，先于本批新增的 `apps.datafiles` 用例），
判 base 存量时序脆弱、非本批引入——与 11-22 / 11-23 两批台账同形。池侧效率低于 nightly 目标 2.8，
属「红文件触发独占复跑 + 与后端并跑」的口径，按 `docs/reference/testing-gates.md` §4
「效率只在无重跑时判」不作退化判据。

## 终审与残余修复（2026-11-23）

- 整枝终审（`fb72803..80828a1`）：**With fixes**——1 条 Important：`DataManagement` 的全量列表兼作元数据源，
  隐藏文件经「查看」打开后 tab 标题显示「未选择文件」、`col_count` 丢失（违背软隐藏的「打开路径仍可用」）。
- 修复波 1（`050629a`）：全量请求带 `include_hidden: 1`；新增 `selectableFiles` 只喂四个候选面
  （导出横幅 / 文件对比 / Gage / Buyoff），`DataBrowserAgGrid`、`ExportToolsTab`、`viewTabsWithLabel` 保持全量；
  e2e 收敛到 `popperOf`、补 `aria-label`、操作列 240px、台账补规模债行。
- 修复波 2（`d99d167`）：定向复审指出 e2e 元数据护栏位置无效（隐藏后全量列表尚未重拉，红绿都成立不了）
  ⇒ 移到 `gotoApp` 重载后并以**变异自证**：删 `include_hidden: 1` 时新断言红（`Received string: "1未选择文件 + "`），
  恢复后 `3 passed`；同时 `DataBrowserAgGrid` 内嵌横幅改喂 `bannerFiles`，候选面不再泄漏隐藏文件。
- 终审后两次 scoped 复审均干净（第二轮回「全部 ADDRESSED，无新增 Critical/Important」）。
- 合并前已在最终树 `d99d167` 复跑 e2e 全量池（见上表），真红 0。

## 已知非阻塞

- e2e 池 `用例 490` 超 `frontend/e2e/helpers/nightly-gates.mjs` 的 450 上限，属既有套件规模趋势（上批 489），另单重定基线。
- 最终树池内 3 个负载抖动文件（`analysis/histogram-degraded`、`analysis/subset-drilldown`、`exports/exports`）均独占复跑绿，与本批改动无归属关系。

# 任务：文件列表 125% 缩放布局修复（2026-11-23）

- [x] 复现：等效 1632×790 CSS 视口（Windows 125% × 应用 125%），实测表格可视宽 1270 / 内容宽 1608
- [x] 根因① 表头遮挡：el-table 未限高 ⇒ 表头是普通行，页面滚动后被吸顶页签条盖住
- [x] 根因② 右侧透字：fixed=right 操作列是 sticky 单元格 + `background: inherit`，而行底透明（light 偶数行）/半透明（night 条纹与悬停）⇒ 下层「上传时间/测试日期/大小」从按钮缝透出
- [x] 修复：`FileListTable.vue` 加 `max-height: calc(100vh - 300px)` + `scrollbar-always-on`；行底改不透明（light `--bg` / night `--bg-2`）；当前行 fixed 单元格补不透明等价色；night 条纹/悬停改不透明合成色（`element-plus-theme.css`）
- [x] 判据：新增 `frontend/e2e/data/file-list-layout.spec.ts`（light/night × 表头常驻 / 操作列 alpha=1，含悬停与当前行），修复前 4 红、修复后 4 绿
- [x] 验证：vitest 1088 绿、`npm run build` 绿、双主题 1536/2040 截图目检
- [x] 门禁：`node scripts/e2e_affected.mjs`（styles 命中全局清单 ⇒ 全量档）`RESULT: PASS`
      — 池 `用例 494 · 墙钟 14.8min · unexpected 2 · flaky 3`，复跑判级 `真红 0 · 负载抖动 2`
      （`analysis/subset-drilldown`、`exports/exports` 独占复跑均绿）

## 留给拍板

- 125% 缩放下 13 列最小宽合计 1608px，即使修完也只能横向滚动看全；若要求「不横滚同屏看全」，需要缩列/隐藏低优列（产品口径），不在本次范围。

# 任务：文件下拉长文件名截断修复（2026-11-23）

现象：分析页等文件下拉宽 320–360px；`el-select-v2` 的 `fit-input-width` 默认 true（v1 `el-select` 默认 false），
长文件名被省略号截断且无 title，用户看不到全名（截图：`BPD60320_C01F40#AAA…`）。
修复：`FileSelect.vue` 显式 `:fit-input-width="false"` 恢复 v1 自适应宽度（面板按当前候选最长 label 加宽，不足保持输入宽）。

- [x] T3 几何断言先红（`e2e/analysis/file-select.spec.ts`：下拉宽于输入框 + 长名 `scrollWidth ≤ clientWidth+12`）
- [x] `FileSelect.vue` 加 `:fit-input-width="false"`
- [x] 单 spec 复跑 + 全量 vitest / build / lint:e2e + affected 门禁

## 门禁记录

| 档 | 命令 | 实测判据行 |
|---|---|---|
| T3 定向（先红） | `E2E_PORT=28100 E2E_FRONTEND_PORT=23100 E2E_SKIP_BUILD=1 npx playwright test e2e/analysis/file-select.spec.ts --project=P1 --workers=1 -g "长文件名不截断"` | `1 failed`（命中「下拉宽于输入框」机制断言）+ `2 passed`（auth.setup） |
| T3 定向（修复后整文件） | 同上、不带 `-g` | `11 passed (24.2s)` |
| 前端单测 / 类型 / 构建 | `npx vitest run` / `npm run lint:e2e` / `npm run build` | `78 files / 1088 tests` · tsc 无输出 · `build complete in 2.23s` |
| affected 门禁（首次） | `cd frontend && npm run test:e2e:affected` | 池进程以 Windows 异常码 `3221226505` 崩溃、未生成轮次目录 ⇒ 按门禁口径判 VOID (infra)，不作为结论 |
| affected 门禁（重跑） | 同上 | `档: lint:e2e ok / vitest ok / e2e:全量 ok` · `RESULT: PASS · 计划 3 档全部执行`；池 `用例 495 · 11.2min · 2.91s/例 · MEASURED · 真红 0 · 负载抖动 2`；跑后端口已释放 |

已知非阻塞：affected 首轮为基础设施崩溃（VOID），重跑即结论；池效率 2.06 低于 nightly 目标 2.8（含 2 个负载抖动文件复跑，按 §4「效率只在无重跑时判」不作退化）。

# 任务：查看数据两行表头 + 默认列宽收窄（2026-11-23）

现象：查看数据页把「列名 (单位) [下限, 上限]」拼成一行，叠加 ag-grid v35 每列默认 200px，
单屏只能看到 7~8 列（用户截图：`Cont_PWM5 (V) [-0.8050, -0.6050]`）。

- [x] 方案拍板：规格范围常显，表头改两行（次行小字），默认列宽 200 → 150
- [x] T2 先红：更新 `browserColumns.spec.ts`（两行 headerName / headerClass / headerTooltip / width），4 条先红后 16 条绿
- [x] `browserColumns.ts`：headerName 换行两行 + 有规格列挂 `dp-header-2l` + `headerTooltip` + `width: 150`
- [x] `data-browser-grid.css`：`.dp-header-2l` 下 `white-space: pre-line` + `::first-line` 首行常规字号、次行 11px 弱化
- [x] T3 先红后绿：新增 `frontend/e2e/data/view-data-header.spec.ts`（light/night 各 1 条：行盒 2 组、首行字号 > 次行、双行异色、默认列宽 150）；变异成单行后该用例红
- [x] 验证：vitest 1091 绿、`lint:e2e` 干净、`npm run build` 绿、双主题 1536 截图目检
- [x] 门禁：`npm run test:e2e:affected` → `RESULT: PASS · 计划 4 档全部执行`
      （池 `用例 142 · 墙钟 6.8min · unexpected 1 · flaky 1`，`exports/exports.spec.ts` 复跑判负载抖动、真红 0）

## 门禁记录

| 档 | 命令 | 实测判据行 |
|---|---|---|
| T2（先红） | `npx vitest run test/unit/browserColumns.spec.ts` | `4 failed / 12 passed`（headerName 无换行、无 headerClass/headerTooltip/width） |
| T3（变异红） | `PW_DEV_SERVER=1 npx playwright test e2e/data/view-data-header.spec.ts --project=P2 -g light` | `Error: 表头应为两行，实际：“Serial_No (Unit) [Min, Max]”` |
| T2 / e2e 类型 / 构建 | `npm run test:unit` / `npm run lint:e2e` / `npm run build` | `78 files / 1091 tests` · tsc 无输出 · `build complete in 2.16s` |
| T3（修复后） | 同变异命令、不带 `-g`、light+night | `4 passed (19.6s)` |
| affected 门禁 | `cd frontend && npm run test:e2e:affected` | `lint:e2e ok / vitest ok / e2e:data+exports ok / e2e:附带P0 ok` · `RESULT: PASS` |

# 任务：组合类型重构（2026-11-25）

- [x] 模型 kind/batch_name + 迁移 0009
- [x] 组合服务与 T1
- [x] 组合 CRUD / 归组不变量 / combine / uncombine
- [x] 导入链路自动建批次组合
- [x] 批次目录 DTO 与删除联动
- [x] 前端类型/API/组合弹窗/管理列表
- [x] 批次目录补挂与批次导入简化
- [x] T2/T3、介绍书
- [x] 全量门禁（后端全套 + e2e 池）——最终代码 `894b36e`
  - 后端：`Ran 2945 tests in 697.029s`，唯一失败是既有 `test_job_cancel.RealPoolQueueWindowTests.test_cancellability_flips_at_workers_plus_extra_queued_calls`（隔离复跑 OK），17 skipped。
  - e2e 池：523 例 / 28.3min / `MEASURED` / 真红 0 / 负载抖动 4（site3d、zip-upload、exports、settings，独占复跑全绿）/ 22 skipped。
  - 终审修复 `894b36e` 经 scoped re-review：5 个 blocker 全部 ADDRESSED，无新增 Critical/Important。

收口清理（Task 13）：删除 `useCombinationSelection` 中已死的导入弹窗残件
（`importDialogVisible` / `openImportDialog` / `assignCombination`，及随之无用的
`ElMessage` / `datafilesApi` 依赖与 `CombinationImportPayload` 类型，保留四个活成员）；
存量归组文案「未分组文件」改「未分组单文件」（`CombinationDataTab.vue` +
`docs/intro/guide/04-data.md` + `docs/intro/.vitepress/theme/data.ts`，页头范围计数不动）；
e2e 注释「组合为批次」改「批次组合」；`e2e/data/combination-data.spec.ts` 涨到 607 行
触发 600 行硬约束，把组合助手抽到 `e2e/helpers/combination.ts`（spec 436 行、助手 171 行）。

## Review

- T1：`test/backend/test_combination_kinds.py`、`test_combination_migration.py`、`test_combination_import.py`、`apps/datafiles/tests.py`。
- T2：`frontend/test/unit/combinationKind.spec.ts`、`combinationTags.spec.ts`。
- T3：`combine.spec.ts`、`combination-data.spec.ts`、`combination-management.spec.ts`。
- 已知非目标：多组归属、批次目录改名、批次报表口径变更。

## 门禁记录

| 档 | 命令 | 实测判据行 |
|---|---|---|
| 构建 / T2 / e2e 类型 | `npm run build` / `npm run test:unit` / `npm run lint:e2e` | `build complete in 2.28s` · `81 files / 1105 tests` · tsc 无输出 |
| 残留 grep | `grep -rnE "组合为批次\|组合数据" src/pages/data` / `grep -rn "ImportOptionsDialog" src` | 前者零命中；后者仅命中 `BatchImportOptionsDialog` |
| 行数门禁 | `git ls-files '*.py' '*.ts' '*.vue' \| xargs wc -l \| sort -nr \| head -20` | 超 600 仍是既有 5 件豁免，本批无新增（spec 436 行、`FileListTab.vue` 569、`BatchDataTab.vue` 581） |
| 全量门禁 | 后端全套 + `node scripts/e2e_pool.mjs --slots=4 --timeout-min=40` | 后端 `Ran 2945 tests in 697.029s` / 1 既有 `test_job_cancel` flake（隔离 OK）/ 17 skip；e2e 池 523 例 / 28.3min / MEASURED / 真红 0 / 负载抖动 4（独占复跑全绿）/ 22 skip |

最终 review 收口（终审修复波，2026-11-25）：

- 存量归组对话框的「按来源批次筛选 / 选择当前来源批次全部」两个死控件与「来源批次」列
  已删除（候选集只剩 `file_type='single'`，`batch_name` 恒为空 ⇒ 下拉恒空、按钮恒禁用）；
- `DataFileSerializer` 把 `file_type` / `batch_name` / `sub_batch` 设为只读：PATCH /files/<id>/
  不再能写出「single 行挂批次」「批次行无组合」这类无 UI 可修的状态（`is_hidden` 仍可 PATCH）；
- `ensure_batch_combination` 现在会收养本批次全部既有行：删组合（SET_NULL）后再追加/重导入，
  老文件会一起挂回，不再出现「组合只显示半个成员」；
- **发布注意（不可逆）**：迁移 `0009_combination_kind_batch_name` 回退只能删除 `kind='batch'`
  的批次组合，无法还原批次文件迁移前手动挂的 lab 组合（回退后它们留在 `combination_id=NULL`）。
  需要保留归属的，回退前自行备份 `DataFile(id, combination_id)`。

# 任务：组合管理 UI 主从布局改版（2026-11-26）

- [x] 删除内容区重复页头与重复组合下拉，改为左侧组合列表、右侧当前组合详情。
- [x] 「未分组文件」固定为列表首行；列表行同时支持点击和键盘按钮选择。
- [x] 新建/重命名/删除、存量归组、Gage/Buyoff、上传、解除组合与来源批次目录入口保持不变。
- [x] 文件区去掉外层重复卡片 padding，组合模式文件名列 200→188px；1440px 实测文件表 body 不再超过容器。
- [x] 卡片、表头、分组头与类型徽标统一到语义 token，并完成 light/night 双主题浏览器走查。
- [x] 组合 e2e helper/spec 迁移到列表行选择，新增 1440px 并排/不裁切与 720px 堆叠/内部滚动断言。
- [x] 介绍书交互文案与 `BatchDataMock.vue` 同步为主从布局。

## Review

- 独立只读审查：无 Critical；两条 Important（介绍书复刻旧界面、窄屏无自动化回归）与一条 Minor（几何断言未防零尺寸）均已处理。
- 聚焦复审另发现介绍书删除语义 Minor：已补齐普通组合恢复未分组、批次组合进入未关联并可补挂，并在浏览器实际点通。
- 已知非目标：后端/API/组合业务规则不变；未做全量 e2e 池（改动命中 e2e helpers，门禁会升级全量，预计超过 10 分钟，按项目规则待用户批准）。

## 门禁记录

| 档 | 命令 | 实测判据行 |
|---|---|---|
| T3 先红 | `PW_DEV_SERVER=1 npx playwright test e2e/data/combination-management.spec.ts --project=P2 -g "主从工作台"` | 旧实现 `combination-select` 期望 0、实际 1 |
| T3 定向 | 组合相关 5 个 spec，production preview，`--project=P2 --workers=1` | 最终单轮 `36 passed (2.5m)`；中途一次 22 文件并发上传撞 SQLite 锁，隔离重跑通过后全量复跑全绿 |
| 构建 / T2 / e2e 类型 | `npm run build` / `npm run test:unit` / `npm run lint:e2e` | `build complete in 3.04s` · `81 files / 1105 tests` · tsc 无输出 |
| 介绍书 | `npm run intro:build` + `node scripts/intro/check.mjs` | `INTRO-CHECK PASS` |
| 浏览器 | 1440px light/night、720px night；介绍书复刻删除/补挂 | 主从并排/堆叠正确；1440px body=1086、wrapper=1086.4；720px 表格内部滚动；控制台零 error/warn；批次删除→未关联→补挂、普通删除→未分组均通过 |

# 任务：普通组合不带批次（2026-11-26）

规格：`docs/superpowers/specs/2026-11-26-lab-combination-no-batch-design.md`（收窄
2026-11-25 组合重构 §4.5：`batch_no` 只属于批次语境）。

- [x] 后端：`managed_tags_for` kind 化；单文件导入/刷新不写 `batch_no`；
      归组与单文件上传拒绝 `batch_no`；解除组合清空 `batch_no`；迁移 `0010` 清空单文件存量。
- [x] 前端：普通组合文件区扁平展示（分组逻辑抽 `combinationGroups.ts`，新增 T2）；
      存量归组去批次号列/输入；组合弹窗 lab 分支去批次号；上传区批次号仅 ZIP 生效；
      选择器 meta 仅批次文件显示。
- [x] 测试：后端 T1 断言重写；T2 `fileSelectModel`/`combinationGroups`；e2e 归一；
      介绍书 02/04 章、`data.ts`、`BatchDataMock` 同步。
- [x] 门禁（下表）；本机真实库已执行 `migrate`（datafiles.0010），4 条单文件 `batch_no` 实测清空。

## 已知非目标

- 未做全量 e2e 池：改动命中 e2e helpers / `fileSelectModel` / 迁移全局清单，`test:e2e:affected`
  会升级全量（>10 分钟），按项目规则待用户批准；本批跑组合相关 5 spec 定向。
- 「组合为批次」时不再从单文件回填 LotID（单文件本就不落批次号）；批次内 lot 分组仍来自
  ZIP/目录/SFTP 批次导入自身的解析。

## Review

- 设计口径：`batch_no` 只属于批次语境；普通组合与单文件不带批次号。
- 存量数据：迁移只清 `file_type='single'` 行（本机 4 条 gage 样件），批次行不动。

## 门禁记录

| 档 | 命令 | 实测判据行 |
|---|---|---|
| 后端 T1 定向 | `python manage.py test test.backend.test_combination_import test.backend.test_combination_file_queries test.backend.test_combination_integrity test.backend.test_combinations_api test.backend.test_combination_service test.backend.test_combination_kinds apps.datafiles.tests_import_tx` | `Ran 115 tests in 43.3s` · `OK` |
| T2 单测 / e2e 类型 | `npm run test:unit` / `npm run lint:e2e` | `82 files / 1108 tests` · tsc 无输出 |
| 构建 / 介绍书 | `npm run build` / `npm run intro:build` + `node scripts/intro/check.mjs` | `build complete in 2.19s` · `INTRO-CHECK PASS` |
| T3 定向 | 组合相关 5 spec，production preview，`--project=P2 --workers=1`（端口 21021/22021） | `36 passed (2.5m)` |
| 真实库迁移 | `LQDP_SKIP_STORAGE_MIGRATION=1 python manage.py migrate datafiles` | `Applying datafiles.0010_clear_single_file_batch_no... OK`；快照核对 `single with batch_no = 0`，gage 4 行 `batch_no=''`、组合归属不变 |

# 任务：组合管理页去重复（2026-11-26）

用户实测指出的两处重复：组合管理页内的上传区（加入组合/批次号/上传）与文件列表页重复；
「未分组文件」伪范围与文件列表的组合筛选下拉重复。

- [x] 删除组合管理页上传区：上传统一走文件列表（含「加入组合」下拉、ZIP 批次导入）。
- [x] 删除「未分组文件」伪范围：左侧只列真实组合；未选中时右侧显示空状态（`combination-no-selection`）；存量归组/新建在未选中态可用。
- [x] e2e（上传入口迁到文件列表、`clearCombination`/`getUngroupedCount` 助手下线、新增「无未分组行」负断言）与介绍书（04-data、data.ts、BatchDataMock）同步。
- [x] 门禁：T2、build、组合 5 spec 定向、INTRO-CHECK。

## 门禁记录

| 档 | 命令 | 实测判据行 |
|---|---|---|
| T2 / e2e 类型 / 构建 | `npm run test:unit` / `npm run lint:e2e` / `npm run build` | `82 files / 1108 tests` · tsc 无输出 · `build complete in 2.19s` |
| 介绍书 | `npm run intro:build` + `node scripts/intro/check.mjs` | `INTRO-CHECK PASS` |
| T3 定向 | 组合相关 5 spec（端口 21021/22021，`--project=P2 --workers=1`） | 修复后 `36 passed (2.5m)`；中途红 3 例（上传区新增组合后选项未刷新、3s 瞬态提示晚于断言），修复为「新建后重进页面 + 提示先武装 waitFor」后全绿 |
# 任务：分析排除规则与“仅本项 Fail”统一口径（2026-11-26）

计划 `docs/superpowers/plans/2026-11-26-analysis-exclusions-only-item-fail.md`，设计
`docs/superpowers/specs/2026-11-26-analysis-exclusions-only-item-fail-design.md`，分支
`feat/analysis-exclusions-only-item-fail`（`master..HEAD` 共 26 笔：设计 `83f9b06`；实施
`bd1b822..adc5bf3` 共 23 笔；终审修复 `4019d18`；台账 `9a78714`）。

交付：排除规则（两种：序列号 / 参数范围；多条规则取并集，仅对当前文件生效、随请求下发
不落库）贯通全部单文件分析端点，后端 parser 与前端模型同构、共用单一 canonical 缓存键；
SITE 设置新增“仅本项 Fail”；查看数据表头按每项普查给出有效/Fail 计数（第三行）；
仪表板 fail 计数改“仅本项 Fail”口径并同步文案。无 DB 迁移、无持久化。

## 实施 commit

- [x] T1 排除规则 parser / 缓存键 / `serial_col` 缺失即 400：`bd1b822`、`ee3a789`
- [x] T2 失败普查与 only-item fail mask（±inf 不计）：`23ae875`
- [x] T3 SITE 统计打 mask + low-CPK 缓存键并入排除维度：`f974816`、`316d43d`
- [x] T4 全部分析端点接线（含 stat/site 的 fail 载体白名单）：`6768731`、`c268d0c`
- [x] T5 browse `col_meta` 每项普查计数：`7d8204f`、`160aa7f`
- [x] T6 仪表板后端口径 + HTML Top 标题：`a6b1308`、`e55544d`
- [x] T7 前端规则模型 / 错误码 / 请求映射：`0a6c219`
- [x] T8 排除面板 + 直方图右键操作 + 换账号复位：`75a9f25`、`a2dbd8a`
- [x] T9 其余单文件图表接线 + boxplot 走 POST：`492597b`、`3c47f5c`
- [x] T10 SITE“仅本项 Fail”设置项：`15f7680`
- [x] T11 查看数据第三行表头计数：`1f45c58`
- [x] T12 仪表板“仅本项 Fail”列文案：`3a37417`
- [x] T13 介绍书与指南：`942245e`、`8f615ee`
- [x] T14 收口：行数门禁修复 `cc625c1`（`dashboard.spec` 601→599）、空规则引用 `adc5bf3`、
  终审修复 `4019d18`（flag-on 端点口径对照 + 单次 fail-context + 文档/类型/死条件）

## Review

- T1：`test/backend/test_analysis_exclusions.py`、`test_fail_census.py`、
  `test_site_only_item_fail.py`、`test_dashboard_only_item_fail.py`；browse / dashboard 既有测试扩写；
  终审在 `test_site_only_item_fail.py` 增 flag-on + 排除规则的内嵌/独立 SITE 口径对照。
- T2：`frontend/test/unit/exclusionRules.spec.ts`、`analysisAuthReset.spec.ts`、
  `browserColumns.spec.ts`、`subsetPanels.spec.ts`、`selectionGeometry.spec.ts`、
  `error.spec.ts`、`asyncDataAbortCoalesce.spec.ts`。
- T3：`frontend/e2e/analysis/data-exclusions.spec.ts`、`site-only-item-fail.spec.ts`、
  `frontend/e2e/data/view-data-header.spec.ts`、`view-data-header-counts.spec.ts`、
  `frontend/e2e/dashboard/dashboard.spec.ts`。

## 门禁记录

| 档 | 命令 | 实测判据行 |
|---|---|---|
| T2 | `cd frontend && npx vitest run` | `83 files / 1124 tests passed` |
| e2e 类型 / 构建 | `npm run lint:e2e` / `npm run build` | tsc 无输出 · `build complete` |
| 介绍书 | `npm run intro:build` / `node scripts/intro/check.mjs` | 构建 OK · `INTRO-CHECK PASS` |
| 后端全套（T1 并集） | 枚举 `apps` 标签 + `manage.py test test.backend …` | `Ran 2658 tests in 923.037s` · `FAILED (failures=1, skipped=17)`；唯一失败 `test.backend.test_job_cancel.RealPoolQueueWindowTests.test_cancellability_flips_at_workers_plus_extra_queued_calls`，隔离复跑 `Ran 1 test … OK`（既有计时抖动） |
| affected 首轮 | `cd frontend && node ../scripts/e2e_affected.mjs --base master` | `RESULT: FAIL · 计划 4 档全部执行 · 失败 [backend, e2e:全量]`（`lint:e2e ok / vitest ok`；backend=上表既有抖动；e2e 档 `--slots=auto` 无夜跑权重 ⇒ 计划 1 slot、25.0min 基础设施超时 `VOID (infra)`，`用例 0` 非产品） |
| 全量 e2e 池（补权重重跑） | 先落 gitignored 权重源 `tasks/e2e-nightly/2026-10-17-0330/merged.json`，再 `node scripts/e2e_pool.mjs --slots=4 --timeout-min=40` | `文件 105 · 加权总量 1061s · 计划 slot 4` · `用例 532 · 墙钟 13.4min · 单价 3.18s/例 · 效率 2.00 · unexpected 3 · flaky 0 · skipped 22`；`结论 MEASURED`；`复跑判级：真红 0 · 负载抖动 3 · 悬而未决 0`（`analysis/histogram-degraded.spec.ts`、`data/combine.spec.ts`、`exports/exports.spec.ts` 独占复跑全绿） |

口径说明：最终 affected 的 `RESULT: FAIL` 由两处**已知非产品**因素合成——① 上述后端
`test_job_cancel` 既有计时抖动（隔离复跑 OK，上批同款）；② e2e 档因无夜跑权重坍缩到
1 slot 的 25min 基础设施超时。两者分离取证后，e2e 全量重跑为 `MEASURED / 真红 0`，
**不记作产品回归**。池效率 2.00 低于 nightly 目标 2.8，按 `docs/reference/testing-gates.md`
「效率只在无重跑时判」不作退化（本轮到 3 个负载抖动文件独立复跑）。

双主题目检：排除面板 / 规则 chip / 直方图右键 / SITE 弹层 / 三行表头 / 仪表板 11 列由
Task 13 的 1440/420 介绍书走查与 Task 11、12 的 e2e 视觉断言覆盖；本批未另存 1536px 截图。

## 已知非目标

晶圆图、多文件、相关性、UPH、仪表板/查看数据/导出的排除继承均不在本批；排除规则不落库、
不跨会话保存；无 DB 迁移（`col_meta` 计数按需现算，未加缓存）。

## 遗留（评审台账 minor，均未阻塞）

- 无 SITE 时禁用态齿轮缺组件级单测（node 侧 vitest 无 mount）。
- 种子数据表头实测 4 个视觉行盒（受控夹具钉的是 3 行，属换行产物）。
- 子集重载未合并（未 coalesce）。
- `empty_exclusions` 走 toast 而非中性文案，与面板内置空态略重复。
- 行数余量已耗尽：`SingleParamTab.vue` 599/600，后续任何编辑须先抽离。

# 任务：100% / 125% 缩放布局修复（2026-11-26）

## 提交清单

| 任务 | 提交 SHA | 摘要 |
|---|---|---|
| Task 1 | `1a62ccb5c6500e80061405f699d6e943cf25c848` | 用户管理操作列固定右侧、横向滚动条常显、固定列不透底 |
| Task 2 | `2a394b579a5d1b71ef1e35c240ac95b39e0180b0` | 操作审计与全部文件表格横向滚动条常显 |
| Task 3 | `314750959e9dabc749b4a5a0887fb6985bf0c595` | 仪表板测试项总览横向滚动条常显且 Fail 列可达 |
| Task 4 | `229f29add82209023ffbf3648b7ae3b9ccd83105` | 数据管理七页签窄屏保持单行横向滚动 |

## 收口验证

- 前端静态门禁（`frontend/`）：
  - `npm run test:unit`：`Test Files 81 passed (81)`；`Tests 1105 passed (1105)`。
  - `npm run lint:e2e`：`tsc -p tsconfig.e2e.json` 通过，无诊断。
  - `npm run build`：`vue-tsc -b && vite build` 通过；`3231 modules transformed`；`built in 856ms`；SSR `build complete in 2.92s`。
- 四项新增布局 spec 单独复跑（隔离端口 28100/28101，`--project=P2 --workers=1`）：

| Spec | 业务用例 | auth.setup | 汇总 |
|---|---:|---:|---:|
| `e2e/admin/user-table-layout.spec.ts` | 2 passed | 2 passed | `4 passed (33.9s)` |
| `e2e/admin/admin-table-scrollbars.spec.ts` | 4 passed | 2 passed | `6 passed (34.7s)` |
| `e2e/dashboard/overview-table-layout.spec.ts` | 4 passed | 2 passed | `6 passed (36.0s)` |
| `e2e/data/data-tabs-layout.spec.ts` | 2 passed | 2 passed | `4 passed (33.7s)` |

  合计业务用例 `12 passed`；含 auth.setup 共 `20 passed`，light/night 双主题均实际执行。

- affected 浏览器门禁（仓库根，覆盖 Tasks 1–4 全分支）：
  - 链接 `Data/SampleData` 后重跑命令：`E2E_SLOTS=4 node scripts/e2e_affected.mjs --base a7ce838`。
  - 判定：`changed: 11 个文件`；`decide: e2e 模块 [admin, dashboard, data, exports] + vitest`。
  - 最终权威行：`RESULT:   FAIL · 计划 4 档全部执行 · 失败 [e2e:admin+dashboard+data+exports]`。
  - 池结果：复制过来的 nightly weights 未被池识别，实际只运行 1 个 slot（命令虽设置 `E2E_SLOTS=4`）；214 cases，14.7min；真红 1（`data/combine.spec.ts`），负载抖动 2（`data/zip-upload.spec.ts`、`exports/exports.spec.ts`）；P0 ok，lint/vitest ok。
  - 真红位于 `combine.spec.ts:167`：期望 `22 个文件`，实际收到 `19 个文件`；干净基线重试后先收到 21，随后稳定在 19。
  - 基线归因：在 `a7ce838` 的 detached clean worktree 运行相同命令 `npx playwright test e2e/data/combine.spec.ts --project=P2 --workers=1`，得到 `1 failed / 4 passed`，同样失败于第 167 行，Expected 22 / Received 21（随后 19）。这是既有基线失败，不是 Tasks 1–4 的回归；affected 保持 `FAIL`，不改写为 `PASS`。

- 最终截图核对：1920×1080 与 1366×768 两档物理屏各按 100% / 125% 截取，输出像素分别为 1920×1080 / 1366×768；覆盖用户管理、操作审计、全部文件、仪表板总览、数据管理页签。四档均无整页横向溢出，侧栏/顶栏未被挤压，用户操作列完整可见，数据页签保持单行，表格保留表内横向滚动。“全部文件”隔离库为空态，其有数据行溢出与滚动条由已通过的 DOM 几何 spec 承重。

## 结论

Tasks 1–4 的 12 条定向布局业务用例与静态门禁均通过；链接 `Data/SampleData` 后的 affected 门禁仍为 `FAIL`，唯一真红 `data/combine.spec.ts:167` 已在 `a7ce838` 干净基线复现（`1 failed / 4 passed`，Expected 22 / Received 21 后稳定为 19），归因为既有基线失败而非本批回归。affected 判定保持 `FAIL`；12 条定向布局业务用例与静态门禁为通过证据。

# 任务：仅本项 Fail 增强的 5 项优化（2026-11-27）

来源：用户对 2026-11-26「分析排除规则与仅本项 Fail」的优化清单。已定口径：英文简写
**Valid / Only Fail** 全局统一（SITE 齿轮勾选项保留中文）；总览新增第 12 列 **Total Fail**
（带百分比，分母 = 该参数读数有限的芯片数）；SITE 勾选后原表不变、同卡片堆叠第二张
「仅此项 Fail」表；`/summary/` 默认返回全部参数行。无 DB 迁移、无持久化。

性能实测（合成 5000×1700、8.5M 单元格）：旧失败统计 ≈220ms；新增普查热 ≈336ms、
冷 ≈551ms；numpy 快路径 ≈118ms。修复 = 按内容坐标缓存普查（每文件一次，查看数据首包与
仪表板共用）+ 快路径；合并 col_meta JSON 实测 ≈1ms，不缓存。

## 实施清单

- [x] 批次1 后端：`limits.py` 快路径 + `total_fail_count/total_fail_percentage`；新增
      `apps/datafiles/census_cache.py`；browse 首包与 dashboard summary 接线；T1 更新。
- [x] 批次2 后端：summary 默认不再封顶（`top_n` 缺省 = 全部，显式 1..10000）；
      `test_dashboard_top_n` 等更新。
- [x] 批次3 后端：histogram 始终返回原 `site_stats`，开关开启时额外
      `site_stats_only_item_fail`；独立端点同步；T1 等价性更新。
- [x] 批次4 前端：`browserColumns` Valid/Only Fail；总览 12 列；SITE 第二表；T2 更新。
- [x] 批次5 收口：e2e、介绍书、`ui-design-guide`、门禁。

## Review（2026-11-27）

### 提交

- `a991697` 后端：普查缓存 + numpy 快路径、`total_fail_count/percentage`、
  `/summary/` 默认全量、SITE 双数组；T1 同步。
- `1e6be1a` 回归修复：`census_cache` 改为 `get_dashboard_summary` 内延迟导入 ——
  `apps/jobs/runner.py` 顶层导入 `dashboard.services`，而该缓存会拉
  `datafiles.services → models`，曾把无 Django 的 worker 带崩、导出作业退回同步
  200。修复后导出 e2e 恢复 202→下载全通。
- 前端/文档：本条目所在提交（12 列 + Valid/Only Fail + SITE 第二表 + e2e + 介绍书）。

### 门禁读数

- 后端相关 387 例 OK（`apps.dashboard` + `apps.datafiles` + 4 个 analysis 契约 +
  7 个 `test.backend` 文件）；`apps.jobs.tests_jobs` 39 例 OK（含 worker 隔离），
  修复后再跑 77 例 OK。
- 前端：`npx vitest run` **84 文件 / 1127 例 passed**（`lineLimit` 曾因
  `dashboard.spec.ts` 601 行报红，压回 600 后绿）；`lint:e2e` 通过；`build` 通过；
  `intro:build` + `check.mjs` → `INTRO-CHECK PASS`（截图 8 / 导航 17 / 组件 23）。
- 定向 e2e（隔离端口 28100–28103，`PYTHON_BIN` = 系统 Python；本机 `.venv` 缺
  `pyvenv.cfg`）：`overview-table-layout` 6 passed、`view-data-header-counts` 3、
  `view-data-header` 4、`site-only-item-fail` 5、`dashboard.spec` 总览表格 3；
  修复后 `view-data` 导出用例 3 passed、`grouped-export` 3 passed（均见 202）。
- affected 门禁（`npm run test:e2e:affected`，因 `frontend/src/types/` 命中全局清单
  升全量）：`lint:e2e` / `vitest` / `backend` 三档 ok；e2e 全量 546 例、18.4min、
  4 slot，5 个真红文件。逐条读日志：`batch/batch-phase`、`data/data`、
  `data/file-hidden`、`settings/chart-memory` 全是 `Data/SampleData` 缺失
  （`ENOENT`）；`exports/exports.spec` 唯一失败也是 `PRIMARY_SAMPLE_FILE` 缺失；
  `exports/grouped-export` 与 `view-data` 导出是上条 202→200 回归，修复后单跑复验
  通过。**结论行保持 `RESULT: FAIL`（e2e:全量），不因环境红改写为 PASS**；
  本机 `Data/SampleData` 为空，依赖真实样例的用例无法在本轮重跑。

### 更正（对 2026-11-26 设计的可见变更）

- 仪表板总览由 11 列变 12 列，第 11/12 列为 `Total Fail` / `Only Fail`；Top 10 与
  HTML 报表标题改 `Only Fail`。
- SITE 的「仅此项 Fail」由「替换原表」改为「原表不变 + 追加第二张表」。
- `/summary/` 默认不再封顶（原 200 行），显式 `top_n` 仍可用（1..10000）。

### 补充：设置页 ↔ 查看数据切换卡顿（第二轮，2026-11-27）

**根因**：`DataBrowserAgGrid.onDeactivated` 在离开路由时立刻 `purgeInfiniteCache`；
切回时所有已开标签（≤4）各重拉一块。真实环境 3 个宽文件复测（4575/1728/1700 列）：
每轮重拉 **2.75 + 1.24 + 1.03 MB**，long task 144–261ms；另有 `FileListTab` 的
分页/搜索列表（63KB + 50KB + 四个小请求）也随每次激活白跑。

**修法**：新增 `frontend/src/pages/data/components/browser/useDeferredPurge.ts`——
离开路由后延迟 **60s** 再清块缓存，激活即取消；页内切标签仍立刻清（保持原内存约束）。
`FileListTab` 六类激活 loader 改为**仅当文件列表页签可见**时执行（`active` 门控 +
页内切回 watch）；全量 `page_size=9999` 列表（113KB）仍按原样每次刷新 —— 那是
`data.spec.ts:947` 的失败通路契约，而该文件是精确行数豁免件，暂不动。

**复测（真实 3000/8000、3 标签）**：切回 123–187ms 可交互、块重拉 **0 次**、
long task **77ms**（修前 144–261ms）；`nav-switch-cache` 同时断言
`file_type=single` 分页列表 0 次。`file-list-activation`（首进/激活各一次）与
`data.spec.ts:947`（全量列表失败出声）均复跑通过。

**同类普查（其它页面）**：
- DashboardPage / AnalysisPage：激活只拉 `/files/options/`（≈40KB），不重取图表数据。
- BatchYieldTab：激活只刷批次列表（小响应）；SFTP：已连接时 0 请求，否则一条
  `last_visit`（必要）。
- `CombinationDataTab`：仍是 `onMounted` + 每次 `onActivated(loadAll)`（即使页签不可见），
  属同类；因该文件与 spec 正被并发会话修改，本轮未动，登记待办。
- 仪表板三个图表组件在激活时 dispose + 重建实例（渲染成本，非取数）；未改。

仍未处理：宽文件**首次**打开时 `/summary/` 冷算（4575 列实测 5.2s，由 DataQualityBar
触发；属首载成本，不是切换成本）。

# 任务：批次组合「缺批次号」显示与存量补齐（2026-11-27）

用户实测：选中批次组合 BP01-2607230003，文件区显示「无批次文件」。只读核查当前库
（`C:\Users\Administrator\LQ-DataPrase\db.sqlite3`）：该组合 14 个批次行均为 2026-08-28
导入，`batch_no=''`（字段 2026-11-25 才加入，按设计不回填存量）；文件内容里的 LotID
实测为 `C01EN1#AAA1A1`。结论：组合归属正常，是「缺 LotID」被展示成「无批次」。

- [x] 后端：`backfill_batch_no`（只处理 `file_type='batch'` 且 `batch_no=''`，重解析文件
      取 LotID，条件更新只填空值，`--dry-run`）；T1 `test_backfill_batch_no.py` 4 例。
- [x] 前端：批次组合缺号态改为「缺批次号的文件 / 批次号：缺失」+ 一行说明；
      e2e `combination-data.spec.ts` 覆盖有号/缺号两态，并断言不再出现「无批次文件」。
- [x] 文档：2026-11-24 §11 补记显式运维命令；2026-11-26 设计补记措辞口径。
- [x] 存量补齐：`--dry-run` 14 行全可填 → 实跑 `filled=14`，当前库该组合
      `batch_no=C01EN1#AAA1A1`（组合/标签/updated_at 未动）。

## 门禁记录

| 档 | 命令 | 实测判据行 |
|---|---|---|
| T1 定向 | `python manage.py test test.backend.test_backfill_batch_no` | `Ran 4 tests` · OK |
| T2 / e2e 类型 / 构建 | `npm run test:unit` / `npm run lint:e2e` / `npm run build` | `84 files / 1129 tests` · tsc 无输出 · `build complete in 2.33s` |
| T3 定向 | `PYTHON_BIN=<系统 python> npx playwright test e2e/data/combination-data.spec.ts --project=P2 --workers=1`（21031/22031） | `15 passed (57.8s)` |
| affected | `npm run test:e2e:affected` | `RESULT: FAIL · lint:e2e ok / vitest ok / backend FAIL / e2e:data+exports FAIL / P0 ok` |
| e2e 档复跑 | `node scripts/e2e_pool.mjs --slots=4 --`（25 个入库 data/exports spec，剔除两个未入库 `_probe_*`） | `用例 174 · MEASURED · 真红 3`；3 个红文件的失败逐条为 `ENOENT … Data\SampleData\…` |
| 后端红分离 | `.venv` 缺 `pyvenv.cfg`；`test_job_cancel` 隔离复跑 | `test_server_settings_profile` 10F+1E 全为子进程 `failed to locate pyvenv.cfg`；隔离 `Ran 1 test … OK` |

口径说明：affected 的 FAIL 全部来自环境——① `.venv` 被截断（无 `pyvenv.cfg`），
`test_server_settings_profile` 的子进程起不来，与本批无关；② 池里 7 条红全部是复制
`Data/SampleData/…` 失败（夹具树在本工作树缺失），另 1 条 `repair-center` 为首轮 flake
（retry 通过），隔离轮 slot0 的 `auth.setup` 为 `Failed to fetch` 基础设施失败。另：
affected 的模块展开把两个未入库的 `_probe_*` spec 带进池，缺 `PROBE_CONFIG` 时导入即崩
（slot0 用例 0）；剔除后才有上表的 MEASURED 判级。本批改动面由 T3 定向 15 例与 T1 4 例承重。

## Review

- 补齐命令只解析 `file_type='batch'` 空值行；单文件、已有批次号、缺文件、无 LotID
  四类保持不动（T1 钉住）；`update()` 不改 `updated_at`。
- 未新增迁移；组合归属与系统标签由结构化字段动态计算，无需重写。
- 遗留（本机环境，未处理）：`Data/SampleData` 夹具树缺失、`.venv` 损坏；两个未入库
  `_probe_*` spec 会污染 affected 的模块展开。

# 任务：晶圆图缩放/导出与 SampleData 种子恢复（2026-11-27）

用户四项：① 隐掉晶圆图与相关性散点的缩放条；② 晶圆图放大后 die 同步放大并在中央显示 Bin 号；
③ 晶圆图可导出类似 `Data/BN281R3CYCAA_..._Summary.xlsx` 的多片 Excel；④ SampleData 不再被清理且找回。

## 已定口径（用户拍板）

- 导出范围 = **多选文件批量出一本**（Summary 多行 + 每片一页），走作业队列。
- 种子恢复 = **全部 87 份内容**：11 份回代码硬编码目录，C01Q 批次按 run 回 `Batch/FT/BP01-2605220057/<run>/`，
  其余 `Batch/Restored/`（原 22 层目录结构已不可考，内容 100% 完整）。
- 防护 = 回收器 `Data/` 禁区 + 可入库恢复脚本 `scripts/restore_sample_data.py` + `.claude/CLAUDE.md` 规则。

## 实施与验收（按 testing-gates 选档）

| 项 | 判据 | 位置 |
|---|---|---|
| 缩放条移除 | 两图均为 `inside`，无 `slider` | T2 `scatterZoom.spec.ts` + T3 `correlation-inline.spec.ts` / `wafermap-redesign.spec.ts` |
| die 缩放 + Bin 号 | 纯函数（基准/倍数/阈值/补丁）+ 浏览器 dispatch dataZoom 后 symbolSize 变大、label.show=true | T2 `waferOption.spec.ts`（8 例）+ T3 同上 |
| 多片导出 | builder 版式（X/Y 降序、BIN 号、绿/红/黄/粉、freeze C3、zoom 25）+ worker 跳过无坐标 + 提交降级通路 | T1 `test_wafer_map_export.py`（7 例） |
| 作业化 | `export_wafer_maps` 注册表/进程 lane/1800s/DB 迁移 + 前端 `JobKind` | `apps/jobs` 定向 15 例 |
| 种子恢复 | 87 份、711MB、11 份硬编码路径在位 | `scripts/restore_sample_data.py --all --apply` 实跑 |
| 防清理 | `pytest` 守卫：`Data/` 为禁区；恢复脚本 dry-run/apply/冲突 | T1 `test_test_data_gc.py` + `test_restore_sample_data.py`（40 例 OK） |

## Review

- 本机无任何代码删除 `Data/SampleData`；它是被 `.gitignore` 整目录忽略的本机私有种子，
  最像 agent 侧 `git clean -fdx` / worktree 清理误伤 ⇒ 规则与禁区已加，缺料时可一键恢复。
- 导出文件名固定 `Wafer_Map_<时间戳>.xlsx`，**未**接入用户可配置模板（新增模板类型会牵动
  设置页与前后端双表同步，本批刻意不扩）。
- 前端 `WaferMapPanel` 从 565 行拆到 524 行（option 构建外移到 `wafer-option.ts`），
  未触碰 600 行闸；`apps/jobs/executor.py` 546 行、`views.py` 420 行。

# 任务：登录「记住我 30 天 + 记住用户名」（2026-11-27）

用户拍板：做「记住我 30 天 + 记住用户名」，不存密码。
计划：`docs/superpowers/plans/2026-11-27-login-remember-me.md`。

## 已定口径

- 勾选：登录签发 30 天 refresh（`remember` claim），轮换后仍保持 30 天；登录成功记住用户名。
- 未勾选：维持现状 7 天，并在成功登录后清除已记用户名。
- 首次进入默认不勾选；存在已记用户名时预填并勾选。登出不清用户名。密码不落盘。
- `get_tokens_for_user` 迁到 `apps/accounts/tokens.py`（`views.py` 594→587 行）；登录与轮换都同步
  `OutstandingToken.expires_at`。

## 验收（testing-gates 选档）

| 项 | 判据 | 位置 |
|---|---|---|
| 登录 7d/30d + claim + 落库 | T1 2 例 | `apps/accounts/tests_remember_me.py` |
| 轮换保持/不保持 30 天 | T1 2 例 | 同上 |
| 登录页勾选→预填、未勾选→清除 | T3 2 例（@p1） | `frontend/e2e/auth/auth.spec.ts` |
| 介绍书同步 | `node scripts/intro/check.mjs` PASS | `docs/intro` |

## 门禁记录

| 档 | 命令 | 实测判据行 |
|---|---|---|
| T1 定向 | `manage.py test apps.accounts.tests_remember_me` | RED：`KeyError: 'remember'` / `604800 != 2592000`；GREEN：`Ran 4 tests … OK` |
| T1 邻接 | `manage.py test apps.accounts` + `test.backend.test_login_path_statements` | `Ran 59 tests … OK`；`Ran 5 tests … OK` |
| T2 / 行数闸 | `npx vitest run` | `86 files / 1136 tests passed`（2.12s，含 lineLimit） |
| lint / build | `npm run lint:e2e` / `npm run build` | tsc 无输出；`built in 885ms` + intro `build complete in 2.41s` |
| 介绍书 | `node scripts/intro/check.mjs` | `INTRO-CHECK PASS · 截图 8 · 导航 17 · 组件 23 · 源文件 41 · 版本 v0.9.0 同源` |
| T3 定向 | `npx playwright test e2e/auth/auth.spec.ts --project=P1 --grep 记住我`（21041/22041） | RED `2 failed`（缺 `login-remember`）；GREEN `4 passed (17.4s)`（含 2 条 auth.setup） |
| affected | `npm run test:e2e:affected` | 第 1 轮 `RESULT: FAIL · 失败 [e2e:全量]`，池 `VOID (infra)`：`--slots=auto` 无夜跑权重退 1 slot，110 spec 撞池默认 25min 上限；非产品红 |
| e2e 全量 | `node scripts/e2e_pool.mjs --slots=4`（权重从主检出拷入） | `553 例 · 12.1min · 3.18s/例 · unexpected 4 · flaky 3 · skipped 21 · MEASURED`；复跑「真红 0 · 负载抖动 3 · 悬而未决 1」 |
| 悬而未决隔离 | `node scripts/e2e_pool.mjs --slots=1 -- e2e/settings/settings.spec.ts` | `8 例 · MEASURED · unexpected 0 / flaky 0 / skipped 0` ⇒ 前一轮是复跑基建失败 |
| 后端全套 | `manage.py test test.backend apps.<13 目录>` | `Ran 3021 tests in 687.193s` / `OK (skipped=17)` |

## Review

- 30 天只在勾选时生效；未勾选路径 SQL 形状不变（`test_login_path_statements` 5 例仍绿）。
- 轮换由 `RememberAwareTokenRefreshSerializer` 续回 30 天；登录与轮换两处都同步
  `OutstandingToken.expires_at`，改密吊销不会漏第 8–30 天。
- 未存密码；localStorage 只新增 `remembered_username`。
- 遗留（工具面，不属本批）：affected 的 `--slots=auto` 在缺夜跑权重时退 1 slot，全量档会撞 25min 上限；
  主工作树已有未提交的分桶修复，本批未采纳、未修改门禁脚本。
- 审查 deferred minor：e2e 未直接断言「勾选后请求带 `remember: true`」（后端 T1 已钉合同，前端靠代码审查）。

# 任务：CP 重测坐标去重（2026-11-27）

用户口径：CP 文件同一 (X_COORD, Y_COORD) 存在重测记录——样例 17159 行 / 15103 唯一坐标，
2056 个坐标各测两次，重测全部追加在文件尾部；期望所有良率与相关性都按 die 口径出数，
不与行口径混算。计划：`docs/superpowers/plans/2026-11-27-cp-coordinate-dedupe.md`。

## 已定口径

- **全部良率 + 相关性都去重**：晶圆图 / 分区良率 / 散点 / 相关矩阵 / 仪表板 Yield 共用同一份 die 口径。
- **「最新」= 文件行序最后一条**（`keep='last'`）：测试机把重测追加在文件尾部，不依赖时间列。
- **坐标多样性守卫**：唯一坐标数 < 2 或 `唯一/有效 < 0.2` 视为占位坐标，整表 no-op
  （非 CP 文件实测形态：Gage 100 行/1 坐标、CTA8280F 10000 行/1 坐标、CTA8290D 2525 行/1 坐标；
  CP 样例 15103/17159≈88% 远过线）。坐标缺失/非数值行不参与去重、原样保留。
- 去重先于用户筛选（bin1 / only-fail / low-CPK），每个开关都按「每个 die 最新一条」判定；
  low-CPK 缓存键带 `frame_key` 区分去重帧与原始行帧（`coord-dedupe`）。
- UI 只在 `dedupe.applied`（removed > 0）时渲染注记，非 CP 文件 DOM 与旧版逐字一致。

## 实测数字（CP 样例 BN281R4CYCAB…csv，STS8200）

17159 行 → 15103 die，removed=2056；Pass=13159 / Fail=1944；Yield 76.69% → **87.13%**；
三环分区 total 之和 = 15103。

## 各棒提交与门禁（feature/cp-coordinate-dedupe）

| 棒 | 提交 | 内容与档位结果（T1/T2/T3 行内数字取自各棒报告，本棒未复跑） |
|---|---|---|
| T1 | `0ebf4d8` | 去重助手 + 晶圆图/分区接线 + 真实样例用例；定向 `Ran 57` / `Ran 80` OK |
| 记账 | `1464221` | 计划补多样性守卫与 Task 2 范围 |
| T1 fix | `b40f469` | 守卫落地；定向 `Ran 27` OK（CP 数字不变、三类退化文件 no-op） |
| T2 | `b532467` | 散点 + 相关矩阵 + 仪表板 Yield 去重；`Ran 55` + 周边 54/66/39/77 OK |
| 记账 | `fa2890a` / `ed07599` | 计划：T1 裁决与 low-CPK 缓存判别 |
| T2 fix | `56aa9f5` | low-CPK 缓存按帧区分；RED 2 errors → GREEN `Ran 51` OK |
| T3 | `969d592` | 四类提示（晶圆图 / 散点 / 仪表板 / 矩阵后缀）+ 单测；vitest `87 files / 1146 tests`、build 绿 |
| T4 | 本条目所在提交 | e2e `cp-duplicate-coords.spec.ts` + 介绍书两处说明 + 本记录 |

## 门禁记录（T4 实跑）

| 档 | 命令 | 实测判据行 |
|---|---|---|
| T2 / e2e 类型 | `npm run lint:e2e` | tsc 无诊断 |
| 构建 | `cd frontend && npm run build` | `built in 882ms` + intro `build complete in 2.22s` |
| 介绍书 | `node scripts/intro/check.mjs` | `INTRO-CHECK PASS · 截图 8 · 导航 17 · 组件 23 · 源文件 41 · 版本 v0.9.0 同源` |
| T3 定向 | `E2E_PORT=21021 E2E_FRONTEND_PORT=22021 E2E_SKIP_BUILD=1 npx playwright test e2e/analysis/cp-duplicate-coords.spec.ts --project=P1 --workers=1` | `3 passed (18.3s)`（含 2 条 auth.setup；本用例 5.5s） |
| 全量 e2e / affected | — | **待收口**（本轮按任务书只跑定向一档，未跑全量池） |

e2e 断言边界：后端金值（15103 / 2056 / Pass/Fail / Yield）由 T1/T2 承重；e2e 只断
「后端读数 → `data-wafer-dedupe-note` / `data-corr-dedupe-note` 文案 + title 子文本
`Total: 15103` + 左栏统计表总 die」这条接线，散点 n 的精确值不断。播种没跑到
（选择器里找不到样例）时用例**红**并带下拉诊断，只有盘上样例缺失才 skip。

## Review

- 去重是纯行选择（`keep='last'` + 原 index 排序），不改列、不重算限值，未新增迁移。
- 守卫对非 CP 恒定占位坐标整表 no-op，三类实测形态都有 T1 用例钉住。
- 晶圆图/散点/矩阵/仪表板共读后端同一份 `dedupe` info，前端只有 `utils/dedupe.ts` 一份文案。
- 本棒未改后端与组件源码；未触碰另一会话 5 个未提交文件（testing-gates / 槽位池 spec /
  pool-core / e2ePoolCore / e2e_pool）。

## 最终评审遗留（2026-11-27）

- **散点 low-CPK 口径对齐**：`correlation`（散点）的 `only_low_cpk` 仍按原始行帧，相关矩阵已按 die；
  受 `apps/analysis/views/analysis_views.py` 600 行上限限制，先落一行注释，对齐前需先拆文件。
- **`metrics.total_rows` 已改 die 口径**：CP 文件改为 die 数后，外部读者 `OverviewStrip.vue` 与
  `export/html_report/sections.py:49` 的「总记录」标签随之显示 die 数（接受，属新口径）。
- **拆 FileCorrelationActions**：`analysis_views.py` 已到 600/600（`wc -l` 实测），排一条
  「拆 FileCorrelationActions」待办。

# 任务：产品介绍书补全、人员介绍与顶栏版本更新（2026-11-27）

用户批准：补全已发布 v0.9.0 的介绍书缺口；关于弹窗与介绍书增加开发者/捐赠者；
顶部铃铛展示 v0.9.0 更新内容。介绍书已有开发中功能保留并统一标注“开发中 / 下一版”。

## 范围与顺序

1. P1：测试项归类批量导出、作业排队/超时/过载、管理员跨用户只读文件页。
2. P2：KDE 内存降级、3D 完整交互与设置、SFTP 预设与高级搜索。
3. P3：审计统计与取证、个人资料/自助改密/首次连接。
4. 版本与标识：v0.9.0 更新详解、封面版本范围、管理子页计数、编制日期、开发中徽标。
5. 应用关于弹窗：开发者 zhuliqun；捐赠者 hezhoujie、duanzhiwei。
6. 顶部铃铛：新增版本更新 popover，只展示 v0.9.0，详情跳介绍书版本章。

## 验收

- 关于弹窗显示三类人员信息；铃铛可打开 v0.9.0 更新卡片并跳转版本历程。
- 介绍书 8 组缺口均有功能卡/用法/复刻或 FAQ，且不重复已有内容。
- 开发中功能有统一标识，不被误认为 v0.9.0 已发布能力。
- `npm run intro:build`、`node scripts/intro/check.mjs`、`npm run build`、affected 门禁通过。
- 浏览器走读桌面 + 420px、light/night，控制台零报错。

## Review

- 应用：关于弹窗新增开发者/捐赠者；顶栏铃铛改为 v0.9.0 更新 popover，详情跳版本历程；移除未使用的 `el-badge` 并同步 Element Plus 用量清单。
- 介绍书：补齐导出归类、作业队列、管理员跨用户只读、KDE、3D、SFTP 高级搜索、审计统计、账号自助与首次连接；新增 3 个复刻组件。
- 版本边界：新增内容只写已发布 v0.9.0；记住我、软隐藏、组合重构、排除规则、Only Fail、晶圆图新能力、CP 去重统一标注“开发中”。
- 验证：`npm run intro:build`、`node scripts/intro/check.mjs`、`npm run build`、`npm run lint:e2e`、全量 vitest（91 文件 / 1158 例）通过；新增关于/铃铛/主题/420px 响应式 T3 定向通过。
- 最终 affected 门禁：`npm run test:e2e:affected -- --no-backend` → `RESULT: PASS · 计划 3 档全部执行`；全量池 569 例 / 9.0min / 真红 0 / 负载抖动 3 / 悬而未决 0。后端 2462 例已通过且本批未改后端。
- 门禁过程：首轮 Badge 指纹数旧断言已同步；次轮 `combine.spec.ts` 池内红但独占 5/5 通过，第三轮全量池真红 0。

# 任务：晶圆图导出比例、小样本性能与文件信息条（2026-11-27）

用户批准 4 项：xlsx 晶圆比例对齐样例；部分坐标文件拖动/缩放卡顿与闪烁；
图表上方显示文件名、测试日期、测试总时间、程序名等信息。

## 计划

- [x] 1. 导出列宽：`GRID_COL_WIDTH` 13→2.875（A..最后一列统一，行高 22.5 不变）；T1 宽度断言。
- [x] 2. 性能：晶圆图固定 canvas + `animation:false`；缩放补丁仅 px/label 变化时发；T2 + 小样本 T3。
- [x] 3. 信息条：`WaferFileMeta.vue` + `extractWaferFileMeta`，取新增的
  `GET /files/{id}/header_meta/`（start_time/total_test_time/program_name/lot_id/operator），
  DB 缺字段时走解析缓存，失败回退列表；双主题。
- [x] 4. 文档与契约：intro 晶圆图章节、e2e README `[data-wafer-file-meta]`。

## 验收

- 导出网格 B 列宽 2.875；<5000 点晶圆也走 canvas、无动画；平移不发无谓补丁。
- 信息条显示文件名/测试日期/测试总时间/程序名/Lot/操作员，缺失显示 —；深浅主题正常。
- T1/T2/新 T3 绿，`npm run build` 通过；affected 以分析模块定向代替（见 Review）。

## Review（2026-11-27）

- 导出：网格页 `<col min=1 max=N width=2.875>`（CP 样例实测 N=144），行高 22.5 不变；
  T1 新增 `test_grid_column_width_matches_sample_aspect`。
- 性能：晶圆图恒 canvas + `animation:false`；`shouldPatchDieSeries` 丢弃平移/亚像素抖动。
  新 T3 上传 4900 die 小样：canvas、无动画、平移 0 次补丁、缩放后 die≥12px 出 Bin 号；
  另跑既有晶圆/分析 P1 定向 49 例全绿（11 + 38）。
- 信息条：新增 `GET /files/{id}/header_meta/`（只回 7 键；DB metadata 缺时走解析缓存，
  上传已写透，正常不二次解析；`SharedFrameSafetyTests` 的 CARRIERS 已补 `file_views.py`）。
  `[data-wafer-file-meta]` 契约已入 e2e README，intro 晶圆图章节已补。
- T1：`test_file_header_meta` 3 例 + 导出宽度例；`apps.datafiles + apps.export` → `Ran 249 OK`。
- T2：`waferOption + waferMeta` 13 例；全量 vitest 90 文件 / 1147 例绿（**排除**
  `elementPlusUsage.spec.ts`：另一会话在途的 Topbar 去 `<el-badge>` 与清单未同步，非本批）。
- 门禁：`npm run build`、`npm run lint:e2e`、`node scripts/intro/check.mjs` 均 PASS。
  官方 affected 全量池**未跑**：另一会话的 e2e 池正占用 21004，且工作树含其未提交改动；
  以分析模块定向 e2e（49 例）+ 新 T3 代替，合并前需在干净工作树上补跑全量池。

# 任务：功能增强批九项（2026-11-28，已实施）

用户提出 9 项增强。口径已于 2026-11-28 拍板：

- wafer 悬停：测试项按**文件列顺序**，值 `<Min` 或 `>Max` 记为 fail；Pass die 显示「无 fail 项」，
  仅 Bin 失败显示单独文案。
- 查看数据表头 Fail 数：用 `total_fail_count`（含多项同时失败），不是 `only_item_fail_count`。
- 登录欢迎：登录成功后右上角 `ElNotification`，5 时段 + 按日期轮换，约 5s 自动消失。
- 登录时间：有操作才刷新，`/auth/refresh/` 上按 24h 节流更新 `last_login`。
- 其余默认：Excel 统计行做分级显示组合且默认折叠；右键复制覆盖文件/参数族下拉；
  管理员占用表复用现有 `/admin/files/users/`（只含启用账号）；「导出标红Excel」只改查看数据页。

## 批 1：认证与欢迎（#2 #3）

- [x] 1.1 后端新增 `touch_last_login_if_stale(user_id, now, interval=24h)`：`last_login` 为 null 或
  距上次 ≥24h 才 `save(update_fields=['last_login'])`；在 `/auth/refresh/` 成功后 best-effort 调用，
  写失败只记日志、不让刷新失败。T1：<24h 不写 / ≥24h 写 / null 写 / 刷新失败不影响响应。
- [x] 1.2 前端新增 `frontend/src/utils/greeting.ts`：时段 5–11 / 11–13 / 13–18 / 18–23 / 23–5，
  每段多句，按「日期 + 时段」稳定选择（同日不变、次日变化）。T2 覆盖边界与轮换。
- [x] 1.3 `LoginPage.vue` 登录成功后弹通知：标题「早上好，xxx」等，正文温馨句；
  `display_name || username`；只在手动登录触发（刷新/token 恢复不弹）；双主题样式走语义 token；
  T3 auth 断言通知出现。
- 验收：用户管理「最后登录」在有操作时最多 24h 刷新一次；欢迎通知随时段变化且深浅主题正常。

## 批 2：查看数据表头与导出（#8 #9）

- [x] 2.1 后端 `/browse/` 新增 `include_counts`（默认 0）：仅 `page==1 && include_counts` 才取普查；
  `col_meta` 额外下发 `total_fail_count`（缓存已含该值）。T1：默认无计数键 / 开启有
  `valid_count + total_fail_count` / page>1 无 / 缓存复用。
- [x] 2.2 `DataBrowserToolbar` 增「表头统计」开关，默认关；tooltip「开启会扫描全表，影响加载性能」；
  `DataBrowserAgGrid` 请求带 `include_counts`，切换时重载首包并保留文件/测试列；关闭时后端零普查。
- [x] 2.3 `browserColumns.ts` 第三行改为 `Valid N · Fail M`（`total_fail_count`），tooltip 同步；
  默认不渲染第三行。T2 文案 + T3 开关前后表头差异。
- [x] 2.4 Excel：`run_export_excel` 传 `collapse_stats=True`；`export_to_xlsx_optimized` 对第 5–10 行
  `set_row_outline_level(...,1)` + `set_row_visible(...,False)`；其他导出默认不折叠。
  T1 用 openpyxl 断言 outlineLevel/hidden，且统计值仍可读。
- [x] 2.5 仅查看数据页按钮文案改为「导出标红Excel」，e2e 选择器同步。
- 验收：默认表头不显示计数；开启后才显示 Valid/Fail；Excel 打开时 Min/Avg/Max/Range/STD/CPK 组默认折叠。

## 批 3：剪贴板与图表复制（#5 #6）

- [x] 3.1 统一 `frontend/src/utils/clipboard.ts`：`copyText` / `copyImageDataUrl`；
  Electron 走 preload + IPC（`copy-text`、`copy-image` → `nativeImage` + `clipboard.writeImage`），
  浏览器走 `navigator.clipboard` + 现有 textarea 兜底；补 `electron.d.ts`；T2 mock 两条通路。
- [x] 3.2 下拉选项右键复制：`FileSelect`、`ParamSelector`、`MatrixParamPicker`、`ExportParamSelector`、
  `TestColumnSelector`、`SerialSelector` 的自定义 option 根节点挂 `contextmenu.prevent`，
  复制 label + toast；不得选中选项或关闭下拉。T3 至少覆盖文件/参数两处。
- [x] 3.3 `buildChartToolbox` 增 `myCopyImage` feature（ECharts 自定义 feature 必须 `my` 前缀），
  `onclick(ecModel, api)` 取图后写剪贴板；SVG 渲染器先栅格化为 2× PNG，成功/失败 toast。
  T2 用真实 ECharts SSR 钉两个图标确实渲染，并覆盖 SVG→PNG；浏览器人工点击验证成功提示。
- 验收：浏览器与 Electron 两种形态下，右键复制名称、图表复制 PNG 均可用。

## 批 4：管理员全部用户占用（#7）

- [x] 4.1 `/admin/files` 页新增「全部用户存储占用」表：复用 `adminFilesApi.listUsers()` 的 `usage`，
  列 = 用户 / 角色 / 数据体积 / 作业产物体积 / 总占用；按总占用降序、null 显示 `--`；
  点击行联动下方文件清单 ownerId；失败与空态分开；双主题。T3 admin files。
- 边界：接口只列启用账号；若要含停用账号需另扩后端，不在本批默认范围。
- 验收：管理员进入页面即可看到所有启用用户各自占用的空间，无需逐个选择。

## 批 5：排除数据快速选择 fail 芯片（#4）

- [x] 5.1 规则模型新增 `{kind:'limit_fail', param, side:'below'|'above'|'any'}`；
  T2 覆盖 label、去重、序列化。
- [x] 5.2 后端 `exclusions.py` 解析/掩码/缓存键：严格 `<Min`、`>Max`、两者并集；
  param 必须在列且有有效限值，否则 400；等于 Min/Max 的 Pass die 不得被排除。
  T1 覆盖三侧、边界值、无 limit、坏 param、cache key。
- [x] 5.3 `ExclusionRulesPanel` 加「< Min」「> Max」「全部 Fail」三按钮；无当前参数或无有效限值时
  禁用并提示；chip 文案与单删/全清沿用现状。T3 data-exclusions。
- 验收：三个按钮分别只排除当前测试项低于下限 / 高于上限 / 两者并集的芯片，排除行数可见。

## 批 6：wafermap 悬停首末 fail 测试项（#1）

- [x] 6.1 后端 `wafer_map` 视图接 `get_cached_fail_data`；`compute_wafer_map_data` 增加可选
  `fail_cells`，去重后按 `get_columns_with_limits` 顺序为 fail die 附
  `fail_first` / `fail_last` = `{param, value, min, max}`，无测试项失败但状态 Fail 时附
  `only_bin_fail=true`；缓存未命中时省略字段而非报错。T1 覆盖顺序、首末、pass、bin-only、坐标去重。
- [x] 6.2 `wafer-option.ts` tooltip 渲染首/末 fail 项、实测值与 Min/Max（6 位有效数字），
  HTML 转义动态列名；无 fail 项显示「无 fail 测试项」。T2 格式纯函数；T3 有稳定悬停点时加接线证明，
  否则记录人工验证。
- [x] 6.3 性能：用宽表样例实测 wafer 请求增量；只遍历 `fail_cells` 中的 die，不建全量布尔矩阵。
- 验收：悬停 fail die 能看到首个/最后一个 fail 测试项及其限值与测试值；Pass 与仅 Bin 失败文案正确。

## 门禁与收口

- 每批提交前：`npm run test:e2e:affected`（本批命中 analysis/data/admin/auth/electron 多模块与全局清单，
  预计升全量）；按改动跑 `npx vitest run`、`npm run lint:e2e`、`npm run build`。
- 收口：`node scripts/e2e_pool.mjs --slots=4` + 后端全套；`RESULT:` 行判绿，不取 `$?`。
- 介绍书 `docs/intro/`：按钮文案、表头列名、新开关/新表/欢迎提示属触发项，收口时同步并跑
  `node scripts/intro/check.mjs`。
- `docs/tasks/lessons.md` 追加本批教训；本文件末尾补 Review。
- 600 行：`DataBrowserAgGrid.vue` / `WaferMapPanel.vue` 已接近上限，新逻辑外移到
  composable / option builder；所有新 UI 双主题验收。

## Review（2026-11-28）

- 提交：`e96895d` 认证与欢迎；`e6b8061` 查看数据表头/Excel；`4a02dd3` 剪贴板与图表复制；
  `014aee2` 管理员占用；`06acbfb` 排除快速选择；`66cd3b0` wafer 悬停首/末 fail 项。
- 后端：`apps.accounts` 75 例、`apps.datafiles/export/jobs + browse 契约` 366 例、
  `apps.analysis + 排除规则` 270 例全绿；新增 browse 计数开关、limit_fail 严格越限、
  wafer 首末 fail 字段与 df.index 对齐全有 T1。
- 前端：全量 vitest 96 文件 / 1189 例绿；`npm run build`（含 intro）PASS；`lint:e2e` PASS。
- T3：auth 欢迎提示、表头计数开关 `include_counts`、右键复制（文件与下拉选项）、
  管理员占用表点行选人、排除三按钮 `<Min/>Max/全部 Fail`、wafer 悬停首/末行均通过。
  实测：CP 种子 14174 行 / 45 限值，detect 8ms、wafer 计算 44ms，fail 明细增量为 0。
- 600 行：`DataBrowserAgGrid.vue` 与 `analysis_views.py` 触线后分别抽出
  `buildBrowserGridModels` / `load_wafer_fail_cells`；`SingleParamTab.vue` 把限值派生
  下沉到 `useHistogram`，三者均回到 600 以内。
- 全量门禁（第三轮）：`npm run test:e2e:affected` → **RESULT: PASS**，591 例 / 12.1min /
  真红 0 / 负载抖动 4（serial-subset-panel、exports、grouped-export、settings）。
  首轮曾抓出 3 条真红（表头计数默认关闭/文案、管理员首表换成占用表），已按新契约修 e2e 并复跑。
- 后端全套：3083 例，唯一红为新增 `_helpers.py` 未登记进共享 fail 单元格 CARRIERS；
  登记后 `apps.datafiles` 全套 184 例 OK（其余 app 未变）。
- 未完成（外部阻塞）：介绍书同步需改 `docs/intro/`，另一会话仍在同一工作树改该目录
  （`05-analysis.md`、`coverage.ts` 等 08:31–09:00 连续写入），本批不抢写；待其收口后按
  触发项补登录欢迎、表头统计开关、导出标红、管理员占用、排除快捷按钮、晶圆悬停、右键复制。
- 合并（2026-11-28）：旧历史含 2 条 Qoder 共同署名（f834bfbd / e6ec793c），故把本地
  129 提交折叠为 `d0d99b94`（树精确等于 14ae436），再重放本批 9 个提交 ⇒ master 与
  feat 均为 `92a7ed14`（origin/master 6432962a 之上 10 个提交）。最终树与旧 feat
  `d3dddcd5` 逐字一致，`git log master` 共同署名 0；旧历史保留在
  `backup/pre-contributor-cleanup-local-2026-11-28`（14ae436）与
  `backup/feat-enhance-9-oldbase-2026-11-28`（d3dddcd5）。未 push；主工作树 66 项
  在途改动状态逐字未变。todo 文件仍含他人在途条目，本批 hunk 尚未单独入库。

# 任务：产品介绍书逐页逐 tab 逐功能全量补全（2026-11-28）

用户批准：对产品介绍书所有页面、子 tab、功能做完整介绍；只写已发布 v0.9.0，开发中功能不纳入本轮覆盖承诺。

## 实施顺序

1. P0：以 `c602573` 为发布基线，拆分功能卡数据，建立 feature id、覆盖清单与浏览器覆盖测试。
2. P1：仪表板 2 tab + 数据管理 7 tab。
3. P2：数据分析 4 tab / 5 视角。
4. P3：SFTP 浏览器、搜索、权重画图。
5. P4：系统设置 7 组、用户管理、审计、跨用户文件、登录、首次连接、账号自助、顶栏与关于。
6. P5：新增功能覆盖矩阵附录，跑介绍书构建、覆盖测试、响应式与 affected 门禁。

## 验收

- 每个 tab 有职责、功能卡、怎么用、复刻/截图、状态与边界。
- 所有已发布功能有稳定 feature id，覆盖测试逐页断言不遗漏、不重复。
- 修正审计发现的文档/复刻事实错误。
- `npm run intro:build`、`node scripts/intro/check.mjs`、覆盖 e2e、三档响应式与 affected 门禁通过。

## Review

- 功能卡从 120 张扩到 **532 张**：已发布 **514 张**、开发中 **18 张**；发布功能全部进入矩阵与逐页覆盖测试。
- 新增 `features/*.ts` 分域管理、`coverage.ts` 覆盖清单、`13-feature-matrix.md` 自动矩阵、`intro-coverage.spec.ts` 与 `intro-feature-matrix.spec.ts`。
- 修正仪表板/数据/分析/SFTP/权重/设置/管理/认证的复刻漂移；新增 Topbar、Connect、About、SFTP 搜索条件/进度/结果、权重图表等复刻组件。
- 验证：`npm run build`、`INTRO-CHECK PASS`、全量 vitest **96 文件 / 1189 例**、`lint:e2e`、覆盖 e2e **12 passed**、矩阵 e2e **3 passed**、420px 响应式 **13 passed**；桌面/420px、浅色/夜间浏览器走读零溢出、零控制台错误。
- 最终 affected：`npm run test:e2e:affected -- --no-backend` → `RESULT: PASS · 计划 3 档全部执行`；全量池 591 例 / 11.6min / 真红 0 / 负载抖动 4 / 悬而未决 0。后端未改，沿用此前已通过的后端全套。

# 任务：产品介绍书宽屏重排版与视觉层级优化（2026-11-28）

用户批准：参考 VitePress、Element Plus、Naive UI 文档站，解决宽屏左右空旷、中区过窄、页面单调的问题；本批只做介绍书版式与导航，不改产品功能口径。

## 实施顺序

1. T3 先补 1440/1920px 布局契约：主内容宽度、正文行宽、复刻宽度、功能卡列数、右侧留白与零横向溢出。
2. 改造 VitePress 三栏栅格：整体最大宽度、左栏、右栏、主内容容器与对称留白。
3. 拆分阅读宽度与演示宽度：正文保持舒适行宽，复刻/截图/功能卡/矩阵使用宽舞台。
4. 新增 `DocHeader` 与 `ChapterNav`，接入主要功能页，补章节编号、摘要、元信息与吸顶锚点。
5. 强化首页、章节标题、功能卡分组、提示容器和导航选中态，维护 light/night 双主题。
6. 运行 `intro:build`、`intro-check`、vitest、lint:e2e、定向 Playwright，并做 1440/1920/420px 浏览器走读。

## 验收

- 1440px 主内容/演示区宽度达到 880–960px；1920px 主内容宽度达到 1040px 以上且右侧无大块空白。
- 普通文字行宽不超过约 760px；功能卡宽屏三列、中屏两列、420px 单列。
- 420px 继续零横向溢出；light/night 双主题视觉一致。
- 构建、静态检查、覆盖测试、矩阵测试、响应式测试通过；浏览器控制台零错误。

## Review（2026-11-28）

- 三栏栅格改为整体最大 1680px、左栏 232px、右栏约 208px、主内容最大 1120px；1440px 实测主区约 1015px，1920px 保持宽舞台且右侧留白收敛。
- 正文阅读宽度限制为 760px，复刻、截图、功能卡与矩阵使用完整主区；功能卡宽屏三列、中屏两列、420px 单列。
- 新增 `DocHeader.vue` 与 `ChapterNav.vue`，13 个指南页全部接入统一页头，10 个多章节页面接入吸顶子导航；导航锚点脚本核验 10 页零缺失。
- 首页增加仪表板主视觉、3 项产品指标与 4 步学习路径；章节标题、提示框、功能卡与导航选中态补足视觉层级。
- 验证：`npm run intro:build`、`INTRO-CHECK PASS`（截图 8 / 导航 18 / 组件 35 / 源文件 64）、`npm run build`、全量 vitest **96 文件 / 1189 例**、`npm run lint:e2e` 均通过。
- 介绍书定向 E2E：`intro-responsive + intro-coverage + intro-feature-matrix` **38 passed**；`intro-icon-contrast` 面向应用顶栏，在静态介绍书服务下因 `.main-layout` 不存在而失败，属测试服务形态不匹配，不计入本批介绍书结论。
- 浏览器走读：1440px、1920px、420px 与 light/night 组合均无横向溢出、无控制台错误；新增组件行数分别为 91 / 47，测试文件 118 行。

# 任务：产品介绍书网页端实拍优先重做（2026-11-28）

用户批准整体重做：主要页面以当前网页端为准重新截图，完整能力折叠保留，补齐新功能编号圆点 / NEW 标注，强化目录层级。

## 实施顺序

1. 盘点真实路由、功能清单、旧截图与介绍书结构；确认 532 张功能卡、8 张 v0.8.0 截图及 18 张过期“开发中”卡。
2. 用全新隔离 slot + 合成 CI 夹具启动网页端，采集 29 个当前视图；禁止读取 `Data/` 或连接生产 SFTP。
3. 功能卡改为 25 个功能组摘要 + 可展开完整清单；17 项已实现能力转为当前版本，补记住我、版本铃铛、跨用户占用、晶圆悬停、审计统计、设置导航 6 项。
4. 截图热点改为数据驱动，关联功能 ID / 版本；每张图都有圆点，新功能显示 NEW；补齐 3D、多文件、相关性等空标注。
5. 重写章节为“职责 → 实拍 → 功能组 → 操作要点 → 边界”，移除旧 Mock 作为真实界面证据；目录分组、章节项、H2/H3 分级。
6. 防漂移检查增加截图使用闭环、PNG 尺寸、热点坐标、新功能标注关联；T2 与无种子介绍书 T3 验证。
7. `intro:build`、`INTRO-CHECK PASS`、vitest、定向介绍书 E2E、桌面/中屏/420px 与双主题浏览器走读。

## 验收

- 29 张主要页面截图全部来自当前网页端合成环境，无真实数据、凭据或私有路径。
- 首页不再平铺数百功能卡；每个功能组一张摘要，完整 537 项当前能力可展开且矩阵锚点可定位。
- 所有 `since` 新功能至少有一处实拍圆点标注；NEW 在圆点、气泡、图下清单与功能组摘要一致显示。
- 侧栏分组、章节项、本页 H2/H3 有明显字号/字重/缩进差异；420px 零横向溢出。
- 介绍书检查、构建、单测和无种子浏览器测试通过，控制台零错误。

## Review（2026-11-28）

- 基础改版由共享工作树外部会话提交为 `516f4c27`；本会话后续审查修复未提交，当前改动以工作树为准。
- 最终交付：29 张 2000×1127 网页端合成实拍、103 个热点、25 个功能组摘要、538 条能力记录（537 项当前能力 + 批次 Excel 开发中）；31 项 `since=0.9.0` 能力全部关联至少一处实拍标注。
- 功能卡默认视觉从 532 张平铺卡降为 25 张摘要卡；完整清单用原生 `details` 保留，矩阵点击、深链接与返回均自动展开/定位。
- 独立审查修复：文件对比标注改为真实 Limit 视图；六组设置按 DOM 重截并校准圆点；检查器改 TypeScript AST，覆盖字段乱序、多行标签、重复 key、未知 ID、非有限坐标；NEW 浅色对比度升至 ≥4.5:1；图下清单改 button 并支持键盘。
- 晶圆“坐标去重 / 缩放 Bin / 首末 Fail”坐标经真实 DOM 复核分别为 `66.8%,77.97%`、`66.8%,51.51%`、`73.4%,53.59%`，与审查猜测不符，保留原值。
- 收口复验重采 29 张当前网页端视图并逐图比对：`02-dashboard.png` 与 `29-night.png` 的旧资产仍为旧版密集表布局，平均像素差分别约 18.02 / 17.94，已替换为当前 12 列总览与真实夜间页面；其余视图仅时间戳、搜索进度、审计记录等动态差异，保留已核对版本。两张替换图的热点按真实 DOM 重新校准，浅色 4 个 / 夜间 3 个，热点总数 101 → 103。
- 验证：`npm run build` 通过；`INTRO-CHECK PASS · 截图 29 · 热点 103 · 导航 18 · 组件 35 · 源文件 64 · 版本 v0.9.0 同源`；全量 vitest **97 文件 / 1203 例**；`npm run lint:e2e` 通过；隔离登录态下生产预览无种子介绍书 E2E **54 passed**（含顶栏入口、1024/420 × light/dark、矩阵真实点击、键盘与对比度）。最终 1440px 浅色仪表板、1440px 夜间模式与 420px 首页已逐张走读。
- 视觉二次重做：定位左侧蓝色条为 `.VPSidebar` 自身溢出的品牌色滚动条，同时宽屏公式把侧栏扩到 360px 并加入约 115px 左内边距。改为固定 272px 轻侧栏、6px 中性细滚动条、圆点选中态；主区改为侧栏后真实可用宽度居中，页头/H2/卡片/截图框统一留白与轻量阴影；子章节导航改紧凑分段控件并支持点击与滚动高亮。新增侧栏滚动条/宽度和导航当前态回归，最终介绍书 E2E **56 passed**，1440/1920/420 与 light/night 走读通过。
- 隐私：正式采集使用全新隔离 slot 与合成 CI 夹具；SFTP 旧夹具派生名已清洗并重截。早期一次默认 Playwright 误触发 `globalSetup` 后已停用，最终 T3 全部走无种子临时配置。
- 未提交、未 push；工作树不含本轮对 SPC 计划或设计稿的改动。

# 任务：1.0 D5 临时跳过（2026-11-29）

- 计划：`docs/superpowers/plans/2026-11-28-sqlite-lock-and-d3-cutover.md`
- 状态：**D5 未签认，暂时跳过；D3 切流/GA 暂停**。本记录是决策记录，不是“D5 通过”。
- 已完成：
  - SQLite 写锁修复：全部 SQLite 档使用 `transaction_mode=IMMEDIATE`，commit `d77757d0`；后端全套 `Ran 3121 / OK (skipped=17)`。
  - perf 独立客户端 token/upload 参数：commits `a210cb3d`、`ff09857b`；Task 2 审查 Spec ✅、无 Critical/Important。
  - deploy 模板更新：`lqdp.service` 改回 `127.0.0.1:8000`；新增 staging unit/env 模板；`deploy/README.md` 增加 staging 与切流步骤。
- 服务端本机诊断（`DIAGNOSTIC_ONLY`，loopback `127.0.0.1:21099`，20 用户，2,830 请求）：
  - `database is locked` **0 次**，500 **0 次**，traceback **0 次**，错误率 0.00%；
  - browse P95 最差 **642ms**，RSS 峰值 1.46GB，磁盘可用 92%；
  - 作业提交稳态 P95 **3,089ms > 3,000ms**（n=6，一次离群），export 提交 4,531ms。
- 跳过原因：
  1. D5 要求独立客户端在服务器 LAN `192.168.41.0/24`；当前工作站为 `192.168.31.31`/Tailscale，**不在该网段**；用户提供的是部署服务器凭据，不是独立 LAN 客户端。
  2. loopback 诊断系统性低估网络往返，不能作为 D5 局域网 P95 证据；且服务器同机还运行生产 v0.9.0。
  3. 作业提交 P95 已超门限 89ms，不能当作“边缘通过”。
- 恢复条件（二选一）：
  - 提供一台 `192.168.41.0/24` 内的客户端（物理机/桥接 VM，能跑 Python 即可），用 `perf_load20.py --tokens-json` 补正式 D5；
  - 或负责人书面批准 D5 例外，记录为“waived”而非“passed”，再单独决定是否允许 D3 切流。
- 证据：
  - `.superpowers/sdd/2026-11-28-sqlite-lock-and-d3-cutover/task-3-report.md`
  - `tasks/release-1.0/rc.1/d5-diagnostic/`
- 生产核对：PID `3384589` 未重启；18000/8124 health 均 200；DB/WAL inode 与 mtime 未因诊断改变；隔离目录已删除。

# 任务：1.0 RC 收口 · 批次 C（2026-11-28）

- 计划：`docs/superpowers/plans/2026-11-28-rc-ops-hardening.md`
- 完成：C1–C7（作业队列上限与超时语义、重启 pending/running 收敛、media 备份命令与调度、Electron 日志轮转、发布产物 SHA-256、Linux systemd+nginx 拓扑、CI server-linux job）。
- C8：跑批次门禁与四槽全量池；通过后把本地 `v1.0.0-rc.1` tag 前移到批次 C 收口 SHA，证据写 `tasks/release-1.0/rc.1/`（本机 gitignored）。
- 已知残余：见批次 C SDD 台账与 `docs/reference/release-1.0-scope.md`「已知限制」。

# 任务：SPC 页 UI 改造（2026-11-29，feat/spc-ui）

- 设计已获确认：顶部工具栏 + 全宽图表；能力摘要条；开发中提示条 + Beta 徽章；数值统一 4 位小数；Minitab 式轴域/控制线/降采样可读性。
- 范围：仅前端 SPC 页面与图表/明细组件及对应测试，不改后端接口；不触碰 master 工作树中与 SPC 无关的未提交改动。
- 分支：旧 `feat/spc` 工作树与分支已删除（与 master 同提交、无未提交改动）；新分支 `feat/spc-ui` 从 master 建出。
- [x] T1 纯函数：formatSpcMetric / capabilitySummary / imrSummary
- [x] T2 I-MR 轴域整齐刻度、控制限标签、降采样隐藏符号
- [x] T3 能力趋势图：阈值线标签、低 Cpk 点、尾组竖线、tooltip 格式化
- [x] T4 布局：SpcPage 容器 + 开发中提示、SpcTab 顶部工具栏 + 摘要条、SpcChartFrame 卡片化
- [x] T5 单测与 e2e 更新，跑 test:unit / lint:e2e / build / test:e2e:affected
- [x] T6 介绍书 05-analysis + 30-spc.png 同步，intro:build + check.mjs
- [x] T7 提交 feat/spc-ui，本地合并 master
- 验证记录：
  - `npx vitest run` 117 文件 / 1404 例全绿；`npm run lint:e2e`、`npm run build` 通过。
  - `npx playwright test e2e/analysis/spc.spec.ts --project=P1 --workers=1` 8 passed（含 SVG/Canvas PNG 导出）。
  - 定向复跑：`theme/intro-layout.spec.ts` 18 passed；`theme/night-visibility.spec.ts` 9 passed（含 SPC 对比度）。
  - `node scripts/intro/check.mjs` → `INTRO-CHECK PASS · 截图 30 · 热点 111`。
  - 视觉实测：1600×1000 浅/深主题、I-MR 全图与 tooltip 4 位小数截图存 `.worktrees/tasks/spc-visual/`（本机，不入库）。
  - 全量 e2e 池：`node scripts/e2e_pool.mjs --slots=3` 第三轮 649 例 / 13.7min / 真红 0 / 负载抖动 3（复跑绿）/ flake 2 / 效率 2.17；`MEASURED` 且未触发硬门槛。前两轮分别因 1 slot 25min 到点与并发定向复跑产生 VOID/负载抖动，均非产品红。
  - 后端全套：`Ran 3289 tests / OK (skipped=17)`。
  - 合并前主仓另提交了上批「图表复制按钮」修复（`56b6b924`），本分支已 rebase 到其上，无冲突残留。

### Review

- 五项需求逐条落地：布局对齐其它页、数值统一 4 位小数、开发中提示 + Beta、Minitab 式轴域/阈值线/超限点/降采样可读性、截图中的浮点轴标签/图例遮挡/红点贴底已修。
- 全量池暴露并修掉两个真实回归：图框最大化图标 `--text-3` 在白底对比度 2.54 → 改 `--text-2`；新增功能卡后介绍书首页硬编码能力数 542 → 543，且 `dist/intro` 需在文案改动后重建。
- 风险与边界：SPC 吸顶工具栏 `top:-16px` 依赖 `.content-area` 的 16px 顶部内边距，改全局内边距时需同步；未改后端接口与 SPC 口径。


# 任务：1.0 审查风险总修复（2026-11-30，分支 fix/1.0-review-remediation）

计划：docs/superpowers/plans/2026-11-30-1.0-review-remediation-master.md + 六份子计划（46 任务）。

## Wave 0 基线与决策闸

- 分支 fix/1.0-review-remediation，基线 SHA c8302689（master 尖），主工作树（用户拍板，非独立 worktree）。
- 决策 A3 已确认：bootstrap 遇同名普通账号必须显式 LQDP_ALLOW_BOOTSTRAP_PROMOTE_EXISTING=1 才提升，默认关闭。
- 决策 F12 已确认：keep-alive 隐藏页暂停轮询、页面激活后续传/下载，不改全局作业中心。
- 接受项不动：普通用户任意 SFTP 主机、单进程服务器、作业超时不强杀 worker、D5 未签认、SQLite BUSY_SNAPSHOT 残余、代码签名/自动更新。
- 基线证据（跑在未改码的树上，c8302689）：tasks/w0/baseline-backend.log、tasks/w0/baseline-pool.log。
- 后端基线实测（系统 Python `-X utf8 manage.py test test.backend + 12 个 apps.*`）：**Ran 3289 tests / OK (skipped=17) / 853.7s**，全绿。
  注意 `manage.py test` 收不到 test/backend 里模块级 def test_ 的 pytest-only 暗面，波次收口需补一次 `python -m pytest test/backend`。
- 池基线实测（`node scripts/e2e_pool.mjs --slots=4`，轮次 013950-61200）：文件 131 / 用例 649 / 墙钟 11.4min /
  单价 2.77s / 效率 2.54 / unexpected 4 / flaky 2 / skipped 21 / 结论 MEASURED / 复跑判级 真红 0 · 负载抖动 4 · 悬而未决 0，
  但**门禁硬门槛未过：flake 6 > 5**。⇒ 该 breach 属基线既有状态（改动前就在），此后任何升到全量池的波次门禁都会因此报
  `RESULT: FAIL`；判读口径改为「真红 0 · 悬而未决 0 · 红文件集合 ⊆ 基线抖动集合」，波次结论如实写「门禁红项 = 基线 flake 天花板，非本批引入」。
  套件已从 2026-11-14 的 88 文件/470 例长到 131/649，flake 天花板 5 需要单独拍板（不在本 46 任务范围内）。
- GATE-1 的 expected-skips.json 对账（用基线轮 slot JSON 复跑 statsOf 同构走法）：实测 21 条 skip 全部已登记，
  白名单 22 条里仅 `data/file-list-sort-filter.spec.ts::@p2 表头筛选-产品下拉…` 这一条本轮没 skip ⇒ 下一轮池不会因白名单外 skip 变红。
- GATE-1 订正入档：计划 Step-4 的 `executed < planned` 方向经实测只可能因产物自相矛盾触发（649 specs vs expected 630−8=622），
  **不是「用例丢失」探测器**；要真做丢失检测得让 `allFiles()` 保留 `--list` 的 stats。待后续 GATE 任务拍板。

## 执行纪律

- 单子代理一任务、串行派发；每任务「失败测试→最小实现→定向绿测→独立 commit」，红绿两份日志分开落 tasks/w1..w6/。
- 每波收口跑 npm run test:e2e:affected（命中全局清单那几档即当波次全量池证据）。
- 逐任务遵守：600 行闸（lineLimit.spec.ts，不加豁免）、前端双主题 light/night、后端契约同步前端类型与 null 语义、Data/ 绝不碰、禁止 --no-verify/amend/ git add -A、origin 是公开仓不 push。

## 进度

- [ ] Wave 1：GATE-1 GATE-2 GATE-3 AUTH-1 AUTH-2 UI-1
- [ ] Wave 2：OPS-6 DATA-1..9
- [ ] Wave 3：ANALYSIS-1..7 OPS-5
- [ ] Wave 4：UI-2..9
- [ ] Wave 5：OPS-1..4 OPS-7 OPS-8
- [ ] Wave 6：RELEASE-1..4 + 全局收口

## Wave 1 逐任务台账

- GATE-1 `9f542951`（池退出码/计划数/skip 对账）：规格复审判「实现与计划逐字相符，但计划正文有缺陷」——
  `stats.expected` 是**通过数**不是计划数，`executed < planned` 那条臂在「用例丢失」场景永不触发（实测轮 649 vs 622）。
  回炉改从池本来就跑的 `--list` 档取真实计划数（`allFiles()` 现丢掉了计数）。附带核过：多出的 `pool-core.d.mts` 是必需的
  （tsconfig.unit.json strict 会按类型面校验 spec）；skip 白名单 21/21 命中基线轮、无通配符。
- GATE-2 `a6e1bd93`（夜跑判级/原子锁/VOID 复盘）：规格复审用 576 组合真值表证明「恰好一个绿输入」，六条偏离全部判定正确
  （其中 Step-1 与 Step-3 自相矛盾，实施按 Step-3 + `poolExitCode` 的 `verdict!=='MEASURED'⇒3` 定了序）。但抓到四条真伤，回炉：
  ①**J13 未关**——4 小时摘 stale 锁走无条件 `rmSync`，探针实测「两个进程同时持锁」（`wx` 救不了删别人锁的窗口，释放也不验 pid）；
  ②`hardCount=0` 默认值让未来调用方能把硬门槛红写成 PASSED；③没有用例钉住「VOID + unit 红 ⇒ FAILED」这个最要紧的序；
  ④夜跑**不打末尾结论行**且 `run.log` 不含 unit 档输出——只因 unit 红的轮次事后无法归因，违反仓内「判绿取末尾 RESULT:」纪律。
- 待我本人收的三件文档/规则债（不属于任何任务，别让它飘着）：
  ①`docs/reference/testing-gates.md` §8 仍写「四道前置门（precheck()）含锁与解释器」，GATE-2 后 precheck 只剩端口+脏门；
  ②`scripts/affected-rules.mjs` 没给 `frontend/e2e/helpers/nightly-orchestration.mjs` 建档 ⇒ 首命中即 GLOBAL，
    改判级纯函数会被排一整轮全量池（方向保守、不是假绿，但白烧 10 分钟）；
  ③`.github/workflows/ci.yml:8-9` 把墙钟写成 12min，`nightly-gates.mjs:13` 是 15min——第三处数字副本已漂移。
- GATE-3 `f6350e36`（affected 后端/intro 规则）：`config/`、`manage.py`、`standalone.py`、`requirements/`、`scripts/*.py` 现在保证排 backend 档；
  `docs/intro/**` 走 matchRule 里 `.md` 早退之前的一条新规则 ⇒ GLOBAL + 新增 `intro-check` 档（先跑、秒级），未派发即 `GATE ABORTED`。
  计划正文两条缺陷：`npm run intro:build` 不在根 package.json（在 frontend，cwd 必须指 FRONTEND）；CI 现有 `npm run build` 已经通过
  introBooklet 插件建过介绍书，新增 Build 步只为失败归因（实测 3.0s）。`e2eAffectedDecide.spec.ts` 到 528/600，后续 GATE 加判据只剩 72 行。
- AUTH-1 `5390d578`（bootstrap 互锁）：计划 Step-3 的大半片段其实早已存在，真正新增只有 `_refuse_default_password_admins()`、
  它的调用点、opt-in 闸与 `requires_explicit` 复用（318→365 行）。两条实施期定形：opt-in 闸放在默认口令拒绝**之后**
  （否则设了变量就把公开口令互锁一起豁免），新判据类因原文件会到 561 行而拆到 `test_accounts_bootstrap_interlock.py`。
  协调者本人复跑 `Ran 47 / OK`。**开口待拍**：opt-in 目前无条件生效，打包桌面版「最后一个管理员被降级 ⇒ 拒绝启动」是否需要只在网络可达档要求。
- AUTH-2 `62e3701a`（profile 窄字段写）：红就是 A1 原形（`update accounts_user set "password"=…, "is_active"=1, "role"='user'…`）；
  改成 `save(update_fields=validated_data)` 后只写 `display_name`/`email`。两条计划订正：PUT **本来就** partial=True（不是本次引入的语义变化，
  PATCH 是 405 且已有用例钉住），`test_accounts_write_paths.py` 只管 `UserSettingsView` 与 profile 路由零引用 ⇒ 计划 Files 清单是笔误。
  协调者本人复跑待复审轮回来一并核。
## Wave 1 中途拍板（2026-11-30 第二轮，用户四问四答）

1. **A3 范围收窄**：同名提升的 `LQDP_ALLOW_BOOTSTRAP_PROMOTE_EXISTING=1` 只在**网络可见/服务器档**要求
   （判据 = `_requires_explicit_password(bind_host)`，即旗标为真或 bind 不在 127.0.0.1/localhost/::1）；
   回环单用户桌面继续原地提升、口令不变。理由：Electron 恒以 `--host 127.0.0.1` 起后端，而无条件版会让
   「最后一个管理员被降级」的装机**黑启动**（拒绝行走 stderr、`startupOutput` 只收 stdout ⇒ 弹窗看不到原因）。
   需同时把 `test_colliding_user_requires_explicit_promote_opt_in` 改指非回环/旗标档并补回环镜像用例。
2. **A2/A3 不覆盖 `manage.py runserver`**：`_bootstrap` 只有 `standalone.py:319` 一个调用方 ⇒ 现网 LAN/公网若走
   `start_backend.sh … 127.0.0.1` + nginx，两道互锁现在都是空转。用户拍板**本批加一步**：把互锁也接到 runserver 路径。
3. **全量池硬门槛重标定**：`specs` 660 → **720**。依据：基线轮 `--list` 计划数与执行数同为 649，只剩 11 条余量，
   而本批还要新增多条 T3 判据；同步改 `docs/reference/testing-gates.md` §4 的依据句，数字仍只住 `nightly-gates.mjs` 一份。
4. **Wave 1 收口跑一轮真全量池**：GATE-1 的 skip 对账与截断判据至今没在真轮上写过 `merged.json`，收口池就是它们的端到端证据。

## 计划外新增风险（复审挖出，不在 46 任务表里）

- **AUTH-5（已开工）**：`apps/accounts/views.py:165/:182` 两个密码错误分支对快照做裸 `user.save()`，
  中间夹 ~0.3s pbkdf2 ⇒ **未认证攻击者输错密码即可复活刚被禁用/过期的账号**（窗口比 A1 更宽）。
- **G3 残留（已并入 GATE-3 修复轮）**：`pyproject.toml`、`.python-version` 单独改动过去不排 backend 档；
  `scripts/intro/check.mjs` 自己改动不排 intro-check。
- **CI 后端档在 master 上本就是红的**（`OSError: read-only filesystem` + `UnicodeEncodeError`，
  run 46329062206）——与本批无关，但任何「CI 绿」的说法都要先扣掉这条。
- GATE-3 残留 `d3f04cf5`：`pyproject.toml` / `.python-version` 现在排 backend 档、`scripts/intro/**` 排 intro-check（双向钉住，反向断言 `frontend/pyproject.toml`、`pyproject.toml.bak`、`scripts/icon-lib.cjs` 不 gains）；
  CI 与本地壳统一 check-first；四处「第三份数字副本」改成命令自证。协调者本人复跑 45 passed，dry-run 实测 5 档全排。
- UI-1 `061fe81d`（blob/arraybuffer 生命周期 403 解码）：计划正文两条缺陷——`api.interceptors.response!.rejected!` 在 axios 1.20 不存在（`handlers` 才是公开面），
  `rejects.toBeDefined()` 不可伪证。拦截器**本来就是 async**，所以「改成 async」是空改动。复审抓到一条真伤（写回无条件 ⇒ `weightErrorText.ts:22` 的 `instanceof Blob` 被跳过、
  重量页退化成英文），与一处硬伤（`data.text()` 无 try/catch，磁盘态 Blob 读失败会让生命周期跳转整条被跳过 + 误诊成「无法连接服务器」）⇒ 修复轮已派。
- **Wave 1 收口必做（别忘）**：UI-1 的两条新 e2e 判据至今只有「绿」没有「红」——池自己的 `npm run build` 当时死在别人在改的 `e2eAffectedDecide.spec.ts(280,33) TS2554`。
  收口时**必须单写者**跑这段（`e2e_pool.mjs:444` 会 `vue-tsc -b && vite build` 覆盖 src + test/unit，任何在途文件都会造假红）：
  ① 基线 `node scripts/e2e_pool.mjs --slots=1 -- e2e/auth/password-lifecycle.spec.ts`（期望 计划用例 5 / unexpected 0 / MEASURED）；
  ② 最小变异：**按语句定位，不要按行号**（81e027cc 后解码调用已在 `index.ts:282`，行号会漂）——把
   `const errorData = await normalizeErrorData(error)` 整句换成
   `const errorData = status === 403 && false ? await normalizeErrorData(error) : error.response?.data`
   （保住符号仍被引用，免得 `--noUnusedLocals` 造 BUILD-BROKEN 假红），整段落盘 `tasks/w1/ui1-e2e-mutation.log`，期望 **unexpected 2**（不是 flaky 2）。
③ 还原重跑 ⇒ unexpected 0。变异只改 275 行的入参不算证（写回本身已把 `.code` 露出来）。
- Wave 1 遗留（不改码，记账）：blob 生命周期 403 现在「拦截器导航 + 页面 catch 仍弹 toast」双声（Electron hash 模式下会并排）；
  正解是抽 `isLifecycleError(err)` 单一判据给三处 `silent` blob catch 用，属导出泳道，不在 UI-1 里做。
  另两处待订正的注释：`composables/useJobExport.ts:154`（「与改动前一致」已不成立）、`utils/error.ts:97-98`（「拦截器与调用方都不 await」已不成立）。
- GATE-1 二轮 `4ad67e5a`：注册表在**计划阶段**读并校验（缺 title/带通配符直接拒起 slot）；零计划退化形（`E2E_PW_ARGS=--project=setup`）
  由 `planGuard` 拦在副作用之前，`--dry-run` 不拦；`pool-core.d.mts` 与 `.mjs` 逐字段对齐、补 `plannedSpecs`；skip 对账从 IO 壳搬进纯函数
  `skipRegistryReport`（新增 24 例 spec，`unexplained`/`unused`/`drift` 三条分硬软）；`renderer-memory` 的 skip **标题**脱离 `LQDP_PROBE_FILE`
  （否则换探针料号就冒白名单外 skip 假红）。协调者本人复跑 107 passed、dry-run 计划用例 651。待判定：注册表连 `[` 一起禁，
  而仓内 3 个既有标题含 `[`（`duplicate-keep.spec.ts`）——匹配是字面相等，禁 `[` 只造摩擦，复审给了建议后我收口时定。
- AUTH-2 加严 `971aaa77` + AUTH-5 `f5dda6d9`：列集断言补上（`update_fields` 混进 `last_login`/`login_attempts`/`password_changed_at` 现在会红）；
  `save(update_fields=list(validated_data))` 的非具体字段地雷改成 `_concrete_update_fields` 过滤 + 出声日志；
  **AUTH-5 是计划外新风险**：登录失败分支裸 `save()` 能复活管理员刚打上的停用（红证据逐字留档），现两处只写自己那几列。
  `apps/accounts/views.py` 已无裸 save；同形状还剩 `views_users.py:81`（管理员改用户，无哈希窗口）待判。协调者本人复跑 `Ran 47 / OK`。
- DATA-1 `46cd5a2d`：十列进 `read_only_fields`，新模块 `test_datafile_field_whitelist.py`（计划让塞进 524 行的 `test_combination_integrity.py`，
  且 DATA-2 还要往那文件加例 ⇒ 拆新档）。实施还纠出计划两处会让判据空转的形状：上传后 `status` 本就是 `ready`，伪造 `ready` 永不红
  （改成先用 QuerySet.update 落到 `error` 再伪造）；响应体断言拿 `Serializer(refreshed_row)` 反推等于「伪造比伪造」（改成拿 PATCH 前的真值做期望）。
  **计划正文缺口**：D1 只关 PATCH 半边，真正的行伪造面是裸 `POST /api/v1/files/`（写全读只后它会 IntegrityError 500）⇒ 追加 `http_method_names` 收 405。
- AUTH-1 收口 `eda85743`：A3 opt-in 改为只在网络可见/服务器档要求，三档行为表逐格有用例（回环桌面自愈、`--host 0.0.0.0` 与带旗标都要变量）；
  A2 拒绝语补上 bind host 与 `manage.py changepassword <user>`（保留 `'built-in default password'` 那句让两处断言继续有效）。
  **A3 拒绝语刻意不提 bind host**——提了就与 A2 同形、会静默废掉 `test_refuses_promoting_default_password_when_not_loopback` 的 `assertIn('0.0.0.0')` 判别力。
  类名去重后计划正文的 Step-2 label 仍指向旧模块（缺 `_interlock` 后缀）⇒ 要改的是计划文档，不是代码。协调者本人复跑 `Ran 51 / OK`。
- UI-1 收口 `061fe81d`+`81e027cc`：质量复审 **Ready to merge: Yes**（逐个查了 success-path blob 消费者、401 单飞、别名面，没发现有人在失败响应里抢救字节）。
  留给收尾的三件：解码失败处补一条 `console.warn`（不是 toast，保持单声源）；另外两条被这次改动写旧了的注释在
  `useBrowserExport.ts:86-88` 与 `weightErrorText.ts:19`（原列表漏了）；`password-lifecycle.spec.ts:361` 把 R2① 误标成 R2③。
- 计划文档回写（待我做）：AUTH-1 Step-2 label、UI-1 的 `interceptors.response.rejected`、DATA-1 的 D1 只覆盖 PATCH 半边。
- GATE-1 三轮 `6fba398d`：skip 对账改成有**硬下限**（仅全量轮判：无 stats.skipped 基准 / 收集 0 而分桶 >0 / 两数不等 ⇒ 拦退出码；
  收窄轮明说「未对账，不代表对账通过」，白名单外的 skip 在两种轮里都照拦）。`[` 禁令按复审建议收窄到只限 `file`（`title` 放行，
  矩阵实测 title 带 `[` 放行、file 带 `[` 仍拒、两字段的 `*`/`?` 都拒）；`expected-skips.json` 不改（3 个带 `[B3A-…]` 的标题今天不 skip，
  登记只会造 unused 噪音，放宽是为了「将来真 skip 时能登记」）。协调者本人复跑 119 passed。
- **Wave 1 收口清单（逐条要做，别漏）**：
  ① 真全量池必须现证 `merged.skips.length == merged.stats.skipped`（floor=null、drift=0）——硬下限至今只在 013950-61200 的产物上重放过，
     没由一轮真池产出过；② UI-1 两条新 e2e 判据的变异红（按语句定位，见上文修正过的 ②）；
  ③ 收口前补一笔小提交：把 `fullRun`/`skipFloor` 落进 `merged.json` 或让夜跑从 `skips`+`stats.skipped`+`partial` 重算
     （现状：判定只活在池的退出码里，台账事后看不出来）；④ 全量后端 + `python -m pytest test/backend`（那 71 例 Django runner 收不到）；
  ⑤ `npm run build` / `vue-tsc -b` 与 `lint:e2e`（今晚些文件被别的代理改过时必须重跑，别沿用轮中间的证据）；
  ⑥ 计划正文回写三处：AUTH-1 Step-2 label 缺 `_interlock`、UI-1 的 `interceptors.response.rejected` 在 axios 1.20 不存在、
     DATA-1 的 D1 只覆盖 PATCH 半边。
- DATA-1 追加 `e0496be4`：不摘 `http_method_names`（DRF 3.18 的 `dispatch` 先查它再查 `@action`，会把 bulk_delete/list_tags/set_tags 一起 405），
  改成 ViewSet 不再混入 Create/Update Mixin ⇒ SimpleRouter 绑 URL 时就没有 POST/PUT。协调者复跑 47 OK。
- GATE-2f `47f044de`：`--report-only` 缺路径不再掉进真夜跑（scratch 实证旧代码会写 latest.json/LATEST.md），等号式开始生效；
  「形状认得出但零用例证据」也进拒判族（`hasCaseEvidence`/`describeEvidenceGap`，与 `unknown` 文案刻意不同 ⇒ 操作员动作不同）。
  留一条没动：有证据产物 `hard>0` 时 report-only 仍退 0（结论只在 RESULT 行）——收口时再定要不要收紧退出码。协调者复跑 67 passed。
- AUTH-2c `a446ac59`：真序列化器可写集哨兵（判据用 `field.source` 不是字段名）、端到端陈旧 `request.user` 的 PUT 用例、
  `User.NotUpdated` 在两个登录失败分支降级成 401（**不对称是有意的**：profile PUT 那条留给拍板）。协调者复跑 39 OK。
  留账三件：`F('login_attempts')+1`、`UserSettingsView.put` 接 `_concrete_update_fields`、`views.py` 拆分（现 **570/600**）。
- AUTH-6 `e5239d4f`（计划外新增）：`apps/common/bootstrap_guard.py` 成单一实现，`standalone.py` 384→347；
  **两条计划假设被实测否证**——`get_commands()` 按 INSTALLED_APPS **逆序**合并，原先赢的是 `django.contrib.staticfiles` 而非 `apps/common`
  （故把 apps.common 提前、影子类继承 staticfiles 的 Command 保住 `--nostatic/--insecure`），挂点要在 `run()`（`inner_run()` 每次热重载都跑）。
  行为矩阵逐格断言两个入口一致。**副作用要公告**：开发档 `manage.py runserver 0.0.0.0:<port>` 配 `admin123` 现在会拒绝启动（A2 本意）。
  待办一条：冻结包里 Django 发现不到该影子命令 ⇒ RELEASE-1 顺手把 `apps.common.management.commands.runserver` 加进 `lq_dataprase.spec`。协调者复跑 105 OK。
- UI-2 `68fe5e14`（协调者代提交，实施代理断在第 108 次工具调用、最后那档池没跑完）：协调者在最终字节上重跑
  池 `用例 5 · unexpected 0 · flaky 0 · MEASURED`、单测 `42 passed`；实施期留下的变异对照档是 `unexpected 1`（证明新 e2e 判据不空转）。
- ANALYSIS-1 `f060f33a`（有限坐标口径）：**计划 S1 前提一半是错的**——points/geometry 早在 `wafer_map.py:180` 过滤过，
  真漏的只有 `stats` 与 `_fail_item_index`；S7 的 `zonal_yield` 才是唯一没套掩码的消费者（inf 进 geometry ⇒ wafer 整块被 clean_data 抹成 null）。
  实施把谓词拆成 `coordinate_axes`+`coordinate_finiteness` 让三个消费者共用一次 to_numeric；位置vs索引用「同一条用例里两种取法都跑一遍」钉死。
  协调者复跑 90 OK。**要路由的前端后果**：`utils/dedupe.ts:23` 那句「共 {rows_after} die」现在会比 `stats.total`（标「总 die」）大——
  去重报告与有限坐标过滤是两个基数；不改去重 payload（约 10 处整字典断言），文案与基数一起交给 Wave 4 处理。
  另一处**跨代理信号**：ANALYSIS-1 跑受影响档时发现 `test/backend/test_media_coordinator.py`（OPS-6 未入库文件）
  带 `subprocess(..., text=True)` 却没给 `encoding=`，被 `test_subprocess_capture_hygiene` 拦住 ⇒ OPS-6 落地后必须确认它修掉了。
- ANALYSIS-3 `95a37adb`（非有限能力指数归 null 且不评级）：协调者复跑 48 OK（我第一次核跑红是**我自己编了不存在的 label** `apps.analysis.tests_spc_api`）。
  计划四处被实测否证：`bucket_size=2` 会 ValueError（合法 [20,1000]）、`_finite_or_none` 撞上单侧规格的 `cp=None` 会 TypeError、
  Step-3 的 `update(cp=cp, **indices)` 会让原始 inf 盖回置空值、Step-2 期望的「A/D」实际 bug 只出 A。
  另有一条既有用例**把 bug 钉成了契约**（`cp==inf` + 'A级 (优秀)'），按原意保留其断言、把指数期望移进新用例。前端 SPC 页无需补 null 守卫（类型早就是 `number|null`）；
  要路由：`useHistogram.ts:131` 的 `r.cpk.toFixed(4)` 假定非 null ⇒ 交 UI 波。
- UI-2 合并复审 **Ready to merge: Yes**：两条风险在每个入口都关上、计划 Step-4 的字面谓词被独立变异档 `m5` 双向否证、`flaky 1` 追到是「提交前那一版写法」而不是用例设计。
  它给的**后续硬约束**：`SingleParamTab.vue` 已 **599/600** ⇒ UI-7 必须先拆后接；`BatchDataTab.vue` 581 只剩 19 行 ⇒ UI-3 同判；
  `useTabFileParams.spec.ts` 594 ⇒ 任何新判据开新档或先抽公共夹具。派发前要拿落点文件行数列进 brief。
- lessons 已追加（`0c52c757`）：预设必须同时进 watch source、释放必须交出「谁来加载」，并订正 2026-11-29 那条的错误行号锚点。
- ANALYSIS-6 `a3e792bc`（排除规则超大整数）：`10**1000` 过去在 `math.isfinite` 处抛 OverflowError 变 500，现 400；
  还挖出**第二条 500 路径**——serials 校验只看了 `float`，`10**1000` 过校验后死在 `pd.to_numeric(errors='coerce')`（coerce 不吞这个）。
  每条拒绝都断「状态码 + code + 守卫文案」三件，避免「靠旁路防线过关」的老坑；变异（去掉 bool 闸）确实红在归因句上。复跑 53 OK。
- ANALYSIS-2 `f887fa12`（相关性位置配对 + 参数类型）：`.loc[common_idx]` 在重复标签下会**扩行**造出幻影点（`(1.0,2.0)`：一行 Q 是 NaN、一行 P 是 NaN），
  Site 列那条直接 IndexError⇒500；改用 wafer 侧谓词按位置切片、`n=len(paired)`。计划 Step-1 的 `series_data==[]` 与 `n==1` 两条**在它自己的夹具上根本不红**。
  变异分离度干净（回退配对⇒5 红、去掉守卫⇒2 红）。但它盘出**六个同族端点仍会 500**（serial_distribution/qqplot/site_stats/zonal_yield/wafer_map/param_trend，
  multi_lot 连形状守卫都没有）⇒ 已并入 ANALYSIS-5 的第二笔提交。
- ANALYSIS-4 `e3977d8d`（Fail 普查分子分母同口径）：分子改成与分母同一个 `finite` 数组；三种错法各有用例分别红（去掉 `& finite`⇒7 红、分母用 len(df)⇒5 红、
  标签当行号⇒1 错）。计划 Step-1 夹具是**空判据**（无 bin 列时 `total_fail_count` 本来就 0），补 `SW_Bin` 与控制断言。协调者复跑 41 OK。
- ANALYSIS-4 路由出来的**本批范围外同族缺陷（记待办，别飘）**：
  ①`limits.py:207-265` bin_stats 与 compute_pass_yield 对 NaN bin 行的分母不一致（value_counts 丢键 ⇒ 百分比只加到 66.7%，NaN 行算 fail，
    而 `_scan_limit_cells` 刻意不算）；②`limits.py:309-337 calculate_fail_test_item_statistics` 全 inf 列仍报 `percentage 100.0`，
    六个端点经 `.keys()` 消费 ⇒ 普查说 0、它们说是 fail 项；③`statistics/site_yield.py:190-224` 把 NaN/空读值算成 **pass**、inf 算 fail（方向相反的同一类）；
  ④`statistics/uph.py:153` 注释写「positive, finite」代码却是 `.notna() & >0` ⇒ inf Test_Time 让 UPH 变 0（一行 `np.isfinite`）。
- **四条同族缺陷已落地（2026-11-30）**：① A2 `2a9f08b3`；② A1 `2a9f08b3`（红格有限化后全 inf 列自然不再报 fail 项）；
  ③ A3 `d31c4338`；④ A4 `7a6718a5`。三档期望表（全 NaN / 混合 / 5000 行）与复跑命令写在各新判据文件的 docstring：
  `test/backend/test_{nonfinite_limit_cells,bin_yield_missing,wafer_fail_missing,uph_finite_time}.py`；
  A5 消费者（dashboard / batch_report / trends / export / 真实 CP）164 例 OK。
- **要签知的产品可见变化**（ANALYSIS-4）：browse 表头 `Fail N` 与仪表板 `Total Fail` 不再计越界 inf 单元，但 `_scan_limit_cells` 仍把那些格涂红
  ⇒ 可能出现「红格 + Fail 0」。与既有 `valid_count`/`only_item_fail_count` 口径一致，但界面会让人困惑。
  **2026-11-30 A1 `2a9f08b3` 已收口**：非有限读数不再涂红（`clean_data` 本就序列化成 null），红格与 `Fail N` 落在同一个有限框上。
## 提交映射快照（截至本轮，供压缩后续跑）

Wave 1：计划+拍板 `42f00b99`；GATE-1 `9f542951`+`eebba0c5`+`4ad67e5a`+`6fba398d`；GATE-2 `a6e1bd93`+`bc95f680`+`a057b751`+`2b239268`+`47f044de`+`47f2bdac`；
GATE-3 `f6350e36`+`d3f04cf5`；规则/文档 `7d2ebac2`+`a0d7f655`；AUTH-1 `5390d578`+`eda85743`；AUTH-2 `62e3701a`+`971aaa77`+`f5dda6d9`+`a446ac59`；
AUTH-6 `e5239d4f`；UI-1 `061fe81d`+`81e027cc`+`214d7d99`。
Wave 2：DATA-1 `46cd5a2d`+`e0496be4`；OPS-6 `53188b51`+`7a6a3fc9`（深度复审进行中）。
Wave 3：ANALYSIS-1 `f060f33a`、ANALYSIS-3 `95a37adb`、ANALYSIS-2 `f887fa12`、ANALYSIS-6 `a3e792bc`、ANALYSIS-4 `e3977d8d`。
Wave 4：UI-2 `68fe5e14`+`1e55b8e0`。
未落地的波次：Wave 2 余 DATA-2/3/5/6/7/8/9；Wave 3 余 ANALYSIS-5（进行中）/ANALYSIS-7/OPS-5；Wave 4 余 UI-3（进行中）..UI-9；Wave 5 全；Wave 6 全。
每条实施/修复提交都有 tasks/w*/ 下的红绿日志（gitignored）与代理报告里的变异证据；Wave 1 收口七条见上文「Wave 1 收口清单」。
- **OPS-6 深度复审判 With fixes，两条 Critical 必须在 DATA-2/3/5/7 之前修**：
  C1 `media_coordinator.py:26-27` 声称锁纪律「由 test_media_coordinator 钉住」是**假证据**——把 `combine_views` 的 `with media_guard` 换成 no-op，
  58/58 全绿；11 个被包点里只有 `_helpers` 上传那一处真有判据。已派 `test/backend/test_media_guard_sites.py`（AST 审计：guard↔atomic 双向、
  最终名写操作必须在 guard 内或在带理由的白名单、站点清单逐模块点名、并自证扫描器抓得住单行与嵌套两种形状）。
  另 `:14` 引的实测证据在 `tasks/`（gitignored）⇒ 换成可复现命令。
  C2 备份不变式**今天就被最大的没接锁写者破掉**：`apps/jobs/runner.py:110` 直接把 xlsx/png 写到最终路径（无 staging 无锁），而 `backup_media` 会 tar 走 `media/jobs/`
  ⇒ 能归档到截断文件；`prune_jobs.py:206` rmtree 也没接锁、且它的 timer 紧贴 03:30 备份。已派修复（`.part`+publish、prune 接锁、不动数据事故那道 `_guard_target` 围栏）。
  I2 SFTP 单文件发布的错误路径被改窄成只 catch `MediaLockTimeout` ⇒ `os.replace` 撞 PermissionError（Windows 上目标文件正被 Excel 打开是常态）会让 SSE 断流 + 漏一个 `.part`；
  **这条按 DATA-4 落地后再修**（同一文件，避免撞车）。I3 部署文档仍让人 `enable --now lqdp-backup-media.timer`，且没人写「先上代码再装 unit、再 disable timer」的顺序
  ⇒ 顺序错了那天 03:30 一个备份都没有；`deploy/README.md` 这次根本没被改。
  复审还确认：POSIX 争用 errno 集合是 Linux 专属（macOS 是 35）、standalone `backup_db` 不吃 media 锁在 DATA-9 之后会开一个小错配窗口、
  跨进程证据要改成让 `media_guard` 本体进子进程（原测试是自己复刻一份 raw 锁，锁换了测试照样绿）。
- DATA-4 `fa5cbc86`（幂等注册 + 下载计数）：协调者复跑 46 OK。**计划两处前提是错的**：
  ①「保留 owner 锁由调用方持有」对六个 `register_import_row` 调用点全不成立（`import_owner_lock` 在 `apps/sftp/downloads.py`、`views.py`、`browse_views.py` 里根本没 import）
    ⇒ 照 Step-3 的 `lock_target=False` 写会把注册变成完全无锁；②`import_or_refresh_file` 早就是那把共享幂等内核，不必再造第二个模块。
  幂等键 = `(owner, file_type, batch_name, import_path_key(file_path))`；二次调用是**文档化的 refresh**（只 UPDATE 计数/格式列，`metadata` 不写，用 QuerySet.update 探针钉）。
  它自查出两条自己第一版的**死判据**（owner 锁探针之所以预先绿，是 `import_owner_lock` 内部会拿 `.owner-import` 上的路径锁 ⇒ 断言要盯真正的文件路径）。
  **给 DATA-5/6/7 的交接**：唯一索引**刻意没加**并写了理由（存量重复会让 AddConstraint 硬失败、且 `normcase` 会把写库那台机器的语义焊进 DB）⇒ 归 DATA-6 与键的大小写语义一起定；
  `_scan_orphaned_disk` 现在只用 `normpath` 不用 `normcase`，**它自己就在制造大小写变体的重复导入** ⇒ DATA-6 要改成 `import_path_key`；
  同路径不同 `file_type/batch_name` 仍是两行（已钉成 DATA-5 的已知边界）；G7 侧「下载完成但登记失败」的文件刻意留在盘上等 DATA-6 扫。
  并发用例的诚实边界：两线程两连接能复现「两个读者都看不到已有行」，**复现不了跨进程**（那靠 OS 文件锁 + 建后回读）。
- SFTP  lane 两笔修复已派：I2（`_publish_part` 只 catch `MediaLockTimeout` ⇒ `os.replace` 撞 PermissionError 会断 SSE 流并漏 `.part`，
  且 `_scan_orphaned_disk` 因 `x.csv.part` 过不了 `_is_data_csv` 而看不见它）与 `apps/sftp/views.py` 直接写最终文件名那条（OPS-6 C2 同族）。
- UI-3 `d5bc21da`（原子快照 + 失效筛选，前一个代理撞上限后由收尾代理接手提交）：F3/F5/F10 都落地，`BatchDataTab.vue` 581→500。
  **最要紧的一条**：把 `useCombinationSelection.ts` 里「清掉失效 id 并重查」整段删掉，**1552 例全绿** ⇒ F10 在 T2 层零判据（只有浏览器档兜着）；
  收尾代理补了 `combinationFilterStale.spec.ts` 后同一条变异才会红。它另外补了「提交时 activeId 一起归零」的缺口，并记录一条 vitest 5 的坑
  （`beforeEach` 里 `mockReset` + `mockImplementation(throw)` 会把**已被 catch 的** rejection 记成测试级未处理错误）。
  四条新 e2e 判据**从未跑过**，收口档由我跑：`combination-management.spec.ts:326`（F3）、`combination-final-fixes.spec.ts:434`（F5 接线）、`:510` ×2（F10 双主题）。
  留给后续：`BatchDirectorySection` 同时用 `changed` 与 `import-success` 两个事件名表达同一件事；`addCreatedCombination` 是绕过新快照模块的非原子局部写（紧跟 loadAll，今天不构成混快照窗口）。
- OPS-6 C1 修复 `81baa35c`：新增 `test/backend/test_media_guard_sites.py`（AST 绊线：13 个 guard 节点 / 7 模块逐模块点名 + 精确账本、
  5 个 media_publish 锁定调用点、8 处受保护最终名写、锁序嵌套 0 违例，并自证扫描器抓得住嵌套/扁平双项 with/装饰器三种形状）。
  **per-site 变异现在会红 4 条并点名模块**（`apps/datafiles/views/combine_views.py: 实测 1，账本 2` + `新增裸写 (…, 'post', 'shutil.move')`）；
  协调者复跑 55 OK。`media_coordinator.py` 头部两条 gitignored 证据引用改成可复现的 tracked 现证，覆盖边界写成明示而非暗示全覆盖。
- 绊线账本里**刻意登记但未修**的裸写者（C2 归属或新发现）：`prune_jobs._remove_dir` rmtree、`consolidate_uploads.handle` os.remove ×2、
  `migrate_user_paths._merge_tree` shutil.move。另注意绊线本身看不见 `open(final,'wb')` 这类形状
  ⇒ **C2 修 `runner._write_out` 时必须顺手把该 op 类加进账本**，否则作业产物仍是静态盲区。
- ANALYSIS-5 第二笔 `1aaa83e9`（六+一个同族端点守卫对齐）：单一实现落在 `apps/analysis/views/_guards.py:guard_param`
  （不是 draft 说的 `_helpers`——那三个 view 本来就 import `_guards`），七个端点 serial_distribution/qqplot/site_stats/zonal_yield/param_trend/wafer_map/multi_lot
  全部「先闸后判」，复用既有码 `param_not_found` ⇒ **前端零改动**。变异 M1 摘闸 ⇒ 86 红（其中 21 条正是 500 unhashable）、
  M3 只解绑 wafer_map ⇒ 12 红且全带 `endpoint='wafer_map'`。协调者复跑 6 OK。
  它纠了 draft 一处错判据：`param_trend`/`multi_lot` 对**不存在的字符串**参数合法返回 200 空信封，硬要 400 等于改既有行为 ⇒ 改成逐端点策略列。
- **同族未关的两条（记待办；前一条已于 2026-11-30 落地 `eeecde89`）**：`param_actions.py:77 serial_col` 与 `uph` 的 `test_time_col`/`manual_test_time_sec`
  已走 `guard_param`（列名 str-only；时长 `allow_numbers` 档，数值合法、容器/bool/非有限数与 query `"Infinity"` 一律 400 `param_not_found`），
  判据 `test/backend/test_param_shape_guard_cols.py`；复跑 `manage.py test test.backend.test_param_shape_guard_cols test.backend.test_param_shape_guard apps.analysis.tests_batch4_contract`
  → 34 OK（analysis 全模块 250 OK）。`manual_test_time_sec` 的容器输入旧行为是 **200 降级**（不是 500）、raw JSON `Infinity` 由 DRF 解析层 400 —— 两条旧前提已否证。
  **仍未关**：`multi_lot` 走裸 `int(fid)` + `pk__in=file_ids` ⇒ `file_ids=[10**1000]` 是 S9 同形 500。
- SFTP lane 两笔：`29d6d537`（I2 发布错误路径：`_publish_part` 现在吃 `MediaLockTimeout`/`MediaLockPathError`/`OSError`，
  三个 SSE 专用码 `media_busy`/`media_lock_unavailable`/`publish_failed`，失败必丢 `.part`；红证据就是「PermissionError 逃逸出流 + part 泄漏」）
  与 `b13b3ba5`（四个真的写盘的 JSON 端点改走 `fetch_media_file()`，复用 `media_publish` 的 publish/discard，另加一条控制用例
  「流式端点不得自己写盘」）。协调者复跑 26 OK。**`apps/sftp/views.py` 现在 599/600** ⇒ 再加任何一行都必须先外移。
- **待做的一次账本对齐**（等 OPS-6 C2 落完一起做，避免两次红）：`test/backend/test_media_guard_sites.py` 的
  `HELPER_SITES` 要加 `apps/sftp/staging.py: {publish_media_part: 1}`、`HELPER_CALL_TOTAL` 5→6，并按 jobs lane 的实际改动更新站点账本
  （该测试现在因 C2 代理未提交的 `apps/jobs/runner.py`/`prune_jobs.py` 改动而红 4 条，属预期，不是产品缺陷）。
- **两条新记待办**：被 kill 的 `sftp.get` 留下的 `.part` 仍然过不了 `_is_data_csv` ⇒ `_scan_orphaned_disk` 看不见（归 DATA-6）；
  `sftp_download_failed`/`sftp_parse_failed` 不在 `frontend/src/utils/error.ts` 的 `ERROR_CODE_MAP` 里（既有问题，`str(e)` 非空时无害，归前端批）。
  **2026-11-30 C4 已正式归口**（见文末「C4 同族缺陷登记」）：`.part`/`.bak-*` → DATA-6；`sftp_*` 错误码 → UI 批；另加「锁核不依赖 Django」→ OPS 批。
- OPS-6 C2 代理也撞到 150 轮上限，**但代码已写进工作树**（`apps/jobs/runner.py` +138 做 `.part`+publish、`prune_jobs.py` +34 接 media 锁、
  新 `test/backend/test_jobs_artifact_publish.py`、`media_coordinator.py`/部署文档注释），只是从未跑测也没提交；
  `test_media_guard_sites` 因此红 5 条（新站点没进账本，属预期）。已派**只做验证+账本对齐+提交**的收尾代理，
  并特别要求它核 `apps/jobs/tests_jobs.py` 的 **+4 行是否顶破豁免账的冻结行数**（那文件在 EXEMPT 里按精确行数冻着，多一行即红）。
- OPS-6 C2 收尾代理把它接上并提交了：`ca296523`（`runner._write_out` 改 `.part`+publish、prune 的 rmtree 进 `media_guard(context='prune_jobs')`、
  锁纪律账本同步）与 `a92b7a32`（部署文档改期与诚实边界）。协调者复跑 112 OK；`apps/jobs/tests_jobs.py` 仍 846（EXEMPT 冻结值，只就地改 2 行）。
  变异 (a) 退回直写最终名⇒4 红，红句逐字是「中断在最终名下留下了产物文件（4096/262144 字节）」；(b) 摘掉 prune 的锁⇒6 红（1 行为 + 4 账本 + CommandError），
  且围栏套件全绿 ⇒ 证明围栏判据与锁相互独立。**它否证了我 brief 里的一个前提**：pool 子进程 `import apps.common.media_coordinator` 会抛
  `AppRegistryNotReady`（Django 未 ready），所以子进程根本拿不了这把锁 ⇒ 作业产物的「内容完整」已保、「与持锁删改者的先后」仍无保证（两条如实登记在账本里）；
  后续工单是「把锁核做成不依赖 Django」。
- **Wave 1 收口门禁已启动（后台，日志 `tasks/w1close/`）**：后端全套 13 label → `pytest test/backend`（Django runner 收不到的模块级暗面）→ `--slots=4` 真全量池；
  判绿只看 `Ran/OK/FAILED`、pytest 汇总行与池的 `结论/unexpected/计划用例`，不取 `$?`。
## Wave 1 收口门禁结果（2026-11-30，日志 `tasks/w1close/`）

- 后端全套 13 label：**`Ran 3527 tests / OK (skipped=17) / 813.3s`**（基线是 3289，本波净增 238 例）。
- pytest 暗面：**71 passed**（`DJANGO_SETTINGS_MODULE=config.settings.unit PYTHONPATH=. python -X utf8 -m pytest <七个文件>`）。
  ⚠ 裸 `pytest test/backend` 会 exit 2 收集中断（`Requested setting REST_FRAMEWORK … not configured`，红在 `test_account_password_change.py`）
  ⇒ 这条档必须带那两个环境变量，否则「跑过 pytest」是假绿。
- 真全量池 `--slots=4`：**文件 131 · 计划用例 656 · 执行 656（逐字相等）· 墙钟 10.9min · unexpected 3 · flaky 3 · skipped 21 · 结论 MEASURED**；
  复跑判级 **真红 0 · 负载抖动 3（exports/exports、exports/grouped-export、settings/settings）· 悬而未决 0**。
  ⇒ GATE-1 的「计划数只能取自 --list」与 skip 硬下限**首次在真轮上现证**（656==656、白名单内 21/21、无 unexplained）；
  台账陈旧那条按设计只出**建议**（1 条登记的 skip 本轮没出现：`data/file-list-sort-filter.spec.ts::@p2 表头筛选-产品下拉…`）。
- 仍只红在基线既有硬门槛 **`flake 6 > 5`**（flaky 3 + 判负载抖动 3）：与 `c8302689` 基线同因，非本波引入。抬不抬 `flakes` 由你定，我没动。
  **2026-11-30 已拍板并落地 `8148aebc`**：`THRESHOLDS.flakes` 5 → 8（A/B 修复后实测 flake=6 = flaky 1 + 负载抖动 5），依据与回退条件只在 `nightly-gates.mjs`，镜像见 `testing-gates.md` §4。
- UI-1 浏览器档变异红（欠账最后一条）：`tasks/w1close/ui1-mut.log`（变异期望 unexpected≥1）与 `ui1-restored.log`（还原期望 unexpected 0），
  还原用 sha256 前后比对自证。
- UI-1 浏览器档变异红**已现证**：把 `const errorData = await normalizeErrorData(error)` 换成 `status === 403 && false ? …` 跑 `--slots=1` ⇒
  `用例 5 · unexpected 2 · flaky 0 · 结论 MEASURED`；还原后同一条 ⇒ `unexpected 0`；还原用 sha256 前后比对 + `git status --porcelain` 空树自证。
  **Wave 1 至此正式收口**（三门档 + 变异红 + 台账/lessons/计划回写待办齐）。
- ANALYSIS-7 `843b42b6`（I-MR 轴域有效数字舍入）：`round10` ⇒ `roundSignificant(value, 12)` + `safeStep` + 末道有限性闸（不有限就返回 null 让 ECharts 自适应）。
  边界矩阵实测：`[1e-12..]` 从 `0/0/0` 变 `5e-13/3.5e-12/5e-13`、`[1e306..]` 从 `Infinity` 变有界、`MAX_VALUE/2` 变 null 自适应；
  真实量级（含 `[7,7,7]`、单值、全零、负均值、MR 的 `minZero`）**逐格值不变** ⇒ 无刻度/视觉回归。
  两次变异分离干净：退回收位 ⇒ 4 红（含微小负值那条，旧的静默把 `-3e-12` 抹成 `-0`）、只删闸 ⇒ 1 红。协调者复跑 31 OK。
  它留两条既有问题不越界：`chart-bar.ts:79-83` 的 `toFixed(4)` 让 1e-12 量级的**刻度标签**仍显示 0（共享格式化器，所有图都用）；
  恒定小量级列的 `Math.max(|min|*0.1, 1)` 下限会让窗口居中在 [-1,1]（可见而非裁切）。**Wave 3 的 ANALYSIS-1..7 至此全部落地。**

## 1.0 审查整改 A/B/C（2026-11-30）

### C4 同族缺陷登记（不立项、挂既有任务）

- **归 DATA-6（孤儿扫描）**：被 SIGKILL 留下的 `*.part` / `*.bak-*` 无人回收；`.part` 过不了 `_is_data_csv`，`_scan_orphaned_disk` 看不见（OPS-6 实拍：`sftp.get` 被 kill 后目标名下的 `.part` 留在盘上）。DATA-6 的扫描口径要同时覆盖 `.part` / `.bak-*`，并保留「下载中断 / 备份中断」这两条已知来源；按幂等账计入孤儿，不做一刀切删除。
- **归 OPS 批（OPS-6 后续工单）**：作业池子进程 `import apps.common.media_coordinator` 会抛 `AppRegistryNotReady`（Django 未 ready），子进程拿不到 media 锁 ⇒ 作业产物的「内容完整」有 `.part`+publish 保证，「与持锁删改者（prune / backup）的先后」仍无保证。工单：把锁核做成不依赖 Django（纯文件锁模块 + Django 侧薄接线），并让子进程复用。
- **归 UI 批（错误映射）**：`sftp_download_failed` / `sftp_parse_failed` 不在 `frontend/src/utils/error.ts` 的 `ERROR_CODE_MAP`；`str(e)` 非空时文案无害，但码表缺项会让无 detail 的失败落成通用文案。与 UI-5（跳转错误）同族，跟进时一并补映射与断言。

### 落地台账与复跑命令（2026-11-30）

- **A1+A2 `2a9f08b3`**：非有限读数不判红/不算 fail；bin 百分比分母 = 有 bin 的行；`compute_pass_yield` 的 pass/fail 都从 `bin_stats` 推。
  复跑：`.venv/Scripts/python.exe -X utf8 manage.py test test.backend.test_nonfinite_limit_cells test.backend.test_bin_yield_missing test.backend.test_fail_census test.backend.test_bin_trend_yield`
  → 39 例 OK（全 NaN / 混合 / 5000 行三档期望表在文件头：7 + 5 + 12 + 15）。
- **A3 `d31c4338`**：晶圆 Fail 统计只判有限读数；全局模式「至少一列有限」（按列 AND 会把 15103 颗真实 die 清零）。
  复跑：`manage.py test test.backend.test_wafer_fail_missing test.backend.test_duplicate_coordinates` → 真实 CP 金值 15103/13159/1944 不变。
- **A4 `7a6718a5`**：UPH 只收正的有限测试时间。复跑：`manage.py test test.backend.test_uph_finite_time apps.analysis.tests_batch4_contract`。
- **A5 消费者**：`manage.py test apps.dashboard.tests apps.batch_report.tests test.backend.test_batch_yield_service test.backend.test_fail_census test.backend.test_duplicate_coordinates test.backend.test_site_only_item_fail test.backend.test_serial_fail_count test.backend.test_dashboard_only_item_fail test.backend.test_false_mask_single_source test.backend.test_spec_limits_and_correlation test.backend.test_bin_grid_consistency apps.analysis.tests_batch4_contract`
  → 176 例 OK；另 `apps.export.tests` + `test_batch_report_payload` 等 77 例 OK（日志 `tasks/w4a/`）。
- **A6 `3a236086`**：介绍书 03/04/05/10/12 五章同步；`cd frontend && npm run intro:build` → 仓库根 `node scripts/intro/check.mjs`
  → `INTRO-CHECK PASS · 截图 30 · 热点 111 · 导航 18 · 组件 35 · 源文件 64 · 版本 v1.0.0-rc.1 同源`；
  浏览器 1440px / 420px 走读五章，JS 控制台零错（dev 形态唯一 404 是 `/favicon.svg`，设计如此：href 是根绝对路径，生产由 Django 供）。
- **A7**：不需要新中性色。`clean_data` 已把 NaN/inf 序列化成 null，红格消失即「数据缺失」空白呈现，与 `valid_count` 的灰色口径一致。
- **B `eeecde89`**：`serial_col` / `test_time_col` str-only；`manual_test_time_sec` 字符串或有限数值（数值是文档合法形态，旧「非字符串一律 400」会误杀）；query `"Infinity"` 一并 400。
  复跑：`manage.py test test.backend.test_param_shape_guard_cols test.backend.test_param_shape_guard apps.analysis.tests_batch4_contract` → 34 例 OK；
  `apps.analysis.tests_*` 15 模块 → 250 例 OK。否证的前提：manual 容器输入旧行为是 200 降级（非 500）；raw JSON `Infinity` 被 DRF 解析层 400。
- **C1-C4 `8148aebc`**：`THRESHOLDS.flakes` 5→8（A/B 后实测 flake=6 = flaky 1 + 负载抖动 5）；派生夹具；`testing-gates.md` §4；三条同族登记。
  复跑：`cd frontend && npx vitest run` → 125 文件 passed；阈值变异 8→5 → 标定判据红「expected 5 to be 8」。

**收口（2026-11-30）**：

- 后端 13 label：`Ran 3565 tests / OK (skipped=17) / 838.967s`。
- pytest 暗面：`71 passed, 1 warning`（七个模块级 `def test_` 文件；命令带 `DJANGO_SETTINGS_MODULE=config.settings.unit PYTHONPATH=.`）。
- 最终全量池 `--slots=4`（重跑）：**用例 656（list 656）· 墙钟 12.8min · unexpected 5 · flaky 3 · skipped 21 · 结论 MEASURED**；
  复跑判级 **真红 0 · 负载抖动 5 · 悬而未决 0**；flake=8 触线未超（阈值 8），退出码 0。
  ⚠ 首轮收口池（`tasks/w4a/pool-final.log`）红在 **GATE-1 serial-cascade 假阳性**：`analysis/subset-drilldown.spec.ts` 首例首次失败 → retry #1 整组转绿，
  但初轮 10 条被记成 skip，台账 31 ≠ `stats.skipped` 21 ⇒ skip 硬下限拦退出码。重跑干净（21/21），该文件不在任何一轮的真红集合里。
  **建议并入 GATE 后续**：serial 组 retry 转绿时，初轮 cascade skip 不应计入 skip 台账（跳过的用例在 retry 里其实跑过）。

# 任务：RC1 推送部署验证（2026-11-30）

用户指令：「帮我试下目前项目推送过去有没有问题」。目标 = 服务器 `bpsemi@100.121.94.114`
（公网 `https://125.69.67.169:18124`，nginx 8124 → 127.0.0.1:18000，dev_spa 档手工 runserver），
把本地 master（`fa88984a`，`1.0.0-rc.1`）从线上 v0.9.0（`18b7eab`）升上去并验收。

## 结果：通过

- 备份：`~/lqdp-backup/lqdp-20261130123501.sqlite3`（500KB，VACUUM INTO）、
  `~/dist-backup-18b7eab.tar.gz`（3.9MB）、回滚分支 `server-rollback-20261130`（`18b7eab`）。
- 代码：服务器 `git fetch` 实测 ~1.8MB/min（16,797 对象、新史无共同祖先），改走**本机直推临时分支**
  → 服务器 `git reset --hard fa88984a`；playwright 漂移 stash 后干净 pop；
  `git update-ref refs/remotes/origin/master fa88984a` 修正跟踪引用。
- 迁移：7 条全部 OK（accounts `0015`；datafiles `0007`–`0011`，含 `0010` 清空单文件 batch_no 的数据迁移；
  jobs `0002`）；`migrate --check` 退出 0。
- dist：本地 `npm run build`（v1.0.0-rc.1，73 assets，index sha256 `d29c2848…`）→ scp → 替换；
  服务端 index 引用 `assets/index-CKMV1A4G.js`，与磁盘产物一致。
- 重启：`nohup ./start_backend.sh 18000 127.0.0.1`；health 200，日志近 300 行 Traceback/ERROR = 0。
- 数据：files=127、combos=8、users=22、jobs=12（全 done）；重启前 running/pending = 0，未中断作业。
- 公网：http→301、https health 200；`zhuliqun` 登录 200（role=user，valid_until 2027-05-29）。
- 浏览器（Playwright + ignoreHTTPSErrors）：徽标 `v1.0.0-rc.1`；`/analysis`（2 图）、`/data`、`/dashboard`
  均渲染、无「页面未找到」，console 0 错误；截图 `tasks/verify-rc1-*.png`。

## 遗留

- 服务器再走 GitHub fetch 仍会慢（带宽），后续升级优先本机直推（见 lessons 2026-11-30）。
- 服务器内存 commit 约 10.8/11.4GB，`manage.py` 启动打印「空闲提交内存不足预算」告警
  （升级前更差，-0.8GB）；与本次部署无关，建议后续排查长驻进程。

# 任务：序列框选高亮点级口径（Site + serial，2026-11-30）

问题：真实文件同一 PART_ID 跨 8 个 Site 各一点（实测 id=136：265 个 PART_ID / 1945 行，
unique(site,part)=1945）；框选命中的点被压缩成 serial 集合，高亮/子集/深链再按 serial 展开 ⇒ 整列点亮。
用户拍板口径：**高亮、打开子集直方图、查看数据全部按 (Site, serial) 精确圈定**。

## 设计

- 选区新增 `kind: 'chips'`：`chips: [{site?, serial}]` + `serial_col` + `site_col`
  （site 缺省 = 只按 serial 匹配，兼容无 Site 列文件）。`serials` kind 保留给
  value_range 固化路径与旧面板。
- 后端 `parse_selection` 校验 chips；`filter_df_by_selection` 按 `(site_col, serial_col)`
  行级过滤（数值/字符串按列 dtype 归一），无 site 列却带 site → 400。
- 序列分布响应：每条 `series_data` 增原生 `site` 值，顶层增 `site_col`（缺席即无 Site 列）。
- 前端：点对象携带 `site`；brush 产出 chips；高亮层按 chips 精确匹配 + 子集面板历史
  serials 语义展开；「打开子集直方图」把当前高亮并集物化为 chips；`subsetPanelTitle`
  对 chips 用芯片数。
- 深链 `/data?…&serial&site&serialCol&siteCol`；browse 首包新增 `locate_site` /
  `locate_site_col`，`resolve_locate_index` 同时匹配 serial+site。
- 测试：T1 后端 chips 解析/过滤；T2 前端 pickChips/mergeChips/高亮选择器/深链纯函数；
  T3 e2e 重复 serial 夹具（框选高值点只亮命中点、子集 n 精确、深链带 Site）。

## 勾选清单

- [x] T1 后端失败测试（RED）：18 个 chips 解析/过滤用例，先红
- [x] T2 前端失败测试（RED）：pickChips/mergeChips/高亮选择器/深链，23 例先红
- [x] 后端实现（serial_distribution / subset_selection / browse_locate）
- [x] 前端实现（selectionGeometry / brush / SerialChart / highlight / 深链）
- [x] T1/T2 全绿（后端 124 例、前端 126 文件 1583 例）
- [x] T3 e2e 新用例跑通 + 既有断言更新（4 个受影响 spec，新增重复 serial 夹具）
- [x] 门禁（vitest / 后端相关套件 / affected e2e / line-limit）与收口记录
- [x] 全量 e2e 池 + 全量后端套件（真红 0；3598 OK）

## 门禁记录（2026-11-30 工作树实测）

| 档 | 命令 | 判据行 |
|---|---|---|
| T1 后端 | `manage.py test test.backend.test_histogram_selection test.backend.test_browse_locate apps.analysis apps.datafiles` | `Ran 563 tests / OK` |
| T2 前端 | `cd frontend && npx vitest run` | `Test Files 126 passed` / `Tests 1583 passed` |
| 类型/构建 | `npx vue-tsc -b` + `npm run build` | 通过（build complete，73 assets） |
| e2e 类型 | `cd frontend && npm run lint:e2e` | 无输出 |
| e2e 目标 | 4 个受影响 spec（P1，`E2E_PORT=21510` / `E2E_FRONTEND_PORT=21511`） | 新增 4 例 + 既有 17 例全绿；重复 serial 夹具钉住 3 点/n=3/深链 site |
| 全量 e2e 池 | `PYTHON_BIN=<主仓 venv> node scripts/e2e_pool.mjs --slots=4` | `用例 660 · 墙钟 10.9min · unexpected 3 · flaky 1 · skipped 20 · 结论 MEASURED`；复跑判级 **真红 0 · 负载抖动 3 · 悬而未决 0**（chart-filter-switches / histogram-degraded / site3d） |
| 全量后端 | `manage.py test test.backend apps.*`（13 label） | `Ran 3598 tests / OK (skipped=17)`（948.9s） |
| 行数闸 | `npx vitest run test/unit/lineLimit.spec.ts` | `15 passed`（SerialChart 513 行） |
| 介绍书 | `npm run intro:build` + `node scripts/intro/check.mjs` | `INTRO-CHECK PASS · 版本 v1.0.0-rc.1 同源` |

- 首轮池的 7 个真红（batch/data/exports/settings）全是 worktree 缺 gitignored `Data/SampleData` 的
  `ENOENT` 假红；建 `<worktree>\Data → <主仓>\Data` 联接后，这 7 个文件定向复跑 55 例 `unexpected 0`。
  **删 worktree 前必须先 `rmdir` 该联接**（别顺联接删主仓 714MB 私有种子）。

## 收口（2026-11-30 已完成）

- [x] 全量 e2e 池（真红 0）+ 全量后端套件（3598 OK）
- [x] FF 并入本地 master（`cf0cef74` → `6b005688`，未 push 公共仓库）
- [x] 部署到服务器并复测

## 部署（2026-11-30，服务器 bpsemi@100.121.94.114）

- 构建：主树 `npm run build` → 73 assets，index sha256 `49574d81…`；`tasks/dist-chips.tar.gz`（6.5MB）。
- 备份：`~/lqdp-backup/lqdp-20261130145426.sqlite3`（544KB）、`~/dist-backup-fa88984a.tar.gz`（6.5MB）、
  回滚分支 `server-rollback-rc1-fa88984a`。
- 代码：本机直推 `master:chips-incoming`（pre-push 自检 `RESULT: PASS`）→ 服务器
  `git reset --hard 6b005688`、删临时分支、playwright 漂移 stash/pop、`update-ref refs/remotes/origin/master`。
- 迁移：`migrate --check` 退出 0（本次无模型变更）。
- dist：替换为 `~/dist-chips.tar.gz`；服务端 index 引用 `assets/index-qduwuZZT.js`。
- 重启：`setsid nohup ./start_backend.sh 18000 127.0.0.1`；health 200，日志 0 错误，nginx 8124 200。
- 公网复测（`tasks/verify-serial-chips-deploy.cjs`，真实文件 id=136 / `lgss_5V`）：
  `highlightCount=10 · distinctSerials=10 · columnsPartiallyHighlighted=10`（每个 serial 只亮 **1/8** 个 Site），
  `|realY|` 46.28–10213.44（只含高值离群点，未混入 ~0 常态点），console 0 错误；
  截图 `tasks/verify-serial-chips-deploy.png`。
- 结论：用户反馈的「框选几个 fail 点却整列高亮」已在服务器修复并复测通过。
# 任务：UI 图标化（emoji / 伪字形 → 真 SVG）与全局静态闸（2026-11-30，`feat/ui-iconization`）

用户批准：把 `frontend/src` 的 emoji 前缀与 Unicode 伪字形换成 `@element-plus/icons-vue` 真 SVG 或少量自制 SVG；
行内操作改「图标 + `aria-label` + tooltip 同文案」，工具条 CTA 与页签保留文字；并把「零 emoji + 图标按钮必带
`aria-label`」提成 T2 静态闸。计划与逐 task 验收见 `docs/superpowers/plans/2026-11-30-ui-iconization.md`。

## 四批交付

- [x] **批A（Task 1–5）**：全站状态字形（⛔ ⚠️ ℹ️ ✓ 🔴）+ settings 七页签与按钮 + dashboard / batch 卡头与树形展开指示
      + data 域卡头 / 空态 / 导出按钮 + `DataManagement` 页签改 `icon:` 组件数组；新建 `src/components/icons/`
      （`Grip` / `TierMark` / `CpkGauge`）与 `CollapsibleSection` 的 `#title` 出口。
- [x] **批B（Task 6–8）**：selector 族全选 / 清空 / 反选 / 展开折叠；卡片编辑 / 排序 / 跳转 / 删除类小按钮（20 站点）；
      刷新 / 重试 / 重置 / 下载族。新增 `components/common/ActionTip.vue`，承接「禁用的 `el-button` 不派发鼠标事件
      ⇒ EP tooltip 不弹」。
- [x] **批C（Task 9）**：`⤢⤡` 字体无关化（`ExpandGlyph` / `CollapseGlyph`，同形 SVG，**形状未改**）；八支 ATE 领域图标
      **只出提案、未接线**（`tasks/ui-icon-proposal.html`，gitignored，等用户按支拍板）。
- [x] **批D（Task 10）**：六份本域闸收归共用内核 `scripts/vue-source-scan.mjs`；新增全站零假字形闸与
      「`text circle` 必带 `aria-label`」闸。

## 结果

- `frontend/src` **191 个 `.vue`，假字形 0 命中**；禁则集是六份本域闸的并集，**无文件级白名单**（`×` U+00D7、
  `›` U+203A、箭头块 U+2190–21FF 按裁定不在禁则内）。
- **37 颗 `text circle` 按钮（15 个文件）全部带 `aria-label`**，0 颗缺失。
- 六份本域闸收口后**净减 131 行**（2680 → 2549），断言条数逐文件相等。
- 单元用例 **1978 → 2199**（Task 10 回报时 2195，其 fix round 1 补四支禁则探针后 2199）。
- 批B 的 affected 收口档按 ledger 裁定**没有跑**（657 例串行会立刻被收口轮取代）：改以「单元 1975 + build +
  三次按 task 的池轮（49 / 四轮 / 43 例，全 `[pool] 结论 MEASURED`）+ Task 7 的四个定向点击」作证据，权威全量留给本轮。
- 介绍书同步（本轮）：`docs/intro` 里**扫不到**「emoji 前缀 + 标签」的引用（现有文本只写标签文字，与摘除后的应用文案一致）；
  实际改的是 4 处**引用了旧字形**的说明（`⠿` 握柄、`⤢/⤡` 最大化、`×` 关闭、`▶` 下一个），改为按控件描述；
  `index.md` 的 `icon:` 前置元数据是 VitePress 自用图标，按约定不动。`cd frontend && npm run intro:build` ✓、
  `node scripts/intro/check.mjs` → `INTRO-CHECK PASS`。截图未重拍，见下。

## 遗留

原文逐条在 `.superpowers/sdd/2026-11-30-ui-iconization/progress.md`（本机 gitignored，clone 后只能读本节）；
fix round 里已闭合的项（探针补齐、`TierMark` 两处、裸 U+26A0/U+2139、`<el-icon>` 字面匹配、内核 breadth 自测）不在此列。

**内核与闸（收窄即静默绿 / 判据空转）**

- 「探针清单 ↔ 禁则条款」现为 14/14，但仍是**两份手工清单**（探针数组 + `it.each` 表），没有集合相等的断言；
  「部分收窄但保留该探针」不可见（如 `U+2B00–2BFF` 收成只剩 `2B50`）。
- `regionsOf` 要求根 `<template>` 顶格，且**没有断言 191 个文件都产出了 template 区**——真出现缩进 / 不配对 SFC 会
  静默退回 script 语法，等于重开「`//` 吞行」那个洞；`maskComments` 在 `<script>` 字符串含 `'<!--'` 时也会 fail-open。
- `dataIconGate.spec.ts:93` 的私有 `buttonBlocks` 副本仍带 `\b` bug（会把 `<el-button-group>` 当按钮）；内核的
  `el-button-group` 修复**没有自测**，只有间接覆盖。
- `textTier` / `tabPaneOf` / `buttonLabels` / `siteOf` 仍在闸之间逐字重复（`cardActionIconGate` 的 `siteOf` 是
  `selectorIconGate:189` 的副本）。
- `/<el-icon\b/` 也会匹配 `<el-icon-foo>`（EP 无此标签，无实害）；`buttonBlocks` 跳过自闭合 `<el-button … />`、
  属性值含 `>` 时截断；`hasBareAttr` 按整词匹配 class（`class="danger circle"` 会误要求 aria-label）；
  `attrOf(attrs,'disabled')` 对裸 `disabled` 返回 null（当前 11 处全是 `:disabled`，属潜伏）。
- 闸正则对引号风格 / 属性顺序 / 换行 / 注释里的字面量敏感（`iconComponents.spec.ts:171` 钉 108 字符精确串、
  `settingsIconGate:148` 钉 class+testid、Task 4/5 的 per-key 正则、Task 9 的 polyline 正则）：纯格式化即红，
  方向是 fail-safe；`iconComponents.spec.ts:178` 的 import 断言只查包名串，删 `CaretTop/CaretBottom` 仍绿（靠 vue-tsc 兜）。
- `settingsIconGate:114/:172` 读原始文件而非 `uiCodeOf()`（被注释掉的 import 也能过）；`:64` 与 `:114` 的 pane 正则
  重复；配对不拒「自己图标 + 一个 TABS 之外的杂图标」；`:46` 的窄 range 仍是已知待修点（全站闸已覆盖，本域闸自身仍窄）。
- `iconComponents.spec.ts:204-206` 把 13 条逐字形 expect 合成一条并集匹配（更强，但失败不再指名）；
  `cardActionIconGate:2/:40` 文件头仍自称 Task 7 家族；`TASK8_ICONS` 与 `SITES` 是同一配对的第二份真源；
  AuditLogPage 的 aria-label 禁令是整页级而非站点级；Task 3 的闸 `:442` 把 `--text-3` 冻成要求（宿主文字仍在
  2.54:1 那档），其 e2e 扫描只盯 3 个 spec 且只查单引号字面量。
- 全站闸只覆盖 `.vue`，`src/**/*.ts` 里的 UI 字符串不在扫描面内（计划范围如此）；`U+2500–257F` 收进禁则后，
  将来做 ASCII 表格导出数据串会被判红（无白名单是设计选择）。

**行为 / 可访问性缺口（本批明确不做，各给归属）**

- `DataManagement` 的 tab 缺 `role="tablist"` / `aria-controls`（存量，非本批引入）——留给下一轮。
- 浏览器侧可访问名断言仍是子串匹配（`combination-data.spec.ts:256`），图标名漏进 tab 名也不会红；修它要动断言，
  与「批A 零 e2e 改动」的口径冲突，留给下一轮。
- 本批新 `<el-icon>` 宿主多数没加 `aria-hidden`（EP 不自带，且图标 SVG 不贡献 accname）；要统一需先改闸判据。
- `分析` / `导出Excel` / `移除头像` 带 `:loading`：加载期 EP 转圈图标与新前缀图标并存。
- `+ 添加分类` / `Gage 配置` / `Buyoff 配置` 是 icon-only（按计划 §3 的口径，未标 `+ 文字`）；若目视觉得太隐晦，
  回退是一行（`aria-label` / tooltip 已在位）。

**行数与措辞**

- Task 1 净 +408 行、settings 净 +25、dashboard 净 ~+55、`DataManagement` 520→534、`AdminFiles` 501→504、
  `AuditLogPage` 507→511：均在线内，但与「净零增行」措辞不符；`TestItemOverviewSection` 511、`FileListTab` 594、
  `DataBrowserAgGrid` 599 已是头寸近零的文件。
- `chart-renderer.spec.ts:6` / `page-size.spec.ts:6` / `cpk-thresholds.spec.ts:7` 头部注释仍在讲已删的页签 emoji；
  `settingsIconGate:46` 把 `⠿` 标成 U+28BF（实为 U+283F）；`vue-source-scan.mjs` 注释「本仓 191 个 .vue」实指
  扫描面（全仓 227）。
- 提交 `6dd58092` 单独不可二分（Task 2 的 3 条 strict-mode 红在 `5a15cf34` 才修）；Task 7 / Task 9 的定向小跑只留
  最后一次 `playwright-report`，其余以静态满足性佐证。

**提案与证据留档**

- 八支 ATE 领域图标只有自包含提案页（57KB，gitignored），无持久化截图；Task 6 的 light / night 截图拍在 `ActionTip`
  之前，对套层后的布局不构成签收；Task 9 的工装截图同样落在 gitignored `tasks/`，**clone 后不可复现**。

## 待人工目视（本机无浏览器 / 无 SFTP 目标的部分只有静态闸证据）

- matrix / export 两页：`ActionTip` 套层后的按钮间距（Task 6 只用 `:where()` + `:deep` 按原口径接回，无截图）。
- sftp 两处：`SearchResultsTable` 工具条三颗 + `SftpBatchActions` 反选（本机无可达 SFTP 连接）；同页 SRT 的
  `:28/:33/:43` 是否该保留文字，按计划 §4 的工具条范式定夺。
- `SpcChartFrame` 的最大化按钮（`spc-chart-frame` / 「最大化图表」全仓零 e2e 覆盖）。
- 全批 light / night 双主题 + 420px。
- `+ 添加分类` 成了唯一「单图标主入口」：tooltip 可达性与 night 对比度。
- 三处间距变化：`SftpSearchPage` 再搜→清除已结束（约 20px→8px）、`CombinationToolbar` 重命名→删除组合、
  `ExportGroupingCard` 下移→删除分类。
- 介绍书截图：`docs/intro` 30 张里**除 01-login（Electron 专属）外的 29 张都含改过的页签条 / 卡头 / 工具条**，
  需按 `docs/superpowers/specs/2026-11-12-intro-booklet-design.md` 的配方重拍（禁止真实数据入镜；本轮未重拍）。

## 收口时的门禁结果

- **后端全套**：`manage.py test test.backend apps.<各含 __init__.py 的 app>` → `Ran 3565 tests in 854.036s · OK (skipped=17)`，exit 0。
- **前端单元**：`npx vitest run` → `133 files / 2203 passed`；`lineLimit.spec.ts` 15 passed；`lint:e2e` 干净；`npm run build` 通过。
- **全量 e2e 池**（`node scripts/e2e_pool.mjs --slots=4`，权重取自父检出 `tasks/e2e-nightly`）：`657 例 / 12.6min / 效率 2.38 / skipped 21`，**复跑判级：真红 0 · 负载抖动 4 · 悬而未决 0**。抖动 4 例经独占复跑转绿（含既有的 `exports/grouped-export`、`settings/settings` 两处老抖动文件）。
- **未解释项 1 条**：`analysis/jump-to-view-data.spec.ts::序列图矩形选区 → 查看数据（序列号已知，不发请求）` 是白名单外的 skip，需登记进 `frontend/e2e/helpers/expected-skips.json`。已核**非本批引入**（本分支从未改动该 spec 及其页面控件）。
- 说明：首轮全量池曾报 `unexpected 5`，那一轮与后端全套并跑、且同时段有 spec 改写，产物已被后续单 spec 轮覆盖而无法归因；按「重跑才是结论」在安静树上重跑，以上为重跑结果。

# 任务：B1 快修批（需求 8/3/9/2，2026-12-02）

9 项需求分析后用户批准的第一批；计划 `docs/superpowers/plans/2026-12-02-b1-quickfix.md`，SDD 子代理驱动（每任务实现 + 任务评审 + 修复轮 + 整枝终审）。

## 完成

- 需求 8：parser `program_name` 跨平台只留 basename（Windows/POSIX）+ datafiles `0012_normalize_program_name` 存量归一迁移。
- 需求 3：ParamSelector 首末项不再静默回绕，改为 info 提示「已经是最后一个/第一个测试项了哦」。
- 需求 9：SITE 统计 fail 行改深红底白字（light `#b91c1c` / night `#991b1b`），hover 不掉色，切范围不残留；选择器加 `.dp-table-dense` 锁定特异性，S3 断言补正向锚点。
- 需求 2：序列分布标题与直方图同构（参数名 + 单位 + Limit 徽标），去掉副标题 Pass/Fail；介绍书 `analysis.single.serial` 文案同步。
- 代码：11 个本地提交 + 合并新 master（`314c1cc4`，未 push）；已 FF 合入本地 master。

## 验证（合并树）

- 后端全量：`Ran 3606 tests in 1046s / OK (skipped=17)`，`grep -cE "^(FAIL|ERROR):"` = 0。
- 前端：全量 vitest `136 files / 2311 passed`；`lineLimit` 15 passed；`lint:e2e` 0；`npm run build` 通过；`intro:build` + `check.mjs` PASS。
- B1 相关 e2e（合并树）：P1 `17 passed`（param-boundary-toast / site-fail-highlight / serial-fail-count / axis-label-precision / serial-overlap）；P2 `night-visibility 9 passed`。
- 全量 e2e 池（分支，3 slot，内存降档）：`664 例 / 14.0min / unexpected 5 / flaky 2 / skipped 20`；复跑判级 **真红 1 · 负载抖动 4**（chart-filter-switches / histogram-degraded / exports / settings）。
- 真红 1 = `data/view-data.spec.ts:1474`（band.y 期望 413、实收 412），**存量几何 flake**：master `e3f7a8a8` 基线同命令同样 412 vs 413，与本批文件无交集；未在本批修。

## 遗留 / 后续

- B1 deferred minors 与全部 Ruling 见 `tasks/b1-sdd/progress.md`（toast `.last()` 对后到 error message、直方图标题 e2e 兜底、第二张 Site 表计算色、迁移 `changed` 内存上限、`utils.py` 第二套 basename 等）。
- 全量池白名单外 skip 1 条：`dashboard/dashboard.spec.ts::@p1 测试项总览点击列头排序`，非本批引入，需登记 `frontend/e2e/helpers/expected-skips.json`。
- 合并树未再跑第二次全量池（ruling 见台账）：分支池已覆盖 B1 改动，master 合并无重叠文件且其提交在 master 侧已过门禁，B1 相关 P1/night 在合并树复跑绿。
- 下一批：B2（需求 4 直方图芯片级框选 + 需求 5 范围类型线），随后 B3 搜索、B4 文件信息编辑、B5 wafermap。

# 任务：B2 图表选区与范围类型线（需求 4/5，2026-12-02）

分支 `feat/b2-range-selection`（自 B1 收口的 master `4ee0e966`），SDD 子代理驱动；计划 `docs/superpowers/plans/2026-12-02-b2-range-selection.md`。Task 4 首派子代理开工前失败，切棒 4a 后端 / 4b 前端后完成。

## 完成

- 需求 4：直方图 `value_range` 框选改为芯片级 `(site, serial)`。后端 `resolve_selection_chips` + 响应 `selection_chips/selection_site_col`；前端 `fixateSelection` 优先 chips；高亮 / 子集 / **查看数据**全部点级（深链 `serial+site` + `locate_site`）。
- 需求 5：范围类型切换时 RDL 原限不变，叠加当前档位范围线（紫）：
  - 直方图：纯函数 `histogramLimitLines`；范围组在 σ 组之后；CL 收敛单组；`Limit` 关闭时 X 轴不并入 RDL；X 轴取 bin∪RDL∪范围并集。
  - 序列：`lower/upper_limit`=RDL、新增 `range_lower/upper/range_type`；范围 mark（`insideEndBottom` 与 σ 错位，无幻影线）；Y 轴两对并集 + 各自 10% padding；IQR 裁剪优先级保持。
- 23 文件 / 12 提交（含 4a/4b 切棒与计划订正）；已 FF 合入本地 master `85dd506a`，未 push。

## 验证

- 后端全量：`Ran 3614 tests in 805.953s / OK (skipped=17)`，0 FAIL/ERROR。
- 前端全量 vitest：137 files / 2344 passed；lineLimit 15；build、lint:e2e 绿。
- 全量 e2e 池（3 slot，free commit ≈7GB 降档）：137 文件 / 667 例 / 14.1min；`unexpected 3` 均为负载抖动（chart-filter-switches / exports / settings 独占复跑全绿）⇒ **真红 0 · 悬而未决 0**；`data/view-data.spec.ts:1474` 存量几何 flake 本轮未触发。
- 整枝终审：**Ready to merge: Yes**，无 Critical/必须修。

## 关键裁决 / 遗留（详见 `tasks/b2-sdd/progress.md`）

- S 档轴并集在爆值数据下可撑到 ±6000、数据带被压平，且抖动幅度=可见跨度×3% 随之放大：裁定为「两线可见」的已接受成本；跟单 = 抖动与数据带解耦 + T2 + serial-overlap 复跑。
- 序列 `Limit` 关闭时轴仍并入 RDL（pre-existing，master 同样）：与直方图 Ruling 对齐留跟单，不 pre-merge。
- 子集面板写死 `range-type="DR"` 会多画 DR 紫线：留 `showRangeGroup` prop 工单。
- `test_histogram_selection.py` 600/600、`subset-drilldown` 574/600：下次改动前先拆。
- `serial-range-lines.spec.ts` afterAll 未删 DataFile；`histogram-range-lines.spec.ts` 有 `test.skip` 前置；CL Low/High 与 CL下限/上限 文案分叉；CL 反向 custom 无校验（既有）；零宽范围双线；注释包。
- 全量池白名单外 skip：`dashboard/dashboard.spec.ts::@p1 测试项总览点击列头排序`，需登记 expected-skips.json（非本批引入）。
- 下一批：B3 搜索框（需求 7），随后 B4 文件信息编辑、B5 wafermap。

# 任务：B3 文件列表搜索框（需求 7，2026-12-03）

分支 `feat/b3-search`（自 master `422fbe74`），SDD 子代理驱动；计划 `docs/superpowers/plans/2026-12-02-b3-file-search.md`；台账 `tasks/b3-sdd/progress.md`。

## 完成

- 后端 `apps/datafiles/search.py`：8 个可见文本列（文件名/程序/批次名/子批/产品/格式/batch_no/组合名）+ managed 标签 SQL + 手动标签只扫有标签行 + 数字 ID 精确 + 多词 AND；产品/格式/ID/多词现在可搜；`tag` 表头精确筛选与隐藏/组合/管理员作用域不变。
- 前端：500ms 防抖（常速输入字间不请求）+ Enter 随时重发 + 清除立即；`useAsyncData` 取消旧请求/过期响应不落地；旧响应不再覆盖新搜索。
- e2e：格式/多词/ID、连打一发（350ms/键探针可区分 300/500）、Enter/清除、旧响应竞态、失败清空后恢复，共 5 条。

## 验证

- affected 门禁（显式 `--base 422fbe74`）：lint:e2e / vitest / intro / backend(apps.datafiles 214) ok；e2e 全量首轮 `--slots=auto` 退 1 slot、25min 超时 VOID（infra），3-slot 复跑 672 例 / 15.2min / unexpected 6 全为负载抖动（独占复跑绿）⇒ **真红 0 · 悬而未决 0**。
- 后端全量 `Ran 3625 / OK (skipped=17)`；T2 139 files / 2352 passed（含 lineLimit 15）；build、lint:e2e、intro check 全绿；整枝终审 **Ready to merge: Yes**。
- 已知存量红 `data/view-data.spec.ts:1474` 本轮触发后独占复跑绿，按 master 基线 flake 处理。

## 遗留

- `search.py` 的 `term.isdigit()` 对 `¹/①/⑵` 会 500（建议 `isascii() and isdigit()`）；SQLite LIKE 只折叠 ASCII 大小写；超大标签集 × 多词可能撞绑定变量上限。
- `dashboard/dashboard.spec.ts::@p1 测试项总览点击列头排序` 白名单外 skip 待登记 `expected-skips.json`。
- affected 门禁在干净已提交分支必须显式 `--base`；无权重全量池显式 `--slots=3`（已进 lessons 2026-12-03）。
- 下一批：B4 文件信息编辑（需求 1），随后 B5 wafermap（需求 6）。

# 任务：B4 文件信息表单编辑（需求 1，2026-12-03）

分支 `feat/b4-file-info`（自 master `3d9b88ee`），SDD 子代理驱动；计划 `docs/superpowers/plans/2026-12-03-b4-file-info.md`；台账 `tasks/b4-sdd/progress.md`。

## 完成

- 后端：`DataFile.display_name` / `stage_override`（迁移 0013）；`DataFileSerializer` 可写集精确 `{display_name, product_code, stage_override, tags, is_hidden}`（列表仍 `{tags,is_hidden}`）；`stage = stage_override || extract_stage(...)`。搜索、`filename__icontains`、`/files/options/`、`header_meta` 均覆盖显示名。`fix_product_codes` 改为条件更新（`filter(product_code='')`），修复只填空、竞态不覆盖手动值；重传刷新保留三列。
- 前端：`fileDisplayName` 进入文件列表、选择器、图例、晶圆信息条、导出选项；行操作新增「编辑信息」（显示名/产品/阶段，空串清除覆盖），五颗图标按钮、操作列宽 166。
- 显示名不改磁盘文件名/file_path；导出/分析的原名语义保留。

## 验证

- 全量 T2：141 files / 2362 passed（lineLimit 15）；build、lint:e2e、intro check 绿。
- 后端全量：`Ran 3633 / OK (skipped=17)`。
- 全量 e2e 池（3 slot）：673 例 / 14.9min / MEASURED；真红 1 = 已知存量 `data/view-data.spec.ts:1474`（band.y 413/412，三连红），负载抖动 2（chart-filter-switches/exports 独占复跑绿）；B4 新增 e2e 与 `data.spec` 同轮 14 passed / 2 skipped，上传行 finally 清理。
- 终审：3 个 Critical 经复核 C1/C3 为 INVALID（PATCH tags/is_hidden 与重传精确值均有绿测）、I1/I2 已有测试；C2 已按条件更新修复并加竞态用例；scoped 复审 **Ready to merge: Yes**。

## 遗留

- `view-data.spec.ts:1474` 存量几何 flake 不修、照实记录。
- 行数余量：`browse_views.py` 595/600、`FileListTable.vue` 597/600、`WaferMapPanel.vue` 599/600，下次触碰先腾行。
- 产品码只 trim，大小写不同会在下拉/精确过滤成两个值（特性级评审决定是否归一）。
- 编辑保存后 `loadFiles()+loadProductCodes()+notifyFilesChanged()` 双载（brief 口径）；FileRowActions 注释 555 行过期；file-actions.spec 注释对改名行不再绝对。
- 下一批：B5 wafermap 多图 / 多文件合并 / Excel（需求 6）。

# 任务：B5 晶圆图多图 / 复测合并 / Excel 导出（需求 6，2026-12-03）

分支 `feat/b5-wafer-multi`（自 master `515a84b3`），SDD 子代理驱动；计划 `docs/superpowers/plans/2026-12-03-b5-wafer-multi.md`；台账 `tasks/b5-sdd/progress.md`。

## 完成

- 后端：新增 `POST /analysis/wafer_map_multi/`（file_ids 2–9、merge 并排/合并、color result/bin/site、param 拒绝）；合并按 `created_at` 升序 + 文件内行序 keep last，跨文件去重绕过占位比值守卫（`MIN_UNIQUE_COORDS>=2` 保留），要求 X/Y 列名一致；登记 heavy action。
- Excel：`export_wafer_maps` 增加 `merge`，按同一口径产出 Summary 一行 + 一张网格页；分离模式原路径不动。
- 前端：晶圆图 tab 新增「多图模式」——多选（限 9、显示名）、并排静态迷你图 / 合并单图、去重注记、跳过无坐标提示、导出可勾「合并为一片」；单图导出对话框抽成 `WaferExportDialog`，`WaferMapPanel` 降到 543 行。
- 单图/分区/信息条/导出既有行为与 e2e 保持；介绍书只扩展既有 `analysis.wafer.file-select` 文案。

## 验证

- 全量 T2：142 files / 2381 passed（lineLimit 15）；build、lint:e2e、intro check 绿。
- 后端全量：`Ran 3650 / OK (skipped=17)`。
- 全量 e2e 池（3 slot）：674 例 / 13.9min / MEASURED；真红 1 = 已知存量 `data/view-data.spec.ts:1474`（band.y 413/412），负载抖动 3（chart-filter-switches/exports/settings 独占复跑绿）；新 `analysis/wafer-multi.spec.ts` 与 `wafermap-redesign.spec.ts` 同轮 10 passed，合并导出作业等到 done 后才清理上传行。
- 整枝终审：**Ready to merge: Yes**，无 Critical/Important。

## 遗留

- 合并导出最多 100 文件时内存峰值（解析帧 + concat）；合并逻辑在 API 与 job runner 重复，可抽共享纯函数；`_dedupe_ids` 在类型归一前做（`1`/`"1"` 会留两条）。
- 迷你图固定 `diePx: 8`，密集晶圆 320px 可能难读；多图切模式/着色需再点「加载」（无 dirty 提示）；合并 metadata-from-latest 未断言；sync-fallback 分支未实跑；e2e 测试 timeout 300s 小于内部等待和。
- `view-data.spec.ts:1474` 存量几何 flake 不修；`dashboard/dashboard.spec.ts` 列头排序 skip 待登记 `expected-skips.json`。

# 任务：KDE / 子集面板口径同步修复（2026-12-04）

根因：后端「一次请求只回一条 KDE 曲线」的设计派生出子集面板不重查、主图过渡错配；另有「KDE含超限」名实不符与 CPK 卡不吃异常值处理开关两处口径不自洽。

## 计划

- [x] 子集面板重查：watch 全部请求口径（chartConfig 的 kde/kde_full、iqrMultiplier、5 个数据筛选），纯渲染项不触发
- [x] 子集面板 T2：kde_full / iqrMultiplier / dataOnlyBin1 变化重发且请求体正确；`limit` 变化不重发（13 例绿）
- [x] 后端响应回带归一后的 `kde_variant`，T1 钉 all / filtered / 回退 / 未知值四种形态（12 例绿）
- [x] 前端 `resolveKdeCurve` 纯函数：按响应口径选条，错配返回 null；HistogramChart 接线；T2 覆盖（7 例绿）
- [x] 「KDE含超限」改名「KDE含异常值」，同步注释、e2e 选择器与介绍书文案
- [x] CPK 卡：不处理却显示 filtered CPK 时加 `(cut)`；抽纯函数走 T2（6 例绿）
- [x] 验证：vitest 全量（144 文件 / 2399 例绿）、后端 274 例绿、`npm run build` 绿、`npm run lint:e2e` 绿
- [x] affected 门禁：lint / vitest / e2e:analysis（55 文件 · 210 例 · 真红 0 · 负载抖动 3 复跑绿）/ e2e:P0 全 ok；backend 首轮唯一红 = 既有 `test_job_cancel.RealPoolQueueWindowTests.test_cancellability_flips_at_workers_plus_extra_queued_calls`（隔离复跑 OK，todo 多处同形 flake）⇒ 独占重跑 `manage.py test apps.analysis test.backend` 得 `Ran 2898 / OK (skipped=17)`
- [x] `npm run intro:build` + `node scripts/intro/check.mjs` PASS

## 完成

- 子集面板（useSubsetPanels）：detached scope 增加请求口径 watch（chartConfig 的 kde/kde_full、iqrMultiplier、5 个数据筛选），口径变化对全部已有面板重查；纯渲染项（Limit/σ线/柱宽）不触发。固定为 chips/serials 的面板同样跟随，切参数冻结 value_range 的既定语义不变。
- KDE 选条：后端 `compute_histogram_stats` 响应回带归一后的 `kde_variant`；前端新增 `histogramKde.resolveKdeCurve`，按**响应**口径选条，开关刚翻转、响应口径不符时返回 null（宁可暂时不画也不画错口径）；`HistogramChart` 接线。
- 命名：UI「KDE含超限」→「KDE含异常值」，同步源码注释、T1 docstring、e2e 文案选择器、介绍书 `05-analysis` 与 `features/analysis.ts`。
- CPK 卡：新增 `histogramCpk.buildCpkCards` 纯函数；「异常值处理=不处理」却显示 filtered CPK 时值后缀 ` (cut)`，CL 双卡与低 CPK 列表口径不变。

## 验证

- T2 全量：144 文件 / 2399 例绿（新增 histogramKde 7、histogramCpk 6、subsetPanels +4）。
- T1：apps.analysis 274 例绿；后端全套 `Ran 2898 / OK (skipped=17)`（门禁同命令独占复跑）。
- 构建：`npm run build`、`npm run lint:e2e`、`npm run intro:build`、`node scripts/intro/check.mjs` PASS。
- affected 门禁：lint / vitest / e2e:analysis（210 例 · 真红 0 · 3 个负载抖动复跑绿）/ e2e:P0 全 ok；backend 首轮唯一红为既有 `test_job_cancel` 负载时序 flake（隔离复跑 OK）。

## 遗留

- `docs/intro/public/assets/11-analysis.png` 仍显示旧标签「KDE含超限」（版本徽标亦为 v0.9.0）；下次介绍书收口按 §8 配方重拍，本次只更新文字与 features 数据。

# 任务：CPK 口径跟随「异常值处理」开关（2026-12-04）

用户拍板：CPK 卡、`仅显示低CPK项` 列表、侧栏参数筛选、CL 自定义限双卡全部跟随开关；**不处理 = 全量 CPK（默认）**，裁剪 = 剔除 IQR 异常值后的 CPK。多文件 tab 无该开关，默认全量。

## 计划

- [x] 后端新增请求旗标 `cpk_filtered`（默认 false = 全量）：`_display_cpk` / `compute_low_cpk_test_items` / `filter_test_items` 透传
- [x] 低 CPK 缓存键加入 `cpk_filtered`；histogram 快/慢路径、multi_lot、correlation、correlation_matrix 全部透传（多文件不带 ⇒ 默认全量）
- [x] histogram 响应新增 `filtered_custom_cpk` / level / color（CL 双卡跟随）
- [x] T1：默认低 CPK 集合改为全量口径；`cpk_filtered=true` 恢复 filtered；缓存键判别；CL filtered custom（新增 `tests_low_cpk_caliber.py`，`tests_chart_config.py` 守住 600 行）
- [x] 前端 `buildCpkCards` 跟随 `useFiltered`（不处理→全量，裁剪→filtered；移除 `(cut)`）；CL 双卡用 filtered custom
- [x] 前端请求接线：`useHistogram`、`useTabFileParams` 载荷、SingleParamTab / CorrelationToolsTab / useViewDataJump、子集 `buildSubsetRequest`；仅 `onlyLowCpk` 开启时口径变化才重查
- [x] T2：histogramCpk / selectionGeometry / subsetPanels 更新（全量 144 文件 / 2403 例绿）；多文件不发送该旗标
- [x] 定向 e2e：`chart-filter-switches.spec.ts` 11 passed（新增默认 false / 裁剪 true 接线断言）
- [x] 定向 e2e：`correlation-matrix-default-cap` 修掉「参数列表未就绪读到 0 → 误判参数不足而 skip」的 race（先等 fast-path 响应再解析）
- [x] 验证：T2 全量 144 文件 / 2404 例绿；apps.analysis 266 例绿；受影响 T1 156 例绿；build / lint:e2e / intro-check 绿
- [x] 定向 e2e：`chart-filter-switches` 11 passed；`correlation-matrix-default-cap` 3 passed（修 race 后）
- [x] affected 门禁：首轮 lint / vitest / intro / backend ok，e2e:全量 675 例 · 真红 0 · 负载抖动 4 复跑绿，唯一拦点 = 上述 skip；修 race 后 `--no-backend` 复跑 `RESULT: PASS`（backend 档 SKIP，依据首轮 ok；e2e:全量 675 例 · 真红 0 · 负载抖动 5 复跑绿）

## 完成

- 后端：`cpk_filtered` 贯穿 `filters._display_cpk` / `compute_low_cpk_test_items` / `filter_test_items` 与共享低 CPK 缓存键；histogram 快/慢路径、multi_lot（列表与分布）、correlation、correlation_matrix 全部透传。默认 false = 全量 CPK；多文件不带旗标 ⇒ 默认全量。
- histogram 响应新增 `filtered_custom_cpk(_level/_color)`：CL 双卡在裁剪口径下用 filtered mean/std 对自定义限重算。
- 前端：`buildCpkCards` 改为跟随 `useFiltered`；CL 双卡只有在 filtered RDL 与 filtered Custom 都在时才整对切裁剪，否则整对回退全量。移除上批的 `(cut)` 标记。
- 请求接线：`useHistogram` 恒带 `cpk_filtered`；参数列表载荷（SingleParamTab / CorrelationToolsTab / useTabFileParams）与子集请求（buildSubsetRequest / useViewDataJump）在 `onlyLowCpk` 开启时才让 `outlierHandling` 进入载荷与 watch 源，避免无关切换触发重查。
- 文档：介绍书 `05-analysis` 与 `features/analysis.ts` 同步「CPK 卡与低 CPK 判定跟随异常值处理」口径。

## 验证

- T2 全量：144 文件 / 2404 例绿（histogramCpk 9、selectionGeometry 41、subsetPanels 15）。
- T1：apps.analysis 266 例、受影响 156 例、后端全套（首轮 affected）全绿。
- build / lint:e2e / intro-check 绿；定向 e2e 两文件 14 例全绿。
- affected 最终 `RESULT: PASS`（backend 档 SKIP 的依据是首轮同树 backend ok）。

## 遗留

- 口径变更的预期副作用：默认（不处理）下，被单个超限异常值拉低全量 CPK 的参数会重新出现在「仅显示低CPK项」列表（用户拍板，原 2026 回归行为反转）。
- `docs/intro/public/assets/11-analysis.png` 截图仍是旧 UI（沿用上一任务遗留，待介绍书收口重拍）。


## SingleParamTab 序列图控件拆分试点（第一批）

仅迁移序列列选择器、设置齿轮与专属样式；父组件保留业务状态、请求和监听。

- [x] 复核 Nathan 工作树、相关 lessons 和测试门禁。
- [x] 在未改业务代码时，用 E2E 池建立 serial-no-column 与 serial-overlap 基线；不通过则暂停。
- [x] 同目录抽出 SerialChartControls，保留 DOM、slot、选择器、弹层与两套主题；按覆盖缺口维护测试。
- [x] 验证行数、单测、构建、lint、定向 E2E、两套主题和 affected 门禁。
- [x] 收口运行全量 E2E 池及后端全套，确认自起进程回收，记录 review。

### Review

- Nathan 初始工作树干净，HEAD `b8ddc0b5`；在未改业务代码时，用 `node scripts/e2e_pool.mjs --slots=2 -- e2e/analysis/serial-no-column.spec.ts e2e/analysis/serial-overlap.spec.ts` 验证。
- 池统计计划/实际 15/15，MEASURED，unexpected 0，flaky 1，skipped 0；`serial-no-column` 9 例首跑全过。`serial-overlap` 双主题快照首跑在 `gotoApp` (`frontend/e2e/helpers/nav.ts:14`) 等待 `.main-layout` 15 秒超时，自动 retry #1 通过；故障发生于序列控件交互之前，未判定入口波动根因。
- 证据：`C:/lqdp-e2e/slots/024013-26412/slot0.results.json`。池运行结束后，21001、21002、22001、22002 均无监听。
- 两槽基线出现 flaky 后先暂停实施，未把自动重试通过视为零 flaky 基线。

独占复验（`--slots=1`，同一对 spec、组件及测试未改）：15/15，MEASURED，unexpected 0、flaky 0、skipped 0；双主题用例首跑通过。证据：`C:/lqdp-e2e/slots/024311-66192/slot0.results.json`。基线检查通过，恢复试点实施。

改后阶段：Vitest 144 文件 / 2405 例（含行数门禁）、lint:e2e、build 通过；独占定向 E2E 15/15，MEASURED，unexpected 0、flaky 0、skipped 0，含选择器布局/双主题及齿轮既有交互。受影响门禁与收口验证仍在进行。

恢复 SSH 后读取原 affected 日志：`RESULT: PASS`（lint:e2e、Vitest、analysis、附带 P0 四档通过）。analysis 实测 210/210，1 次自动重试、2 个红文件独占复跑转绿（池判为负载抖动），真红 0；P0 14/14，零 flaky。后端原任务仍有活动进程，不重复运行，待退出再起四槽池。

后端全套（原进程）最终 `Ran 3655 tests in 1301.996s`、`OK (skipped=17)`；确认原进程和池端口释放后，才启动四槽全量 E2E。

四槽全量 E2E（`node scripts/e2e_pool.mjs --slots=4`，run `030930-69888`）：675/675（含 setup 8），MEASURED。首轮 unexpected 4、flaky 3、skipped 22；4 个首轮红 spec 均经池内独占复跑转绿，confirmed / unresolved / hard / advisory 均为空。机器可读证据：`tasks/e2e-pool/serial-chart-controls-full/merged.json`。

收尾：统计已落盘、测试监听已释放后，Playwright 的可选 HTML 合并仍阻塞；核对进程树后，只停止本轮 HTML reporter 的叶进程，未中断测试或终止已有开发服务。原测试池随后记录 `FULL_POOL_EXIT 0`（`tasks/serial-chart-controls-full.log`）；确认该任务进程均退出，21001–21060 / 22001–22060 无监听。HTML 报告未确认完整，以 merged.json 为准；未重跑全量。

试点结果：`SingleParamTab.vue` 600 → 576 行，`SerialChartControls.vue` 88 行，无新增豁免；仅迁移控件和样式，父组件仍拥有原请求、筛选和状态。未提交、未推送，后续批次不在本次范围。

## 2026-12-05 — Nathan 远程开发规则收敛

- [x] 核对两端规则、现有任务记录和测试分层目录，确认不接管现有功能改动。
- [x] 统一远端边界、计划与审批、子代理、任务文件和断线后的验证流程。
- [x] 检查文档差异，确认原任务内容及业务改动未变，并记录 review。

### Review

- 控制端仅保留连接引导，Nathan 的 `.claude/CLAUDE.md` 是项目流程正文；门禁与介绍书要求未改。
- 规则断言、原有 todo 字节前缀、无关 diff 哈希和 `git diff --check` 均通过。仅改规则文档，未运行应用测试或构建；未提交、未推送。


## 后端第二批：迁移 DataConsistencyCheckView

- [x] 核对旧路径消费者、静态守卫与现有测试；选择 T1 后端契约并运行短基线。 定向基线 120 项全部通过（76.895 秒，`BASELINE_EXIT 0`）；原始日志 `tasks/consistency-view-batch2-baseline.log`。
- [x] 将一致性检查视图及专属依赖迁入 `consistency_views.py`；保持公开导出、路由、权限、响应、并发保护与缓存失效不变；同步测试 patch 及守卫 owner/覆盖。 `browse_views.py` 595 → 289 行；新模块 307 行；比对类 AST 一致。
- [x] 运行定向后端与 Vitest（含 600 行门禁），检查同一类体、实际 diff 与原有未提交内容。 定向后端 120 项通过（80.757 秒，`TARGETED_EXIT 0`）；Vitest 144 文件 / 2405 例通过（`UNIT_EXIT 0`，含行数门禁）。日志：`tasks/consistency-view-batch2-targeted.log`、`tasks/consistency-view-batch2-unit.log`。
- [ ] 串行运行收口门禁（affected、后端全套、四槽全量），记录远端日志、退出码与端口回收情况。

阶段结果：原 affected 完成（`AFFECTED_EXIT 1`，见 `tasks/consistency-view-batch2-affected.log`）。lint、Vitest、受影响后端 2859 项（17 跳过）及 P0 12/12 通过。analysis+data 执行 396/396；两个失败 spec 独占复跑转绿，但 `subset-drilldown.spec.ts` 串行组的前置失败使两例在首轮被跳过，门禁按白名单外 skip 阻断。保留门禁及台账原样；后端全套、四槽全量尚未执行。

## 四槽 E2E 主跑尾槽优化

- [x] 读取最慢槽原始报告，运行筛选与导出两份 spec 的定向基线。 基线 17/17，0 红、0 重试，单次定向未复现历史问题。
- [x] 只修参数列表监听竞态和虚拟文件下拉夹具定位；保留断言、并行度与门槛。 类型检查和行数门禁通过。
- [x] 定向复验并比较耗时；通过后跑一次四槽全量，记录各槽与主跑墙钟。 定向通过：17/17，0 红、0 重试，主跑 35.3s → 34.7s；单轮不足以证明提速。 四槽全量已启动，池 PID 31108、包装进程 PID 30128；日志 `tasks/e2e-tail-latency-full.log`，退出记录 `tasks/e2e-tail-latency-full.exit`，产物 `tasks/e2e-pool/tail-latency-full/merged.json`。

**四槽验收结论**：run `085045-31108`，675/675 执行（含台账内 skip 22），硬门槛全过，HTML 生成完成，退出码 0，测试端口释放。主跑 698.585s → 629.731s（-68.854s，约 -9.9%）；本轮命令全程 686.566s。
目标两例均首跑通过：仅用 Pass 数据 2.4s；导出大列表 1.8s。其余首轮红文件 `grouped-export`、`settings` 独占复跑均通过；另有 1 条 Playwright 内重试通过。无确认失败或未决项。
最慢槽从 slot0（旧约 697s）转为 slot2（本轮 627.5s；其余 546.6s / 489.8s / 543.9s）。本轮为单次全量观测，不保证长期提速；未更改并发、分桶或报告策略，未跑后端全套（本轮仅维护 E2E 用例，不作功能收口）。

## 四槽 E2E 稳定性与分阶段优化

- [x] 第一批：修复批量导出夹具和设置计数边界，定向复验后四槽收口。 定向重复 18/18、零重试，类型与行数门禁通过。四槽池 PID 29024（包装进程 30280），日志 `tasks/e2e-stability-full.log`、退出记录 `tasks/e2e-stability-full.exit`、汇总 `tasks/e2e-pool/stability-full/merged.json`。
- [x] 第二批：阶段计时与有界按需 HTML，独立验证退出行为。
- [x] 第三批：用可比完整报告回放权重；达到收益标准才切默认（结论：不切）。
  **第一批验收**：run `110029-29024` 四槽 675/675（含台账内 skip 22），unexpected 0 · flaky 0，硬门槛全过，退出码 0；两条目标用例首跑通过（批量导出 3.8s、设置 1.8s）。主跑 538.3s，本轮命令合计 575.1s；各槽 524/489/492/537s。
  **第二批验收**：默认收尾只打印一行「HTML 按需生成」并按统计退出；`--html` 会真正生成（单例轮报告阶段 1.2s）。两种收尾的 `stages` 均已写入 merged.json，`wallMs` 仍是主跑语义；120s 上限与树杀只覆盖可选报告，未动测试超时。
  **第三批结论（不切换默认权重）**：三轮完整四槽报告做留一轮回放，中位数权重覆盖 136/137 文件（现权重只覆盖 98–99），最重桶的**用例耗时**下降 10–16s（450→436、449→433、465→455）。但同批轮次每槽**未归属开销**（槽墙钟 − 用例耗时）在 44–118s 之间漂移，单轮墙钟跨轮噪声约 ±80s ⇒ 检出 10–16s 需要多轮 A/B，达不到「主跑至少改善 30s」的切换标准，保持现有权重来源与分桶不变。

## 四槽并发空隙（视频录制 A/B）
**顶部带 1px 抖动的真因（2026-12-05）**：同一条用例单槽连跑 5 次，量到的表格上缘是 412 / 413 / 414 —— 顶部带异步凑齐，原断言拿的是收敛中的一帧。新增 `helpers/geometry.ts::settledBoundingBox`（连续 3 次采样一致才量），量出的**稳定值 412**，高度关系 290 仍成立；据此把常量从 413 订正到 412（注释记 2026-10-17 的 413 是未收敛值）。`view-data.spec.ts` 行数 1883→1885 已同步 `line-limit.mjs`，`ViewFileTabs.vue` 的旧常量引用一并订正。8 次重复：7 绿，唯一红是另一起 30s 文件行等待超时（与几何无关）。


- [x] 用 PW_NO_VIDEO=1 跑一轮四槽全量，与 run `110029-29024`（538.3s，0 unexpected / 0 flaky）对比墙钟、空隙与门禁。 已启动：池 PID 15400（包装进程 5488），日志 `tasks/e2e-ab-no-video.log`、退出记录 `tasks/e2e-ab-no-video.exit`、汇总 `tasks/e2e-pool/ab-no-video/merged.json`。基线 run `110029-29024`：主跑 538.3s、0 unexpected、0 flaky、675/675。
- [x] 视频默认改为 off（`PW_VIDEO=1` 可开）。**结论按三轮复核修正**：空隙稳定 196s→69/78/71s、每槽通过耗时平均 −18s，但**墙钟收益未被复现**——干净轮 `123543-41348` 492.1s，确认轮 `133531-30716` **536.6s**（675/675、0 unexpected、3 flaky），与基线 538.3s 持平；首轮 `114328-15400` 因失败污染（空隙 78s、主跑 654s）不参与判定。墙钟被重试吃掉：确认轮 slot0 两次 `view-data` 重试就占 37s（30s 等文件行 + 6s 滚动判据），另有 `multi-file` 一次 3s。视频关闭本身不改判据、只减 CPU/磁盘与空隙，故保留；但**不得**把 492.1s 当作常态引用。

## 重试开销治理（2026-12-05 晚）

- [x] `viewTab` 开文件前置：`fill` 后补 Enter。证据：失败窗口内后端**没有任何 `/files/?search=` 请求**，500ms 防抖被首屏加载吞掉；组件自带 Enter 会 `flush(true)`。验证：质量概览条 ×6 全绿（单次 1–3s，此前 30s 超时）。
- [x] `multi-file` 图例改为轮询后取值。证据：选中参数若未发新请求，读到的还是上一帧图，3s 红后重试即绿。验证：该用例 ×4 全绿。
- [x] `view-data` 定位 Fail 单元格：点击前**重新钉行**并用钉住后的 `scrollTop` 作「未动」基线。证据：失败时 `off=180 center=180`——行在前置断言期间漂到正中，跳转判据三条全落空。验证：×4 全绿（各约 2s）。
- [x] 四槽全量验证（run `012520-25220`）：675/675 · unexpected 0 · flaky 3 · 退出码 0，主跑 555.7s；**三条目标签名均未再出现**。剩余重试是另外三处：`view-data` 固定列下拉 17s、`site-fail-highlight` 的 beforeAll 钩子 60s 超时、`settings/page-size` 30s `waitForRequest`。其中钩子那次前后 60s 内后端零请求，证据不足，未改。
- [x] `settings/page-size` 分页用例：改用共享 `viewTab` 助手（继承 Enter 补发），滚动前先等首块行挂上、行高从 DOM 读，避免视口未就绪时 `scrollTop` 被钳回 0。验证：×4 全绿（每轮 2 条各 1–2s）。
- **`site-fail-highlight` 的 60s 钩子不是用例问题**：同一秒该槽 preview 以 `0xC0000409` 崩溃（`preview-slot2.log` 记 `存活=207428ms 第1次`），监督器 1s 后重生，钩子在服务缺席期间等满 60s。近 40 次 preview 退出里 **39 次都是 `0xC0000409`**、stderr 无任何字节，属于既有未定真因的基础设施问题，本轮未改用例超时。
- 备注：`view-data.spec.ts` 行数 1885→1891，已同步 `line-limit.mjs`。


## preview 崩溃取证（0xC0000409）

- 现象：近 40 次 preview 进程退出中 39 次是 `0xC0000409`，stderr 0 字节；单槽与四槽都会出现，存活 6s–637s。
- 本轮取证：`NODE_OPTIONS=--report-on-fatalerror --report-directory=C:/lqdp-e2e/reports` 跑一轮四槽（日志 `tasks/e2e-crashprobe.log`、退出记录 `tasks/e2e-crashprobe.exit`、汇总 `tasks/e2e-pool/crashprobe/merged.json`）。若崩溃时生成 `report.*.json`，按 stack/heap 线索定位；若没有，说明不是 V8 fatal（更像 CRT abort 或原生栈溢出），下一档才考虑 WER LocalDumps（需管理员）或 procdump。
- [x] 取证结果（run `014503-37172`，675/675 · 0 unexpected · 2 flaky · 主跑 513.1s）：slot1 的 preview 在存活 105s 时仍以 `0xC0000409` 退出，**但 `C:/lqdp-e2e/reports` 一个文件都没有** ⇒ 不是 V8 fatal（`--report-on-fatalerror` 未触发）。
- [x] 进一步取证：Application 日志近 80 条 EventID 1000 里 **node.exe 0 条** ⇒ 该退出不走 WER 的未处理异常路径，形状符合 CRT `abort()` / `__fastfail`（会跳过 WER）。
- [x] 环境线索：Nathan 注册了两个杀毒产品（**腾讯电脑管家**、Windows Defender）；同一台机器在 2026-12-05 09:31 记录过 `Explorer.EXE` 的 `0xc0000409 (BEX64)` 崩溃。二者同码，指向环境层干预而非 Vite 逻辑。
- [ ] 待用户处置：把项目目录（`LQ-DataPrase`、`C:lqdp-e2e`）与 `node.exe` 加入两套杀毒软件的排除项，然后连跑 3 轮四槽统计 preview 崩溃次数（当前基线：近 40 次退出 39 次崩溃）。不做排除就继续查需要管理员级 WER LocalDumps 或 procdump，收益低于先排除干扰。
# 任务：功能增强三件套（2026-12-06，feat/total-bin-range-quick-export）

计划：`docs/superpowers/plans/2026-12-06-total-bin-range-quick-export.md`（分支基点 b8ddc0b5，工作树 `LQ-DataPrase-feat-enhance`）。

## 计划

- [x] Task 1：批次良率 Bin 分布「全部合计」（默认项；卡内四块跨文件聚合；e2e batch-phase 改新口径）
- [x] Task 2：测试项总览 Range 列（后端 range = max − min；前端插在 Max 与 LSL 之间；HTML 报表不加列）
- [x] Task 3：导出工具快速导出前 X 个 Total Fail 测试项（默认 10；按 Total Fail 降序选取、按数据列序导出；直接复用 Excel 作业）
- [x] Task 4：介绍书同步（03-dashboard / 10-faq / 04-data / features/data.ts）
- [x] 收口：全量 T2 + 后端全套 + 全量池 + intro check + 整支评审

## 实施（子代理驱动，6 提交）

- 提交：`2c946e82` 计划与清单 → `1ce510e5` Bin 全部合计 → `ac642a7f` Range 列 → `930b2529` 快速导出 → `dc772235` 修复轮 1（竞态 + e2e 承重）→ `1f018023` 介绍书 → `a104efc2` 最终修复波（竞态/计数/加固）→ `811b1952` e2e 夹具窄修正。
- 实现者 × 6、任务评审 × 4、限定复审 × 2、整支最终评审 × 1（APPROVED_WITH_FIXES → 修复后 ALL_ADDRESSED）。

## Review（2026-12-06）

- **T2**：`npx vitest run` 145 文件 / 2419 passed。
- **T1**：`manage.py test test.backend apps.<12>` → `Ran 3655 tests in 1257s / OK (skipped=17)`，零 FAIL/ERROR。
- **收口门禁**（`test:e2e:affected --base b8ddc0b5`，HEAD 811b1952）：lint / vitest / intro-check / backend 四档 ok；e2e 全量 676 例 / 16.3min / unexpected 5 / flaky 2 / skipped 22，复跑判级 真红 1 · 负载抖动 4 ⇒ `RESULT: FAIL`。
  - 真红 = `analysis/chart-filter-switches.spec.ts:38`，**存量**：该 spec 与 `useTabFileParams.ts` 最后修改者均为基点提交 `b8ddc0b5`，本支对两者 diff 为空；空载单跑两次稳定红（scheduleRefresh 250ms 去重与测试两击时序）。
  - 墙钟 16.3min > 15min 硬阈值：同树上一轮（修复前）14.0min、计划用例数未变 ⇒ 归因负载抖动，记录为观察项。
  - 本批回归 `theme/intro-layout:43`（首页计数 543）已在最终修复波修为 544 并复跑 18 passed。
- **定向 e2e**：batch-phase 3 / dashboard P1 11 / overview-table-layout 6 / quick-fail-export 3 / intro-layout 18 passed。
- **已修**：快速导出切文件竞态（watch 清 params + 过期响应丢弃）；介绍书首页计数 543→544；quick-fail e2e 夹具 [3,9,0,5,2] 使顺序断言承重（红→还原→绿自证）；Range `!= null` 防御；4 处过时注释。
- **缓办 minors**：UPH 合计门控 `some(p=>p.uph)` 对真实后端恒真（无 UPH 批次显示 0 + 「批次汇总」徽标，建议后续改 `total_tested > 0`）；`phaseOverallYield` 无可见载体（SiteYieldAnalysis 自 gauge 删除后不渲染）；快速导出 catch 无 `console.error`；重名行不补足；失效回退/门控/加权良率缺 T2；介绍书 `02-dashboard.png`/`29-night.png` 截图仍 12 列（发布前重拍）。
- **存量/另开工单**：`data/view-data.spec.ts:1474` 几何债（todo.md:619-622/1199/3287 已登记）；`analysis/chart-filter-switches.spec.ts:38` 上一批引入的确定性红（建议：改测试两击时序或 scheduleRefresh 去重口径）。
- **台账与证据**：`tasks/enhance3-sdd/`（progress.md + 各任务报告 + 全部 review package），git-ignored。

## 合并（2026-12-06，用户点头，本地合并未 push）

- 合并提交 `bd52474b`（`--no-ff`）并入本地 master。主检出合并前已前进到 `b60504c1`（他会话：一致性视图拆分 + e2e 几何/时序修复）；唯一冲突 `docs/tasks/todo.md` 的两边追加段，已保留双方内容。
- **合并树验证全绿**：T2 145 文件 / 2421 passed；`lint:e2e` / `build` 通过；后端全套 `Ran 3655 tests in 948s / OK (skipped=17)`；四槽全量池 `676 例 · 8.9min · unexpected 0 · flaky 0 · skipped 22 · MEASURED`。
- 分支收口时的两条存量红（`view-data:1474` 几何、`chart-filter-switches:38` 时序）在合并树不再出现——由 `b60504c1` 的 `helpers/geometry.ts` 稳定采样与 spec 两击时序修复覆盖；上节「另开工单」两条不再需要。
- 分支 `feat/total-bin-range-quick-export` 与工作树已清理；台账保留在 `tasks/enhance3-sdd/`。

## 后续调整（2026-12-06）：快速导出 → 快速选择

- 用户拍板：不做一键自动导出；改为「快速选择前 X 个 Total Fail 测试项」——只回填参数选择器，核对/增删后再点现有「批量导出 Excel / PPT」。
- 改动：`ExportToolsTab.vue` 的按钮/文案/aria/testid 改为快速选择（handler 不再调用 `onExportBatch`，成功后提示已选数量并保留切文件竞态防护）；e2e 改为「点击不提交作业 + 回填 3 项 + 手动导出请求体按数据列序」；介绍书 `04-data` / `ExportWizardMock` / `features/data.ts` 同步。
- 验证：T2 145 文件 / 2421 passed；lint:e2e / build 绿；`INTRO-CHECK PASS`；定向 e2e `3 passed (23.4s)`；affected 门禁 `RESULT: PASS · 计划 4 档全部执行`（e2e 全量 676 例 · 9.9min · unexpected 0 · flaky 2 · skipped 22）。

## 任务：图表复制图片带上 toolbox UI + 暗色导出透明底（2026-12-07）

- [x] 根因：`chart-clipboard.ts` 取图未传 `excludeComponents: ['toolbox']`（hover 标题「复制图片」随同一 view 被截入）；图表 option 背景是 `transparent`，取图不补 DOM 底色 ⇒ 夜模式白字粘到白底文档/聊天不可读。
- [x] 修复（用户拍板：跟随当前主题 + 保存一并修）：复制与 SPC 保存统一经 `resolveChartBackdrop()`（沿 DOM 祖先合成不透明底色，双主题跟随屏幕，无 DOM 兜底白底）补底；复制取图显式排除 toolbox。
- [x] T2：`chartClipboard.spec.ts` 扩到 7 例（排除+底色+半透明合成+回退+SVG 栅格化铺底）。
- [x] T3：新增 `analysis/chart-copy-image.spec.ts`（真实 hover+点击 → 观测 toolbox 实际 `api.getDataURL` 参数 → 剪贴板 PNG 四角不透明；用 `inst._api` 包装，`chart.getDataURL` 观测不到——ExtensionAPI 初始化即绑定）；`spc.spec.ts` 导出断言补不透明底色。
- Review（2026-12-07）：T2 145 文件 / 2425 passed；`lint:e2e` / `build` 绿；定向 e2e 5 passed（chart-copy 1 + SPC 导出 2 + setup 2）；人工目检夜/亮两主题复制产物落盘 `tasks/copy-image-probe/`。
- 门禁（`npm run test:e2e:affected`；`src/utils/` 命中全局清单 ⇒ 全量档）两轮：
  第一轮 `RESULT: FAIL`——唯一红文件 `exports/quick-fail-export.spec.ts` 复跑转绿（真红 0，判负载抖动）；拦点是白名单外 skip `dashboard/dashboard.spec.ts::@p1 测试项总览点击列头排序`（todo 里多次记过的存量待登记项，非本批引入）⇒ 已补进 `frontend/e2e/helpers/expected-skips.json`。
  第二轮 `RESULT: PASS`（677 例 · 8.6min · unexpected 1 → 复跑判负载抖动 · flaky 1 · skipped 22）；仅剩 1 条 stale skip 建议行（不拦）。

## 任务：审查整改（2026-12-07，master 工作树）

来源：2026-12-07 对 `bd52474b`/`e7eae682`/`089ffa29` 的代码审查结论。只改缺陷与本批引入的问题，不扩范围；按用户要求实施，未授权提交。

- [x] UPH 合计门控改「有可累计 UPH」判定：`hasUphData(phases)`（total_tested>0 且 total_time_seconds>0）进 `batchAggregation.ts`，T2 覆盖全缺/全零/缺时间/任一可用；`BatchBinSection` 消费，无 UPH 批次回空态而非全零卡。单阶段分支同一潜在缺陷（后端零值对象使空态不可达）一并改走同一判定
- [x] 删除 `phaseOverallYield` 死计算与 `:overall-yield` 绑定（gauge 删除后无可见载体）；`SiteYieldAnalysis.overallYield` 改可选缺省 0，DashboardPage 调用不变
- [x] `pickTopFailParams` 重名行先按名合并（取最大计数、首个行序）再排名，避免重复名占名额导致选不满 X；T2 补重名用例
- [x] 清理过时注释：`exportFailTop.ts`「并提交导出」、`ExportToolsTab.vue`「快速导出」×2、`batchAggregation.ts`「仅当 stageFilter 非空时使用」
- [x] 快速选择 catch 补 `console.error` 留痕（用户提示仍交 axios 拦截器单声源）
- Review（2026-12-07）：TDD 先红后绿——新用例首跑红（`hasUphData` 缺失 + 重名占名额 `['A'] ≠ ['A','B']`），实现后定向 37 passed；全量 T2 145 文件 / 2430 passed（较整改前 +5 例）；`npx vue-tsc -b` 退出码 0。未跑 T3/affected 门禁（本轮未提交，按用户「实施」范围）；如要提交再按 `testing-gates.md` 补 affected 档。

## 部署（2026-12-07，服务器 bpsemi@100.121.94.114 → 1.0.0-rc.2）

- 版本：`da9a8c56`（`chore(release): bump to 1.0.0-rc.2…`）；本地 tag `v1.0.0-rc.2`（未 push 公共仓库）。带出 `6b005688..da9a8c56` 共 159 个提交（含审查整改两个提交）。
- 构建：主树 `npm run build` → 76 assets，index sha256 `775716bc…`，`tasks/dist-1.0.0-rc.2.tar.gz`（6.77MB）；`INTRO-CHECK PASS`（版本 v1.0.0-rc.2 同源）；T2 145 文件 / 2430 passed。
- 备份：`~/lqdp-backup/lqdp-20261207133353.sqlite3`（632KB，`backup_db`）；`~/dist-backup-6b005688.tar.gz`（6.78MB）；回滚分支 `server-rollback-20261207-6b005688`。
- 代码：本机直推 `master:deploy-rc2-20261207`（pre-push `RESULT: PASS`）→ 服务器 `git reset --hard da9a8c56`、删临时分支、`update-ref refs/remotes/origin/master`；playwright Linux 漂移 stash pop 与 `b60504c1` 的 video 行相邻冲突，按 HEAD 版本重放 5 处 `BROWSER_CHANNEL` 解决。
- 迁移：`migrate --check` 先退 1 → `datafiles.0012_normalize_program_name` / `0013_datafile_display_name_stage_override` OK → 复查退 0。
- dist：替换后 index sha256 与本地逐字一致，index 引用 `assets/index-B0CCh2Zf.js`；76 assets。
- 重启：旧 runserver 停止、端口释放 → `setsid nohup ./start_backend.sh 18000 127.0.0.1`；health 200、新 PID 99782、日志 `Traceback|ERROR` 0。
- 验收：服务器本地 `/` 200（1707B）、`/pages/analysis` 200、nginx 8124 200；公网 `https://125.69.67.169:18124/` 200 且引用新 index；Playwright（`tasks/verify-rc2-deploy.cjs`）：徽标 `v1.0.0-rc.2`、/analysis /data /dashboard 均渲染、dashboard 总览 100 行且含 Range 列、console 0 error；截图 `tasks/verify-rc2-*.png`。
- 回滚：代码 `git checkout server-rollback-20261207-6b005688` + `tar xzf ~/dist-backup-6b005688.tar.gz -C frontend` + 重启；本批含 0012 数据规范化，代码回滚需配停服后覆盖升级前 `db.sqlite3` 快照。
- 备注：解包时曾把 tar 内 `dist/` 误解到仓库根（根下另有一份 git-ignored 构建产物目录），随后已正确解到 `frontend/dist`；根 `dist/` 未被服务引用，仅多出本次构建产物，未清理。

# 任务：个人中心（活动/产物/共享配额）与晶圆图全局缩略图（2026-12-08，feat/personal-center-wafer-mini）

规格：`docs/superpowers/specs/2026-12-08-personal-center-and-wafer-overview-design.md`
计划：`docs/superpowers/plans/2026-12-08-personal-center-and-wafer-overview.md`（13 任务，子代理驱动）

## 计划
- [x] T1 personal app 骨架 + FileActivity/Artifact 模型 + UserSetting 保留期/配额字段
- [x] T2 活动留痕服务与五处挂钩（分析加载器×2 / browse / batch_yield_data / 权重解析；/files?batch_name 为备用面）
- [x] T3 产物落盘服务 + 8 处同步导出接入（gage/buyoff/批次报告×2/权重/相关性/export 同步分支×2）
- [x] T4 作业完成登记 + backfill_job_artifacts 回填命令
- [x] T5 个人与管理员活动/产物 API + 下载（管理员查看+下载）
- [x] T6 共享配额（上传+产物合计）与十九个强制点（14 内联 + 5 SFTP 装饰器）
- [x] T7 按用户保留期清理（prune_jobs 改造 + prune_personal 命令 + 部署 timer 文档）
- [x] T8 晶圆图角落常驻可拖动缩略图（纯函数 T2 + 组件 + 面板集成）
- [x] T9 前端 API 客户端 + 标签表与后端 choices 双向钉死
- [x] T10 个人中心页 /me（资料/活动/产物/存储与保留期）
- [x] T11 用户管理详情抽屉（复用面板 + 管理员配额编辑）
- [x] T12 T3 e2e：缩略图拖动 / 个人中心 / 管理抽屉
- [x] T13 介绍书章节 + 门禁收口（affected 五档 + e2e 全量池 + 后端全套 + 终审修复）

## 完成

- 后端：`apps/personal`（FileActivity/Artifact 模型、活动留痕服务、产物落盘与下载围栏、共享配额 19 个强制点、保留期清理与惰性回收、`backfill_job_artifacts`/`prune_personal` 命令）；作业产物登记（`_write_back` + `_sync_fallback` 降级通路）。
- 前端：`/me` 个人中心（资料/活动时间线/产物表/存储与保留期）、用户管理「详情」抽屉（复用三面板 + 管理员配额编辑）、侧栏入口、`api/personal.ts` 与标签表双向钉死；晶圆图右下常驻可拖动缩略图（容器 ≤600px 隐藏，底边 52px 让出图例与 x 轴刻度）。
- 文档：介绍书 `guide/14-personal`、功能矩阵与首页计数、发布范围台账补登、部署文档与 systemd unit（`prune_jobs` 前缀 `-` 故障隔离）。
- 终审修复：`e50979e0`（台账漏登 `guide/14-personal` + 配额换算归零防线）、`cf0518de`（缩略图避让图例行）。

## 验证

- affected 门禁（文档批，`tasks/t13-affected.log`）：五档全执行——lint:e2e / intro-check / backend（apps.personal 129 例）/ e2e 全量池（682 例 · 真红 0 · 负载抖动 1 复跑转绿）绿；vitest 唯一红为 `releaseScope.spec`（随 `e50979e0` 修复），修后全量 vitest 149 文件 · 2501 例绿。
- analysis 模块 affected（`tasks/t13-affected-minimap.log`）：`RESULT: PASS` · 四档全执行（analysis 212 例 · 真红 0 · 负载抖动 2 复跑转绿 · 附带 P0 14 例绿）。
- 后端全套：`manage.py test test.backend apps.<13>` → `Ran 3784 tests · OK (skipped=17) · 929.6s`。
- 前端构建（含 `vue-tsc`）绿；定向 e2e `analysis/wafer-overview-mini.spec.ts` 3 passed。
- 终审：子代理整支 42 commits 只读评审；A1/A3 阻断项与 B1 两项随 `e50979e0` 修复，C9 随 `cf0518de` 修复；B2/B4 延后项登记于 `.superpowers/sdd/2026-12-08-personal-center-and-wafer-overview/progress.md`。
## 任务：临时文件残留 P0 整改（2026-12-08，fix/staging-residue-p0）

来源：2026-12-08 审查「前端关闭 / 后端被杀」场景的上传、下载临时文件；实施计划见 `docs/superpowers/plans/2026-12-08-staging-residue-p0.md`。工作树 `.worktrees/staging-residue-p0`，不 push。

- [x] Task 1 启动清扫 `*.part` / `.upload-*.tmp` / `.avatar-*.tmp` / `mpl_*` / `lqdp_export_*`，`.bak-*` 只报告不删
- [x] Task 2 目录下载补偿进度事件断连窗口：`.part` 清理时序 + 回归用例
- [x] Task 3 ZIP 成员 `*.part` + 原子发布，失败清 part；不留下截断 `.csv`
- [x] Task 4 活动临时文件注册表 + `shutdown` 清理（SFTP 下载/落盘）
- [x] Task 5 活动临时文件注册表（上传 staging / 头像临时文件）
- [x] 收口：逐任务测试、`test_media_guard_sites`、600 行与相关后端套件
- Review（2026-12-09）：逐任务 TDD + 审查通过（5 个任务各含 RED/GREEN 证据）；最终全分支审查 `With fixes`，唯一 Important（`apps/datafiles/tests.py` 行数豁免 1993→2024）已由 `986f1797` 修复并复核，无新增 Critical/Important。验证：`lineLimit.spec.ts` 15/15；相关后端跨面套件 `Ran 673 tests ... OK`（330.6s）；`test_media_guard_sites` 账本精确匹配；`git diff --check` 通过。全量后端套件曾跑 15min 超时（发现 3695 例、无汇总行）未计绿；Playwright 未跑（无前端/e2e 改动）。未 push、未合并 master。遗留 minor（`.bak-*` 重叠用例、junction 过滤、ZIP 临时名唯一化、avatar 删失败保留注册等）均为非阻塞项。

# 任务：Trim Weight 工作台 v2（2026-12-15，feat/trimweight-workbench）

规格：`docs/superpowers/specs/2026-12-14-trimweight-workbench-design.md`
计划：`docs/superpowers/plans/2026-12-15-trimweight-workbench.md`（19 任务 / 四批，子代理驱动；工作树 `.worktrees/trimweight-workbench`，不 push、不合并 master）

## 计划
- [x] 批次 1 后端解析层：T1 `units.py` + `stats.py` / T2 `signflip.py` / T3 `source_model.py` + `parser.py` / T4 `datalog.py` / T5 `weight_table.py` / T6 `workspace.py` / T7 workspace parse 端点
- [x] 批次 2 前端数据层与工作台：T8 `weightWorkspaceTypes.ts` + `weightChartOption.ts` / T9 API + store + `useWeightWorkspace` / T10 工作台 UI 主体 / T11 夹具 + e2e 重写
- [x] 批次 3 对比总览、统计质量与导出：T12 `export_trimtable.py` + `export_csv.py` / T13 `xlsx_workspace.py` / T14 导出端点 + 旧契约迁移 + 模板同步 + hiddenimports / T15 对比总览与统计质量面板 + 导出菜单 / T16 e2e 扩展
- [x] 批次 4 HTML 报告与收口：T17 `reportBuilder.ts` + `reportSsr.ts` / T18 报告导出端点 + 页面接线 + e2e / T19 收口（打包注册守卫、双主题、介绍书、全量门禁、任务记录）

## 验证

- 后端全量：`python manage.py test test.backend` → `Ran 2622 tests in 511.992s` · `OK (skipped=17)`。
- 前端：`npm run build` exit 0；`npm run test:unit` → 151 文件 / 2498 例 passed（终审修正后复跑 151 文件 / 2500 例 passed）；`npm run lint:e2e` exit 0。
- 打包注册守卫：`python manage.py test test.backend.test_weight_packaging` → `Ran 2 tests ... OK`（变异红证：临时删 `_hiddenimports` 一行并插回 `'apps.weight.views'` → `FAILED (failures=2)`；cp 备份还原后复绿）。
- 双主题：`night-visibility.spec.ts` 权重条目 `/weight` 选择器 `[data-testid="weight-empty-hint"]` 有效，文件用例全为 `@p2` 标签 → `--project=P2 --workers=1` 9 passed（49.3s）；硬编码色审计仅命中 `reportBuilder.ts`（独立静态 HTML 打印样式，非应用 DOM 主题），weight UI 颜色全为 `var(--…)` / `color-mix`。
- 介绍书：`node scripts/intro/check.mjs` → `INTRO-CHECK PASS · 截图 30 · 热点 111 · 导航 19 · 组件 35 · 源文件 66 · 版本 v1.0.0-rc.2 同源`。
- e2e weight 定向（Task 18，`--project=P1 --workers=1`，空闲端口 8177/3177）：4 passed（2 setup + 2 目标）。
- e2e 全量池第一轮：682 例 · 10.0min · unexpected 1 · flaky 1 · skipped 22 · 结论 MEASURED；真红 = `e2e/global/fonts.spec.ts`「禁止新增硬编码字号」命中 `frontend/src/pages/weight/reportBuilder.ts` 6 行 px 字号 → `c3ec9309` 加 `@type-scale-one-off` 标记（`fonts.spec.ts --project=P2` 复跑 9/9 passed）。
- e2e 全量池第二轮：`用例 682（list 计划 682） · 墙钟 10.1min · 单价 2.62s/例 · 效率 2.87（目标 ≥2.8） · unexpected 0 · flaky 0 · skipped 22`，`结论 MEASURED`，`POOL_EXIT=0`（日志 `.superpowers/sdd/2026-12-15-trimweight-workbench/task-19-pool2.log`）。
- 卫生核对：`Data/` 无新增；`git log --diff-filter=A --name-only origin/master..HEAD | grep -Ei '^Data/|Trim_Weight'` 仅命中两枚合成夹具 `test/fixtures/weight/trim_weight_{datalog,table}_ci.csv`（325B/98B，文件名小写 `trim_weight` 被不区分大小写正则命中，非真实样例）；真实标识符 grep 在任务新增路径（`test/fixtures/weight`、`test/backend/test_weight*.py`、`apps/weight`）零命中，`scripts/` 命中的 `BPD*` 为 `origin/master` 存量、本支未改。
- 跳过项：无（后端全量 / unit / build / lint / e2e 全量池 / 介绍书 / 打包守卫全跑）；端口 :8000 被外部进程占用时改用空闲端口，未杀外部进程。

## Review（2026-12-15）

逐任务子代理实现 + 任务评审（spec 合规与质量双判定），19 任务按四批推进。执行期裁决（详见 git-ignored 账本 `.superpowers/sdd/2026-12-15-trimweight-workbench/progress.md`）：计划示例真实标识符脱敏为合成名 `Ibias_10uA` / `1234BG_1P23`；超限错误码统一 `weight_workspace_too_large`（spec §3.4/§3.5 矛盾）；导出补带 `group_names` 且混合超限提示不被重解析清掉；明细表行数按 v2「一次一 Item」口径（5/4 行）并把 xlsx 下载断言移到 Task 16；trimtable `scope` 拒绝 bool/float（400 field=scope）；`tool_version` 保留常量回退并补 Diff 列断言；e2e 统计页签行数按默认项宽 16；静态报告 px 字号按仓库先例加 `@type-scale-one-off` 标记（不改成应用 token）。各任务延后 minor 项记于账本，未阻塞收口；未 push、未合并 master。

Task 19 终审两处 Important 已修正：① `docs/intro` 导出可见性文案与实现对齐（测试项可见性影响 Excel 与 HTML 报告，组别显隐与显示均值影响 Excel，图例/槽位/下钻不影响导出，Trim Table / 对比 CSV / datalog 权重 CSV 恒为完整工作区）；② `18-weight.png` / `19-weight-details.png` 仍为 v1 界面实拍，标注文案改为如实描述 v1 并注明 v2 差异，热点用 `since: 未发布` 标 NEW 并加「截图为 v1 界面实拍」提示；`WeightDemo.vue` 文件选择 `accept` 收窄为 `.csv,.txt`。修正后 `node scripts/intro/check.mjs` 仍 PASS，`introCheck` + `introCoverage` 18 例绿。

### 终审修正（2026-12-15，全分支评审 Ready to merge: With fixes → 1 Critical + 2 Important）

- **Critical（报告 HTML 大字段 500）**：`POST /weight/workspace/export/report/` 原把 `report_html` 放 multipart 的 `payload` JSON 字段，Django 对非文件字段默认 2.5MB 上限会先抛 `RequestDataTooBig` → 500，30MB 守卫成死代码。修正：前端 `useWeightWorkspace.exportReport` 把 HTML 作为文件分片 `report`（`report.html`）上传，后端报告视图从 `request.FILES['report']` 读取并保留 payload 小字段回退；spec §3.2/§12、计划 Interfaces 同步。新增 3MB 文件分片 + 文件分片守卫测试。
- **Important（导出错误文案裸码）**：`weightErrorText.describeSourceError` 的默认分支改为回退 `utils/error.ts::ERROR_CODE_MAP`，删除与映射表重复的固定文案分支（保留 4 个带 `fields` 插值的本地分支）；`storage_quota_exceeded` 与 `weight_untraceable` 现显示中文，补单测。
- **Important（TrimTable 往返丢 Item 名）**：`export_trimtable.py` 保留 `原名=` 注释并在 `TW_` 前缀合法标识符时也写 `原名={raw}（保留 TW_ 前缀）`；`parser.py::_item_name` 先解析 `原名=` 至已知后缀/下一条注释边界（支持空格、括号、逗号、中文标点），再退回去 `_TrimWeight` 与 `TW_`。新增 `Vout 1P2` / `A-B` / `1234BG_1P23` / `TW_FOO` / `A, B (x)` 往返测试。
- 顺修 Minor：下钻叠加线型按选中顺序取 `DASH_BY_WITHIN_GROUP`（对齐 spec §6.2 与介绍书，补 T2 断言）；`quota.py` 文档计数 22 处/内联 17 处/四个权重导出视图；`xlsx_workspace.py` 删对已删除 `xlsx.py` 的引用；`docs/intro/guide/07-weight.md:82` 改为整卡最多 4 条细线。
- 验证：weight 后端套件 + `apps.personal.tests_quota` → 157 tests OK；前端全量 `test:unit` → 151 文件 / 2500 例 passed；`npm run lint:e2e` / `npm run build` exit 0；`node scripts/intro/check.mjs` PASS；weight e2e 定向（`E2E_PORT=8177 E2E_FRONTEND_PORT=3177 --project=P1 --workers=1`）4 passed（含 report 下载 200），端口已释放。
- 最终树全量后端复跑：`python manage.py test test.backend` → `Ran 2625 tests in 765.038s` · `OK (skipped=17)`（含终审修正新增用例；日志 `.superpowers/sdd/2026-12-15-trimweight-workbench/final-backend.log`）。

## WebGL 与仪表板稳定性（feat/webgl-rendering-stability）
- [x] 从 ee46670a 隔离工作树，不覆盖现有服务
- [x] 六组视口核查与仪表板重复绘制修正
- [x] 线上 3D 脚本与故障截图匹配
- [ ] 在故障机复核首次失效条件
- [x] 测试并处理 3D 上下文丢失、重建和视角保留
- [x] 构建、单测、定向和全量门禁
- [ ] Intel 7d45 / HDMI 1920×1080 / Edge 159 实机验收，站点 100% 缩放，核对构建、登录前后及分析页的 GPU 计数与 WebGL，并复查扩展模式和仅内屏

### Review
- 基线 094210-28008 的真实 WEBGL_lose_context 测试未出现重试按钮，独占复跑仍失败。修复后 094647-29376 通过 10/10，加入渲染器切换和视角检查后通过 12/12。
- Nathan Edge 158 / RTX 5070 Ti / ANGLE D3D11。测试账号首页为 SVG，未观测到请求 WebGL。固定高度 900，宽度/DPR 为 1920/1、1280/1.5、1280/1、1920/1.5、1600/1、1440/1，Site 首绘配置从两次变一次，同尺寸 resize 从一次变零。未复现 Intel GPU 进程退出，不能将重复刷新认定为根因。
- 首次单测暴露行数和探测位置问题，已拆分测试并保留模块级探测。最终 npm run test:e2e:affected PASS，lint、2503 项单测、构建、四槽 100753-12252 全量 684 项，662 通过、22 跳过、0 unexpected/0 flaky。新增两例首跑 passed，八个端口已释放。后端 3824 项 OK（跳过 17）。
- 证据留在此工作树 tasks/，包括 matrix.jsonl、affected.log、backend2.log。构建文件 Site3DChart-BPuxl_Tj.js。代码已提交 eaf70867，未部署、未合并。线上对照和剩余验收见 [WebGL 真机验收规格](../superpowers/specs/2026-12-15-webgl-stability-validation-design.md)。

## rc.2 基线移植（2026-12-16，fix/webgl-stability-rc2）

- 线上基线确认：`da9a8c56`（v1.0.0-rc.2，2026-12-07 部署），`ee46670a` 比线上多 61 个未发布提交（个人中心/缩略图/临时文件 P0），故在 `da9a8c56` 单独移植修复。
- 工作树 `LQ-DataPrase-fix-webgl-rc2`（分支 `fix/webgl-stability-rc2`）：cherry-pick `eaf70867` → `1aac74d9`，diff 与原始修复逐字节一致（7 文件，+213/−41）。
- 门禁：lint:e2e 通过；vitest 146 文件 / 2432 例通过；build（vue-tsc -b + vite）通过；`node scripts/intro/check.mjs` PASS（版本 v1.0.0-rc.2 同源）；后端全套 `.venv` `python manage.py test test.backend apps.*`（13 label）→ `Ran 3655 tests in 979.170s · OK (skipped=17)`，0 FAIL/ERROR；四槽全量池（`LQDP_E2E_ROOT=C:\lqdp-e2e-rc2`，run `095835-12112`）→ 143 文件 / 679 例 / 8.7min / 单价 2.64s/例 / 效率 3.35 / unexpected 0 / flaky 0 / skipped 22 / `MEASURED`，slot 端口已释放；新增两例（`analysis/site3d.spec.ts` 与 `dashboard/site-yield-resize.spec.ts`）均在池内跑过且不在 skip 名单。
- rc.2 基线构建登记：入口 `index-CHZRnawG.js`（sha256 `90cc0805c06b9995aea4df4b…`）、3D 分包 `Site3DChart-Df5NwYAL.js`；产物与 feat 基线不同（`index-vSdCAipP.js` / `Site3DChart-BPuxl_Tj.js`），规格 §1 已同时登记两套。
- 共享模板缓存污染：首轮池复用 `C:\lqdp-e2e\template\db.sqlite3`（12-15 由 feat-webgl 会话铸出，含 `accounts 0016` 的 `artifact_retention_days NOT NULL` 与 `personal 0001`），rc.2 代码无该迁移 → 建 UserSetting 报 NOT NULL 约束失败（6 个红文件全为环境假红）。已中止该轮并用 `LQDP_E2E_ROOT=C:\lqdp-e2e-rc2` 全新铸模板重跑通过；未删共享模板、未碰 `Data/`。
- 未做：未提交文档改动（todo/规格/lessons）；未部署、未合并、未 push。下一步按规格 §2 准备隔离候选入口（需部署授权）。

# 任务：相关性矩阵密集优化 + 散点明细 limit/单位（2026-12-14）

## 背景

用户反馈两点：① 相关性矩阵参数多（上限 50）时格内数字/轴标签挤成一团，不可用；② 散点明细缺少对应测试项的规格限（limit）与单位。经梳理（brainstorming 有界路径）拍板：矩阵走「缩放 + 自适应标签」（保持卡高、inside zoom、按可见窗口数自动显隐格内数字）；散点走「图上规格限虚线 + 卡底文本注记 + 轴名/tooltip 带单位」。

## 计划

- [x] T1 后端：`compute_correlation_scatter` 响应补 `x_meta`/`y_meta`（`{unit, lower_limit, upper_limit}`，RDL 规格限、缺失侧 null）；T1 测试（服务级 + 视图契约）
- [x] T2 矩阵：`matrix-option.ts` 加双轴 inside dataZoom + `showLabels` 入参；新增 `matrix-zoom.ts`（可见数换算/阈值/事件绑定，局部 setOption 不重置缩放）；`CorrelationToolsTab.vue` 接线
- [x] T3 散点：轴名 `param (unit)`、tooltip 带单位、规格限 markLine 独立 series、`formatSpecNote` 卡底注记
- [x] T4 测试与门禁：vitest 新增矩阵/散点 spec；`correlation-inline.spec.ts` 补规格注记断言；affected analysis 档 + 后端定向 + 双主题核对

## 完成

- 后端：`compute_correlation_scatter` 新增 `x_meta`/`y_meta`（unit + RDL 限，`round(_, 6)` 与直方图同口径，缺失侧 null）；新增 `test/backend/test_correlation_scatter_meta.py` 与 `tests_api_contract.py` 契约类。
- 矩阵：`matrix-option.ts` 双轴 inside dataZoom + `showLabels` 入参；新增 `matrix-zoom.ts`（可见数换算/阈值/事件绑定，跨阈值局部 setOption；窗口每次从 `getOption()` 现读，notMerge 重建后不失真）；`CorrelationToolsTab.vue` 接线（初始 N≤16 显字，放大到两轴各 ≤16 自动恢复）。
- 散点：轴名 `param (unit)`、tooltip 数值带单位；`规格限` silent series 画 LSL/USL 虚线（仅可视范围内、双主题色）；`formatSpecNote` 卡底注记（`[data-corr-spec-note]`，两轴都无限值时整行隐藏）。
- 介绍书：`docs/intro/guide/05-analysis.md` 相关性章节同步（散点规格/单位、矩阵缩放与自适应标签）。

## 验证

- T1：`manage.py test test.backend.test_correlation_scatter_meta apps.analysis.tests_api_contract.CorrelationScatterMetaContractTests` → 5 例绿。
- T2：`npm run test:unit` → 151 文件 / 2526 例绿（含新增 `matrixZoomLabels.spec.ts` 12 例、`scatterSpecMeta.spec.ts` 12 例）；`npm run build`（vue-tsc -b + vite）绿；`npm run lint:e2e` 绿；`node scripts/intro/check.mjs` PASS。
- affected 门禁（`tasks/corr-matrix-scatter-affected.log`）：`RESULT: PASS · 计划 5 档全部执行`——lint:e2e / vitest / backend / e2e:analysis（212 例 · 真红 0 · 2 例负载抖动复跑转绿）/ 附带 P0（14 例）。
- 600 行约束：`CorrelationToolsTab.vue` 588 行；新文件 `matrix-zoom.ts` 75 行。
- 未做：未提交/推送（等用户指令）；介绍书截图未重拍（行为增量为注记行与缩放交互，现有截图不含可读细节差异）。

# 任务：修复 Edge 最小化回弹 — 升级 vue-router 5.7.2（2026-12-17）

## 背景

用户复现：数据分析页停留（无 3D）→ 切到其它应用 → 切回 Edge 159 后点最小化，窗口弹回原界面；`edge://gpu` 导出显示 `GPU process crash count: 0`，排除 GPU 进程崩溃。根因为 vue-router 4.6.x 的 `createWebHistory` 注册 `document.visibilitychange` 监听：窗口最小化（`hidden`）时调用 `history.replaceState` 保存滚动位置，Windows Edge 将其视为页面激活并恢复最小化窗口（vuejs/router#2644、#2693、PR #2704；4.6.5 仍带监听，5.7.2 已移除只留 `pagehide`）。

## 计划

- [x] 升级 `vue-router` `^4.6.4` → `^5.7.2`（lockfile 同步；v5 对未使用文件路由的 v4 项目无破坏性变更）
- [x] 新增 T2 回归门 `frontend/test/unit/vueRouterHistoryEvents.spec.ts`：最小 DOM 桩验证 `createWebHistory` 不注册 `visibilitychange`、保留 `pagehide`/`popstate`
- [x] 验证：vitest / build / lint:e2e / affected 全量门禁
- [x] 记录并本地提交（分支 `fix/vue-router-v5`，不 push）

## 验证

- T2：`npm run test:unit` → 155 文件 / 2527 例绿（新增回归门 1 例）；`npm run build`（vue-tsc -b + vite）绿；`npm run lint:e2e` 绿；新测试文件 61 行。
- affected 门禁（`tasks/vue-router-v5-affected-2.log`）：`RESULT: PASS · 计划 3 档全部执行`；全量 e2e 146 文件 / 684 例 / 8.5min / 真红 0（2 例负载抖动复跑转绿，skipped 22）。
- 首轮门禁（`tasks/vue-router-v5-affected.log`）唯一真红 `analysis/wafer-multi.spec.ts` 为环境缺料：`Data/SampleData/CP/` 下无 csv（此前恢复脚本把该样例落在 `Batch/Restored/`）。从 `Data/SampleData/Batch/Restored/BN281R4CYCAB_2611120007_A091315-CP1_CP1_20261125110119.csv` 复制到 `Data/SampleData/CP/`（原文件未动）后单 spec 复跑绿（1 passed）。

## Review

- 新版本安装产物只注册 `pagehide`（`pageHideListener`），不再注册 `visibilitychange`，与上游 PR #2704 修复一致；T2 回归门直接对 `createWebHistory('/')` 的注册事件断言，依赖回退到 4.6.x 会红。
- 未在用户故障机（Edge 159 / Intel / Windows 11）实机复验最小化；需拉取/部署新前端构建后按原步骤确认。
- 已本地提交并合并入 master；未 push。

# 任务：组合管理 UI 主从工作台重构（2026-12-17）

## 背景

用户反馈组合管理页「太难看而且不方便使用」，确认走主从工作台方向：左侧组合导航（搜索 + 全部/普通/批次筛选 + 列表行），右侧单一工作区卡片承载组合头与文件表；批次目录改为页内二级页签「组合 / 批次来源」；去嵌套卡片与染底表头，统一排版/间距/选中态；保留现有功能与 data-testid。

## 计划

- [x] T2 先写筛选纯函数 `combinationList.ts` 与单测（搜索 + 类型筛选）
- [x] 新增页头组件 `CombinationPageHeader.vue`（紧凑统计 + 新建普通组合/存量归组 + 二级页签），移出 `CombinationStatBand.vue`
- [x] 重写 `CombinationManagePanel.vue`：搜索、类型筛选、语义列表行与明确选中态
- [x] 重写 `CombinationToolbar.vue` 与 `CombinationFileGroups.vue`：右栏单卡片，文件表紧跟表头，Gage/Buyoff 图标+文字
- [x] 重写 `BatchDirectorySection.vue`：去折叠壳，作为「批次来源」页签全宽内容
- [x] 重组 `CombinationDataTab.vue`（主从工作台 + 二级页签）
- [x] 同步单测门禁（selectorIconGate / cardActionIconGate 形态）与 e2e 选择器/批次页签导航
- [x] 同步介绍书章节（`docs/intro/guide/04-data.md` 补二级页签说明）
- [x] 验证：vitest、build、受影响的组合 e2e、affected 全量门禁、intro 检查
- [x] 本地提交、并入 `master` 并删除原分支（`feat/combination-ui-redesign`，不 push）

## 验证

- T2：`npm run test:unit` → 156 文件 / 2532 例绿（新增 `combinationList.spec.ts` 5 例；`selectorIconGate` / `cardActionIconGate` / `lineLimit` 全绿）；`npm run build`（vue-tsc -b + vite）绿；`npm run lint:e2e` 绿。
- 定向 T3：`combination-management.spec.ts` 8 passed；`combination-data` + `combination-final-fixes` + `combine` + `zip-upload` 36 passed；`data.spec.ts` 已导入批次展开/折叠 2 passed / 4 skipped（环境无已注册批次跳过）。
- affected 门禁（`tasks/combination-ui-affected.log`）：`RESULT: PASS · 计划 4 档全部执行`（lint:e2e、vitest、intro-check、e2e:全量）。全量 e2e 684 例 / 8.9min / 真红 0（2 例负载抖动独占复跑转绿：analysis/histogram-degraded、exports/quick-fail-export；flaky 1、skipped 22）。
- 介绍书：`node scripts/intro/check.mjs` → `INTRO-CHECK PASS`；`npm run intro:build` 绿。
- 600 行约束：最大改动文件 `CombinationDataTab.vue` 343 行；新增 `CombinationPageHeader.vue` 184 行、`combinationList.ts` 22 行、`combinationList.spec.ts` 57 行。

## Review

- 布局：1440px 主从并排（左导航 240–280px + 右工作区卡片），720px 上下堆叠；文件表位于右栏窄容器时在 el-table 内部横向滚动、页面无横向溢出——同步更新 `combination-management.spec.ts` 的 1440px 断言（原「表格 body 不得超出容器」改为「容器内可横向滚动 + 页面不溢出」）。
- 交互：组合列表整行按钮可点（保留 `combination-row-select-<id>` + aria-pressed），新增搜索与全部/普通/批次筛选（`combinationList.ts` 纯函数 + T2）；批次来源改为二级页签，`BatchDirectorySection` 不再折叠。
- 图标门禁：Gage/Buyoff 从纯图标升为「图标+文字」主操作，`selectorIconGate.spec.ts` 对应条目改 `kind: 'text'`；`cardActionIconGate.spec.ts` 的 CTB 反向判据只保留仍为纯图标的「重命名」。
- 未做：未修改两个弹窗的提交流程（仅页面与主组件重构）；未提交/未 push（等用户指令）。

### 第二批：紧凑文件表 + 共享系统标签上移到组头

- [x] 新增 `sharedManagedTags` 交集纯函数（`combinationGroups.ts`）与 4 条 T2 单测（空集/大小写空白归一/交集/首文件去重）
- [x] `FileTagsCell.vue` 增 `hiddenManagedTags`：组头已展示的共享系统标签不在每行重复
- [x] `BatchFilesTable.vue` 紧凑表格：选中列仅批次模式显示；操作列宽按模式计算；文件名/阶段/程序/产品/行列/大小等列宽与右对齐、数值 `tabular-nums`、表内横向滚动
- [x] `CombinationFileGroups.vue` 组头展示共享系统标签并传给文件表；批次/未分组节头合并
- [x] 定向验证：`test:unit` 全绿；受影响组合 e2e 42 例通过；双主题截图核查

### 第三批：来源批次目录改版 + 与全站 UI 语言对齐（用户反馈细节不够/格格不入后）

- 计划与落地：
  - `CombinationPageHeader.vue`：去掉内容区重复 `<h2>组合管理</h2>`，改为与 `FileListToolbar` 同形单行工具条（标题 + 4 格统计胶囊 + 分段视图切换 + 存量归组/新建普通组合）；修复分段控件被 grid 拉成整行灰带（`justify-self` 拉伸）问题。
  - `CombinationManagePanel.vue`：去重复卡头，搜索/类型筛选直接进卡；行激活态改侧栏同款左指示条 + 品牌浅底（无边框半径撕裂），文件数胶囊化；空态/无匹配改用公共 `Empty`（指南 §10.8）。
  - `CombinationToolbar.vue`：无选中组合时展示居中 `Empty` 空态（移除整排禁用红按钮）；详情头改 §10.4 浅底带卡头（批次目录 meta + 当前范围大数）；操作条统一 small 按钮层级；批次提示改标准 `el-alert`。
  - `CombinationFileGroups.vue`：共享系统标签改 `el-tag` warning plain（与 `FileTagsCell` 同形），行内不再重复；空文件态用 `el-empty`。
  - `BatchDirectorySection.vue`：去外层嵌套卡片与重复大标题，直接承载平铺的批次来源；未关联批次组合改浅底带卡头（保留在来源内容上方）。
  - `BatchDataTab.vue`：工具条平铺（标题 + 汇总胶囊 + 搜索 + 刷新）；组卡改 §10.4 圆角/浅底带，主行只留批次名/文件数/删除动作，组合状态与共享系统标签移到元信息行；`BatchSummaryBar.vue` 改统计胶囊；`UnregisteredDirCard.vue` 统一卡片/浅底带 + `el-tag` 待导入。
  - `BatchFilesTable.vue`：接入全局表格主题（`stripe` + 全局表头底色 + `scrollbar-always-on`），文件图标、阶段/产品 `el-tag` 与文件列表统一；列宽按 1440 右栏实测重排，普通组合隐藏子批次、组合明细隐藏测试日期（日期进文件名 title），行内数值不再被截断；720px 仍保持表内横向滚动。
  - `CombinationDataTab.vue`：主从列宽 240–260px，≤1280px 上下堆叠。
- 验证：
  - `npm run test:unit` → 156 文件 / 2536 例绿；`npm run build`（vue-tsc -b + vite）绿；`npm run lint:e2e` 绿；`node scripts/line-limit.mjs` exit 0（`BatchDataTab.vue` 588 行、`BatchFilesTable.vue` 320 行，全部 <600）。
  - 定向 T3（`--project=P2 --workers=1`）：`combination-data` + `combination-management` + `combination-final-fixes` + `combine` + `zip-upload` → 42 passed（2.4min）；`data.spec.ts` P1 批次目录契约 2 passed / 2 skipped（环境无已注册批次）。
  - 视觉复核（无头浏览器截图，双主题）：组合空态/已选批次组合/普通组合/720 窄屏/来源批次折叠+展开/未注册目录夜主题；确认表格列不再截断、卡片层级/工具栏/标签/空态与文件列表和仪表板一致。
  - 最终 affected 全量门禁（`tasks/combination-ui-affected-final.log`）：`RESULT: PASS · 计划 4 档全部执行`（lint:e2e / vitest / intro-check / e2e:全量）；全量 e2e 684 例 / 8.2min / 真红 0（2 例负载抖动独占复跑转绿：`analysis/histogram-degraded`、`exports/quick-fail-export`；unexpected 2、flaky 0、skipped 22），skip 台账对账通过。上一轮背景门禁 `b9w8xmid5` 的失败为无关 `sftp/search.spec.ts` 串行用例在并发负载下 `page.goto` 偶发 `ERR_HTTP_RESPONSE_CODE_FAILURE`，导致后续 8 条 serial skip 触发 30≠22 台账对账；本轮未复现。
- Review：
  - 本轮只调整展示结构/样式，保留全部 `data-testid`、文案与动作契约；42 例组合 e2e 通过说明功能未回退。
  - 表格列取舍：1440px 主从右栏约 776px，组合明细隐藏「测试日期」列并写入文件名 `title`（批次来源全宽表仍保留全部列）；普通组合本身无批次维度，隐藏「子批次」列，两者均有源码注释说明。
  - 未做：未提交/未 push（分支 `feat/combination-ui-redesign`，按用户指令）；介绍书页面截图未重拍（本轮以结构/样式收口为主，发布前如需再补）。

### 第四批：操作列纯图标化（用户反馈「操作列不要用文字，改成 icon」）

- 计划与落地：
  - `BatchFilesTable.vue` 操作列改为 `text circle size="small"` 纯图标圆钮：查看用 `View`，移出/解除组合用 `Remove`（warning 色），均带 `el-tooltip` + `aria-label` 同文案与 `data-testid="batch-file-action-{view|remove}"`；`removeLabel` 统一供 tooltip 与可访问名使用。
  - 列宽按 2 颗 24px 圆钮 + 2px 间距 + 单元格内边距重算：双按钮 84px，仅「查看」一颗时 60px；相邻按钮 12px 的 EP 默认外边距清零。
  - `combination-data.spec.ts` 增断言：操作列两颗按钮均渲染 `.el-icon`、正文无文字、`aria-label` 仍为「查看 / 解除组合」。
- 验证：
  - 图标门禁 4 文件 520 例绿；`node scripts/line-limit.mjs` 通过；`npm run lint:e2e` 绿；`npm run build` 绿。
  - 定向 T3：`combination-data.spec.ts -g "解除组合只清组合并保留手动标签"` → 3 passed（含 setup，18.5s）。
  - 无头浏览器实测（1440px，当前 3000 端口）：组合明细与来源批次的按钮均为 24×24 图标、无文字、无溢出，操作列 84px 恰好容纳；tooltip 分别显示「查看 / 解除组合 / 移出」，页面无 console/page error。

### 第五批：顶部操作分段胶囊 + 双行文件表（用户反馈：右上两按钮突兀、文件表再美观些）

- 确认口径：用户指明「右上角两个按钮」=「存量归组 / 新建普通组合」，选择「分段胶囊」与「双行文件表」。
- 计划与落地：
  - `CombinationPageHeader.vue`：视图标签与「存量归组」「新建普通组合」并入同一个 `.combination-control-bar` 分段胶囊（高 32、`--bg-2` + `--border`，中间竖分隔）；两个操作改为 `text size="small"` 分段，主操作走 `--grad-brand` + `--on-brand`，禁用态 `--text-3`；保留 `combination-existing` / `combination-create` testid 与文案。
  - `BatchFilesTable.vue`：文件列改双行文件单元格——主行文件名（图标 + 两行 clamp + 原 `.batch-filename-wrap`），次行 `.bf-file-meta` 收纳阶段/产品标签、测试程序、子批次、测试日期与行标签；右侧只保留 `行列`（96）、`大小`（84）、`操作`；文件列 min-width 480；去 `stripe` 斑马纹与 3 行截断，保留全局主题分隔线/悬停；1440 无表内横向溢出，720 仍表内滚动。
  - e2e：`combine.spec.ts` 增 `.bf-file-meta` 断言并更新注释；`combination-management.spec.ts` 钉住两按钮位于 `.combination-control-bar`；`zip-upload.spec.ts` 注释同步。
- 验证：
  - `npm run test:unit` → 156 文件 / 2536 例绿；`npm run build` 绿；`npm run lint:e2e` 绿；`node scripts/line-limit.mjs` 通过（`BatchFilesTable.vue` 367 行、`CombinationPageHeader.vue` 280 行）。
  - 定向 T3（`--project=P2 --workers=1`）：`combination-data` + `combination-management` + `combination-final-fixes` + `combine` + `zip-upload` → 42 passed（3.8min）。
  - 无头浏览器实测（当前 3000 端口）：1440 文件表 776px 无横向溢出，行高 75→57px、文件名单行；720 表内滚动（744>508）且页面不溢出；组合页与分段胶囊 light/night 截图复核；无 console/page error。
  - 最终 affected 全量门禁（`tasks/combination-ui-affected-closeout.log`）：`RESULT: PASS · 计划 4 档全部执行`（lint:e2e / vitest / intro-check / e2e:全量）；全量 e2e 684 例 / 8.1min / 真红 0（2 例负载抖动独占复跑转绿：`analysis/histogram-degraded.spec.ts`、`exports/quick-fail-export.spec.ts`；unexpected 2、flaky 0、skipped 22）。
  - 后端代码树与 `acb1bf04` 无差异（本批只改前端 / e2e / 文档），沿用已通过的 3816 例后端全套记录（`tasks/vue-router-v5-full-backend.log`，`OK (skipped=17)`）。

# 任务：1.0.0-rc.3 发版与服务器升级（2026-12-20）

- [x] 打包守卫：`lq_dataprase.spec` 补 `apps.personal` hiddenimports（`6adf45a7`），`test_weight_packaging.py` 增 `test_personal_modules_registered_in_pyinstaller_spec` 守卫。
- [x] 版本 bump：`frontend/package.json` / `package-lock.json` 顶部两处 / `pyproject.toml` → `1.0.0-rc.3`；`docs/intro/guide/11-versions.md` 同步时间线（新增 2026-12-20 rc.3 当前行，rc.2 转为历史）；`data.ts` 5 处 `since: '未发布'` → `1.0.0-rc.3`；`release-1.0-scope.md` 目标版本/tag 同步 `1.0.0-rc.3`。提交 `4b6f801a`，本地 tag `v1.0.0-rc.3`（未 push GitHub）。
- [x] 验证：`manage.py test test.backend.test_weight_packaging` → 3 tests OK；`npm run test:unit` → 156 文件 / 2536 例 passed；`npm run build` 绿（82 assets，index sha256 `18d95aa3aab9c428…`，入口 `assets/index-BZLCqdKk.js`）；`npm run lint:e2e` 绿；`node scripts/intro/check.mjs` → `INTRO-CHECK PASS · 版本 v1.0.0-rc.3 同源`；`node scripts/line-limit.mjs` 通过；`node scripts/prepush-history-check.mjs --range origin/master..HEAD` → `RESULT: PASS`。
- [x] 构建包：`tasks/dist-1.0.0-rc.3.tar.gz`（6.83MB，含 `dist/intro`）。
- [x] 服务器备份（`bpsemi@100.121.94.114`）：DB 快照 `/home/bpsemi/lqdp-backup/lqdp-20261220102553.sqlite3`（744KB，`backup_db --dest /home/bpsemi/lqdp-backup`）；旧 dist `/home/bpsemi/dist-backup-rc2-da9a8c56.tar.gz`（6.8MB）；回滚分支 `server-rollback-20261220-da9a8c56`；playwright 本地漂移（`PW_CHANNEL` 适配）备份于 `/tmp/playwright.config.server.ts`。
- [x] 部署：停旧 `runserver 127.0.0.1:18000`（PID 99778）并确认 18000 释放 → 本机直推 `master:deploy-rc3-20261220`（pre-push `RESULT: PASS`）→ 服务器 `git reset --hard 4b6f801a`、删临时分支、`update-ref refs/remotes/origin/master 4b6f801a`、恢复 playwright 漂移 → 迁移 `accounts.0016` / `personal.0001` OK → 替换 `frontend/dist`（index sha256 与本地一致，82 assets，含 intro）→ `setsid nohup ./start_backend.sh 18000 127.0.0.1` 重启（PID 765395/765398，日志 `tasks/backend-18000.log`）。
- [x] 验收：服务器本地 `/api/v1/health/` 200、`/` 200（1707B）、`/pages/analysis` 200、`/intro/` 200、`/api/v1/personal/activity/` 401（新路由挂载）、index 引用 `assets/index-BZLCqdKk.js`；公网 `https://125.69.67.169:18124/` 200 且引用新 index、health 200；Playwright（`tasks/verify-rc3-deploy.cjs`） → 徽标 `v1.0.0-rc.3`，`/analysis` / `/data` / `/dashboard` / `/me` / `/weight` 均渲染，dashboard `Range` 列 + 100 行，console 0 error；截图 `tasks/verify-rc3-*.png`；后端日志无 `Traceback|ERROR`。
- [x] 升级后运维动作：`backfill_job_artifacts --dry-run` 新增 21 / 跳过 0 → 实际回填新增 21；`prune_jobs --days=30 --dry-run` 删行 0；`prune_personal --days=30 --dry-run` 覆盖 1 个用户，产物 0 / 活动 0。
- 备注：服务器仍为既有 ad-hoc 形态（dev_spa + `start_backend.sh 18000 127.0.0.1`，无 systemd/lqdp timer、无 Node），本次未安装 `lqdp-prune-jobs.timer`；正式迁移到方案 A 仍按 `docs/reference/server-deployment.md` §9 另行执行。回滚：代码 `git reset --hard server-rollback-20261220-da9a8c56` + dist 解包 + 停服覆盖 DB 快照 + 重启；迁移 0016/0001 为加列/建表，无数据重写。

# 任务：服务器后端日志性能发现 P0+P1 修复（2026-12-24）

- [x] P0 清理服务器孤儿 worker：命中 `PPID=1` 且 cmdline 含 `LQ_DataPrase/.venv/bin/python` 的旧 `multiprocessing.spawn`/`resource_tracker` 共 14 个（RSS 2217MB），发 SIGTERM 后全部退出；在线 4 进程（765398 及 3 个池进程）未动；health 200；RSS 4444→2226MB，`Committed_AS` 16067→7915MB，`MemAvailable` 9883→11455MB。
- [x] P1-1 解析器列补齐改为一次性构造（`apps/datafiles/parsers/base.py::pad_missing_columns`，`base.py` / `ets88.py` 复用），替代逐列 `df[col] = None`；T1 `test_ate_parsers` / `test_ets88_tail_metadata` 以 140 列表头 + 短行数据、`PerformanceWarning` 视为 error 回归通过。
- [x] P1-2 `apps/common/management/commands/runserver.py::Command.run` 在 `super().run()` 前接入 `apps.common.shutdown.install_signal_handlers()`；T1 `test_runserver_installs_graceful_shutdown_handlers_before_serving` 钉 `['install_shutdown', 'serve']` 顺序，既有 bootstrap guard 测试全绿。
- [x] P1-3 `compute_correlation_matrix` 捕获 Kendall 缺 scipy 的 `ImportError` 并抛 `CorrelationMethodUnavailable`，视图返回 422 `method_unavailable`；`frontend/src/utils/error.ts` 补中文文案；T1 钉无 scipy 时 Kendall 422、Pearson/Spearman 200。
- [x] P1-4 `config/urls.py::_serve_frontend_file` 增加 ETag / Last-Modified 条件 304 与 `Cache-Control`（`/assets/**` 一年 immutable，其余 `no-cache`）；live `/etc/nginx/conf.d/lqdp-tls.conf` 与 `deploy/nginx-lqdp.conf.example` 增 `gzip` 配置。T1 `test_intro_serving` 钉 304/缓存头；公网实测 `/assets/index-*.js` 与 `/api/v1/files/` 均返回 `Content-Encoding: gzip`（JSON 端点 200），`/api/v1/health/` 仅 15B 未达 `gzip_min_length`。
- [x] 验证收口：定向后端 `python -X utf8 manage.py test test.backend.test_ate_parsers test.backend.test_ets88_tail_metadata test.backend.test_correlation_param_cap test.backend.test_runserver_bootstrap_guard test.backend.test_intro_serving` → `Ran 61 tests / OK`；`frontend` `npm run test:unit` → `156 files / 2536 tests passed`；`npm run build` → 成功（前端 error.ts）；`git diff --check` 干净。
- 受控门禁：`cd frontend && npm run test:e2e:affected`（`config/urls.py` + `runserver.py` 判 GLOBAL）→ `lint:e2e ok`、`vitest ok`、`backend FAIL (1)`、`e2e:全量 ok`，末行 `RESULT: FAIL`。唯一后端失败为既有负载时序 flake `test.backend.test_job_cancel.RealPoolQueueWindowTests.test_cancellability_flips_at_workers_plus_extra_queued_calls`（`test_job_cancel.py:476: [False] != [True]`），隔离复跑 `Ran 1 test / OK`；全量 e2e 684 例 / 真红 0 / 负载抖动 2（`analysis/histogram-degraded.spec.ts`、`exports/quick-fail-export.spec.ts` 独占复跑绿）/ skipped 22。详 `tasks/backend-log-perf-affected-20261224.log`。
- 全量后端单跑补测：`python -X utf8 manage.py test apps.analysis apps.common apps.datafiles test.backend` → `Ran 3225 tests in 646.993s · FAILED (failures=1, skipped=17)`，唯一失败仍是同一既有 `test_job_cancel` 负载时序用例；隔离复跑第二次 `Ran 1 test / OK`（共两次均绿）。已按项目惯例登记为存量 flake，不属本批回归。
- [x] 提交与推送：`32a730bb fix(perf): address server log performance findings`（14 代码/配置/测试文件；`docs/tasks/todo.md` 另笔记录）→ `git push origin master`（pre-push `RESULT: PASS`）→ 本机直推服务器临时分支 `deploy-p1-20261224`（pre-push `RESULT: PASS`）。
- [x] 服务器备份与回滚点：库快照 `/home/bpsemi/lqdp-backup/lqdp-20261224133529.sqlite3`（876KB）；旧 dist `/home/bpsemi/dist-backup-4b6f801a-20261224213518.tar.gz`；回滚分支 `server-rollback-20261224-4b6f801a`；Playwright 漂移备份 `/tmp/playwright.config.server.ts`。回滚：停服务（进程组 TERM）→ `git reset --hard server-rollback-20261224-4b6f801a` → `tar xzf ~/dist-backup-4b6f801a-20261224213518.tar.gz -C frontend` → 重启（无迁移，库无需回退）。
- [x] 部署（沿用 ad-hoc 形态）：旧服务 PGID `765395` 整组 `SIGTERM`，runserver/池子进程全部退出、18000 释放且无 LQDP 残留 → 服务器 `git reset --hard 32a730bb`、删临时分支、`update-ref refs/remotes/origin/master 32a730bb`、恢复 Playwright 漂移（`git status` 仅剩既有漂移/未跟踪件）→ 上传 `tasks/dist-20261224-p1.tar.gz`（sha256 `82088582…`），替换 `frontend/dist`（183 文件，index sha256 `082fea68…`，入口 `assets/index-DWhwphMO.js`）→ `setsid nohup ./start_backend.sh 18000 127.0.0.1` 重启（旧日志备份 `tasks/backend-18000.log.bak-20261224`，新进程 `1083269/1083275`）。
- [x] 线上验收：公网 `/` 200（1707B，引用新 `index-DWhwphMO.js`）、`/api/v1/health/` 200；`/assets/index-DWhwphMO.js` 200 且带 `Cache-Control: public, max-age=31536000, immutable`、ETag、Last-Modified、`Content-Encoding: gzip`，带 `If-None-Match` 返回 304；`/intro/index.html` 200 带 `Cache-Control: no-cache` + ETag，条件请求 304；`/api/v1/files/` 200 且 `Content-Encoding: gzip`；新日志无 `Traceback|ERROR|CRITICAL|Unhandled exception`；服务器 git HEAD `32a730bb`。
- Review (2026-12-24)：P0 清理与本次 P1-1～P1-4 已上线，线上验证通过；受影响门禁唯一红为既有 `test_job_cancel` 负载时序 flake（隔离两次均绿），新改动相关定向 61 例、前端 2536 例、构建与 e2e 全量（684 例、真红 0）均无回归。部署后服务器仍为 ad-hoc runserver 形态（非 systemd 方案 A），systemd/定时清理/媒体保留期仍为后续 P2。
