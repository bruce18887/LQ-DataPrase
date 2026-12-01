# UI 图标化改造实施计划（文字/emoji → 真 SVG）

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把 `frontend/src` 里 76 行 emoji、~14 处 Unicode 字形、以及 §3 那批重复性纯文字按钮，换成 `@element-plus/icons-vue` 真 SVG 组件或少量自制 SVG，并把「零 emoji + 图标按钮必带 aria-label」提成全局门禁。

**Architecture:** 不新造视觉范式——行内操作列走 `FileRowActions` 四要素、工具条 CTA 走「图标+文字」、导航/页签走 `<component :is="icon">`（`Sidebar.vue` 同款）、自制 SVG 走 `pages/weight/` 那套 24 栅格 stroke 风格并收拢到新建的 `src/components/icons/`。测试承重从「逐文件零 emoji 断言」升级为全局 T2 静态闸。

**Tech Stack:** Vue 3 SFC、Element Plus 2.3.2（`@element-plus/icons-vue` 2.3.2，293 命名导出，**已装，零新依赖**）、Vitest（T2）、Playwright（T3）。

---

## 依据文件（按权威性排序）

| 文件 | 角色 |
|---|---|
| `probe.local/ui-scan/UI图标化分析.md` | 原始分析（本计划的字形/图标映射来源）。gitignored，只读 |
| `probe.local/ui-scan/audit-report.md` | **对照 cf0cef74 的实测审计**——本计划里所有与原文档不一致的行号/结论都以它为准 |
| `probe.local/ui-scan/e2e-impact.md` | 自动扫描的 e2e 选择器影响面（66 文件 / 49 条 emoji-in-name + 标签命中行）。改产品码前先在其中 grep 自己的字符串 |
| `docs/reference/testing-gates.md` | 分层与门禁档位的唯一事实来源 |
| `.claude/CLAUDE.md` | 600 行红线、双主题、测试纪律 |

## Global Constraints（每个 task 都受约束，reviewer 按这些判）

1. **TDD 严格先行**：每个改动先写/改断言到**目标态**，跑出 RED，再改产品码转 GREEN。禁止先改码再补测试。
2. **e2e 断言同批改**：本批删掉/改掉的文案，其 e2e `getByRole(name)`/`getByText`/`hasText` 断言必须在**同一 commit** 改完。绝不留红给下一批。
3. **D 档文字不动**（原分析 §5）：对话框页脚 取消/确定/保存、带计数或动态文案的 CTA、`el-radio-button` 分组、`el-tag` 状态读数、审计页时间快捷档（今日/近 7 天/近 30 天）、破坏性动作确认位（删除组合/删除批次）、筛选浮层页脚（`ColumnHeaderFilter` 清除筛选、`AuditLogPage:114` 重置）、页面级一次性动作（开始检查/确定组合/开始导入/新建普通组合/创建批次组合/保存资料/修改密码/放弃修改/新增账号/导出 Sigma Limit/下载并解析/更改连接方式/导出 CSV/登 录）。
4. **不新造范式**：
   - 行内操作列 → `text circle size="small"` + `aria-label` + `data-testid` + tooltip **同文案**（锚 `pages/data/components/FileRowActions.vue:4/26/38/48`、`pages/admin/components/UserRowActions.vue:4–63`）。
   - 工具条/主 CTA → `<el-icon><X /></el-icon> 文字`（锚 `pages/data/components/FileListToolbar.vue:88–122`）。**加图标，不删文字。**
   - 导航/页签 → `<component :is="item.icon" />` + `aria-label`（锚 `components/layout/Sidebar.vue:37–64`）。
5. **图标字形语义全站唯一**：`Delete`=回收站（文件列表已占）、`Close`/`×`=关闭、`Remove`(⊖)=清空、`Select`=全选、`SemiSelect`=反选、`Refresh`=刷新、`RefreshRight`=重试、`RefreshLeft`=重置/恢复默认、`ArrowUpBold/ArrowDownBold`=上移/下移（**不用 `SortUp/SortDown`**，数据表排序已占）。2026-09-06 的教训：`⤓` 与下载箭头近形被误读（`docs/tasks/lessons.md:241–242`）。
6. **双主题（light + night）必查**：图标一律 `currentColor`，不写死色；对比度不够时用 `--text-2`，**不要用 `--text-3`**（2026-11-29 实测 `--text-3` 在白底对比度 2.54 → 改 `--text-2`）。emoji 换 SVG 的净收益之一就是吃 `currentColor` 与 `--brand`，换完不许再留任何彩色位图字符。
7. **600 行红线**（`.claude/CLAUDE.md`）：图标化本身应**净零增行或减行**（同行替换）。高危文件（当前行数）：`pages/data/components/FileListTable.vue` 559、`pages/data/BuyoffForm.vue` 524、`pages/data/DataManagement.vue` 520、`pages/admin/AuditLogPage.vue` 507、`pages/admin/AdminFiles.vue` 501、`pages/data/components/BatchDataTab.vue` 500。每个 task 提交前跑 `npx vitest run test/unit/lineLimit.spec.ts` 必须绿；若必须超线，按 lesson「先外移等量代码再接线」拆，**不许往 `EXEMPT` 加新条目**。
8. **图标供给**：`@element-plus/icons-vue` 谁用谁 import（`src/components/common/README.md:18`），**不引第三方图标库、不全局注册**。本计划已核验：下文点名的每一个 EP 图标名都在 2.3.2 的 293 导出里。
9. **验收四层判据**（照搬 2026-11-29 Task 10，`e2e/admin/admin.spec.ts:448–470`）：① N 颗 `data-testid` 都渲染 ② `aria-label` 与 tooltip 同文案 ③ 点下去仍能打开原弹窗/触发原动作 ④ 状态翻转后图标语义跟着翻。**图标化最容易坏的不是配色，而是行内入口丢了 / 绑到别的行 / 只画不接。**
10. **每 task 提交前检查集**（在 worktree 根）：
    ```bash
    cd frontend && npx vitest run && npm run lint:e2e && npm run build
    ```
    再跑本 task 点名的 e2e 文件：`node scripts/e2e_pool.mjs --slots=2 -- <spec 路径...>`（**一条 bash 只跑一个 playwright 档位**，testing-gates §1；跑前 `netstat -ano | grep LISTENING` 确认端口空闲；    **判绿取的结论行随命令不同**（Task 6 实测纠正）：`npm run test:e2e:affected` 与夜跑打的是末行 **`RESULT:`**；**直连 `node scripts/e2e_pool.mjs` 打的是 `[pool] 结论 <verdict>`**（如 `MEASURED`），它不打印 `RESULT:`。两者的 `$?` 都不可信。
    ⚠ **spec 路径必须写成裸 `e2e/<模块>/<文件>.spec.ts`，不是 `frontend/e2e/...`**（Task 1 实测：`e2e_pool.mjs:58` 的 `bare()` 只剥 `^e2e/`，带 `frontend/` 前缀会让 `--list` 数出 0 计划、fail-closed 拒起跑）。命令从仓库根跑。
    ⚠ **而且必须是逐个摊开的 spec 文件路径，不能给目录**（Task 2 实测，2026-12-01）：`node scripts/e2e_pool.mjs --slots=2 -- e2e/settings` 里 `bare()` 把 `e2e/settings` 剥成 `settings`，`listPlan` 按 `sp.file` 精确集合对账数不出任何计划 → 同样 fail-closed。摊目录的 `expandPoolFiles()` 住在 `scripts/affected-rules.mjs:483`，**只有 `e2e_affected.mjs:109` 用它**，池自己不摊。要跑整个模块档就二选一：把该模块的 spec 文件逐条列出，或者用 `npm run test:e2e:affected`。
    端口撞车时换 `E2E_PORT`/`E2E_FRONTEND_PORT`，**别杀占端口的进程**——本机 22112 是无关的 ASUS 服务，不是残留 slot。
11. **每批收口**（批A=Task 1–5、批B=Task 6–8、批C=Task 9、批D=Task 10）跑一次 `cd frontend && npm run test:e2e:affected`。改动跨 >6 个 e2e 模块会被判成全量（testing-gates §3），属预期。
12. **禁止动作**：`git push`、改 `frontend/playwright.config.ts` 的 `workers`、`git clean -fdx`、任何触及 `Data/` 的清理（本机私有真实样例，删了不能从 git 恢复）、往 `prepush` 豁免表加条目。
13. **不越批扩面**：只做本 task Files 列出的文件。发现别处该改的，写进 report 的「下一批候选」，不动手。

## 字形映射总表（权威，含审计修正）

### 自制图标（新建 `frontend/src/components/icons/`，PascalCase，谁用谁 import）

统一规范（锚 `pages/weight/components/WeightWorkspaceCard.vue:35/51/63/96`）：
`viewBox="0 0 24 24"` + `fill="none"` + `stroke="currentColor"` + `stroke-linecap="round"` + `stroke-linejoin="round"` + **`stroke-width="2"`（weight 里 1.8/2 混用，本批统一到 2）** + `aria-hidden="true"`。尺寸走 `pages/weight/components/WeightActionButton.vue:31–34` 已有的 14px 出口，**不新写 px**。

| 图标 | 建立于 | 用途 | 为什么不能借 EP |
|---|---|---|---|
| `Grip.vue` | Task 1 | `ChartPanel.vue:25` 拖拽握柄（6 点） | 布莱尔字符 `⠿` 豆腐风险全站最高；`Grid` 读成表格、`Rank` 是四向箭头 |
| `TierMark.vue` | Task 1 | `CpkBadge.vue:35` / `YieldBadge.vue:47` 的档位标记 | EP 无菱形/纯圆点语义位（`MoreFilled` 读成「更多」） |
| `CpkGauge.vue` | Task 1 | `SettingsPage` CPK 页签 + CPK 相关区块 | EP 无该语义 |
| `Wafer.vue` | Task 9 | `SiteYieldAnalysis.vue:7`(🏭)、`WaferMapPanel.vue` | `Coin` 读成硬币、`Grid` 读成表格 |
| `BoxPlot.vue` | Task 9 | `distribution/BoxPlotStatsTable.vue:4` | `Histogram` 是柱状，已被直方图占用 |
| `Scatter.vue` | Task 9 | `CorrelationToolsTab.vue`、`correlation/FileCorrelationSection.vue:6` | EP 无散点；`TrendCharts` 已被行操作「分析」占用 |
| `QQPlot.vue` | Task 9 | `QQPlotStatsTable.vue:3` | 无 |
| `SpcChart.vue` | Task 9 | `spc/SpcTab.vue` 的 SPC 控制台标题（**审计修正：原文档引 `:6` 是 `<el-tag>Beta</el-tag>`，SpcTab 全文件零 emoji；挂载点是 `:5` 的「SPC 控制台」标题**） | `DataLine` 已被侧栏占用 |
| `Site3D.vue` | Task 9 | `SiteStatsTable.vue:4`(📱)、`Site3DChart.vue` | `Iphone` 读成手机 |
| `Gage.vue` | Task 9 | `GageSummary.vue:6,23` | `Odometer` 已被侧栏「仪表板」占用 |
| `Preset.vue` | Task 9 | `sftp/components/SearchCriteria.vue:50` 存为预设 | EP 无 bookmark；`Star` 已被行高亮占用 |
| `ExpandGlyph.vue` / `CollapseGlyph.vue` | Task 9 | `ChartPanel.vue:36`、`spc/SpcChartFrame.vue:19` 的 `⤢`/`⤡` | 2026-09-06 已定稿**字形不动**，只把字形换成同形状 SVG 以摆脱字体依赖（`e2e/global/fonts.spec.ts:24` 声明的字体栈里没有 Segoe UI Symbol） |

### EP 图标映射（全部已核验存在）

| 现状 | 目标 | 位置 |
|---|---|---|
| `⛔` | `CircleCloseFilled` | `components/common/ErrorBanner.vue:5` |
| `收起 ▲`/`展开 ▼` | `CaretTop`/`CaretBottom`（文案移入 `aria-label`+tooltip，视觉删字） | `components/common/CollapsibleSection.vue:9` |
| `✓`（环内） | `Check` | `components/common/CircularProgress.vue:24` |
| `🔴 ⚠️ ℹ️` | `CircleCloseFilled` / `WarnTriangleFilled` / `InfoFilled` | `pages/dashboard/components/AlertBanner.vue:41` |
| `✅ ⚠️` | `CircleCheckFilled` / `WarnTriangleFilled` | `pages/dashboard/components/batch/QaValidationBar.vue:12` |
| `'✓ 当前'` | `CircleCheck` + **保留「当前」二字** | `pages/data/components/SingleFileTable.vue:127` |
| `×` | `Close` | `ChartPanel.vue:44`、`analysis/components/ExclusionRulesPanel.vue:92` |
| `💾 保存设置` | **删 emoji 留文字**（EP 无软盘，形状亦过时） | `pages/settings/SettingsPage.vue:35` |
| `🔄 恢复默认` | `RefreshLeft` + 留文字 | `SettingsPage.vue:38` |
| `💾 保存路径` | 删 emoji 留文字 | `pages/settings/components/SystemPathsSettings.vue:80` |
| `🔁 立即重启` | `RefreshRight` + 留文字 | `SystemPathsSettings.vue:189` |
| `⏱️` | `Timer` | `settings/components/ExportTimeoutSettings.vue:4`、`SftpTimeoutSettings.vue:4` |
| `⚙️` | `Setting` | `pages/data/ExportChartConfig.vue:4`（**同名文件 `pages/data/components/export/ExportChartConfig.vue` 无 emoji，别改错**）、`analysis/components/ChartConfigPanel.vue:4` |
| `🔍 📄 📥` | `Search` / `Document` / `Download` | `pages/dashboard/components/BatchYieldTab.vue:23,24,25` |
| `📊 📽️` | `Histogram` / `Film` | `pages/data/components/export/ExportActions.vue:25,30` |
| `📱` | ~~`Iphone`~~ → 自制 `Site3D` | `analysis/components/SiteStatsTable.vue:4` |
| `🔥 Top 10 Only Fail` | `WarningFilled`（**不用 `Lightning`**——同页 `⚡` UPH 已占，两支撞车） | `dashboard/components/TestItemOverviewSection.vue:138` |
| `⚡`（UPH） | `Lightning` | `dashboard/components/UphCard.vue:9` |
| `›`（面包屑分隔） | **保留为文本分隔符**，不改（Ruling：它是排版符号不是图标） | `components/layout/Topbar.vue:15` |
| `全选 ×4` | `Select` | `analysis/components/MatrixParamPicker.vue:7`、`data/components/browser/TestColumnSelector.vue:28`、`data/components/correlation/SerialSelector.vue:32`、`data/components/export/ExportParamSelector.vue:37` |
| `清空 ×4` | `Remove` | 同上四文件 `:8 / :31 / :35 / :38` |
| `反选 ×1` | `SemiSelect` | `pages/sftp/components/SftpBatchActions.vue:6` |
| `全选/取消勾选(N)` | `Select` + **计数仍可读**（别塞 tooltip） | `pages/sftp/components/SearchResultsTable.vue:26` |
| `全部展开 / 全部折叠` | `CaretBottom` / `CaretTop`（与 CollapsibleSection 同形；**不用 `Expand`/`Fold`**——那是侧栏菜单的线条符号，需目视确认才上） | `pages/sftp/components/SearchResultsTable.vue:22,23` |
| `刷新 ×2` | `Refresh` | `pages/admin/AdminFiles.vue:85`、`pages/admin/AuditLogPage.vue:101`（对齐已存在的 `BatchSummaryBar.vue:20`） |
| `重试 ×3` | `RefreshRight` | `components/common/ErrorBanner.vue:10`（文案在 `:17`）、`pages/analysis/AnalysisPage.vue:11`、`pages/spc/SpcPage.vue:22` |
| `重置 / 重置筛选 / 恢复默认` | `RefreshLeft` | `AuditLogPage.vue:81`、`settings/components/AnalysisLayoutSettings.vue:11`、`settings/components/ExportTemplateSettings.vue:39`（文案在 `:45`）。照 `FileSearchBar.vue:33` 现有写法 |
| `下载 ×1` | `Download` | `pages/sftp/components/SearchResultsTable.vue:41`（**只改工具条这颗**；`SftpFileTable` 行内那颗保持「图标+文字」，reconnect.spec 有 12 处按名断言） |
| `上移 / 下移` | `ArrowUpBold` / `ArrowDownBold` | `data/components/export/ExportGroupingCard.vue:32,33` |
| `删除分类 / 删除条件 / 清除全部 / 清除已结束` | `Delete`（`link size=small` → `text circle size=small`） | `ExportGroupingCard.vue:35,48`（文案在 `:41,:54`）、`data/components/FileListTab.vue:51`、`pages/sftp/SftpSearchPage.vue:93` |
| `+ 条件 / + 添加分类` | `Plus` | `ExportGroupingCard.vue:50,53` |
| `重命名` | `EditPen` | `data/components/combination/CombinationToolbar.vue:32`（文案在 `:36`） |
| `删除组合` | `Delete` + **留文字**（破坏性） | `CombinationToolbar.vue:37`（文案在 `:43`） |
| `◀ 上一个 / 下一个 ▶` | `ArrowLeft` / `ArrowRight` | `analysis/components/ParamSelector.vue:52,55` |
| `查询 ×2` | `Search` + **留文字** | `AdminFiles.vue:84`、`AuditLogPage.vue:91` |
| `分析 / 导出Excel` | `DataAnalysis` / `Download` + 留文字 | `data/components/correlation/FileCorrelationControls.vue:93,94` |
| `Gage 配置 / Buyoff 配置` | `SetUp` / `Tools`（Gage 用 `SetUp` 与「数据修复」的 `Tools` 区分） | `CombinationToolbar.vue:48,51` |
| `更换头像 / 移除头像` | `CameraFilled` / `Delete` + 留文字 | `components/layout/AccountDialog.vue:29,37`（文案在 `:34,:44`） |
| `去连接 / 去文件列表选择` | `Right` + 留文字 | `pages/sftp/SftpSearchPage.vue:14`、`pages/data/DataBrowserAgGrid.vue:63` |
| 空态 `📥` | `Download`（大图标位） | `data/components/export/ExportEmptyState.vue:3`（参照 `components/common/Empty.vue:4–16` 的内联 SVG 先例，别退回 emoji） |
| 页签 `📊📋📐📄🔌🔗📁` | `DataBoard / List / CpkGauge(自制) / Document / Connection / Link / Folder` | `pages/settings/SettingsPage.vue:4,8,11,14,18,21,24` |
| 区块标题剩余 emoji | 就近取上表 EP 图标；`GageSummary.vue:6,23`/`BuyoffForm.vue:6,23,51`/analysis 五个统计表头/`dashboard` 卡头 等，见各 task 的 Files | 原分析 §2 第三小节 28 文件 / 49 模板行（审计 §7 全表） |

**多行按钮锚点提醒**：约 15 处引用的是 `<el-button` 起始行，实际文案在其下 4–9 行（已在映射表里逐条标出）。改文案时别只盯引的那一行。

## 实测补充：字符串属性装不下组件（逐行扫描 `frontend/src/**/*.vue` 得出，原分析未记）

权威清单在 `probe.local/ui-scan/emoji-worklist.md`（131 行，含 `─` 注释分隔线等假阳性，按下面四类处理）。
**关键：emoji 不一定在模板文本节点里，落在「字符串属性/字符串常量」里时换不成图标，只能删字符。**

| 形状 | 出现点 | 处理 |
|---|---|---|
| `el-tab-pane :label="'emoji 文字'"` 字符串属性 | `pages/settings/SettingsPage.vue:4,8,11,14,18,21,24`、`pages/dashboard/DashboardPage.vue:4,86` | 改 `<template #label>` 才能塞 `<el-icon>`。**这会改变 tab 的可访问名**——牵着 e2e `getByRole('tab',{name})` 同批改 |
| 组件的 `title` 字符串 prop | `CollapsibleSection title="📊 阶段明细表"`（`BatchYieldTab.vue:53,133`）、`BatchBinSection.vue:5` | Task 1 给 `CollapsibleSection` 加 `#title` 插槽（或 `icon: Component` prop），**照它现有 `title` 口径向后兼容**，别让未改的调用点变哑 |
| ElMessageBox 的 `confirmButtonText` | `pages/settings/components/SystemPathsSettings.vue:189`（`'🔁 立即重启'`） | 字符串进不了组件——**只删 emoji 前缀**，留「立即重启」。原分析说的 `RefreshRight` 在此不可行 |
| 脚本内渲染函数的文本字形 | `pages/sftp/components/SearchResultsTable.vue:298`（`h('span', {class:'srt-twisty'}, '▶'/'▼')`）、`pages/dashboard/components/UphCard.vue:87`（`` `⚠ ${w}` ``）、`TestItemOverviewSection.vue:219–222`（CPK 档位图例 `{A:'✓',B:'●',C:'◆',D:'▼'}`） | 换成 `h(ElIcon, null, () => h(CaretRight))` 之类；档位图例复用 Task 1 的 `TierMark`。**Task 1 的 `TierMark` 因此是三处共用出口**（CpkBadge、YieldBadge、TestItemOverview 图例） |
| 注释里的 emoji / `─` 分隔线 / `⚠` | `components/common/Card.vue:28`、`ChartDock.vue:5,173,269`、`ParamSelector.vue:75`、`DataFilterSection.vue:244`、`DataManagement.vue:141,266`、各 `── xx ──` 分节线、`TestColumnSelector.vue:80`、`SerialSelector.vue:86`、`ExportParamSelector.vue:68`、`SettingsPage.vue:104`、`DuplicateFilesCard.vue:113` | **不是 UI 出口，不改产品码**。但 Task 10 的闸必须把它们剥离掉（`─` 落在 U+2500 段、`⚠` 落在 U+2600 段，都在禁则 range 里，不剥离就是满屏误报） |

**实测与原分析不符的字形（照实测办）：**

| 位置 | 原分析说 | 实测是 | 结论 |
|---|---|---|---|
| `SiteYieldAnalysis.vue:7` | 🏭 → 自制 `Wafer` | 🟢 `Site 良率` | EP 即可（`Position`/`Aim` 择一，与 `SiteStatsTable` 同形） |
| `GageSummary.vue:6,23,54` | 需自制 `Gage`（卡尺） | 📊 🔌 📋 | **全有 EP 对等**（`Histogram`/`Connection`/`List`），不需要自制 |
| `BuyoffForm.vue:6,23,51` | 需自制 | 📝 🎭 📊 | EP `Memo` / `Stamp`(或 `Tickets`) / `Histogram` |
| `CorrelationToolsTab.vue` | 📱/散点需自制 `Scatter` | **全文件零 emoji** | 无 emoji 可清；自制 `Scatter` 属可选视觉升级 |
| `FileCorrelationSection.vue:6` | 需自制 `Scatter` | 📁 | EP `Folder`，Task 4 owner |
| `QQPlotStatsTable.vue:3` | 需自制 `QQPlot` | 📈 | EP `TrendCharts` 即可 |
| `BoxPlotStatsTable.vue:4` | 需自制 `BoxPlot` | 📊 | EP `Histogram`（与 emoji 现义一致） |
| `SearchCriteria.vue:50` | 需自制 `Preset` | **该行零 emoji** | 同上，属可选升级 |

⇒ **批C 的必要性被实测推翻了一半**：Task 10 的零 emoji 闸**不需要任何 ATE 领域自制图标就能过**（`Grip`/`TierMark`/`CpkGauge` 三个在 Task 1 建，已覆盖全部「EP 无对等」的实际缺口）。Task 9 因此改成「字体无关化 + 领域图标提案」，见该 task。


---

## 执行顺序

`Task 1 → 2 → 3 → 4 → 5 →（批A 收口：affected）→ 6 → 7 → 8 →（批B 收口：affected）→ 9 →（批C 收口：affected）→ 10 →（批D）→ 11 收口`

Task 之间不得并行派发（同树冲突）。Task 1 建的 `src/components/icons/` 与视觉对照通路是 Task 9 的依赖；Task 1–9 全清完之后 Task 10 才提全局闸（否则必红）。

---

### Task 1: 图标基础设施 + 全站复用组件的状态字形

**Files:**
- Create: `frontend/src/components/icons/Grip.vue`
- Create: `frontend/src/components/icons/TierMark.vue`（props: `shape: 'circle' | 'diamond' | 'tri-up' | 'tri-down' | 'check'`；**它是 CpkBadge、YieldBadge、以及 Task 3 的 TestItemOverview CPK 档位图例三处共用的出口**，所以 API 要能被 `h()` 调用）
- Create: `frontend/src/components/icons/CpkGauge.vue`
- Modify: `frontend/components/common`→ 实为 `frontend/src/components/common/ErrorBanner.vue:5`
- Modify: `frontend/src/components/common/CollapsibleSection.vue:9`
- Modify: `frontend/src/components/common/CircularProgress.vue:24`
- Modify: `frontend/src/components/common/CpkBadge.vue:35`
- Modify: `frontend/src/components/common/YieldBadge.vue:47`（**审计修正：`:12` 是 JSDoc，真正渲染在 `:47`**）
- Modify: `frontend/src/pages/dashboard/components/AlertBanner.vue:41`（**外加 `:13` 的 `▴`/`▾` 折叠指示**）
- Modify: `frontend/src/pages/dashboard/components/batch/QaValidationBar.vue:12`（**外加 `:14` 的 `▴`/`▾`**）
- Modify: `frontend/src/pages/data/components/SingleFileTable.vue:127`
- Modify: `frontend/src/pages/analysis/components/ExclusionRulesPanel.vue:92`
- Modify: `frontend/src/pages/analysis/components/ChartPanel.vue:25,44`
- Modify: `frontend/src/pages/analysis/components/ChartDock.vue:12`（提示文案里的 `⠿` 同步改掉，别留孤悬引用）
- Modify: `frontend/src/components/common/README.md:18` 附近（补 `src/components/icons/` 的自制图标约定；**顺手修「该包 586 个导出」笔误 → 实测 293**）
- Test: `frontend/test/unit/iconComponents.spec.ts`（新增）

- [ ] **Step 1: 写 RED 断言**

新增 `frontend/test/unit/iconComponents.spec.ts`（T2，纯 `fs`+正则读源码，与 `adminUserFormWiring.spec.ts` 的 `codeOf` 同族但**不复用它**）：
① 三个新图标文件存在、含 `viewBox="0 0 24 24"`、`fill="none"`、`stroke="currentColor"`、`stroke-width="2"`、`aria-hidden="true"`；
② 上述每个被改文件在目标行不再含 `⛔ ▲ ▼ ✓ ● ◆ × ⠿ 🔴 ⚠️ ℹ️ ✅` 中的任何一个；
③ `CollapsibleSection` 的收起/展开按钮仍带 `aria-label`；
④ `CpkBadge`/`YieldBadge` 走 `<TierMark`。

- [ ] **Step 2: 跑到 RED**，确认失败信息指向产品码而非断言写错。

- [ ] **Step 3: 建 `src/components/icons/`** 按映射总表的自制规范写三个组件。`TierMark` 用一个 `shape` prop 收 5 种档位标记（**不要拆成 5 个文件**）。`Grip` 画 6 点（2×3 圆点，`fill="currentColor"` 的圆在 stroke 风格里也用圆点表达，目视与 weight 那套并排不违和）。`CpkGauge` 画阈值带 + 指针。

- [ ] **Step 4: 逐个换状态字形**，严格按映射总表。要点：
  - `CollapsibleSection`：视觉只留 caret，「收起/展开」文案移进 `aria-label` 与 tooltip；`aria-expanded` 已有，不动。
  - `CollapsibleSection` **本 task 顺带开一个 `#title` 插槽（或 `icon: Component` prop），保持现有 `title` 字符串调用点向后兼容不破**——Task 3 要把 `BatchYieldTab.vue:53,133`、`BatchBinSection.vue:5` 三处 `title="emoji 文字"` 图标化，字符串属性装不下组件，没有这个出口 Task 3 只能删字符。**只做出口，不改任何调用点。**
  - `SingleFileTable`：`CircleCheck` + 保留「当前」。
  - `ChartPanel:25` 用 `<Grip />`、`:44` 用 `Close`；**`:36` 的 `⤢` 本批不动**（Task 9 换同形 SVG）。
  - `ChartDock:12` 改成不含 `⠿` 的等价文案（如「拖动手柄可重排图表」）。
  - 每处包 `<el-icon>` 或 `<component :is>`，保持原 DOM 层级不变，别顺手改 class 结构。

- [ ] **Step 5: 双主题目视 + e2e 排查**
  - 在 `probe.local/ui-scan/e2e-impact.md` 与 `frontend/e2e/` 里 grep 本批改到的每个字符串（尤其 `重试`、`收起`、`展开`、`当前`），命中的断言同批改（优先保留 `aria-label` 让按名断言仍绿，确实不行才换 `getByTestId`）。
  - 起 preview 逐页看 light + night 两主题的这几处，确认无位移/裁切/对比度问题。

- [ ] **Step 6: 验证 + 提交**
  ```bash
  cd frontend && npx vitest run && npx vitest run test/unit/lineLimit.spec.ts && npm run lint:e2e && npm run build
  ```
  commit message 从 diff 取事实（不写「按分析文档」这类无信息量话）。

---

### Task 2: settings 域图标化（含约 40 处 e2e emoji-in-name 断言同批改）

**这是批A 里 e2e 面最大的一档——原分析 §7 说批A「零交互变化、e2e 面最小」不成立（审计 §5 实测）。**

**Files:**
- Modify: `frontend/src/pages/settings/SettingsPage.vue:4,8,11,14,18,21,24`（7 个页签）、`:35,38`
- Modify: `frontend/src/pages/settings/components/SystemPathsSettings.vue:80,189`
- Modify: `frontend/src/pages/settings/components/ExportTemplateSettings.vue:4`
- Modify: `frontend/src/pages/settings/components/ExportTimeoutSettings.vue:4`
- Modify: `frontend/src/pages/settings/components/SftpTimeoutSettings.vue:4`
- Modify: `frontend/e2e/settings/settings.spec.ts:100,119,120,132,176,221,296,342,357`
- Modify: `frontend/e2e/settings/chart-memory.spec.ts:136,144`
- Modify: `frontend/e2e/settings/control-widths.spec.ts:34,41`
- Modify: `frontend/e2e/settings/export-templates.spec.ts:24,29,63,84,90,141`
- Modify: `frontend/e2e/settings/export-timeout.spec.ts:14,70,76`
- Modify: `frontend/e2e/settings/hidden-columns.spec.ts:14,101,107`
- Modify: `frontend/e2e/settings/sftp-timeout.spec.ts:14,62,68`
- Modify: `frontend/e2e/settings/system-paths.spec.ts:49,58,66,78,95,148,159,173,182,205`
- Test: 上述 e2e 文件本身即承重点

- [ ] **Step 1: 先量基线。** 逐个 `getByRole('tab'/'button', {name})` 记下当前精确串与命中数，作为改后对照。

- [ ] **Step 2: 写 RED。** 在 `frontend/test/unit/` 加/扩一条 T2 静态断言：`SettingsPage.vue` 的 7 个页签 label **不得再是 `label="…"` 字符串属性携带 emoji**，且每个页签的可见文案与 `label` 口径一致。（本仓既有约定：`el-tab-pane` 的 `label` 是字符串，塞不进组件——**必须改成 `<template #label><el-icon><DataBoard /></el-icon> 数据分析</template>`**。这一步会改变 tab 的可访问名，正是那 ~40 处断言的成因。）

- [ ] **Step 3: 换页签。** 7 个 tab 按映射表：`DataBoard / List / CpkGauge(自制) / Document / Connection / Link / Folder`，走 `<template #label>`。若 `SettingsPage.vue` 因此超出 600 行或 tab 结构重复 7 次显得笨重，把 tab 定义收成 `const tabs = [{ name, label, icon: Component }]` + `v-for`，用 `<component :is="tab.icon" />`（与 Task 5 的 DataManagement、既有 Sidebar 同一范式）。

- [ ] **Step 4: 换按钮。** `💾 保存设置` → 删 emoji 留文字；`🔄 恢复默认` → `RefreshLeft` + 留文字；`💾 保存路径` → 删 emoji 留文字；`🔁 立即重启`（`:189`，实测是 `ElMessageBox` 的 `confirmButtonText` 字符串）→ **只删 emoji 前缀**，留「立即重启」，别试图塞组件；三个 `section-title` 与 `⏱️` → `Document`/`Timer`。

- [ ] **Step 5: 同批改 e2e（8 个文件，逐条按 Step 1 的清单）**：
  - 规则：**只摘 emoji 前缀，文字与空格规范化**。`'💾 保存设置'` → `'保存设置'`；`'📁 存储路径'` → `'存储路径'`。
  - `getByText('📄 导出文件名')` → `getByText('导出文件名')`。
  - `settings.spec.ts:132` 的负向断言（`🕐`）：删 emoji 后它会**永真空转**，改成断实际目标（或直接清掉那条伪判据），别留着当绿灯。
  - 不许把断言放宽成 `filter({ hasText: /保存/ })` 之类——那等于删掉判据。

- [ ] **Step 6: 双主题目视** `/settings` 七个页签 light + night（图标与文字基线对齐、折叠/溢出时不撞）。

- [ ] **Step 7: 验证 + 提交**
  ```bash
  cd frontend && npx vitest run && npm run lint:e2e && npm run build
  cd . && node scripts/e2e_pool.mjs --slots=2 -- e2e/settings
  ```
  判绿取末行 `RESULT:`。

---

### Task 3: dashboard / batch 域卡头与按钮 emoji

**Files:**
- Modify: `frontend/src/pages/dashboard/DashboardPage.vue:4,50,86`（**`:4` 与 `:86` 是 `el-tab-pane label="emoji 文字"` 字符串属性**——照 Task 2 的 `<template #label>` 做法，并同批改 `getByRole('tab',{name})` 断言）
- Modify: `frontend/src/pages/dashboard/components/BatchYieldTab.vue:5,41,48,53,133` + 按钮 `:23,24,25`（**`:53` 与 `:133` 是 `<CollapsibleSection title="emoji 文字">` 字符串 prop**——走 Task 1 新开的 `#title` 出口；`:23` 的 emoji 在按钮子节点而非 `<el-button` 起始行）
- Modify: `frontend/src/pages/dashboard/components/TestItemOverviewSection.vue:4`（🔬→`MagicStick`/`DataAnalysis` 择一）、`:138`（🔥→`WarningFilled`）+ 脚本 `:219–222`（CPK 档位图例 `A:'✓' B:'●' C:'◆' D:'▼'` → 复用 Task 1 的 `TierMark`）
- Modify: `frontend/src/pages/dashboard/components/UphCard.vue:9`（⚡→`Lightning`）+ 脚本 `:87`（`` `⚠ ${w}` `` 属文案，**删字形留文字**）
- Modify: `frontend/src/pages/dashboard/components/ExportFooter.vue:4,7`（`:4` 📥→`Download`、`:7` 📅→`Calendar`；「保存 HTML 报表」文字保留）
- Modify: `frontend/src/pages/dashboard/components/BinSiteCrossTable.vue:9`（📊→`Histogram`）
- Modify: `frontend/src/pages/dashboard/components/SiteYieldAnalysis.vue:7`（**实测是 🟢 而非原分析说的 🏭**；EP `Position` 即可，与 `SiteStatsTable` 同形，**不需要自制 `Wafer`**）
- Modify: `frontend/src/pages/dashboard/components/batch/BatchBinSection.vue:5,51`
- Modify: `frontend/e2e/batch/batch-phase.spec.ts:121,136,144,184`
- Modify: `frontend/e2e/batch/batch.spec.ts:61`
- Modify: `frontend/e2e/dashboard/dashboard.spec.ts:22,335` + 负向 `:28`（`🔴`）

**本批不动：** `dashboard/components/AlertBanner.vue`（Task 1 是唯一 owner，本批不得再改）。

- [ ] **Step 1:** 在 `e2e-impact.md` + `frontend/e2e/` 内 grep 本批每个待删 emoji 串与其卡头文字，列全命中清单（`batch-phase`/`batch`/`dashboard` 之外若还有，一并进本 task 写域）。
- [ ] **Step 2:** 写 RED（T2 静态：上述文件模板区目标行零 emoji；T3：改后的 e2e 断言按新文案）。
- [ ] **Step 3:** 逐处替换。`ExportFooter.vue:7` 的「保存 HTML 报表」**文字必须保留**（`dashboard.spec.ts:83` 依赖）。`TestItemOverviewSection:138` 的 `🔥` → `WarningFilled`（不是 `Lightning`，同页 `⚡` UPH 已占）。`UphCard:9` 的 `⚡` → `Lightning`。`BatchYieldTab` 三颗按钮 → `Search`/`Document`/`Download` + 留文字（工具条 CTA 范式）。
- [ ] **Step 4:** 同批改 e2e 断言（摘 emoji 前缀，文字不动）。
- [ ] **Step 5:** 双主题目视 dashboard 首屏 + 批次页签。
- [ ] **Step 6:** 验证 + 提交：`npx vitest run && npm run build` → `node scripts/e2e_pool.mjs --slots=2 -- e2e/batch/batch-phase.spec.ts e2e/batch/batch.spec.ts e2e/dashboard/dashboard.spec.ts`（**逐个摊开，别给目录**，见 Global Constraint 10）。

---

### Task 4: data 域卡头、导出按钮与空态

**Files:**
- Modify: `frontend/src/pages/data/components/BatchDataTab.vue:34,48,74`（**`:122` 删除批次留文字**，D 档）
- Modify: `frontend/src/pages/data/components/FileListToolbar.vue:4`
- Modify: `frontend/src/pages/data/components/FileListTable.vue:49`（**559 行，净零增行**）
- Modify: `frontend/src/pages/data/components/browser/ActiveFileBanner.vue:3`
- Modify: `frontend/src/pages/data/components/UnregisteredDirCard.vue:4`
- Modify: `frontend/src/pages/data/components/correlation/FileCorrelationSection.vue:6`（**实测是 📁，不是散点语义** → EP `Folder`，Task 4 owner；原分析说需自制 `Scatter` 是错的）
- Modify: `frontend/src/pages/data/components/export/ExportActions.vue:25,30`
- Modify: `frontend/src/pages/data/components/export/ExportEmptyState.vue:3`
- Modify: `frontend/src/pages/data/GageSummary.vue:6,23,54,84`（**实测 📊🔌📋📥，四支全有 EP 对等** → `Histogram`/`Connection`/`List`/`Download`；原分析说需自制 `Gage` 是错的）
- Modify: `frontend/src/pages/data/BuyoffForm.vue:6,23,51,124,132`（实测 📝🎭📊🔍📥 → `Memo`/`Stamp`/`Histogram`/`Search`/`Download`；`:124,132` 留文字）
- Modify: `frontend/src/pages/data/ExportChartConfig.vue:4`（⚠ 不是 `pages/data/components/export/` 下的同名文件）
- Modify: `frontend/src/pages/data/ExportToolsTab.vue:6`
- Modify: `frontend/src/pages/analysis/components/ChartConfigPanel.vue:4`
- Modify: `frontend/src/pages/analysis/components/RangeComparisonTable.vue:4`（📊→`Histogram`）
- Modify: `frontend/src/pages/analysis/components/SiteStatsTable.vue:4`（📱→EP `Position`，与 Task 3 的 `SiteYieldAnalysis` 同形；**原分析说需自制 `Site3D` 是错的**）
- Modify: `frontend/src/pages/analysis/components/QQPlotStatsTable.vue:3`（📈→`TrendCharts`）
- Modify: `frontend/src/pages/analysis/components/distribution/BoxPlotStatsTable.vue:4`（📊→`Histogram`）
- Test: 按 grep 结果同改 `frontend/e2e/data/`、`frontend/e2e/exports/` 内命中的断言

- [ ] **Step 1:** grep `frontend/e2e` 找全本批 emoji 串与标题文字的断言，列清单进 report。
- [ ] **Step 2:** 写 RED（T2 静态零 emoji + 必要的 T3 文案断言更新）。
- [ ] **Step 3:** 替换。`ExportActions` 两颗批量导出按钮 → `Histogram`/`Film` + **留文字**。`ExportEmptyState:3` 的大号 `📥` → `Download`，尺寸/留白参照 `components/common/Empty.vue:4–16` 与 `pages/weight/components/WeightEmptyState.vue`，**不许退回 emoji**。
- [ ] **Step 4:** `FileListTable.vue` 改完立刻跑 `npx vitest run test/unit/lineLimit.spec.ts`。
- [ ] **Step 5:** 双主题目视 `/data` 列表、导出工具条、空态。
- [ ] **Step 6:** 验证 + 提交：`node scripts/e2e_pool.mjs --slots=2 -- <本批改到的每一个 spec 文件，逐个摊开>`（池不吃目录，见 Global Constraint 10；跨整个 `e2e/data` 档时改用 `npm run test:e2e:affected`）。

---

### Task 5: DataManagement 页签改用 `<component :is>`（对齐 Sidebar 范式）

**Files:**
- Modify: `frontend/src/pages/data/DataManagement.vue:14`（`<span class="tab-icon">{{ tab.icon }}</span>`）、`:248–254`（7 条 emoji 字符串定义）
- Test: grep `frontend/e2e/data/` 内按页签名的断言，同批改

- [ ] **Step 1:** 读 `frontend/src/components/layout/Sidebar.vue:37–64`，把它的写法（`icon: Component` + `<component :is="item.icon" />` + `aria-label`）作为唯一模板，**不在本文件里发明第三种做法**。
- [ ] **Step 2:** 写 RED：T2 静态断言 `DataManagement.vue` 的 tab 定义数组里不得出现 emoji 字符串，且渲染点必须使用 `<component :is=`。
- [ ] **Step 3:** 改 `:248–254` 为 `icon: <EP 组件>`，`:14` 改 `<component :is="tab.icon" />`，保持页签可访问名为纯中文文字（**别把图标名混进 name**）。
- [ ] **Step 4:** 同批改 e2e 按名断言；双主题目视 7 个页签。
- [ ] **Step 5:** 验证 + 提交：`node scripts/e2e_pool.mjs --slots=2 -- <本批命中的 data spec，逐个摊开>`（池不吃目录，见 Global Constraint 10）。

---

### Task 6: selector 族（全选 / 清空 / 反选 / 展开折叠）同屏一起改

原分析 §3：这四处 selector 本就是同一族 footer，**改一处不改其余会更难看**。

**Files:**
- Modify: `frontend/src/pages/analysis/components/MatrixParamPicker.vue:7,8`
- Modify: `frontend/src/pages/data/components/browser/TestColumnSelector.vue:28,31`
- Modify: `frontend/src/pages/data/components/correlation/SerialSelector.vue:32,35`
- Modify: `frontend/src/pages/data/components/export/ExportParamSelector.vue:37,38`
- Modify: `frontend/src/pages/sftp/components/SftpBatchActions.vue:6`
- Modify: `frontend/src/pages/sftp/components/SearchResultsTable.vue:22,23,26` **+ `:298`**（`:298` 是脚本里 `h('span',{class:'srt-twisty'}, '▶'/'▼')` 的树形展开指示——**原分析漏记**；换成 `h(ElIcon, …, () => h(CaretRight))` / `CaretBottom`，与同文件 `:22,23` 的展开折叠图标同族）
- Modify: `frontend/src/pages/weight/components/WeightFilterChips.vue:62,63`（原生 `<button class="text-action">`——**原分析漏记**，基线扫描只数了 `el-button`）
- Modify: `frontend/e2e/analysis/correlation-inline.spec.ts:59`
- Modify: `frontend/e2e/data/file-correlation.spec.ts:405,413`
- Modify: `frontend/e2e/weight/weight-plot.spec.ts:122,125`

- [ ] **Step 1:** 写 RED：T2 静态断言「带 `text circle` 的图标按钮必须同带 `aria-label` 与 `data-testid`」先只对**本批这 7 个文件**生效（Task 10 才提全局闸），并断言 7 个文件的目标行不再含「全选」「清空」「反选」纯文字 label。
- [ ] **Step 2:** 按范式改：`text circle size="small"` + `aria-label` + `data-testid`（命名照 `file-action-*` 风格，各模块自前缀）+ tooltip 同文案。图标：全选 `Select`、清空 `Remove`、反选 `SemiSelect`、全部展开 `CaretBottom`、全部折叠 `CaretTop`。
- [ ] **Step 3:** `SearchResultsTable.vue:26` 的「全选/取消勾选(N)」——**计数 N 必须仍在 DOM 里可读**（徽标或可见文字），不许只塞 tooltip。
- [ ] **Step 4:** `WeightFilterChips.vue` 是原生 `<button>`：保持原生元素（别为了套 `el-button` 改 DOM 语义），只把文字换成图标 + `aria-label` + `title`，尺寸沿用该类现有样式。
- [ ] **Step 5:** 同改三处 e2e：`correlation-inline.spec.ts:59`、`file-correlation.spec.ts:405,413`、`weight-plot.spec.ts:122,125`——**优先靠保留 `aria-label` 让 `getByRole(name)` 原样绿**；若 Playwright 的可访问名算不出来，才换 `getByTestId`，并在 report 里写明为什么。
- [ ] **Step 6:** 四层判据验收（Task 10 那条）：四要素齐、点下去仍触发原动作、状态翻转图标跟着翻。
- [ ] **Step 7:** 验证 + 提交：`node scripts/e2e_pool.mjs --slots=2 -- e2e/analysis/correlation-inline.spec.ts e2e/data/file-correlation.spec.ts e2e/weight/weight-plot.spec.ts`。

---

- [ ] **Step 0:** Task 6 新加了共享承接层 `frontend/src/components/common/ActionTip.vue`（禁用态 `el-button` 不派发鼠标事件，EP tooltip 不弹，故用 `span`+`:title` 兜底）。**锚点 `frontend/src/pages/data/components/FileRowActions.vue:19-35` 至今还是手写的 `span.action-hover`，全站并存两种同义写法** —— 本 task 顺手把它迁到 `ActionTip`（写域扩到这一处），并目视确认 `matrix`/`export` 两页套层后的按钮间距没塌（Task 6 只用 `:where()` + 两条 `:deep` 按原口径接回，无截图证据）。

**Files:**
- Modify: `frontend/src/pages/data/components/export/ExportGroupingCard.vue:32,33,35,48,50,53`
- Modify: `frontend/src/pages/data/components/FileListTab.vue:51`
- Modify: `frontend/src/pages/sftp/SftpSearchPage.vue:14,93`
- Modify: `frontend/src/pages/data/components/combination/CombinationToolbar.vue:32,37,48,51`
- Modify: `frontend/src/pages/analysis/components/ParamSelector.vue:52,55`
- Modify: `frontend/src/components/layout/AccountDialog.vue:29,37`
- Modify: `frontend/src/pages/data/components/correlation/FileCorrelationControls.vue:93,94`
- Modify: `frontend/src/pages/data/DataBrowserAgGrid.vue:63`
- Modify: `frontend/e2e/data/combination-data.spec.ts:54,56,132,452`
- Modify: `frontend/e2e/data/combination-final-fixes.spec.ts:552`
- Modify: `frontend/e2e/data/combination-management.spec.ts:300,371,374`

- [ ] **Step 1:** 写 RED（本批 8 个文件的图标四要素 + 不再含纯文字 label；断言前先 grep e2e 全树确认 `重命名`/`上移`/`下移`/`清除全部`/`删除分类`/`删除条件`/`去连接`/`去文件列表选择` 的**所有**命中点都进了写域——`combination-*` 三个文件是审计补出来的）。
- [ ] **Step 2:** 按映射表改。要点：
  - 上移/下移 → `ArrowUpBold`/`ArrowDownBold`（**禁用 `SortUp/SortDown`**）。
  - `+ 条件`/`+ 添加分类` → `Plus`（与 `FileListTable.vue:199` 已 import 的 `Plus` 同族）。
  - 破坏性/确认类留文字：`删除组合`（`:37`）、`分析`/`导出Excel`（`:93,94` 加图标不删字）、`更换头像`/`移除头像`、`去连接`/`去文件列表选择`。
  - 行内可逆动作图标 only：`重命名`→`EditPen`、`删除分类`/`删除条件`/`清除全部`/`清除已结束`→`Delete`（`link size=small` → `text circle size=small`）、`◀`/`▶`→`ArrowLeft`/`ArrowRight`。
- [ ] **Step 3:** 同改 combination 三个 spec 的 exact 串（`删除批次`/`解除组合`/`确认删除组合` 属 D 档留文字 → 断言不动即绿；若因图标导致可访问名变化，收紧为原 exact 串仍匹配）。
- [ ] **Step 4:** 双主题目视 + 四层判据。
- [ ] **Step 5:** 验证 + 提交：`node scripts/e2e_pool.mjs --slots=2 -- e2e/data/combination-data.spec.ts e2e/data/combination-final-fixes.spec.ts e2e/data/combination-management.spec.ts`。

---

### Task 8: 刷新 / 重试 / 重置 / 下载族

**Files:**
- Modify: `frontend/src/pages/admin/AdminFiles.vue:84,85`（查询→`Search`+留字、刷新→`Refresh`）
- Modify: `frontend/src/pages/admin/AuditLogPage.vue:81,91,101`（重置筛选→`RefreshLeft`、查询→`Search`+留字、刷新→`Refresh`）；**`:87,88,89` 时间快捷档与 `:114` 浮层页脚「重置」留文字（D 档）**
- Modify: `frontend/src/components/common/ErrorBanner.vue:10`（重试→`RefreshRight`，文案在 `:17`）
- Modify: `frontend/src/pages/analysis/AnalysisPage.vue:11`
- Modify: `frontend/src/pages/spc/SpcPage.vue:22`
- Modify: `frontend/src/pages/sftp/components/SearchResultsTable.vue:41`
- Modify: `frontend/src/pages/settings/components/AnalysisLayoutSettings.vue:11`
- Modify: `frontend/src/pages/settings/components/ExportTemplateSettings.vue:39`（文案在 `:45`）
- Modify: `frontend/e2e/analysis/chart-error-state.spec.ts:55`
- Modify: `frontend/e2e/analysis/subset-drilldown.spec.ts:532`
- Modify: `frontend/e2e/admin/audit.spec.ts:119,150,202,205,251,314,395`
- Modify: `frontend/e2e/admin/admin.spec.ts:390,402`

- [ ] **Step 1:** 写 RED。
- [ ] **Step 2:** 对齐既有先例再动手：`BatchSummaryBar.vue:20` 已是「`Refresh` + 刷新」、`FileSearchBar.vue:33` 已是「`RefreshLeft` + 重置」——**这两处不改**，改别人去贴它们（避免同屏出现两种形态）。
- [ ] **Step 3:** `重试`/`刷新`/`重置`/`下载` **一律「图标 + 留文字」**，**不走** icon-only（2026-12-01 裁定，原「`重试`/`刷新` 走 `text circle`」一句已被推翻）：同族的 `BatchSummaryBar.vue:20`（`Refresh` + 刷新）与 `FileSearchBar.vue:33`（`RefreshLeft` + 重置）早已是图标+文字，同屏再造一种 icon-only 形态正是 Global Constraint 4 要避免的；`查询` 同样是工具条主 CTA → 图标 + 留文字。好处是 e2e 按名断言**一字不用改**（Task 8 实测 0 处改动）。
- [ ] **Step 4:** `SearchResultsTable.vue:41` 的 `下载` → `Download`。**只改工具条那颗**；`SftpFileTable` 行内的「`Download` + 下载」保持原样——`e2e/sftp/reconnect.spec.ts:237,290,332–355`、`search.spec.ts:314,316`、`sftp.spec.ts:229,379` 共 12 处按名钉的是行内那颗。
- [ ] **Step 5:** 同改 e2e：`重试` 两处必须同批（e2e 直接按名点它）。`重置`/`查询` 若图标化后仍留文字，按名断言原样绿——先跑，红了才改，别预防性放宽断言。
- [ ] **Step 6:** 双主题目视 admin 两页 + settings 两面板 + sftp 结果表。
- [ ] **Step 7:** 验证 + 提交：`node scripts/e2e_pool.mjs --slots=2 -- e2e/analysis/chart-error-state.spec.ts e2e/analysis/subset-drilldown.spec.ts e2e/admin/audit.spec.ts e2e/admin/admin.spec.ts`。

---

### Task 9: `⤢`/`⤡` 字体无关化 + ATE 领域图标提案（**默认不接线**）

**实测前提（见「实测补充」）**：原分析 §4 点名的 8 支 ATE 自制图标，其挂载位置上的 emoji 实测是 📊/🔌/📋/📁/📈/📱/🟢 一类**已有 EP 对等**的通用符号，且 `CorrelationToolsTab.vue`、`SearchCriteria.vue:50` 实测**零 emoji**。⇒ **Task 10 的零 emoji 闸不需要这 8 支就能过**。把它们默认接进去属于「新造视觉 affordance」，不是清理，而原分析 §7 批C 自己写明「视觉取舍要先看实物再拍板」。

所以本 task 拆成必做与提案两半：

**Files（必做半）：**
- Create: `frontend/src/components/icons/ExpandGlyph.vue`、`frontend/src/components/icons/CollapseGlyph.vue`
- Modify: `frontend/src/pages/analysis/components/ChartPanel.vue:36`、`frontend/src/pages/analysis/components/spc/SpcChartFrame.vue:19`
- Test: `frontend/test/unit/iconComponents.spec.ts`（扩）

**Files（提案半，只出稿不接线）：**
- Create（gitignored，**不入库**）：`tasks/ui-icon-proposal.html` 或一次性视觉页

- [ ] **Step 1（必做）:** 写 RED：`ChartPanel.vue:36` 与 `SpcChartFrame.vue:19` 不再含 `⤢`/`⤡` 文本字形，改为 `<ExpandGlyph/>`/`<CollapseGlyph/>`；两支图标符合规范五要素。
  ⚠ **本步要连带改两处既有判据，否则 Task 3 的闸会反过来咬它**：`frontend/test/unit/iconComponents.spec.ts:245` 现在**正向钉住** `ChartPanel.vue:36` 的 `{{ maximized ? '⤡' : '⤢' }}`（Task 1 留的「字形不动」哨兵），换成 SVG 后这条必红。同批把它改成钉「此处必须是 `<ExpandGlyph/>`/`<CollapseGlyph/>`」，别删断言。
- [ ] **Step 2（必做）:** 落码。**形状严格照 `⤢`/`⤡` 现有外观画**（成对镜像的对角双箭头）——2026-09-06 已定稿「字形不动」，本步只是摆脱字体回退（`e2e/global/fonts.spec.ts:24` 的栈里没有 Segoe UI Symbol）。改完目视：最大化/还原两态在 light + night 下都认得出是同一对。
- [ ] **Step 3（必做）:** 同改命中的 e2e 断言（grep `⤢`/`⤡`/`最大化`/`还原`，注意 `aria-label`/`title` 要留住，否则按名断言红）。
- [ ] **Step 4（提案）:** 出 `Wafer`/`BoxPlot`/`Scatter`/`QQPlot`/`SpcChart`/`Site3D`/`Gage`/`Preset` 八支 SVG 稿，做**三屏对照**（现状 EP 图标 / 借用 / 自制），light + night 各截图，落 gitignored `tasks/`，交出去等拍板。**不接任何挂载点、不入库。**
- [ ] **Step 5:** 验证 + 提交（只提交必做半）。提案半写进 report，标注「等用户按支拍板；否决某支 = 一笔回退提交」。

---

### Task 10: 全局门禁——零 emoji 闸 + 图标按钮 aria-label 静态闸（T2）

**Files:**
- Create: `scripts/vue-source-scan.mjs`（纯函数内核：walk + 读文件 + 剥离块注释/行尾注释/`<style>` 区，返回可扫描的 code 行）
- Create: `scripts/no-glyph.mjs`（判据内核：禁则 range 表 + 白名单）
- Create: `frontend/test/unit/noEmojiGate.spec.ts`（IO 壳 + 全仓断言，照 `scripts/line-limit.mjs` + `frontend/test/unit/lineLimit.spec.ts` 那套「内核在 scripts/、壳在 test/unit/」的既有分工）
- Modify: `frontend/test/unit/adminUserFormWiring.spec.ts:23,98`（两条逐文件 emoji 断言改引同一个内核，**保留断言语义与历史注释**，别删）
- Test: `frontend/test/unit/noEmojiGate.spec.ts` 自身要**先自证扫描器抓得住**（形状同 `test/backend/test_subprocess_capture_hygiene.py` 的做法：先构造一个必红的样本，再对全仓下断言）

- [ ] **Step 0:** 内核 `scripts/vue-source-scan.mjs` **已由 Task 6 建好**（含 `regionOf`/`uiCodeOf`/`BAD_GLYPH`/`buttonBlocks`/`nativeButtonBlocks`/`attrOf`/`iconForm`/`walkSources`/`readSource`），本 task 不新建，只做收尾。**现存量是六份本域闸**（Task 6/7 各又加了一份，这是当时按 600 行红线做的取舍，不是事故）：`iconComponents.spec.ts`、`settingsIconGate.spec.ts`、`dashboardIconGate.spec.ts`、`dataIconGate.spec.ts`、`selectorIconGate.spec.ts`、`cardActionIconGate.spec.ts`。
  ① 六份全部改成引内核，判据函数不重写；
  ② 接上被留在闸文件里的内核原语：`text circle` 裸属性类匹配（Step 4 全仓正需要）、`h()` 站点定位器、以及被逐字抄了两遍的 `siteOf`（`selectorIconGate.spec.ts:189` / `cardActionIconGate.spec.ts:52`）；
  ③ 把 `dataIconGate.spec.ts:198` 的「正向 breadth 清单」（`📊 ● ◆ ▶ ▾ ⣿ ⤢ ⚠ ️`）搬进内核并**配内核自测**——否则有人收窄 `BAD_GLYPH`，六份闸会一起静默绿；
  ④ **内核的 `el-button-group` 修复至今没有自测**（Task 8 修了 `buttonBlocks` 的 `<el-button` 误吞组内首颗，只有间接覆盖），给 `vueSourceScan.spec.ts` 补一条；**同时 `dataIconGate.spec.ts:93` 的私有副本仍带同一个 `` bug**，迁移时一并删掉私有副本；
  ⑤ 把 `<el-icon>` 的**字面标签**匹配（`cardActionIconGate.spec.ts:409`、`selectorIconGate.spec.ts:211`）改成 `/<el-icon/`，现在这种写法会把更正确的 `<el-icon aria-hidden="true">` 判红。
  ⚠ **时序已满足**：Task 7 清掉了 `ParamSelector` 的 `◀ ▶`、Task 9 清掉了 `⤢⤡`，全仓字形残留已归零 —— 本 task 的全仓闸可以按「0 命中」立判据，不需要 allowlist。
  ⚠ **拆一处 Task 6 自埋的跨批坑**：`selectorIconGate.spec.ts:360-365` 钉住了 `BatchDataTab.vue` 的文案，而 Task 7 正要改那颗按钮 —— **Task 7 会红在 Task 6 的闸上**。本 task 顺手把它换成不依赖具体文案的形状判据。
- [ ] **Step 1: 扩 range。** 现行正则 `[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]` **拦不住** 原分析点名的 Unicode 字形档（审计 §6）：`⏱` U+23F1、`●` U+25CF、`◆` U+25C6、`›` U+203A、`⤢⤡` U+2922/2921、变体选择符 U+FE0F。**三角块必须整段 `U+25B0–U+25BF` 覆盖，不能只写 `▲▼` U+25B2/25BC**——`CollapsibleSection.vue:9` 用的是 `▲▼`(25B2/25BC)，而 `AlertBanner.vue:13`、`QaValidationBar.vue:14` 用的是 `▴▾`(25B4/25BE)，只列前者会漏掉后者（Task 1 实测就是这个漏法）。**同理必须整段覆盖布莱尔块 `U+2800–U+28FF`**（`⠿`=U+283F，Task 1 已换成自制 `Grip`，但它是全计划点名的最高豆腐风险字形，闸里不写这段等于白设）。另加 `─` 等 U+2500–257F 制表块（本仓 `── 分节线 ──` 注释大量使用，Step 3 的注释剥离做扎实了才谈得上禁它）。
  ⚠ **箭头块 `U+2190–U+21FF` 不进禁则集**（Task 4 实测推翻了我先前写的「一并禁」）：`pages/data/GageSummary.vue:9` 的正文「S1→Site 1 … S8→Site 8」用的就是 `→`(U+2192)，那是**说明文字不是图标**，整段禁会把文档性文案判成违规。真正该禁的装饰性三角 `◀ ▶`(U+25C0/25B6) 已在 `U+25A0–U+25FF` 段内。
  ⚠ **`×` U+00D7 不在这几段里，是故意的**：实测 15 处 `×` 是「行数 × 列数」一类数学乘号，只有 `ChartPanel.vue:44`、`ExclusionRulesPanel.vue:92` 两处是 UI 图标且 Task 1 已换成 `Close`。整段禁 U+00D7 会误伤数学用法，所以它进 Step 2 的白名单而不是禁则集——闸靠「UI 出口已无 ×」成立，不靠 ban 码点。
  ⚠ **别把任何一个前批的 range 串照抄成全局判据。** Task 1/2/3/4 各留了一份本域闸（`iconComponents.spec.ts`、`settingsIconGate.spec.ts:46`、`dashboardIconGate.spec.ts:50-51`、`dataIconGate.spec.ts:55-56`），**四份**的禁则集不一致：`settingsIconGate` 只有 `U+25B0–U+25BF`（看不见 `● ◆`），`dashboardIconGate` 与 `dataIconGate` 收到 `U+25A0–U+25FF` + 布莱尔 + 箭头装饰块。本 task 要**取四份并集**并把四份都改成引同一个内核，否则全局闸上线了、四扇本域门还在各守各的窄口径。四份里 `uiCodeOf` 已经**逐字复制了四遍**（Task 4 复审实测 byte-identical），这次一并收成单源。
- [ ] **Step 2: 白名单。** 必须显式放行并写明理由：
  - `×` U+00D7 —— 数学乘号，实测 15 处（`BinSiteCrossTable`、`BatchFilesTable` 等），不是图标。
  - 测试/工具目录、`*.md`、`docs/**`。
  - **不许**给产品码里的 emoji 开逐文件豁免口子——本批 Task 1–9 已清完；真有清不掉的（如导出内容里的字面量），进白名单必须注明「为什么它是数据不是 UI」。
- [ ] **Step 3: 剥离规则。** 现在 `codeOf()` 只滤行首注释（`^\s*(//|/\*|\*|<!--)`），不滤行尾注释也不滤 `<style>`。本仓注释极爱用 `⚠`（`src/**/*.ts` 里 18 处全是注释性）——不补齐就是未来的误报面。实测当前 `src/**/*.vue` 的 style 块/行尾注释里 emoji-range 字符为 **0**，所以现在补剥离开关是干净的。
  ⚠ **别照抄 `iconComponents.spec.ts:31-37` 的 `uiCodeOf`**：它对「前面不是 `:` 的 `//`」一路吃到行尾，模板文本里真出现 `//`（URL、`宽//高` 之类）就会把整行豁免、字形静默漏网。Task 10 的内核必须按 SFC 区块（template/script/style）分别选注释语法，而不是一个正则通吃。
- [ ] **Step 4: 加 aria-label 闸。** 扫 `src/**/*.vue` 里 class/属性含 `text circle`（或 `circle` + `text`）的 `el-button` 行，缺 `aria-label` 即红。
- [ ] **Step 5:** 写红灯 → 实现 → 全绿。**跑法就是 `cd frontend && npx vitest run`，不开浏览器**（T2 档，testing-gates §1）。
- [ ] **Step 6:** ⚠ `frontend/e2e/global/fonts.spec.ts` 是 **Playwright @p2（T3）**、且只断「声明字体栈一致」，**不做任何字形覆盖检查**——本闸不复用它、也不把它当 T1。审计 §6 已核。
- [ ] **Step 7:** 验证 + 提交：`cd frontend && npx vitest run && npm run lint:e2e && npm run build`。

---

### Task 11: 收口——介绍书同步、文档台账、全量门禁

**Files:**
- Modify: `docs/intro/**`（页签/按钮文案与截图；`data.ts` 里若有「N 个能力」等硬编码数，同步）
- Modify: `docs/tasks/todo.md`（本批条目与结果 review）
- Modify: `docs/tasks/lessons.md`（追加本批踩到的新坑，**只追加**，别整体重写）
- 只读: `tasks/e2e-nightly/LATEST.md`（收口前必读最近一轮结论）

- [ ] **Step 1:** 按 `.claude/CLAUDE.md`「产品介绍书定期维护」触发②（改动 UI 页签/按钮的批次收口）同步 `docs/intro/`：`npm run intro:build` → `node scripts/intro/check.mjs` **必须 PASS** → 浏览器走读改动章节（桌面 + 420px，控制台零报错）。截图严禁真实数据入镜。
- [ ] **Step 2:** 全量池 + 后端全套（在 worktree 根）：
  ```bash
  node scripts/e2e_pool.mjs --slots=4
  ```
  判据：末行 `RESULT:`；崩池轮 `verdict=VOID (infra)` 时**重跑才是结论**，不拿它读退化。跑完释放端口。
- [ ] **Step 3:** `docs/tasks/todo.md` 记条目（形如 `# 任务：…`，勾选清单 + 文末 review），`lessons.md` 追加新坑（条目形如 `## 2026-11-30 …`）。
- [ ] **Step 4:** 提交。收口后**不 push**——本仓惯例是本地 FF 并入 master，push 与否由用户决定。

---

## 明确不做

- 不引第三方图标库（`@iconify/vue` 运行时抓 API，桌面端离线必失败；引 `@iconify-json/*` 要给 Electron + PyInstaller 流水线加构建面，而缺口只有 ~13 支）。扩到 30+ 支再议。
- 不动 D 档 39 处纯文字按钮、`el-radio-button`、`el-tag`。
- 不改 `Sidebar.vue` / `FileRowActions.vue` / `UserRowActions.vue` / `FileListToolbar.vue:88–122`（它们是范式锚点，已经对了）。
- 不改 `⤢`/`⤡` 的**形状**（2026-09-06 定稿），只换成同形 SVG。
- 不把 `Topbar.vue:15` 的 `›` 换成图标。
- 不给 emoji 闸加逐文件豁免表。
