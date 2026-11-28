# CP 重复坐标去重（取最新一次）实施计划

来源：2026-11-27 用户批准的设计（聊天记录）。样例：
`Data/SampleData/CP/BN281R4CYCAB_2611120007_A091315-CP1_CP1_20261125110119.csv`
（STS8200，17159 行 / 15103 唯一坐标 / 2056 个坐标各测两次；重测全部追加在文件尾部，
PART_ID 严格递增，115 对结果真的变了。按"保留最后一次"：Yield 76.69% → 87.13%）。

## Global Constraints

- 工作树：`C:\Users\Administrator\Desktop\DataPrase\LQ-DataPrase`，分支 `feature/cp-coordinate-dedupe`。
- **禁止触碰/暂存另一会话的未提交改动**：`docs/reference/testing-gates.md`、
  `docs/superpowers/specs/2026-10-14-e2e-slot-pool-parallel-design.md`、`docs/tasks/lessons.md`、
  `frontend/e2e/helpers/pool-core.mjs`、`frontend/test/unit/e2ePoolCore.spec.ts`、`scripts/e2e_pool.mjs`。
- 只 `git add` 本任务列出的文件；禁止 `git add -A` / `git add .` / `git checkout --` / `git stash`；
  不提交任何未列出的文件。提交信息用 conventional commits，body 写测试证据。
- 不派子代理；不做与本任务无关的重构；单个 `*.py` / `*.ts` / `*.vue` 不超过 600 行。
- 去重语义（唯一口径）：
  - 仅当 `get_coord_columns(df)` 同时找到 X/Y 列、且**存在重复坐标**时生效；否则行为零变化。
  - "最新" = 文件行序最后一条（`keep='last'`）；坐标缺失/非数值的行不参与去重、原样保留。
  - info 形状（JSON 安全）：`{applied: bool, rows_before: int, rows_after: int, removed: int,
    duplicate_coords: int}`；`duplicate_coords` = 有 >1 条有效坐标记录的不同坐标数。
- 真实样例期望值（`skipUnless(os.path.exists(...))`）：rows_before=17159，rows_after=15103，
  removed=2056，duplicate_coords=2056，Pass（SOFT_BIN==1）=13159，Fail=1944，Yield=87.13…%。
- 中文注释仅解释非显然的 WHY；不加多余 docstring。

## Task 1: 去重助手 + 晶圆图/分区良率

### 文件

- `apps/analysis/services/statistics/helpers.py`：新增
  `dedupe_by_coordinate(df, x_col=None, y_col=None) -> tuple[pd.DataFrame, dict]`。
  - 未传列时用同文件 `get_coord_columns`；无坐标列 → `(df, {applied: False, ...如实计数})`。
  - 坐标 `pd.to_numeric(..., errors='coerce')`；有效坐标子集 `drop_duplicates([x,y], keep='last')`；
    无效坐标行原样拼回；按原始 index 排序，保证顺序稳定；不修改入参。
  - **坐标多样性守卫（2026-11-27 裁决）**：仅当 `unique_coords >= 2` 且
    `unique_coords / valid_rows >= 0.2` 才去重；否则 no-op。实测 Gage 100 行/1 坐标、
    CTA8280F 10000 行/1 坐标、CTA8290D 2525 行/1 坐标都是占位坐标，不能塌成 1 die；
    CP 样例 15103/17159≈88% 通过。常量 `MIN_UNIQUE_COORDS=2`、`MIN_UNIQUE_RATIO=0.2` 放助手模块。
  - 返回 info 见 Global Constraints。
- `apps/analysis/services/data_services/wafer_map.py`：`compute_wafer_map_data` 入口去重；
  fail mask / points / geometry / bin / site / serial / param 取值都用去重后的 df；
  返回值新增 `'dedupe': info`。
- `apps/analysis/views/analysis_views.py`：`wafer_map` 响应新增 `'dedupe': wm['dedupe']`。
- `apps/analysis/views/statistics_views.py`：`zonal_yield` 在坐标守卫之后去重；xs/ys/fail_mask/
  geometry/zones 全部基于去重后的 df；响应新增 `'dedupe': info`。
- `apps/analysis/tests_wafer_map_points.py`：**计划补登记**——原夹具用随机坐标，去重后会塌缩，
  50k 行速度守卫失去意义；只把坐标生成改成唯一网格，断言/阈值不动（Task 1 已实施并评审接受）。
- `test/backend/test_duplicate_coordinates.py`（新建）：
  - 助手：last 胜出（同名坐标保留末行值）；无效坐标行保留；无坐标列原样返回且 `applied=False`；
    无重复时 `removed=0/applied=False`；info 计数精确。
  - `compute_wafer_map_data`：合成 2 个重复坐标（不同 bin/status）→ points 只有 2 个 die、
    stats.total=2、返回 `dedupe`。
  - zonal 视图接线：用 `unittest.mock.patch` 替换 `statistics_views._load_df_from_request`，
    返回合成 df/metadata/DataFile 简单对象，断言 zones 的 total 之和 = 去重后 die 数、
    响应含 `dedupe` 且 `removed` 正确。
  - 真实样例：解析后 `compute_wafer_map_data` → points=15103、stats.total=15103、
    dedupe 四项与 Global Constraints 一致；`compute_wafer_zone_stats` 三区 total 之和=15103。

### 验证

`PYTHONUTF8=1 python -X utf8 manage.py test test.backend.test_duplicate_coordinates apps.analysis.tests_api_contract apps.analysis.tests_wafer_map_points apps.analysis.tests_batch4_contract`

## Task 2: 相关性（散点/矩阵）+ 仪表板良率

### 文件

- `apps/analysis/services/data_services/correlation.py`：`compute_correlation_scatter` 入口去重，
  返回值新增 `'dedupe': info`（n 是去重后再按双参数有限值过滤的样本数）。
- `apps/analysis/views/analysis_views.py`：**不要改**——correlation 端点已经是
  `return Response(clean_data(result))`，service 返回值里的 `dedupe` 自动透传；该文件 599/600 行，
  任何新增行都会触线。
- `apps/analysis/views/statistics_views.py`：`correlation_matrix` 在 `_load_df_from_request` 之后、
  only-fail / low-CPK / bin1 过滤之前去重；响应新增 `'dedupe': info`。
- `apps/dashboard/services.py`：`compute_dashboard_summary` 入口去重；**良率口径**（Bin 统计、
  `compute_pass_yield`、Site 良率、quality_alerts）用去重 df；`total_rows` 改为去重后的 die 数；
  `test_item_overview` / 参数普查仍用原始 df（参数分析不加去重，用户已定范围）。payload 新增
  `'dedupe': info`。
- `test/backend/test_dashboard_summary_service.py`：**计划补登记**——payload 键集锁加 `dedupe`（1 行）。
- `test/backend/test_duplicate_coordinates.py`（追加）：
  - scatter：4 行 2 个重复坐标 → n=2，r 按末行值计算；info 正确；无坐标文件行为不变。
  - matrix：重复坐标文件 sample_size = 去重后完整行数。
  - dashboard：合成重复坐标 + pass/fail bin → `metrics.total_rows`/`pass_count`/`fail_count`/
    `yield_pct`/Bin 构成按 die；`test_item_overview` 的 `data_count` 仍按原始记录数（显式断言
    两者不同）；真实样例：`total_rows=15103`、`yield_pct≈87.13`、去重 info 正确。
  - 真实样例相关性：选两个有变异的数值参数（如 `VthHS` 与 `Idlin_HSCS_60mV`），断言 n =
    去重后两列均有限的样本数（测试内现算，不写死）。

### 评审遗留（顺带修，均在 T2 写域内）

- **低 CPK 缓存键帧判别（评审 Important）**：`apps/analysis/views/_helpers.py` 的
  `_low_cpk_cache_key` / `cached_low_cpk_items` 增加 `frame_key: str = ''` 并并入键；
  `statistics_views.py` 矩阵调用传 `frame_key='coord-dedupe'`；补缓存判别测试到
  `apps/analysis/tests_low_cpk_cache.py`。其余调用方默认空串保持原键。

- 在 Task 1 的真实样例用例中补 `pass_count=13159`、`fail_count=1944`、`yield_pct≈87.13`。
- `statistics_views.py` zonal 注释删掉「指纹半径被孤立点拉偏」半句（去重不影响 min/max 几何）。
- `test_duplicate_coordinates.py` 的 `SAMPLE` 改成 `os.path.dirname(__file__)` 相对路径。

### 验证

`PYTHONUTF8=1 python -X utf8 manage.py test test.backend.test_duplicate_coordinates apps.dashboard.tests apps.analysis.tests_api_contract`

## Task 3: 前端去重提示（双主题）

### 文件

- `frontend/src/utils/dedupe.ts`（新建）+ `frontend/test/unit/dedupeNote.spec.ts`：
  `formatDedupeNote(info)` → `已按坐标去重：{removed} 条重测记录取最新一次（共 {rows_after} die）`；
  非 applied/缺字段 → 空串。T2 覆盖。
- `frontend/src/pages/analysis/components/WaferMapPanel.vue`：`waferData.dedupe` 存在且 applied 时，
  在图表卡下方显示提示，挂 `data-wafer-dedupe-note`；用 token 双主题。
- `frontend/src/pages/analysis/components/CorrelationToolsTab.vue`：散点卡显示同一提示，
  挂 `data-corr-dedupe-note`；矩阵卡 meta 行加 `· 按 die 去重 -N`（同一 info）。
- `frontend/src/pages/dashboard/DashboardPage.vue` / `OverviewStrip.vue`（按现有结构选一处）：
  **`dedupe` 在 payload 顶层（`payload.dedupe`，不是 `metrics.dedupe`）**；前端类型补 `DedupeInfo`，
  Yield 附近显示 `良率按 die 最新一次（去重 -N）`，挂 `data-dashboard-dedupe-note`；无 info 不渲染。
- 类型放 `frontend/src/types/index.ts`（`DedupeInfo`）或组件内联，保持一个来源。

### 验证

`cd frontend && npm run test:unit && npm run build`

## Task 4: e2e + 文档

### 文件

- `frontend/e2e/analysis/cp-duplicate-coords.spec.ts`（新建，@p1/@analysis）：
  - 进 `/analysis` → 晶圆图 tab → 文件选择器找 `BN281R4CYCAB`；列表中没有该文件则 `test.skip`。
  - 加载 → 断言 title subtext 含 `Total: 15103`、左栏统计表总 die=15103、
    `[data-wafer-dedupe-note]` 可见且含 `2056`。
  - 相关性 tab 选同一文件与两个有变异的参数 → `[data-corr-dedupe-note]` 可见且含 `2056`；
    n 的精确值由 T1 承重，e2e 只断接线。
  - 运行：先 `npm run build`，再
    `E2E_PORT=21021 E2E_FRONTEND_PORT=22021 E2E_SKIP_BUILD=1 npx playwright test e2e/analysis/cp-duplicate-coords.spec.ts --project=P1 --workers=1`
    （端口被占就换 21022/22022 等；一条命令只跑这一档）。
- `docs/intro/.vitepress/theme/data.ts` + `docs/intro/guide/05-analysis.md`：晶圆图/相关性各加一条
  "重复坐标取最新一次"的说明；跑 `node scripts/intro/check.mjs`。
- `docs/tasks/todo.md`：追加本轮任务记录（口径、实测数字、门禁结果）。**不碰 lessons.md**。

### 验证

`cd frontend && npm run build && cd .. && node scripts/intro/check.mjs`；再跑上面的定向 e2e。
