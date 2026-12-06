# 功能增强批：Bin 全部合计 / 测试项总览 Range / 快速导出 Top X Fail 分布

## 背景

三个用户需求（2026-12-06 已与用户逐项确认口径）：

1. **批次良率**：Bin 分布卡目前按文件（阶段下拉单阶段）展示，要求加入跨文件「全部合计」视图，并作为默认项；卡内 Bin 构成 / Site 良率 / Bin×Site / UPH 一并按当前范围（受阶段胶囊过滤影响）合计。
2. **测试项总览**：表格新增 Range 列（Max − Min），插在 Max 与 LSL 之间。
3. **分布图导出**（文件管理页 → 导出工具 tab）：新增快速导出「前 X 个 Total Fail 测试项」的分布；X 可配置（默认 10）；选取按 `total_fail_count` 降序，导出顺序仍按测试数据列序；一键直接导出 Excel。

## Global Constraints（所有任务共用）

- **工作树绝对路径**：`C:\Users\Administrator\Desktop\DataPrase\LQ-DataPrase-feat-enhance`，分支 `feat/total-bin-range-quick-export`，基点 `b8ddc0b5`（master HEAD）。**所有命令先 `cd` 进该工作树**；禁止读写主检出 `C:\Users\Administrator\Desktop\DataPrase\LQ-DataPrase`（那里有另一会话的未提交改动）。不要并行派发实现子代理。
- **依赖已就绪**：工作树内 `.venv`、`Data`、`frontend/node_modules` 三个 junction 已指向主检出。后端命令用 `./.venv/Scripts/python.exe`（在 frontend 目录下调 vitest 用 `npx`）。
- **600 行红线**：任何被 `git ls-files '*.py' '*.ts' '*.vue'` 跟踪的文件不得超过 600 行（`frontend/test/unit/lineLimit.spec.ts` 机械判定）。若改动会顶线，先外移等量既有代码再接线。**已实测**：`frontend/e2e/dashboard/dashboard.spec.ts` = 598 行（Task 2 只允许原地改表头清单行，不得新增行）、`frontend/e2e/exports/exports.spec.ts` = 599 行（Task 3 的 e2e **必须放新文件** `frontend/e2e/exports/quick-fail-export.spec.ts`）。
- **双主题**：新增 UI 只用语义 token（`--text` / `--text-3` / `--bg-2` / `--border` / `--brand` 等），不写死颜色；light/night 都可用。
- **图标**：只用 `@element-plus/icons-vue` 或仓内既有 SVG 图标组件，禁 emoji / 伪字形。
- **测试分层**（`docs/reference/testing-gates.md`）：先写测试再实现。T1 = 后端 `apps/*/tests*.py`；T2 = `frontend/test/unit/`（vitest，纯函数）；T3 = `frontend/e2e/`（Playwright，只做接线/渲染证明）。同一判据 T1/T3 都能表达时 T1 写全组合、T3 一条接线。
- **每个任务提交前**：跑该任务聚焦测试 → `npx vitest run`（全量 T2）→ 前端改动另跑 `npm run lint:e2e` 与 `npm run build` → `cd frontend && npm run test:e2e:affected`（工作树脏态下默认按 diff 选例；**判绿取日志末行 `RESULT:`，不取 `$?`**；出现 `NO AFFECTED TESTS` 不算绿）→ 本地 `git commit`（**不 push**）。
- **提交信息**：subject 一行说清做了什么（≤72 字符，沿用仓内 `feat(scope): …` 风格），机理与验证进 body；不要写「按计划」这类空话。
- **不允许**：`git clean -fdx`、碰 `Data/`、动 `C:\lqdp-e2e\slots`、跑全量池（收口由控制器统一跑）。
- 定向 Playwright（T3）：一条 bash 命令只跑一个档位；跑前确认所选端口空闲，命令形如
  `E2E_PORT=<空闲> E2E_FRONTEND_PORT=<空闲> E2E_SKIP_BUILD=1 npx playwright test <spec> --project=P1 --workers=1`（在 `frontend/` 下）。端口在 21001+ 范围挑，先 `netstat -ano | grep LISTENING` 核对。
- **报告纪律**：每完成一节就把结果追加进报告文件（不要最后一次性写），报告路径由派工书给出。

## Task 1: 批次良率 Bin 分布「全部合计」

### 需求

Bin 分布卡的阶段下拉首位新增「全部合计（N 个文件）」并作为**默认选中项**（原单文件项保留）。选中合计时，卡内四块均按 `props.phases`（已受阶段胶囊过滤）跨文件合计：

1. Bin 构成 Pareto：按 bin 名累加计数；
2. Site 良率：累加各文件 site pass/total，总体良率 = Σpass / Σtotal × 100（保留 2 位；分母 0 → 0）；
3. Bin × Site 交叉表：复用既有按阶段聚合；
4. UPH：仅当至少一个文件带 `uph` 时聚合，否则空态；
5. 三个分区标题的阶段标识显示「全部合计」。

切换阶段胶囊后：当前选择仍是合法值（含合计）就保持；失效值回退到合计（无文件时回空）。

### 实现

- `frontend/src/utils/batchAggregation.ts` 新增纯函数：

```ts
/** 按 bin 名跨阶段累加计数（Bin 构成 Pareto 的合计口径）；按 binSortKey 排序保证确定性。 */
export function aggregateBinPie(phases: BatchAggPhase[]): { name: string; value: number }[]
```

  - 遍历 `phases[].bin_info`，`name = String(binfo.name ?? '')`，空名跳过；
  - `value = Number(binfo.value ?? 0)`，非有限值跳过；
  - 累加后按既有私有 `binSortKey` 排序（Pass bin 最前、数字升序，与 `aggregateBinSiteTable` 一致）；
  - 无数据返回 `[]`。

- `frontend/src/pages/dashboard/components/batch/BatchBinSection.vue`：
  - 常量 `const TOTAL_PHASE = '__total__'`；`const isTotal = computed(() => selectedPhase.value === TOTAL_PHASE)`；
  - 下拉选项：合计项放首位（`v-if="phases.length"`，label `全部合计（${phases.length} 个文件）`，value `TOTAL_PHASE`），后跟原阶段项；
  - `selectedPhaseLabel`：合计 → `全部合计`；单阶段 → `phaseLabel(选中项)`；无 → `-`。模板三处 `.cb-phase` 从 `{{ selectedPhase || '-' }}` 改用它；
  - 默认与回退：`watch(() => props.phases, …, { deep: true, immediate: true })` 中，合法值集合 = `[TOTAL_PHASE, ...phases.map(phaseKey)]`；当前值不合法时，`phases.length ? TOTAL_PHASE : ''`（原逻辑回退 `phases[0]` 的阶段键，改为合计）；
  - `phaseBinPieData`：合计 → `aggregateBinPie(props.phases)`；否则原逻辑；
  - `phaseSiteYieldRows`：合计 → `aggregateSiteYield(props.phases, props.sortedSites)`；否则原逻辑；
  - `phaseBinSite`：合计 → `aggregateBinSiteTable(props.phases, props.sortedSites)`；否则原逻辑；
  - `phaseUph`：合计 → `props.phases.some((p) => p.uph) ? aggregateUph(props.phases) : null`；否则原逻辑；
  - `phaseOverallYield`：合计 → `Σ Number(p.pass_count) / Σ Number(p.total)`，乘 100 后 `Math.round(x*100)/100`，分母 ≤0 → 0；否则原逻辑。

- 不需要改后端（`phases[].bin_info/site_total/site_pass/uph` 已具备）。

### 测试

- T2：`frontend/test/unit/batchAggregation.spec.ts` 新增 `aggregateBinPie` 用例：
  1. 两个阶段同名 bin 累加（如 `[{name:'1',value:3},{name:'2',value:2}]` + `[{name:'1',value:4},{name:'3',value:1}]` → `[{name:'1',value:7},{name:'2',value:2},{name:'3',value:1}]`，Pass bin 最前）；
  2. 缺 `bin_info` / 空 value / 非有限值容错；
  3. 空 phases → `[]`。
- T3：`frontend/e2e/batch/batch-phase.spec.ts` 7.7 段改为新口径：
  - UIS 胶囊过滤（1 个文件）时下拉默认「全部合计」，`Bin × Site` 小标题含「全部合计」；记录 `uisTotal`；
  - 取消 UIS 过滤后仍为「全部合计」，`readBinSiteTotalAll` = `uisTotal * 4`（4 个文件是同一份样例的复制）；
  - 显式选择 `UIS1.0` → 小标题含 `UIS1.0`，Total 回到 `uisTotal`；
  - 再显式选择 `CP1`（既有断言）→ 仍为 `uisTotal`。
  - 顺带 grep `frontend/e2e/batch/` 其余 spec，若有依赖「默认第一个阶段」的断言一并修正。若 `batch-phase.spec.ts` 因此超 600 行限制的适用面需先确认（e2e 文件也在约束内，超限按既有规则处理）。

### 验证与提交

- `cd frontend && npx vitest run test/unit/batchAggregation.spec.ts` 绿；
- 定向 T3：`E2E_SKIP_BUILD=1 E2E_PORT=<空闲> E2E_FRONTEND_PORT=<空闲> npx playwright test e2e/batch/batch-phase.spec.ts --project=P1 --workers=1` 绿（日志贴进报告）；
- `npx vitest run` + `npm run lint:e2e` + `npm run build` + `npm run test:e2e:affected`（末行 `RESULT:` 判绿）；
- commit，subject 建议：`feat(batch): Bin 分布新增跨文件全部合计口径`。

## Task 2: 测试项总览 Range 列

### 需求

仪表板「测试项总览」表格在 `Max` 与 `LSL` 之间插入 `Range` 列：值 = 数据列 `max − min`（4 位小数），无有效数据时显示 `N/A`；右对齐、`sortable="custom"`，与 Min/Max 同款渲染。

### 实现

- 后端 `apps/dashboard/services.py::compute_test_item_overview`：
  - 行字典初始化加 `'range': None`；
  - 在 `if is_limit_param` 且 `len(data_series) > 0` 分支内，用同一组原始值补：
    `min_v = float(data_series.min())`、`max_v = float(data_series.max())`，
    `row['min'] = round(min_v, 4)`、`row['max'] = round(max_v, 4)`、`row['range'] = round(max_v - min_v, 4)`（替换现在分别调 `data_series.min()/max()` 的写法，数值不变）。
  - 无规格限的 fail 项、全 NaN 列：`range` 保持 `None`。
- 前端 `frontend/src/types/index.ts`：`TestItemOverview` 增加 `range: number | null`（放在 `max` 之后）。
- 前端 `frontend/src/pages/dashboard/components/TestItemOverviewSection.vue`：Max 列后插入

```html
<el-table-column prop="range" label="Range" width="100" align="right" sortable="custom">
  <template #default="{ row }">
    <span v-if="row.range !== null">{{ fmtNum(row.range) }}</span>
    <span v-else class="cell-na">N/A</span>
  </template>
</el-table-column>
```

- **不改** HTML 报表（`apps/export/html_report/tables.py` 仍 12 列；本次只加应用内总览列）。

### 测试

- T1：`apps/dashboard/tests.py`：
  - `test_numeric_stats_correct`：补 `self.assertEqual(p1['range'], 3.0)`（min 1.0 / max 4.0）；
  - `test_fail_without_limits_shows_none_stats`：None 键集合加 `'range'`；
  - `test_all_nan_column_yields_none_stats`：补 `assertIsNone(rows[0]['range'])`；
  - `test_inf_cells_excluded_from_stats`：补 `assertEqual(row['range'], 2.0)`（inf 被剔除后 min 1 / max 3）。
- T3：`frontend/e2e/dashboard/dashboard.spec.ts` 表头清单改为 13 列（`Max` 后加 `Range`），同步注释；`frontend/e2e/dashboard/overview-table-layout.spec.ts` 的合成行补 `range` 字段（可为 null），确认横向溢出断言仍成立。
- 运行：`.venv/Scripts/python.exe manage.py test apps.dashboard` 绿；定向 dashboard e2e 绿。

### 验证与提交

- `./.venv/Scripts/python.exe manage.py test apps.dashboard`；
- `npx vitest run` + `npm run lint:e2e` + `npm run build` + affected 门禁；
- T3 定向：`test e2e/dashboard/dashboard.spec.ts e2e/dashboard/overview-table-layout.spec.ts --project=P1 --workers=1`（同一档位一条命令）；
- commit，subject 建议：`feat(dashboard): 测试项总览新增 Range 列`。

## Task 3: 导出工具快速导出前 X 个 Total Fail 测试项分布

### 需求

文件管理页 → 导出工具 tab 的「批量导出参数分布图」卡内，「选择参数」步骤下新增一行快速导出：

- 控件：`快速导出 · 前 [X] 个 Total Fail 测试项 · [快速导出 Excel]`；X 为数字输入（1–100，默认 10）；
- 点击后：取当前文件的 dashboard 汇总 → 按 `total_fail_count` 降序挑选前 X 个「可导出的测试项」（须在导出参数列表中；不足则按排名继续补足）→ **按测试数据列序重排**后写入参数选择器（可见）→ 直接复用现有 `onExportBatch('xlsx')` 提交作业；
- 无 fail 项：warning，不提交；取数失败：提示（沿用 axios 拦截器，不自造第二条 toast）；
- 沿用当前图表开关（Limit/3σ/4σ/6σ/正态/KDE）、Sigma 与分组配置；`X` 不进请求体，仅用于选取。

### 实现

- 新文件 `frontend/src/pages/data/composables/exportFailTop.ts`：

```ts
export interface FailOverviewRow {
  name: string
  total_fail_count?: number | null
}

/**
 * 快速导出选取：按 total_fail_count 降序取前 n 个，再按测试数据顺序还原。
 * available 给出时：只在其中挑选，并按 available 的顺序输出（即导出参数列序）。
 */
export function pickTopFailParams(rows: FailOverviewRow[], n: number, available?: string[]): string[]
```

  - `limit = Math.max(0, Math.floor(Number(n) || 0))`；0 → `[]`；
  - 候选：名字非空、`Number(row.total_fail_count ?? 0) > 0`、且（未给 available 或 available 包含该名）；
  - 排序：计数降序，计数相同按原始行序升序；取前 `limit`；
  - 输出顺序：给了 available → 按 available 下标升序；否则按原始行序升序；
  - 纯函数、无 DOM / 无网络。

- `frontend/src/pages/data/ExportToolsTab.vue`：
  - import `analysisApi`（`../../api/analysis`）、`pickTopFailParams`、`Download` 图标；
  - state：`failTopN = ref(10)`、`quickFailLoading = ref(false)`；
  - 模板：在 `<ExportParamSelector>` 之后加 `<div class="quick-fail-row">`（样式用 token，`data-testid`：按钮 `quick-fail-export`、输入 `quick-fail-n`、行 `quick-fail-row`）；
  - handler：

```ts
async function onQuickFailExport() {
  if (!props.fileId || quickFailLoading.value) return
  quickFailLoading.value = true
  try {
    const { data } = await analysisApi.getDashboard(props.fileId)
    const rows = (data?.test_item_overview ?? []) as FailOverviewRow[]
    const picked = pickTopFailParams(rows, failTopN.value, params.value)
    if (!picked.length) {
      ElMessage.warning('当前文件没有 Total Fail 测试项可导出')
      return
    }
    localParams.value = picked
    onExportBatch('xlsx')
  } catch {
    ElMessage.error('获取 Fail 测试项失败，请稍后重试')
  } finally {
    quickFailLoading.value = false
  }
}
```

  - 按钮 `:loading="quickFailLoading"`、`:disabled="exporting || !params.length"`；输入 `:min="1" :max="100"`。
  - 提示文案：`按 Total Fail 降序选取，导出顺序按测试数据列序`（`--text-3`）。

- 后端零改动（`/summary/` 已有进程内缓存与 `total_fail_count`）。

### 测试

- T2：`frontend/test/unit/exportFailTop.spec.ts`：
  1. 排名后还原数据序：rows `[A:3, B:0, C:5, D:2]`、n=2 → `['A','C']`；
  2. 并列按原始行序；n 超过可用数 → 全部有 fail 项按数据序；
  3. `n=0` / 负数 / 非数字 → `[]`；null / 缺字段按 0；
  4. `available` 过滤：不在 available 的 fail 项被跳过且用后续排名补足，输出按 available 顺序。
- T3：新建 `frontend/e2e/exports/quick-fail-export.spec.ts`（**不得加进 599 行的 `exports.spec.ts`**，会撞 600 红线），内容一条接线用例：
  - 进入数据管理 → 导出工具 tab、选文件、等 histogram 参数列表（参考 `exports.spec.ts` 的 `Export Tools Tab` 段，把必要的文件选择/等参数小工具内联进新文件，不重构旧文件）；
  - 用真实参数名前 4 个构造 `/api/v1/summary/` 路由响应：`total_fail_count` 依次为 `1, 9, 0, 5`（其余字段可 N/A）；
  - X 输入设为 2，点击快速导出；`waitForRequest` 拦截 `POST /api/v1/jobs/export_batch_charts/`，断言 body：`format === 'xlsx'`，`params` 深等于「按计数前 2 名再按数据序」的两个参数名；
  - 断言参数选择器已回填这两个参数（可见反馈）；
  - 不得依赖真实文件的 fail 分布（全部来自 route stub）；`page.route('**/api/v1/summary/**', …)` 必须在触发点击前注册。

### 验证与提交

- `cd frontend && npx vitest run test/unit/exportFailTop.spec.ts`；
- 定向 T3：`E2E_SKIP_BUILD=1 E2E_PORT=<空闲> E2E_FRONTEND_PORT=<空闲> npx playwright test e2e/exports/quick-fail-export.spec.ts --project=P1 --workers=1`；
- `npx vitest run` + `npm run lint:e2e` + `npm run build` + affected 门禁；
- commit，subject 建议：`feat(export): 快速导出前 X 个 Total Fail 测试项分布`。

## Task 4: 介绍书同步

触发依据：`.claude/CLAUDE.md` 产品介绍书维护一节（改动列名/按钮/判定口径的批次收口须同步 `docs/intro/`）。

- `docs/intro/guide/03-dashboard.md`：
  - 第 27 行总览描述 12 列 → 13 列（Min/Max 后加 Range，说明 = Max − Min，无数据 N/A）；
  - 第 40/60 行批次良率 Bin 分布：补充「阶段下拉默认『全部合计』，卡内四块按当前范围跨文件合计；单阶段口径仍可选」。
- `docs/intro/guide/10-faq.md`：Total Fail / Only Fail 问答里的「测试项总览为 12 列」→ 13 列。
- `docs/intro/guide/04-data.md` 与 `docs/intro/.vitepress/theme/features/data.ts`：导出工具章节补快速导出（前 X 个 Total Fail、默认 10、按数据列序）；若 `ExportWizardMock.vue` 的步骤图明确画了导出按钮，评估是否加一行（不改也可，不夸大）。
- 验证：`npm run intro:build`（在仓库根；若脚本要求先装依赖，按 `package.json` 的 intro 脚本执行）→ `node scripts/intro/check.mjs` 必须 PASS。
- commit，subject 建议：`docs(intro): 同步全部合计/Range 列/快速导出三处功能`。

## 收口清单（控制器执行，非子任务）

- 全量 T2：`cd frontend && npx vitest run`；
- 后端全套：`.venv/Scripts/python.exe manage.py test test.backend apps.<枚举 apps/ 下每个目录>`（label 不许手打 `apps.*`；按 `scripts/e2e_nightly.mjs` 的枚举方式）；
- `npm run lint:e2e`、`npm run build`、`node scripts/intro/check.mjs`；
- 全量池：`node scripts/e2e_pool.mjs --slots=4`（约 10–13min；判 `RESULT:` 行；跑前 `netstat` 核对端口，跑完释放）；
- 整支最终评审（代码审查员，whole-branch diff）；
- 更新 `docs/tasks/todo.md` 本任务条目（勾选 + Review 段）。
