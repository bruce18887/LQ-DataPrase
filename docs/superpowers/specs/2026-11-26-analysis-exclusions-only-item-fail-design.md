# 数据分析排除规则与“仅本项 Fail”统计设计

日期：2026-11-26
状态：设计已获用户批准，待实施计划
范围：单文件分析页、查看数据表头、仪表板测试项总览

## 1. 目标

本次增强包含四件事：

1. 单文件分析页支持从数据筛选中移除指定数据；直方图圈选右键可直接排除选中的数据；
   也可以手动输入数值范围排除。
2. SITE 统计增加设置项“仅此项 Fail”。勾选后，仅统计“到达当前测试项且只有当前项失败”
   的芯片；在其他测试项也失败、或更早失败的芯片不进入该项的 SITE 计算。
3. 查看数据页在测试项表头显示该列“有效 N”和“仅本项 Fail”颗数，按整个文件固定口径。
4. 仪表板测试项总览的 Fail 改为同一“仅本项 Fail”口径，保持 11 列不改版式。

本设计不修改源文件、不新增数据库字段，也不改变现有 Mean/STD/CPK 的计算口径。

## 2. 现状证据

以下均已在工作树中核对：

- 单文件分析的数据筛选集中在 `frontend/src/pages/analysis/components/DataFilterSection.vue`
  的五个复选框与异常值/敏感度控件；状态保存在
  `frontend/src/stores/analysisTabs.ts` 的 `createFilterState()`。
- 直方图请求由 `frontend/src/pages/analysis/composables/useHistogram.ts` 组装；圈选由
  `frontend/src/pages/analysis/composables/useChartBrushSelect.ts` 以 zrender 指针事件实现，
  直方图产生 `value_range`，序列图产生 `serials`。右键菜单在
  `frontend/src/pages/analysis/components/ChartContextMenu.vue`，目前只有“新建子集直方图 /
  清除选择”和高亮模式的“打开子集直方图 / 清除高亮”。
- 现有 inclusion 选区已实现严格校验、闭区间过滤、序列列匹配、空选区与 10 万 serial 上限，
  见 `apps/analysis/services/data_services/subset_selection.py`。本次排除规则沿用其匹配语义，
  但不复用“命中为空即 400”的 inclusion 行为。
- 现有红格判定在 `apps/analysis/services/statistics/limits.py::_scan_limit_cells`：
  Bin 有值且不为 1，且测试值严格越 RDL 限值才记入 `fail_cells`；只有上下限都可解析的列
  才会被扫描。`fail_cells` 中还会包含 Bin 失败列本身。
- 现有 `calculate_fail_test_item_statistics` 统计的是“失败单元格次数”，不是芯片数，
  也没有 first-fail 或“仅本项失败”概念。
- SITE 表当前只有 Site / Yield / Fail / <Min / >Max 五列，见
  `frontend/src/pages/analysis/components/SiteStatsTable.vue`。其数据不是独立请求，
  而是由直方图响应的 `site_stats` 派生（`useSiteStats.ts`）；后端计算入口在
  `apps/analysis/services/data_services/histogram.py::compute_histogram_stats` 的
  `compute_site_stats` 调用。
- `compute_site_stats` 当前的 Fail 是当前参数在所选 range_type 限值之外的次数，
  分母是该 Site 的全部行，不检查其他测试项，见
  `apps/analysis/services/statistics/site_yield.py`。
- 查看数据由 `/browse/` 服务端分页返回 `headers/data/fail_cells/col_meta`，
  无法用当前页数据准确汇总整个文件。两行表头由
  `frontend/src/pages/data/components/browser/browserColumns.ts` 的 `headerName` 换行
  与 `data-browser-grid.css` 的 `.dp-header-2l` 样式实现，现状恰好两行、列宽 150px。
- 仪表板 `/summary/` 的 `test_item_overview` 当前是 11 列；`fail_count` 来自失败单元格
  次数，`percentage` 是“该测试项失败次数 / 所有测试项失败次数”，见
  `apps/dashboard/services.py::compute_test_item_overview`。
- `frontend/src/pages/analysis/components/SingleParamTab.vue` 为 589 行，
  `frontend/src/pages/data/DataBrowserAgGrid.vue` 为 600 行；实现必须遵守 600 行硬约束。
- 工作树已有组合管理 UI、文档与对应 e2e 的未提交改动；本设计不触碰这些文件，
  实施时不得整文件覆盖既有在制品。

## 3. 已确认决策

| 决策点 | 结论 |
|---|---|
| 芯片粒度 | 一行按一颗芯片记录计；不按 Serial 去重 |
| 测试项与顺序 | 具有有效双规格限的数值列；测试顺序按 DataFrame/CSV 列顺序 |
| 有效/到达数 | 到达当前测试项且当前值有限；更早测试项失败的芯片不计 |
| 仅本项 Fail | 失败测试项集合恰好只有当前项；Bin-only 与多因失败均不计 |
| SITE 开关 | 仅改变 SITE 表分子分母，不改变直方图与统计卡 |
| 表头计数 | 整个文件固定口径，不随表格 Pass/Fail/Site 显示筛选变化 |
| 仪表板 | 保持 11 列，原位改 Fail 语义与百分比口径 |
| 排除规则 | 序列号规则与参数范围规则取并集；范围闭区间；当前文件全分析计算生效 |
| 排除生命周期 | 切测试项保留；切文件/换账号清空；不持久化、不修改源文件 |
| 排除生效面 | 参数列表、直方图、序列图、QQ、箱线图、子集、SITE/3D；其它页与导出不继承 |

## 4. 统计定义

### 4.1 行、测试项与失败集合

对一份解析后的 DataFrame：

- `df.index` 中的一行是一颗芯片记录。
- `BIN_COL` 是 `get_bin_column_name(metadata['format'])` 对应的列。
- `TEST_PARAMS` 是 `get_columns_with_limits(df, metadata)` 的结果，顺序沿用 `df.columns`。
- 对每一行的 `fail_cells[idx]`，令：
  - `test_fail_set(idx) = set(fail_cells[idx]) - {BIN_COL}`
  - `bin_failed(idx) = BIN_COL in fail_cells[idx]`
- 未出现在 `fail_cells` 中的测试项视为未失败。数据缺失（NaN/±inf）不算 fail，
  也不构成“到达且有效”。

### 4.2 有效/到达数

对测试项 `P_i`（第 i 个有序测试项）：

```text
reached_mask(P_i) =
  NOT bin_only_failed
  AND 该行在 P_0..P_(i-1) 中没有任何测试项失败

valid_mask(P_i) =
  reached_mask(P_i)
  AND P_i 的数值可转成有限 float
```

其中 `bin_only_failed = bin_failed AND test_fail_set == ∅`。即只有 Bin 失败、无法归因到
任何测试项的行，从所有测试项的有效/到达统计中排除。

`valid_count(P_i) = count(valid_mask(P_i))`。

### 4.3 仅本项 Fail

```text
only_item_fail_mask(P_i) =
  test_fail_set == {P_i}
  AND P_i 的数值可转成有限 float
```

有限值条件保证“仅本项 Fail”是 `valid_mask(P_i)` 的子集，百分比不会超过 100%，
也与统计侧一贯的“非有限读数不参与统计”一致。该集合天然蕴含该行到达了 `P_i`；
“集合恰好只有 P_i”已经排除了其它任何测试项失败。

`only_item_fail_count(P_i) = count(only_item_fail_mask(P_i))`。

### 4.4 SITE 开关口径

当 `site_only_item_fail = true` 时，测试项 `P` 的 SITE 表只使用：

```text
site_eligible(P) =
  valid_mask(P)
  AND (no_test_item_or_bin_fail OR only_item_fail_mask(P))
```

其中 `no_test_item_or_bin_fail` 表示该行不在 `fail_indices` 中（没有任何测试项或 Bin 失败）。
因此：

- 全通过芯片进入 SITE 分母；
- 仅 P 失败芯片进入分母，并计入当前 range_type 的 Fail；
- 更早失败、在多处失败、或 Bin-only 失败的芯片均不进入 SITE 表；
- SITE 的 Fail/<Min/>Max 仍按当前所选 range_type（RDL/DR/CL/...）判定，
  “仅本项”资格则按 RDL 红格失败集合判定。

`site_only_item_fail = false` 时行为逐字保持现状。

### 4.5 仪表板口径

- 行集、`data_count`、Mean/STD/Min/Max/LSL/USL/CPK/CPK Level 全部保持现状。
- `fail_count` 字段名保留，数值改为 `only_item_fail_count(P)`。
- `percentage = only_item_fail_count(P) / valid_count(P) * 100`，`valid_count=0` 时为 0，
  保留 6 位小数。
- `fail_test_items`、Top 10 与 HTML 报告使用同一份普查结果。
- 这是有意变更的用户可见数值；旧“失败事件份额”不再出现在 UI。

### 4.6 表头口径

查看数据测试列的表头显示：

```text
有效 30 · 仅本项 Fail 24
```

- `有效 N` = `valid_count(P)`；`仅本项 Fail` = `only_item_fail_count(P)`。
- 两者均按整个文件计算，不受表格 Pass/Fail、Site 或列筛选影响。
- 无有效双规格限的系统列/非测试列没有第三行。
- 完整解释放入 `headerTooltip`：到达该测试项且数值有限，且全部测试项中只有该项失败；
  测试顺序按文件列顺序。

## 5. 排除规则契约

### 5.1 请求字段

所有生效端点接受可选 `exclusions`。POST 使用 JSON 数组；仍保留 GET 形态的
`/statistics/site_stats/` 接受 JSON 字符串。箱线图前端改走 POST，避免大量序列号
把 URL 撑爆。

```jsonc
{
  "exclusions": [
    {
      "kind": "serials",
      "serials": [101, "A-2"],
      "serial_col": "Serial_No"      // optional；缺省按文件自动检测
    },
    {
      "kind": "value_range",
      "param": "VCC",
      "lo": 1.2,                     // 有限数或 null
      "hi": 1.8                      // 有限数或 null
    }
  ]
}
```

规则之间取并集：任一条命中即排除该行。数组为空或缺省表示无排除，旧行为不变。

### 5.2 校验与边界

| 情形 | 结果 |
|---|---|
| `exclusions` 非数组 / 规则非对象 / kind 非白名单 | 400 `invalid_exclusions` |
| 超过 50 条规则 | 400 `invalid_exclusions` |
| 单条 serials 为空、所有 serials 合计超过 100000 个、元素非数值/字符串、含 NaN/inf/bool | 400 `invalid_exclusions` |
| 指定 `serial_col` 不在文件列中，或文件无可用序列列 | 400 `invalid_exclusions` |
| value_range 的 param 为空或不在文件列中 | 400 `invalid_exclusions` |
| lo/hi 非“有限数或 null”、两者皆 null、双非 null 时 lo > hi | 400 `invalid_exclusions` |
| 某条规则命中 0 行 | 合法，不报错；排除行数为 0 |
| 并集排除后无剩余行 | 400 `empty_exclusions` |

序列号匹配沿用 inclusion 选区语义：

- 数值型序列列：双方 `to_numeric(errors='coerce')` 后 `isin`；无法转换的输入自然不命中。
- 字符串型序列列：双方转字符串后 `isin`。
- 重复序列号会排除所有同值行，不做 distinct 去重。

数值范围使用闭区间；`null` 一侧表示无界。NaN 不命中；±inf 只在对应侧为 null
（无界尾部）时可能命中，与框选 underflow/overflow 的语义一致。
重复列名走现有 `get_1d_from` 口径取第一列，不得抛 DataFrame 真值歧义。

### 5.3 规范化与缓存键

后端把规则规范化为稳定结构后再计算：

- 规则顺序不影响掩码；
- serials 比较按字符串排序去重后参与缓存键；
- value_range 的 `param/lo/hi` 保留原值；
- 缓存键使用规范化 JSON 的哈希/字符串，不直接使用请求顺序。

低 CPK 集合缓存 key 必须加入规范化排除规则；否则同一文件切换规则时会命中旧集合。

### 5.4 应用顺序

单文件分析请求统一按以下顺序：

1. 读取完整 `df` 与 metadata。
2. 解析并校验 `exclusions`，得到排除掩码；全排除则 400 `empty_exclusions`。
3. 若启用 `site_only_item_fail`，基于排除后的完整帧构建失败上下文与 SITE eligible mask。
4. 现有测试项筛选与 `only_fail_test_item` / `only_low_cpk` 基于排除后的帧计算。
5. 应用 `data_only_bin1` 收窄行。
6. 应用 inclusion `selection`（子集）。
7. 把 SITE eligible mask reindex 到最终帧后计算统计。
8. 直方图响应顶层带回 `excluded_row_count`（排除规则命中的行数，按排除后、其它筛选前
   计算）；其它端点不新增该字段，避免扩大响应契约面。

直方图快速参数列表同样应用排除规则；否则被排除后已无数据的参数仍会出现在下拉中。

### 5.5 生效端点矩阵

| 端点/能力 | 应用 exclusions | 应用 site_only_item_fail |
|---|---|---|
| `/analysis/histogram/` 参数列表与计算 | 是 | 仅影响响应 `site_stats` |
| `/analysis/serial_distribution/` | 是 | 否 |
| `/analysis/qqplot/` | 是 | 否 |
| `/statistics/boxplot/` | 是 | 否 |
| `/analysis/cpk/` | 是 | 否 |
| `/statistics/site_stats/` | 是 | 是，与直方图内嵌结果逐字段一致 |
| 子集直方图 | 继承父 tab 规则 | 否（SITE 不在子集面板） |
| 晶圆图 / zonal_yield | 否 | 否 |
| 多文件 / 相关性 / 文件相关性 / trend | 否 | 否 |
| UPH | 否 | 否 |
| 仪表板、查看数据、导出 | 否 | 否 |

### 5.6 前端状态生命周期

单文件 tab 的 store 新增：

- `exclusionRules: ExclusionRule[]`，默认空数组；
- `siteOnlyItemFail: boolean`，默认 false。

规则在以下时机清空：

- 切换文件：在 SingleParamTab 的 `fileId` 父入口显式清空，不能只依赖子面板
  或账号 reset（R5）；
- 换账号或显式 reset；
- 页面重新加载（不持久化）。

切测试项不清空规则；范围规则保留其创建时的参数名，并继续过滤原参数上的值。
`siteOnlyItemFail` 是视图设置，切文件保留；文件没有 Site 列时控件禁用。

## 6. 后端设计

### 6.1 排除规则模块

新增 `apps/analysis/services/data_services/exclusions.py`：

- `parse_exclusions(raw, df)` → `(rules, mask, error)`：
  - 接受 list 或 JSON 字符串；
  - 校验所有规则；
  - 返回与 `df.index` 对齐的布尔掩码；
  - 空规则返回空列表和 `None` 掩码。
- `apply_exclusions(df, mask)` → `(filtered_df, excluded_count)`：
  - 无掩码时返回原 df；
  - 过滤后为空由调用方转 `empty_exclusions`。
- `exclusions_cache_key(rules)` → 规范化字符串。

模块不依赖 Django；匹配实现与 `subset_selection.py` 的数值/字符串语义一致。
新增序列/范围匹配的 T1 用例，避免两个相似入口的守卫漂移。

### 6.2 失败普查

在 `apps/analysis/services/statistics/limits.py` 增加纯函数，复用
`_scan_limit_cells` / `get_columns_with_limits`：

```text
calculate_test_item_census(df, metadata, fail_indices=None, fail_cells=None)
  -> {
       param: {valid_count: int, only_item_fail_count: int}
     }

build_only_item_fail_mask(df, metadata, param, fail_indices=None, fail_cells=None)
  -> pd.Series[bool]  # 与 df.index 对齐
```

实现要求：

- 若未传入 `fail_cells`，只做一次 `detect_fail_data`，不允许逐参数重扫全表。
- `TEST_PARAMS` 的顺序即 DataFrame 列序。
- `reached_mask` 初始排除 Bin-only 失败行；按 `TEST_PARAMS` 顺序推进，
  当前参数失败后从后续参数的 reached 中移除。
- 每参数只对 `reached_mask` 上的有限数值计数；bool/str/object 走现有 `ensure_numeric` 容错。
- 重复列名按现有统计口径取第一列，不得抛 DataFrame 真值歧义。
- 返回的计数均为 Python `int`，供 DRF 严格渲染。

`calculate_fail_test_item_statistics` 的现有默认语义保持不变，继续服务旧调用方。
仪表板改用普查结果派生统计；查看数据直接使用普查结果。

### 6.3 直方图与 SITE

`compute_histogram_stats` 增加可选 `site_only_item_fail_mask`：

- 该 mask 为 `None` 时行为逐字不变。
- 非 None 时，在调用 `compute_site_stats` 前对 `data_series` 和 site 索引应用该 mask；
  `fail_cells` 本身不改。
- mask **不参与** histogram `stats` 与 `site_table_limits` 的计算：直方图统计卡、
  DR/CL 等取数范围仍基于整份当前过滤数据，只有 SITE 表的分母/分子使用 eligible 子集。
- SITE `Fail/<Min/>Max` 仍按 `range_type` 解析出的限值。

`AnalysisViewSet.histogram`：

- 解析 `exclusions` 和 `site_only_item_fail`；
- 全排除返回 `empty_exclusions`；
- 快速路径应用排除后再解析候选；
- 计算路径基于排除后的完整帧计算失败上下文；
- 当 `data_only_bin1` 与 `site_only_item_fail` 同时为真时，Bin1 已移除全部红格失败行，
  “仅此项 Fail”无法再补出失败芯片；后端仍按 Bin1 后的现有 SITE 口径计算，
  不额外报错。前端同时禁用该开关并提示“Bin1 已移除失败芯片”。
- 顶层响应增加 `excluded_row_count`（无规则时为 0）。

`/statistics/site_stats/` 使用同一解析、同一失败普查与同一掩码逻辑，
`apps/analysis/tests_param_switch_load.py` 的“内嵌与独立端点逐字段等价”判据继续成立。

### 6.4 查看数据

`apps/datafiles/views/browse_views.py`：

- 在 `page == 1` 时，基于完整 df 与 `get_cached_fail_data` 的只读 fail 结果计算普查；
- 把 `valid_count` / `only_item_fail_count` 合并进该列 `col_meta` 项；
- 仅测试列带这两个字段，系统列/无规格列不新增；
- page > 1 不计算、不携带普查字段，避免每块重复大载荷；
- 该计数在 Site/Pass/column filter 之前计算，保证“整个文件固定”；
- 不修改共享 `fail_cells` 对象。

`BrowserColMeta` 增加两个可选数值字段；`buildBrowserColumnDefs` 在存在计数时：

```text
headerName = 第一行参数名(单位)
             \n 第二行规格范围
             \n 第三行 "有效 {valid_count} · 仅本项 Fail {only_item_fail_count}"
headerClass = dp-header-2l dp-header-3l
headerTooltip = 参数名 + 规格 + 有效/仅本项解释
```

无规格列保持现有单行/两行形态。`data-browser-grid.css` 增加 `.dp-header-3l` 的
小字行高与换行规则；`::first-line` 仍只负责首行。列宽仍为 150px。

### 6.5 仪表板

`apps/dashboard/services.py`：

- `compute_dashboard_summary` 使用普查结果构造 `fail_stats`；
- `compute_test_item_overview` 的默认语义不变，仍消费 `{fail_count, percentage}`；
- `fail_test_items` / Top 20 使用普查后的统计；
- 现有 summary 缓存 key 不需要新增字段：普查是文件内容与 metadata 的纯函数；
- HTML 报告与 jobs 路径继续调用 `compute_dashboard_summary`，自动同源；
- `apps/export/html_report/tables.py` 的表头与 Top Fail chip 文案同步改为“仅本项 Fail”。

## 7. 前端设计

### 7.1 排除规则状态与纯函数

新增 `frontend/src/pages/analysis/exclusionRules.ts`（纯 TS，T2 可测）：

- `ExclusionRule` 联合类型：
  - `{ kind: 'serials'; serials: (string|number)[]; serial_col?: string }`
  - `{ kind: 'value_range'; param: string; lo: number|null; hi: number|null }`
- `parseSerialInput(text)`：按空白/中英文逗号切分，去重保序。
- `validateRange(param, lo, hi)`：参数必填、至少一侧有界、有限、lo<=hi。
- `toRequestExclusions(rules)`：去掉前端展示用字段，只发后端契约字段。
- `exclusionLabel(rule)`：生成规则 chip 文案，如 `VCC ∈ [1.2, 1.8]`、`序列号 3 条`。

store 的 `createSingleState()` 增加 `exclusionRules` 与 `siteOnlyItemFail`；
`reset()` 由现有工厂自动覆盖。

### 7.2 数据筛选入口

`DataFilterSection.vue` 增加可选 `showExclusions`（仅单文件 tab 为 true）：
在筛选复选框后渲染“排除数据 (N)”按钮（N = 规则条数），点击打开新组件
`ExclusionRulesPanel.vue`。

面板内容：

- 序列号批量输入 + “排除序列号”按钮；
- 当前测试项范围输入（min/max，可留空） + “排除范围”按钮；
- 已有规则 chips，单条删除与“全部清除”；
- 底部显示最近一次直方图响应的“当前规则已排除 N 行”；规则一变更先把旧值清 0，
  响应落地后再更新，避免展示上一组规则的读数；
- 提示：“仅影响当前文件分析计算；切测试项保留，切文件/换账号清空；不修改源文件。”
- 本地校验不通过时在面板内联提示，不发请求；
- 无可用序列列由后端 `invalid_exclusions` 返回，走现有错误横幅/toast；
  范围规则仍可用。

规则变化通过 store 的 watch 触发参数列表、直方图、序列、QQ、箱线图重取；
现有 `useAsyncData` 代际守卫负责丢弃过期响应。

### 7.3 直方图右键

`ChartContextMenu.vue` 的 subset 模式增加“排除选中数据”。
`useChartBrushSelect` 暴露消费接口后：

- `value_range` 选区 → 添加 `{kind:'value_range', param: 当前测试项, lo, hi}`；
- 本次右键排除只接直方图 `value_range`；serial 散点保持现有高亮菜单，
  手工序列号排除统一走数据筛选面板。

“排除选中数据”点击后消费选区（关闭菜单并清浮层），与“新建子集直方图”一致。
underflow/overflow 的无界侧沿用现有 `null` 语义。

### 7.4 请求接线

- `useHistogram`：发送 `exclusions`、`site_only_item_fail`；返回 `excludedRowCount`，
  由 SingleParamTab 传给数据筛选面板展示。
- `useTabFileParams.TabFilterPayload`：增加 `exclusions`，确保参数列表随规则刷新。
- `useSerialDistribution`、`useQQPlot`：请求体增加 `exclusions`。
- `useBoxPlot` / `analysisApi.getBoxPlot`：改为 POST JSON body（端点原本同时接受 GET/POST），
  用 `exclusions` 数组承载规则；保留现有 query 字段的语义，不把大数组塞进 URL。
- `useSubsetPanels` 的请求构造：复制父 tab 的 `exclusions`。
- `error.ts` 的 `ERROR_CODE_MAP` 增加 `empty_exclusions`：
  “排除后没有剩余数据，请调整或清除排除规则”。
- `useAsyncData` 增加只读 `errorCode`（从 `e.response.data.code` 提取，非错误分支为 null），
  用于主直方图区分“全排除”和真正失败。
- 主直方图遇到 `empty_exclusions` 时显示中性空态与“清除排除规则”按钮，不走重试；
  序列图/QQ/箱线图保留同一中文错误横幅，规则仍可从数据筛选条清除。

### 7.5 SITE 设置

`SiteStatsTable.vue` 卡头改为 flex 布局：

- 左侧标题；
- 右侧复用 `ChartSettingsPopover.vue`，标题“SITE 统计设置”，
  `data-testid="site-stats-settings"`；
- 弹层内 checkbox“仅此项 Fail”，说明“排除在其他测试项也失败的芯片”；
- `dataOnlyBin1` 为 true 时禁用并显示“Bin1 已移除失败芯片”；
- 开关为 true 且 `siteStats` 为空时显示“当前口径下无芯片”，与无 Site 列的文案分开；
- 开关值经 `v-model:siteOnlyItemFail` 写 store；`useHistogram` 自动重发。

### 7.6 仪表板

`TestItemOverviewSection.vue`：

- 第 11 列表头改为“仅本项 Fail”；
- 单元格仍显示 `数量 (百分比%)`，百分比来自新口径；
- 增加 tooltip：“仅统计全部测试项中只有该项失败的芯片；分母为到达该测试项的有效芯片数”；
- Top 10 区标题改为“Top 10 仅本项 Fail 测试项”，chip 仍显示 `名称 · 数量 (占比%)`；
- 不增加第 12 列，不改行集、分页与其它列。

## 8. 错误与边界

| 场景 | 行为 |
|---|---|
| 非法排除规则 | 后端 400 `invalid_exclusions`；前端面板内联校验优先，避免发请求 |
| 规则命中 0 行 | 正常计算，`excluded_row_count=0`，规则 chip 保留 |
| 排除后无数据 | 400 `empty_exclusions`；主直方图显示中性空态与清除入口，联动图显示同一中文横幅 |
| 无序列列 | 序列号规则请求返回 `invalid_exclusions`，现有错误横幅提示；范围规则仍可用 |
| 排除后无参数 | 参数列表为空，页面显示空态；清除规则后恢复 |
| Bin1 + 仅此项 Fail | 前端禁用；后端不报错，按现有 Bin1 后的 SITE 口径计算 |
| SITE eligible 为空 | SITE 表显示“当前口径下无芯片”，直方图正常 |
| 文件切换 | 前端清空规则；后端无跨请求状态 |
| 文件被覆盖/删除 | 现有解析缓存与 mtime 失效机制负责；规则仅内存持有，随文件切换清空 |
| 重复 Serial | 同值行全部排除，help 文字说明“按序列号值匹配” |
| 600 行约束 | 新逻辑进新文件；`SingleParamTab.vue`（589）、`analysis_views.py`（557）只做最小接线；`DataBrowserAgGrid.vue`（600）不改代码，计数经现有 `col_meta` 运行时字段透传；任何新增状态先抽等价小模块 |

所有新增 UI 必须使用现有 CSS token，同时维护 light/night；teleport 弹层使用实例级
popper class，避免多 tab 定位冲突。

## 9. 测试与门禁

### 9.1 T1 后端契约

新增：

- `test/backend/test_fail_census.py`
  - 固定合成帧：100 行，A 失败 70；B 有效 30、仅 B 失败 24；断言普查结果。
  - 多因失败不进入仅本项；Bin-only 不进入 valid/only；
  - NaN/±inf（±inf 即使落在 fail_cells 也不计仅本项）、单边限、无规格、bool/str、重复列名；
  - 列序变化会改变 valid_count，钉住“CSV 列序即测试顺序”；
  - 普查前后不修改共享 `fail_cells` / `fail_indices`；
  - 无 fail 时全为 0。
- `test/backend/test_analysis_exclusions.py`
  - 第 5.2 节全部守卫；
  - 并集、闭区间、开放边界、数值/字符串 serial、0 命中、全排除；
  - 快速参数列表与计算路径；
  - Bin1、inclusion selection 叠加；
  - 各生效端点都应用排除；
  - 箱线图 POST 带大 serials 数组可用；旧 GET 无排除契约不回归；
  - 低 CPK 缓存键随规则变化，不串旧集合；
  - `excluded_row_count` 口径。
- `test/backend/test_browse_test_item_census.py`
  - page1 `col_meta` 带两个计数，page2 不带；
  - Site/Pass/filter_model 不改变计数；
  - 系统列/无规格列无计数；
  - fail 缓存为 None 时仍走既有 `parse_failed`。
- `test/backend/test_dashboard_only_item_fail.py`
  - `fail_count` 新语义、`percentage` 新分母；
  - 其它统计列逐字不变；
  - `fail_test_items`、Top 10、HTML 报告同源；
  - 无 fail、全 pass、全 fail、单边限、Bin-only 边界。

更新既有契约：

- `apps/dashboard/tests.py` 的 overview 键集与行集断言；
- `test/backend/test_tiny_percentage.py` 保持 raw 统计的旧断言不变；
- `apps/analysis/tests_param_switch_load.py` 的 SITE 内嵌/独立等价；
- `test/backend/test_browse_api.py` 的 page1 元信息；
- 受 `data_count`/Fail 语义影响的 HTML 报告断言。

### 9.2 T2 前端纯函数

新增/扩展：

- `frontend/test/unit/exclusionRules.spec.ts`
  - serial 输入切分/去重/类型保留；
  - 范围校验的全部失败分支；
  - request 映射不带展示字段；
  - 标签文案；
  - 规则重置。
- `frontend/test/unit/browserColumns.spec.ts`
  - 有计数时三行 headerName、`dp-header-3l`、tooltip；
  - 无规格/系统列不出现第三行；
  - 150px 宽度不变。
- 扩展 `frontend/test/unit/error.spec.ts`：`empty_exclusions` 映射出中文提示。
- 扩展 `frontend/test/unit/asyncDataAbortCoalesce.spec.ts`：错误分支的 `errorCode`
  为后端 code；成功与取消分支为 null。
- `DataBrowserAgGrid.vue` 不改代码，计数经现有 `col_meta` 透传；`browserColumns.spec.ts`
  覆盖新增字段到表头的映射即可。

### 9.3 T3 浏览器

新增：

- `frontend/e2e/analysis/data-exclusions.spec.ts`
  - 圈选→右键排除→规则 chip 出现、N 下降；
  - 手动范围排除；
  - 单条删除/全部清除恢复原 N；
  - 切参数规则保留；
  - 切文件规则清空；
  - 全排除中性空态与清除入口；
  - light/night 各一条菜单可见性。
- `frontend/e2e/analysis/site-only-item-fail.spec.ts`
  - 打开 SITE 设置、勾选、SITE Fail 变化而直方图 N 不变；
  - Bin1 时开关禁用及提示。

更新：

- `frontend/e2e/data/view-data-header.spec.ts`
  - 三行几何、首行字号、第三行文案、tooltip、150px；
  - light/night；用固定夹具的独立期望值断言计数，不用同一后端响应自证；
  - 切 Pass/Fail 或 Site 后表头计数不变。
- `frontend/e2e/dashboard/dashboard.spec.ts`
  - 仍为 11 列、表头“仅本项 Fail”、Top10 文案同步；
  - 具体数值由 T1 承重，浏览器只验接线与非空。

### 9.4 门禁

- 每批 commit 前：`cd frontend && npm run test:e2e:affected`。
- 提交前：`npx vitest run` + `npm run lint:e2e` + `npm run build`。
- 功能收口：后端全套 + `node scripts/e2e_pool.mjs --slots=4`。
- 文档：`npm run intro:build` + `node scripts/intro/check.mjs`。
- 浏览器目检：1536px 与 720px，light/night；检查表头第三行、SITE 弹层、
  排除面板、仪表板 11 列宽度。
- 性能：在现有最大宽度夹具上记录 page1 browse 与 dashboard summary 的新增耗时；
  判据是 page1 只带两份计数、page>1 零普查、每次请求不逐参数重扫全表。

## 10. 文档与台账

- 更新介绍书：
  - `docs/intro/guide/03-dashboard.md`：总览 Fail 新口径、11 列不变；
  - `docs/intro/guide/04-data.md`：三行表头与计数解释；
  - `docs/intro/guide/05-analysis.md`：排除规则、右键排除、SITE 设置；
  - `docs/intro/.vitepress/theme/data.ts`：对应功能卡与文案；
  - `docs/intro/guide/10-faq.md`：排除是否会改源文件、SITE 开关含义；
  - `docs/intro/.vitepress/theme/components/HistDemo.vue` 同步右键“排除选中数据”
    与规则生效后的演示状态。
- 更新 `docs/reference/ui-design-guide.md` 中测试项总览 Fail 列与查看数据表头的口径描述。
- 在 `docs/tasks/todo.md` 新建任务条目，记录每批提交、门禁读数、遗留项。
- 本设计不新增数据库迁移，不新增第三方依赖。

## 11. 明确不做

- 不做跨文件排除规则、不按 Serial 去重、不做复测归并。
- 不改晶圆图、多文件、相关性、UPH 的筛选口径。
- 不把分析页排除规则带入仪表板、查看数据或导出。
- 不新增仪表板第 12 列，不改变总览其它统计列。
- 不做排除规则持久化、撤销历史或跨会话恢复。
- 不改现有 inclusion 子集选区的数据口径；“新建子集直方图”仍保留原行为。
