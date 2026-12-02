# B2 实施计划：直方图芯片级框选 + 范围类型限值线（2026-12-02）

## 背景与用户口径

B1 快修批已合入 master（`4ee0e966`）。B2 做 9 项需求中的两项：

- 需求 4：直方图框选改成和散点/序列图一样，按 `(site, serial)` 芯片级圈定，防止同一 serial/PART_ID 跨 Site 全部高亮。
- 需求 5：数据分析页切换范围类型时，**原 limit 线（RDL / LSL-USL）不变**，叠加对应范围类型线，用颜色区分；直方图与序列分布都要。

用户已拍板：

- 高亮、打开子集直方图、查看数据全部按 `(Site, serial)` 精确圈定（chip 级）。
- 限值缺失时保留空 `{limit|}` 段属于 B1 的既定外观，本批不动。
- S3/S4/S6 范围线与现有「3σ/4σ/6σ 线」复选框**各自独立**：范围线恒画，复选框按原逻辑再画，重合也叠着；靠颜色区分、范围线后画。
- 范围线统一用紫色系（light `#8E24AA` / night `#CE93D8`；序列图后端 marks 用 `#AB47BC`），与原限红色、σ 线蓝/绿/橙、CL 灰区分。
- 两图轴范围都取「原限 ∪ 范围线」并集 + 原有 padding，保证两组线不被静默裁剪。
- 直方图原限 = 响应 `lower_limit/upper_limit`（恒 RDL）；序列图原限改为响应 `lower_limit/upper_limit` = RDL，新增 `range_lower/range_upper` 承载当前档位。

## Global Constraints

- 工作树：`C:\Users\Administrator\Desktop\DataPrase\LQ-DataPrase\.worktrees\b2-range-selection`，分支 `feat/b2-range-selection`。
- Python 解释器：`C:/Users/Administrator/Desktop/DataPrase/LQ-DataPrase/.venv/Scripts/python.exe -X utf8`（工作树无 `.venv`）。
- 每个任务先写失败测试（RED），再实现（GREEN）；报告附命令与输出；报告边做边追加。
- 测试层：后端契约 T1（`test/backend/`、`apps/*/tests_*.py`）；前端纯函数 T2（`frontend/test/unit/`）；浏览器行为 T3（`frontend/e2e/`）。
- 单文件 ≤600 行（`git ls-files` 口径）；前端双主题；不 push；不碰 `Data/`；不用 `git add -A`。
- 提交信息：subject 一行说清做了什么，机理进 body；只提交本任务文件。
- e2e 纪律：一条 bash 命令只跑一个 Playwright 档；先 `cd frontend && npm run build`；跑前 `netstat` 确认端口空闲；必须加
  `PYTHON_BIN="C:/Users/Administrator/Desktop/DataPrase/LQ-DataPrase/.venv/Scripts/python.exe"`；
  用唯一 `E2E_PORT` / `E2E_FRONTEND_PORT`（B2 从 21661 起）与 `E2E_SKIP_BUILD=1`；日志落 `tasks/b2-*.log`（不提交）。
- **已知存量红**：`frontend/e2e/data/view-data.spec.ts:1474`（band.y 期望 413、实收 412）是 B1 已定性的存量几何 flake，master 基线同样复现；B2 不修、不把它算成本批回归，收口日志照实记录。
- 不派子代理；撞轮次上限就提交已验证部分并写 BLOCKED。

---

## Task 1: 需求 4 后端 — value_range 解析 chip 级选区

### 目标

直方图 `value_range` 选区在过滤后的 DataFrame 上解析出 `(site, serial)` 点级身份，随直方图响应回传；`selection_serials` 继续保留作回退。前端将优先消费 chips，从根上阻止「同 serial 跨 Site 全亮」。

### 文件与改动

1. `apps/analysis/services/data_services/subset_selection.py`
   - 复用现有 `get_serial_column`；新增 `get_site_column` 的导入（来自 `..statistics.helpers`，与 `get_serial_column` 同源）。
   - 新增：

     ```python
     def resolve_selection_chips(df):
         """value_range 命中行的 (site, serial) 芯片身份 → (chips, serial_col, site_col) | None。"""
         serial_col = get_serial_column(df)
         if serial_col is None:
             return None
         site_col = get_site_column(df)
         serials = df[serial_col].tolist()
         sites = df[site_col].tolist() if site_col else [None] * len(serials)
         chips = []
         seen = set()
         for serial, site in zip(serials, sites):
             if pd.isna(serial):
                 continue
             serial = serial.item() if hasattr(serial, 'item') else serial
             if site is not None and not pd.isna(site):
                 site = site.item() if hasattr(site, 'item') else site
             else:
                 site = None
             key = (type(site).__name__, site, type(serial).__name__, serial)
             if key in seen:
                 continue
             seen.add(key)
             chip = {'serial': serial}
             if site is not None:
                 chip['site'] = site
             chips.append(chip)
         if not chips or len(chips) > MAX_SERIALS:
             return None
         return chips, serial_col, site_col
     ```

   - 守卫与 `resolve_selection_serials` 对齐：无 Serial 列 / 空 / 超 `MAX_SERIALS`（100000）都返回 `None`，不截断。

2. `apps/analysis/views/analysis_views.py`
   - 在 selection 分支（`selection['kind'] == 'value_range'` 那段，约 247-252 行）同时解析 chips：
     - 新增 `selection_chips = selection_site_col = None`。
     - `resolved = resolve_selection_chips(df)`；成功则 `selection_chips, selection_serial_col, selection_site_col = resolved`。
     - 保留现有 `selection_serials` 解析与回传（旧前端/深链回退）。
   - payload（约 310-312 行）追加：

     ```python
     if selection_chips is not None:
         payload['selection_chips'] = selection_chips
         payload['selection_serial_col'] = selection_serial_col
         payload['selection_site_col'] = selection_site_col
     ```

   - `selection_site_col` 仅在解析出 Site 列时出现；无 Site 列时字段缺席。

### 测试（T1）

在 `test/backend/test_histogram_selection.py` 新增（沿用现有 `_dup_frame` / 视图请求 helper）：

1. `test_value_range_returns_point_chips_for_duplicate_serial`
   - `_dup_frame`：serial 4 在 site2=10.0、site1=1.0；选择 `[9, 11]`。
   - 断言 `selection_chips == [{'site': 2, 'serial': 4}]`（site 类型与夹具 dtype 对齐），`selection_serials == [4]`（serial 级仍回传，作兼容）。
2. `test_value_range_chips_without_site_column`
   - 无 Site 列、有 Serial 列：`selection_chips == [{'serial': ...}]`，响应无 `selection_site_col`。
3. `test_value_range_without_serial_column_has_no_chips`
   - 无 Serial 列：`selection_chips` 缺席；`selection_serials` 也缺席。
4. 若现有超限用例可复用，补 `resolve_selection_chips` 超 `MAX_SERIALS` 返回 `None` 的纯函数用例；否则不新造 10 万行。

### 验证命令

```bash
"C:/Users/Administrator/Desktop/DataPrase/LQ-DataPrase/.venv/Scripts/python.exe" -X utf8 manage.py test test.backend.test_histogram_selection
```

### 验收

- 85 + 新增用例全绿；`selection_chips/selection_site_col` 字段形状与前端 `ChipRef` 一致；`selection_serials` 旧行为不变。
- 只改 `subset_selection.py`、`analysis_views.py`、`test_histogram_selection.py` 三个文件。

---

## Task 2: 需求 4 前端 — 固化优先 chips + 高亮/子集/深链

### 目标

直方图 `value_range` 响应带 `selection_chips` 后，前端 `fixateSelection` 优先固化为 `kind='chips'`；高亮层、子集面板、查看数据都按 `(site, serial)` 精确圈定。无 chips 时回退 serials，再回退 value_range。

### 文件与改动

1. `frontend/src/pages/analysis/composables/selectionGeometry.ts`
   - `fixateSelection`（约 99-105 行）改为：

     ```ts
     export function fixateSelection(sel: ChartSelection, respData: any): ChartSelection {
       if (sel.kind === 'value_range') {
         const chips = respData?.selection_chips
         if (Array.isArray(chips) && chips.length > 0) {
           return {
             kind: 'chips',
             chips,
             serial_col: respData.selection_serial_col,
             site_col: respData.selection_site_col,
           }
         }
         const serials = respData?.selection_serials
         if (Array.isArray(serials) && serials.length > 0) {
           return { kind: 'serials', serials, serial_col: respData.selection_serial_col }
         }
       }
       return sel
     }
     ```

   - 注释说明顺序：chips（点级）→ serials（兼容旧响应/无 Site 文件）→ value_range（面板冻结）。

2. 高亮与子集面板无需改代码：`useSerialHighlight` 已把 `panel.selection` 的 chips 作为 `subsetChips`，`serialHighlight.ts` 对带 site 的 chips 按 `chipKey` 精确匹配；子集后端已支持 chips。实现者需只读核对这两条链路并在报告里点名。

3. `frontend/test/unit/selectionGeometry.spec.ts`
   - 新增 fixate 用例：
     - 响应含非空 `selection_chips` + `selection_site_col` → `kind='chips'`，`site_col` 透传。
     - 响应 chips 为空数组、serials 非空 → 回退 `serials`。
     - 两者都缺 → 保持 `value_range`。
     - chips 无 `selection_site_col` → chips 的 `site_col` 为 undefined。

4. e2e 更新（现有断言从 serial 级改为 chip 级）：
   - `frontend/e2e/analysis/subset-drilldown.spec.ts`（约 265-300 行）：直方图 value_range 子集重查体预期从 `"serials":[4,5,6]` 改为 `"chips":[...]`（按夹具的 site/serial 实际值），面板标题从「3 颗序列」改为「3 颗芯片」。先跑出 RED 再改断言，禁止只放宽成「请求里有 selection」。
   - `frontend/e2e/analysis/jump-to-view-data.spec.ts`（约 128-174 行）：直方图 value_range 后「查看数据」的深链/定位需按新选区核对；若产品仍透传 serials 作兼容，保留原断言并补一条「chips 响应存在」；若深链改为带 site，更新为 `serial=…&site=…` 并断言定位到对应 Site。实现者先读当前实现再决定，报告写明理由。
   - 新增 `frontend/e2e/analysis/histogram-chip-highlight.spec.ts`（`@p1 @analysis`）：
     - 复用 `serial-chip-highlight.spec.ts` 的「同 serial 跨 Site」夹具（serial 4 在 site2 高值、site1 低值）。
     - 进入分析页、选该文件与参数、勾选直方图；用直方图框选高值区间（参考 `subset-drilldown` 的框选 helper / `useChartBrushSelect` 的 value-range 交互）。
     - 断言高亮 `高亮芯片` 系列只含 site=2/serial=4 的点；打开子集直方图标题为「1 颗芯片」，n=1；不再出现整列点亮。
     - 若框选交互在无头环境不稳定，改用 `page.evaluate` 在 ECharts 实例上触发同等的 `dataZoom`/brush 事件或直接调用 `convertToPixel` + 鼠标拖拽；不得绕过产品选区链路直接伪造 chips。

### 验证命令

```bash
cd frontend
npx vitest run test/unit/selectionGeometry.spec.ts
npm run build
PYTHON_BIN="C:/Users/Administrator/Desktop/DataPrase/LQ-DataPrase/.venv/Scripts/python.exe" E2E_PORT=21661 E2E_FRONTEND_PORT=21662 E2E_SKIP_BUILD=1 npx playwright test e2e/analysis/histogram-chip-highlight.spec.ts e2e/analysis/subset-drilldown.spec.ts --project=P1 --workers=1
npx vitest run test/unit/lineLimit.spec.ts
```

### 验收

- T2 新用例全绿；两条既有 e2e 更新后全绿；新 e2e 证明「只亮命中 Site、子集 n=1」。
- 未改动的高亮/子集后端链路在报告里逐条点名核对过。
- 只改 `selectionGeometry.ts`、`selectionGeometry.spec.ts`、上述 e2e 文件。

---

## Task 3: 需求 5 直方图 — 原 RDL 线不变 + 叠加范围类型线 + 轴并集

### 目标

直方图切范围类型后：RDL 的 LSL/USL 线恒在、值不变；叠加当前档位范围线（DR/CL/S3/S4/S6），紫色系区分；X 轴取「bin 范围 ∪ RDL ∪ 范围线」并集 + 原有 padding，保证两组线都可见。

### 文件与改动

1. 新增 `frontend/src/pages/analysis/composables/histogramLimitLines.ts`（纯函数，T2 承载）
   - 导出类型：

     ```ts
     export interface HistogramLimitInput {
       rangeType: string
       chartConfig: string[]
       isDark: boolean
       lowerLimit: number | null
       upperLimit: number | null
       customLow: number | null
       customHigh: number | null
       dataMin: number | null
       dataMax: number | null
       s3Min: number | null; s3Max: number | null
       s4Min: number | null; s4Max: number | null
       s6Min: number | null; s6Max: number | null
     }
     export interface LimitLineGroup {
       name: string
       color: string
       items: { xAxis: number; lineStyle: { color: string; width: number; type: string }; label: { show: true; formatter: string; position: string } }[]
     }
     ```

   - `resolveRangeEndpoints(input)`：RDL→null；CL→`customLow/customHigh`（双值才返回）；DR→`dataMin/dataMax`；S3/S4/S6→对应 σ 值；任一侧 null→null。
   - `buildHistogramLimitGroups(input)`：
     - 保留现有组与顺序：规格限（红 `#ef5350/#C62828`，LSL/USL，dashed 3px）、CL（改为范围紫，label 仍 `CL Low/High`，dashed 2px）、3σ/4σ/6σ（`#64B5F6/#1565C0`、`#4DD0E1/#00838F`、`#FFB74D/#E65100`，dotted 3px，受 `chartConfig` 控制）。
     - 追加范围组（`rangeType !== 'RDL'` 且 endpoints 双值）：name 固定 `范围限`，color `isDark ? '#CE93D8' : '#8E24AA'`，label 为 `${rangeType}下限/上限`（CL 仍 `CL Low/High`），dashed 3px。
     - 现有组输出必须与旧实现逐字一致（名称/颜色/线型/标签/顺序），否则既有 e2e 会红；范围组恒追加在最后（各自独立，后画在上）。
   - `histogramAxisBounds(binCenters, pad, lowerLimit, upperLimit, range)`：
     - `candidates = [binCenters[0], binCenters.at(-1), lowerLimit, upperLimit, range?.low, range?.high].filter(Number.isFinite)`
     - 返回 `{ min: Math.min(...candidates) - pad, max: Math.max(...candidates) + pad }`；空 binCenters 时返回 null。

2. `frontend/src/pages/analysis/components/HistogramChart.vue`
   - 删除 198-261 行的内联 `mkGroups` 构造，改为调用 `buildHistogramLimitGroups(...)` 后逐组 push；limit/CL/σ 行为保持。
   - 114-125 行的 `xAxisMin/xAxisMax` 改为 `histogramAxisBounds(binCenters, axisPad, r.lower_limit, r.upper_limit, resolveRangeEndpoints(...))`；保持无范围线时与旧轴完全一致。
   - σ 值仍按现有 `useFilteredStats` 规则取 `filtered_sigma*`；DR 在裁剪模式下取 `filtered_data_min/max`（若响应有），否则 `data_min/max`；实现者先读 `useHistogram` 暴露字段再定。
   - 文件预计从 403 行降到 ~360，helper ~130 行，均 <600。

3. `frontend/test/unit/histogramLimitLines.spec.ts`（T2）
   - RDL：无范围组；组序/颜色/标签与旧实现一致。
   - DR：范围组数据 min/max、紫色、`DR下限/上限`。
   - CL：双值→范围组 `CL Low/High` 紫色；单边→无范围组。
   - S3：σ 组（若 chartConfig 含 s3）与范围组同时存在，值相同、颜色不同、范围组在后。
   - 轴：bin [4,5,6]、RDL [0,10]、S3 [4.5,5.5] → min < 0、max > 10；无 RDL/范围时与旧公式一致。
   - 缺失限值/空 binCenters 不崩。

4. e2e：新增 `frontend/e2e/analysis/histogram-range-lines.spec.ts`（`@p1 @analysis`）
   - 用带 RDL 限值的夹具（可复用 `serial-fail-count.spec.ts` 的 CTA8280F 夹具或 RECOMMENDED）。
   - 切 `3 Sigma`：等待 histogram 响应带 `"S3"`；断言 SVG 文本同时含 `LSL`、`USL`（RDL 不变）与 `S3下限`、`S3上限`；读 ECharts option 的 `xAxis[0].min/max`，断言覆盖 RDL 两端与 S3 两端。
   - 切 `Data Range`：断言 `DR下限/上限` + LSL/USL 均可见；轴覆盖两者。
   - RDL 档：断言无 `S3下限`/`DR下限` 文本（范围组不画）。
   - 跑既有 `custom-limit-cpk.spec.ts`、`legend-color.spec.ts`、`outlier-handling.spec.ts` 相关用例，更新因新增组而失效的计数断言；不得放宽「LSL/USL 值与标签不变」。

### 验证命令

```bash
cd frontend
npx vitest run test/unit/histogramLimitLines.spec.ts
npm run build
PYTHON_BIN="C:/Users/Administrator/Desktop/DataPrase/LQ-DataPrase/.venv/Scripts/python.exe" E2E_PORT=21663 E2E_FRONTEND_PORT=21664 E2E_SKIP_BUILD=1 npx playwright test e2e/analysis/histogram-range-lines.spec.ts --project=P1 --workers=1
npx vitest run test/unit/lineLimit.spec.ts
```

### 验收

- T2 全绿；新 e2e 全绿；既有 histogram 相关 e2e 更新后全绿；RDL 轴/线与旧行为逐字一致（RDL 无范围组）。
- 直方图不再出现「切 S3/DR 后 RDL 线被静默裁掉」。

---

## Task 4: 需求 5 序列分布 — RDL 原限 + 范围线 + Y 轴并集

### 目标

序列图切范围类型后：LSL/USL 恒为 RDL 原限（值不变、标签不变、标题 Limit 徽标不变）；叠加当前档位范围线（紫 `#AB47BC`，标签 `${rangeType}下限/上限`）；Y 轴取「RDL ∪ 范围」并集 + padding，两条线都可见；σ 线保持可选/贴边钳制。

### 后端改动

1. `apps/analysis/services/data_services/serial_distribution.py`
   - 把现有 `spec_lower/spec_upper`（= 当前档位）拆成两对：
     - `original_lower, original_upper = stats['rdl']`（RDL 原限）。
     - `range_lower, range_upper`：CL 且双 custom → custom；**CL 单边/无 custom → None（不画幻影范围线，与直方图一致）**；其余档 → `resolve_limits(range_type, stats)`。
   - Y 轴：`lows = [v for v in (original_lower, range_lower) if v is not None]`，`highs` 同理；`y_min=min(lows)`、`y_max=max(highs)`，双值才加 10% padding；都 None 时保持 None（由前端数据自适应兜底）。
   - marks：
     - `build_mark_lines(original_lower, original_upper, mean_val, std_val, chart_config)` —— 「规格限」标签 LSL/USL 恢复为 RDL。
     - 新增 `build_range_mark_lines(range_lower, range_upper, range_type)`：`range_type=='RDL'` 或任一侧 None → `None`；否则返回一个 scatter 空系列，`name='范围限'`，markLine dashed 3px，颜色 `#AB47BC`，label `${range_type}下限/上限`（CL 用 `CL下限/上限`）。
     - `marks = build_mark_lines(...) + ([range_mark] if range_mark else [])`，范围组在最后（后画在上；S3/S4/S6 与 σ 复选框各自独立，重合靠颜色区分）。
   - 响应：`lower_limit/upper_limit` 改为 RDL；新增 `range_lower/range_upper`（可 None）与 `range_type`；`y_min/y_max` 为并集；`mean/std`、`series_data`、`pass/fail_count` 不变。
   - CL 单边缺失不再画范围线（range=None），RDL 原限不受影响；这是与直方图一致的修正（原「回退数据极值」的旧口径作废）。

2. 测试（T1）：在现有序列分布后端测试文件（实现者先 `grep -rl "serial_distribution" test/backend apps/analysis` 定位）新增：
   - RDL：`lower/upper_limit == rdl`；无 `范围限` mark；y 轴 = RDL ±10%。
   - S3：`lower/upper_limit == rdl`；`range_lower/upper == s3`；marks 同时含「规格限」@RDL 与「范围限」@S3；y_min ≤ rdl_min、y_max ≥ rdl_max。
   - CL 双 custom：范围 = custom；单边 custom → 无范围 mark。
   - 单边 RDL / std=0：不崩，范围 mark 仅在双值出现。

### 前端改动

1. `frontend/src/pages/analysis/composables/serial-axis-range.ts`
   - `resolveSerialYBounds` 目前仅 RDL/CL 并入限值窗（约 48 行），S3/S4/S6 纯数据自适应。改为接收 `originalLow/High` 与 `rangeLow/High` 两对，**所有 rangeType** 都把两对并入边界（数据自适应仍在，取并集）；缺失侧忽略；保留原 padding 系数（RDL/CL 10%、数据 8%）。
   - `SerialChart.vue` 的 121-132/272-276 行调用处传新参数；`d.y_min/y_max` 作为后端并集兜底。
   - 标题 345-351 继续用 `d.lower_limit/upper_limit`（现在是 RDL）；`chartTitle.ts` 不改。

2. `frontend/test/unit/serialAxisRange.spec.ts`
   - 新增 S3/DR 用例：RDL [0,10]、范围 [4,6] → 轴覆盖 [0,10]；范围比 RDL 宽 → 轴覆盖范围；缺失范围 → 退化为 RDL/数据并集。
   - 保留既有 RDL ±9% 与「σ 线贴边钳制」断言，如口径变化则按新契约更新并写明。

3. e2e：
   - 新增 `frontend/e2e/analysis/serial-range-lines.spec.ts`（`@p1 @analysis`）：
     - 用带 RDL 的夹具（可复用 `serial-fail-count` 的 KELVIN_VIN）；切 S3。
     - 断言 SVG 文本同时含 `LSL`、`USL` 与 `S3下限`、`S3上限`；标题 Limit 徽标仍为 RDL 数值。
     - 读 ECharts option `yAxis[0].min/max`，断言覆盖 RDL 与 S3 两端。
     - 切 DR：断言 `DR下限/上限` + LSL/USL；切回 RDL：无范围内标签。
   - 更新 `serial-adaptive-range.spec.ts`：S 档轴从「纯数据自适应」改为「含 RDL/范围并集」后，相关期望按新契约更新；不得删掉「两限外侧留余量 / 参考线未被钉到轴边」的不变量。
   - `serial-overlap.spec.ts` 视觉快照只断言渲染与主题色，预计不需改；若标题/线数变化导致快照文件差异，重生成但不改断言逻辑。

### 验证命令

```bash
cd frontend
npx vitest run test/unit/serialAxisRange.spec.ts
npm run build
PYTHON_BIN="C:/Users/Administrator/Desktop/DataPrase/LQ-DataPrase/.venv/Scripts/python.exe" E2E_PORT=21665 E2E_FRONTEND_PORT=21666 E2E_SKIP_BUILD=1 npx playwright test e2e/analysis/serial-range-lines.spec.ts --project=P1 --workers=1
npx vitest run test/unit/lineLimit.spec.ts
```

后端：`manage.py test` 定位到的 serial 相关套件。

### 验收

- T1/T2 全绿；新 e2e 全绿；`serial-adaptive-range` 更新后全绿。
- RDL 档行为与旧版逐字一致；S/DR/CL 档同时可见 RDL 线与范围线；标题 Limit 徽标始终 RDL。

---

## 任务顺序与派工预检

- 顺序：Task 1 → Task 2 → Task 3 → Task 4。Task 2 消费 Task 1 的 `selection_chips/selection_serial_col/selection_site_col`；Task 3 与 Task 4 互不共文件。
- 预检表：
  - Task 1 产出 / Task 2 消费：响应字段契约，Task 2 的 e2e 必须用 Task 1 已合入的实现跑，不能 mock。
  - Task 1/2 与 Task 3/4 无共享文件；Task 3 只动 `HistogramChart.vue` + 新 `histogramLimitLines.ts`；Task 4 只动 `SerialChart.vue` + `serial-axis-range.ts` + `serial_distribution.py`。
  - Task 2 更新 `subset-drilldown` / `jump-to-view-data`；Task 3 更新 histogram 相关；Task 4 更新 serial 相关；e2e 文件不重叠。
  - `chartTitle.ts`、`design-tokens.css`、`element-plus-theme.css` 在本批**不修改**（范围线颜色写在纯函数/后端常量里）。
- 若实现中发现某条既有断言必然改变（如 `subset-drilldown` 的 serial 级预期），按「先跑红 → 改断言到新契约 → 复绿」处理，禁止放宽成「有请求即可」。

## 批次收口（controller 执行，不属于实现任务）

- `node scripts/e2e_affected.mjs --base master --dry-run` 记录判定；Task 2/3 命中 `frontend/src/pages/analysis/composables/` 全局清单 ⇒ e2e 全量档。
- 逐档执行：`lint:e2e`、全量 vitest、后端全套（`manage.py test test.backend apps.<13 个目录>`）、全量 e2e 池（按 free commit 降档，B1 时为 3 slot）。
- **已知存量红**：`data/view-data.spec.ts:1474`（412 vs 413）在 master 基线同样复现，B2 记录为存量 flake，不修、不阻塞；其余 unexpected 必须归因或重跑。
- 介绍书：检查 `docs/intro` 是否有范围类型/限值线描述需要同步；有则 `npm run intro:build` + `node scripts/intro/check.mjs`。
- 全绿后本地 FF 并入 master（不 push）；工作树按 B1 流程安全清理（先删 `frontend/node_modules` 与 `Data` 联接，再移除工作树）。
- 收口记录写入 `docs/tasks/todo.md`，deferred minors/rulings 写入 `tasks/b2-sdd/progress.md`。
