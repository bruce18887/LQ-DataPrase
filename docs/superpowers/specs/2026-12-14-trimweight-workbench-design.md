# Trim Weight 工作台 v2 设计（原地升级 /weight）

- 日期：2026-12-14
- 状态：待评审（四节设计已由用户逐节确认，本稿为定稿记录）
- 需求来源：结合本仓既有权重画图功能（`docs/superpowers/specs/2026-10-19-weight-plot-desktop-design.md`）
  与参考工程 Trim-Table-Tool-main v1.7.0（MIT；本机路径不入库）。参考工程只作**需求与算法来源**，
  实现落在本仓后端（Python 移植）与前端（Vue3 + ECharts）。
- 目标工程：LQ-DataPrase（Django + Vue3/Electron）

## 1. 背景与目标

现网 `/weight` 只认 `double 名称[n] = {…};` 文本：同名分组、逐点均值、按测试项出图、
组/槽位/图例开关、数值明细、Excel 导出。参考工程在此基础上还有：

1. ATE datalog 导入（`[Data]` 段、trim 组自动发现、每 DUT 减 code0 算权重）
2. XLSX / 权重表 CSV 导入（`Pcs #`/`Item`/`Bit_0..N`）
3. 双组对比（组1/组2、自定义组名、逐 code Δ、对比 CSV/报告）
4. 有符号补码翻转检测（flip@N）
5. 统计与数据质量（N/σ/min/max/缺失数、IQR 离群、`|v|≥1e30` 无效值剔除）
6. C++ Trim Table 导出（溯源块、缺失写 NAN、缺失二次确认）
7. 单文件 HTML 图示报告（概览 + 逐项详情 + 均值汇总表，可打印）

本次把以上七项全部吸收进 `/weight`，目标：
**任意来源（Trim Table / datalog / 权重表）→ 统一分析 → 双组对比 → 可下产线的导出**，
数字口径保持单一真源（后端重算），仍不落库、不写 MEDIA_ROOT。

## 2. 已确认决策

### 2.1 用户点定

| # | 决定 |
|---|---|
| 1 | 强化范围：上述七项**全部**吸收 |
| 2 | 页面形态：**原地升级 /weight**（不新增路由，不双页面并存） |
| 3 | 数据规模：小到中（≤500 DUT/次，内存同步解析，不引作业化） |
| 4 | 曲线渲染：**均值优先、可下钻**（≤4 系列保持现状；>4 或双组时默认只画均值，可勾选系列叠加） |
| 5 | HTML 报告：**静态可打印**（ECharts SSR 出内联 SVG；搜索/差异筛选用纯 JS 显隐；不做悬停读值） |
| 6 | 实现路线：**后端单一解析器 v2**（Python 移植参考核心；前端只做展示与排版） |

### 2.2 本稿自定（评审可单独推翻）

| # | 口径 | 理由 |
|---|---|---|
| 1 | 组别只有两组（组1/组2），每份文件可归任一组；默认首份组1、次份组2 | 与参考工程一致，够用且不引入 N 组复杂度 |
| 2 | 合并语义：同名 Item 跨源合并；组均值 = 该组内全部系列逐点平均 | 延续现仓「同名声明合并」口径 |
| 3 | 离群剔除按 Item 全局判定（combined 上算出的剔除芯片同时作用于两组统计） | 避免同一颗芯片在 combined 与分组统计里口径不一 |
| 4 | TrimTable 导出的 flip 只写**计算值**（在导出范围的均值上检测）；导入注释里的 `flip@N` 仅作 UI 提示 | 避免注释值与实际数据矛盾 |
| 5 | 报告由前端组装 HTML，但**过后端导出端点**登记产物/过配额闸；权威数值出口仍是后端三类导出 | 保持个人中心产物链路与配额一致 |
| 6 | 旧 `/weight/parse/`、`/weight/export/` 文本契约被 v2 workspace 端点取代（测试同步迁移，不做兼容垫片） | 单一通路，避免双真源 |
| 7 | 不提供均值 CSV（xlsx 数值表已覆盖） | YAGNI；需要时另开工单 |
| 8 | xlsx 导入只读第一张工作表 | 与参考工程一致；多 sheet 需求出现再说 |

## 3. 数据模型与协议 v2

### 3.1 数据流（全部无状态）

```
选文件（.txt/.csv/.xlsx 可混选）
  → 前端为每份文件标组别（组1/组2；默认首份组1、次份组2）
  → POST /api/v1/weight/workspace/parse/   multipart/form-data
      payload = { sources: [{id, filename, kind?, group, name?}],
                  options: { exclude_outliers: bool } }
      files   = file_0 … file_N（与 sources 顺序一一对应）
  → 200 WorkspaceDoc（逐源 ok/error；全部源失败才整体 400）
  → 页面渲染（图表 / 数值明细 / 统计与质量 / 对比总览）
导出 → 同一份 multipart 原始文件再上传一次 + 展示选项 → 后端重新解析并计算
```

- 前端不采信任何自算数值；导出时后端 `parse_workspace()` 重算全链路。
- 解析编排全部在 `apps/weight/workspace.py`：读 multipart → 逐文件识别格式 → 调对应解析器 →
  合并 Item / 组 → 算统计与 flip → 出 WorkspaceDoc。

### 3.2 端点

| 端点 | 请求 | 响应 |
|---|---|---|
| `POST /weight/workspace/parse/` | 3.1 multipart | `200 WorkspaceDoc`；全部源失败 → 400（首个错误的机器码） |
| `POST /weight/workspace/export/xlsx/` | 同 parse + `visible_items[]`、`show_mean`、`palette[8]`、`mean_color` | xlsx FileResponse（导出类型 `weight_plot`） |
| `POST /weight/workspace/export/trimtable/` | 同 parse + `scope: all|1|2`、`allow_missing` | `.txt` FileResponse（`weight_trimtable`） |
| `POST /weight/workspace/export/csv/` | 同 parse + `kind: compare|datalog_weight` | `.csv` FileResponse（`weight_compare_csv` / `weight_datalog_csv`） |
| `POST /weight/workspace/export/report/` | 同 parse + multipart 文件分片 `report`（前端 SSR 组装 HTML，UTF-8，≤30MB）+ `title` | `.html` FileResponse（`weight_report`），登记产物 |

- 四个导出共用入站守卫与 `parse_workspace()`；成功即登记 `weight_export` 产物
  （`source_label` = 工作区文件摘要）并过共享配额闸，行为与现 xlsx 导出同口径。
- parse 成功登记一条 `weight` 活动（subject_name = 「N 份文件」摘要），best-effort 不阻断。
- 上传采用内存 handler（单请求总量上限见 3.4），不写 MEDIA_ROOT。

### 3.3 WorkspaceDoc

```json
{
  "sources": [
    {"id": "s1", "name": "old.txt", "kind": "trimtable", "group": 1, "ok": true,
     "series_count": 7, "dut_count": null, "items": ["BG", "Ibias"],
     "hash": "<sha256>", "filtered_values": 0,
     "error": {"code": "...", "fields": {}}}
  ],
  "items": [
    {"name": "BG", "width": 16, "unit": "V", "excluded_chips": ["S2-D3"],
     "series": [{"name": "BG_1", "display": "S2-D3", "source_id": "s1",
                 "group": 1, "values": [0, 0.0021, null]}],
     "combined": {"mean": [], "stats": {}, "flip": null},
     "groups": {"1": {"mean": [], "stats": {}, "flip": null},
                "2": {"mean": [], "stats": {}, "flip": null}}}
  ],
  "code_max": 63,
  "counters": {"items": 14, "series": 56, "dut": 7,
               "filtered_values": 0, "missing_cells": 0},
  "quality": {"item_consistency": {}, "missing_patterns": []}
}
```

- `stats` 结构：`{n[], mean[], std[], min[], max[], missing[]}`，长度 = 该 Item 宽度。
- `mean` 只在某 code 全缺失时为 `null`；前端显示层负责格式化（5 位小数口径不变）。
- `series.values` 缺失点一律 `null`，绝不填 0（0 是合法权重值）。
- `flip` = `{index, kind: "sign-reset"|"slope-reversal", rising, confidence}` 或 `null`；
  低置信度（<0.5）不返回。
- `quality.item_consistency`：各源出现/缺失的 Item 清单（跨源命名不一致必须显式暴露）。
- `quality.missing_patterns`：按芯片聚合的缺失形态（整项缺失 / 部分 code 缺失）。

### 3.4 入站边界

| 边界 | 值 | 超限错误码 |
|---|---|---|
| 源文件数 | ≤ 10 | `weight_workspace_too_large`（which=sources） |
| 单文件字节 | text ≤ 20MB；xlsx ≤ 50MB；请求总量 ≤ 64MB | `weight_workspace_too_large` |
| Item 数 | ≤ 500 | `weight_workspace_too_large` |
| 总系列数 | ≤ 20000 | `weight_workspace_too_large` |
| 总数值个数 | ≤ 2,000,000 | `weight_workspace_too_large` |
| 单数组长度 | ≤ 1024（继承存量） | `weight_too_large`（which=length） |

### 3.5 错误约定

- 形态不变：后端只给稳定机器码 + 结构化字段（`error_response()`），中文文案在前端
  `ERROR_CODE_MAP`；守卫错误 `detail=None`，机器可读信息走 `extra`。
- 逐源错误装进 `sources[].error`（不打断其他源）；全局 400 只用于信封错误（缺 payload/files、
  类型不对）与「全部源失败」。
- 新增机器码（必须同步进 `ERROR_CODE_MAP`）：
  - `weight_unsupported_file`：三种格式都识别不出
  - `weight_datalog_no_header`：`[Data]` 存在但没有 Serial_No / Dut_No+Site_No 表头
  - `weight_no_trim_groups`：datalog 表头发现不了任何 trim 组
  - `weight_bad_encoding`：UTF-8 解码失败且 GBK 回退也失败
  - `weight_missing_values`：TrimTable 导出被缺失拦截（带逐项缺失 code 明细）
  - `weight_workspace_too_large`：越过 3.4 任一规模边界（带 which/limit/actual）

## 4. 解析规则

识别顺序（逐文件，依据内容而非扩展名）：

1. 文本含 `double 名称[n] = {…};` → **Trim Table**
2. 含 `[Data]` 段且能定位 datalog 表头 → **datalog**
3. 其余 → **权重表**（CSV 文本或 xlsx 首个工作表读成的行）
4. 都识别不出 → `weight_unsupported_file`

xlsx 走 `openpyxl.load_workbook(BytesIO, read_only=True, data_only=True)`，取第一张表读成字符串矩阵，
再走同一识别器（xlsx 里装 datalog 也认）。

### 4.1 Trim Table（升级 `parser.py`）

- 继承存量规则：`DECL_RE` 整文本扫描、声明可跨行、名称区分大小写、同名 N 次全部加 `_1.._N`、
  组序 = 首次出现序、逐点均值、`code_max` 钳 0、TEXT/DECLARATION/LENGTH 三边界。
- 新增兼容：
  - 数组体 token 接受 `NAN` / `NAN(ind)` / `null` / `NA` / `inf` / `-inf`（大小写不敏感）→ `None`；
    其余 token 仍必须是有限数值，否则 `weight_bad_number`。
  - 声明长度与实际 token 数**仍严格相等**（参考工程导出含 NAN 时 token 数 = 声明长度，兼容不损）。
  - 紧邻数组上方的 `//` 注释解析出：`单位=xxx`、`原名=xxx`、`flip@N`；
    数组名去掉 `_TrimWeight` 后缀与 `TW_` 前缀得到 Item 名，注释 `原名=` 优先。
  - 无注释时 Item 名保持原名（存量夹具零变化）。
- `WeightDoc` 增加 `unit`、`flip_hint`、`name_override` 元数据；旧 `doc_to_payload` 由 WorkspaceDoc 取代。

### 4.2 datalog（新增 `datalog.py`，移植参考工程算法）

- 表头定位：`[Data]` 段之后第一个包含 `Serial_No`，或同时包含 `Dut_No` 与 `Site_No` 的行。
- trim 组发现（每前缀一组）：
  - 后缀必须是纯数字、前缀非空；前缀去尾部 `_`/空白（`Ivin_0`→`Ivin`、`Vcs_50A_0`→`Vcs_50A`）
  - 三种命名：二进制码式（后缀为 `0/1` 串且为完整 `2^n` 连续集合）、十进制位号式（后缀即 code）、
    1 起编号式（无 0 列，仅当前缀命中 `looksLikeTrim` 时启用）
  - 同前缀多种解释并存时取覆盖列数最多者，并列优先二进制；前缀排序用 localeCompare 等价物（本地化稳定排序）
- 数据行：表头之后，第二列命中 `Unit|Units|Min|Max|Typ|Type|Limit`（大小写不敏感）跳过；
  首列必须是纯数字；每行一颗 DUT。
- 权重：`weight[code] = value(prefix+code列) − value(基准 code 0 列)`；基准或该 code 无效 →
  该 code 为 `None`；`Bit_0` 恒为 0（合法值）。
- 无效值：空串、非数、`|v| ≥ 1e30`（Float32 溢出标记）→ `None` 并计入 `filtered_values`。
- 系列显示名：`S{site}-D{dut}`，同 Item 内重名追加 `(2)`、`(3)`…；chip 元信息
  （site/dut/serial/pass/bin/test_time）随系列带回，供缺失提示拼文案。
- 防误判：`R_Kelvin_VIN1` 这类普通参数不得识别为 trim 组（对照工程 `names.test.js` 用例逐条移植）。

### 4.3 权重表（新增 `weight_table.py`）

- 布局探测（移植参考工程 `detectLayout`）：
  - 表头列：Item 列（`item|name|名称|测试项|项目`）、芯片列（`pcs #|pcs#|chip|dut|device|part|unit #|serial|sn|t#|t|no.|编号|序号|样片|器件`）、
    code 列（`Bit_N`）；没有 `Bit_N` 时按数字后缀兜底
  - 无表头：首列 Item 名，其余列按列序为 code 0..N
- 行语义：Item 名不得为空或纯数字；每行一条系列（芯片 id 缺省 `F{源序}#{行号}`）；
  位宽 = 最后一个**有内容**的 code + 1（无效值也占位，不能让尾部 3.4e38 截断位宽）；
  无效值 → `None` 并计数；全行无有效值 → 跳过并计数。
- 多文件同 Item 位宽取最大，短数组不补 0（缺失保持 `None`）。

### 4.4 文件解码

- 文本源按字节收：`utf-8-sig` → 失败回退 `gbk` → 再失败 `weight_bad_encoding`。
- CSV 用 Python `csv` 模块（正确处理引号字段）；TAB / CRLF 形态由 `csv` 与切分规则天然覆盖。

## 5. 统计、质量与 flip 口径

### 5.1 统计（新增 `stats.py`）

- 逐 Item × 范围（combined / 组1 / 组2）逐 code 计算：
  `n`（有效值个数）、`mean`、`std`（样本标准差 n−1，n<2 为 null）、`min`、`max`、`missing`（缺失数）。
- 均值只在 n=0 时为 null；绝对不回退为「全部曲线」（空组返回空统计，不静默合并）。
- 缺失值不参与任何统计；0 是合法值。
- `exclude_outliers=true` 时：
  - 每 code 取有效值 IQR（q1/q3，k=1.5），芯片在 **>30% 有效 code** 上越界才判离群
  - 剔除数上限 `max(1, floor(芯片数×10%))`，按命中数降序取
  - 只在 ≥5 颗芯片时启用；剔除 id 进 `items[].excluded_chips`，同时从 combined 与两组统计中剔除
- 质量数据：
  - `item_consistency`：哪些源缺哪些 Item（跨源命名不一致必须显式警告）
  - `missing_patterns`：按芯片聚合——整项缺失 / 部分 code 缺失 / 每项缺失 code 清单

### 5.2 flip（新增 `signflip.py`，移植参考工程两形态）

- 形态①斜率反转：前半段单向，之后持续反向（容忍 n×4% 反向步进，起点取反转后第一个 code）
- 形态②符号重置：相邻点跳变 ≥ max(4×中位步长, 20%量程) 且跳变前后符号不同、两侧有足够落点
- 优先返回形态②；置信度 <0.5 视为不可靠 → 返回 null（不标注）
- 检测对象：combined 均值、组1 均值、组2 均值（各 Item 独立、minPoints=8）
- 导入 TrimTable 注释里的 `flip@N` 只进 UI 提示（`flip_hint`），不参与导出（见 §2.2 第 4 条）

## 6. 前端工作台设计（原地升级 /weight）

### 6.1 布局

| 区块 | 内容 |
|---|---|
| 工作区卡 | **文件清单**（每份：格式徽标 / 文件名 / 解析状态与规模 / 组别切换 组1·组2 / 移除）+ 「添加文件…（多选混合）」+「清空」+ 组1名/组2名输入框 + 规模概要 + 隐私提示 + 导出下拉菜单与报告标题输入 |
| 筛选区 | 测试项 chips + 全选/清空（存量）；组1/组2 显隐 chips（双组时）；槽位说明或下钻提示（按图表模式切换） |
| 页签 | `图表 / 数值明细 / 统计与质量 / 对比总览`（后两个按条件出现；画廊 `v-show`、其余 `v-if`，沿用 `el-tabs` 空 pane + 页面自渲染写法） |

- 逐源错误只标记对应文件（红字 + ERROR_CODE_MAP 文案），不清空成功源；全局信封错误走顶部条。
- 状态仍只住 Pinia：刷新即丢、不落 localStorage；文件增删 / 改组别 / 离群开关触发整包重新解析（防抖 300ms）。

### 6.2 图表三态（`weightChartOption.ts` 保持纯函数，T2 目标）

| 场景 | 画法 |
|---|---|
| 单组且系列 ≤4 | **完全保持现状**：槽位线型（实/虚/点/点划）+ 圆点 + 均值细虚线 + 5 位标签 + 图例总开关 + 槽位开关 |
| 单组且系列 >4 | 均值线为默认唯一曲线；卡内「下钻」搜索选择系列，最多叠加 4 条细线（线型按选中序）；均值开关隐藏（均值恒显） |
| 双组 | 组1均值 + 组2均值（固定语义色：组1 = 8 色板第 1 色、组2 = 第 2 色；夜间主题同源）；下钻可按组叠加系列；tooltip 改 axis 触发显示 `code / 组1 / 组2 / Δ(组2−组1)`；x 轴取两组最大宽度 |
| flip | 均值检测到翻转 → `markLine` + `flip@N` 标记；卡头 flip 徽标；低置信度不标 |

- 组内曲线槽位排仅在「单组 ≤4」出现；其余场景改为「下钻」提示行，避免两套语义并存。
- 细节沿用：`connectNulls: false`、`labelLayout.hideOverlap`、`grid.right=34`、图例开关联动 `grid.bottom` 40↔16、
  颜色一律由调用方传（ECharts 不解析 CSS 变量）、不裸调 `echarts.init`（页面图走 `useChart`）。

### 6.3 页签内容

- **数值明细**：存量表 + Item 选择/搜索 + 组列与组筛选；行 = 系列，列 = code；均值行加粗规则不变。
- **统计与质量**（新）：
  - 统计表：Item 选择器 + 逐 code 行；单组列 `N/均值/σ/min/max/缺失`，双组并列两组 + Δ
  - 质量面板：缺失形态（按芯片聚合）、`|v|≥1e30` 剔除计数、跨源 Item 一致性警告、
    离群剔除开关（触发重新解析）+ 被剔除芯片清单
- **对比总览**（新，仅双组均非空）：逐 Item 卡片——N1/N2、max|Δ|、mean|Δ|、最大相对差异%、
  「仅看差异 ≥0.5%」过滤；点击卡片跳对应图表；页内提供对比 CSV 导出。

### 6.4 组件落点

- 改：`WeightPlotPage.vue`、`WeightWorkspaceCard.vue`、`WeightFilterChips.vue`、`WeightChartPanel.vue`、
  `WeightTableView.vue`、`WeightSeriesTable.vue`、`useWeightPlot.ts`、`stores/weight.ts`、`api/weight.ts`、
  `weightChartOption.ts`
- 增：`WeightSourceList.vue`、`WeightCompareOverview.vue`、`WeightStatsTable.vue`、`WeightQualityPanel.vue`、
  `WeightDrilldownPicker.vue`、`composables/useWeightWorkspace.ts`、`weightWorkspaceTypes.ts`、`reportBuilder.ts`
- 所有新 Vue/TS 文件遵守 600 行约束（整个 SFC 计数）；超了就拆。

## 7. 输出设计

### 7.1 Excel（扩展 `apps/weight/xlsx.py`）

- 单组 ≤4 系列：保持现状（总览 + 每项 sheet：原始线 + 均值线、数值表全量）。
- 单组 >4 系列：数值表仍含全部系列与均值行；图只画均值线（与页面同口径）。
- 双组：总览增加 N1/N2、max|Δ|、mean|Δ|、最大相对差异% 列；每项 sheet 表加组列（放在系列名后），
  图内画两条均值线（组1/组2 语义色），组均值行加粗。可见性/配色参数契约沿用 `visible_items`/`palette`/`mean_color`。

### 7.2 Trim Table（新增 `export_trimtable.py`）

- 布局照参考工程：
  1. 溯源注释块：生成时间、工具标识与版本、样本曲线数、参与口径（全部/组1/组2）、
     无效值剔除数、离群剔除数、源文件清单（文件名 + sha256）、缺失处理说明
  2. 每项注释：`单位=`、`flip@N`（计算值）、`原名=`（非法 C 标识符时）
  3. `double {Item}_TrimWeight[N] = { … };`，数值格式化等价 `toPrecision(9)`，缺失写 `NAN`
- 导出范围：默认 combined，可选组1/组2（用该组均值与 flip）。
- **缺失拦截**：存在全缺失 code → 400 `weight_missing_values`（逐项缺失明细）；
  前端二次确认后带 `allow_missing=true` 重发，溯源块追加警示行（NAN 非 0、N 只数有效曲线）。
- 溯源缺项（无源 / 样本 0）拒绝导出；数组名规则：非 `[A-Za-z0-9_]` 替换为 `_`，
  数字开头加 `TW_` 前缀并在注释保留原名。

### 7.3 对比 CSV（新增，`export_csv.py`）

- 仅双组均非空时启用；每 Item 一行：
  `Item, Unit, Width, N_{组1名}, N_{组2名}, MaxAbsDiff, MeanAbsDiff, MaxRelDiffPct(%)` +
  每 code 三元组（组1均值 / 组2均值 / Δ=组2−组1）。
- 缺失留空不写 0；组名跟随自定义名；文件头注释写生成时间、工具版本、两组源文件清单与 Δ 定义。

### 7.4 datalog 权重 CSV（新增，`export_csv.py`）

- 有 datalog 源时启用；无表头：`Item名,code0值…codeN值`，每 DUT 一行；
  无效值留空；数值格式等价 `toPrecision(9)`——与参考工程产物可互相导入。

### 7.5 HTML 图示报告（前端组装 `reportBuilder.ts` + 后端登记端点）

- 触发：导出菜单填报告标题 → 等 `initEchartsWhenReady` 就绪后，用 ECharts SSR
  （`echarts.init(null, null, {renderer:'svg', ssr:true, width, height})` + `renderToSVGString()`）
  离屏渲染每个**可见 Item**：概览迷你图（均值线）+ 详情图（口径同 §6.2）。
- 报告结构：① 溯源块（生成时间、版本、样本数、参与均值、剔除计数、源文件与 hash、缺失说明）
  ② 全体概览（锚点跳详情）③ 逐项详情 ④ 权重均值汇总表（双组时组1/组2/Δ 三行 + 差异度）
  ⑤ 搜索 +「仅看差异≥0.5%」过滤（纯 JS 显隐）⑥ 打印样式（A4 横向，打印时展开全部详情）。
- 组装完成后 POST 到 `/weight/workspace/export/report/` 登记产物并取回正式文件名；
  报告内嵌数据，头部固定写「内嵌原始数据，外发前确认保密要求」。
- **信任边界**：报告数值全部来自同一次 parse 响应（后端计算），前端只做排版与 SVG 渲染；
  权威数值出口仍是 7.1–7.4 的后端导出。

### 7.6 导出名模板（四处同步，漏一侧构建即红）

- 后端 `apps/common/export_naming.py` 的 `EXPORT_TEMPLATE_DEFAULTS` / `EXPORT_TEMPLATE_VARIABLES`：
  新增 `weight_trimtable`、`weight_report`、`weight_compare_csv`、`weight_datalog_csv`（`weight_plot` 保留）
- 前端 `constants/export-templates.ts` 的 `EXPORT_TEMPLATE_META` 与 `types` 的 `ExportTypeKey` 联合类型

## 8. 安全与隐私

- 公开仓库：真实 datalog / 权重样例**禁止入库**；夹具沿用 `WT0001..` 虚拟化命名，
  派生脚本禁止出现真实料号、Item 名、路径字面量（参考工程里的真实标识符一律不抄）。
- 零持久化口径：不写 MEDIA_ROOT、不落库；上传字节由内存 handler 持有（3.4 总量上限），
  「不落盘」表述以 MEDIA_ROOT 为准（避免与框架临时缓冲的事实冲突）。
- 报告 HTML：所有用户可控文本（文件名、Item 名、系列名、组名、报告标题）集中转义
  （`escapeHtml` 单一函数，T2 注入用例钉住），禁止字符串拼接直插。
- xlsx 读取使用 `read_only=True, data_only=True`，不执行宏（`.xlsm` 不主动支持，读到内容照常处理）。

## 9. 测试分层与门禁

### 9.1 分层（按 `docs/reference/testing-gates.md` §2；同一判据 T1 能表达就不放 T3）

- **T1 后端**（`test/backend/`）：
  - `test_weight_parser.py` 扩展：NAN/null/NA/inf token、注释（单位/原名/flip@N）、
    `_TrimWeight`/`TW_` 命名、非法 token 与长度不符仍报对应码与行号
  - 新增 `test_weight_datalog.py`：三命名/并列选择/防误判/元信息行/首列非数字/减 code0/
    无效值和空串/位宽/显示名去重（对照工程 `names.test.js`、`datalog.test.js` 用例移植）
  - 新增 `test_weight_table.py`：布局探测（表头/无表头/兜底列）、位宽含无效占位、
    跳过纯数字 Item、多源位宽取最大
  - 新增 `test_weight_stats.py`：N/σ(n−1)/min/max/missing、空组、
    IQR（≥5 芯片才启用、>30% code 命中、10% 上限）
  - 新增 `test_weight_signflip.py`：两形态各一条、低置信度返回 null、含缺失/短序列
  - 新增 `test_weight_workspace_api.py`：multipart 信封、逐源错误、组别统计、combined/组均值、
    六个新错误码、3.4 每个边界各拒一种、活动/产物登记（复用存量断言口径）
  - `test_weight_xlsx.py` 扩展：双组表布局与两条均值线、>4 系列只画均值
  - 新增导出构建器测试：TrimTable 文本逐字（含溯源块字段、NAN、allow_missing 二次确认、
    溯源缺项拒绝、数组名规则）、对比 CSV、datalog CSV、报告登记端点（HTML 透传 + 文件名）
- **T2 前端**（`frontend/test/unit/`，node 环境）：
  - `weightChartOption.spec.ts` 扩展：三态画法、下钻叠加限 4、双组 tooltip 配置与 x 轴取最大、
    flip markLine、槽位线型不顶位（存量断言保留）
  - 新增 `weightWorkspace.spec.ts`：store 纯辅助（文件分组合并、错误源隔离、复位语义）
  - 新增 `reportBuilder.spec.ts`：HTML 结构、SVG 注入、**转义注入用例**、搜索/差异过滤数据属性
- **T3 浏览器**（`frontend/e2e/weight/weight-plot.spec.ts` 重写，@p1，定向必须 `--project=P1`）：
  混选三格式夹具 → 标组 → 图表渲染 → 切换对比页签 → 下钻一个系列 → 四种导出各触发下载且文件名可读回；
  只做接线证明，不在浏览器逐组合点按钮。

### 9.2 夹具

- 文本 datalog 夹具 `test/fixtures/weight/trim_weight_datalog_ci.csv`：全合成值 +
  `WT0001..` 虚拟化 Item 名；`.gitattributes` 保持 `test/fixtures/weight/*.csv -text`。
- 权重表 xlsx 夹具**不入库二进制**：测试内用 openpyxl 现造 `BytesIO`。
- 派生脚本（扩展 `scripts/make_weight_ci_fixture.py` 或新增同类脚本）禁止真实标识符字面量。

### 9.3 门禁与成本（记账）

- 本改动命中 `frontend/src/stores/`、`frontend/src/api/` 属全局清单 ⇒ **每批快门禁升级为全量池**
  （实测 10–13min）；收口 `node scripts/e2e_pool.mjs --slots=4` + 后端全套。
- `lq_dataprase.spec` 的 `hiddenimports` 必须补：`apps.weight.workspace`、`datalog`、`weight_table`、
  `stats`、`signflip`、`units`、`export_trimtable`、`export_csv`（漏一项打包版即 500，收口必测）。
- 600 行约束：后端按模块拆分（`workspace.py` 只做调度与合并，解析/统计/导出各住自己的文件；
  `views.py` 超限就拆 `views_workspace.py`）；前端 `weightChartOption.ts`、`reportBuilder.ts`、
  `stores/weight.ts` 同样受约束。
- 双主题：所有新增 DOM 颜色只取 CSS token；ECharts 侧取 JS 语义色；夜间主题回归纳入 e2e。
- 介绍书：本功能新增页签/导出项/口径变化 ⇒ 收口时同步 `docs/intro/` 并跑 `node scripts/intro/check.mjs` PASS。

## 10. 涉及文件

### 后端

- 改：`apps/weight/parser.py`、`apps/weight/views.py`、`apps/weight/urls.py`、`apps/weight/xlsx.py`、
  `apps/common/export_naming.py`、`lq_dataprase.spec`
- 增：`apps/weight/workspace.py`、`datalog.py`、`weight_table.py`、`stats.py`、`signflip.py`、`units.py`、
  `export_trimtable.py`、`export_csv.py`、`report_meta.py`（报告登记端点的守卫/透传，若视图层超限再拆）
- 测试：`test/backend/test_weight_parser.py` 扩展、`test_weight_xlsx.py` 扩展、新增
  `test_weight_datalog.py`、`test_weight_table.py`、`test_weight_stats.py`、`test_weight_signflip.py`、
  `test_weight_workspace_api.py`、`test_weight_exports.py`
- 夹具：`test/fixtures/weight/trim_weight_datalog_ci.csv`（虚拟化）、脚本扩展

### 前端

- 改：`frontend/src/pages/weight/WeightPlotPage.vue`、`components/WeightWorkspaceCard.vue`、
  `WeightFilterChips.vue`、`WeightChartPanel.vue`、`WeightTableView.vue`、`WeightSeriesTable.vue`、
  `composables/useWeightPlot.ts`、`weightChartOption.ts`、`stores/weight.ts`、`api/weight.ts`、
  `constants/export-templates.ts`、`types/index.ts`（ExportTypeKey）、`utils/error.ts`（新错误码文案）
- 增：`components/WeightSourceList.vue`、`WeightCompareOverview.vue`、`WeightStatsTable.vue`、
  `WeightQualityPanel.vue`、`WeightDrilldownPicker.vue`、`composables/useWeightWorkspace.ts`、
  `weightWorkspaceTypes.ts`、`reportBuilder.ts`
- 测试：`frontend/test/unit/weightChartOption.spec.ts` 扩展、新增 `weightWorkspace.spec.ts`、
  `reportBuilder.spec.ts`；`frontend/e2e/weight/weight-plot.spec.ts` 重写
- 文档：`docs/intro/` 相关章节；本 spec

## 11. 分批实施（4 批，每批独立可验证）

1. **后端解析层 v2**：`parser.py` 兼容升级 + `datalog/weight_table/stats/signflip/units` +
   `workspace.py` parse 端点 + T1 全量。旧端点/旧测试迁移在同批完成。
2. **前端数据层与工作台**：v2 DTO/store/api/`useWeightWorkspace`、文件清单与组别、页签骨架、
   图表 option 三态 + T2、e2e 重写（含三格式混选）。
3. **对比与导出**：对比总览、统计质量面板、xlsx 扩展、TrimTable/对比 CSV/datalog CSV 导出与菜单 + T1/T2。
4. **报告与收口**：SSR 前置验证 → `reportBuilder` + 报告登记端点、双主题、介绍书、
   打包冒烟（解析 + 四导出各一次）、`e2e_pool --slots=4` + 后端全套收口。

## 12. 风险与前置验证

1. **ECharts SSR 零先例**：第 4 批开工前先验 `renderToSVGString`（字体/主题/离屏尺寸；Electron 下同样跑一次）。
2. **openpyxl 读路径与 PyInstaller**：打包版实测一次 xlsx 导入；`hiddenimports` 清单见 9.3。
3. **datalog 组发现误判**：对照工程用例逐条移植（普通参数、1 起编号、并列解释）。
4. **存量契约整体迁移**：`weight-plot.spec.ts` 与两个旧端点测试重写；个人中心 `weight` 活动与
   `weight_export` 产物登记行为必须保持（既有测试已钉）。
5. **大 payload**：20000 系列 / 2M 数值上限下测量一次 parse 响应体积与前端首绘耗时；
   超标先收可见项渲染，不静默截断数据。
6. **报告 XSS**：转义函数必须有注入用例；报告登记端点只收 HTML 文本并限长（≤30MB）。
   大字段必须走 multipart 文件分片 `report`（Django 对非文件 POST 字段默认 2.5MB 上限，放 payload 会 500）。
7. **GBK 回退**：中文 Windows 生产的 ATE 文本可能是 GBK；解码失败路径要有测试。

## 13. 验收判据

- T1：`python manage.py test test.backend.test_weight_parser test.backend.test_weight_xlsx
  test.backend.test_weight_datalog test.backend.test_weight_table test.backend.test_weight_stats
  test.backend.test_weight_signflip test.backend.test_weight_workspace_api test.backend.test_weight_exports`
  全绿，报错类用例断到行号/字段。
- T2：`cd frontend && npm run test:unit` 全绿（三态画法、下钻、双组 tooltip、转义注入、store 复位）。
- 构建：`npm run build`（含 `vue-tsc -b`）+ `npm run lint:e2e` 通过。
- T3：`frontend/e2e/weight/weight-plot.spec.ts`（@p1，`--project=P1`）通过：三格式混选、组别切换、
  对比页签、下钻、四导出下载。
- 收口：`node scripts/e2e_pool.mjs --slots=4` 全量池 + 后端全套绿；端口释放无孤儿。
- 打包版：解析三格式各一次、四种导出各一次；TrimTable .txt 能被本页重新导入（往返一致）。
- 夹具：`git log --diff-filter=A --name-only origin/master..HEAD | grep -Ei '^Data/|Trim_Weight'` 为空；
  新增夹具全部虚拟化；`git status --porcelain --untracked-files=all` 条数 = 预期新增文件数。
- 介绍书：`node scripts/intro/check.mjs` PASS；双主题截图核对（1280/1440）。

## 14. 非目标

- N（>2）组对比、按 DUT 逐颗标记 bin 分类筛选
- 均值 CSV、报告悬停读值、报告内嵌 ECharts 运行时
- 与 SFTP / 数据管理已上传文件打通（沿用「只本地选文件」）
- 多 sheet xlsx、`.xls` 老格式、作业化异步导出、跨会话历史
- 参考工程 UI 的拖动浮窗/键盘循环导航（本仓交互以现有画廊 + 页签为准）

