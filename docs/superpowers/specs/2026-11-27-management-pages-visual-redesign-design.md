# 三页视觉重做设计：操作审计 / 全部文件 / 组合管理

- 日期：2026-11-27
- 状态：设计已逐节确认，待用户审阅后进入实施计划
- 范围：`frontend/src/pages/admin/AuditLogPage.vue`、`frontend/src/pages/admin/AdminFiles.vue`、
  `frontend/src/pages/data/components/combination/` 下的组合管理页；两个只读后端端点。

## 1. 背景与目标

三页目前“能用但没设计过”：审计页筛选条、表格、分页各自为政；全部文件页未选用户时三枚 KPI 只显示 `--`，
默认空态插画占据近半屏；组合管理页左列表/右详情/文件区/批次目录四层信息各自成块，右栏动作纵向堆叠，
空态文案在右栏与文件区重复。目标是让三页在**不抽共用组件、不碰全局表格基线**的前提下，
按同一套视觉约定完成页内重排，达到“收敛精致”的观感。

### 已确认决策

1. 整体重做三页，视觉基调为“收敛精致”：沿用现有 token 与 amber 品牌色，减少彩色块与 emoji 装饰。
2. 允许新增只读聚合接口，统计带不接受假数据或“当前页推算”的误导数字。
3. 采用 B 方案：只改三页自身样式与页内结构，不抽 `KpiStrip`/`TableCard` 共用件，
   不修改 `frontend/src/styles/element-plus-theme.css` 的全局表格基线。
4. 页内布局允许重排；现有功能行为与 e2e 文案/testid 契约优先保留。

### 非目标

- 不重做用户管理、SFTP 等其他管理页。
- 不改组合数据模型、组合归属逻辑、批次导入流程。
- 不修全局夜间表格底色 `#16213e`（见 §9 已知残留）。
- 不新增搜索、筛选维度、批量操作等本期未点名的新功能；审计页“今日 / 近 7 天 / 近 30 天”
  快捷时间按钮属于已确认的页内交互，不在本条排除范围内。

## 2. 现有事实（已核实）

### 2.1 设计系统与既有组件

- `frontend/src/components/common/Card.vue:1-103` 提供 `default`/`section` 两种表面卡，符合设计指南 §10.4；
  `frontend/src/components/common/Empty.vue:1-81` 符合 §10.8（34px 半透明图标 + 13/600 说明 + 主动作插槽）。
  三页当前都未使用这两个组件，分别使用 `el-card` 与 `el-empty`。
- `frontend/src/pages/admin/components/AdminPageToolbar.vue:1-57` 是现有工具栏壳，含左右槽与三档筛选宽度。
- KPI 胶囊样式已复制三份：`UserKpiChips.vue:43-67`、`AdminFiles.vue:264-283`，
  `UserManagement.vue` 另有同构 `.table-card`；本设计按 B 方案不抽共用件。
- `docs/reference/ui-design-guide.md:320-326`：卡片用 `--card`/`--border`/圆角 12/`--shadow-sm`/内边距 16；
  `:328-335`：表格无斑马纹、行分隔 `--border`、hover 品牌 10%、表头 `--bg-3` + `--text-2` 600、数字右对齐；
  `:358`：空态 34px 半透明图标 + 13/600 + primary 小按钮；`:415-416`：表格样式走全局，禁止页面级 `:deep(.el-table)`；
  `:235`：内容区禁止再写页面名页头。
- `frontend/src/styles/element-plus-theme.css:542-576` 夜间表格写死 `#16213e` 并带 `!important`；
  `:562-568` 的斑马纹覆写依赖 `el-table--striped`。本轮不碰该文件。

### 2.2 e2e 契约（决定实施顺序）

- 审计：`frontend/e2e/admin/audit.spec.ts:288` 用 `td:nth-child(3)` 定位事件列，
  `:340` 依赖 `.el-table__expand-icon` 与 `.detail-json`，`:199/:385` 断言两句空态文案。
- 全部文件：`frontend/e2e/admin/files.spec.ts:83` 断言“请先选择一个用户”，`:87` 使用
  `[data-testid="admin-files-user"]`，`:116` 使用 `.admin-files-kpis`；
  `admin-files-{data,jobs,total}-bytes` 三个 testid 在 KPI 数值上。
- 组合：`frontend/e2e/data/combination-management.spec.ts:84-86,138-139` 断言工作区 `display:grid`、
  左右卡并排坐标与窄屏堆叠；`combination-data.spec.ts:122-124,459` 使用 `.combination-scope-count`。
- 结论：**先做一批纯选择器迁移**，把上述脆弱定位换成稳定 testid，跑绿后再改版式。

### 2.3 后端可提供的数据

- 审计事件：`apps/accounts/models.py:120-151`，`created_at` 单列索引，`(event, created_at)` 组合索引；
  事件码十项见 `apps/accounts/audit.py:55-66`。列表视图 `apps/accounts/views.py:386-404`，
  权限 `audit_log_view`，目前只有分页列表，无聚合端点。
- 管理员文件清单：`apps/datafiles/views/admin_usage_views.py:22-44` 返回每个启用账号的 `usage`；
  `apps/datafiles/storage_usage.py:281-299` 的 `usage` 已含 `file_count`、`by_type{bytes,count}`、
  `jobs_file_count`、`total_bytes`。`by_type` 的键是**磁盘根下第一段目录名**，不是 `format_type`，
  两者不可混称“格式分布”。
- 组合：`DataCombination` 的 `file_count` 由 queryset annotate 得出，前端现有 `combinations` 列表已携带；
  组合页统计可全部前端汇总，不需要新接口。
- 路由顺序：`apps/datafiles/urls.py:28-38` 要求静态路径排在 `include(router.urls)` 之前，
  否则会被 `^files/(?P<pk>[^/.]+)/$` 当成详情吞掉；审计 `audit-events/` 是独立 path
  （`apps/accounts/urls.py:29`），新增子路径不与 router 冲突。

## 3. 共同视觉约定（三页手动一致）

- 页面骨架：统计带 → 工具条 → 内容卡/工作台；不新增内容区页头。
- 统计带：单条卡片、细分隔线，3–5 个指标；图标用语义色，标签 12，数值 22/26 + `tabular-nums`。
- 工具条：审计页与全部文件页沿用 `AdminPageToolbar`；组合管理页使用页内同构工具条
  （左右槽 + 右侧按钮组），不跨域引用 admin 组件。
- 内容卡：页面内用同构卡头（浅底带 + 底分隔）；表格去 `stripe`，表头 `--bg-3`、行 hover 品牌 10%、
  数字右对齐；空态使用 `Empty`，不再用默认大插画。
- 样式边界：不抽共用组件、不改全局表格基线；页内只写语义 `var()`；
  表格变量挂在卡片容器上，避免新增页面级 `:deep(.el-table)`。
- 字体只用九档 `--p-fs-*`；双主题只走语义 token；单文件不超过 600 行。

## 4. 操作审计页

### 4.1 统计带

- 固定“近 7 天”口径，与表格筛选解耦，避免数字随筛选漂移；标签明确写“近 7 天”。
- 四指标：近 7 天事件总数、登录失败、账号锁定、账号变更
  （`password_changed` / `password_reset` / `user_created` / `user_updated` / `user_deleted` 之和）。
- 数据来自新增只读接口 `GET /api/v1/auth/audit-events/summary/`：
  - 权限与列表一致（`IsAuthenticated` + `FeaturePermission('audit_log_view')`）；
  - 返回 `{window_days: 7, total, login_failures, account_locks, account_changes, by_event}`；
  - 计数用 `values('event').annotate(Count)`，不扫 `detail` JSON；
  - 窗口边界按 `TIME_ZONE` 计算，与列表日期筛选同一根时间线；
  - 接口失败时统计带显示“统计不可用”，表格照常加载，不共享错误态。

### 4.2 工具条与表格

- 保留事件、账号、起、止四个筛选；新增“今日 / 近 7 天 / 近 30 天”快捷时间按钮；
  查询与重置收进右侧按钮组；宽度沿用 `AdminPageToolbar` 三档。
- 表格卡头：“审计记录 + 共 N 条 + 刷新”；去掉 `stripe`。
- 列与表现：
  - 时间：`formatAuditTime` 不变，等宽数字；
  - 事件：语义标签（登录成功 success、登录失败/账号锁定 error/warn、账号变更 info、其余中性）；
    状态由文字色 + 淡底承载，淡底只做辅助；
  - 操作者/目标账号：空值用 `AUDIT_PLACEHOLDER` 并把占位色降为 `--text-3`；
  - IP：等宽字体；
  - 详情摘要：保持单行省略。
- 展开详情：上方键值网格（键 12/600、值可换行），下方保留可折叠的原始 JSON 块；
  `.detail-json` 类保留，原始 JSON 仍不脱敏（既有写入侧白名单口径不变）。
- 空态/失败态仍严格区分“暂无符合条件的审计记录”与“审计记录加载失败，请调整条件后重试”，
  改用 `Empty` 并给主动作（重置筛选 / 重试）。

### 4.3 e2e 配合

- 给事件格加 `data-testid="audit-event-cell"`，把 `td:nth-child(3)` 断言迁到该 testid；
- `audit-event`、`audit-username`、`audit-date-from/to`、两句空态文案、展开行原始 JSON 保持不变；
- `.audit-table` 改为 `data-testid="audit-table"`，现有类名可暂留作兼容。

## 5. 全部文件页

### 5.1 统计带

- 放在工具条之上，单卡四指标：数据体积、作业产物体积、总占用、文件数；
  前三枚沿用 testid `admin-files-{data,jobs,total}-bytes`，数据来自现有 `usage`；
  文件数来自新增只读接口。
- 统计带下方一行小号“格式分布”芯片：CTA8290D / CTA8280F / ETS88 / STS8200，只显示非零项。
  注意：现有 `usage.by_type` 是磁盘目录口径，不能拿来做格式分布；格式分布必须来自新接口。
- 未选用户时不显示一排 `--`，改为一句引导“先选择一个用户，查看其占用与文件”。

### 5.2 工具条与表格

- 用户选择器 + 搜索框留在左侧；查询与刷新收进右侧按钮组；
  用户清单加载失败的黄色提示保留。
- 表格卡头：“文件清单 + 共 N 条”。
- 列与表现：文件名保留“已隐藏”标签；产品列改小标签；格式列用中性标签；
  大小右对齐等宽；上传时间等宽；仍无操作列（本页只读）。
- 未选用户时表格区使用紧凑 `Empty`，不再用默认大插画；加载失败与无文件仍区分文案。

### 5.3 接口

新增 `GET /api/v1/admin/files/stats/?owner_id=`：

- 权限 `IsAuthenticated` + `FeaturePermission('data_view_all')`；
- `owner_id` 必填且为整数；缺失或非整数按现有 `validation_error` 信封返回 400；
- 返回 `{file_count, hidden_count, by_format}`，`by_format` 只含该用户非零的格式；
- 路由必须排在 `include(router.urls)` 之前（同 `files/usage/` 的既有注释）；
- 统计接口失败只让统计带显示“统计不可用”，表格照常工作。

### 5.4 e2e 配合

- `.admin-files-table`、`.admin-files-kpis` 迁移到 `data-testid="admin-files-table"` /
  `data-testid="admin-files-kpis"`；
- KPI 三个 testid、“请先选择一个用户”文案、用户选择器 testid 保持不变。

## 6. 组合管理页

### 6.1 统计带

- 四指标：组合总数、批次组合数、组合内文件总数、未分组单文件数；
- 全部由现有 `combinations` 与文件列表前端汇总，不加接口；
- 统计带不包含“未关联批次目录数”，该数字仍在批次目录区显示，避免为此上提该组件状态。

### 6.2 工具条与工作区

- 页级工具条：新建普通组合（primary）、存量归组（带未分组数）；
  两个动作从右侧详情卡上移，`combination-create`、`combination-existing` 两个 testid 随迁。
- 工作区保持 ≥1180px 左右两栏、窄屏上下堆叠，不破坏
  `combination-management.spec.ts:84-86,138-139` 的并排/堆叠断言。
- 左卡“组合列表”：卡头带总数；行内保留 kind 徽标、名称、批次目录、文件数；
  选中态改为左侧品牌色竖条 + 淡底，不再只靠文字变色；行仍是按钮，
  保留 `combination-row-select-{id}` 与 `aria-pressed`。
- 右卡“当前组合”：卡头显示 kind 徽标、名称、大号文件数；操作分两层：
  主操作“Gage 配置 / Buyoff 配置”（有文件才出现），次操作“重命名 / 删除组合”；
  批次组合限制说明收成一条紧凑提示。

### 6.3 文件区与批次目录

- 文件区改成独立 section 卡，内部沿用“有批次 / 缺批次号”分组与
  `BatchFilesTable`；未选组合时整块隐藏，由右卡单点引导，消除重复空态。
- 卡头按组合类型分工（2026-11-27 与 `2467e62` 的实现对齐）：普通组合由组内组头承担
  卡头（名称 + 文件数），不再套一层外层卡头，避免同名同数重复两遍；批次组合保留外层汇总条，
  作为「这是批次组合」的独立小条。
- 批次目录区保持底部可折叠，降为次级表面（更淡的底、更小的卡头）；
  未关联批次保留现条列表与“创建批次组合”。

### 6.4 e2e 配合

- `.combination-scope-count` 迁移到 `data-testid="combination-scope-count"`；
- `.combination-unbatched-group` / `.combination-batch-group` 加稳定 testid 或保留类名；
- “有批次文件 / 缺批次号的文件 / 批次号：缺失”等文案保持不变；
- `combination-workspace`、`combination-manage-panel`、`combination-detail-panel`、
  `combination-current-name`、`combination-files` 等既有 testid 全部保留。

## 7. 测试与验收

### 7.1 T1 后端

- `GET /api/v1/auth/audit-events/summary/`：
  - 七个自然日窗口内的事件计数正确，窗口外事件不计入；
  - `login_failures`、`account_locks`、`account_changes` 与 `by_event` 对得上；
  - 权限：非管理员 403；
  - 响应键固定，空库返回零值而不是空对象。
- `GET /api/v1/admin/files/stats/?owner_id=`：
  - 只统计目标用户；`file_count` 与 `hidden_count` 正确；
  - `by_format` 只含非零格式且计数正确；
  - 权限：非 `data_view_all` 403；
  - `owner_id` 缺失/非整数 400 `validation_error`。

### 7.2 T2 前端单测

- 事件码 → 语义色的纯函数映射（未知码回退中性色）；
- 统计带数值格式化（空值、零值、分布排序与零项过滤）；
- 不新增对页面 DOM 的单元断言；现有 `audit.spec.ts` 等源码扫描判据保持通过。

### 7.3 T3 e2e

- 选择器迁移批先行：`audit-event-cell`、`admin-files-table`、`admin-files-kpis`、
  `combination-scope-count` 等替换脆弱定位，迁移后单独跑绿。
- 新增用例：
  - 审计统计带渲染四指标，表格筛选不影响统计带口径标签；
  - 全部文件页统计带随用户选择更新，未选用户显示引导；
  - 组合管理页统计带数值、选中态竖条/淡底、未选组合时文件区隐藏。
- 回归套件：`e2e/admin/audit.spec.ts`、`e2e/admin/files.spec.ts`、
  `e2e/data/combination-management.spec.ts`、`combination-final-fixes.spec.ts`、
  `combination-data.spec.ts`、`combine.spec.ts` 全部通过。
- 双主题：light/night 各走一遍，标签与统计带对比度按既有 token 配对检查；
  1366×768 与 1920×1080 无横向溢出。

### 7.4 门禁

- 每批提交前 `npm run test:unit` + `npm run test:e2e:affected`；
- 收口按 `docs/reference/testing-gates.md` 跑全量；
- 单文件 ≤600 行；字号只用九档；不新增页面级 `:deep(.el-table)`；
- 不修改 `frontend/src/styles/element-plus-theme.css`。

## 8. 实施顺序

1. 选择器迁移批：只改 e2e 定位与对应 testid，不改变观感；跑相关 e2e 绿。
2. 后端：审计 summary 与文件 stats 两个只读端点 + T1 测试。
3. 审计页：统计带、工具条、表格卡、展开详情、空态。
4. 全部文件页：统计带、工具条、表格、空态。
5. 组合管理页：统计带、工具条、左右卡与文件区、批次目录降级。
6. 双主题与视觉收口：light/night 走查、对比度与溢出检查、全量门禁。

每步独立提交，提交信息按实际 diff 写；触碰前端页面的提交都会命中 affected 清单。

## 9. 风险与已知残留

- **夜间表格底色**：`element-plus-theme.css:542-576` 写死 `#16213e`，本轮按 B 方案不修；
  表格卡在夜间不会完全贴合 `--card`，这是已知残留，不当作缺陷。
- **统计带口径**：审计统计带固定近 7 天，不随筛选变化；标签必须写清，避免用户误读为筛选结果。
- **格式分布口径**：文件页“格式分布”来自新接口的 `format_type`，与现有 `usage.by_type`
  （磁盘目录口径）不是同一件事，文案不得混用“类型/格式”。
- **额外请求**：文件页每次选人新增一条 stats 请求；失败只降级统计带，不阻塞表格。
- **组合统计范围**：组合页统计不带“未关联批次目录数”，该数字只在批次目录区显示。
- **重复样式**：按 B 方案，KPI 胶囊样式仍保留页面副本，不抽共用件；若后续要做统一，
  另立设计系统项目。
- **e2e 坐标断言**：组合页并排/堆叠断言绑定坐标，调整卡头与内边距后必须跑
  `combination-management.spec.ts` 确认阈值仍成立。

## 10. 决策记录

- 2026-11-27：用户选择“整体重做三页”，视觉基调“收敛精致”，允许新增只读聚合接口。
- 2026-11-27：用户选择 B 方案（逐页精修、不抽共用件、不碰全局表格基线），
  并确认页内允许重排。
- 2026-11-27：逐节确认 §3 共同视觉约定、§4 审计页、§5 全部文件页、§6 组合管理页、§7 测试与验收口径。

