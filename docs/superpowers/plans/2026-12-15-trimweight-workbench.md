# Trim Weight 工作台 v2 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 原地升级 `/weight` 为多来源 Trim Weight 工作台：datalog / XLSX / 权重表 CSV 导入、双组对比、统计与质量、flip 检测、Trim Table / 对比 CSV / datalog CSV / Excel / 静态 HTML 报告导出。

**Architecture:** 后端单一解析器（`apps/weight/` 新增 Python 模块移植参考工程算法），`POST /weight/workspace/parse/` 接收 multipart 多文件 + 组别，返回 `WorkspaceDoc`；所有导出重传原始文件由后端重算。前端原地改造 `/weight`：文件清单工作台、均值优先图表三态（≤4 原样 / >4 均值+下钻 / 双组双均值）、四页签；HTML 报告由前端 ECharts SSR 组装后经后端导出端点登记产物。

**Tech Stack:** Django + DRF + openpyxl 3.1.5（读/写，已有依赖）；Vue3 + Pinia + Element Plus + ECharts（SSR svg）；vitest（T2）；Playwright（T3）。

**Spec:** `docs/superpowers/specs/2026-12-14-trimweight-workbench-design.md`（执行者必须先读；本计划按该规格逐条落地）。

## Global Constraints

- 单文件行数 ≤ 600（`.claude/CLAUDE.md`：`git ls-files '*.py' '*.ts' '*.vue'` 全量计数，`.vue` 数整个 SFC，测试文件同样计数）。新文件预计接近上限就拆。
- 后端错误一律 `apps/common/errors.py::error_response(code, detail, **extra)`；守卫类 `detail=None`，机器可读字段走 `extra`；中文只住前端 `frontend/src/utils/error.ts::ERROR_CODE_MAP`。
- 权重数据零持久化：不得新增 `models.py` / `migrations/`，不得写 `MEDIA_ROOT` 下的权重文件（个人中心 `weight` 活动与 `weight_export` 产物登记是唯一允许的写入，沿用现有 best-effort 口径）。
- 公开仓库：夹具只允许虚拟化/合成数据（`WT0001..`、通用名 `BG/OSC/Ibias` 等），禁止真实料号、真实 Item 名、真实路径字面量进入任何入库文件或脚本。
- 页面显示与 xlsx 均值显示 5 位小数（`PAGE_MAX_DECIMALS` / `MEAN_DECIMALS`），单元格/数据存储全精度 float，不四舍五入存储值；缺失一律 `null`/`NAN`，绝不填 0。
- 前端凡新增颜色只取 CSS token；ECharts 颜色只能由 JS 语义色传入（`useEChartsTheme().colors`），禁止 `var(--x)` 进 ECharts；双主题（light/night）必须同步。
- 图表初始化禁止裸调页面 `echarts.init`（走 `useChart` / `initEchartsWhenReady`）；ECharts SSR 报告渲染是唯一例外（离屏 `echarts.init(null, …, {ssr:true})`，不进 DOM）。
- 测试分层：组合逻辑进 T1（`test/backend/`）与 T2（`frontend/test/unit/`，node 环境）；T3（`frontend/e2e/`）只做接线证明，定向跑必须 `--project=P1`。
- 每批收尾跑 affected 门禁（本改动命中 `frontend/src/stores/` 会升级为全量池，属预期成本）；功能收口跑 `node scripts/e2e_pool.mjs --slots=4` + 后端全套。
- Git：只在本地功能分支（worktree）提交，**绝不 push**；未获用户明确要求不合并 master。
- 导出名模板改动必须四处同步：`apps/common/export_naming.py` 两张表、`frontend/src/constants/export-templates.ts`、`frontend/src/types/index.ts` 的 `ExportTypeKey`、对应测试。
- `lq_dataprase.spec` 的 `_hiddenimports` 必须列出 `apps/weight/` 下每个新增模块（打包版漏项即 500）。

## File Structure

### 后端（`apps/weight/`）

| 文件 | 职责 |
|---|---|
| `units.py`（新） | `suggest_unit(name) -> str`，名称推断单位（移植参考工程 `units.js`） |
| `source_model.py`（新） | `SourceSeries` / `SourceItem` / `ParsedSource` 数据类：各解析器的统一中间产物 |
| `stats.py`（新） | `INVALID_THRESHOLD`、`compute_stats`、`exclude_outlier_chips`、`missing_patterns`、`item_consistency` |
| `signflip.py`（新） | `detect_sign_flip`、`is_reliable_flip`（两形态补码翻转） |
| `parser.py`（改） | Trim Table 解析：接受 NAN/null/NA/inf token、上方注释元数据（单位/原名/flip@N）、`_TrimWeight`/`TW_` 命名；新增 `trimtable_to_source(doc, source_name)` |
| `datalog.py`（新） | `is_datalog`、`find_header_row`、`discover_trim_groups`、`parse_datalog`、`datalog_to_source` |
| `weight_table.py`（新） | `detect_layout`、`parse_weight_rows`（CSV/XLSX 权重表布局） |
| `workspace.py`（新） | `SourceRequest`、`decode_text`、`detect_and_parse`、`parse_workspace`（合并、统计、flip、质量、边界） |
| `export_trimtable.py`（新） | `trim_table_ident`、`build_trim_table`（溯源块 + NAN 缺失拦截） |
| `export_csv.py`（新） | `build_compare_csv`、`build_datalog_weight_csv`、`_num_csv` |
| `xlsx.py`（改） | 新增 `build_workspace_workbook(doc, …)` 双组/>4 系列口径；旧 `build_weight_workbook` 随旧端点一起删除 |
| `views_workspace.py`（新） | multipart 信封守卫 + 5 个视图（parse + xlsx/trimtable/csv/report 导出） |
| `views.py`（删，批 3） | 旧 `WeightParseView` / `WeightExportView` 在批次 3 迁移完成后删除 |
| `urls.py`（改） | 旧两条路由替换为 workspace 路由 |

### 后端测试

| 文件 | 内容 |
|---|---|
| `test/backend/test_weight_stats.py`（新） | units + stats（N/σ/min/max/missing、IQR、缺失形态、一致性） |
| `test/backend/test_weight_signflip.py`（新） | 两形态 / 低置信度 / 短序列 / 缺失点 |
| `test/backend/test_weight_parser.py`（改） | NAN/注释/命名兼容；替换被推翻的 nan/inf 拒绝用例 |
| `test/backend/test_weight_datalog.py`（新） | 发现三命名、防误判、减 code0、元信息行、无效值、显示名去重（对照工程用例移植） |
| `test/backend/test_weight_table.py`（新） | 布局探测（表头/无表头/兜底）、位宽占位、跳过规则 |
| `test/backend/test_weight_workspace.py`（新） | `parse_workspace` 纯函数：合并、组统计、离群、flip、质量、边界 |
| `test/backend/test_weight_workspace_api.py`（新） | multipart 端点契约：守卫、逐源错误、错误码、活动/产物、无 MEDIA_ROOT 写入 |
| `test/backend/test_weight_exports.py`（新） | TrimTable / 对比 CSV / datalog CSV / 报告端点 / xlsx v2 / 模板条目 |
| `test/backend/test_weight_xlsx.py`（改） | 旧 xlsx 测试随旧 builder 改造/删除 |
| `test/backend/test_weight_api.py`（删，批 3） | 旧文本端点测试，断言迁入 workspace API 测试 |
| `test/fixtures/weight/trim_weight_datalog_ci.csv`（新） | 合成 datalog 夹具（虚拟化通用名） |
| `test/fixtures/weight/trim_weight_table_ci.csv`（新） | 合成权重表 CSV（`Item, Pcs #, Bit_0..`） |

### 前端

| 文件 | 职责 |
|---|---|
| `weightWorkspaceTypes.ts`（新） | v2 DTO + 纯辅助（`groupLabel`、`isCompareMode`、`itemCodeMax`、`seriesKey`、常量） |
| `weightChartOption.ts`（改） | 保留格式化/线型常量；新增 `buildItemOption(item, opts)` 三态；删除旧 `buildWeightOption`/旧 DTO |
| `api/weight.ts`（改） | `buildWorkspaceForm` + parse + 4 导出 API |
| `stores/weight.ts`（改） | v2 store：sources/doc/组名/可见项/组显隐/下钻/离群开关/错误 |
| `composables/useWeightWorkspace.ts`（新） | 文件增删/组别/解析/导出的编排；替代 `useWeightPlot.ts`（删） |
| `components/WeightSourceList.vue`（新） | 文件清单（格式徽标、状态、组别切换、移除） |
| `components/WeightWorkspaceCard.vue`（改） | 装配文件清单 + 组名 + 开关 + 导出菜单 + 报告标题 |
| `components/WeightFilterChips.vue`（改） | 测试项 chips + 组显隐 chips + 槽位/下钻提示 |
| `components/WeightChartPanel.vue`（改） | 卡片三态 + 下钻选择器 + flip 徽标 |
| `components/WeightDrilldownPicker.vue`（新） | 卡内系列搜索/复选（最多 4） |
| `components/WeightTableView.vue` / `components/WeightSeriesTable.vue`（改） | 明细表：Item 选择 + 组列筛选 |
| `components/WeightCompareOverview.vue`（新） | 对比卡片 + 差异过滤 + 对比 CSV 按钮 |
| `components/WeightStatsTable.vue`（新） | 逐 code 统计表（单组/双组 + Δ） |
| `components/WeightQualityPanel.vue`（新） | 缺失形态、无效值计数、一致性警告、离群开关与剔除清单 |
| `reportBuilder.ts`（新） | `escapeHtml` + `buildReportHtml(input)` 纯函数（T2） |
| `reportSsr.ts`（新） | 等就绪 + ECharts SSR 渲染 overview/detail SVG（仅浏览器调用） |
| `WeightPlotPage.vue`（改） | 工作台页 + 四页签 + 导出菜单 |
| `composables/weightErrorText.ts`（改） | 新错误码文案；`TEXT_CHAR_LIMIT` 按新边界改 |
| `constants/export-templates.ts` / `types/index.ts` / `utils/error.ts`（改） | 四模板条目 + 新错误码中文 |
| `frontend/test/unit/weightChartOption.spec.ts`（改） | 三态画法/下钻/flip/tooltip |
| `frontend/test/unit/weightWorkspace.spec.ts`（新） | types 纯辅助 + FormData 组装 |
| `frontend/test/unit/reportBuilder.spec.ts`（新） | 报告结构 + 转义注入 |
| `frontend/e2e/weight/weight-plot.spec.ts`（改） | v2 接线证明（txt + datalog csv + weight-table csv 混选） |

---

## 批次 1：后端解析层 v2

### Task 1: `units.py` + `stats.py`（单位推断、逐 code 统计、离群、质量聚合）

**Files:**
- Create: `apps/weight/units.py`、`apps/weight/stats.py`
- Test: `test/backend/test_weight_stats.py`

**Interfaces:**
- Produces:
  - `suggest_unit(item_name: str) -> str`
  - `INVALID_THRESHOLD = 1e30`
  - `compute_stats(series_values: Sequence[Sequence[float | None]], width: int) -> dict`，键 `n/mean/std/min/max/missing`（各为长度 `width` 的 list；超出系列长度的 code 计入 `missing`）
  - `exclude_outlier_chips(named_series: Sequence[tuple[str, Sequence[float | None]]], width: int, max_ratio: float = 0.1) -> set[str]`
  - `missing_patterns(items: Sequence[dict]) -> list[dict]`
  - `item_consistency(sources: Sequence[dict], items: Sequence[dict]) -> dict`

- [ ] **Step 1: 写失败测试** `test/backend/test_weight_stats.py`

```python
import math
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings.unit')
import django  # noqa: E402
django.setup()
from django.test import SimpleTestCase  # noqa: E402

from apps.weight.stats import (  # noqa: E402
    compute_stats, exclude_outlier_chips, item_consistency, missing_patterns,
)
from apps.weight.units import suggest_unit  # noqa: E402


class SuggestUnitTests(SimpleTestCase):
    def test_rules(self):
        self.assertEqual(suggest_unit('Ibias_10uA'), 'µA')
        self.assertEqual(suggest_unit('VCOMP_320mV'), 'mV')
        self.assertEqual(suggest_unit('OSC_156P25KHZ'), 'kHz')
        self.assertEqual(suggest_unit('1234BG_1P23'), 'V')
        self.assertEqual(suggest_unit('foobar'), '')
        self.assertEqual(suggest_unit(''), '')


class ComputeStatsTests(SimpleTestCase):
    def test_n_mean_std_min_max_missing(self):
        st = compute_stats([[0.1, None, 0.3], [0.3, 0.2, 0.3]], 3)
        self.assertEqual(st['n'], [2, 1, 2])
        self.assertEqual(st['missing'], [0, 1, 0])
        self.assertAlmostEqual(st['mean'][0], 0.2)
        self.assertAlmostEqual(st['mean'][1], 0.2)
        self.assertIsNone(st['std'][1])
        self.assertAlmostEqual(st['std'][0], math.sqrt(0.02))
        self.assertEqual(st['min'], [0.1, 0.2, 0.3])
        self.assertEqual(st['max'], [0.3, 0.2, 0.3])

    def test_short_series_is_missing_beyond_its_length(self):
        st = compute_stats([[1.0]], 2)
        self.assertEqual(st['n'], [1, 0])
        self.assertEqual(st['missing'], [0, 1])
        self.assertEqual(st['mean'], [1.0, None])

    def test_empty_group_is_all_null_and_never_falls_back(self):
        st = compute_stats([], 2)
        self.assertEqual(st['n'], [0, 0])
        self.assertEqual(st['mean'], [None, None])
        self.assertEqual(st['missing'], [0, 0])


class OutlierTests(SimpleTestCase):
    def test_chip_outlying_on_over_30pct_codes_is_excluded(self):
        chips = [(f'C{i}', [0.01 * (i + 1) + 0.001 * c for c in range(4)]) for i in range(10)]
        chips[9] = ('C9', [100.0, 100.0, 100.0, 100.0])
        self.assertEqual(exclude_outlier_chips(chips, 4), {'C9'})

    def test_exactly_30pct_hits_is_not_enough(self):
        chips = [(f'C{i}', [0.01 * (i + 1) + c for c in range(10)]) for i in range(10)]
        vals = list(chips[9][1]); vals[0] = vals[1] = vals[2] = 100.0
        chips[9] = ('C9', vals)
        self.assertEqual(exclude_outlier_chips(chips, 10), set())

    def test_fewer_than_five_chips_disables_detection(self):
        chips = [('A', [0.0, 100.0]), ('B', [0.0, 0.0]), ('C', [0.0, 0.0]), ('D', [0.0, 0.0])]
        self.assertEqual(exclude_outlier_chips(chips, 2), set())

    def test_cap_is_ten_percent_of_chips(self):
        chips = [(f'N{i}', [0.01 * i + c for c in range(4)]) for i in range(15)]
        chips += [(f'X{j}', [100.0 + j + c for c in range(4)]) for j in range(5)]
        self.assertEqual(len(exclude_outlier_chips(chips, 4)), 2)


class QualityHelperTests(SimpleTestCase):
    def test_missing_patterns_by_chip(self):
        items = [{
            'name': 'BG', 'width': 3,
            'series': [
                {'name': 'A', 'display': 'S1-D1', 'source_id': 's1', 'group': 1,
                 'values': [0, None, 0.2]},
                {'name': 'B', 'display': 'S1-D2', 'source_id': 's1', 'group': 1,
                 'values': [None, None, None]},
            ],
        }]
        out = missing_patterns(items)
        by_chip = {r['chip']: r for r in out}
        self.assertEqual(by_chip['S1-D1']['items'],
                         [{'name': 'BG', 'codes': [1], 'total': 3, 'full': False}])
        self.assertEqual((by_chip['S1-D1']['full_items'], by_chip['S1-D1']['partial_items']), (0, 1))
        self.assertTrue(by_chip['S1-D2']['items'][0]['full'])
        self.assertEqual(by_chip['S1-D2']['missing_cells'], 3)

    def test_item_consistency_reports_missing_items_per_source(self):
        sources = [{'id': 's1', 'name': 'a.txt'}, {'id': 's2', 'name': 'b.csv'}]
        items = [
            {'name': 'BG', 'series': [{'source_id': 's1'}]},
            {'name': 'OSC', 'series': [{'source_id': 's2'}]},
        ]
        out = item_consistency(sources, items)
        self.assertEqual(out['item_count'], 2)
        self.assertTrue(out['inconsistent'])
        per = {p['source_id']: p for p in out['per_source']}
        self.assertEqual(per['s1']['missing'], ['OSC'])
        self.assertEqual(per['s2']['missing'], ['BG'])
        self.assertEqual([p['name'] for p in out['partial_items']], ['BG', 'OSC'])
```

- [ ] **Step 2: 跑测试确认失败**

Run: `python manage.py test test.backend.test_weight_stats`
Expected: FAIL / ERROR（`ModuleNotFoundError: apps.weight.stats`）

- [ ] **Step 3: 实现** `apps/weight/units.py`

```python
# apps/weight/units.py
"""按 Item 名称推断单位（移植参考工程 units.js，规则顺序即优先级）。"""
from __future__ import annotations

import re

_RULES: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r'(\d+)\s*uA\b', re.I), 'µA'),
    (re.compile(r'(\d+)\s*mA\b', re.I), 'mA'),
    (re.compile(r'(\d+)\s*nA\b', re.I), 'nA'),
    (re.compile(r'(\d+)\s*mV\b', re.I), 'mV'),
    (re.compile(r'(\d+)\s*uV\b', re.I), 'µV'),
    (re.compile(r'(\d*\.?\d+)\s*[kK]Hz\b', re.I), 'kHz'),
    (re.compile(r'(\d*\.?\d+)\s*[mM]Hz\b', re.I), 'MHz'),
    (re.compile(r'(\d*\.?\d+)\s*Hz\b', re.I), 'Hz'),
    (re.compile(r'(\d+)\s*%'), '%'),
    (re.compile(r'\d[Pp.]?\d*\s*V\b'), 'V'),
    (re.compile(r'VREF|BG_|VDD|VCOMP|VINSEN', re.I), 'V'),
    (re.compile(r'IREF|ISINK|ISRC', re.I), 'µA'),
    (re.compile(r'OSC|FREQ|CLK', re.I), 'kHz'),
)


def suggest_unit(item_name: str) -> str:
    s = str(item_name or '').strip()
    if not s:
        return ''
    for pattern, unit in _RULES:
        if pattern.search(s):
            return unit
    return ''
```

实现 `apps/weight/stats.py`

```python
# apps/weight/stats.py
"""逐 code 统计、IQR 离群剔除、缺失形态与跨源一致性（口径见 spec §5.1）。"""
from __future__ import annotations

from typing import Sequence

INVALID_THRESHOLD = 1e30


def _valid(v) -> bool:
    return v is not None and isinstance(v, (int, float)) and v == v and abs(v) != float('inf')


def compute_stats(series_values: Sequence[Sequence[float | None]], width: int) -> dict:
    n = [0] * width
    sums = [0.0] * width
    sq = [0.0] * width
    mins: list[float | None] = [None] * width
    maxs: list[float | None] = [None] * width
    missing = [0] * width
    for values in series_values:
        for b in range(width):
            v = values[b] if b < len(values) else None
            if not _valid(v):
                missing[b] += 1
                continue
            n[b] += 1
            sums[b] += v
            sq[b] += v * v
            if mins[b] is None or v < mins[b]:
                mins[b] = v
            if maxs[b] is None or v > maxs[b]:
                maxs[b] = v
    mean: list[float | None] = [None] * width
    std: list[float | None] = [None] * width
    for b in range(width):
        if n[b] == 0:
            continue
        m = sums[b] / n[b]
        mean[b] = m
        if n[b] > 1:
            var = max(sq[b] - n[b] * m * m, 0.0) / (n[b] - 1)
            std[b] = var ** 0.5 if var > 0 else 0.0
    return {'n': n, 'mean': mean, 'std': std, 'min': mins, 'max': maxs, 'missing': missing}


def _quantile(sorted_vals: Sequence[float], p: float) -> float:
    idx = (len(sorted_vals) - 1) * p
    lo = int(idx)
    hi = min(lo + 1, len(sorted_vals) - 1)
    if lo == hi:
        return sorted_vals[lo]
    return sorted_vals[lo] + (sorted_vals[hi] - sorted_vals[lo]) * (idx - lo)


def exclude_outlier_chips(
    named_series: Sequence[tuple[str, Sequence[float | None]]],
    width: int,
    max_ratio: float = 0.1,
) -> set[str]:
    """IQR(k=1.5) 逐 code 越界；>30% 有效 code 命中才算整颗离群；上限 10%（至少 1）。"""
    if len(named_series) < 5:
        return set()
    hits: dict[str, int] = {}
    for b in range(width):
        vals = [v[b] for _, v in named_series if b < len(v) and _valid(v[b])]
        if len(vals) < 5:
            continue
        vals.sort()
        q1, q3 = _quantile(vals, 0.25), _quantile(vals, 0.75)
        iqr = q3 - q1
        if iqr <= 0:
            continue
        lo, hi = q1 - 1.5 * iqr, q3 + 1.5 * iqr
        for key, values in named_series:
            v = values[b] if b < len(values) else None
            if _valid(v) and (v < lo or v > hi):
                hits[key] = hits.get(key, 0) + 1
    threshold = width * 0.3
    candidates = [k for k, cnt in sorted(hits.items(), key=lambda kv: -kv[1]) if cnt > threshold]
    cap = max(1, int(len(named_series) * max_ratio))
    return set(candidates[:cap])


def missing_patterns(items: Sequence[dict]) -> list[dict]:
    """按芯片聚合缺失形态；items 是 WorkspaceDoc items 的 dict 结构。"""
    by_chip: dict[tuple[str, str], dict] = {}
    for it in items:
        width = it['width']
        for s in it['series']:
            codes = [b for b in range(width)
                     if b >= len(s['values']) or not _valid(s['values'][b])]
            if not codes:
                continue
            key = (s['source_id'], s['display'])
            rec = by_chip.get(key)
            if rec is None:
                rec = {'chip': s['display'], 'source_id': s['source_id'], 'items': [],
                       'missing_cells': 0, 'full_items': 0, 'partial_items': 0}
                by_chip[key] = rec
            full = len(codes) == width
            rec['items'].append({'name': it['name'], 'codes': codes, 'total': width, 'full': full})
            rec['missing_cells'] += len(codes)
            rec['full_items' if full else 'partial_items'] += 1
    return sorted(by_chip.values(), key=lambda r: (r['source_id'], r['chip']))


def item_consistency(sources: Sequence[dict], items: Sequence[dict]) -> dict:
    per_source = []
    for src in sources:
        present = {it['name'] for it in items for s in it['series']
                   if s.get('source_id') == src['id']}
        missing = [it['name'] for it in items if it['name'] not in present]
        per_source.append({'source_id': src['id'], 'name': src['name'],
                           'count': len(present), 'missing': missing})
    partial = []
    for it in items:
        sids = {s.get('source_id') for s in it['series']}
        if len(sids) < len(sources):
            partial.append({'name': it['name'], 'in_sources': sorted(x for x in sids if x)})
    return {
        'item_count': len(items),
        'inconsistent': any(p['missing'] for p in per_source),
        'per_source': per_source,
        'partial_items': partial,
    }
```

- [ ] **Step 4: 跑测试确认通过**

Run: `python manage.py test test.backend.test_weight_stats`
Expected: OK（全部用例）

- [ ] **Step 5: 提交到本地功能分支**

```bash
git add apps/weight/units.py apps/weight/stats.py test/backend/test_weight_stats.py
git commit -m "feat(weight): add units and stats module for workspace v2"
```

---

### Task 2: `signflip.py`（补码翻转两形态检测）

**Files:**
- Create: `apps/weight/signflip.py`
- Test: `test/backend/test_weight_signflip.py`

**Interfaces:**
- Produces: `detect_sign_flip(values: Sequence[float | None], min_points: int = 8) -> dict | None`
  （返回 `{'index': int, 'kind': 'sign-reset'|'slope-reversal', 'rising': bool, 'confidence': float}`），
  `is_reliable_flip(flip: dict | None) -> bool`（`confidence >= 0.5`）

- [ ] **Step 1: 写失败测试** `test/backend/test_weight_signflip.py`

```python
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings.unit')
import django  # noqa: E402
django.setup()
from django.test import SimpleTestCase  # noqa: E402

from apps.weight.signflip import detect_sign_flip, is_reliable_flip  # noqa: E402


class SignFlipTests(SimpleTestCase):
    def test_sign_reset_shape(self):
        # code 0..7 递增到 +0.0144，code 8 跳到 -0.0167 后继续递增（斜率不变、只换符号侧）
        vals = [0, 0.0021, 0.00417, 0.00625, 0.0081, 0.0102, 0.0123, 0.0144,
                -0.0167, -0.01463, -0.01258, -0.0105, -0.00863, -0.00655, -0.00448, -0.0024]
        flip = detect_sign_flip(vals)
        self.assertIsNotNone(flip)
        self.assertEqual((flip['kind'], flip['index'], flip['rising']),
                         ('sign-reset', 8, True))
        self.assertGreaterEqual(flip['confidence'], 0.5)

    def test_slope_reversal_shape(self):
        # code 0..31 线性上升到 +0.0273，code 32 跳回 ~0 后线性下降到 -0.0258
        vals = [(i - 0.5) * 0.0273 / 31 for i in range(32)]
        vals += [-((i + 0.5) * 0.0258 / 31) for i in range(32)]
        flip = detect_sign_flip(vals)
        self.assertIsNotNone(flip)
        self.assertEqual(flip['index'], 32)
        self.assertIn(flip['kind'], ('slope-reversal', 'sign-reset'))

    def test_same_sign_tent_is_slope_reversal(self):
        # 全程同为正、无符号跳变，只能命中形态①（覆盖率由评审补钉：上方夹具实际走 sign-reset 分支）
        vals = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8,
                0.7, 0.6, 0.5, 0.4, 0.3, 0.2, 0.1, 0.0]
        flip = detect_sign_flip(vals)
        self.assertIsNotNone(flip)
        self.assertEqual((flip['kind'], flip['index'], flip['rising']),
                         ('slope-reversal', 8, True))

    def test_short_or_all_missing_returns_none(self):
        self.assertIsNone(detect_sign_flip([0.0, 0.1, 0.2]))
        self.assertIsNone(detect_sign_flip([None] * 16))

    def test_missing_points_keep_original_index(self):
        vals = [None, None] + [0, 0.0021, 0.00417, 0.00625, 0.0081, 0.0102, 0.0123, 0.0144,
                               -0.0167, -0.01463, -0.01258, -0.0105, -0.00863, -0.00655,
                               -0.00448, -0.0024]
        flip = detect_sign_flip(vals)
        self.assertEqual(flip['index'], 10)

    def test_reliability_threshold(self):
        self.assertTrue(is_reliable_flip({'confidence': 0.5}))
        self.assertFalse(is_reliable_flip({'confidence': 0.49}))
        self.assertFalse(is_reliable_flip(None))
```

- [ ] **Step 2: 跑测试确认失败**

Run: `python manage.py test test.backend.test_weight_signflip`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现** `apps/weight/signflip.py`（逐行移植参考工程 `src/core/signflip.js`）

```python
# apps/weight/signflip.py
"""trim code 有符号补码翻转检测（移植参考工程 signflip.js）。"""
from __future__ import annotations

from typing import Sequence


def _sgn(v: float) -> int:
    return 1 if v > 0 else (-1 if v < 0 else 0)


def _avg(vals: Sequence[float]) -> float:
    return sum(vals) / len(vals) if vals else 0.0


def detect_sign_flip(values: Sequence[float | None], min_points: int = 8) -> dict | None:
    pts = [(i, v) for i, v in enumerate(values)
           if v is not None and isinstance(v, (int, float)) and v == v and abs(v) != float('inf')]
    if len(pts) < min_points:
        return None
    idx = [p[0] for p in pts]
    v = [float(p[1]) for p in pts]
    n = len(v)
    span = max((abs(x) for x in v), default=0.0) or 1.0

    # 形态②符号重置：跳变后符号翻转且两侧有足够落点
    steps = sorted(abs(v[i] - v[i - 1]) for i in range(1, n))
    med_step = steps[len(steps) // 2] if steps else 0.0
    jump_min = max(med_step * 4, span * 0.2)
    need = max(2, int(n * 0.08))
    best = None
    for i in range(1, n - 1):
        jump = abs(v[i] - v[i - 1])
        if jump < jump_min:
            continue
        ls = _avg(v[max(0, i - 4):i])
        rs = _avg(v[i:min(n, i + 4)])
        if not _sgn(ls) or not _sgn(rs) or _sgn(ls) == _sgn(rs):
            continue
        hit_l = sum(1 for k in range(max(0, i - need), i) if _sgn(v[k]) == _sgn(ls))
        hit_r = sum(1 for k in range(i, min(n, i + need))
                    if _sgn(v[k]) == _sgn(rs) or abs(v[k]) < span * 0.02)
        if hit_l < -(-need * 3 // 5) or hit_r < -(-need * 3 // 5):
            continue
        score = jump / span + (0.5 if abs(v[i]) < span * 0.35 else 0.0)
        if best is None or score > best[0]:
            best = (score, i)
    if best is not None:
        i = best[1]
        left_slope = v[i - 1] - v[max(0, i - 4)]
        return {
            'index': idx[i],
            'rising': left_slope >= 0,
            'confidence': min(1.0, 0.7 + best[0] * 0.2),
            'kind': 'sign-reset',
        }

    # 形态①斜率反转
    half = max(2, n // 2)
    up = down = 0
    for i in range(half - 1):
        d = v[i + 1] - v[i]
        if d > 0:
            up += 1
        elif d < 0:
            down += 1
    rising = up >= down
    tol = max(2, int(n * 0.04))
    flip_pos = -1
    for i in range(1, n - 1):
        cnt = 0
        end = min(n - 1, i + tol)
        for j in range(i, end):
            d = v[j + 1] - v[j]
            if (d < 0) if rising else (d > 0):
                cnt += 1
        if cnt >= tol:
            flip_pos = i
            break
    if flip_pos < 0 or flip_pos + 1 >= n:
        return None
    first = flip_pos + 1
    left, right = v[:first], v[first:]
    crosses = (min(left) < 0 < max(right)) or (max(left) > 0 > min(right))
    near_zero = abs(v[first]) / span < 0.35
    confidence = min(1.0, (0.6 if crosses else 0.25) + (0.3 if near_zero else 0.1))
    return {'index': idx[first], 'rising': rising, 'confidence': confidence,
            'kind': 'slope-reversal'}


def is_reliable_flip(flip: dict | None) -> bool:
    return bool(flip) and flip.get('confidence', 0) >= 0.5
```

注意：`hit_l < ceil(need*0.6)` 用 `-(-need * 3 // 5)` 表示 `ceil(need * 0.6)`；`crosses` 按参考工程两侧最小/最大与 0 的相对关系写（等价于符号翻转判定）。

- [ ] **Step 4: 跑测试确认通过**

Run: `python manage.py test test.backend.test_weight_signflip`
Expected: OK

- [ ] **Step 5: 提交**

```bash
git add apps/weight/signflip.py test/backend/test_weight_signflip.py
git commit -m "feat(weight): port sign-flip detection"
```

---

### Task 3: `source_model.py` + `parser.py` Trim Table 兼容升级

**Files:**
- Create: `apps/weight/source_model.py`
- Modify: `apps/weight/parser.py`
- Test: `test/backend/test_weight_parser.py`

**Interfaces:**
- Produces:
  - `SourceSeries(name, display, values, meta={})`、`SourceItem(name, width, unit='', flip_hint=None, series=[])`、`ParsedSource(kind, items, series_count, dut_count=None, filtered_values=0)`（`source_model.py`）
  - `parse_weight_text(text, *, filename_hint='') -> WeightDoc`（行为升级：NAN token、注释元数据、`_TrimWeight`/`TW_` 命名）
  - `WeightGroup` 新增字段 `unit: str = ''`、`flip_hint: int | None = None`
  - `trimtable_to_source(doc: WeightDoc, source_name: str = '') -> ParsedSource`

- [ ] **Step 1: 更新/新增失败测试**（在 `test/backend/test_weight_parser.py` 中）

删除被推翻的 `test_nan_and_inf_literals_are_rejected`，加入以下用例（保留 `test_overflowing_exponent_is_rejected_by_isfinite_not_by_shape` 与 `test_underscore_digit_separators_are_rejected` 不动）：

```python
from apps.weight.parser import parse_weight_text, trimtable_to_source  # 文件顶部补这一行

    def test_null_tokens_become_none(self):
        text = 'double A[6] = {1.0, NAN, NaN(0x1), null, NA, -inf};\n'
        doc = parse_weight_text(text)
        self.assertEqual(doc.groups[0].series[0].values,
                         (1.0, None, None, None, None, None))

    def test_comments_unit_original_name_flip_and_naming(self):
        text = (
            '// 单位=V  flip@8\n'
            'double VREF_2P56V_TrimWeight[4] = { 0.001,0.002,NAN,0.004 };\n'
            '// 单位=µA\n'
            'double TW_1234BG_1P23_TrimWeight[2] = { 0.01,0.02 };\n'
            '// 原名=Ibias_10uA（非合法 C 标识符，已改写）\n'
            'double Ibias_10uA_TrimWeight[2] = { -1.5,-2.5 };\n'
        )
        doc = parse_weight_text(text)
        self.assertEqual([g.name for g in doc.groups],
                         ['VREF_2P56V', '1234BG_1P23', 'Ibias_10uA'])
        g0, g1 = doc.groups[0], doc.groups[1]
        self.assertEqual((g0.unit, g0.flip_hint), ('V', 8))
        self.assertIsNone(g0.series[0].values[2])
        self.assertEqual((g1.unit, g1.flip_hint), ('µA', None))

    def test_trimtable_to_source_adapter(self):
        doc = parse_weight_text('double A_TrimWeight[2] = {1.0,2.0};\n')
        src = trimtable_to_source(doc, 'old.txt')
        self.assertEqual((src.kind, src.series_count), ('trimtable', 1))
        self.assertEqual([it.name for it in src.items], ['A'])
        self.assertEqual(src.items[0].series[0].values, [1.0, 2.0])
```

（其余存量用例必须原样通过——尤其 `test_200_body_is_payload_plus_filename` 的旧 `doc_to_payload` 键集合不变，本任务不改 `doc_to_payload`。）

- [ ] **Step 2: 跑测试确认失败**

Run: `python manage.py test test.backend.test_weight_parser`
Expected: FAIL（`ImportError: trimtable_to_source` / 新用例失败）

- [ ] **Step 3: 实现**

新建 `apps/weight/source_model.py`：

```python
# apps/weight/source_model.py
"""三种输入格式的统一中间产物（workspace.py 合并前的通用结构）。"""
from __future__ import annotations

from dataclasses import dataclass, field


@dataclass
class SourceSeries:
    name: str
    display: str
    values: list[float | None]
    decimals: int = 5
    meta: dict[str, str] = field(default_factory=dict)


@dataclass
class SourceItem:
    name: str
    width: int
    unit: str = ''
    flip_hint: int | None = None
    series: list[SourceSeries] = field(default_factory=list)


@dataclass
class ParsedSource:
    kind: str                      # 'trimtable' | 'datalog' | 'weight_table'
    items: list[SourceItem]
    series_count: int
    dut_count: int | None = None
    filtered_values: int = 0
```

修改 `apps/weight/parser.py`：

```python
# 顶部 import 区追加
from .source_model import ParsedSource, SourceItem, SourceSeries
from .units import suggest_unit

NULL_TOKEN_RE = re.compile(r'^(?:nan(?:\([^)]*\))?|null|na|[+-]?inf(?:inity)?)$', re.I)


def _leading_comment(text: str, index: int) -> str:
    lines = text[:index].splitlines()
    hit: list[str] = []
    for line in reversed(lines):
        s = line.strip()
        if not s:
            if hit:
                break
            continue
        if not s.startswith('//'):
            break
        hit.insert(0, re.sub(r'^//\s?', '', s))
    return ' '.join(hit)


def _item_name(ident: str, comment: str) -> str:
    m = re.search(r'原名\s*=\s*([^\s（(,，]+)', comment)
    if m:
        return m.group(1)
    s = re.sub(r'_TrimWeight$', '', ident, flags=re.I)
    if re.match(r'^TW_', s, flags=re.I):
        s = s[3:]
    return s or ident
```

`_parse_values` 的循环体改为（返回值类型 `tuple[list[float | None], int]`）：

```python
    for raw in body.split(','):
        token = raw.strip()
        if not token:
            continue                      # 容忍尾随逗号
        if NULL_TOKEN_RE.fullmatch(token):
            values.append(None)           # NAN/null/NA/inf → 缺失，绝不填 0
            continue
        if not NUMBER_RE.fullmatch(token):
            raise WeightError('weight_bad_number', line=line, token=token)
        v = float(token)
        if not math.isfinite(v):          # 1e999 这类溢出指数仍拒（lessons R4①）
            raise WeightError('weight_bad_number', line=line, token=token)
        values.append(v)
        decimals = max(decimals, _decimals_of(token))
```

`WeightGroup` 加两个默认字段：

```python
@dataclass(frozen=True)
class WeightGroup:
    index: int
    name: str
    first_row: int
    series: tuple[WeightSeries, ...]
    mean: WeightSeries
    unit: str = ''
    flip_hint: int | None = None
```

`parse_weight_text` 的收集循环改为：取 `comment = _leading_comment(text, m.start())`；`name = _item_name(m.group('name'), comment)`；
`flip_m = re.search(r'flip\s*@\s*(\d+)', comment, re.I)`；`unit_m = re.search(r'单位\s*=\s*([^\s　]+)', comment)`；
`unit = unit_m.group(1) if unit_m else suggest_unit(name)`；`flip_hint = int(flip_m.group(1)) if flip_m else None`。
按 `name` 分桶（同 Item 名合并，哪怕标识符不同）；构造 `WeightGroup(..., unit=unit, flip_hint=flip_hint)`
时取该桶第一个声明的元数据（`flip_hint` 取第一个非 None）。`doc_to_payload` 保持旧键集合不动。

文件尾追加适配器：

```python
def trimtable_to_source(doc: WeightDoc, source_name: str = '') -> ParsedSource:
    items = []
    for g in doc.groups:
        width = max((len(s.values) for s in g.series), default=0)
        items.append(SourceItem(
            name=g.name, width=width, unit=g.unit, flip_hint=g.flip_hint,
            series=[SourceSeries(name=s.name, display=s.name, values=list(s.values),
                                 decimals=s.decimals)
                    for s in g.series]))
    return ParsedSource(kind='trimtable', items=items,
                        series_count=sum(len(i.series) for i in items), dut_count=None)
```

- [ ] **Step 4: 跑测试确认通过**

Run: `python manage.py test test.backend.test_weight_parser test.backend.test_weight_api`
Expected: 两个套件全绿（旧端点不受影响）

- [ ] **Step 5: 提交**

```bash
git add apps/weight/source_model.py apps/weight/parser.py test/backend/test_weight_parser.py
git commit -m "feat(weight): accept NAN/comments and adapter to ParsedSource"
```

---

### Task 4: `datalog.py`（ATE datalog 发现与权重换算）

**Files:**
- Create: `apps/weight/datalog.py`
- Test: `test/backend/test_weight_datalog.py`

**Interfaces:**
- Produces:
  - `is_datalog(rows: list[list[str]]) -> bool`
  - `find_header_row(rows: list[list[str]]) -> int`（找不到返回 -1）
  - `discover_trim_groups(header: list[str]) -> list[DatalogGroup]`
    其中 `DatalogGroup(name, width, bits, cols: tuple[tuple[int, int], ...], base_col: int, naming: str)`
    `cols` 为 `(col_index, code)` 且按 code 升序；`naming ∈ {'bin','dec0','dec1'}`
  - `parse_datalog(rows: list[list[str]]) -> DatalogParsed`
    （`DatalogParsed(header_index, header, groups, data_rows, idx)`；失败抛
    `WeightError('weight_datalog_no_header')` / `WeightError('weight_no_trim_groups')`）
  - `datalog_to_source(parsed: DatalogParsed, source_index: int = 1) -> ParsedSource`

- [ ] **Step 1: 写失败测试** `test/backend/test_weight_datalog.py`

```python
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings.unit')
import django  # noqa: E402
django.setup()
from django.test import SimpleTestCase  # noqa: E402

from apps.weight.datalog import (  # noqa: E402
    datalog_to_source, discover_trim_groups, find_header_row, is_datalog, parse_datalog,
)
from apps.weight.parser import WeightError  # noqa: E402

MINI = [
    ['[GENERAL],'],
    ['Tester_Type,CTA8290DPlus,'],
    ['[PARAMINFO],'],
    ['BG0,0,0%,0,0%'],
    ['BG11,0,0%,0,0%'],
    ['[Data],,,,,,,'],
    ['Serial_No', 'Part_No', 'Dut_No', 'Site_No',
     'BG0', 'BG1', 'BG10', 'BG11', 'BG100', 'BG101', 'BG110', 'BG111',
     'OSC0', 'OSC1', 'R_Kelvin_VIN1'],
    ['Unit', 'Unit', 'Unit', 'Unit', 'V', 'V', 'V', 'V', 'V', 'V', 'V', 'V', 'V', 'V', 'V'],
    ['Min', 'Min', 'Min', 'Min', '0', '0', '0', '0', '0', '0', '0', '0', '0', '0', '0'],
    ['1', '1', '1', '2', '1.0', '1.1', '1.2', '1.3', '1.4', '1.5', '1.6', '1.7', '5.0', '5.2', '0.5'],
    ['2', '2', '2', '2', '2.0', '2.2', '2.4', '2.6', '2.8', '3.0', '3.2', '3.4', '6.0', '6.3', '0.6'],
]


def header_datalog(names):
    return [['[Data],'], ['Serial_No', 'Part_No', 'Dut_No', 'Site_No', *names],
            ['1', '1', '1', '2', *(['1.0'] * len(names))]]


class DetectionTests(SimpleTestCase):
    def test_is_datalog_and_header_row(self):
        self.assertTrue(is_datalog(MINI))
        self.assertFalse(is_datalog([['a', 'b'], ['1', '2']]))
        self.assertEqual(find_header_row(MINI), 6)

    def test_discover_binary_groups_excludes_plain_params(self):
        groups = discover_trim_groups(MINI[6])
        names = [g.name for g in groups]
        self.assertEqual(names, ['BG', 'OSC'])
        bg = groups[0]
        self.assertEqual((bg.width, bg.bits, bg.naming, bg.base_col), (8, 3, 'bin', 4))
        self.assertEqual([c for _, c in bg.cols], list(range(8)))
        self.assertNotIn('R_Kelvin_VIN', names)

    def test_decimal_zero_based_naming(self):
        groups = discover_trim_groups(['BG0', 'BG1', 'BG2', 'BG3'])
        self.assertEqual([(g.name, g.width, g.naming) for g in groups], [('BG', 4, 'dec0')])

    def test_one_based_naming_requires_trim_context(self):
        groups = discover_trim_groups(['BG1', 'BG2', 'BG3', 'BG4'])
        self.assertEqual([(g.name, g.width, g.naming) for g in groups], [('BG', 4, 'dec1')])
        self.assertEqual([c for _, c in groups[0].cols], [0, 1, 2, 3])
        self.assertEqual(discover_trim_groups(['PGND1', 'PGND2']), [])

    def test_binary_wins_when_tied(self):
        groups = discover_trim_groups(['BG0', 'BG1'])
        self.assertEqual(groups[0].naming, 'bin')


class ParseAndConvertTests(SimpleTestCase):
    def test_rows_skip_meta_lines(self):
        parsed = parse_datalog(MINI)
        self.assertEqual(len(parsed.data_rows), 2)
        self.assertEqual(parsed.idx['Site_No'], 3)

    def test_weights_subtract_row_base_and_bit0_is_zero(self):
        src = datalog_to_source(parse_datalog(MINI))
        bg = next(it for it in src.items if it.name == 'BG')
        first = bg.series[0].values
        second = bg.series[1].values
        self.assertEqual(first[0], 0)
        self.assertAlmostEqual(first[1], 0.1)
        self.assertAlmostEqual(first[3], 0.3)
        self.assertAlmostEqual(first[7], 0.7)
        self.assertAlmostEqual(second[1], 0.2)
        self.assertEqual([s.display for s in bg.series], ['S2-D1', 'S2-D2'])
        self.assertEqual((src.kind, src.dut_count, src.series_count), ('datalog', 2, 4))

    def test_missing_base_yields_none_not_zero(self):
        rows = [list(r) for r in MINI]
        rows[9][4] = ''
        src = datalog_to_source(parse_datalog(rows))
        bg = next(it for it in src.items if it.name == 'BG')
        self.assertIsNone(bg.series[0].values[1])
        self.assertGreater(src.filtered_values, 0)

    def test_invalid_threshold_and_empty_cell(self):
        rows = [list(r) for r in MINI]
        rows[9][5] = '3.4e38'
        rows[9][6] = ''
        src = datalog_to_source(parse_datalog(rows))
        bg = next(it for it in src.items if it.name == 'BG')
        self.assertIsNone(bg.series[0].values[1])
        self.assertIsNone(bg.series[0].values[2])

    def test_duplicate_dut_ids_are_deduped(self):
        rows = [list(r) for r in MINI]
        rows[10][3] = rows[9][3]
        rows[10][2] = rows[9][2]
        src = datalog_to_source(parse_datalog(rows))
        bg = next(it for it in src.items if it.name == 'BG')
        self.assertEqual([s.display for s in bg.series], ['S2-D1', 'S2-D1(2)'])

    def test_errors(self):
        with self.assertRaises(WeightError) as no_hdr:
            parse_datalog([['[Data],'], ['x', 'y']])
        self.assertEqual(no_hdr.exception.code, 'weight_datalog_no_header')
        with self.assertRaises(WeightError) as no_grp:
            parse_datalog([['[Data],'], ['Serial_No', 'Dut_No', 'Site_No']])
        self.assertEqual(no_grp.exception.code, 'weight_no_trim_groups')
```

- [ ] **Step 2: 跑测试确认失败**

Run: `python manage.py test test.backend.test_weight_datalog`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现** `apps/weight/datalog.py`

```python
# apps/weight/datalog.py
"""ATE datalog 解析与权重换算（移植参考工程 datalog.js，规则顺序即优先级）。"""
from __future__ import annotations

import math
import re
from dataclasses import dataclass

from .parser import LENGTH_LIMIT, WeightError
from .source_model import ParsedSource, SourceItem, SourceSeries
from .stats import INVALID_THRESHOLD
from .units import suggest_unit

HEADER_KEYS = ('Serial_No', 'Dut_No', 'Site_No')
META_ROW_RE = re.compile(r'^(Unit|Units|Min|Max|Typ|Type|Limit)$', re.I)
META_KEYS = ('Serial_No', 'Part_No', 'Dut_No', 'Site_No', 'Dut_Pass', 'SW_Bin', 'Test_Time')
_TRIM_PREFIX_RE = re.compile(r'^(BG|OSC|Ibias|Ivin|Izero|VTSNS|Vcs|Iocp|IMON)\b', re.I)
_SUFFIX_RE = re.compile(r'^(.*?)([0-9]+)$')


@dataclass(frozen=True)
class DatalogGroup:
    name: str
    width: int
    bits: int
    cols: tuple[tuple[int, int], ...]   # (col_index, code) 按 code 升序
    base_col: int
    naming: str                          # 'bin' | 'dec0' | 'dec1'


@dataclass(frozen=True)
class DatalogParsed:
    header_index: int
    header: tuple[str, ...]
    groups: tuple[DatalogGroup, ...]
    data_rows: tuple[tuple[int, tuple[str, ...]], ...]
    idx: dict[str, int]


def _cells(row) -> set[str]:
    return {str(h or '').strip() for h in row}


def is_datalog(rows) -> bool:
    if not isinstance(rows, list):
        return False
    seen_data = False
    for row in rows:
        if not row:
            continue
        first = str(row[0] or '').strip()
        if re.match(r'^\[Data\]', first, re.I):
            seen_data = True
            continue
        if seen_data and any(k in _cells(row) for k in HEADER_KEYS):
            return True
    return False


def find_header_row(rows) -> int:
    for i, row in enumerate(rows):
        cells = _cells(row or [])
        if 'Serial_No' in cells or {'Dut_No', 'Site_No'} <= cells:
            return i
    return -1


def _contiguous_from_zero(codes) -> bool:
    s = set(codes)
    return 0 in s and all(k in s for k in range(len(s)))


def _looks_like_trim(prefix: str, header) -> bool:
    if re.search(r'trim', prefix, re.I):
        return True
    if _TRIM_PREFIX_RE.match(prefix):
        return True
    pre = prefix.lower()
    for h in header:
        low = str(h or '').strip().lower()
        if low.startswith(pre) and re.match(r'^[\s_]*trim', low[len(pre):]):
            return True
    return False


def discover_trim_groups(header) -> list[DatalogGroup]:
    buckets: dict[str, list[dict]] = {}
    for col, raw in enumerate(header):
        name = str(raw or '').strip()
        m = _SUFFIX_RE.match(name)
        if not m:
            continue
        prefix = re.sub(r'[\s_]+$', '', m.group(1))
        if not prefix:
            continue
        suffix = m.group(2)
        buckets.setdefault(prefix, []).append({
            'col': col, 'suffix': suffix,
            'bin': int(suffix, 2) if re.fullmatch(r'[01]+', suffix) else -1,
            'dec': int(suffix, 10),
        })

    groups: list[DatalogGroup] = []
    for prefix, entries in buckets.items():
        cands = []
        bin_cols = [e for e in entries if e['bin'] >= 0]
        if (len(bin_cols) >= 2 and _contiguous_from_zero(e['bin'] for e in bin_cols)
                and (len(bin_cols) & (len(bin_cols) - 1)) == 0):
            cands.append((3, [(e['col'], e['bin']) for e in bin_cols], 'bin'))
        if len(entries) >= 2 and _contiguous_from_zero(e['dec'] for e in entries):
            cands.append((2, [(e['col'], e['dec']) for e in entries], 'dec0'))
        if (len(entries) >= 2 and _looks_like_trim(prefix, header)
                and _contiguous_from_zero(e['dec'] - 1 for e in entries)):
            cands.append((1, [(e['col'], e['dec'] - 1) for e in entries], 'dec1'))
        if not cands:
            continue
        cands.sort(key=lambda c: (-len(c[1]), -c[0]))
        _, pairs, naming = cands[0]
        by_code: dict[int, int] = {}
        for col, code in pairs:
            by_code.setdefault(code, col)
        cols = tuple(sorted(by_code.items(), key=lambda kv: kv[0]))  # (code, col)
        if len(cols) < 2:
            continue
        width = len(cols)
        bits = width.bit_length() - 1 if (width & (width - 1)) == 0 else math.ceil(math.log2(width))
        if width > LENGTH_LIMIT:
            raise WeightError('weight_too_large', which='length', limit=LENGTH_LIMIT, actual=width)
        ordered = tuple((col, code) for code, col in cols)
        groups.append(DatalogGroup(
            name=prefix, width=width, bits=bits, cols=ordered,
            base_col=by_code[0], naming=naming))
    groups.sort(key=lambda g: g.name.lower())
    return groups


def _find_data_rows(rows, header_index: int):
    out = []
    for r in range(header_index + 1, len(rows)):
        row = rows[r] or []
        if len(row) > 1 and META_ROW_RE.match(str(row[1] or '').strip()):
            continue
        if not re.fullmatch(r'\d+', str(row[0] if row else '').strip()):
            continue
        out.append((r, tuple(str(c) if c is not None else '' for c in row)))
    return tuple(out)


def _cell(row, col: int) -> float | None:
    raw = str(row[col] if col < len(row) else '').strip()
    if raw == '':
        return None
    try:
        v = float(raw)
    except ValueError:
        return None
    if not math.isfinite(v) or abs(v) >= INVALID_THRESHOLD:
        return None
    return v


def parse_datalog(rows) -> DatalogParsed:
    header_index = find_header_row(rows)
    if header_index < 0:
        raise WeightError('weight_datalog_no_header')
    header = tuple(str(h or '').strip() for h in (rows[header_index] or []))
    groups = discover_trim_groups(header)
    if not groups:
        raise WeightError('weight_no_trim_groups')
    idx = {key: (header.index(key) if key in header else -1) for key in META_KEYS}
    return DatalogParsed(header_index, header, tuple(groups),
                         _find_data_rows(rows, header_index), idx)


def _meta(row, idx, key: str) -> str:
    col = idx.get(key, -1)
    return str(row[col]).strip() if 0 <= col < len(row) else ''


def datalog_to_source(parsed: DatalogParsed, source_index: int = 1) -> ParsedSource:
    items = {g.name: SourceItem(name=g.name, width=g.width, unit=suggest_unit(g.name))
             for g in parsed.groups}
    filtered = 0
    for row_index, row in parsed.data_rows:
        for g in parsed.groups:
            item = items[g.name]
            base = _cell(row, g.base_col)
            values: list[float | None] = [None] * g.width
            for col, code in g.cols:
                v = _cell(row, col)
                if base is None or v is None:
                    filtered += 1
                    continue
                values[code] = v - base
            site, dut = _meta(row, parsed.idx, 'Site_No'), _meta(row, parsed.idx, 'Dut_No')
            chip = f'S{site or "?"}-D{dut or "?"}' if (site or dut) else f'R{row_index + 1}'
            uid = chip
            k = 2
            used = {s.name for s in item.series}
            while uid in used:
                uid = f'{chip}({k})'
                k += 1
            item.series.append(SourceSeries(name=uid, display=uid, values=values, meta={
                'site': site, 'dut': dut,
                'serial': _meta(row, parsed.idx, 'Serial_No'),
                'pass': _meta(row, parsed.idx, 'Dut_Pass'),
                'bin': _meta(row, parsed.idx, 'SW_Bin'),
                'test_time': _meta(row, parsed.idx, 'Test_Time'),
            }))
    item_list = [items[g.name] for g in parsed.groups]
    return ParsedSource(
        kind='datalog', items=item_list,
        series_count=sum(len(i.series) for i in item_list),
        dut_count=len(parsed.data_rows), filtered_values=filtered)
```

注意：`used` 在循环外提升为 `item` 上维护的集合可避免 O(n²)，但每项系列 ≤500，保持上面的写法即可（若需优化，在 `SourceItem` 局部加 `used: set`）。

- [ ] **Step 4: 跑测试确认通过**

Run: `python manage.py test test.backend.test_weight_datalog`
Expected: OK

- [ ] **Step 5: 提交**

```bash
git add apps/weight/datalog.py test/backend/test_weight_datalog.py
git commit -m "feat(weight): port ATE datalog parsing and weight conversion"
```

---

### Task 5: `weight_table.py`（权重表 CSV/XLSX 行解析）

**Files:**
- Create: `apps/weight/weight_table.py`
- Test: `test/backend/test_weight_table.py`

**Interfaces:**
- Produces:
  - `detect_layout(rows: list[list[str]]) -> dict`（键 `has_header/item_idx/chip_idx/code_cols`，`code_cols` 为 `(col, code)` 升序）
  - `parse_weight_rows(rows: list[list[str]], source_index: int = 1) -> ParsedSource`（无可用行抛 `WeightError('weight_unsupported_file')`）

- [ ] **Step 1: 写失败测试** `test/backend/test_weight_table.py`

```python
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings.unit')
import django  # noqa: E402
django.setup()
from django.test import SimpleTestCase  # noqa: E402

from apps.weight.parser import WeightError  # noqa: E402
from apps.weight.weight_table import detect_layout, parse_weight_rows  # noqa: E402


class DetectLayoutTests(SimpleTestCase):
    def test_header_layout(self):
        layout = detect_layout([['Pcs #', 'Item', 'Bit_0', 'Bit_1'], ['1', 'A', '0.1', '0.2']])
        self.assertEqual((layout['has_header'], layout['item_idx'], layout['chip_idx'],
                          layout['code_cols']), (True, 1, 0, [(2, 0), (3, 1)]))

    def test_no_header_layout(self):
        layout = detect_layout([['A', '0.1', '0.2']])
        self.assertEqual((layout['has_header'], layout['item_idx'], layout['code_cols']),
                         (False, 0, [(1, 0), (2, 1)]))

    def test_numeric_suffix_fallback_for_code_columns(self):
        layout = detect_layout([['Item', 'v0', 'v1'], ['A', '0.1', '0.2']])
        self.assertEqual(layout['code_cols'], [(1, 0), (2, 1)])


class ParseRowsTests(SimpleTestCase):
    def test_rows_merge_into_items_and_pad_width(self):
        rows = [['Pcs #', 'Item', 'Bit_0', 'Bit_1', 'Bit_2'],
                ['1', 'A', '0.1', '0.2', '0.3'],
                ['2', 'A', '0.4', '']]
        src = parse_weight_rows(rows, source_index=1)
        self.assertEqual(src.kind, 'weight_table')
        item = src.items[0]
        self.assertEqual((item.name, item.width), ('A', 3))
        self.assertEqual([s.name for s in item.series], ['1', '2'])
        self.assertEqual(item.series[1].values, [0.4, None, None])

    def test_no_header_rows(self):
        src = parse_weight_rows([['A', '0.1', '0.2'], ['B', '0.3', '0.4']])
        self.assertEqual([it.name for it in src.items], ['A', 'B'])
        self.assertEqual(src.series_count, 2)

    def test_invalid_value_keeps_width_and_counts_filtered(self):
        src = parse_weight_rows([['Item', 'Bit_0', 'Bit_1'], ['A', '0.1', '3.4e38']])
        self.assertEqual(src.items[0].width, 2)
        self.assertIsNone(src.items[0].series[0].values[1])
        self.assertEqual(src.filtered_values, 1)

    def test_numeric_item_names_are_skipped(self):
        src = parse_weight_rows([['Item', 'Bit_0'], ['123', '0.5'], ['A', '0.6']])
        self.assertEqual([it.name for it in src.items], ['A'])

    def test_default_chip_id_and_dedupe(self):
        src = parse_weight_rows([['Item', 'Bit_0'], ['A', '0.1'], ['A', '0.2']], source_index=2)
        self.assertEqual([s.name for s in src.items[0].series], ['F2#2', 'F2#3'])

    def test_unsupported_raises(self):
        with self.assertRaises(WeightError) as ctx:
            parse_weight_rows([['foo', 'bar']])
        self.assertEqual(ctx.exception.code, 'weight_unsupported_file')
```

- [ ] **Step 2: 跑测试确认失败**

Run: `python manage.py test test.backend.test_weight_table`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现** `apps/weight/weight_table.py`

```python
# apps/weight/weight_table.py
"""权重表（CSV/XLSX 行）布局探测与解析（移植参考工程 dataset.js detectLayout/addRows）。"""
from __future__ import annotations

import math
import re

from .parser import LENGTH_LIMIT, WeightError
from .source_model import ParsedSource, SourceItem, SourceSeries
from .stats import INVALID_THRESHOLD
from .units import suggest_unit

ITEM_COL_RE = re.compile(r'^\s*(item|name|名称|测试项|项目)\s*$', re.I)
CHIP_COL_RE = re.compile(
    r'^\s*(pcs\s*#?|pcs#|chip\s*#?|dut|device\s*#?|part|unit\s*#?|serial|sn|t#|t|no\.?|编号|序号|样片|器件)\s*$',
    re.I)
CODE_COL_RE = re.compile(r'^\s*bit[\s_]*(\d+)\s*$', re.I)
NUM_ITEM_RE = re.compile(r'^-?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$')


def detect_layout(rows: list[list[str]]) -> dict:
    if not rows:
        return {'has_header': False, 'item_idx': 0, 'chip_idx': -1, 'code_cols': []}
    header = [str(h if h is not None else '').strip() for h in rows[0]]
    item_idx = next((i for i, h in enumerate(header)
                     if ITEM_COL_RE.match(h) and not CODE_COL_RE.match(h)), -1)
    chip_idx = next((i for i, h in enumerate(header) if CHIP_COL_RE.match(h)), -1)
    code_cols = []
    for i, h in enumerate(header):
        m = CODE_COL_RE.match(h)
        if m:
            code_cols.append((i, int(m.group(1))))
    if item_idx >= 0 or code_cols or chip_idx >= 0:
        if not code_cols:
            for i, h in enumerate(header):
                if i in (item_idx, chip_idx):
                    continue
                m = re.search(r'(\d+)\s*$', h)
                code_cols.append((i, int(m.group(1)) if m else i))
        code_cols.sort(key=lambda c: c[1])
        return {'has_header': True, 'item_idx': item_idx, 'chip_idx': chip_idx,
                'code_cols': code_cols}
    ncols = max((len(r) for r in rows[:50]), default=0)
    return {'has_header': False, 'item_idx': 0, 'chip_idx': -1,
            'code_cols': [(c, c - 1) for c in range(1, ncols)]}


def parse_weight_rows(rows: list[list[str]], source_index: int = 1) -> ParsedSource:
    layout = detect_layout(rows)
    code_cols = layout['code_cols']
    if not code_cols:
        raise WeightError('weight_unsupported_file', reason='no_code_columns')
    item_idx, chip_idx = layout['item_idx'], layout['chip_idx']
    start = 1 if layout['has_header'] else 0
    items: dict[str, SourceItem] = {}
    filtered = 0
    for r in range(start, len(rows)):
        row = rows[r] or []
        raw_item = (str(row[item_idx]).strip()
                    if 0 <= item_idx < len(row) and row[item_idx] is not None else '')
        if not raw_item or NUM_ITEM_RE.match(raw_item):
            continue
        values: dict[int, float | None] = {}
        last_present = -1
        any_valid = False
        for col, code in code_cols:
            raw = (str(row[col]).strip()
                   if col < len(row) and row[col] is not None else '')
            if raw == '':
                continue
            last_present = max(last_present, code)
            try:
                v = float(raw)
            except ValueError:
                values[code] = None
                filtered += 1
                continue
            if not math.isfinite(v) or abs(v) >= INVALID_THRESHOLD:
                values[code] = None
                filtered += 1
                continue
            values[code] = v
            any_valid = True
        if not any_valid:
            continue
        width = last_present + 1
        if width <= 0:
            continue
        if width > LENGTH_LIMIT:
            raise WeightError('weight_too_large', which='length', limit=LENGTH_LIMIT, actual=width)
        arr: list[float | None] = [None] * width
        for code, v in values.items():
            if 0 <= code < width:
                arr[code] = v
        chip_id = (str(row[chip_idx]).strip()
                   if 0 <= chip_idx < len(row) and row[chip_idx] is not None else '')
        if not chip_id:
            chip_id = f'F{source_index}#{r + 1}'
        item = items.get(raw_item)
        if item is None:
            item = SourceItem(name=raw_item, width=width, unit=suggest_unit(raw_item))
            items[raw_item] = item
        if width > item.width:
            item.width = width
        uid = chip_id
        k = 2
        used = {s.name for s in item.series}
        while uid in used:
            uid = f'{chip_id}({k})'
            k += 1
        item.series.append(SourceSeries(name=uid, display=uid, values=arr))
    if not items:
        raise WeightError('weight_unsupported_file', reason='no_rows')
    item_list = list(items.values())
    for it in item_list:
        for s in it.series:
            if len(s.values) < it.width:
                s.values = s.values + [None] * (it.width - len(s.values))
    return ParsedSource(kind='weight_table', items=item_list,
                        series_count=sum(len(i.series) for i in item_list),
                        dut_count=None, filtered_values=filtered)
```

- [ ] **Step 4: 跑测试确认通过**

Run: `python manage.py test test.backend.test_weight_table`
Expected: OK

- [ ] **Step 5: 提交**

```bash
git add apps/weight/weight_table.py test/backend/test_weight_table.py
git commit -m "feat(weight): parse weight-table rows with layout detection"
```

---

### Task 6: `workspace.py`（格式识别、合并、组统计、离群、flip、质量、边界）

**Files:**
- Create: `apps/weight/workspace.py`
- Test: `test/backend/test_weight_workspace.py`

**Interfaces:**
- Produces（供 Task 7 视图与后续所有导出任务调用）：
  - `SourceRequest(id: str, filename: str, group: int)`（frozen dataclass）
  - 常量 `MAX_SOURCES=10`、`MAX_ITEMS=500`、`MAX_SERIES=20_000`、`MAX_VALUES=2_000_000`、
    `MAX_TEXT_BYTES=20*1024*1024`、`MAX_XLSX_BYTES=50*1024*1024`、`MAX_REQUEST_BYTES=64*1024*1024`
  - `decode_text(data: bytes) -> str`
  - `detect_and_parse(filename: str, data: bytes) -> ParsedSource`
  - `parse_workspace(requests: Sequence[SourceRequest], files: Sequence[bytes], *, exclude_outliers: bool = False) -> dict`
    返回 spec §3.3 的 WorkspaceDoc（`items[].flip_hint` 为附加字段，透传导入注释）

- [ ] **Step 1: 写失败测试** `test/backend/test_weight_workspace.py`

```python
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings.unit')
import django  # noqa: E402
django.setup()
from django.test import SimpleTestCase  # noqa: E402

from apps.weight.parser import WeightError  # noqa: E402
from apps.weight.workspace import (  # noqa: E402
    MAX_SOURCES, SourceRequest, decode_text, parse_workspace,
)

OLD = b'double BG_TrimWeight[2] = {0.1,0.2};\n'
NEW = b'double BG_TrimWeight[2] = {0.3,0.4};\n'
DATALOG = (
    '[Data],\n'
    'Serial_No,Part_No,Dut_No,Site_No,BG0,BG1,BG10,BG11,OSC0,OSC1\n'
    '1,1,1,2,1.0,1.1,1.3,1.5,5.0,5.2\n'
    '2,2,2,2,2.0,2.2,2.6,3.0,6.0,6.3\n'
).encode('utf-8')


class DecodeTests(SimpleTestCase):
    def test_utf8_then_gbk(self):
        self.assertEqual(decode_text('权重'.encode('utf-8')), '权重')
        self.assertEqual(decode_text('权重'.encode('gbk')), '权重')
        with self.assertRaises(WeightError) as ctx:
            decode_text(b'\xff\xff\xff\xff')
        self.assertEqual(ctx.exception.code, 'weight_bad_encoding')


class WorkspaceTests(SimpleTestCase):
    def test_two_sources_two_groups(self):
        reqs = [SourceRequest('s1', 'old.txt', 1), SourceRequest('s2', 'new.txt', 2)]
        doc = parse_workspace(reqs, [OLD, NEW])
        self.assertEqual([s['ok'] for s in doc['sources']], [True, True])
        self.assertEqual(doc['sources'][0]['kind'], 'trimtable')
        self.assertEqual(len(doc['sources'][0]['hash']), 64)
        item = doc['items'][0]
        self.assertEqual((item['name'], item['width']), ('BG', 2))
        self.assertEqual(item['combined']['stats']['mean'], [0.2, 0.3])
        self.assertEqual(item['groups']['1']['stats']['mean'], [0.1, 0.2])
        self.assertEqual(item['groups']['2']['stats']['mean'], [0.3, 0.4])
        self.assertEqual([s['group'] for s in item['series']], [1, 2])
        self.assertEqual(doc['code_max'], 1)

    def test_partial_failure_keeps_ok_source(self):
        reqs = [SourceRequest('s1', 'ok.txt', 1), SourceRequest('s2', 'bad.txt', 2)]
        doc = parse_workspace(reqs, [OLD, b'garbage'])
        self.assertEqual([s['ok'] for s in doc['sources']], [True, False])
        self.assertEqual(doc['sources'][1]['error']['code'], 'weight_unsupported_file')
        self.assertEqual(len(doc['items']), 1)
        self.assertTrue(doc['quality']['item_consistency']['inconsistent'])

    def test_all_fail_raises_first_error(self):
        with self.assertRaises(WeightError) as ctx:
            parse_workspace([SourceRequest('s1', 'bad.txt', 1)], [b'garbage'])
        self.assertEqual(ctx.exception.code, 'weight_unsupported_file')

    def test_datalog_source_end_to_end(self):
        doc = parse_workspace([SourceRequest('s1', 'd.csv', 1)], [DATALOG])
        self.assertEqual(doc['sources'][0]['kind'], 'datalog')
        self.assertEqual(doc['counters']['dut'], 2)
        bg = next(it for it in doc['items'] if it['name'] == 'BG')
        self.assertAlmostEqual(bg['combined']['stats']['mean'][1], 0.15)
        self.assertEqual(doc['quality']['item_consistency']['inconsistent'], False)

    def test_outlier_exclusion_toggle(self):
        lines = ['Item,Bit_0,Bit_1,Bit_2,Bit_3']
        for i in range(9):
            lines.append(f'C{i},' + ','.join(str(0.01 * (i + 1) + 0.001 * c) for c in range(4)))
        lines.append('C9,100,100,100,100')
        data = '\n'.join(lines).encode('utf-8')
        plain = parse_workspace([SourceRequest('s1', 't.csv', 1)], [data])
        self.assertEqual(plain['items'][0]['excluded_chips'], [])
        self.assertEqual(plain['items'][0]['combined']['stats']['n'][0], 10)
        cleaned = parse_workspace([SourceRequest('s1', 't.csv', 1)], [data],
                                  exclude_outliers=True)
        self.assertEqual(cleaned['items'][0]['excluded_chips'], ['C9'])
        self.assertEqual(cleaned['items'][0]['combined']['stats']['n'][0], 9)

    def test_flip_detected_on_mean(self):
        vals = [0, 0.0021, 0.00417, 0.00625, 0.0081, 0.0102, 0.0123, 0.0144,
                -0.0167, -0.01463, -0.01258, -0.0105, -0.00863, -0.00655, -0.00448, -0.0024]
        text = 'double BG[16] = {' + ','.join(str(v) for v in vals) + '};\n'
        doc = parse_workspace([SourceRequest('s1', 'x.txt', 1)], [text.encode('utf-8')])
        self.assertEqual(doc['items'][0]['combined']['flip']['index'], 8)

    def test_gbk_trimtable_decodes(self):
        data = 'double A[1] = {1.0};\n// 权重'.encode('gbk')
        doc = parse_workspace([SourceRequest('s1', 'gbk.txt', 1)], [data])
        self.assertEqual(doc['items'][0]['name'], 'A')

    def test_envelope_and_limit_errors(self):
        with self.assertRaises(WeightError) as mismatch:
            parse_workspace([SourceRequest('s1', 'a.txt', 1)], [])
        self.assertEqual(mismatch.exception.code, 'param_required')
        reqs = [SourceRequest(f's{i}', 'a.txt', 1) for i in range(MAX_SOURCES + 1)]
        files = [OLD] * (MAX_SOURCES + 1)
        with self.assertRaises(WeightError) as too_many:
            parse_workspace(reqs, files)
        self.assertEqual(too_many.exception.code, 'weight_workspace_too_large')
        self.assertEqual(too_many.exception.fields['which'], 'sources')
```

- [ ] **Step 2: 跑测试确认失败**

Run: `python manage.py test test.backend.test_weight_workspace`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现** `apps/weight/workspace.py`

```python
# apps/weight/workspace.py
"""工作区编排：字节→格式识别→解析→合并/组统计/flip/质量（spec §3、§5）。"""
from __future__ import annotations

import csv
import hashlib
import io
from dataclasses import dataclass
from typing import Sequence

from openpyxl import load_workbook

from .datalog import datalog_to_source, is_datalog, parse_datalog
from .parser import DECL_RE, WeightError, parse_weight_text, trimtable_to_source
from .signflip import detect_sign_flip, is_reliable_flip
from .source_model import ParsedSource
from .stats import compute_stats, exclude_outlier_chips, item_consistency, missing_patterns
from .units import suggest_unit
from .weight_table import parse_weight_rows

MAX_SOURCES = 10
MAX_ITEMS = 500
MAX_SERIES = 20_000
MAX_VALUES = 2_000_000
MAX_TEXT_BYTES = 20 * 1024 * 1024
MAX_XLSX_BYTES = 50 * 1024 * 1024
MAX_REQUEST_BYTES = 64 * 1024 * 1024


@dataclass(frozen=True)
class SourceRequest:
    id: str
    filename: str
    group: int


def decode_text(data: bytes) -> str:
    for enc in ('utf-8-sig', 'gbk'):
        try:
            return data.decode(enc)
        except UnicodeDecodeError:
            continue
    raise WeightError('weight_bad_encoding')


def _xlsx_rows(data: bytes) -> list[list[str]]:
    try:
        wb = load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    except Exception:
        raise WeightError('weight_unsupported_file', reason='xlsx')
    try:
        ws = wb.worksheets[0]
        return [[('' if c is None else str(c)) for c in row]
                for row in ws.iter_rows(values_only=True)]
    finally:
        wb.close()


def _csv_rows(text: str) -> list[list[str]]:
    return [list(r) for r in csv.reader(io.StringIO(text))]


def detect_and_parse(filename: str, data: bytes) -> ParsedSource:
    if filename.lower().endswith('.xlsx'):
        if len(data) > MAX_XLSX_BYTES:
            raise WeightError('weight_workspace_too_large', which='file_bytes',
                              limit=MAX_XLSX_BYTES, actual=len(data), filename=filename)
        rows = _xlsx_rows(data)
        if not any(any(str(c).strip() for c in row) for row in rows):
            raise WeightError('weight_unsupported_file', reason='empty_xlsx')
        if is_datalog(rows):
            return datalog_to_source(parse_datalog(rows))
        return parse_weight_rows(rows)
    if len(data) > MAX_TEXT_BYTES:
        raise WeightError('weight_workspace_too_large', which='file_bytes',
                          limit=MAX_TEXT_BYTES, actual=len(data), filename=filename)
    text = decode_text(data)
    if DECL_RE.search(text):
        return trimtable_to_source(parse_weight_text(text, filename_hint=filename), filename)
    rows = _csv_rows(text)
    if rows and is_datalog(rows):
        return datalog_to_source(parse_datalog(rows))
    return parse_weight_rows(rows)


def _scope_stats(series_values: list[list[float | None]], width: int) -> dict:
    st = compute_stats(series_values, width)
    flip = detect_sign_flip(st['mean'])
    return {'mean': st['mean'], 'stats': st,
            'flip': flip if is_reliable_flip(flip) else None}


def parse_workspace(requests: Sequence[SourceRequest], files: Sequence[bytes],
                    *, exclude_outliers: bool = False) -> dict:
    if len(requests) != len(files):
        raise WeightError('param_required', field='files')
    if not requests:
        raise WeightError('param_required', field='sources')
    if len(requests) > MAX_SOURCES:
        raise WeightError('weight_workspace_too_large', which='sources',
                          limit=MAX_SOURCES, actual=len(requests))
    if any(r.group not in (1, 2) for r in requests):
        raise WeightError('param_required', field='group')
    total_bytes = sum(len(b) for b in files)
    if total_bytes > MAX_REQUEST_BYTES:
        raise WeightError('weight_workspace_too_large', which='request_bytes',
                          limit=MAX_REQUEST_BYTES, actual=total_bytes)

    parsed_sources: list[tuple[SourceRequest, bytes, ParsedSource | None, dict | None]] = []
    for req, data in zip(requests, files):
        try:
            parsed = detect_and_parse(req.filename, data)
        except WeightError as exc:
            parsed_sources.append((req, data, None, {'code': exc.code, 'fields': exc.fields}))
            continue
        except Exception:
            parsed_sources.append((req, data, None, {
                'code': 'weight_unsupported_file', 'fields': {'filename': req.filename}}))
            continue
        parsed_sources.append((req, data, parsed, None))
    ok = [(req, data, parsed) for req, data, parsed, _err in parsed_sources if parsed is not None]
    if not ok:
        first = next(err for _, _, p, err in parsed_sources if err)
        raise WeightError(first['code'], **(first.get('fields') or {}))

    series_total = sum(p.series_count for _, _, p in ok)
    if series_total > MAX_SERIES:
        raise WeightError('weight_workspace_too_large', which='series',
                          limit=MAX_SERIES, actual=series_total)
    values_total = sum(len(s.values) for _, _, p in ok for it in p.items for s in it.series)
    if values_total > MAX_VALUES:
        raise WeightError('weight_workspace_too_large', which='values',
                          limit=MAX_VALUES, actual=values_total)

    merged: dict[str, dict] = {}
    order: list[str] = []
    for req, _data, parsed in ok:
        for src_item in parsed.items:
            rec = merged.get(src_item.name)
            if rec is None:
                rec = {'name': src_item.name, 'width': src_item.width,
                       'unit': src_item.unit or suggest_unit(src_item.name),
                       'flip_hint': src_item.flip_hint, 'series': []}
                merged[src_item.name] = rec
                order.append(src_item.name)
            else:
                rec['width'] = max(rec['width'], src_item.width)
                if not rec['unit'] and src_item.unit:
                    rec['unit'] = src_item.unit
                if rec['flip_hint'] is None and src_item.flip_hint is not None:
                    rec['flip_hint'] = src_item.flip_hint
            used = {s['name'] for s in rec['series']}
            for s in src_item.series:
                name, k = s.name, 2
                while name in used:
                    name = f'{s.name}({k})'
                    k += 1
                used.add(name)
                rec['series'].append({
                    'name': name, 'display': s.display, 'source_id': req.id,
                    'group': req.group, 'values': list(s.values),
                    'decimals': s.decimals})
    if len(order) > MAX_ITEMS:
        raise WeightError('weight_workspace_too_large', which='items',
                          limit=MAX_ITEMS, actual=len(order))

    items_out = []
    for name in order:
        rec = merged[name]
        width, all_series = rec['width'], rec['series']
        excluded: set[str] = set()
        if exclude_outliers and len(all_series) >= 5:
            excluded = exclude_outlier_chips(
                [(s['name'], s['values']) for s in all_series], width)

        def scope(group: int | None) -> dict:
            subset = [s['values'] for s in all_series
                      if (group is None or s['group'] == group) and s['name'] not in excluded]
            return _scope_stats(subset, width)

        items_out.append({
            'name': name, 'width': width, 'unit': rec['unit'],
            'flip_hint': rec['flip_hint'],
            'excluded_chips': sorted(excluded),
            'series': all_series,
            'combined': scope(None),
            'groups': {'1': scope(1), '2': scope(2)},
        })

    sources_out = []
    for req, data, parsed, error in parsed_sources:
        sources_out.append({
            'id': req.id, 'name': req.filename,
            'kind': parsed.kind if parsed else None,
            'group': req.group, 'ok': error is None,
            'hash': hashlib.sha256(data).hexdigest(),
            'error': error,
            'series_count': parsed.series_count if parsed else 0,
            'dut_count': parsed.dut_count if parsed else None,
            'items': [it.name for it in parsed.items] if parsed else [],
            'filtered_values': parsed.filtered_values if parsed else 0,
        })

    missing_cells = sum(
        1 for it in items_out for s in it['series']
        for b in range(it['width'])
        if b >= len(s['values']) or s['values'][b] is None)
    counters = {
        'items': len(items_out),
        'series': series_total,
        'dut': max((s['dut_count'] or 0 for s in sources_out if s['kind'] == 'datalog'),
                   default=0),
        'filtered_values': sum(s['filtered_values'] for s in sources_out),
        'missing_cells': missing_cells,
    }
    return {
        'sources': sources_out,
        'items': items_out,
        'code_max': max(max((it['width'] for it in items_out), default=1) - 1, 0),
        'counters': counters,
        'quality': {
            'item_consistency': item_consistency(
                [{'id': s['id'], 'name': s['name']} for s in sources_out if s['ok']],
                items_out),
            'missing_patterns': missing_patterns(items_out),
        },
    }
```

- [ ] **Step 4: 跑测试确认通过**

Run: `python manage.py test test.backend.test_weight_workspace`
Expected: OK

- [ ] **Step 5: 提交**

```bash
git add apps/weight/workspace.py test/backend/test_weight_workspace.py
git commit -m "feat(weight): add workspace orchestration and group stats"
```

---

### Task 7: workspace parse 端点（multipart 视图 + 路由 + 契约测试）

**Files:**
- Create: `apps/weight/views_workspace.py`
- Modify: `apps/weight/urls.py`
- Test: `test/backend/test_weight_workspace_api.py`

**Interfaces:**
- Consumes：Task 6 的 `SourceRequest` / `parse_workspace` / `MAX_SOURCES`；存量 `apps/common/errors.py::error_response`、`apps/personal/services.py::record_activity`
- Produces:
  - `POST /api/v1/weight/workspace/parse/`（multipart：`payload` JSON + `files` 多文件）
  - `views_workspace.py` 内的 `parse_envelope(request) -> (err | None, ctx | None)`、`weight_error_response(exc)`、`bad_input(**extra)`、`workspace_label(requests) -> str`，后续导出任务复用
  - `ctx = {'requests': list[SourceRequest], 'blobs': list[bytes], 'exclude_outliers': bool, 'payload': dict}`

- [ ] **Step 1: 写失败测试** `test/backend/test_weight_workspace_api.py`

```python
import io
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings.unit')
import django  # noqa: E402
django.setup()
from django.core.files.uploadedfile import SimpleUploadedFile  # noqa: E402
from django.db import connection  # noqa: E402
from django.test import TestCase  # noqa: E402
from django.test.utils import CaptureQueriesContext  # noqa: E402
from openpyxl import Workbook  # noqa: E402
from rest_framework.test import APIClient  # noqa: E402

from apps.accounts.models import User  # noqa: E402
from apps.datafiles.models import DataFile, ParseHistory  # noqa: E402
from apps.personal.models import FileActivity  # noqa: E402
from test.backend.media_probe import media_paths  # noqa: E402

URL = '/api/v1/weight/workspace/parse/'
OLD = b'double BG[2] = {0.1,0.2};\n'
NEW = b'double BG[2] = {0.3,0.4};\n'


def _file(name, data):
    return SimpleUploadedFile(name, data, content_type='application/octet-stream')


class WorkspaceParseApiTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(username='w-ws', password='x-pass-12345678')
        self.client = APIClient()
        self.client.force_authenticate(user=self.user)

    def _post(self, sources, files, options=None, raw_payload=None):
        payload = raw_payload if raw_payload is not None else {
            'sources': sources, 'options': options or {}}
        data = {'payload': json.dumps(payload) if not isinstance(payload, str) else payload,
                'files': files}
        return self.client.post(URL, data=data, format='multipart')

    def test_requires_auth(self):
        r = APIClient().post(URL, data={}, format='multipart')
        self.assertIn(r.status_code, (401, 403))

    def test_happy_path_two_groups(self):
        sources = [{'id': 's1', 'filename': 'old.txt', 'group': 1},
                   {'id': 's2', 'filename': 'new.txt', 'group': 2}]
        r = self._post(sources, [_file('old.txt', OLD), _file('new.txt', NEW)])
        self.assertEqual(r.status_code, 200)
        body = r.json()
        self.assertEqual([s['group'] for s in body['sources']], [1, 2])
        item = body['items'][0]
        self.assertEqual(item['combined']['stats']['mean'], [0.2, 0.3])
        self.assertEqual(item['groups']['1']['stats']['mean'], [0.1, 0.2])
        self.assertEqual(set(body), {'sources', 'items', 'code_max', 'counters', 'quality'})

    def test_partial_failure_returns_200_with_source_error(self):
        sources = [{'id': 's1', 'filename': 'ok.txt', 'group': 1},
                   {'id': 's2', 'filename': 'bad.bin', 'group': 2}]
        r = self._post(sources, [_file('ok.txt', OLD), _file('bad.bin', b'garbage')])
        self.assertEqual(r.status_code, 200)
        self.assertFalse(r.json()['sources'][1]['ok'])
        self.assertEqual(r.json()['sources'][1]['error']['code'], 'weight_unsupported_file')

    def test_all_fail_is_400_with_machine_code(self):
        r = self._post([{'id': 's1', 'filename': 'bad.bin', 'group': 1}],
                       [_file('bad.bin', b'garbage')])
        self.assertEqual(r.status_code, 400)
        self.assertEqual(r.json()['code'], 'weight_unsupported_file')

    def test_xlsx_weight_table_upload(self):
        wb = Workbook()
        ws = wb.active
        ws.append(['Pcs #', 'Item', 'Bit_0', 'Bit_1'])
        ws.append(['1', 'BG', '0.1', '0.2'])
        ws.append(['2', 'BG', '0.3', '0.4'])
        buf = io.BytesIO()
        wb.save(buf)
        r = self._post([{'id': 's1', 'filename': 'w.xlsx', 'group': 1}],
                       [_file('w.xlsx', buf.getvalue())])
        self.assertEqual(r.status_code, 200)
        body = r.json()
        self.assertEqual(body['sources'][0]['kind'], 'weight_table')
        self.assertEqual(len(body['items'][0]['series']), 2)

    def test_envelope_guards(self):
        cases = [
            {'payload': '', 'files': []},
            {'payload': '{oops', 'files': []},
            {'payload': json.dumps(['not', 'object']), 'files': []},
            {'payload': json.dumps({'sources': [], 'options': {}}), 'files': []},
            {'payload': json.dumps({'sources': [{'id': 's1', 'filename': 'a.txt', 'group': 1}]}),
             'files': []},
            {'payload': json.dumps({'sources': [{'id': 's1', 'filename': 'a.txt', 'group': 3}]}),
             'files': [_file('a.txt', OLD)]},
            {'payload': json.dumps({'sources': [
                {'id': 's1', 'filename': 'a.txt', 'group': 1},
                {'id': 's1', 'filename': 'b.txt', 'group': 1}]}),
             'files': [_file('a.txt', OLD), _file('b.txt', OLD)]},
            {'payload': json.dumps({'sources': [{'id': 's1', 'filename': 'a.txt', 'group': 1}],
                                    'options': {'exclude_outliers': 'false'}}),
             'files': [_file('a.txt', OLD)]},
        ]
        for data in cases:
            r = self.client.post(URL, data=data, format='multipart')
            self.assertEqual(r.status_code, 400, data)
            body = r.json()
            self.assertEqual(body['code'], 'param_required', data)
            self.assertIsNone(body['message'], data)
            self.assertIsNone(body['detail'], data)

    def test_too_many_sources(self):
        sources = [{'id': f's{i}', 'filename': f'{i}.txt', 'group': 1} for i in range(11)]
        files = [_file(f'{i}.txt', OLD) for i in range(11)]
        r = self._post(sources, files)
        self.assertEqual(r.status_code, 400)
        body = r.json()
        self.assertEqual(body['code'], 'weight_workspace_too_large')
        self.assertEqual(body['which'], 'sources')

    def test_success_touches_only_activity_table(self):
        before = (DataFile.objects.count(), ParseHistory.objects.count())
        with CaptureQueriesContext(connection) as captured:
            r = self._post([{'id': 's1', 'filename': 'a.txt', 'group': 1}],
                           [_file('a.txt', OLD)])
        self.assertEqual(r.status_code, 200)
        self.assertEqual((DataFile.objects.count(), ParseHistory.objects.count()), before)
        touched = set()
        for query in captured.captured_queries:
            verb = query['sql'].lstrip().split(' ', 1)[0].upper()
            if verb in ('SELECT', 'INSERT', 'UPDATE', 'DELETE'):
                touched.add(query['sql'].split('"')[1])
        self.assertEqual(touched, {'personal_fileactivity'})
        activity = FileActivity.objects.get()
        self.assertEqual((activity.action, activity.subject_type), ('weight', 'weight'))

    def test_error_paths_zero_sql_and_no_media_writes(self):
        before = media_paths()
        with self.assertNumQueries(0):
            r = self.client.post(URL, data={'payload': '{oops', 'files': []}, format='multipart')
        self.assertEqual(r.status_code, 400)
        r = self._post([{'id': 's1', 'filename': 'bad.bin', 'group': 1}],
                       [_file('bad.bin', b'garbage')])
        self.assertEqual(r.status_code, 400)
        self.assertEqual(media_paths(), before)

    def test_no_models_or_migrations(self):
        from pathlib import Path
        pkg = Path(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))) / 'apps' / 'weight'
        self.assertFalse((pkg / 'models.py').exists())
        self.assertFalse((pkg / 'migrations').exists())
```

- [ ] **Step 2: 跑测试确认失败**

Run: `python manage.py test test.backend.test_weight_workspace_api`
Expected: FAIL（404 / 导入失败）

- [ ] **Step 3: 实现**

`apps/weight/views_workspace.py`：

```python
# apps/weight/views_workspace.py
"""权重工作台 v2 端点（workspace 路由）。守卫口径与旧 views 同源：detail=None、extra 带 field。"""
from __future__ import annotations

import json

from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.common.errors import error_response
from apps.personal import services as personal_services

from .parser import WeightError
from .workspace import MAX_SOURCES, SourceRequest, parse_workspace

FILENAME_MAX = 120


def bad_input(**extra):
    return error_response('param_required', None, **extra)


def weight_error_response(exc: WeightError):
    return error_response(exc.code, exc.fields or None, **exc.fields)


def parse_envelope(request):
    data = request.data
    raw = data.get('payload') if hasattr(data, 'get') else None
    if not isinstance(raw, str) or not raw:
        return bad_input(field='payload'), None
    try:
        payload = json.loads(raw)
    except (ValueError, TypeError):
        return bad_input(field='payload'), None
    if not isinstance(payload, dict):
        return bad_input(field='payload'), None
    raw_sources = payload.get('sources')
    if not isinstance(raw_sources, list) or not raw_sources:
        return bad_input(field='sources'), None
    if len(raw_sources) > MAX_SOURCES:
        return error_response('weight_workspace_too_large', None, which='sources',
                              limit=MAX_SOURCES, actual=len(raw_sources)), None
    files = request.FILES.getlist('files') if hasattr(request, 'FILES') else []
    if len(raw_sources) != len(files):
        return bad_input(field='files'), None
    requests = []
    for entry in raw_sources:
        if not isinstance(entry, dict):
            return bad_input(field='sources'), None
        sid, filename, group = entry.get('id'), entry.get('filename'), entry.get('group')
        if not isinstance(sid, str) or not sid or len(sid) > 64:
            return bad_input(field='sources'), None
        if not isinstance(filename, str) or not filename:
            return bad_input(field='filename'), None
        if group not in (1, 2):
            return bad_input(field='group'), None
        requests.append(SourceRequest(id=sid, filename=filename[:FILENAME_MAX], group=group))
    if len({r.id for r in requests}) != len(requests):
        return bad_input(field='sources'), None
    options = payload.get('options') or {}
    if not isinstance(options, dict):
        return bad_input(field='options'), None
    exclude_outliers = options.get('exclude_outliers', False)
    if not isinstance(exclude_outliers, bool):
        return bad_input(field='exclude_outliers'), None
    blobs = [f.read() for f in files]
    return None, {
        'requests': requests, 'blobs': blobs, 'payload': payload,
        'exclude_outliers': exclude_outliers,
    }


def workspace_label(requests) -> str:
    names = [r.filename for r in requests]
    shown = names[0] if len(names) == 1 else f'{names[0]} 等 {len(names)} 份'
    return shown[:FILENAME_MAX]


class WeightWorkspaceParseView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        err, ctx = parse_envelope(request)
        if err is not None:
            return err
        try:
            doc = parse_workspace(ctx['requests'], ctx['blobs'],
                                  exclude_outliers=ctx['exclude_outliers'])
        except WeightError as exc:
            return weight_error_response(exc)
        label = workspace_label(ctx['requests'])
        personal_services.record_activity(
            request.user, 'weight', subject_type='weight',
            subject_key=f'weight:{label}', subject_name=label)
        return Response(doc)
```

`apps/weight/urls.py` 改为：

```python
from django.urls import path

from .views import WeightExportView, WeightParseView
from .views_workspace import WeightWorkspaceParseView

urlpatterns = [
    path('weight/parse/', WeightParseView.as_view(), name='weight-parse'),
    path('weight/export/', WeightExportView.as_view(), name='weight-export'),
    path('weight/workspace/parse/', WeightWorkspaceParseView.as_view(),
         name='weight-workspace-parse'),
]
```

- [ ] **Step 4: 跑测试 + 批次 1 收口验证**

Run:
```bash
python manage.py test test.backend.test_weight_parser test.backend.test_weight_api \
  test.backend.test_weight_stats test.backend.test_weight_signflip \
  test.backend.test_weight_datalog test.backend.test_weight_table \
  test.backend.test_weight_workspace test.backend.test_weight_workspace_api
cd frontend && npm run test:unit
```
Expected: 后端两批测试全绿；`npm run test:unit` 全绿（含 `lineLimit.spec.ts`，新 Python 文件均 ≤600 行）。

- [ ] **Step 5: 提交**

```bash
git add apps/weight/views_workspace.py apps/weight/urls.py test/backend/test_weight_workspace_api.py
git commit -m "feat(weight): add multipart workspace parse endpoint"
```

---

## 批次 2：前端数据层与工作台

### Task 8: `weightWorkspaceTypes.ts` + `weightChartOption.ts` 三态 option 构建器

**Files:**
- Create: `frontend/src/pages/weight/weightWorkspaceTypes.ts`
- Modify: `frontend/src/pages/weight/weightChartOption.ts`（追加 v2 构建器；旧 `buildWeightOption`/旧 DTO **暂留**，Task 11 删除）
- Test: `frontend/test/unit/weightChartOption.spec.ts`（末尾追加 v2 `describe` 块，旧块暂留）

**Interfaces:**
- Produces（`weightWorkspaceTypes.ts`）：spec §3.3 的全部 DTO
  （`WeightStatsDto` / `WeightFlipDto` / `WeightScopeDto` / `WeightItemSeriesDto` / `WeightItemDto` /
  `WeightSourceDto` / `WeightWorkspaceDocDto` / `WeightQualityDto` 等），以及纯辅助：
  - `groupLabel(names: {1: string; 2: string}, g: 1 | 2): string`
  - `itemScope(item, group: 1 | 2 | 'combined'): WeightScopeDto`
  - `itemCodeMax(item): number`
  - `seriesKey(series, index): string`（`${source_id}:${index}`）
  - `isCompareMode(doc): boolean`（两组都至少有一条系列）
  - `maxSeriesCount(doc): number`（所有 Item 的最大系列数）
  - `GROUP_COLORS` 不从 types 取——色板一律调用方传 `colors`
- Produces（`weightChartOption.ts`）：
  - `OverlaySeries { key; name; group; values }`
  - `ItemBuildOptions`（见下）
  - `buildItemOption(item: WeightItemDto, o: ItemBuildOptions): EChartsOption`
  - 保留 `formatWeightLabel` / `formatWeightCell` / `legendLabel` / `groupColor` / 常量

- [ ] **Step 1: 写失败测试**（追加到 `frontend/test/unit/weightChartOption.spec.ts` 文件末尾）

```ts
import { buildItemOption } from '../../src/pages/weight/weightChartOption'
import type { ItemBuildOptions, OverlaySeries } from '../../src/pages/weight/weightChartOption'
import { groupLabel, isCompareMode, itemCodeMax, maxSeriesCount, seriesKey }
  from '../../src/pages/weight/weightWorkspaceTypes'
import type { WeightItemDto, WeightWorkspaceDocDto } from '../../src/pages/weight/weightWorkspaceTypes'

function mkScope(mean: (number | null)[]) {
  const n = mean.map(() => 2)
  return {
    mean,
    stats: { n, mean, std: mean.map(() => 0.1), min: mean, max: mean, missing: mean.map(() => 0) },
    flip: null,
  }
}

function mkItem(overrides: Partial<WeightItemDto> = {}): WeightItemDto {
  const series: WeightItemDto['series'] = [
    { name: 'A_1', display: 'A_1', source_id: 's1', group: 1 as const, values: [0.1, 0.2, 0.3], decimals: 5 },
    { name: 'A_2', display: 'A_2', source_id: 's1', group: 1 as const, values: [0.11, 0.21, 0.31], decimals: 5 },
  ]
  return {
    name: 'A', width: 3, unit: '', flip_hint: null, excluded_chips: [],
    series,
    combined: mkScope([0.105, 0.205, 0.305]),
    groups: { '1': mkScope([0.105, 0.205, 0.305]), '2': mkScope([0.2, 0.3, 0.4]) },
    ...overrides,
  }
}

const ITEM_OPTS: ItemBuildOptions = {
  mode: 'single', showMean: true, showLegend: true, showRawLines: true,
  overlays: [], groupNames: { 1: '', 2: '' },
  colors: COLORS, meanColor: base.meanColor, textColor: base.textColor,
  axisLineColor: base.axisLineColor, titleText: 'A', itemColor: COLORS[0],
}

function flat(o: unknown): any { return o as any }

describe('buildItemOption v2', () => {
  it('single ≤4 keeps raw lines with slot dashes, mean labels, x max from width', () => {
    const item = mkItem()
    const opt = flat(buildItemOption(item, ITEM_OPTS))
    expect(opt.xAxis[0].max).toBe(2)
    const names = opt.series.map((s: any) => s.name)
    expect(names).toEqual(['A_1', 'A_2', 'A_Avg'])
    expect(opt.series[0].lineStyle.type).toBe('solid')
    expect(opt.series[1].lineStyle.type).toBe('dashed')
    const mean = opt.series[2]
    expect(mean.lineStyle.type).toBe(MEAN_DASH)
    expect(mean.label.show).toBe(true)
    expect(mean.data).toEqual([[0, 0.105], [1, 0.205], [2, 0.305]])
  })

  it('hidden slot keeps original line style (no re-slotting)', () => {
    const opt = flat(buildItemOption(mkItem(), { ...ITEM_OPTS, visibleSlots: [1] }))
    const names = opt.series.map((s: any) => s.name)
    expect(names).toEqual(['A_2', 'A_Avg'])
    expect(opt.series[0].lineStyle.type).toBe('dashed')
  })

  it('single >4 (showRawLines=false) draws only mean + overlays', () => {
    const overlays: OverlaySeries[] = [
      { key: 's1:0', name: 'S2-D1', group: 1, values: [0.1, 0.2, null] },
    ]
    const opt = flat(buildItemOption(mkItem(), {
      ...ITEM_OPTS, showRawLines: false, overlays,
    }))
    const names = opt.series.map((s: any) => s.name)
    expect(names).toEqual(['A_Avg', 'S2-D1'])
    expect(opt.series[1].showSymbol).toBe(false)
  })

  it('compare mode draws two group means, Δ tooltip and per-group flip markLine', () => {
    const item = mkItem({
      groups: {
        '1': { ...mkScope([0.1, 0.2, 0.3]),
               flip: { index: 2, kind: 'sign-reset', rising: true, confidence: 0.8 } },
        '2': mkScope([0.2, 0.3, 0.4]),
      },
    })
    const opt = flat(buildItemOption(item, {
      ...ITEM_OPTS, mode: 'compare', showRawLines: false,
      groupNames: { 1: '旧版', 2: '新版' },
    }))
    const names = opt.series.map((s: any) => s.name)
    expect(names).toEqual(['旧版 均值', '新版 均值'])
    expect(opt.series[0].lineStyle.color).toBe(COLORS[0])
    expect(opt.series[1].lineStyle.color).toBe(COLORS[1])
    expect(opt.series[0].markLine.data).toEqual([{ xAxis: 2 }])
    expect(opt.series[0].markLine.label.formatter).toBe('flip@2')
    expect(opt.tooltip.trigger).toBe('axis')
    const html: string = opt.tooltip.formatter([{ value: [1, 0.2] }])
    expect(html).toContain('Δ: 0.1')
  })

  it('legend switch toggles grid.bottom', () => {
    const shown = flat(buildItemOption(mkItem(), ITEM_OPTS))
    const hidden = flat(buildItemOption(mkItem(), { ...ITEM_OPTS, showLegend: false }))
    expect(shown.grid.bottom).toBe(40)
    expect(hidden.grid.bottom).toBe(16)
    expect(hidden.legend.show).toBe(false)
  })
})

describe('workspace types helpers', () => {
  it('groupLabel trims and falls back', () => {
    expect(groupLabel({ 1: '  旧版 ', 2: '  ' }, 1)).toBe('旧版')
    expect(groupLabel({ 1: '', 2: '' }, 2)).toBe('组2')
  })
  it('isCompareMode requires series in both groups', () => {
    const doc = { items: [mkItem()] } as unknown as WeightWorkspaceDocDto
    expect(isCompareMode(doc)).toBe(false)
    const both = { items: [mkItem({
      series: [
        { name: 'a', display: 'a', source_id: 's1', group: 1, values: [0], decimals: 5 },
        { name: 'b', display: 'b', source_id: 's2', group: 2, values: [0], decimals: 5 },
      ],
    })] } as unknown as WeightWorkspaceDocDto
    expect(isCompareMode(both)).toBe(true)
  })
  it('itemCodeMax and maxSeriesCount and seriesKey', () => {
    expect(itemCodeMax(mkItem({ width: 16 }))).toBe(15)
    const doc = { items: [mkItem()] } as unknown as WeightWorkspaceDocDto
    expect(maxSeriesCount(doc)).toBe(2)
    expect(seriesKey(mkItem().series[1], 1)).toBe('s1:1')
  })
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd frontend && npx vitest run test/unit/weightChartOption.spec.ts`
Expected: FAIL（导入 `buildItemOption` / `weightWorkspaceTypes` 不存在）

- [ ] **Step 3: 实现**

新建 `frontend/src/pages/weight/weightWorkspaceTypes.ts`：

```ts
/** Trim Weight 工作台 v2 的 DTO 与纯辅助（spec §3.3）。 */

export interface WeightStatsDto {
  n: number[]
  mean: (number | null)[]
  std: (number | null)[]
  min: (number | null)[]
  max: (number | null)[]
  missing: number[]
}

export interface WeightFlipDto {
  index: number
  kind: 'sign-reset' | 'slope-reversal'
  rising: boolean
  confidence: number
}

export interface WeightScopeDto {
  mean: (number | null)[]
  stats: WeightStatsDto
  flip: WeightFlipDto | null
}

export interface WeightItemSeriesDto {
  name: string
  display: string
  source_id: string
  group: 1 | 2
  values: (number | null)[]
  decimals: number
}

export interface WeightItemDto {
  name: string
  width: number
  unit: string
  flip_hint: number | null
  excluded_chips: string[]
  series: WeightItemSeriesDto[]
  combined: WeightScopeDto
  groups: Record<'1' | '2', WeightScopeDto>
}

export interface WeightSourceErrorDto {
  code: string
  fields?: Record<string, unknown>
}

export interface WeightSourceDto {
  id: string
  name: string
  kind: 'trimtable' | 'datalog' | 'weight_table' | null
  group: 1 | 2
  ok: boolean
  hash: string
  error: WeightSourceErrorDto | null
  series_count: number
  dut_count: number | null
  items: string[]
  filtered_values: number
}

export interface WeightCountersDto {
  items: number
  series: number
  dut: number
  filtered_values: number
  missing_cells: number
}

export interface WeightItemConsistencyDto {
  item_count: number
  inconsistent: boolean
  per_source: { source_id: string; name: string; count: number; missing: string[] }[]
  partial_items: { name: string; in_sources: string[] }[]
}

export interface WeightMissingPatternDto {
  chip: string
  source_id: string
  items: { name: string; codes: number[]; total: number; full: boolean }[]
  missing_cells: number
  full_items: number
  partial_items: number
}

export interface WeightQualityDto {
  item_consistency: WeightItemConsistencyDto
  missing_patterns: WeightMissingPatternDto[]
}

export interface WeightWorkspaceDocDto {
  sources: WeightSourceDto[]
  items: WeightItemDto[]
  code_max: number
  counters: WeightCountersDto
  quality: WeightQualityDto
}

export type GroupNames = { 1: string; 2: string }

export const OVERLAY_LIMIT = 4

export function groupLabel(names: GroupNames, g: 1 | 2): string {
  const v = (names[g] || '').trim()
  return v || `组${g}`
}

export function itemScope(item: WeightItemDto, group: 1 | 2 | 'combined'): WeightScopeDto {
  return group === 'combined' ? item.combined : item.groups[String(group) as '1' | '2']
}

export function itemCodeMax(item: WeightItemDto): number {
  return Math.max(item.width - 1, 0)
}

export function seriesKey(series: WeightItemSeriesDto, index: number): string {
  return `${series.source_id}:${index}`
}

export function isCompareMode(doc: WeightWorkspaceDocDto): boolean {
  const has1 = doc.items.some((it) => it.series.some((s) => s.group === 1))
  const has2 = doc.items.some((it) => it.series.some((s) => s.group === 2))
  return has1 && has2
}

export function maxSeriesCount(doc: WeightWorkspaceDocDto): number {
  return doc.items.reduce((m, it) => Math.max(m, it.series.length), 0)
}
```

`weightChartOption.ts` 文件尾追加（旧内容不动）：

```ts
import type {
  GroupNames, WeightFlipDto, WeightItemDto,
} from './weightWorkspaceTypes'

export interface OverlaySeries {
  key: string
  name: string
  group: 1 | 2
  values: (number | null)[]
}

export interface ItemBuildOptions {
  mode: 'single' | 'compare'
  showMean: boolean
  showLegend?: boolean
  visibleSlots?: number[]
  showRawLines: boolean
  overlays: OverlaySeries[]
  groupNames: GroupNames
  colors: string[]
  meanColor: string
  textColor: string
  axisLineColor: string
  splitLineColor?: string
  labelColor?: string
  titleText: string
  itemColor?: string
}

function flipMarkLine(flip: WeightFlipDto, color: string) {
  return {
    silent: true,
    symbol: 'none',
    lineStyle: { type: 'dashed', color },
    label: {
      show: true,
      formatter: `flip@${flip.index}`,
      position: 'insideEndTop',
      color,
      fontSize: chartFontSize.micro,
    },
    data: [{ xAxis: flip.index }],
  }
}

function overlaySeries(name: string, values: (number | null)[], color: string) {
  return {
    name,
    type: 'line',
    showSymbol: false,
    connectNulls: false,
    lineStyle: { type: 'solid', width: 1, color },
    itemStyle: { color },
    data: toPairs(values),
  }
}

export function buildItemOption(item: WeightItemDto, o: ItemBuildOptions): EChartsOption {
  const axisColor = o.axisLineColor
  const series: any[] = []

  if (o.mode === 'single') {
    const baseColor = o.itemColor ?? o.colors[0]
    if (o.showRawLines) {
      item.series
        .map((s, within) => ({ s, within }))
        .filter(({ within }) => o.visibleSlots === undefined || o.visibleSlots.includes(within))
        .forEach(({ s, within }) => {
          series.push(lineSeries(s.name, s.values, {
            type: DASH_BY_WITHIN_GROUP[within % DASH_BY_WITHIN_GROUP.length],
            width: LINE_WIDTH, color: baseColor,
          }))
        })
    }
    if (o.showMean) {
      series.push({
        ...lineSeries(`${item.name}_Avg`, item.combined.mean, {
          type: MEAN_DASH, width: MEAN_WIDTH, color: o.meanColor,
        }, { symbolSize: 0, labels: true, labelColor: o.labelColor ?? o.textColor }),
        ...(item.combined.flip ? { markLine: flipMarkLine(item.combined.flip, o.meanColor) } : {}),
      })
    }
    o.overlays.forEach((ov) => series.push(overlaySeries(ov.name, ov.values, baseColor)))
  } else {
    const g1 = groupLabel(o.groupNames, 1)
    const g2 = groupLabel(o.groupNames, 2)
    const scopes = [
      { name: `${g1} 均值`, scope: item.groups['1'], color: o.colors[0] },
      { name: `${g2} 均值`, scope: item.groups['2'], color: o.colors[1 % o.colors.length] },
    ]
    scopes.forEach(({ name, scope, color }) => {
      series.push({
        ...lineSeries(name, scope.mean, { type: 'solid', width: 1.75, color },
          { symbolSize: 3 }),
        ...(scope.flip ? { markLine: flipMarkLine(scope.flip, color) } : {}),
      })
    })
    o.overlays.forEach((ov) => {
      series.push(overlaySeries(ov.name, ov.values, o.colors[(ov.group - 1) % o.colors.length]))
    })
  }

  const axis = () => ({
    type: 'value' as const,
    axisLine: { lineStyle: { color: axisColor } },
    axisTick: { show: false },
    splitLine: { lineStyle: { color: o.splitLineColor ?? axisColor } },
    axisLabel: { color: o.textColor, fontSize: chartFontSize.micro },
  })
  const showLegend = o.showLegend !== false

  const tooltip = o.mode === 'single'
    ? {
        trigger: 'item' as const,
        formatter: (p: { seriesName?: string; value?: (number | null)[] }) =>
          `${p.seriesName ?? ''}<br/>code ${p.value?.[0] ?? '-'} · ${formatWeightLabel(p.value?.[1])}`,
      }
    : {
        trigger: 'axis' as const,
        formatter: (params: any) => {
          const first = Array.isArray(params) ? params[0] : params
          const code = first?.value?.[0]
          if (code == null) return ''
          const g1 = groupLabel(o.groupNames, 1)
          const g2 = groupLabel(o.groupNames, 2)
          const v1 = item.groups['1'].mean[code]
          const v2 = item.groups['2'].mean[code]
          const delta = v1 != null && v2 != null ? formatWeightLabel(v2 - v1) : '-'
          const lines = [`code ${code}`, `${g1}: ${formatWeightLabel(v1)}`,
            `${g2}: ${formatWeightLabel(v2)}`, `Δ: ${delta}`]
          for (const p of params) {
            if (p.seriesName === `${g1} 均值` || p.seriesName === `${g2} 均值`) continue
            lines.push(`${p.seriesName}: ${formatWeightLabel(p.value?.[1])}`)
          }
          return lines.join('<br/>')
        },
      }

  return {
    backgroundColor: 'transparent',
    animation: false,
    title: { show: false, text: o.titleText, textStyle: { color: o.textColor, fontSize: chartFontSize.dense } },
    legend: {
      show: showLegend,
      bottom: 0,
      type: 'scroll',
      textStyle: { color: o.textColor, fontSize: chartFontSize.micro },
      formatter: o.mode === 'single' ? (name: string) => legendLabel(name, item.name) : undefined,
      itemWidth: 24,
      itemHeight: 10,
    },
    tooltip,
    grid: { left: 8, right: 34, top: 20, bottom: showLegend ? 40 : 16, containLabel: true },
    xAxis: [{ ...axis(), min: 0, max: Math.max(item.width - 1, 0), splitLine: { show: false } }],
    yAxis: [{ ...axis(), scale: true, axisLine: { show: false } }],
    series,
  } as EChartsOption
}
```

注意：`import type { GroupNames… }` 放文件顶部与其他 import 合并（不要在文件中部写 import）。

- [ ] **Step 4: 跑测试确认通过**

Run: `cd frontend && npx vitest run test/unit/weightChartOption.spec.ts`
Expected: OK（旧 `describe` 块 + 新块全绿）

- [ ] **Step 5: 提交**

```bash
git add frontend/src/pages/weight/weightWorkspaceTypes.ts \
  frontend/src/pages/weight/weightChartOption.ts \
  frontend/test/unit/weightChartOption.spec.ts
git commit -m "feat(weight): add workspace v2 types and three-mode chart option builder"
```

---

### Task 9: API v2 + Pinia store v2 + `useWeightWorkspace` 编排 + 错误文案

**Files:**
- Modify: `frontend/src/api/weight.ts`
- Modify: `frontend/src/stores/weight.ts`
- Modify: `frontend/src/pages/weight/composables/weightErrorText.ts`
- Modify: `frontend/src/pages/weight/weightWorkspaceTypes.ts`（追加 `assignSourceId` / `toggleOverlay`）
- Create: `frontend/src/pages/weight/composables/useWeightWorkspace.ts`
- Test: `frontend/test/unit/weightWorkspace.spec.ts`

**Interfaces:**
- Produces：
  - `WorkspaceSourceInput { id: string; name: string; group: 1 | 2; file: File }`
  - `buildWorkspaceForm(sources, extra = {}) -> FormData`（payload = `{ sources: [{id,filename,group}], options: {exclude_outliers:false}, ...extra }`，`extra.options` 覆盖默认 options；`files` 按 sources 顺序追加）
  - `weightApi.workspaceParse(form)`、`exportXlsx / exportTrimTable / exportCsv / exportReport`（均 FormData、blob、`silent: true`、导出超时 `getExportTimeoutMs()`）
  - `assignSourceId(existing) -> string`（最小空闲 `sN`）、`toggleOverlay(list, key, limit=4) -> string[]`
  - `useWeightStore()`：`sources/doc/groupNames/excludeOutliers/visible/visibleBatches/visibleSlots/overlays/showMean/showLegend/errorText/busy` + `setDoc/addSources/removeSource/setSourceGroup/clear/resetView`
  - `useWeightWorkspace()`：`addFiles(files)`、`removeSource(id)`、`setSourceGroup(id, group)`、`toggleOutliers()`、`reparseNow()`、`exportXlsx()`、`exportTrimTable(allowMissing?, scope?) -> Promise<'ok'|'missing'|'error'>`、`exportCsv(kind)`
  - `weightErrorText.ts`：`MAX_TEXT_BYTES`、`MAX_XLSX_BYTES`、`describeSourceError(code, fields) -> string`、`describeWeightError(e)`、`extractErrorPayload(e)`、`describeExportError(e)`（删除 `TEXT_CHAR_LIMIT`）

- [ ] **Step 1: 写失败测试** `frontend/test/unit/weightWorkspace.spec.ts`

```ts
import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { buildWorkspaceForm } from '../../src/api/weight'
import { assignSourceId, toggleOverlay } from '../../src/pages/weight/weightWorkspaceTypes'
import { useWeightStore } from '../../src/stores/weight'
import { describeSourceError } from '../../src/pages/weight/composables/weightErrorText'
import type { WeightWorkspaceDocDto } from '../../src/pages/weight/weightWorkspaceTypes'

function mkFile(name = 'a.txt') {
  return new File(['double A[1] = {1.0};'], name, { type: 'text/plain' })
}

function mkDoc(): WeightWorkspaceDocDto {
  const scope = { mean: [0], stats: { n: [1], mean: [0], std: [null], min: [0], max: [0], missing: [0] }, flip: null }
  return {
    sources: [],
    items: [
      { name: 'A', width: 3, unit: '', flip_hint: null, excluded_chips: [], series: [
        { name: 'A', display: 'A', source_id: 's1', group: 1, values: [0], decimals: 5 },
        { name: 'B', display: 'B', source_id: 's1', group: 1, values: [0], decimals: 5 },
      ], combined: scope, groups: { '1': scope, '2': scope } },
      { name: 'C', width: 1, unit: '', flip_hint: null, excluded_chips: [], series: [], combined: scope, groups: { '1': scope, '2': scope } },
    ],
    code_max: 2,
    counters: { items: 2, series: 2, dut: 0, filtered_values: 0, missing_cells: 0 },
    quality: { item_consistency: { item_count: 2, inconsistent: false, per_source: [], partial_items: [] }, missing_patterns: [] },
  }
}

describe('buildWorkspaceForm', () => {
  it('serializes sources and appends files in order', () => {
    const form = buildWorkspaceForm(
      [{ id: 's1', name: 'a.txt', group: 1, file: mkFile('a.txt') },
       { id: 's2', name: 'b.csv', group: 2, file: mkFile('b.csv') }],
      { options: { exclude_outliers: true }, scope: 'all' },
    )
    const payload = JSON.parse(String(form.get('payload')))
    expect(payload.sources).toEqual([
      { id: 's1', filename: 'a.txt', group: 1 },
      { id: 's2', filename: 'b.csv', group: 2 },
    ])
    expect(payload.options).toEqual({ exclude_outliers: true })
    expect(payload.scope).toBe('all')
    expect(form.getAll('files')).toHaveLength(2)
  })
})

describe('workspace helpers', () => {
  it('assignSourceId finds the next free sN', () => {
    expect(assignSourceId([])).toBe('s1')
    expect(assignSourceId([{ id: 's1' }, { id: 's3' }])).toBe('s2')
  })
  it('toggleOverlay adds, removes and caps at limit', () => {
    expect(toggleOverlay([], 'a')).toEqual(['a'])
    expect(toggleOverlay(['a', 'b'], 'a')).toEqual(['b'])
    expect(toggleOverlay(['a', 'b', 'c', 'd'], 'e')).toEqual(['a', 'b', 'c', 'd'])
  })
  it('describeSourceError maps machine codes to Chinese', () => {
    expect(describeSourceError('weight_unsupported_file')).toContain('无法识别')
    expect(describeSourceError('weight_length_mismatch',
      { line: 3, name: 'A', declared: 2, actual: 1 })).toContain('第 3 行')
    expect(describeSourceError('weight_bad_encoding')).toContain('编码')
    expect(describeSourceError('weight_missing_values')).toContain('缺失')
  })
})

describe('weight store v2', () => {
  beforeEach(() => setActivePinia(createPinia()))
  it('assigns default groups 1/2 and mutates sources immutably', () => {
    const store = useWeightStore()
    store.addSources([mkFile('a.txt')])
    expect(store.sources.map((s) => s.group)).toEqual([1])
    store.addSources([mkFile('b.txt')])
    expect(store.sources.map((s) => s.group)).toEqual([1, 2])
    store.addSources([mkFile('c.txt')])
    expect(store.sources.map((s) => s.group)).toEqual([1, 2, 1])
    store.setSourceGroup(store.sources[0].id, 2)
    expect(store.sources[0].group).toBe(2)
    store.removeSource(store.sources[1].id)
    expect(store.sources).toHaveLength(2)
  })
  it('clear resets doc and names; removing the last source clears doc', () => {
    const store = useWeightStore()
    store.addSources([mkFile('a.txt')])
    store.setDoc(mkDoc())
    store.groupNames[1] = '旧版'
    store.removeSource(store.sources[0].id)
    expect(store.doc).toBeNull()
    store.addSources([mkFile('a.txt')])
    store.setDoc(mkDoc())
    store.clear()
    expect(store.sources).toEqual([])
    expect(store.groupNames).toEqual({ 1: '', 2: '' })
    expect(store.excludeOutliers).toBe(false)
  })
  it('setDoc resets view state but keeps sources', () => {
    const store = useWeightStore()
    store.addSources([mkFile('a.txt')])
    store.showMean = false
    store.overlays = { 0: ['s1:0'] }
    store.visibleBatches = [1]
    store.setDoc(mkDoc())
    expect(store.visible).toEqual([0, 1])
    expect(store.visibleSlots).toEqual([0, 1])
    expect(store.overlays).toEqual({})
    expect(store.showMean).toBe(true)
    expect(store.visibleBatches).toEqual([1, 2])
    expect(store.sources).toHaveLength(1)
  })
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd frontend && npx vitest run test/unit/weightWorkspace.spec.ts`
Expected: FAIL（导入失败）

- [ ] **Step 3: 实现**

`frontend/src/pages/weight/weightWorkspaceTypes.ts` 文件尾追加：

```ts
export function assignSourceId(existing: { id: string }[]): string {
  const used = new Set(existing.map((s) => s.id))
  let n = 1
  while (used.has(`s${n}`)) n++
  return `s${n}`
}

export function toggleOverlay(list: string[], key: string, limit = OVERLAY_LIMIT): string[] {
  if (list.includes(key)) return list.filter((k) => k !== key)
  if (list.length >= limit) return list
  return [...list, key]
}
```

重写 `frontend/src/api/weight.ts`：

```ts
import api from './index'
import { getExportTimeoutMs } from '../utils/exportTimeout'
import type { WeightWorkspaceDocDto } from '../pages/weight/weightWorkspaceTypes'

export interface WorkspaceSourceInput {
  id: string
  name: string
  group: 1 | 2
  file: File
}

export function buildWorkspaceForm(
  sources: WorkspaceSourceInput[],
  extra: Record<string, unknown> = {},
): FormData {
  const form = new FormData()
  const payload = {
    sources: sources.map((s) => ({ id: s.id, filename: s.name, group: s.group })),
    options: { exclude_outliers: false },
    ...extra,
  }
  form.append('payload', JSON.stringify(payload))
  for (const s of sources) form.append('files', s.file, s.name)
  return form
}

async function postBlob(url: string, form: FormData) {
  const timeout = await getExportTimeoutMs()
  return api.post(url, form, { responseType: 'blob', silent: true, timeout })
}

export const weightApi = {
  workspaceParse(form: FormData) {
    return api.post<WeightWorkspaceDocDto>('/weight/workspace/parse/', form)
  },
  exportXlsx(form: FormData) {
    return postBlob('/weight/workspace/export/xlsx/', form)
  },
  exportTrimTable(form: FormData) {
    return postBlob('/weight/workspace/export/trimtable/', form)
  },
  exportCsv(form: FormData) {
    return postBlob('/weight/workspace/export/csv/', form)
  },
  exportReport(form: FormData) {
    return postBlob('/weight/workspace/export/report/', form)
  },
}
```

重写 `frontend/src/pages/weight/composables/weightErrorText.ts`：

```ts
import type { AxiosError } from 'axios'

export const MAX_TEXT_BYTES = 20 * 1024 * 1024
export const MAX_XLSX_BYTES = 50 * 1024 * 1024

export interface ErrorPayload {
  code?: string
  message?: string | null
  detail?: any
  fields?: Record<string, unknown>
  line?: number
  name?: string
  declared?: number
  actual?: number
  token?: string
  which?: string
  limit?: number
}

export function describeSourceError(code: string, fields: Record<string, any> = {}): string {
  switch (code) {
    case 'no_declaration': return '文件里没有找到 double 权重声明'
    case 'weight_length_mismatch':
      return `第 ${fields.line} 行 ${fields.name}：声明长度 ${fields.declared}，实际数值 ${fields.actual}`
    case 'weight_bad_number':
      return `第 ${fields.line} 行有无法解析的数值「${fields.token}」`
    case 'weight_too_large':
      return `文件超出可处理范围（${fields.which ?? ''} 上限 ${fields.limit ?? ''}）`
    case 'weight_workspace_too_large':
      return `超出可处理范围（${fields.which ?? ''} 上限 ${fields.limit ?? ''}）`
    case 'weight_unsupported_file': return '无法识别的文件格式（支持 Trim Table / datalog / 权重表）'
    case 'weight_datalog_no_header': return 'datalog 缺少 [Data] 表头（Serial_No / Dut_No）'
    case 'weight_no_trim_groups': return 'datalog 表头里没有发现 Trim 组'
    case 'weight_bad_encoding': return '文件编码无法识别（仅支持 UTF-8 / GBK）'
    case 'weight_missing_values': return '存在缺失值，无法直接导出 Trim Table'
    case 'param_required': return '参数不完整，请重试'
    default: return code
  }
}

function fieldsOf(d: ErrorPayload): Record<string, any> {
  return {
    ...(d.fields && typeof d.fields === 'object' ? d.fields : {}),
    ...(d.detail && typeof d.detail === 'object' ? d.detail : {}),
    ...d,
  }
}

export function describeWeightError(e: unknown): string {
  const err = e as AxiosError<ErrorPayload>
  const d = err?.response?.data
  if (d && typeof d === 'object') {
    if (d.code) return describeSourceError(d.code, fieldsOf(d))
    if (typeof d.message === 'string' && d.message) return d.message
  }
  return err?.message ?? '权重文件处理失败'
}

export async function extractErrorPayload(e: unknown): Promise<ErrorPayload | null> {
  const err = e as { response?: { data?: unknown } }
  const data = err?.response?.data
  if (data instanceof Blob) {
    try { return JSON.parse(await data.text()) } catch { return null }
  }
  return data && typeof data === 'object' ? (data as ErrorPayload) : null
}

export async function describeExportError(e: unknown): Promise<string> {
  const payload = await extractErrorPayload(e)
  if (payload?.code) return describeSourceError(payload.code, fieldsOf(payload))
  return '导出失败，请稍后重试'
}
```

重写 `frontend/src/stores/weight.ts`：

```ts
import { defineStore } from 'pinia'
import { ref, shallowRef } from 'vue'
import type { WorkspaceSourceInput } from '../api/weight'
import { assignSourceId, maxSeriesCount } from '../pages/weight/weightWorkspaceTypes'
import type { GroupNames, WeightWorkspaceDocDto } from '../pages/weight/weightWorkspaceTypes'

/** 只活在本会话：刷新即丢（不落 localStorage）。 */
export const useWeightStore = defineStore('weight', () => {
  const sources = shallowRef<WorkspaceSourceInput[]>([])
  const doc = shallowRef<WeightWorkspaceDocDto | null>(null)
  const groupNames = ref<GroupNames>({ 1: '', 2: '' })
  const excludeOutliers = ref(false)
  const visible = ref<number[]>([])
  const visibleBatches = ref<number[]>([1, 2])
  const visibleSlots = ref<number[]>([])
  const overlays = ref<Record<number, string[]>>({})
  const showMean = ref(true)
  const showLegend = ref(true)
  const errorText = ref('')
  const busy = ref(false)

  function resetView() {
    const d = doc.value
    visible.value = d ? d.items.map((_, i) => i) : []
    visibleBatches.value = [1, 2]
    visibleSlots.value = d ? Array.from({ length: maxSeriesCount(d) }, (_, i) => i) : []
    overlays.value = {}
    showMean.value = true
    showLegend.value = true
  }

  function setDoc(next: WeightWorkspaceDocDto) {
    doc.value = next
    errorText.value = ''
    resetView()
  }

  function addSources(files: File[]) {
    const next = [...sources.value]
    for (const file of files) {
      const group: 1 | 2 = next.length === 1 && next[0].group === 1 ? 2 : 1
      next.push({ id: assignSourceId(next), name: file.name, group, file })
    }
    sources.value = next
  }

  function removeSource(id: string) {
    const next = sources.value.filter((s) => s.id !== id)
    sources.value = next
    if (!next.length) {
      doc.value = null
      errorText.value = ''
      resetView()
    }
  }

  function setSourceGroup(id: string, group: 1 | 2) {
    sources.value = sources.value.map((s) => (s.id === id ? { ...s, group } : s))
  }

  function clear() {
    sources.value = []
    doc.value = null
    groupNames.value = { 1: '', 2: '' }
    excludeOutliers.value = false
    errorText.value = ''
    resetView()
  }

  return {
    sources, doc, groupNames, excludeOutliers, visible, visibleBatches, visibleSlots,
    overlays, showMean, showLegend, errorText, busy,
    setDoc, addSources, removeSource, setSourceGroup, clear, resetView,
  }
})
```

新建 `frontend/src/pages/weight/composables/useWeightWorkspace.ts`：

```ts
import { useEChartsTheme } from '../../../utils/echarts-theme'
import { downloadBlob, extractFilenameFromContentDisposition } from '../../../utils/download'
import { buildWorkspaceForm, weightApi } from '../../../api/weight'
import { useWeightStore } from '../../../stores/weight'
import {
  MAX_TEXT_BYTES, MAX_XLSX_BYTES, describeExportError, describeWeightError,
  extractErrorPayload,
} from './weightErrorText'

export function useWeightWorkspace() {
  const store = useWeightStore()
  const { colors } = useEChartsTheme()
  let timer: ReturnType<typeof setTimeout> | null = null

  function baseExtras() {
    return { options: { exclude_outliers: store.excludeOutliers } }
  }

  async function reparseNow() {
    if (!store.sources.length) { store.clear(); return }
    store.busy = true
    store.errorText = ''
    try {
      const form = buildWorkspaceForm(store.sources, baseExtras())
      const r = await weightApi.workspaceParse(form)
      store.setDoc(r.data)
    } catch (e) {
      store.errorText = describeWeightError(e)
    } finally {
      store.busy = false
    }
  }

  function scheduleReparse() {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => { timer = null; void reparseNow() }, 300)
  }

  function filterOversize(files: File[]): { ok: File[]; note: string } {
    const ok: File[] = []
    const notes: string[] = []
    for (const f of files) {
      const limit = f.name.toLowerCase().endsWith('.xlsx') ? MAX_XLSX_BYTES : MAX_TEXT_BYTES
      if (f.size > limit) {
        notes.push(`${f.name} 超出大小上限（${Math.round(limit / 1024 / 1024)}MB）`)
        continue
      }
      ok.push(f)
    }
    return { ok, note: notes.join('；') }
  }

  async function addFiles(files: File[]) {
    const { ok: accepted, note } = filterOversize(files)
    if (!accepted.length) { if (note) store.errorText = note; return }
    store.addSources(accepted)
    await reparseNow()
    // 混合拖入时 reparseNow 会清 errorText：解析没有新错误则保留超限提示（评审补丁）
    if (note && !store.errorText) store.errorText = note
  }

  async function removeSource(id: string) {
    store.removeSource(id)
    if (store.sources.length) await reparseNow()
  }

  function setSourceGroup(id: string, group: 1 | 2) {
    store.setSourceGroup(id, group)
    scheduleReparse()
  }

  async function toggleOutliers() {
    store.excludeOutliers = !store.excludeOutliers
    await reparseNow()
  }

  async function saveBlob(r: any, fallback: string) {
    const name = extractFilenameFromContentDisposition(r.headers?.['content-disposition']) ?? fallback
    downloadBlob(r.data as Blob, name)
  }

  async function exportXlsx() {
    if (!store.doc) return
    store.busy = true
    try {
      const form = buildWorkspaceForm(store.sources, {
        ...baseExtras(),
        group_names: store.groupNames,
        visible_items: store.visible,
        visible_batches: store.visibleBatches,
        show_mean: store.showMean,
        palette: colors.value.seriesColors,
        mean_color: colors.value.textColor,
      })
      await saveBlob(await weightApi.exportXlsx(form), 'weight-plot.xlsx')
    } catch (e) {
      store.errorText = await describeExportError(e)
    } finally {
      store.busy = false
    }
  }

  async function exportTrimTable(
    allowMissing = false, scope: 'all' | 1 | 2 = 'all',
  ): Promise<'ok' | 'missing' | 'error'> {
    store.busy = true
    try {
      const form = buildWorkspaceForm(store.sources, {
        ...baseExtras(), group_names: store.groupNames, scope, allow_missing: allowMissing,
      })
      await saveBlob(await weightApi.exportTrimTable(form), 'trim-table.txt')
      return 'ok'
    } catch (e) {
      const payload = await extractErrorPayload(e)
      if (payload?.code === 'weight_missing_values' && !allowMissing) return 'missing'
      store.errorText = await describeExportError(e)
      return 'error'
    } finally {
      store.busy = false
    }
  }

  async function exportCsv(kind: 'compare' | 'datalog_weight') {
    if (!store.doc) return
    store.busy = true
    try {
      const form = buildWorkspaceForm(store.sources, { ...baseExtras(), group_names: store.groupNames, kind })
      await saveBlob(await weightApi.exportCsv(form), `${kind}.csv`)
    } catch (e) {
      store.errorText = await describeExportError(e)
    } finally {
      store.busy = false
    }
  }

  return {
    store, reparseNow, scheduleReparse, addFiles, removeSource, setSourceGroup,
    toggleOutliers, exportXlsx, exportTrimTable, exportCsv,
  }
}
```

注意：旧 `useWeightPlot.ts` 在本任务暂留（页面 Task 10 切换后删除）；`weightErrorText.spec.ts` 旧断言必须仍绿（旧文案逐字保留），若有断言依赖 `TEXT_CHAR_LIMIT` 则以 `MAX_TEXT_BYTES` 更新该用例。

- [ ] **Step 4: 跑测试确认通过**

Run: `cd frontend && npx vitest run test/unit/weightWorkspace.spec.ts test/unit/weightErrorText.spec.ts`
Expected: OK

- [ ] **Step 5: 提交**

```bash
git add frontend/src/api/weight.ts frontend/src/stores/weight.ts \
  frontend/src/pages/weight/composables/weightErrorText.ts \
  frontend/src/pages/weight/composables/useWeightWorkspace.ts \
  frontend/src/pages/weight/weightWorkspaceTypes.ts \
  frontend/test/unit/weightWorkspace.spec.ts
git commit -m "feat(weight): workspace v2 api, store and orchestration composable"
```

---

### Task 10: 工作台 UI 主体（文件清单、组别、图表三态、下钻、明细表、两页签页）

**Files:**
- Create: `frontend/src/pages/weight/components/WeightSourceList.vue`、`WeightDrilldownPicker.vue`
- Modify: `frontend/src/pages/weight/components/WeightWorkspaceCard.vue`、`WeightFilterChips.vue`、
  `WeightChartPanel.vue`、`WeightTableView.vue`、`WeightSeriesTable.vue`、`WeightEmptyState.vue`、
  `frontend/src/pages/weight/WeightPlotPage.vue`、`frontend/src/pages/weight/weightChartOption.ts`
  （删除旧 `buildWeightOption`/旧 DTO 区块，追加 `overlayFromKeys`）、`frontend/src/stores/weight.ts`
  （追加 `tableItemIndex`）
- Delete: `frontend/src/pages/weight/composables/useWeightPlot.ts`
- Test: `frontend/test/unit/weightChartOption.spec.ts`（删除旧 `describe` 块，仅保留 Task 8 新增块）

**Interfaces:**
- `WeightSourceList.vue` props `{ sources: WorkspaceSourceInput[]; docSources: WeightSourceDto[]; busy: boolean }`，
  emits `remove(id)` / `set-group(id, 1|2)`；`data-testid="weight-source-list"`，每行 `.weight-source`
  带 `:data-source-id`；组别按钮 `.source-group-btn`（选中 `.is-checked` + `aria-pressed`）
- `WeightWorkspaceCard.vue` 事件：`pick` / `remove` / `set-group` / `update:group-names` / `toggle-mean` /
  `toggle-legend` / `export-xlsx`；保留 `data-testid="weight-legend-switch"`、`weight-mean-switch`，
  新增 `weight-pick`、`weight-group1-name`、`weight-group2-name`、`weight-export-xlsx`
- `WeightChartPanel.vue` props：`item/itemIndex/mode/showMean/showLegend/visibleSlots/overlays/overlayKeys/groupNames`；
  卡片 `data-testid="weight-chart"`、`:data-group="item.name"`、`:data-legend`、`:data-series="${drawn}/${total}"`、
  `:data-mode="mode"`；flip 徽标 `.flip-badge`；下钻器 `data-testid="weight-drilldown"`
- `WeightDrilldownPicker.vue` props `{ item; selected: string[] }`，emit `update:selected`；
  搜索框 `.drill-search`，候选 `.drill-item`（label + checkbox，满 4 且未选中时 disabled）
- `WeightTableView.vue` / `WeightSeriesTable.vue` props：`{ doc; showMean; colors; mode; groupNames; visibleBatches }`；
  表包裹 `data-testid="weight-rows"` 保留；Item 选择器 `data-testid="weight-table-item"`；
  行结构：单组 = 可见系列 +（`showMean` 时 1 条 combined 均值行）；双组 = 可见系列 + 每可见组 1 条组均值行
- `weightChartOption.ts` 新增 `overlayFromKeys(item: WeightItemDto, keys: string[]): OverlaySeries[]`
  （键 `${source_id}:${seriesIndex}`，找不到跳过）
- `WeightPlotPage.vue`：`view` 页签 `'chart' | 'table'`（批 3 扩到四页签）；`modal = isCompareMode(doc) ? 'compare' : 'single'`；
  `showRawLines = mode === 'single' && item.series.length <= 4`；`effectiveShowMean = showRawLines ? showMean : true`

- [ ] **Step 1: 删除旧构建器并加 `overlayFromKeys`（附失败测试）**

在 `frontend/test/unit/weightChartOption.spec.ts` 的新 `describe` 里加一条：

```ts
it('overlayFromKeys resolves by source_id and series index', async () => {
  const { overlayFromKeys } = await import('../../src/pages/weight/weightChartOption')
  const item = mkItem()
  const out = overlayFromKeys(item, ['s1:1', 'missing:0'])
  expect(out.map((o) => o.name)).toEqual(['A_2'])
  expect(out[0].values).toEqual([0.11, 0.21, 0.31])
})
```

先在 `weightChartOption.ts` 追加实现（旧区块 `buildWeightOption` / `WeightSeriesDto` / `WeightGroupDto` /
`WeightDocDto` / `groupCodeMax` / `slotCount` 及旧 `describe` 块一并删除；`legendLabel`/`formatWeight*`/
`groupColor`/常量**以及被 `buildItemOption` 复用的私有助手 `toPairs`、`lineSeries`** 保留）：

```ts
export function overlayFromKeys(item: WeightItemDto, keys: string[]): OverlaySeries[] {
  const out: OverlaySeries[] = []
  for (const key of keys) {
    const idx = Number(key.split(':')[1])
    const s = item.series[idx]
    if (!s) continue
    out.push({ key, name: s.display, group: s.group, values: s.values })
  }
  return out
}
```

（`import type { WeightItemDto, GroupNames } from './weightWorkspaceTypes'` 合并进文件顶部 import；
`OverlaySeries` 定义留在此文件并从 `weightWorkspaceTypes` 不重复定义。）

- [ ] **Step 2: 实现文件清单组件** `WeightSourceList.vue`

```vue
<script setup lang="ts">
import { describeSourceError } from '../composables/weightErrorText'
import type { WeightSourceDto } from '../weightWorkspaceTypes'
import type { WorkspaceSourceInput } from '../../../api/weight'

const props = defineProps<{
  sources: WorkspaceSourceInput[]
  docSources: WeightSourceDto[]
  busy: boolean
}>()
const emit = defineEmits<{
  (e: 'remove', id: string): void
  (e: 'set-group', id: string, group: 1 | 2): void
}>()

const KIND_LABEL: Record<string, string> = {
  trimtable: 'Trim Table', datalog: 'datalog', weight_table: '权重表',
}
function metaOf(src: WorkspaceSourceInput): WeightSourceDto | undefined {
  return props.docSources.find((d) => d.id === src.id)
}
function statusText(src: WorkspaceSourceInput): string {
  const d = metaOf(src)
  if (!d) return props.busy ? '解析中…' : ''
  if (!d.ok) return d.error ? describeSourceError(d.error.code, d.error.fields ?? {}) : '解析失败'
  const dut = d.dut_count != null ? ` · ${d.dut_count} DUT` : ''
  return `${d.items.length} 项 · ${d.series_count} 系列${dut}`
}
</script>

<template>
  <ul class="weight-source-list" data-testid="weight-source-list">
    <li v-for="src in sources" :key="src.id" class="weight-source" :data-source-id="src.id"
        :class="{ 'is-error': metaOf(src) && !metaOf(src)!.ok }">
      <span class="source-kind">{{ KIND_LABEL[metaOf(src)?.kind ?? ''] ?? '…' }}</span>
      <span class="source-name" :title="src.name">{{ src.name }}</span>
      <span class="source-status">{{ statusText(src) }}</span>
      <span class="source-groups">
        <button v-for="g in ([1, 2] as const)" :key="g" type="button"
                class="source-group-btn" :class="{ 'is-checked': src.group === g }"
                :aria-pressed="src.group === g"
                @click="emit('set-group', src.id, g)">组{{ g }}</button>
      </span>
      <button type="button" class="source-remove" :aria-label="`移除 ${src.name}`"
              @click="emit('remove', src.id)">×</button>
    </li>
  </ul>
</template>
```

`<style scoped>` 用既有 token（`--card/--border/--text-2/--brand/--p-fs-micro`）排横向行；
`.is-error .source-status { color: var(--danger, #b91c1c); }`（若仓内语义色 token 不同，按既有页面取）。

- [ ] **Step 3: 改造 `WeightWorkspaceCard.vue` / `WeightEmptyState.vue`**

- `WeightWorkspaceCard.vue` 保留现有卡壳与样式骨架，去掉 `filename/group-count/series-count/code-max/groups/visible/slot-total/visible-slots/colors` 这些旧 props，改为：
  - props：`{ sources; docSources; doc: WeightWorkspaceDocDto; groupNames: GroupNames; showMean; showLegend; busy }`
  - 顶部操作区：按钮「添加文件…」`data-testid="weight-pick"`（emit `pick`）、开关「显示均值」/「显示图例」（保留原 `role="switch"` 与 testid）、按钮「导出 Excel」`data-testid="weight-export-xlsx"`（emit `export-xlsx`）；「清空」按钮由页面通过 `clearSlot`？——保持页面持有清空按钮，不放进卡里（与旧版「重新选择」并存逻辑一致即可，e2e 用按钮名「清空」仍可找到）。
  - 文件清单：`<WeightSourceList :sources="sources" :doc-sources="docSources" :busy="busy" @remove="$emit('remove', $event)" @set-group="(id, g) => $emit('set-group', id, g)" />`
  - 组名输入：`<el-input :model-value="groupNames[1]" data-testid="weight-group1-name" placeholder="组1" @update:model-value="onName(1, $event)" />`（组2 同形）
  - 概要行：`{{ doc.counters.items }} 项 · {{ doc.counters.series }} 系列 · {{ doc.code_max + 1 }} Code` + `doc.counters.dut ? ` · ${doc.counters.dut} DUT` : ''` + 隐私提示保留。
- `WeightEmptyState.vue` 文案改为：「支持 Trim Table (.txt/.csv)、ATE datalog (.csv)、权重表 (.csv/.xlsx)；可多选混选并按组对比」。

- [ ] **Step 4: 改造 `WeightFilterChips.vue`（两排 chips + 条件说明）**

props：`{ items: WeightItemDto[]; visible: number[]; visibleBatches: number[]; compare: boolean; showSlots: boolean; slotTotal: number; visibleSlots: number[]; groupNames: GroupNames }`；
emits：`update:visible` / `update:visible-batches` / `update:visible-slots`。
- 第一排「测试项」：chip 类名保留 `.weight-chip--group`（e2e 契约），内容 `item.name`，`data-item-index`；
  选中态 `.is-checked`；尾随 `全选`（visible = 全部下标）/`清空`（visible = []）按钮。
- 第二排「组别」（`v-if="compare"`）：chip `.weight-chip--batch`，标签 `groupLabel(groupNames, g)`，
  切换 `visibleBatches`。
- 第三排「组内曲线」（`v-if="showSlots"`）：沿用旧槽位 chips `.weight-chip--slot`（带线型小样）；
  否则显示提示文本：`compare ? '对比模式：图中恒画两组均值，可在图表卡内下钻叠加系列' : '系列数超过 4：图中默认只画均值，可在图表卡内下钻叠加单条曲线'`。
- 保留旧样式类与 min-height，勿改视觉 token。

- [ ] **Step 5: 改造 `WeightChartPanel.vue` + 新建 `WeightDrilldownPicker.vue`**

`WeightDrilldownPicker.vue`：

```vue
<script setup lang="ts">
import { computed, ref } from 'vue'
import type { WeightItemDto } from '../weightWorkspaceTypes'
import { OVERLAY_LIMIT, seriesKey } from '../weightWorkspaceTypes'

const props = defineProps<{ item: WeightItemDto; selected: string[] }>()
const emit = defineEmits<{ (e: 'update:selected', value: string[]): void }>()
const keyword = ref('')

const options = computed(() => props.item.series.map((s, index) => ({
  key: seriesKey(s, index), label: s.display, group: s.group,
})).filter((o) => !keyword.value.trim() || o.label.toLowerCase().includes(keyword.value.trim().toLowerCase())))

function toggle(key: string) {
  if (props.selected.includes(key)) emit('update:selected', props.selected.filter((k) => k !== key))
  else if (props.selected.length < OVERLAY_LIMIT) emit('update:selected', [...props.selected, key])
}
</script>

<template>
  <details class="weight-drilldown" data-testid="weight-drilldown">
    <summary>下钻叠加（{{ selected.length }}/{{ OVERLAY_LIMIT }}）</summary>
    <input v-model="keyword" class="drill-search" type="search" placeholder="搜索系列名…" :aria-label="`搜索 ${item.name} 系列`">
    <ul class="drill-list">
      <li v-for="opt in options" :key="opt.key">
        <label class="drill-item" :class="{ 'is-checked': selected.includes(opt.key) }">
          <input type="checkbox" :checked="selected.includes(opt.key)"
                 :disabled="!selected.includes(opt.key) && selected.length >= OVERLAY_LIMIT"
                 :data-key="opt.key" @change="toggle(opt.key)">
          <span class="drill-group">组{{ opt.group }}</span>
          <span class="drill-name">{{ opt.label }}</span>
        </label>
      </li>
    </ul>
  </details>
</template>
```

`WeightChartPanel.vue` 脚本核心：

```ts
import { computed } from 'vue'
import { useChart } from '../../../composables/useChart'
import { useEChartsTheme } from '../../../utils/echarts-theme'
import { buildItemOption, overlayFromKeys } from '../weightChartOption'
import type { OverlaySeries } from '../weightChartOption'
import type { GroupNames, WeightItemDto } from '../weightWorkspaceTypes'
import WeightDrilldownPicker from './WeightDrilldownPicker.vue'

const props = defineProps<{
  item: WeightItemDto
  itemIndex: number
  mode: 'single' | 'compare'
  showMean: boolean
  showLegend: boolean
  visibleSlots: number[]
  overlayKeys: string[]
  groupNames: GroupNames
}>()
const emit = defineEmits<{ (e: 'update:overlay-keys', value: string[]): void }>()
const { colors, isDark } = useEChartsTheme()

const showRawLines = computed(() => props.mode === 'single' && props.item.series.length <= 4)
const overlays = computed<OverlaySeries[]>(() => overlayFromKeys(props.item, props.overlayKeys))
const flipBadge = computed(() => {
  if (props.mode === 'compare') {
    const f = props.item.groups['1'].flip ?? props.item.groups['2'].flip
    return f ? `flip@${f.index}` : ''
  }
  return props.item.combined.flip ? `flip@${props.item.combined.flip.index}` : ''
})
const drawnCount = computed(() => {
  if (showRawLines.value) return props.visibleSlots.filter((i) => i < props.item.series.length).length
  return overlays.value.length
})
const buildOption = () => buildItemOption(props.item, {
  mode: props.mode,
  showMean: props.mode === 'single' && !showRawLines.value ? true : props.showMean,
  showLegend: props.showLegend,
  visibleSlots: props.visibleSlots,
  showRawLines: showRawLines.value,
  overlays: overlays.value,
  groupNames: props.groupNames,
  colors: colors.value.seriesColors,
  meanColor: colors.value.textColor,
  textColor: colors.value.textColor,
  labelColor: colors.value.titleColor,
  axisLineColor: colors.value.axisLineColor,
  splitLineColor: colors.value.splitLineColor,
  titleText: props.item.name,
  itemColor: colors.value.seriesColors[0],
})
const { chartRef } = useChart(buildOption, [
  () => props.item, () => props.mode, () => props.showMean, () => props.showLegend,
  () => props.visibleSlots, () => props.overlayKeys, () => props.groupNames, isDark,
])
void chartRef
```

模板：`<article data-testid="weight-chart" :data-group="item.name" :data-mode="mode" :data-legend="showLegend ? 'on' : 'off'" :data-series="`${drawnCount}/${item.series.length}`">`；卡头加 unit、flip 徽标（`v-if="flipBadge"` `<span class="flip-badge">{{ flipBadge }}</span>`）；卡头下 `v-if="!showRawLines"` 渲染 `<WeightDrilldownPicker :item="item" :selected="overlayKeys" @update:selected="emit('update:overlay-keys', $event)" />`。

- [ ] **Step 6: 改造明细表与页面**

`WeightTableView.vue`：脚本顶部 `import { useWeightStore } from '@/stores/weight'`、`const store = useWeightStore()`、`const itemOptions = computed(() => props.doc.items.map((it, i) => ({ label: it.name, value: i })))`；模板顶部 `<el-select v-model="store.tableItemIndex" data-testid="weight-table-item" :options="itemOptions" />`；下方 `<WeightSeriesTable :item="doc.items[store.tableItemIndex] ?? doc.items[0]" … />`。
store 追加：`const tableItemIndex = ref(0)`，`resetView()` 里归 0，`return` 里导出。

`WeightSeriesTable.vue` 行构建（脚本内 computed `rows`）：

```ts
interface Row { key: string; index: string; name: string; group: string; values: (number | null)[]; isMean: boolean }
const rows = computed<Row[]>(() => {
  const it = props.item
  if (!it) return []
  const out: Row[] = []
  it.series.forEach((s, i) => {
    if (!props.visibleBatches.includes(s.group)) return
    out.push({ key: `s-${i}`, index: String(i + 1), name: s.name,
      group: props.mode === 'compare' ? groupLabel(props.groupNames, s.group) : '',
      values: s.values, isMean: false })
  })
  if (props.mode === 'single') {
    if (props.showMean) out.push({ key: 'mean', index: '', name: `${it.name}_Avg`, group: '',
      values: it.combined.mean, isMean: true })
  } else {
    for (const g of ([1, 2] as const)) {
      if (!props.visibleBatches.includes(g)) continue
      out.push({ key: `mean-${g}`, index: '', name: `${groupLabel(props.groupNames, g)} 均值`,
        group: groupLabel(props.groupNames, g), values: it.groups[String(g) as '1' | '2'].mean, isMean: true })
    }
  }
  return out
})
```

列：原序号（/组列 compare 时显示 group 文本）、系列名（组色 = compare 时 `colors[(group-1)%8]`，单组 `colors[0]`；均值行加粗 + `.mean-tag` 徽标）；code 列用 `formatWeightCell(value, 5)`；保留 `max-height` 表格与横向滚动、`data-testid="weight-rows"` 包裹。

`WeightPlotPage.vue` 重写脚本与模板（保留 `<style scoped>` 里的 `.weight-page/.weight-tabs/...`）：

```ts
const ws = useWeightWorkspace()
const { store } = ws
const { doc, visible, visibleBatches, visibleSlots, overlays, showMean, showLegend, errorText, busy, sources, groupNames, tableItemIndex } = storeToRefs(store)
const { colors } = useEChartsTheme()
const view = ref<'chart' | 'table'>('chart')
const fileInput = ref<HTMLInputElement | null>(null)

const mode = computed(() => (doc.value && isCompareMode(doc.value) ? 'compare' : 'single'))
const visibleItems = computed(() => doc.value
  ? doc.value.items.map((item, itemIndex) => ({ item, itemIndex })).filter(({ itemIndex }) => visible.value.includes(itemIndex))
  : [])
const showSlots = computed(() => mode.value === 'single'
  && !!doc.value && doc.value.items.every((it) => it.series.length <= 4))
const rowCount = computed(() => {
  const d = doc.value
  if (!d) return 0
  const it = d.items[tableItemIndex.value] ?? d.items[0]
  if (!it) return 0
  const series = it.series.filter((s) => visibleBatches.value.includes(s.group)).length
  if (mode.value === 'single') return series + (showMean.value ? 1 : 0)
  return series + visibleBatches.value.filter((g) => g === 1 || g === 2).length
})

function pickFile() { fileInput.value?.click() }
async function onFileChange(e: Event) {
  const input = e.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  if (files.length) await ws.addFiles(files)
  input.value = ''
}
```
模板要点：
- `<input id="weight-file-input" ref="fileInput" type="file" accept=".csv,.txt,.h,.c,.xlsx" multiple class="sr-only" @change="onFileChange">`
- `<el-alert v-if="errorText" data-testid="weight-error" ... />`
- `<template v-if="doc">`：`<WeightWorkspaceCard … @pick="pickFile" @remove="ws.removeSource" @set-group="ws.setSourceGroup" @update:group-names="(v) => (store.groupNames = v)" @toggle-legend="store.showLegend = !store.showLegend" @toggle-mean="store.showMean = !store.showMean" @export-xlsx="ws.exportXlsx" />`
- `<WeightFilterChips :items="doc.items" :visible="visible" :visible-batches="visibleBatches" :compare="mode === 'compare'" :show-slots="showSlots" :slot-total="maxSeriesCount(doc)" :visible-slots="visibleSlots" :group-names="groupNames" @update:visible="(v) => (store.visible = v)" @update:visible-batches="(v) => (store.visibleBatches = v)" @update:visible-slots="(v) => (store.visibleSlots = v)" />`
- tabs：`view` 两页（`chart` 徽标 `visibleItems.length`、`table` 徽标 `rowCount`），排版与旧版同（`el-tabs` 空 pane + v-show/v-if）。
- 画廊：`v-for="{ item, itemIndex } in visibleItems" :key="itemIndex"` → `<WeightChartPanel :item="item" :item-index="itemIndex" :mode="mode" :show-mean="showMean" :show-legend="showLegend" :visible-slots="visibleSlots" :overlay-keys="overlays[itemIndex] ?? []" :group-names="groupNames" @update:overlay-keys="(keys) => (store.overlays = { ...store.overlays, [itemIndex]: keys })" />`
- 表格页：`<WeightTableView v-if="view === 'table'" :doc="doc" :show-mean="showMean" :colors="colors.seriesColors" :mode="mode" :group-names="groupNames" :visible-batches="visibleBatches" />`
- 空态：`<WeightEmptyState v-else @pick="pickFile" />`

删除 `frontend/src/pages/weight/composables/useWeightPlot.ts`（已无引用；全局 grep 确认 `useWeightPlot` 零命中）。

- [ ] **Step 7: 构建 + 单测验证**

Run:
```bash
cd frontend && npx vitest run test/unit/weightChartOption.spec.ts test/unit/weightWorkspace.spec.ts && npm run build
```
Expected: 单测全绿；`vue-tsc -b` 无报错（旧 `useWeightPlot`/旧 DTO 引用已清干净）。

- [ ] **Step 8: 提交**

```bash
git add -A frontend/src/pages/weight frontend/src/stores/weight.ts frontend/test/unit/weightChartOption.spec.ts
git commit -m "feat(weight): rebuild weight page as multi-source workspace UI"
```

---

### Task 11: 夹具 + e2e 重写（批次 2 接线证明）

**Files:**
- Create: `test/fixtures/weight/trim_weight_datalog_ci.csv`、`test/fixtures/weight/trim_weight_table_ci.csv`
- Modify: `frontend/e2e/weight/weight-plot.spec.ts`（整体重写）
- Modify: `frontend/src/pages/weight/components/WeightWorkspaceCard.vue`（补「清空文件」按钮，见 Step 2）
- Test: 上述 e2e 文件

- [ ] **Step 1: 写合成夹具（纯虚拟化/通用名，禁止真实标识符）**

`test/fixtures/weight/trim_weight_datalog_ci.csv`（CRLF，无 BOM）：

```csv
[GENERAL],
Tester_Type,CTA8290DPlus,
[PARAMINFO],
BG0,0,0%,0,0%
[Data],,,,,,,
Serial_No,Part_No,Dut_No,Site_No,BG0,BG1,BG10,BG11,OSC0,OSC1,R_Kelvin_VIN1
Unit,Unit,Unit,Unit,V,V,V,V,V,V,V
Min,Min,Min,Min,0,0,0,0,0,0,0
1,1,1,2,1.0,1.1,1.2,1.3,5.0,5.2,0.5
2,2,2,2,2.0,2.2,2.4,2.6,6.0,6.3,0.6
3,3,3,2,3.0,3.3,3.6,3.9,7.0,7.4,0.7
```

`test/fixtures/weight/trim_weight_table_ci.csv`：

```csv
Pcs #,Item,Bit_0,Bit_1,Bit_2
1,BG,0.010,0.020,0.030
2,BG,0.011,0.021,0.031
3,BG,0.012,0.022,0.032
```

（Item 故意取 `BG`，与 datalog 夹具的 `BG` 同名 → 合并后同时含组1（权重表）与组2（datalog）系列，供对比页签与双组统计在 e2e 里有真实可比项。）

`.gitattributes` 已有 `test/fixtures/weight/*.csv -text`，两个新文件自动覆盖；用 LF 写入即可。

- [ ] **Step 2: `WeightWorkspaceCard.vue` 加「清空文件」按钮**

在操作条追加 `<button type="button" data-testid="weight-clear-all" @click="$emit('clear-all')">清空文件</button>`（emit 列表加 `'clear-all'`）；页面 `WeightPlotPage.vue` 接 `@clear-all="store.clear()"`。注意：`WeightFilterChips` 里的「全选 / 清空」是**测试项可见性**按钮，两者文案不得合并（「清空」保留给筛选区，e2e 用 `weight-clear-all` 清工作区）。

- [ ] **Step 3: 重写** `frontend/e2e/weight/weight-plot.spec.ts`

```ts
/**
 * 权重工作台的 T3 接线证明（testing-gates §2 冲突裁决：组合判据在 T1/T2 不在浏览器里点）。
 * 覆盖：三格式混选导入、组别默认分配、对比模式出现、图表渲染、图例/槽位开关、测试项全选/清空、下钻、明细页签、清空工作区、坏源隔离。
 * （导出下载断言在各导出端点与导出菜单落地后由 Task 16 统一补：本任务时 xlsx 端点尚未存在。）
 * 定向单跑必须带 `--project=P1`（项目按标签收例）。
 */
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'
import { gotoApp } from '../helpers/nav'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const FIXTURES = path.join(__dirname, '..', '..', '..', 'test', 'fixtures', 'weight')
const TRIM = path.join(FIXTURES, 'trim_weight_ci.csv')
const DATALOG = path.join(FIXTURES, 'trim_weight_datalog_ci.csv')
const TABLE = path.join(FIXTURES, 'trim_weight_table_ci.csv')
const BAD = path.join(__dirname, 'fixtures', 'bad-length.csv')

test.describe('@p1 权重工作台', { tag: ['@p1'] }, () => {
  test('三格式混选、组别、图表三态、下钻、明细与清空', async ({ page }) => {
    const consoleErrors: string[] = []
    page.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push(m.text())
    })
    const chartTab = page.getByRole('tab', { name: /^图表/ })
    const tableTab = page.getByRole('tab', { name: /^数值明细/ })
    const rows = page.locator('[data-testid="weight-rows"] .el-table__row')

    await gotoApp(page, '/weight')
    await expect(page.getByTestId('weight-empty-hint')).toBeVisible()

    // 单文件 TrimTable：存量行为——14 项、每项 4 系列、均值开关 70↔56
    await page.locator('input[type="file"]').first().setInputFiles(TRIM)
    await expect(page.getByTestId('weight-chart')).toHaveCount(14)
    await expect(page.getByTestId('weight-chart').first()).toHaveAttribute('data-group', 'WT0001')
    await expect(page.getByTestId('weight-chart').first()).toHaveAttribute('data-series', '4/4')
    await expect(page.getByTestId('weight-chart').first()).toHaveAttribute('data-mode', 'single')
    await expect(page.locator('.weight-chip--group')).toHaveCount(14)
    const painted = page.locator('[data-testid="weight-chart"] canvas, [data-testid="weight-chart"] svg').first()
    await expect(painted).toBeVisible()

    const legendSwitch = page.getByTestId('weight-legend-switch')
    await expect(legendSwitch).toHaveAttribute('aria-checked', 'true')
    await legendSwitch.click()
    await expect(page.locator('[data-testid="weight-chart"][data-legend="off"]')).toHaveCount(14)
    await legendSwitch.click()
    await expect(page.locator('[data-testid="weight-chart"][data-legend="off"]')).toHaveCount(0)

    await expect(page.locator('.weight-chip--slot')).toHaveCount(4)
    await page.locator('.weight-chip--slot').filter({ hasText: '2' }).click()
    await expect(page.locator('[data-testid="weight-chart"][data-series="3/4"]')).toHaveCount(14)
    await page.locator('.weight-chip--slot').filter({ hasText: '2' }).click()
    await expect(page.locator('[data-testid="weight-chart"][data-series="4/4"]')).toHaveCount(14)

    // 测试项筛选的「清空 / 全选」（只影响可见项，不动工作区源文件；selectorIconGate 的按名锚点）
    await page.getByRole('button', { name: '清空' }).click()
    await expect(page.getByTestId('weight-chart')).toHaveCount(0)
    await expect(page.getByText('未选择测试项')).toBeVisible()
    await expect(page.getByTestId('weight-source-list')).toBeVisible()
    await page.getByRole('button', { name: '全选' }).click()
    await expect(page.getByTestId('weight-chart')).toHaveCount(14)

    // 数值明细页签：v2 一次只显示一个测试项（默认第 1 项 WT0001：4 系列 + 均值行 = 5 行）
    await expect(tableTab).toContainText('5')
    await tableTab.click()
    await expect(page.getByTestId('weight-table-view')).toBeVisible()
    await expect(rows).toHaveCount(5)
    await expect(rows.getByText('WT0001_1', { exact: true })).toBeVisible()
    await expect(rows.getByText('WT0001_Avg', { exact: true })).toBeVisible()
    await expect(page.locator('[data-testid="weight-rows"] .mean-tag').first()).toBeVisible()
    await chartTab.click()

    const meanSwitch = page.getByTestId('weight-mean-switch')
    await meanSwitch.click()
    await tableTab.click()
    await expect(rows).toHaveCount(4)
    await expect(rows.getByText('WT0001_Avg', { exact: true })).toHaveCount(0)
    await chartTab.click()
    await meanSwitch.click()

    // 追加 datalog + 权重表 CSV：混选三格式；新源按默认组别 2 / 1 分配
    await page.locator('input[type="file"]').first().setInputFiles([DATALOG, TABLE])
    const sourceList = page.getByTestId('weight-source-list')
    await expect(page.locator('.weight-source')).toHaveCount(3)
    await expect(sourceList).toContainText('trim_weight_ci.csv')
    await expect(sourceList).toContainText('trim_weight_datalog_ci.csv')
    await expect(sourceList).toContainText('trim_weight_table_ci.csv')
    await expect(page.locator('.weight-source').nth(0).locator('.source-group-btn.is-checked')).toHaveText('组1')
    await expect(page.locator('.weight-source').nth(1).locator('.source-group-btn.is-checked')).toHaveText('组2')
    await expect(page.locator('.weight-source').nth(2).locator('.source-group-btn.is-checked')).toHaveText('组1')

    // 双组非空 → 对比模式：出现组别 chips，图表改双均值
    await expect(page.locator('.weight-chip--batch')).toHaveCount(2)
    await expect(page.getByTestId('weight-chart').first()).toHaveAttribute('data-mode', 'compare')
    await expect(page.locator('.weight-chip--group').filter({ hasText: /^BG$/ })).toHaveCount(1)
    await expect(page.locator('.weight-chip--group').filter({ hasText: /^OSC$/ })).toHaveCount(1)

    // 下钻：BG 卡合并后 6 条系列（3 datalog + 3 权重表），对比模式默认只画均值；勾选一条后 data-series 1/6
    const bgChart = page.locator('[data-testid="weight-chart"][data-group="BG"]')
    await bgChart.locator('[data-testid="weight-drilldown"] summary').click()
    await bgChart.locator('.drill-item').first().click()
    await expect(bgChart).toHaveAttribute('data-series', '1/6')
    await expect(bgChart.locator('canvas, svg').first()).toBeVisible()

    // 清空工作区 → 只剩单 TrimTable（导出下载由 Task 16 在菜单与端点就位后覆盖）
    await page.getByTestId('weight-clear-all').click()
    await expect(page.getByTestId('weight-chart')).toHaveCount(0)
    await expect(page.getByTestId('weight-empty-hint')).toBeVisible()
    await page.locator('input[type="file"]').first().setInputFiles(TRIM)
    await expect(page.getByTestId('weight-chart')).toHaveCount(14)

    expect(consoleErrors, consoleErrors.join('\n')).toEqual([])
  })

  test('坏源只标记该源，现图保留', async ({ page }) => {
    await gotoApp(page, '/weight')
    await page.locator('input[type="file"]').first().setInputFiles(TRIM)
    await expect(page.locator('.weight-chip--group')).toHaveCount(14)
    await page.locator('input[type="file"]').first().setInputFiles(BAD)
    const badRow = page.locator('.weight-source.is-error')
    await expect(badRow).toHaveCount(1)
    await expect(badRow).toContainText('第 2 行')
    await expect(page.locator('.weight-source')).toHaveCount(2)
    await expect(page.getByTestId('weight-chart')).toHaveCount(14)
  })
})
```

- [ ] **Step 4: 定向跑 e2e（必须带 `--project=P1`）+ 提交**

Run（先确认端口空闲：`netstat -ano | grep LISTENING`）：
```bash
cd frontend && E2E_SKIP_BUILD=1 npx playwright test e2e/weight/weight-plot.spec.ts --project=P1 --workers=1
```
Expected: 2 passed。

```bash
git add test/fixtures/weight/trim_weight_datalog_ci.csv test/fixtures/weight/trim_weight_table_ci.csv \
  frontend/e2e/weight/weight-plot.spec.ts frontend/src/pages/weight/components/WeightWorkspaceCard.vue \
  frontend/src/pages/weight/WeightPlotPage.vue
git commit -m "test(weight): rewrite e2e wiring proof for multi-source workspace"
```

批次 2 收口：`cd frontend && npx vitest run` + `npm run lint:e2e` + `npm run build` 全绿。

---

## 批次 3：对比总览、统计质量与导出

### Task 12: 导出构建器 `export_trimtable.py` + `export_csv.py`

**Files:**
- Create: `apps/weight/export_trimtable.py`、`apps/weight/export_csv.py`
- Test: `test/backend/test_weight_exports.py`（本任务先写构建器用例；Task 13 追加端点用例）

**Interfaces:**
- `trim_table_ident(name: str) -> str`
- `build_trim_table(doc: dict, *, scope: str = 'all', allow_missing: bool = False, meta: dict | None = None) -> str`
  - `meta = {'generated_at': str, 'tool_version': str, 'basis': str}`；缺 `generated_at` / 无 ok 源 / 样本数为 0 → `WeightError('weight_untraceable', missing=[...])`；`tool_version` 缺省回退 `TOOL_VERSION` 常量（spec §7.1 只把「无源 / 样本 0」列为拒绝条件）
  - 存在全缺失 code 且 `allow_missing=False` → `WeightError('weight_missing_values', items=[{'name', 'codes'}])`
- `build_compare_csv(doc: dict, *, group_names: dict, meta: dict) -> str`
- `build_datalog_weight_csv(doc: dict, *, meta: dict) -> str`（无 datalog 源 → `WeightError('param_required', field='kind')`）

- [ ] **Step 1: 写失败测试** `test/backend/test_weight_exports.py`（构建器部分）

```python
import csv
import io
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings.unit')
import django  # noqa: E402
django.setup()
from django.test import SimpleTestCase  # noqa: E402

from apps.weight.export_csv import build_compare_csv, build_datalog_weight_csv  # noqa: E402
from apps.weight.export_trimtable import build_trim_table, trim_table_ident  # noqa: E402
from apps.weight.parser import WeightError  # noqa: E402
from apps.weight.workspace import SourceRequest, parse_workspace  # noqa: E402

META = {'generated_at': '2026-12-15T00:00:00Z', 'tool_version': '2.0.0', 'basis': '全部曲线'}
OLD = b'double BG[2] = {0.1,0.2};\n'
NEW = b'double BG[2] = {0.3,0.5};\n'
NAN_OLD = b'double BG[2] = {0.1,NAN};\n'
DATALOG = (
    '[Data],\n'
    'Serial_No,Part_No,Dut_No,Site_No,BG0,BG1,BG10,BG11,OSC0,OSC1\n'
    '1,1,1,2,1.0,1.1,1.2,1.3,5.0,5.2\n'
    '2,2,2,2,2.0,2.2,2.4,2.6,6.0,6.3\n'
).encode('utf-8')


def ws(files, groups=None):
    reqs = [SourceRequest(f's{i + 1}', f'f{i + 1}.txt', (groups or [1] * len(files))[i])
            for i in range(len(files))]
    return parse_workspace(reqs, files)


class TrimTableExportTests(SimpleTestCase):
    def test_ident_rules(self):
        self.assertEqual(trim_table_ident('BG'), 'BG_TrimWeight')
        self.assertEqual(trim_table_ident('1234BG_1P23'), 'TW_1234BG_1P23_TrimWeight')
        self.assertEqual(trim_table_ident('A-B'), 'A_B_TrimWeight')

    def test_trace_block_and_array_with_original_name_comment(self):
        text = ('// 原名=1234BG_1P23 单位=V\n'
                'double TW_1234BG_1P23_TrimWeight[2] = {0.1,0.2};\n').encode('utf-8')
        doc = ws([text])
        out = build_trim_table(doc, meta=META)
        self.assertIn('// 生成时间 : 2026-12-15T00:00:00Z', out)
        self.assertIn('// 工具版本 : 2.0.0', out)
        self.assertIn('// 样本数   : 1 条曲线', out)
        self.assertIn('// 参与均值 : 全部曲线', out)
        self.assertIn('//   - f1.txt  hash=' + doc['sources'][0]['hash'], out)
        self.assertIn('// 单位=V  原名=1234BG_1P23（非合法 C 标识符，已改写）', out)
        self.assertIn('double TW_1234BG_1P23_TrimWeight[2] = { 0.1,0.2 ', out)
        self.assertIn('};', out)

    def test_missing_is_blocked_then_allowed_with_warning(self):
        doc = ws([NAN_OLD])
        with self.assertRaises(WeightError) as ctx:
            build_trim_table(doc, meta=META)
        self.assertEqual(ctx.exception.code, 'weight_missing_values')
        self.assertEqual(ctx.exception.fields['items'], [{'name': 'BG', 'codes': [1]}])
        out = build_trim_table(doc, meta=META, allow_missing=True)
        self.assertIn('{ 0.1,NAN ', out)
        self.assertIn('用户已确认', out)

    def test_scope_selects_group_mean(self):
        doc = ws([OLD, NEW], groups=[1, 2])
        out2 = build_trim_table(doc, scope='2', meta={**META, 'basis': '组2'})
        self.assertIn('{ 0.3,0.5 ', out2)
        out1 = build_trim_table(doc, scope='1', meta=META)
        self.assertIn('{ 0.1,0.2 ', out1)

    def test_flip_written_as_comment(self):
        vals = [0, 0.0021, 0.00417, 0.00625, 0.0081, 0.0102, 0.0123, 0.0144,
                -0.0167, -0.01463, -0.01258, -0.0105, -0.00863, -0.00655, -0.00448, -0.0024]
        text = ('double BG[16] = {' + ','.join(str(v) for v in vals) + '};\n').encode('utf-8')
        out = build_trim_table(ws([text]), meta=META)
        self.assertIn('flip@8', out)

    def test_untraceable_is_rejected(self):
        doc = ws([OLD])
        with self.assertRaises(WeightError) as ctx:
            build_trim_table(doc, meta={'generated_at': '', 'tool_version': '2.0.0'})
        self.assertEqual(ctx.exception.code, 'weight_untraceable')


class CompareCsvTests(SimpleTestCase):
    def test_compare_layout_and_diff(self):
        doc = ws([OLD, NEW], groups=[1, 2])
        out = build_compare_csv(doc, group_names={1: '旧版', 2: '新版'}, meta=META)
        lines = out.split('\r\n')
        header_idx = next(i for i, ln in enumerate(lines) if ln.startswith('Item,'))
        self.assertIn('N_旧版', lines[header_idx])
        self.assertIn('Bit_0_Diff', lines[header_idx])
        self.assertIn('# Diff = 新版 − 旧版', out)
        rows = list(csv.reader(io.StringIO('\n'.join(lines[header_idx:]))))
        row = rows[1]
        self.assertEqual(row[0], 'BG')
        self.assertEqual((row[3], row[4]), ('1', '1'))
        self.assertEqual((row[5], row[6]), ('0.3', '0.25'))
        self.assertTrue(row[7].startswith('66.6666'))
        self.assertEqual(row[8:11], ['0.1', '0.3', '0.2'])

    def test_missing_side_leaves_diff_blank(self):
        doc = ws([NAN_OLD, NEW], groups=[1, 2])
        out = build_compare_csv(doc, group_names={1: '', 2: ''}, meta=META)
        lines = out.split('\r\n')
        header_idx = next(i for i, ln in enumerate(lines) if ln.startswith('Item,'))
        rows = list(csv.reader(io.StringIO('\n'.join(lines[header_idx:]))))
        self.assertIn('N_组1', out)
        row = rows[1]
        self.assertEqual(row[5], '0.2')
        self.assertEqual(row[11], '')   # Bit_1_组1：旧组该 code 缺失
        self.assertEqual(row[13], '')   # Bit_1_Diff：任一侧缺失 → 留空不写 0


class DatalogCsvTests(SimpleTestCase):
    def test_datalog_weight_csv(self):
        doc = ws([DATALOG])
        out = build_datalog_weight_csv(doc, meta=META)
        lines = out.split('\r\n')
        self.assertEqual(len(lines), 4)          # 2 DUT × 2 组
        self.assertEqual(lines[0], 'BG,0,0.1,0.2,0.3')
        self.assertEqual(lines[1], 'BG,0,0.2,0.4,0.6')
        self.assertEqual(lines[3], 'OSC,0,0.3')

    def test_requires_datalog_source(self):
        with self.assertRaises(WeightError) as ctx:
            build_datalog_weight_csv(ws([OLD]), meta=META)
        self.assertEqual(ctx.exception.code, 'param_required')
```

- [ ] **Step 2: 跑测试确认失败**

Run: `python manage.py test test.backend.test_weight_exports`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现**

`apps/weight/export_trimtable.py`：

```python
# apps/weight/export_trimtable.py
"""C++ Trim Table 导出（spec §7.2；格式对齐参考工程 export.js）。"""
from __future__ import annotations

import re

from .parser import WeightError

TOOL_VERSION = '2.0.0'


def trim_table_ident(name: str) -> str:
    s = re.sub(r'[^A-Za-z0-9_]', '_', str(name or ''))
    s += '_TrimWeight'
    if re.match(r'^[0-9]', s):
        s = 'TW_' + s
    return s


def fmt_num(v) -> str:
    """等价 JS String(+v.toPrecision(9))；缺失/非有限 → NAN。"""
    if v is None or isinstance(v, bool) or not isinstance(v, (int, float)):
        return 'NAN'
    if v != v or abs(v) == float('inf'):
        return 'NAN'
    f = float(v)
    if f.is_integer() and abs(f) < 1e21:
        return str(int(f))
    return re.sub(r'e([+-])0+(\d+)', r'e\1\2', f'{f:.9g}')


def _scope_data(item: dict, scope: str):
    if scope == 'all':
        return item['combined']['mean'], item['combined']['flip']
    g = item['groups'][str(scope)]
    return g['mean'], g['flip']


def _sample_n(doc: dict, scope: str) -> int:
    counts = []
    for it in doc.get('items', []):
        counts.append(sum(1 for s in it['series']
                          if scope == 'all' or str(s['group']) == str(scope)))
    return max(counts, default=0)


def build_trim_table(doc: dict, *, scope: str = 'all', allow_missing: bool = False,
                     meta: dict | None = None) -> str:
    meta = meta or {}
    generated_at = meta.get('generated_at') or ''
    tool_version = meta.get('tool_version') or TOOL_VERSION
    ok_sources = [s for s in doc.get('sources', []) if s.get('ok')]
    sample_n = _sample_n(doc, str(scope))
    missing_trace = []
    if not generated_at:
        missing_trace.append('generatedAt')
    if not ok_sources:
        missing_trace.append('sources')
    if sample_n <= 0:
        missing_trace.append('sampleN')
    if missing_trace:
        raise WeightError('weight_untraceable', missing=missing_trace)

    means: list[tuple[dict, list, dict | None]] = []
    bad: list[dict] = []
    for it in doc['items']:
        mean, flip = _scope_data(it, str(scope))
        means.append((it, mean, flip))
        codes = [b for b, v in enumerate(mean) if v is None]
        if codes:
            bad.append({'name': it['name'], 'codes': codes})
    if bad and not allow_missing:
        raise WeightError('weight_missing_values', items=bad)

    total_filtered = sum(s.get('filtered_values', 0) for s in ok_sources)
    excluded = sum(len(it.get('excluded_chips', [])) for it in doc['items'])
    L = ['// ' + '=' * 66, '// Trim Weight Table', '// ' + '-' * 66,
         f'// 生成时间 : {generated_at}',
         f'// 工具版本 : {tool_version}',
         f'// 样本数   : {sample_n} 条曲线',
         f"// 参与均值 : {meta.get('basis') or ('全部曲线' if str(scope) == 'all' else f'组{scope}')}",
         f'// 异常剔除 : {total_filtered} 个值（|v| >= 1e30 一类无效标记）']
    if excluded:
        names = [c for it in doc['items'] for c in it.get('excluded_chips', [])]
        shown = ', '.join(names[:8]) + (' …' if len(names) > 8 else '')
        L.append(f'// 离群剔除 : {excluded} 条（{shown}）')
    if allow_missing:
        L += ['// 缺失处理 : ⚠ 用户已确认「仍要导出」；带缺失的 code 写 NAN（非 0），',
              '//            缺失值本身未参与均值（N 只数有效曲线）。下 ATE 前请人工复核 NAN！']
    else:
        L.append('// 缺失处理 : 存在缺失值的 Item 会被拒绝导出，不做任何填充。')
    L.append('//            注意：0 是合法权重值，绝不可当作缺失的替代表达。')
    L.append('// 源文件   :')
    for s in ok_sources:
        L.append(f"//   - {s['name']}  hash={s.get('hash', '')}")
    L += ['// ' + '-' * 66,
          '// trim code 为有符号补码，部分 Item 的曲线会在中位点翻转；',
          '// 数组上方 flip@N 表示 code N 是翻转后的第一个点（与前一 code 方向相反）。',
          '// ' + '=' * 66, '']

    for it, mean, flip in means:
        raw = str(it['name'])
        notes = []
        if it.get('unit'):
            notes.append(f"单位={it['unit']}")
        if flip and isinstance(flip.get('index'), int):
            notes.append(f"flip@{flip['index']}（翻转后第一个点；前一 code {flip['index'] - 1} 与其方向相反）")
        if re.match(r'^[0-9]', raw) or re.search(r'[^A-Za-z0-9_]', raw):
            notes.append(f'原名={raw}（非合法 C 标识符，已改写）')
        if notes:
            L.append('// ' + '  '.join(notes))
        row = ','.join(fmt_num(v) for v in mean)
        L.append(f"double {trim_table_ident(raw)}[{it['width']}] = {{ {row} ")
        L.append('};')
        L.append('')
    return '\n'.join(L)
```

`apps/weight/export_csv.py`：

```python
# apps/weight/export_csv.py
"""对比 CSV 与 datalog 权重 CSV（spec §7.3 / §7.4）。"""
from __future__ import annotations

from .export_trimtable import fmt_num
from .parser import WeightError


def _num_csv(v) -> str:
    return '' if v is None else fmt_num(v)


def _field(v) -> str:
    s = str(v if v is not None else '')
    return '"' + s.replace('"', '""') + '"' if any(c in s for c in ',"\r\n') else s


def _group_name(group_names: dict, g: int) -> str:
    raw = (group_names or {}).get(g) or (group_names or {}).get(str(g)) or ''
    return str(raw).strip() or f'组{g}'


def build_compare_csv(doc: dict, *, group_names: dict, meta: dict) -> str:
    g1, g2 = _group_name(group_names, 1), _group_name(group_names, 2)
    sources = doc.get('sources', [])
    files1 = [s['name'] for s in sources if s.get('group') == 1 and s.get('ok')]
    files2 = [s['name'] for s in sources if s.get('group') == 2 and s.get('ok')]
    items = doc.get('items', [])
    max_w = max((it['width'] for it in items), default=0)
    head = ['Item', 'Unit', 'Width', _field(f'N_{g1}'), _field(f'N_{g2}'),
            'MaxAbsDiff', 'MeanAbsDiff', 'MaxRelDiffPct(%)']
    for b in range(max_w):
        head += [_field(f'Bit_{b}_{g1}'), _field(f'Bit_{b}_{g2}'), f'Bit_{b}_Diff']
    lines = [
        '# 双批次权重对比',
        f"# 生成时间: {meta.get('generated_at', '')}",
        f"# 工具版本: {meta.get('tool_version', '')}",
        f"# {g1}文件: {' | '.join(files1) or '(无)'}",
        f"# {g2}文件: {' | '.join(files2) or '(无)'}",
        f'# Diff = {g2} − {g1}；空缺表示该 code 无数据，不填 0',
        ','.join(head),
    ]
    for it in items:
        m1 = it['groups']['1']['mean']
        m2 = it['groups']['2']['mean']
        diffs: list[float | None] = []
        abs_sum = 0.0
        max_abs = 0.0
        max_rel = 0.0
        for b in range(it['width']):
            a = m1[b] if b < len(m1) else None
            c = m2[b] if b < len(m2) else None
            if a is None or c is None:
                diffs.append(None)
                continue
            d = c - a
            diffs.append(d)
            ad = abs(d)
            abs_sum += ad
            max_abs = max(max_abs, ad)
            scale = max(abs(a), abs(c))
            if scale > 1e-12:
                max_rel = max(max_rel, ad / scale * 100)
        compared = [d for d in diffs if d is not None]
        if not compared:
            continue
        n1 = sum(1 for s in it['series'] if s['group'] == 1)
        n2 = sum(1 for s in it['series'] if s['group'] == 2)
        row = [_field(it['name']), _field(it.get('unit', '')), str(it['width']),
               str(n1), str(n2), _num_csv(max_abs),
               _num_csv(abs_sum / len(compared)), _num_csv(max_rel)]
        for b in range(max_w):
            if b < it['width']:
                row += [_num_csv(m1[b]), _num_csv(m2[b]), _num_csv(diffs[b])]
            else:
                row += ['', '', '']
        lines.append(','.join(row))
    return '\r\n'.join(lines)


def build_datalog_weight_csv(doc: dict, *, meta: dict) -> str:
    kinds = {s['id']: s.get('kind') for s in doc.get('sources', [])}
    datalog_ids = {sid for sid, kind in kinds.items() if kind == 'datalog'}
    if not datalog_ids:
        raise WeightError('param_required', field='kind')
    lines = []
    for it in doc.get('items', []):
        for s in it['series']:
            if s.get('source_id') not in datalog_ids:
                continue
            cells = [_num_csv(s['values'][b] if b < len(s['values']) else None)
                     for b in range(it['width'])]
            lines.append(','.join([_field(it['name']), *cells]))
    return '\r\n'.join(lines)
```

注意：`test_missing_is_blocked_then_allowed_with_warning` 断言 `{ 0.1,NAN `——TrimTable 单源 `{0.1,NAN}` 均值 `[0.1,None]`，`fmt_num` 输出 `0.1,NAN` ✓。

- [ ] **Step 4: 跑测试确认通过**

Run: `python manage.py test test.backend.test_weight_exports`
Expected: OK

- [ ] **Step 5: 提交**

```bash
git add apps/weight/export_trimtable.py apps/weight/export_csv.py test/backend/test_weight_exports.py
git commit -m "feat(weight): add Trim Table and CSV export builders"
```

---

### Task 13: `xlsx_workspace.py`（工作区 v2 → Excel，含双组与 >4 系列口径）

**Files:**
- Create: `apps/weight/xlsx_workspace.py`
- Test: `test/backend/test_weight_exports.py`（追加 `XlsxWorkspaceTests`）

**Interfaces:**
- `build_workspace_workbook(doc: dict, *, palette: Sequence[str], visible_items: Sequence[int] | None = None, visible_batches: Sequence[int] | None = None, show_mean: bool = False, mean_color: str = '4B5563', group_names: dict | None = None) -> bytes`
  - `palette` 为必填关键字参数（漏传 TypeError，不静默回退默认板）；畸形色逐项回退 `DEFAULT_PALETTE`
  - 单组 ≤4 系列：图 = 可见槽位原始线（圆点、槽位线型、项色 `palette[item_index % len]`）+（`show_mean` 时）均值细虚线带 5 位数值标签
  - 单组 >4 系列：图只画均值线（恒画）；数值表仍含全部系列行 + 均值行
  - 双组（visible_batches 中两组都有数据）：总览追加 `N_{组1名}/N_{组2名}/MaxAbsDiff/MeanAbsDiff/MaxRelDiffPct(%)`；分项表加「组」列；图只画两条组均值线（组色 `palette[0]`/`palette[1]`，无标签）
  - `visible_items` 为 None → 全可见；为 Item **下标**列表，脏条目按不可见处理
  - 原始值 number_format 跟随 `series.decimals`；均值固定 5 位

- [ ] **Step 1: 写失败测试**（追加到 `test/backend/test_weight_exports.py`）

```python
from openpyxl import load_workbook  # 追加 import

from apps.weight.xlsx_workspace import build_workspace_workbook  # 追加 import

PAL = ('2563EB', '047857', 'D97706', 'B91C1C', '0284C7', '86198F', '475569', '0D9488')


def _wb(doc, **kw):
    data = build_workspace_workbook(doc, palette=PAL, **kw)
    return load_workbook(io.BytesIO(data))


class XlsxWorkspaceTests(SimpleTestCase):
    def test_single_mode_sheets_summary_and_detail(self):
        text = b'double BG[3] = {0.123,0.234,0.345};\ndouble OSC[2] = {0.5,0.6};\n'
        doc = ws([text])
        wb = _wb(doc, show_mean=True)
        self.assertEqual(wb.sheetnames, ['总览', 'BG', 'OSC'])
        summary = wb['总览']
        self.assertEqual([summary.cell(1, c).value for c in range(1, 8)],
                         ['序号', '测试项', '系列数', '数据点数', '最长 Code', '最小权重', '最大权重'])
        self.assertEqual(summary.cell(2, 2).value, 'BG')
        self.assertTrue(summary.cell(2, 2).hyperlink.target.endswith("'!A1"))
        detail = wb['BG']
        self.assertEqual(detail.cell(24, 1).value, '原序号')
        self.assertEqual(detail.cell(24, 2).value, '系列名')
        self.assertEqual([detail.cell(24, c).value for c in (3, 4, 5)], [0, 1, 2])
        # 1 条原始行 + 均值行
        self.assertEqual(detail.cell(25, 2).value, 'BG')
        self.assertEqual(detail.cell(26, 2).value, 'BG_Avg')
        self.assertEqual(detail.cell(25, 3).value, 0.123)
        self.assertEqual(detail.cell(25, 3).number_format, '0.000')
        self.assertEqual(detail.cell(26, 3).number_format, '0.00000')
        self.assertEqual(len(detail._charts), 1)
        chart = detail._charts[0]
        titles = [s.tx.v for s in chart.series]
        self.assertEqual(titles, ['BG', 'BG_Avg'])
        raw, mean = chart.series
        self.assertEqual(raw.marker.symbol, 'circle')
        self.assertEqual(mean.marker.symbol, 'none')
        self.assertTrue(mean.dLbls.showVal)
        self.assertEqual(chart.x_axis.scaling.max, 2)
        self.assertEqual((chart.x_axis.axPos, chart.y_axis.axPos), ('b', 'l'))

    def test_show_mean_off_drops_mean_row_and_series(self):
        doc = ws([b'double BG[2] = {0.1,0.2};\n'])
        detail = _wb(doc, show_mean=False)['BG']
        self.assertEqual([detail.cell(25, 2).value], ['BG'])
        titles = [s.tx.v for s in detail._charts[0].series]
        self.assertEqual(titles, ['BG'])

    def test_more_than_four_series_charts_mean_only_but_keeps_all_rows(self):
        text = ''.join(f'double A[{i}] = {{{",".join(["0.1"] * i)}}};\n' for i in range(1, 6)).encode()
        doc = ws([text])
        detail = _wb(doc, show_mean=False)['A']
        row_names = [detail.cell(25 + i, 2).value for i in range(6)]
        self.assertEqual(row_names[:5], ['A_1', 'A_2', 'A_3', 'A_4', 'A_5'])
        self.assertEqual(row_names[5], 'A_Avg')
        titles = [s.tx.v for s in detail._charts[0].series]
        self.assertEqual(titles, ['A_Avg'])

    def test_compare_mode_headers_group_column_and_two_mean_series(self):
        doc = ws([b'double BG[2] = {0.1,0.2};\n', b'double BG[2] = {0.3,0.5};\n'], groups=[1, 2])
        wb = _wb(doc, group_names={1: '旧版', 2: '新版'})
        summary = wb['总览']
        headers = [summary.cell(1, c).value for c in range(1, 13)]
        self.assertIn('N_旧版', headers)
        self.assertIn('N_新版', headers)
        self.assertIn('MaxAbsDiff', headers)
        detail = wb['BG']
        self.assertEqual(detail.cell(24, 3).value, '组')
        self.assertEqual([detail.cell(24, c).value for c in (4, 5)], [0, 1])
        self.assertEqual(detail.cell(25, 3).value, 1)
        self.assertEqual(detail.cell(26, 3).value, 2)
        titles = [s.tx.v for s in detail._charts[0].series]
        self.assertEqual(titles, ['旧版 均值', '新版 均值'])

    def test_visible_items_filter_and_junk_degrade(self):
        doc = ws([b'double BG[1] = {0.1};\ndouble OSC[1] = {0.2};\n'])
        wb = _wb(doc, visible_items=[1, 'x'])
        self.assertEqual(wb.sheetnames, ['总览', 'OSC'])
        self.assertEqual(wb['总览'].cell(2, 2).value, 'OSC')

    def test_palette_is_required_keyword(self):
        doc = ws([b'double BG[1] = {0.1};\n'])
        with self.assertRaises(TypeError):
            build_workspace_workbook(doc)  # type: ignore[call-arg]
```

- [ ] **Step 2: 跑测试确认失败**

Run: `python manage.py test test.backend.test_weight_exports`
Expected: FAIL（`xlsx_workspace` 不存在）

- [ ] **Step 3: 实现** `apps/weight/xlsx_workspace.py`

```python
# apps/weight/xlsx_workspace.py
"""工作区 v2 → xlsx：总览 + 每项工作表（原生散点折线图 + 明细数据，spec §7.1）。"""
from __future__ import annotations

import io
import re
from typing import Sequence

from openpyxl import Workbook
from openpyxl.chart import Reference, ScatterChart, Series
from openpyxl.chart.label import DataLabelList
from openpyxl.chart.marker import Marker
from openpyxl.chart.shapes import GraphicalProperties
from openpyxl.drawing.line import LineProperties
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

from apps.common.sheet_names import unique_sheet_names
from apps.export.fonts import EXCEL_FONT_FAMILY

SUMMARY_SHEET = '总览'
SUMMARY_HEADERS = ('序号', '测试项', '系列数', '数据点数', '最长 Code', '最小权重', '最大权重')
COMPARE_HEADERS = ('MaxAbsDiff', 'MeanAbsDiff', 'MaxRelDiffPct(%)')
DETAIL_COL_SOURCE_INDEX = 1
DETAIL_COL_NAME = 2
DETAIL_COL_GROUP = 3
DETAIL_RETURN_ROW = 23
DETAIL_HEADER_ROW = 24
DETAIL_FIRST_DATA_ROW = 25
CHART_ANCHOR = 'A1'
PT = 12700
LINE_WIDTH = int(1.25 * PT)
MEAN_WIDTH = int(1.5 * PT)
MEAN_DASH = 'dash'
MARKER_SIZE = 4
RAW_DASH = ('solid', 'dash', 'dot', 'dashDot')
CODE_COL_WIDTH = 12
NAME_COL_WIDTH = 22
INDEX_COL_WIDTH = 8
GROUP_COL_WIDTH = 16
ALT_FILL = 'F7F7F8'
CHART_WIDTH_CM = 16
CHART_HEIGHT_CM = 11
MEAN_DECIMALS = 5
DEFAULT_PALETTE = ('2563EB', '047857', 'D97706', 'B91C1C', '0284C7', '86198F', '475569', '0D9488')
MEAN_COLOR_DEFAULT = '4B5563'
_HEX_RE = re.compile(r'[0-9a-fA-F]{6}')

HEADER_FILL = PatternFill('solid', fgColor='4472C4')
HEADER_FONT = Font(name=EXCEL_FONT_FAMILY, color='FFFFFF', bold=True, size=11)
HEADER_ALIGNMENT = Alignment(horizontal='center', vertical='center', wrap_text=True)
LINK_FONT = Font(name=EXCEL_FONT_FAMILY, size=11, color='0563C1')


def _hex(value, fallback: str) -> str:
    v = (value or '').strip().lstrip('#')
    return v.upper() if _HEX_RE.fullmatch(v) else fallback


def _fmt(decimals: int) -> str:
    d = max(int(decimals or 0), 0)
    return '0' if d <= 0 else '0.' + '0' * d


def _sheet_link(sheet: str) -> str:
    return "#'" + sheet.replace("'", "''") + "'!A1"


def _gname(group_names: dict | None, g: int) -> str:
    raw = (group_names or {}).get(g) or (group_names or {}).get(str(g)) or ''
    return str(raw).strip() or f'组{g}'


def _is_compare(doc: dict) -> bool:
    has1 = any(s['group'] == 1 for it in doc['items'] for s in it['series'])
    has2 = any(s['group'] == 2 for it in doc['items'] for s in it['series'])
    return has1 and has2


def _compare_stats(item: dict):
    m1 = item['groups']['1']['mean']
    m2 = item['groups']['2']['mean']
    diffs = []
    max_rel = 0.0
    for b in range(item['width']):
        a = m1[b] if b < len(m1) else None
        c = m2[b] if b < len(m2) else None
        if a is None or c is None:
            continue
        d = c - a
        diffs.append(d)
        scale = max(abs(a), abs(c))
        if scale > 1e-12:
            max_rel = max(max_rel, abs(d) / scale * 100)
    if not diffs:
        return None
    return max(abs(d) for d in diffs), sum(abs(d) for d in diffs) / len(diffs), max_rel


def _visible_indexes(items: list[dict], visible_items) -> set[int]:
    if visible_items is None:
        return set(range(len(items)))
    wanted = set()
    for raw in visible_items:
        try:
            wanted.add(int(raw))
        except (TypeError, ValueError):
            continue
    return wanted


def _write_summary(ws, items, visible: set[int], names: dict[int, str],
                   compare: bool, group_names) -> None:
    headers = list(SUMMARY_HEADERS)
    if compare:
        headers += [f'N_{_gname(group_names, 1)}', f'N_{_gname(group_names, 2)}', *COMPARE_HEADERS]
    for col, h in enumerate(headers, 1):
        cell = ws.cell(1, col, h)
        cell.fill, cell.font, cell.alignment = HEADER_FILL, HEADER_FONT, HEADER_ALIGNMENT
    row = 2
    for idx, it in enumerate(items):
        if idx not in visible:
            continue
        raw = [v for s in it['series'] for v in s['values'] if v is not None]
        longest = max((len(s['values']) for s in it['series']), default=0)
        ws.cell(row, 1, row - 1).alignment = HEADER_ALIGNMENT
        link = ws.cell(row, 2, it['name'])
        link.hyperlink = _sheet_link(names[idx])
        link.font = LINK_FONT
        ws.cell(row, 3, len(it['series'])).alignment = HEADER_ALIGNMENT
        ws.cell(row, 4, sum(len(s['values']) for s in it['series'])).alignment = HEADER_ALIGNMENT
        ws.cell(row, 5, max(longest - 1, 0)).alignment = HEADER_ALIGNMENT
        ws.cell(row, 6, min(raw) if raw else 'N/A').alignment = HEADER_ALIGNMENT
        ws.cell(row, 7, max(raw) if raw else 'N/A').alignment = HEADER_ALIGNMENT
        if compare:
            n1 = sum(1 for s in it['series'] if s['group'] == 1)
            n2 = sum(1 for s in it['series'] if s['group'] == 2)
            cs = _compare_stats(it)
            values = [n1, n2] + (list(cs) if cs else ['N/A', 'N/A', 'N/A'])
            for offset, v in enumerate(values):
                ws.cell(row, 8 + offset, v).alignment = HEADER_ALIGNMENT
        row += 1
    widths = [8, 40, 10, 12, 12, 16, 16] + ([14, 14, 14, 14, 18] if compare else [])
    for col, w in enumerate(widths[:len(headers)], 1):
        ws.column_dimensions[get_column_letter(col)].width = w


def _build_chart(ws, item: dict, chart_rows: list[dict], code_start: int, group_max: int,
                 compare: bool, pal: Sequence[str], mean_hex: str):
    chart = ScatterChart(scatterStyle='lineMarker')
    chart.style = 1
    chart.graphical_properties = GraphicalProperties(
        solidFill='FFFFFF', ln=LineProperties(solidFill='D9D9D9'))
    chart.x_axis.axPos = 'b'
    chart.y_axis.axPos = 'l'
    for ax in (chart.x_axis, chart.y_axis):
        ax.delete = False
        ax.crosses = 'min'
        ax.tickLblPos = 'nextTo'
        ax.majorTickMark = 'out'
        ax.minorTickMark = 'none'
        ax.majorGridlines.spPr = GraphicalProperties(ln=LineProperties(solidFill='E5E7EB'))
        ax.spPr = GraphicalProperties(ln=LineProperties(solidFill='BFBFBF'))
    chart.title = item['name']
    chart.x_axis.scaling.min = 0
    chart.x_axis.scaling.max = group_max
    chart.x_axis.title = 'Code'
    chart.y_axis.title = 'Weight'
    chart.legend.position = 'r'
    chart.width, chart.height = CHART_WIDTH_CM, CHART_HEIGHT_CM
    xref = Reference(ws, min_col=code_start, min_row=DETAIL_HEADER_ROW,
                     max_col=code_start + group_max, max_row=DETAIL_HEADER_ROW)
    for rowinfo in chart_rows:
        values = rowinfo['values']
        if not values:
            continue
        yref = Reference(ws, min_col=code_start, min_row=rowinfo['row'],
                         max_col=code_start + len(values) - 1, max_row=rowinfo['row'])
        ser = Series(yref, xref, title=rowinfo['name'])
        is_mean = rowinfo['is_mean']
        if is_mean:
            color = pal[(rowinfo['group'] - 1) % len(pal)] if compare else mean_hex
            ser.marker = Marker(symbol='none')
            ser.graphicalProperties.line = LineProperties(
                solidFill=color, w=MEAN_WIDTH, prstDash=MEAN_DASH)
            if not compare:
                labels = DataLabelList()
                labels.showVal, labels.showSerName = True, False
                labels.showCatName, labels.showLegendKey = False, False
                labels.numFmt = _fmt(MEAN_DECIMALS)
                labels.position = 't'
                ser.dLbls = labels
        else:
            color = pal[item_index_color(rowinfo)]
            ser.marker = Marker(symbol='circle', size=MARKER_SIZE)
            ser.marker.graphicalProperties = GraphicalProperties(
                solidFill=color, ln=LineProperties(solidFill=color))
            ser.graphicalProperties.line = LineProperties(
                solidFill=color, w=LINE_WIDTH,
                prstDash=RAW_DASH[rowinfo['within'] % len(RAW_DASH)])
        ser.smooth = False
        chart.series.append(ser)
    return chart


def item_index_color(rowinfo: dict) -> int:
    return rowinfo.get('item_index', 0)
```

（注意：`_build_chart` 里 `color = pal[item_index_color(rowinfo)]` 见下，`item_index` 由行记录带。）

```python
def _write_detail(wb: Workbook, item: dict, item_index: int, sheet_name: str,
                  pal: Sequence[str], mean_hex: str, show_mean: bool,
                  batch_visible: set[int], compare: bool, group_names) -> None:
    ws = wb.create_sheet(title=sheet_name)
    code_start = DETAIL_COL_GROUP + 1 if compare else DETAIL_COL_GROUP
    width = item['width']
    group_max = max(width - 1, 0)

    ws.cell(DETAIL_HEADER_ROW, DETAIL_COL_SOURCE_INDEX, '原序号')
    ws.cell(DETAIL_HEADER_ROW, DETAIL_COL_NAME, '系列名')
    if compare:
        ws.cell(DETAIL_HEADER_ROW, DETAIL_COL_GROUP, '组')
    for code in range(group_max + 1):
        ws.cell(DETAIL_HEADER_ROW, code_start + code, code)
    bold = Font(name=EXCEL_FONT_FAMILY, bold=True)
    for col in range(1, code_start + group_max + 1):
        ws.cell(DETAIL_HEADER_ROW, col).font = bold
    ws.column_dimensions[get_column_letter(DETAIL_COL_SOURCE_INDEX)].width = INDEX_COL_WIDTH
    ws.column_dimensions[get_column_letter(DETAIL_COL_NAME)].width = NAME_COL_WIDTH
    if compare:
        ws.column_dimensions[get_column_letter(DETAIL_COL_GROUP)].width = GROUP_COL_WIDTH
    for code in range(group_max + 1):
        ws.column_dimensions[get_column_letter(code_start + code)].width = CODE_COL_WIDTH

    raw_visible = [s for s in item['series'] if s['group'] in batch_visible]
    draw_raw = (not compare) and len(raw_visible) <= 4
    mean_rows: list[dict] = []
    if compare:
        for g in (1, 2):
            if g not in batch_visible:
                continue
            mean_rows.append({'name': f'{_gname(group_names, g)} 均值', 'group': g,
                              'values': item['groups'][str(g)]['mean'], 'is_mean': True})
    elif show_mean or len(item['series']) > 4:
        mean_rows.append({'name': f"{item['name']}_Avg", 'group': 1,
                          'values': item['combined']['mean'], 'is_mean': True})

    table_rows: list[dict] = []
    row = DETAIL_FIRST_DATA_ROW
    alt_fill = PatternFill('solid', fgColor=ALT_FILL)
    for i, s in enumerate(raw_visible):
        table_rows.append({'row': row, 'name': s['name'], 'group': s['group'],
                           'values': s['values'], 'is_mean': False, 'within': i,
                           'decimals': s.get('decimals', 5), 'source_label': str(i + 1)})
        row += 1
    for mr in mean_rows:
        mr['row'] = row
        mr['decimals'] = MEAN_DECIMALS
        table_rows.append(mr)
        row += 1

    for info in table_rows:
        is_mean = info['is_mean']
        ws.cell(info['row'], DETAIL_COL_SOURCE_INDEX,
                None if is_mean else info.get('source_label'))
        name_cell = ws.cell(info['row'], DETAIL_COL_NAME, info['name'])
        color = (mean_hex if not compare else
                 pal[(info['group'] - 1) % len(pal)]) if is_mean else pal[item_index % len(pal)]
        name_cell.font = Font(name=EXCEL_FONT_FAMILY, bold=is_mean, color=color)
        if item_index % 2:
            name_cell.fill = alt_fill
        if compare:
            ws.cell(info['row'], DETAIL_COL_GROUP,
                    _gname(group_names, info['group']) if is_mean else info['group'])
        fmt = _fmt(info['decimals'])
        for code, value in enumerate(info['values']):
            if value is None:
                continue
            cell = ws.cell(info['row'], code_start + code, value)
            cell.number_format = fmt
            cell.alignment = Alignment(horizontal='right')

    back = ws.cell(DETAIL_RETURN_ROW, DETAIL_COL_SOURCE_INDEX, '← 返回总览')
    back.hyperlink = _sheet_link(SUMMARY_SHEET)
    back.font = LINK_FONT

    chart_rows = [r for r in table_rows if r['is_mean'] or draw_raw]
    for r in chart_rows:
        r['item_index'] = item_index
    if chart_rows and any(r['values'] for r in chart_rows):
        ws.add_chart(_build_chart(ws, item, chart_rows, code_start, group_max,
                                  compare, pal, mean_hex), CHART_ANCHOR)


def build_workspace_workbook(
    doc: dict, *, palette: Sequence[str],
    visible_items: Sequence[int] | None = None,
    visible_batches: Sequence[int] | None = None,
    show_mean: bool = False, mean_color: str = MEAN_COLOR_DEFAULT,
    group_names: dict | None = None,
) -> bytes:
    pal = tuple(_hex(c, DEFAULT_PALETTE[i % len(DEFAULT_PALETTE)])
                for i, c in enumerate(palette)) or DEFAULT_PALETTE
    mean_hex = _hex(mean_color, MEAN_COLOR_DEFAULT)
    items = doc.get('items', [])
    visible = _visible_indexes(items, visible_items)
    batches = {1, 2} if visible_batches is None else {
        g for g in (1, 2) if g in set(visible_batches)}
    compare = _is_compare(doc)

    wb = Workbook()
    ws_summary = wb.active
    ws_summary.title = SUMMARY_SHEET
    visible_pairs = [(i, it) for i, it in enumerate(items) if i in visible]
    names_list = unique_sheet_names([it['name'] for _i, it in visible_pairs])
    names = {i: nm for (i, _it), nm in zip(visible_pairs, names_list)}
    _write_summary(ws_summary, items, visible, names, compare, group_names)
    for idx, it in visible_pairs:
        _write_detail(wb, it, idx, names[idx], pal, mean_hex, show_mean,
                      batches, compare, group_names)
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()
```

（注：`item_index_color` 可省略——直接 `pal[rowinfo['item_index'] % len(pal)]`；实现时保持签名一致。

- [ ] **Step 4: 跑测试确认通过**

Run: `python manage.py test test.backend.test_weight_exports`
Expected: OK（含既有构建器用例 + 新 xlsx 用例）

- [ ] **Step 5: 提交**

```bash
git add apps/weight/xlsx_workspace.py test/backend/test_weight_exports.py
git commit -m "feat(weight): add workspace v2 Excel workbook builder"
```

---

### Task 14: 导出端点 + 旧契约迁移（删除旧端点/xlsx builder）+ 模板四处同步 + hiddenimports

**Files:**
- Modify: `apps/weight/views_workspace.py`（追加 3 个导出视图与共享守卫）
- Modify: `apps/weight/urls.py`（只留 workspace 路由）
- Modify: `apps/common/export_naming.py`、`frontend/src/constants/export-templates.ts`、`frontend/src/types/index.ts`、
  `frontend/src/utils/error.ts`
- Modify: `lq_dataprase.spec`（`_hiddenimports`）
- Modify: `apps/personal/tests_activity.py`、`apps/personal/tests_quota.py`、
  `frontend/e2e/personal/personal-center.spec.ts`（换到 workspace 端点）、`apps/personal/quota.py`（docstring 名称）
- Delete: `apps/weight/views.py`、`apps/weight/xlsx.py`、`test/backend/test_weight_api.py`、
  `test/backend/test_weight_export_api.py`、`test/backend/test_weight_xlsx.py`、`test/backend/test_weight_xlsx_chart.py`
- Test: `test/backend/test_weight_exports.py`（追加端点用例 + 模板条目用例）

**Interfaces:**
- 路由（本项目内 `weight/` 前缀）：
  - `POST /api/v1/weight/workspace/export/xlsx/`（`weight_plot`）
  - `POST /api/v1/weight/workspace/export/trimtable/`（`weight_trimtable`，payload `scope: 'all'|1|2`、`allow_missing`、`group_names`）
  - `POST /api/v1/weight/workspace/export/csv/`（payload `kind: 'compare'|'datalog_weight'`、`group_names`）
- 三个导出端点共用：`parse_envelope` → 字段守卫（返回 `param_required` + `field`）→ `quota_exceeded_response`
  → `parse_workspace` → 构建 → `render_export_filename` → `persist_artifact(..., 'weight_export', ...)` →
  `artifact_file_response`；`WeightError` 统一 `weight_error_response`
- 模板条目（后端 `EXPORT_TEMPLATE_DEFAULTS` / `EXPORT_TEMPLATE_VARIABLES` 与前端 `EXPORT_TEMPLATE_META` /
  `ExportTypeKey` 四处同值）：
  - `weight_trimtable`：`Weight_TrimTable_{filename}_{date}`，`.txt`，变量 `filename,date,time,datetime,user`
  - `weight_report`：`Weight_Report_{filename}_{date}`，`.html`，同变量
  - `weight_compare_csv`：`Weight_Compare_{filename}_{date}`，`.csv`，同变量
  - `weight_datalog_csv`：`Weight_Datalog_{filename}_{date}`，`.csv`，同变量

- [ ] **Step 1: 追加失败测试**（`test/backend/test_weight_exports.py` 文件尾）

```python
import json  # 追加 import

from django.core.files.uploadedfile import SimpleUploadedFile  # 追加 import
from rest_framework.test import APIClient  # 追加 import

from apps.accounts.models import User  # 追加 import
from apps.common.export_naming import (  # 追加 import
    EXPORT_TEMPLATE_DEFAULTS, EXPORT_TEMPLATE_VARIABLES,
)
from apps.personal.models import Artifact  # 追加 import

XLSX_URL = '/api/v1/weight/workspace/export/xlsx/'
TRIM_URL = '/api/v1/weight/workspace/export/trimtable/'
CSV_URL = '/api/v1/weight/workspace/export/csv/'
PAL8 = [''] * 8


class ExportEndpointTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(username='w-export', password='x-pass-12345678')
        self.client = APIClient()
        self.client.force_authenticate(user=self.user)

    def _post(self, url, files, extra=None, groups=None):
        sources = [{'id': f's{i + 1}', 'filename': f'f{i + 1}.csv',
                    'group': (groups or [1] * len(files))[i]}
                   for i in range(len(files))]
        payload = {'sources': sources, 'options': {}, **(extra or {})}
        data = {'payload': json.dumps(payload),
                'files': [SimpleUploadedFile(f'f{i + 1}.csv', b,
                                             content_type='application/octet-stream')
                          for i, b in enumerate(files)]}
        return self.client.post(url, data=data, format='multipart')

    def test_xlsx_export_happy_and_artifact(self):
        r = self._post(XLSX_URL, [OLD], {
            'palette': PAL8, 'mean_color': '', 'show_mean': False,
            'visible_items': None, 'visible_batches': None,
        })
        self.assertEqual(r.status_code, 200)
        self.assertIn('spreadsheetml', r['Content-Type'])
        wb = load_workbook(io.BytesIO(r.content))
        self.assertEqual(wb.sheetnames, ['总览', 'BG'])
        self.assertIn('.xlsx', r['Content-Disposition'])
        self.assertEqual(Artifact.objects.count(), 1)

    def test_xlsx_guards(self):
        cases = [
            {'palette': ['', ''], 'mean_color': ''},
            {'palette': PAL8, 'mean_color': '', 'show_mean': 'false'},
            {'palette': PAL8, 'mean_color': '', 'visible_items': 'all'},
        ]
        for extra in cases:
            r = self._post(XLSX_URL, [OLD], extra)
            self.assertEqual(r.status_code, 400, extra)
            self.assertEqual(r.json()['code'], 'param_required', extra)

    def test_trimtable_happy(self):
        r = self._post(TRIM_URL, [OLD], {'scope': 'all', 'allow_missing': False})
        self.assertEqual(r.status_code, 200)
        text = r.content.decode('utf-8')
        self.assertIn('double BG_TrimWeight[2] = { 0.1,0.2 ', text)
        self.assertIn('// 工具版本 : 2.0.0', text)
        self.assertIn('.txt', r['Content-Disposition'])
        self.assertEqual(Artifact.objects.count(), 1)

    def test_trimtable_missing_then_allow(self):
        r = self._post(TRIM_URL, [NAN_OLD], {'scope': 'all', 'allow_missing': False})
        self.assertEqual(r.status_code, 400)
        self.assertEqual(r.json()['code'], 'weight_missing_values')
        r2 = self._post(TRIM_URL, [NAN_OLD], {'scope': 'all', 'allow_missing': True})
        self.assertEqual(r2.status_code, 200)
        self.assertIn('NAN', r2.content.decode('utf-8'))

    def test_compare_csv_happy_and_group_names(self):
        r = self._post(CSV_URL, [OLD, NEW], {
            'kind': 'compare', 'group_names': {'1': '旧版', '2': '新版'},
        }, groups=[1, 2])
        self.assertEqual(r.status_code, 200)
        text = r.content.decode('utf-8')
        self.assertIn('# Diff = 新版 − 旧版', text)
        self.assertIn('Bit_0_Diff', text)
        self.assertIn('.csv', r['Content-Disposition'])

    def test_datalog_csv_requires_datalog_source(self):
        r = self._post(CSV_URL, [OLD], {'kind': 'datalog_weight'})
        self.assertEqual(r.status_code, 400)
        self.assertEqual(r.json()['code'], 'param_required')
        r2 = self._post(CSV_URL, [DATALOG], {'kind': 'datalog_weight'})
        self.assertEqual(r2.status_code, 200)
        self.assertTrue(r2.content.decode('utf-8').startswith('BG,0,0.1'))

    def test_requires_auth(self):
        anon = APIClient()
        r = anon.post(XLSX_URL, data={}, format='multipart')
        self.assertIn(r.status_code, (401, 403))

    def test_export_templates_registered_backend(self):
        expected = {
            'weight_trimtable': ('Weight_TrimTable_{filename}_{date}', 'txt'),
            'weight_report': ('Weight_Report_{filename}_{date}', 'html'),
            'weight_compare_csv': ('Weight_Compare_{filename}_{date}', 'csv'),
            'weight_datalog_csv': ('Weight_Datalog_{filename}_{date}', 'csv'),
        }
        for key, (default, _ext) in expected.items():
            self.assertEqual(EXPORT_TEMPLATE_DEFAULTS[key], default)
            self.assertEqual(EXPORT_TEMPLATE_VARIABLES[key],
                             ('filename', 'date', 'time', 'datetime', 'user'))
        self.assertIn('weight_plot', EXPORT_TEMPLATE_DEFAULTS)
```

（`TestCase` / `load_workbook` / `io` / `json` 等 import 在文件头部合并。）

- [ ] **Step 2: 跑测试确认失败**

Run: `python manage.py test test.backend.test_weight_exports`
Expected: FAIL（404 路由 / 缺视图）

- [ ] **Step 3: 实现视图与路由**

`apps/weight/views_workspace.py` 追加（顶部补 import：`from django.utils import timezone`、
`from apps.common.export_naming import base_export_context, render_export_filename`、
`from apps.personal.services import artifact_file_response, persist_artifact`、
`from apps.personal.quota import quota_exceeded_response`、
`from .export_csv import build_compare_csv, build_datalog_weight_csv`、
`from .export_trimtable import build_trim_table`、
`from .xlsx_workspace import build_workspace_workbook`；常量 `PALETTE_LEN = 8`、`TOOL_VERSION = '2.0.0'`）：

```python
def _str_list(value, expected):
    if not isinstance(value, list) or len(value) != expected:
        return None
    return [v if isinstance(v, str) else '' for v in value]


def _group_names(payload) -> dict:
    raw = payload.get('group_names')
    if not isinstance(raw, dict):
        raw = {}

    def one(g):
        v = raw.get(str(g), raw.get(g, ''))
        return str(v).strip() if isinstance(v, str) else ''

    return {1: one(1), 2: one(2)}


def _export_meta() -> dict:
    return {'generated_at': timezone.now().isoformat(timespec='seconds'),
            'tool_version': TOOL_VERSION}


def _first_stem(requests) -> str:
    name = requests[0].filename
    stem = name.rsplit('.', 1)[0] if '.' in name else name
    return (stem or name)[:FILENAME_MAX]


class WeightWorkspaceExportXlsxView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        err, ctx = parse_envelope(request)
        if err is not None:
            return err
        payload = ctx['payload']
        visible_items = payload.get('visible_items')
        if visible_items is not None and not isinstance(visible_items, list):
            return bad_input(field='visible_items')
        visible_batches = payload.get('visible_batches')
        if visible_batches is not None and not isinstance(visible_batches, list):
            return bad_input(field='visible_batches')
        palette = _str_list(payload.get('palette'), PALETTE_LEN)
        if palette is None:
            return bad_input(field='palette')
        mean_color = payload.get('mean_color', '')
        if not isinstance(mean_color, str):
            return bad_input(field='mean_color')
        show_mean = payload.get('show_mean', False)
        if not isinstance(show_mean, bool):
            return bad_input(field='show_mean')
        resp = quota_exceeded_response(request.user)
        if resp:
            return resp
        try:
            doc = parse_workspace(ctx['requests'], ctx['blobs'],
                                  exclude_outliers=ctx['exclude_outliers'])
            content = build_workspace_workbook(
                doc, palette=palette, visible_items=visible_items,
                visible_batches=visible_batches, show_mean=show_mean,
                mean_color=mean_color, group_names=_group_names(payload))
        except WeightError as exc:
            return weight_error_response(exc)
        fname = render_export_filename(
            request.user, 'weight_plot', 'xlsx',
            {**base_export_context(request.user), 'filename': _first_stem(ctx['requests'])})
        artifact = persist_artifact(request.user, 'weight_export', fname, content,
                                    source_label=workspace_label(ctx['requests']))
        return artifact_file_response(
            artifact, fname,
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', content)


class WeightWorkspaceExportTrimTableView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        err, ctx = parse_envelope(request)
        if err is not None:
            return err
        payload = ctx['payload']
        scope = payload.get('scope', 'all')
        if (isinstance(scope, bool) or not isinstance(scope, (int, str))
                or scope not in ('all', 1, 2, '1', '2')):
            return bad_input(field='scope')
        scope = str(scope)
        allow_missing = payload.get('allow_missing', False)
        if not isinstance(allow_missing, bool):
            return bad_input(field='allow_missing')
        resp = quota_exceeded_response(request.user)
        if resp:
            return resp
        try:
            doc = parse_workspace(ctx['requests'], ctx['blobs'],
                                  exclude_outliers=ctx['exclude_outliers'])
            names = _group_names(payload)
            basis = ('全部曲线' if str(scope) == 'all'
                     else (names[1 if str(scope) == '1' else 2] or f'组{scope}'))
            content = build_trim_table(
                doc, scope=str(scope), allow_missing=allow_missing,
                meta={**_export_meta(), 'basis': basis})
        except WeightError as exc:
            return weight_error_response(exc)
        data = content.encode('utf-8')
        fname = render_export_filename(
            request.user, 'weight_trimtable', 'txt',
            {**base_export_context(request.user), 'filename': _first_stem(ctx['requests'])})
        artifact = persist_artifact(request.user, 'weight_export', fname, data,
                                    source_label=workspace_label(ctx['requests']))
        return artifact_file_response(artifact, fname, 'text/plain; charset=utf-8', data)


class WeightWorkspaceExportCsvView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        err, ctx = parse_envelope(request)
        if err is not None:
            return err
        payload = ctx['payload']
        kind = payload.get('kind')
        if kind not in ('compare', 'datalog_weight'):
            return bad_input(field='kind')
        resp = quota_exceeded_response(request.user)
        if resp:
            return resp
        try:
            doc = parse_workspace(ctx['requests'], ctx['blobs'],
                                  exclude_outliers=ctx['exclude_outliers'])
            if kind == 'compare':
                has1 = any(s['group'] == 1 for it in doc['items'] for s in it['series'])
                has2 = any(s['group'] == 2 for it in doc['items'] for s in it['series'])
                if not (has1 and has2):
                    raise WeightError('param_required', field='kind')
                content = build_compare_csv(doc, group_names=_group_names(payload),
                                            meta=_export_meta())
            else:
                content = build_datalog_weight_csv(doc, meta=_export_meta())
        except WeightError as exc:
            return weight_error_response(exc)
        data = content.encode('utf-8')
        export_type = 'weight_compare_csv' if kind == 'compare' else 'weight_datalog_csv'
        fname = render_export_filename(
            request.user, export_type, 'csv',
            {**base_export_context(request.user), 'filename': _first_stem(ctx['requests'])})
        artifact = persist_artifact(request.user, 'weight_export', fname, data,
                                    source_label=workspace_label(ctx['requests']))
        return artifact_file_response(artifact, fname, 'text/csv; charset=utf-8', data)
```

`apps/weight/urls.py` 重写：

```python
from django.urls import path

from .views_workspace import (
    WeightWorkspaceExportCsvView,
    WeightWorkspaceExportTrimTableView,
    WeightWorkspaceExportXlsxView,
    WeightWorkspaceParseView,
)

urlpatterns = [
    path('weight/workspace/parse/', WeightWorkspaceParseView.as_view(),
         name='weight-workspace-parse'),
    path('weight/workspace/export/xlsx/', WeightWorkspaceExportXlsxView.as_view(),
         name='weight-workspace-export-xlsx'),
    path('weight/workspace/export/trimtable/', WeightWorkspaceExportTrimTableView.as_view(),
         name='weight-workspace-export-trimtable'),
    path('weight/workspace/export/csv/', WeightWorkspaceExportCsvView.as_view(),
         name='weight-workspace-export-csv'),
]
```

- [ ] **Step 4: 模板四处同步 + 错误码 + hiddenimports**

`apps/common/export_naming.py`：两张表各追加：

```python
    'weight_trimtable': 'Weight_TrimTable_{filename}_{date}',
    'weight_report': 'Weight_Report_{filename}_{date}',
    'weight_compare_csv': 'Weight_Compare_{filename}_{date}',
    'weight_datalog_csv': 'Weight_Datalog_{filename}_{date}',
```
```python
    'weight_trimtable': ('filename', 'date', 'time', 'datetime', 'user'),
    'weight_report': ('filename', 'date', 'time', 'datetime', 'user'),
    'weight_compare_csv': ('filename', 'date', 'time', 'datetime', 'user'),
    'weight_datalog_csv': ('filename', 'date', 'time', 'datetime', 'user'),
```

`frontend/src/types/index.ts` 的 `ExportTypeKey` 追加 `| 'weight_trimtable' | 'weight_report' | 'weight_compare_csv' | 'weight_datalog_csv'`。

`frontend/src/constants/export-templates.ts` 的 `EXPORT_TEMPLATE_META` 追加：

```ts
  weight_trimtable: {
    label: 'Trim Table 导出',
    default: 'Weight_TrimTable_{filename}_{date}',
    extension: 'txt',
    variables: ['filename', 'date', 'time', 'datetime', 'user'],
  },
  weight_report: {
    label: '权重图示报告',
    default: 'Weight_Report_{filename}_{date}',
    extension: 'html',
    variables: ['filename', 'date', 'time', 'datetime', 'user'],
  },
  weight_compare_csv: {
    label: '权重对比 CSV',
    default: 'Weight_Compare_{filename}_{date}',
    extension: 'csv',
    variables: ['filename', 'date', 'time', 'datetime', 'user'],
  },
  weight_datalog_csv: {
    label: 'datalog 权重 CSV',
    default: 'Weight_Datalog_{filename}_{date}',
    extension: 'csv',
    variables: ['filename', 'date', 'time', 'datetime', 'user'],
  },
```

`frontend/src/utils/error.ts` 的 `ERROR_CODE_MAP` 追加：

```ts
  weight_unsupported_file: '无法识别的文件格式（支持 Trim Table / datalog / 权重表）',
  weight_datalog_no_header: 'datalog 缺少 [Data] 表头（Serial_No / Dut_No）',
  weight_no_trim_groups: 'datalog 表头里没有发现 Trim 组',
  weight_bad_encoding: '文件编码无法识别（仅支持 UTF-8 / GBK）',
  weight_missing_values: '存在缺失值，无法直接导出 Trim Table',
  weight_workspace_too_large: '权重工作区超出可处理范围',
  weight_untraceable: '导出溯源信息不完整，已拒绝导出',
```

`lq_dataprase.spec` 的 `_hiddenimports` 中把旧的 `'apps.weight.views'` / `'apps.weight.xlsx'` 两行替换为：
`'apps.weight.views_workspace'`、`'apps.weight.parser'`、`'apps.weight.source_model'`、`'apps.weight.units'`、
`'apps.weight.stats'`、`'apps.weight.signflip'`、`'apps.weight.datalog'`、`'apps.weight.weight_table'`、
`'apps.weight.workspace'`、`'apps.weight.export_trimtable'`、`'apps.weight.export_csv'`、
`'apps.weight.xlsx_workspace'`。

- [ ] **Step 5: 删除旧契约并迁移引用方**

```bash
git rm apps/weight/views.py apps/weight/xlsx.py \
  test/backend/test_weight_api.py test/backend/test_weight_export_api.py \
  test/backend/test_weight_xlsx.py test/backend/test_weight_xlsx_chart.py
```

迁移四处引用：
1. `apps/personal/tests_activity.py::WeightParseActivityTests`：`url` 改 `/api/v1/weight/workspace/parse/`，
   `_post` 改为 multipart（`payload=json.dumps({'sources': [{'id': 's1', 'filename': 'trim_weight.csv', 'group': 1}], 'options': {}})` + `files=[SimpleUploadedFile('trim_weight.csv', WEIGHT_SINGLE.encode())]`，`format='multipart'`）；
   成功断言 `subject_key == 'weight:trim_weight.csv'` 保持不变（单文件 label = 文件名）；失败用例用坏内容文件（`b'no declaration\n'`）替换原 text。
2. `apps/personal/tests_quota.py`：`WEIGHT_EXPORT_URL` 改 `/api/v1/weight/workspace/export/xlsx/`；该文件所有用到它的 POST 改为 multipart
   （`payload` JSON：`sources + options + palette: ['']*8 + mean_color: '' + show_mean: false`，`files` 上传简单 TrimTable 文本），断言不变。
   `grep -n WEIGHT_EXPORT_URL apps/personal/tests_quota.py` 逐处改完。
3. `frontend/e2e/personal/personal-center.spec.ts::createWeightArtifact`：改
   `page.request.post('/api/v1/weight/workspace/export/xlsx/', { headers, multipart: { payload: JSON.stringify({ sources: [{ id: 's1', filename: `${stem}.csv`, group: 1 }], options: { exclude_outliers: false }, visible_items: null, visible_batches: null, show_mean: false, palette: Array(8).fill(''), mean_color: '' }), files: { name: `${stem}.csv`, mimeType: 'text/csv', buffer: fs.readFileSync(WEIGHT_FIXTURE) } } })`；
   其余（Content-Disposition 解析、.xlsx 断言）不动。
4. `apps/personal/quota.py` docstring 里的 `weight.WeightExportView` 改为 `weight.views_workspace`。

同步更新 `frontend/test/unit/exportTimeoutWiring.spec.ts`（Task 9 改 API 后该用例若已更新则跳过）：
把 `weightApi.export({...})` 改为 `weightApi.exportXlsx(new FormData())`，断言 config 不变。

- [ ] **Step 6: 跑后端相关全套 + 前端单测**

Run:
```bash
python manage.py test test.backend.test_weight_parser test.backend.test_weight_stats \
  test.backend.test_weight_signflip test.backend.test_weight_datalog test.backend.test_weight_table \
  test.backend.test_weight_workspace test.backend.test_weight_workspace_api \
  test.backend.test_weight_exports test.backend.test_weight_fixture apps.personal.tests_activity \
  apps.personal.tests_quota
cd frontend && npx vitest run
```
Expected: 全绿。

- [ ] **Step 7: 提交**

```bash
git add -A apps/weight apps/personal frontend/src/constants/export-templates.ts \
  frontend/src/types/index.ts frontend/src/utils/error.ts frontend/test/unit/exportTimeoutWiring.spec.ts \
  frontend/e2e/personal/personal-center.spec.ts lq_dataprase.spec test/backend/test_weight_exports.py
git commit -m "feat(weight): workspace export endpoints, templates and legacy removal"
```

---

### Task 15: 前端对比总览、统计与质量面板、导出菜单与 TrimTable 缺失二次确认

**Files:**
- Modify: `frontend/src/pages/weight/weightWorkspaceTypes.ts`（追加 `CompareMetrics` / `compareMetrics` / `COMPARE_DIFF_THRESHOLD_PCT`）
- Create: `frontend/src/pages/weight/components/WeightCompareOverview.vue`、`WeightStatsTable.vue`、`WeightQualityPanel.vue`
- Modify: `frontend/src/pages/weight/components/WeightWorkspaceCard.vue`、`frontend/src/pages/weight/WeightPlotPage.vue`
- Test: `frontend/test/unit/weightWorkspace.spec.ts`（追加 compareMetrics 用例）

**Interfaces:**
- `compareMetrics(item) -> { n1, n2, maxAbsDiff, meanAbsDiff, maxRelDiffPct } | null`
  （两组都至少一条系列且至少一个 code 双侧有均值才返回；Δ = 组2 − 组1，相对差异按 `|Δ|/max(|组1|,|组2|)*100`）
- `WeightCompareOverview.vue` props `{ doc; groupNames }`；emits `open(itemIndex)`、`export-csv`；
  `data-testid="weight-compare-overview"`，`weight-compare-card` 带 `:data-item`，
  `weight-compare-only-diff` 复选框，`weight-export-compare-csv` 按钮
- `WeightStatsTable.vue` props `{ doc; mode; groupNames; visibleBatches }`；`data-testid="weight-stats-table"`，
  Item 选择器 `data-testid="weight-stats-item"`
- `WeightQualityPanel.vue` props `{ doc; excludeOutliers; busy }`，emit `toggle-outliers`；
  `data-testid="weight-quality-panel"`，离群开关 `weight-outlier-switch`（`role="switch"`）
- 导出菜单（`WeightWorkspaceCard.vue`）：触发按钮 `data-testid="weight-export-menu"`，菜单项
  `weight-export-xlsx` / `weight-export-trimtable` / `weight-export-trimtable-g1` / `weight-export-trimtable-g2` /
  `weight-export-compare-csv` / `weight-export-datalog-csv`；emits `export-trimtable(scope)` 等
- 页面页签：`chart | table | stats | compare`；`compare` 仅 `mode === 'compare'` 时出现；点击对比卡片跳回图表并确保该项可见

- [ ] **Step 1: 追加失败测试**（`frontend/test/unit/weightWorkspace.spec.ts` 末尾）

```ts
import { compareMetrics } from '../../src/pages/weight/weightWorkspaceTypes'

describe('compareMetrics', () => {
  it('computes max/mean abs diff and max relative diff', () => {
    const scope = (mean: (number | null)[]) => ({
      mean,
      stats: { n: mean.map(() => 1), mean, std: mean.map(() => null),
        min: mean, max: mean, missing: mean.map(() => 0) },
      flip: null,
    })
    const item = {
      name: 'A', width: 2, unit: '', flip_hint: null, excluded_chips: [],
      series: [
        { name: 'a', display: 'a', source_id: 's1', group: 1 as const, values: [0.1, 0.2], decimals: 5 },
        { name: 'b', display: 'b', source_id: 's2', group: 2 as const, values: [0.3, 0.5], decimals: 5 },
      ],
      combined: scope([0.2, 0.35]),
      groups: { '1': scope([0.1, 0.2]), '2': scope([0.3, 0.5]) },
    }
    const m = compareMetrics(item)!
    expect(m.n1).toBe(1)
    expect(m.n2).toBe(1)
    expect(m.maxAbsDiff).toBeCloseTo(0.3)
    expect(m.meanAbsDiff).toBeCloseTo(0.25)
    expect(m.maxRelDiffPct).toBeCloseTo(66.6667, 2)
  })
  it('returns null when one group has no data', () => {
    const scope = (mean: (number | null)[]) => ({
      mean,
      stats: { n: mean.map(() => 1), mean, std: mean.map(() => null),
        min: mean, max: mean, missing: mean.map(() => 0) },
      flip: null,
    })
    const item = {
      name: 'A', width: 1, unit: '', flip_hint: null, excluded_chips: [],
      series: [{ name: 'a', display: 'a', source_id: 's1', group: 1 as const, values: [0.1], decimals: 5 }],
      combined: scope([0.1]), groups: { '1': scope([0.1]), '2': scope([null]) },
    }
    expect(compareMetrics(item)).toBeNull()
  })
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd frontend && npx vitest run test/unit/weightWorkspace.spec.ts`
Expected: FAIL（`compareMetrics` 未导出）

- [ ] **Step 3: 实现纯辅助**（`weightWorkspaceTypes.ts` 追加）

```ts
export interface CompareMetrics {
  n1: number
  n2: number
  maxAbsDiff: number
  meanAbsDiff: number
  maxRelDiffPct: number
}

export const COMPARE_DIFF_THRESHOLD_PCT = 0.5

export function compareMetrics(item: WeightItemDto): CompareMetrics | null {
  const n1 = item.series.filter((s) => s.group === 1).length
  const n2 = item.series.filter((s) => s.group === 2).length
  if (!n1 || !n2) return null
  const m1 = item.groups['1'].mean
  const m2 = item.groups['2'].mean
  let maxAbs = 0
  let sumAbs = 0
  let count = 0
  let maxRel = 0
  for (let b = 0; b < item.width; b++) {
    const a = m1[b]
    const c = m2[b]
    if (a == null || c == null) continue
    const ad = Math.abs(c - a)
    sumAbs += ad
    count++
    if (ad > maxAbs) maxAbs = ad
    const scale = Math.max(Math.abs(a), Math.abs(c))
    if (scale > 1e-12) maxRel = Math.max(maxRel, (ad / scale) * 100)
  }
  if (!count) return null
  return { n1, n2, maxAbsDiff: maxAbs, meanAbsDiff: sumAbs / count, maxRelDiffPct: maxRel }
}
```

- [ ] **Step 4: 新建三个面板组件**

`WeightCompareOverview.vue`：

```vue
<script setup lang="ts">
import { computed, ref } from 'vue'
import type { GroupNames, WeightItemDto, WeightWorkspaceDocDto } from '../weightWorkspaceTypes'
import { COMPARE_DIFF_THRESHOLD_PCT, compareMetrics, groupLabel } from '../weightWorkspaceTypes'
import { formatWeightLabel } from '../weightChartOption'

const props = defineProps<{ doc: WeightWorkspaceDocDto; groupNames: GroupNames }>()
const emit = defineEmits<{ (e: 'open', itemIndex: number): void; (e: 'export-csv'): void }>()
const onlyDiff = ref(false)

interface Card { index: number; item: WeightItemDto; m: NonNullable<ReturnType<typeof compareMetrics>> }
const cards = computed<Card[]>(() => {
  const out: Card[] = []
  props.doc.items.forEach((item, index) => {
    const m = compareMetrics(item)
    if (!m) return
    if (onlyDiff.value && m.maxRelDiffPct < COMPARE_DIFF_THRESHOLD_PCT) return
    out.push({ index, item, m })
  })
  return out
})
const g1 = computed(() => groupLabel(props.groupNames, 1))
const g2 = computed(() => groupLabel(props.groupNames, 2))
</script>

<template>
  <section class="weight-compare" data-testid="weight-compare-overview">
    <header class="compare-head">
      <label class="compare-filter">
        <input v-model="onlyDiff" type="checkbox" data-testid="weight-compare-only-diff">
        仅看差异 ≥ {{ COMPARE_DIFF_THRESHOLD_PCT }}% 的 Item
      </label>
      <button type="button" data-testid="weight-export-compare-csv" @click="emit('export-csv')">
        导出对比 CSV
      </button>
    </header>
    <p v-if="!cards.length" class="compare-empty">当前过滤条件下没有可对比的测试项（两组需同时有数据）。</p>
    <div class="compare-grid">
      <button v-for="c in cards" :key="c.index" type="button" class="compare-card"
              data-testid="weight-compare-card" :data-item="c.item.name" @click="emit('open', c.index)">
        <span class="compare-name">{{ c.item.name }}</span>
        <span class="compare-n">{{ g1 }} N={{ c.m.n1 }} · {{ g2 }} N={{ c.m.n2 }}</span>
        <span class="compare-diff">max|Δ| {{ formatWeightLabel(c.m.maxAbsDiff) }}</span>
        <span class="compare-diff">mean|Δ| {{ formatWeightLabel(c.m.meanAbsDiff) }}</span>
        <span class="compare-diff">最大相对差异 {{ c.m.maxRelDiffPct.toFixed(2) }}%</span>
      </button>
    </div>
  </section>
</template>
```

`<style scoped>` 用 token 排版（grid `repeat(auto-fill, minmax(220px, 1fr))`；卡片 `background: var(--card)`、`border: 1px solid var(--border)`、hover `border-color: var(--brand)`）。

`WeightStatsTable.vue`：

```vue
<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { GroupNames, WeightWorkspaceDocDto } from '../weightWorkspaceTypes'
import { groupLabel } from '../weightWorkspaceTypes'
import { formatWeightLabel } from '../weightChartOption'

const props = defineProps<{
  doc: WeightWorkspaceDocDto
  mode: 'single' | 'compare'
  groupNames: GroupNames
  visibleBatches: number[]
}>()
const selected = ref(0)
watch(() => props.doc, () => { selected.value = 0 })

const options = computed(() => props.doc.items.map((it, i) => ({ label: it.name, value: i })))
const item = computed(() => props.doc.items[selected.value] ?? props.doc.items[0])

interface StatsRow {
  code: number
  n: number; mean: string; std: string; min: string; max: string; missing: number
  n2?: number; mean2?: string; std2?: string; min2?: string; max2?: string; missing2?: number
  delta?: string
}

const rows = computed<StatsRow[]>(() => {
  const it = item.value
  if (!it) return []
  const out: StatsRow[] = []
  for (let b = 0; b < it.width; b++) {
    if (props.mode === 'single') {
      const s = it.combined.stats
      out.push({
        code: b, n: s.n[b], mean: formatWeightLabel(s.mean[b]),
        std: formatWeightLabel(s.std[b]), min: formatWeightLabel(s.min[b]),
        max: formatWeightLabel(s.max[b]), missing: s.missing[b],
      })
    } else {
      const s1 = it.groups['1'].stats
      const s2 = it.groups['2'].stats
      const a = s1.mean[b], c = s2.mean[b]
      out.push({
        code: b,
        n: s1.n[b], mean: formatWeightLabel(a), std: formatWeightLabel(s1.std[b]),
        min: formatWeightLabel(s1.min[b]), max: formatWeightLabel(s1.max[b]), missing: s1.missing[b],
        n2: s2.n[b], mean2: formatWeightLabel(c), std2: formatWeightLabel(s2.std[b]),
        min2: formatWeightLabel(s2.min[b]), max2: formatWeightLabel(s2.max[b]), missing2: s2.missing[b],
        delta: a != null && c != null ? formatWeightLabel(c - a) : '',
      })
    }
  }
  return out
})
const g1 = computed(() => groupLabel(props.groupNames, 1))
const g2 = computed(() => groupLabel(props.groupNames, 2))
function fmt(v: string) { return v === '' ? '—' : v }
</script>

<template>
  <section class="weight-stats" data-testid="weight-stats-table">
    <el-select v-model="selected" data-testid="weight-stats-item" :options="options" />
    <el-table :data="rows" max-height="480" size="small" border>
      <el-table-column prop="code" label="Code" width="76" fixed="left" />
      <template v-if="mode === 'single'">
        <el-table-column prop="n" label="N" width="70" />
        <el-table-column label="均值"><template #default="{ row }">{{ fmt(row.mean) }}</template></el-table-column>
        <el-table-column label="σ"><template #default="{ row }">{{ fmt(row.std) }}</template></el-table-column>
        <el-table-column label="最小"><template #default="{ row }">{{ fmt(row.min) }}</template></el-table-column>
        <el-table-column label="最大"><template #default="{ row }">{{ fmt(row.max) }}</template></el-table-column>
        <el-table-column prop="missing" label="缺失" width="70" />
      </template>
      <template v-else>
        <el-table-column :label="`${g1} N`" width="80"><template #default="{ row }">{{ row.n }}</template></el-table-column>
        <el-table-column :label="`${g1} 均值`"><template #default="{ row }">{{ fmt(row.mean) }}</template></el-table-column>
        <el-table-column :label="`${g1} σ`"><template #default="{ row }">{{ fmt(row.std) }}</template></el-table-column>
        <el-table-column :label="`${g1} 最小`"><template #default="{ row }">{{ fmt(row.min) }}</template></el-table-column>
        <el-table-column :label="`${g1} 最大`"><template #default="{ row }">{{ fmt(row.max) }}</template></el-table-column>
        <el-table-column :label="`${g1} 缺失`" width="90"><template #default="{ row }">{{ row.missing }}</template></el-table-column>
        <el-table-column :label="`${g2} N`" width="80"><template #default="{ row }">{{ row.n2 }}</template></el-table-column>
        <el-table-column :label="`${g2} 均值`"><template #default="{ row }">{{ fmt(row.mean2) }}</template></el-table-column>
        <el-table-column :label="`${g2} σ`"><template #default="{ row }">{{ fmt(row.std2) }}</template></el-table-column>
        <el-table-column :label="`${g2} 最小`"><template #default="{ row }">{{ fmt(row.min2) }}</template></el-table-column>
        <el-table-column :label="`${g2} 最大`"><template #default="{ row }">{{ fmt(row.max2) }}</template></el-table-column>
        <el-table-column :label="`${g2} 缺失`" width="90"><template #default="{ row }">{{ row.missing2 }}</template></el-table-column>
        <el-table-column label="Δ(均值)"><template #default="{ row }">{{ fmt(row.delta) }}</template></el-table-column>
      </template>
    </el-table>
  </section>
</template>
```

`WeightQualityPanel.vue`：

```vue
<script setup lang="ts">
import { computed } from 'vue'
import type { WeightWorkspaceDocDto } from '../weightWorkspaceTypes'

const props = defineProps<{
  doc: WeightWorkspaceDocDto
  excludeOutliers: boolean
  busy: boolean
}>()
const emit = defineEmits<{ (e: 'toggle-outliers'): void }>()

const c = computed(() => props.doc.counters)
const consistency = computed(() => props.doc.quality.item_consistency)
const missingBadSources = computed(() =>
  consistency.value.per_source.filter((p) => p.missing.length))
const excluded = computed(() =>
  props.doc.items.filter((it) => it.excluded_chips.length)
    .map((it) => ({ name: it.name, chips: it.excluded_chips })))
const patterns = computed(() => props.doc.quality.missing_patterns)
</script>

<template>
  <section class="weight-quality" data-testid="weight-quality-panel">
    <h3 class="q-title">数据质量</h3>
    <div class="q-summary">
      <span data-testid="weight-quality-filtered">无效值剔除 {{ c.filtered_values }}</span>
      <span>缺失单元格 {{ c.missing_cells }}</span>
      <span>项 {{ c.items }} · 系列 {{ c.series }}</span>
    </div>
    <div class="q-row">
      <button type="button" role="switch" class="q-switch"
              data-testid="weight-outlier-switch"
              :aria-checked="excludeOutliers" :disabled="busy"
              @click="emit('toggle-outliers')">离群剔除（IQR，上限 10%）</button>
      <ul v-if="excluded.length" class="q-excluded">
        <li v-for="e in excluded" :key="e.name">{{ e.name }}: {{ e.chips.join(', ') }}</li>
      </ul>
    </div>
    <div v-if="consistency.inconsistent" class="q-warn" data-testid="weight-consistency-warn">
      <div>跨源 Item 不一致：</div>
      <ul>
        <li v-for="p in missingBadSources" :key="p.source_id">
          {{ p.name }} 缺少 {{ p.missing.length }} 项：{{ p.missing.join('、') }}
        </li>
      </ul>
    </div>
    <div v-if="patterns.length" class="q-missing">
      <div class="q-sub">缺失形态（按芯片聚合）</div>
      <el-table :data="patterns" max-height="320" size="small" border>
        <el-table-column prop="chip" label="芯片" width="140" />
        <el-table-column prop="source_id" label="来源" width="100" />
        <el-table-column prop="full_items" label="整项缺失" width="100" />
        <el-table-column prop="partial_items" label="部分缺失" width="100" />
        <el-table-column prop="missing_cells" label="缺失单元格" width="110" />
      </el-table>
    </div>
  </section>
</template>
```

- [ ] **Step 5: 导出菜单与页面四页签**

`WeightWorkspaceCard.vue`：
- 把原「导出 Excel」按钮替换为 `<el-dropdown trigger="click" @command="(cmd) => $emit('export-command', cmd)">`，触发按钮文案「导出 ▾」（`data-testid="weight-export-menu"`）；菜单项（`<el-dropdown-item command="xlsx" data-testid="weight-export-xlsx">导出 Excel</el-dropdown-item>` 等）：
  - `xlsx` → `导出 Excel`
  - `trimtable-all` → `导出 Trim Table（全部）`（`weight-export-trimtable`）
  - `trimtable-1` / `trimtable-2`（仅 `isCompareMode(doc)` 时渲染；文案 `导出 Trim Table（{{ groupLabel(groupNames, g) }}）`，`weight-export-trimtable-g1` / `-g2`）
  - `compare-csv` → `导出对比 CSV`（非对比模式 disabled，`weight-export-compare-csv`）
  - `datalog-csv` → `导出 datalog 权重 CSV`（`doc.sources.some(s => s.kind === 'datalog')` 才启用，`weight-export-datalog-csv`）
- emits 增 `export-command`（把 command 字符串交给页面路由到 `useWeightWorkspace` 对应方法）；`isCompareMode`/`groupLabel` 从 types 导入。
- 开关/文件清单/组名保留。

`WeightPlotPage.vue`：
- import `ElMessageBox`（element-plus）、`WeightCompareOverview`、`WeightStatsTable`、`WeightQualityPanel`、`DataAnalysis`、`Connection`（`@element-plus/icons-vue`）、`compareMetrics`、`groupLabel`。
- `type View = 'chart' | 'table' | 'stats' | 'compare'`；`const view = ref<View>('chart')`；
  `watch(mode, (m) => { if (m !== 'compare' && view.value === 'compare') view.value = 'chart' })`；
  `const compareCount = computed(() => doc.value ? doc.value.items.filter((it) => compareMetrics(it)).length : 0)`。
- tabs 增两页（pane 加 `v-if="mode === 'compare'"` 到 compare pane 上）：
  - `<el-tab-pane name="stats">` label `DataAnalysis` 图标 + `统计与质量<span class="tab-badge">{{ doc.items.length }}</span>`
  - `<el-tab-pane name="compare" v-if="mode === 'compare'">` label `Connection` 图标 + `对比总览<span class="tab-badge">{{ compareCount }}</span>`
- 主体：
  - `<main v-if="view === 'stats'" class="weight-stats-view" data-testid="weight-stats-view">` 内 `<WeightStatsTable :doc="doc" :mode="mode" :group-names="groupNames" :visible-batches="visibleBatches" />` + `<WeightQualityPanel :doc="doc" :exclude-outliers="store.excludeOutliers" :busy="busy" @toggle-outliers="ws.toggleOutliers" />`
  - `<section v-if="view === 'compare'">` `<WeightCompareOverview :doc="doc" :group-names="groupNames" @open="jumpToItem" @export-csv="ws.exportCsv('compare')" />`
- 事件：
  ```ts
  function jumpToItem(itemIndex: number) {
    if (!visible.value.includes(itemIndex)) store.visible = [...visible.value, itemIndex]
    view.value = 'chart'
  }
  async function onExportCommand(cmd: string) {
    if (cmd === 'xlsx') return ws.exportXlsx()
    if (cmd === 'compare-csv') return ws.exportCsv('compare')
    if (cmd === 'datalog-csv') return ws.exportCsv('datalog_weight')
    const scope = cmd === 'trimtable-1' ? 1 : cmd === 'trimtable-2' ? 2 : 'all'
    if (cmd.startsWith('trimtable')) {
      const r = await ws.exportTrimTable(false, scope)
      if (r !== 'missing') return
      try {
        await ElMessageBox.confirm(
          '存在缺失 code（缺失值会写为 NAN，不会填 0）。确认仍要导出？',
          '导出 Trim Table', { type: 'warning', confirmButtonText: '仍要导出', cancelButtonText: '取消' },
        )
      } catch { return }
      await ws.exportTrimTable(true, scope)
    }
  }
  ```
  卡上 `@export-command="onExportCommand"`（删旧的 `@export-xlsx` 接线）。
- `<style scoped>` 补 `.weight-stats-view { display: flex; flex-direction: column; gap: 14px; }`。

（Task 11 的 e2e 不含导出段，本任务不改 e2e；xlsx/TrimTable/对比 CSV 的菜单下载断言统一在 Task 16 增补。）

- [ ] **Step 6: 验证**

Run:
```bash
cd frontend && npx vitest run test/unit/weightWorkspace.spec.ts test/unit/weightChartOption.spec.ts && npm run build
```
Expected: 全绿；构建无类型错误。

- [ ] **Step 7: 提交**

```bash
git add -A frontend/src/pages/weight frontend/src/utils/error.ts frontend/test/unit/weightWorkspace.spec.ts
git commit -m "feat(weight): add compare overview, stats/quality panels and export menu"
```

---

### Task 16: e2e 扩展（对比总览、统计与质量、Excel / TrimTable / 对比 CSV 下载）

**Files:**
- Modify: `frontend/e2e/weight/weight-plot.spec.ts`（第一条用例在「清空工作区」之前插入下段）

- [ ] **Step 1: 在第一条用例的下钻断言之后、`weight-clear-all` 之前插入**

```ts
    // 对比总览页签（仅双组非空时出现）：BG 同时含两组数据 → 1 张对比卡
    const compareTab = page.getByRole('tab', { name: /^对比总览/ })
    await expect(compareTab).toBeVisible()
    await compareTab.click()
    await expect(page.getByTestId('weight-compare-overview')).toBeVisible()
    const compareCard = page.getByTestId('weight-compare-card')
    await expect(compareCard).toHaveCount(1)
    await expect(compareCard).toHaveAttribute('data-item', 'BG')
    await expect(compareCard).toContainText('max|Δ|')
    await page.getByTestId('weight-compare-only-diff').check()
    await expect(compareCard).toHaveCount(1)
    await compareCard.click()
    await expect(page.getByRole('tab', { name: /^图表/ })).toHaveClass(/is-active/)
    await expect(bgChart).toBeVisible()

    // 统计与质量页签：默认选中第 1 项（WT0001，宽 16 → 16 行）；离群开关触发重新解析
    const statsTab = page.getByRole('tab', { name: /^统计与质量/ })
    await statsTab.click()
    await expect(page.getByTestId('weight-stats-table')).toBeVisible()
    await expect(page.getByTestId('weight-quality-panel')).toBeVisible()
    await expect(page.locator('[data-testid="weight-stats-table"] .el-table__row')).toHaveCount(16)
    await expect(page.getByTestId('weight-quality-filtered')).toBeVisible()
    const outlierSwitch = page.getByTestId('weight-outlier-switch')
    await expect(outlierSwitch).toHaveAttribute('aria-checked', 'false')
    await outlierSwitch.click()
    await expect(outlierSwitch).toHaveAttribute('aria-checked', 'true')
    await expect(page.locator('[data-testid="weight-stats-table"] .el-table__row')).toHaveCount(16)

    // 导出 Excel / Trim Table / 对比 CSV（菜单项；waitForEvent 必须先注册）
    const dlXlsx = page.waitForEvent('download', { timeout: 30_000 })
    await page.getByTestId('weight-export-menu').click()
    await page.getByTestId('weight-export-xlsx').click()
    expect((await dlXlsx).suggestedFilename())
      .toMatch(/^Weight_Plot_trim_weight_ci_\d{8}\.xlsx$/)

    const dlTrim = page.waitForEvent('download', { timeout: 30_000 })
    await page.getByTestId('weight-export-menu').click()
    await page.getByTestId('weight-export-trimtable').click()
    expect((await dlTrim).suggestedFilename())
      .toMatch(/^Weight_TrimTable_trim_weight_ci_\d{8}\.txt$/)

    const dlCmp = page.waitForEvent('download', { timeout: 30_000 })
    await page.getByTestId('weight-export-menu').click()
    await page.getByTestId('weight-export-compare-csv').click()
    expect((await dlCmp).suggestedFilename())
      .toMatch(/^Weight_Compare_trim_weight_ci_\d{8}\.csv$/)
```

- [ ] **Step 2: 定向跑 e2e + 提交**

Run（确认端口空闲后）：
```bash
cd frontend && E2E_SKIP_BUILD=1 npx playwright test e2e/weight/weight-plot.spec.ts --project=P1 --workers=1
```
Expected: 2 passed。

```bash
git add frontend/e2e/weight/weight-plot.spec.ts
git commit -m "test(weight): cover compare overview, stats/quality and extra exports in e2e"
```

批次 3 收口：后端 weight 相关套件 + `apps.personal.tests_activity` + `apps.personal.tests_quota` + `cd frontend && npx vitest run && npm run lint:e2e && npm run build` 全绿。

---

## 批次 4：HTML 报告与收口

### Task 17: `reportBuilder.ts`（纯函数）+ `reportSsr.ts`（ECharts SSR）+ T2 测试

**Files:**
- Create: `frontend/src/pages/weight/reportBuilder.ts`、`frontend/src/pages/weight/reportSsr.ts`
- Test: `frontend/test/unit/reportBuilder.spec.ts`

**Interfaces:**
- `ReportInput { title; doc; groupNames; visibleItems: number[]; svgs: ReportChartSvg[]; generatedAt; toolVersion? }`
- `ReportChartSvg { itemIndex: number; overviewSvg: string; detailSvg: string }`
- `escapeHtml(value: unknown) -> string`（`& < > " '` 五字符）
- `buildReportHtml(input: ReportInput) -> string`（单文件 HTML，含内联 `<style>` 与 `<script>`；
  标题/Item 名/组名/源文件名/单位全部经 `escapeHtml`；SVG 为受信任产物直接内嵌；
  单组无差异筛选；双组含 `#report-only-diff` 复选框且卡片/详情带 `data-diff-pct`）
- `renderSvg(option, width, height) -> string`（离屏 `echarts.init(null, undefined, { renderer:'svg', ssr:true, width, height })` + `renderToSVGString()`）
- `renderReportSvgs(doc, visibleItems, groupNames, theme) -> ReportChartSvg[]`
  （overview 360×180 无图例；detail 720×300 有图例；口径同页面三态）

- [ ] **Step 1: 写失败测试** `frontend/test/unit/reportBuilder.spec.ts`

```ts
import { describe, expect, it } from 'vitest'
import { buildReportHtml, escapeHtml } from '../../src/pages/weight/reportBuilder'
import { renderSvg } from '../../src/pages/weight/reportSsr'
import type { WeightWorkspaceDocDto } from '../../src/pages/weight/weightWorkspaceTypes'

function mkScope(mean: (number | null)[]) {
  return {
    mean,
    stats: { n: mean.map(() => 1), mean, std: mean.map(() => null),
      min: mean, max: mean, missing: mean.map(() => 0) },
    flip: null,
  }
}

function mkDoc(compare: boolean): WeightWorkspaceDocDto {
  const series = [
    { name: 'BG', display: 'BG', source_id: 's1', group: 1 as const, values: [0.1, 0.2], decimals: 5 },
    ...(compare ? [{ name: 'BG(2)', display: 'BG(2)', source_id: 's2', group: 2 as const,
      values: [0.3, 0.5], decimals: 5 }] : []),
  ]
  return {
    sources: [
      { id: 's1', name: 'old.txt', kind: 'trimtable', group: 1, ok: true,
        hash: 'a'.repeat(64), error: null, series_count: 1, dut_count: null,
        items: ['BG'], filtered_values: 2 },
      ...(compare ? [{ id: 's2', name: 'new.txt', kind: 'trimtable' as const, group: 2 as const,
        ok: true, hash: 'b'.repeat(64), error: null, series_count: 1, dut_count: null,
        items: ['BG'], filtered_values: 0 }] : []),
    ],
    items: [{
      name: 'BG', width: 2, unit: 'V', flip_hint: null, excluded_chips: [], series,
      combined: mkScope([0.2, 0.35]),
      groups: { '1': mkScope([0.1, 0.2]), '2': mkScope(compare ? [0.3, 0.5] : [null, null]) },
    }],
    code_max: 1,
    counters: { items: 1, series: series.length, dut: 0, filtered_values: 2, missing_cells: 0 },
    quality: {
      item_consistency: { item_count: 1, inconsistent: false, per_source: [], partial_items: [] },
      missing_patterns: [],
    },
  }
}

const SVGS = [{ itemIndex: 0, overviewSvg: '<svg id="ov"></svg>', detailSvg: '<svg id="dt"></svg>' }]

describe('reportBuilder', () => {
  it('escapeHtml escapes the five characters', () => {
    expect(escapeHtml(`<a href="x" title='y'>&</a>`))
      .toBe('&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;&amp;&lt;/a&gt;')
  })

  it('single-group report has provenance, svgs, mean table, search and print css', () => {
    const html = buildReportHtml({
      title: 'BG 报告', doc: mkDoc(false), groupNames: { 1: '', 2: '' },
      visibleItems: [0], svgs: SVGS, generatedAt: '2026-12-15T10:00:00+08:00',
      toolVersion: '2.0.0',
    })
    expect(html).toContain('<!doctype html>')
    expect(html).toContain('<title>BG 报告</title>')
    expect(html).toContain('生成时间：2026-12-15T10:00:00+08:00')
    expect(html).toContain('工具版本：2.0.0')
    expect(html).toContain('old.txt')
    expect(html).toContain('a'.repeat(16))
    expect(html).toContain('内嵌原始数据，外发前确认保密要求')
    expect(html).toContain('<svg id="ov"></svg>')
    expect(html).toContain('<svg id="dt"></svg>')
    expect(html).toContain('<th>均值</th>')
    expect(html).toContain('id="report-search"')
    expect(html).toContain('@media print')
    expect(html).toContain('A4 landscape')
    expect(html).not.toContain('report-only-diff')
  })

  it('compare report adds diff filter and Δ row with group names', () => {
    const html = buildReportHtml({
      title: '对比', doc: mkDoc(true), groupNames: { 1: '旧版', 2: '新版' },
      visibleItems: [0], svgs: SVGS, generatedAt: '2026-12-15T10:00:00+08:00',
    })
    expect(html).toContain('id="report-only-diff"')
    expect(html).toContain('<th>旧版 均值</th>')
    expect(html).toContain('<th>新版 均值</th>')
    expect(html).toContain('<th>Δ</th>')
    expect(html).toContain('data-diff-pct="66.6')
  })

  it('escapes user-controlled text everywhere', () => {
    const doc = mkDoc(false)
    doc.items[0].name = '<img src=x onerror=alert(1)>'
    doc.items[0].unit = 'V"<x>'
    doc.sources[0].name = '<b>evil</b>'
    const html = buildReportHtml({
      title: '</title><script>alert(1)</script>', doc, groupNames: { 1: '', 2: '' },
      visibleItems: [0], svgs: SVGS, generatedAt: '2026-12-15T00:00:00Z',
    })
    expect(html).not.toContain('<script>alert(1)')
    expect(html).not.toContain('<img src=x onerror=alert(1)>')
    expect(html).not.toContain('<b>evil</b>')
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;')
  })
})

describe('reportSsr', () => {
  it('renders an offscreen svg without a DOM container', () => {
    const svg = renderSvg({
      animation: false,
      xAxis: { type: 'value' },
      yAxis: { type: 'value' },
      series: [{ type: 'line', data: [[0, 1], [1, 2]] }],
    } as any, 320, 180)
    expect(svg.startsWith('<svg')).toBe(true)
    expect(svg).toContain('</svg>')
  })
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd frontend && npx vitest run test/unit/reportBuilder.spec.ts`
Expected: FAIL（模块不存在）

- [ ] **Step 3: 实现** `frontend/src/pages/weight/reportBuilder.ts`

```ts
/** 静态可打印 HTML 报告组装（纯函数，spec §7.5）。所有用户可控文本必须经过 escapeHtml。 */
import type { GroupNames, WeightItemDto, WeightWorkspaceDocDto } from './weightWorkspaceTypes'
import { compareMetrics, groupLabel, isCompareMode } from './weightWorkspaceTypes'
import { formatWeightLabel } from './weightChartOption'

export const REPORT_TOOL_VERSION = '2.0.0'
export const REPORT_CONFIDENTIALITY = '内嵌原始数据，外发前确认保密要求'
export const REPORT_DIFF_THRESHOLD_PCT = 0.5

export interface ReportChartSvg {
  itemIndex: number
  overviewSvg: string
  detailSvg: string
}

export interface ReportInput {
  title: string
  doc: WeightWorkspaceDocDto
  groupNames: GroupNames
  visibleItems: number[]
  svgs: ReportChartSvg[]
  generatedAt: string
  toolVersion?: string
}

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function meanTableHtml(item: WeightItemDto, compare: boolean, groupNames: GroupNames): string {
  const codes = Array.from({ length: item.width }, (_, b) => `<th>${b}</th>`).join('')
  const row = (label: string, values: (number | null)[]) =>
    `<tr><th>${escapeHtml(label)}</th>${values
      .map((v) => `<td>${escapeHtml(formatWeightLabel(v))}</td>`).join('')}</tr>`
  let rows: string
  if (compare) {
    const m1 = item.groups['1'].mean
    const m2 = item.groups['2'].mean
    const diff = Array.from({ length: item.width }, (_, b) => {
      const a = m1[b]
      const c = m2[b]
      return a != null && c != null ? c - a : null
    })
    rows = row(`${groupLabel(groupNames, 1)} 均值`, m1)
      + row(`${groupLabel(groupNames, 2)} 均值`, m2)
      + row('Δ', diff)
  } else {
    rows = row('均值', item.combined.mean)
  }
  return `<table class="mean-table"><thead><tr><th>Item / Code</th>${codes}</tr></thead>`
    + `<tbody>${rows}</tbody></table>`
}

const STYLE = `
*{box-sizing:border-box}body{margin:0;padding:24px;font-family:system-ui,"Segoe UI",sans-serif;color:#1f2937;background:#fff}
h1{font-size:20px;margin:0 0 8px}h2{font-size:16px;margin:20px 0 10px}h3{font-size:13px;margin:0 0 6px}/* @type-scale-one-off 静态报告打印样式（独立 HTML，不随应用主题） */
.report-head{border-bottom:1px solid #d1d5db;padding-bottom:12px;margin-bottom:8px}
.confidential{color:#b45309;font-size:12px;margin:4px 0}/* @type-scale-one-off 静态报告打印样式（独立 HTML，不随应用主题） */
.provenance{display:flex;flex-wrap:wrap;gap:4px 18px;padding:0;margin:8px 0;list-style:none;font-size:12px;color:#4b5563}/* @type-scale-one-off 静态报告打印样式（独立 HTML，不随应用主题） */
.sources{font-size:12px;color:#4b5563}/* @type-scale-one-off 静态报告打印样式（独立 HTML，不随应用主题） */
.toolbar{display:flex;gap:14px;align-items:center;margin-top:10px;font-size:12px}/* @type-scale-one-off 静态报告打印样式（独立 HTML，不随应用主题） */
.overview-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:10px}
.overview-card{display:block;border:1px solid #d1d5db;border-radius:6px;padding:8px;text-decoration:none;color:inherit;break-inside:avoid}
.overview-card svg,.item-detail svg{width:100%;height:auto;display:block}
.item-detail{border:1px solid #d1d5db;border-radius:6px;padding:12px;margin:12px 0;break-inside:avoid}
.mean-table{border-collapse:collapse;margin-top:10px;font-size:11px;width:100%}/* @type-scale-one-off 静态报告打印样式（独立 HTML，不随应用主题） */
.mean-table th,.mean-table td{border:1px solid #e5e7eb;padding:2px 5px;text-align:right;white-space:nowrap}
.mean-table th:first-child{text-align:left}
@media print{@page{size:A4 landscape;margin:10mm}body{padding:0}.toolbar{display:none}.overview-grid{grid-template-columns:repeat(3,1fr)}a{color:inherit}}
`

const SCRIPT = `(function(){var s=document.getElementById('report-search');var d=document.getElementById('report-only-diff');var els=Array.prototype.slice.call(document.querySelectorAll('[data-item]'));function apply(){var q=((s&&s.value)||'').trim().toLowerCase();var on=!!(d&&d.checked);els.forEach(function(el){var name=(el.getAttribute('data-item')||'').toLowerCase();var pct=parseFloat(el.getAttribute('data-diff-pct')||'');var show=(!q||name.indexOf(q)>=0)&&(!on||pct>=0.5);el.style.display=show?'':'none';});}if(s)s.addEventListener('input',apply);if(d)d.addEventListener('change',apply);})();`

export function buildReportHtml(input: ReportInput): string {
  const { doc, groupNames, svgs } = input
  const title = escapeHtml(input.title || 'Trim Weight 报告')
  const compare = isCompareMode(doc)
  const svgBy = new Map(svgs.map((s) => [s.itemIndex, s]))
  const items = input.visibleItems
    .map((index) => ({ index, item: doc.items[index] }))
    .filter((x): x is { index: number; item: WeightItemDto } => !!x.item)
  const okSources = doc.sources.filter((s) => s.ok)
  const sourceRows = okSources.map((s) =>
    `<li>${escapeHtml(s.name)} · ${escapeHtml(s.kind)} · <code>${escapeHtml(s.hash.slice(0, 16))}</code></li>`).join('')
  const excluded = doc.items.reduce((n, it) => n + it.excluded_chips.length, 0)
  const basis = compare ? '双组均值分别计算' : '全部曲线'
  const pctOf = (item: WeightItemDto) =>
    compare ? (compareMetrics(item)?.maxRelDiffPct ?? '') : ''
  const overview = items.map(({ index, item }) => {
    const s = svgBy.get(index)
    return `<a class="overview-card" href="#item-${index}" data-item="${escapeHtml(item.name)}"`
      + ` data-diff-pct="${escapeHtml(pctOf(item))}"><h3>${escapeHtml(item.name)}</h3>`
      + `${s?.overviewSvg ?? ''}</a>`
  }).join('\n')
  const details = items.map(({ index, item }) => {
    const s = svgBy.get(index)
    const unit = item.unit ? ` (${escapeHtml(item.unit)})` : ''
    return `<article class="item-detail" id="item-${index}" data-item="${escapeHtml(item.name)}"`
      + ` data-diff-pct="${escapeHtml(pctOf(item))}"><h3>${escapeHtml(item.name)}${unit}</h3>`
      + `${s?.detailSvg ?? ''}${meanTableHtml(item, compare, groupNames)}</article>`
  }).join('\n')
  const diffFilter = compare
    ? `<label class="diff-filter"><input id="report-only-diff" type="checkbox"> 仅看差异 ≥ ${REPORT_DIFF_THRESHOLD_PCT}% 的 Item</label>`
    : ''
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>${title}</title>
<style>${STYLE}</style>
</head>
<body>
<header class="report-head">
  <h1>${title}</h1>
  <p class="confidential">⚠ ${REPORT_CONFIDENTIALITY}</p>
  <ul class="provenance">
    <li>生成时间：${escapeHtml(input.generatedAt)}</li>
    <li>工具版本：${escapeHtml(input.toolVersion ?? REPORT_TOOL_VERSION)}</li>
    <li>样本数：${doc.counters.series} 条曲线</li>
    <li>参与均值：${basis}</li>
    <li>异常剔除：${doc.counters.filtered_values} 个值（|v| ≥ 1e30）</li>
    <li>离群剔除：${excluded} 条</li>
    <li>缺失单元格：${doc.counters.missing_cells}</li>
  </ul>
  <details class="sources"><summary>源文件（${okSources.length}）</summary><ul>${sourceRows}</ul></details>
  <div class="toolbar">
    <input id="report-search" type="search" placeholder="搜索测试项…" aria-label="搜索测试项">
    ${diffFilter}
  </div>
</header>
<main>
  <section class="overview"><h2>全体概览</h2><div class="overview-grid">${overview}</div></section>
  <section class="details"><h2>逐项详情</h2>${details}</section>
</main>
<script>${SCRIPT}</script>
</body>
</html>`
}
```

实现 `frontend/src/pages/weight/reportSsr.ts`：

```ts
/** ECharts SSR：离屏渲染 SVG（唯一允许绕过 useChart/initEchartsWhenReady 的例外，spec §7.5）。 */
import * as echarts from 'echarts'
import type { EChartsOption } from 'echarts'
import { buildItemOption } from './weightChartOption'
import type { ItemBuildOptions } from './weightChartOption'
import type { GroupNames, WeightWorkspaceDocDto } from './weightWorkspaceTypes'
import { isCompareMode } from './weightWorkspaceTypes'
import type { ReportChartSvg } from './reportBuilder'

export interface SsrTheme {
  colors: string[]
  meanColor: string
  textColor: string
  axisLineColor: string
  splitLineColor?: string
  labelColor?: string
}

export function renderSvg(option: EChartsOption, width: number, height: number): string {
  const chart = echarts.init(null as unknown as HTMLElement, undefined, {
    renderer: 'svg', ssr: true, width, height,
  })
  try {
    chart.setOption(option)
    return chart.renderToSVGString()
  } finally {
    chart.dispose()
  }
}

export function renderReportSvgs(
  doc: WeightWorkspaceDocDto,
  visibleItems: number[],
  groupNames: GroupNames,
  theme: SsrTheme,
): ReportChartSvg[] {
  const mode: 'single' | 'compare' = isCompareMode(doc) ? 'compare' : 'single'
  const out: ReportChartSvg[] = []
  for (const itemIndex of visibleItems) {
    const item = doc.items[itemIndex]
    if (!item) continue
    const base: ItemBuildOptions = {
      mode,
      showMean: true,
      showLegend: false,
      showRawLines: mode === 'single' && item.series.length <= 4,
      overlays: [],
      groupNames,
      colors: theme.colors,
      meanColor: theme.meanColor,
      textColor: theme.textColor,
      axisLineColor: theme.axisLineColor,
      splitLineColor: theme.splitLineColor,
      labelColor: theme.labelColor,
      titleText: item.name,
      itemColor: theme.colors[0],
    }
    out.push({
      itemIndex,
      overviewSvg: renderSvg(buildItemOption(item, { ...base, showLegend: false }), 360, 180),
      detailSvg: renderSvg(buildItemOption(item, { ...base, showLegend: true }), 720, 300),
    })
  }
  return out
}
```

注意：若 `renderSvg` 的 node 环境用例因 echarts 版本差异无法在 vitest 跑通，先核对 `echarts` 版本是否支持 SSR（5.3+）；仍不行则该用例改 `it.skip` 并在 Task 18 的 e2e 里以报告下载 + 含 `<svg` 断言兜底，同时在本任务说明中记录原因。

- [ ] **Step 4: 跑测试确认通过**

Run: `cd frontend && npx vitest run test/unit/reportBuilder.spec.ts && npm run build`
Expected: OK

- [ ] **Step 5: 提交**

```bash
git add frontend/src/pages/weight/reportBuilder.ts frontend/src/pages/weight/reportSsr.ts \
  frontend/test/unit/reportBuilder.spec.ts
git commit -m "feat(weight): add static printable HTML report builder and SSR renderer"
```

---

### Task 18: 报告导出端点 + 页面接线 + e2e 报告下载

**Files:**
- Modify: `apps/weight/views_workspace.py`（追加 `WeightWorkspaceExportReportView` 与 `MAX_REPORT_HTML`）
- Modify: `apps/weight/urls.py`（追加 report 路由）
- Modify: `frontend/src/pages/weight/composables/useWeightWorkspace.ts`（追加 `exportReport`）
- Modify: `frontend/src/pages/weight/components/WeightWorkspaceCard.vue`（报告标题输入 + 菜单项）
- Modify: `frontend/src/pages/weight/WeightPlotPage.vue`（`reportTitle` 状态 + `report` 命令）
- Modify: `frontend/e2e/weight/weight-plot.spec.ts`（追加报告下载断言）
- Test: `test/backend/test_weight_exports.py`（追加 ReportEndpointTests）

**Interfaces:**
- `POST /api/v1/weight/workspace/export/report/`：HTML 走 multipart 文件分片 `report`（UTF-8，非空、必须含 `<html`、
  字节数 ≤ `MAX_REPORT_HTML = 30*1024*1024`；payload 仅带可选 `title`；大 HTML 放 payload 会触发 Django 2.5MB 字段上限 500）；
  校验 envelope/quota/parse_workspace 后按 `weight_report` 模板命名、`persist_artifact` 登记并返回
  `text/html; charset=utf-8` 字节流
- `useWeightWorkspace().exportReport(title: string) -> Promise<boolean>`
  （`renderReportSvgs(doc, store.visible, store.groupNames, theme)` → `buildReportHtml` → `weightApi.exportReport`；失败设 `store.errorText` 返回 false）
- 卡片 props 增 `reportTitle: string`，emit 增 `update:report-title`；菜单命令 `report`（`data-testid="weight-export-report"`）
- 标题输入 `data-testid="weight-report-title"`（空则回退 `'Trim Weight 报告'`）

- [ ] **Step 1: 追加失败测试**（`test/backend/test_weight_exports.py` 追加）

```python
REPORT_URL = '/api/v1/weight/workspace/export/report/'
HTML = '<!doctype html><html><body><h1>R</h1></body></html>'


class ReportEndpointTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(username='w-report', password='x-pass-12345678')
        self.client = APIClient()
        self.client.force_authenticate(user=self.user)

    def _post(self, html, extra=None):
        payload = {
            'sources': [{'id': 's1', 'filename': 'f1.csv', 'group': 1}],
            'options': {}, 'title': '报告', **(extra or {}),
        }
        data = {'payload': json.dumps(payload),
                'files': [SimpleUploadedFile('f1.csv', OLD, content_type='text/plain')],
                'report': SimpleUploadedFile('report.html', html.encode('utf-8'),
                                             content_type='text/html')}
        return self.client.post(REPORT_URL, data=data, format='multipart')

    def test_report_happy_passes_html_and_registers_artifact(self):
        r = self._post(HTML)
        self.assertEqual(r.status_code, 200)
        self.assertIn('text/html', r['Content-Type'])
        self.assertEqual(r.content.decode('utf-8'), HTML)
        self.assertIn('.html', r['Content-Disposition'])
        self.assertEqual(Artifact.objects.count(), 1)

    def test_report_guards(self):
        for bad in ('', '<div>no html tag</div>'):
            r = self._post(bad)
            self.assertEqual(r.status_code, 400, bad)
        with mock.patch('apps.weight.views_workspace.MAX_REPORT_HTML', 10):
            r = self._post(HTML)
            self.assertEqual(r.status_code, 400)
            self.assertEqual(r.json()['code'], 'weight_workspace_too_large')
```

（文件头补 `from unittest import mock`。）

- [ ] **Step 2: 跑测试确认失败**

Run: `python manage.py test test.backend.test_weight_exports`
Expected: FAIL（404）

- [ ] **Step 3: 后端实现**

`apps/weight/views_workspace.py` 追加：

```python
MAX_REPORT_HTML = 30 * 1024 * 1024


class WeightWorkspaceExportReportView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        err, ctx = parse_envelope(request)
        if err is not None:
            return err
        payload = ctx['payload']
        report_file = request.FILES.get('report') if hasattr(request, 'FILES') else None
        if report_file is not None:
            if report_file.size is not None and report_file.size > MAX_REPORT_HTML:
                return error_response('weight_workspace_too_large', None, which='report_html',
                                      limit=MAX_REPORT_HTML, actual=report_file.size)
            try:
                html = report_file.read().decode('utf-8')
            except UnicodeDecodeError:
                return bad_input(field='report_html')
        else:
            html = payload.get('report_html')
        if not isinstance(html, str) or not html or '<html' not in html.lower():
            return bad_input(field='report_html')
        if len(html) > MAX_REPORT_HTML:
            return error_response('weight_workspace_too_large', None, which='report_html',
                                  limit=MAX_REPORT_HTML, actual=len(html))
        title = payload.get('title', '')
        if not isinstance(title, str):
            return bad_input(field='title')
        resp = quota_exceeded_response(request.user)
        if resp:
            return resp
        try:
            parse_workspace(ctx['requests'], ctx['blobs'],
                            exclude_outliers=ctx['exclude_outliers'])
        except WeightError as exc:
            return weight_error_response(exc)
        data = html.encode('utf-8')
        fname = render_export_filename(
            request.user, 'weight_report', 'html',
            {**base_export_context(request.user), 'filename': _first_stem(ctx['requests'])})
        artifact = persist_artifact(request.user, 'weight_export', fname, data,
                                    source_label=workspace_label(ctx['requests']))
        return artifact_file_response(artifact, fname, 'text/html; charset=utf-8', data)
```

`apps/weight/urls.py` 追加：

```python
from .views_workspace import (..., WeightWorkspaceExportReportView)
    path('weight/workspace/export/report/', WeightWorkspaceExportReportView.as_view(),
         name='weight-workspace-export-report'),
```

- [ ] **Step 4: 前端接线**

说明：导出菜单只在 `doc` 存在（页面已挂载、ECharts 运行时随 bundle 同步可用）时可用；SSR 用离屏实例
（`echarts.init(null, …)`）同步出 SVG，不经过面向 DOM 容器的 `initEchartsWhenReady`，与 spec §7.5 的
「就绪后再渲染」等价落地。

`useWeightWorkspace.ts` 追加 import 与函数并加入 return：

```ts
import { buildReportHtml, REPORT_TOOL_VERSION } from '../reportBuilder'
import { renderReportSvgs } from '../reportSsr'

  async function exportReport(title: string): Promise<boolean> {
    if (!store.doc) return false
    store.busy = true
    try {
      const svgs = renderReportSvgs(store.doc, store.visible, store.groupNames, {
        colors: colors.value.seriesColors,
        meanColor: colors.value.textColor,
        textColor: colors.value.textColor,
        axisLineColor: colors.value.axisLineColor,
        splitLineColor: colors.value.splitLineColor,
        labelColor: colors.value.titleColor,
      })
      const html = buildReportHtml({
        title,
        doc: store.doc,
        groupNames: store.groupNames,
        visibleItems: store.visible,
        svgs,
        generatedAt: new Date().toISOString(),
        toolVersion: REPORT_TOOL_VERSION,
      })
      const form = buildWorkspaceForm(store.sources, { ...baseExtras(), title })
      form.append('report', new Blob([html], { type: 'text/html' }), 'report.html')
      await saveBlob(await weightApi.exportReport(form), 'weight-report.html')
      return true
    } catch (e) {
      store.errorText = await describeExportError(e)
      return false
    } finally {
      store.busy = false
    }
  }
```
return 对象补 `exportReport`。

`WeightWorkspaceCard.vue`：
- props 增 `reportTitle: string`；emits 增 `update:report-title` 与 `export-command`（若 Task 15 已统一为 export-command 则沿用）。
- 操作条加输入框：
  `<el-input :model-value="reportTitle" data-testid="weight-report-title" placeholder="报告标题（默认 Trim Weight 报告）" @update:model-value="(v) => $emit('update:report-title', v)" />`
- 下拉菜单追加 `<el-dropdown-item command="report" data-testid="weight-export-report">导出 HTML 报告</el-dropdown-item>`。

`WeightPlotPage.vue`：
- `const reportTitle = ref('')`；卡上 `:report-title="reportTitle" @update:report-title="(v) => (reportTitle = v)"`。
- `onExportCommand` 追加：`if (cmd === 'report') return void ws.exportReport(reportTitle.value.trim() || 'Trim Weight 报告')`。

- [ ] **Step 5: e2e 追加报告下载断言（`weight-plot.spec.ts`，放在对比 CSV 下载之后）**

```ts
    const dlReport = page.waitForEvent('download', { timeout: 30_000 })
    await page.getByTestId('weight-export-menu').click()
    await page.getByTestId('weight-export-report').click()
    expect((await dlReport).suggestedFilename())
      .toMatch(/^Weight_Report_trim_weight_ci_\d{8}\.html$/)
```

- [ ] **Step 6: 验证并提交**

Run:
```bash
python manage.py test test.backend.test_weight_exports
cd frontend && npx vitest run && npm run build
E2E_SKIP_BUILD=1 npx playwright test e2e/weight/weight-plot.spec.ts --project=P1 --workers=1
```
Expected: 后端 OK；vitest 全绿；build 通过；e2e 2 passed。

```bash
git add -A apps/weight frontend/src/pages/weight frontend/e2e/weight/weight-plot.spec.ts \
  test/backend/test_weight_exports.py
git commit -m "feat(weight): wire static HTML report export end to end"
```

---

### Task 19: 收口（打包注册守卫、双主题、介绍书、全量门禁、任务记录）

**Files:**
- Create: `test/backend/test_weight_packaging.py`（`PackagingTests`；不并入 `test_weight_exports.py`，避免触碰 600 行上限——
  若 Task 18 结束时 `test_weight_exports.py` 已超 600 行，把端点用例拆到 `test/backend/test_weight_endpoints_api.py` 并在提交里注明）
- Modify: `docs/intro/`（相关章节 + `.vitepress/theme/data.ts` / `features/index.ts` / `guide/11-versions.md`）
- Modify: `frontend/e2e/theme/night-visibility.spec.ts`（若权重条目选择器因改版失效则修正）
- Modify: `docs/tasks/todo.md`（追加任务条目与 review 段落）

- [ ] **Step 1: 打包模块注册守卫测试**（新建 `test/backend/test_weight_packaging.py`，文件头按 `test_weight_api.py` 的 bootstrap：
  `sys.path.insert` + `DJANGO_SETTINGS_MODULE=config.settings.unit` + `django.setup()` + `from django.test import TestCase` + `import os`）

```python
class PackagingTests(TestCase):
    def test_weight_modules_registered_in_pyinstaller_spec(self):
        from pathlib import Path
        root = Path(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
        spec = (root / 'lq_dataprase.spec').read_text(encoding='utf-8')
        for py in (root / 'apps' / 'weight').glob('*.py'):
            if py.name in ('__init__.py',):
                continue
            mod = f'apps.weight.{py.stem}'
            ok = f"'{mod}'" in spec or f'"{mod}"' in spec
            self.assertTrue(ok, f'{mod} 未登记进 lq_dataprase.spec 的 _hiddenimports')

    def test_stale_views_and_xlsx_hiddenimports_removed(self):
        from pathlib import Path
        root = Path(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
        spec = (root / 'lq_dataprase.spec').read_text(encoding='utf-8')
        self.assertNotIn("'apps.weight.views'", spec)
        self.assertNotIn("'apps.weight.xlsx'", spec)
```

Run: `python manage.py test test.backend.test_weight_packaging` → OK。

- [ ] **Step 2: 双主题核对**

1. 检查 `frontend/e2e/theme/night-visibility.spec.ts` 中权重页条目：若引用已删除的 testid/类名，按新契约修正
   （保留 `weight-chart`、`weight-source-list`、`weight-tabs`）。
2. 手工/截图核对 light 与 night 两套主题：工作区卡文件清单、组名输入、三态图表、下钻、三个新面板、下拉菜单。
   新增 DOM 颜色必须用 `var(--…)` token；发现硬编码色补回 token（如缺语义色，用既有 `--danger`/`--warn` 类 token，不新增裸色值）。
3. Run（nights 定向）：
   `cd frontend && E2E_SKIP_BUILD=1 npx playwright test e2e/theme/night-visibility.spec.ts --project=P1 --workers=1`
   Expected: passed。

- [ ] **Step 3: 介绍书同步（`docs/intro/`）**

- `grep -rn "权重画图\|Trim Weight\|weight" docs/intro/ --include="*.md" --include="*.ts" --include="*.vue"` 找出全部提及处。
- 更新内容要点：输入支持「Trim Table (.txt/.csv) / ATE datalog (.csv) / 权重表 (.csv/.xlsx)」；
  双组对比（组1/组2、自定义组名、对比总览与 Δ）；统计与质量（N/σ/min/max/缺失、IQR 离群、无效值剔除）；
  导出（Excel / Trim Table / 对比 CSV / datalog 权重 CSV / HTML 图示报告）；翻转为 flip@N 注释；
  隐私提示（报告内嵌原始数据）。
- `guide/11-versions.md` 时间线追加本功能一行。
- Run: `node scripts/intro/check.mjs` → 必须 `PASS`。

- [ ] **Step 4: 全量门禁**

Run（先 `netstat -ano | grep LISTENING` 确认端口空闲）：
```bash
python manage.py test test.backend
node scripts/e2e_pool.mjs --slots=4
cd frontend && npm run test:unit && npm run lint:e2e && npm run build
```
Expected: 后端全套绿；池 `RESULT:` 末行绿（按 testing-gates §1 取结论行）；unit/lint/build 绿。跑完确认端口释放。

- [ ] **Step 5: 夹具与仓库卫生核对**

```bash
git status --porcelain --untracked-files=all | wc -l    # 与预期新增文件数一致
git log --diff-filter=A --name-only origin/master..HEAD | grep -Ei '^Data/|Trim_Weight' || echo CLEAN
grep -rnE "BPD[0-9A-Z]|2573BG|IREF_10uA|RealPath" test/fixtures/weight test/backend/test_weight*.py scripts/ apps/weight || echo NO_REAL_IDS
```
Expected: 新增文件数符合预期；`CLEAN`；`NO_REAL_IDS`（夹具/脚本里无真实标识符）。

- [ ] **Step 6: 更新 `docs/tasks/todo.md`**

在文末追加本任务条目（形如 `# 任务：Trim Weight 工作台 v2（2026-12-15，feat/trimweight-workbench）`），
列四批勾选清单与「review」段落，写明：各后端套件例数/结果、vitest 例数、build/lint 结果、
e2e weight 定向与全量池结论行、介绍书 check 结果、打包注册守卫结果、跳过的项与原因。

- [ ] **Step 7: 提交收口**

```bash
git add -A test/backend frontend/e2e/theme docs/intro docs/tasks/todo.md
git commit -m "docs(weight): close out trimweight workbench v2 (intro, theme, gates)"
```

（不 push、不合并 master；合并与推送等用户明确指令。）

---

## Self-Review 记录

- **Spec coverage**：spec §3（协议/数据模型/边界/错误码）→ Task 6/7/14/18；§4（解析）→ Task 3/4/5；§5（统计/flip/质量）→ Task 1/2/6；§6（前端）→ Task 8/9/10/15；§7（输出）→ Task 12/13/14/17/18；§8（安全）→ Task 17 转义 + Task 19 卫生核对；§9（测试/门禁）→ 各任务 T1/T2/T3 步骤 + Task 19；§10（文件）→ 全表覆盖（新增 `source_model.py`/`views_workspace.py`/`xlsx_workspace.py`/`reportSsr.ts`，替代原 `views.py`/`xlsx.py` 的拆分，已同步 hiddenimports）；§11（四批）→ 批次 1（Task 1–7）/ 2（8–11）/ 3（12–16）/ 4（17–19）；§12（风险）→ Task 17 SSR 验证、Task 19 打包/夹具核对、Task 14 存量契约迁移。
- **类型一致性**：`SourceSeries.decimals`（Task 3）→ workspace series `decimals`（Task 6）→ `WeightItemSeriesDto.decimals`（Task 8）→ xlsx `_write_detail` 读取（Task 13）全链路一致；`OverlaySeries`/`ItemBuildOptions`/`buildItemOption`（Task 8）→ Task 10 组件消费一致；`parse_envelope` 返回 `ctx` 形状（Task 7）被 Task 14/18 导出视图复用；`weight_error_response`/`bad_input`/`workspace_label`/`_group_names`/`_first_stem` 均在 `views_workspace.py` 内定义后使用。

