# 分析排除规则与“仅本项 Fail”统计实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 为单文件分析增加会话级数据排除规则，并把 SITE、查看数据表头与仪表板 Fail 统一到“到达当前测试项且只有该项失败”的统计口径。

**Architecture:** 后端新增统一的 `exclusions` 解析/行过滤模块与纯函数式失败普查；所有单文件分析端点先排除再计算。SITE 开关只把 eligible mask 喂给 `compute_site_stats`；查看数据首包把普查计数并入 `col_meta`；仪表板用普查结果替换原 Fail 统计。前端新增排除规则纯函数、规则面板与右键入口，复用现有 store、composable 代际守卫和图表框选。

**Tech Stack:** Django 4.2 + DRF + pandas；Vue 3 + Pinia + TypeScript + Element Plus + ECharts；Playwright + Vitest。

**Spec:** `docs/superpowers/specs/2026-11-26-analysis-exclusions-only-item-fail-design.md`

## Global Constraints

- 统计口径以 Spec 为准：一行一颗芯片记录、不按 Serial 去重、测试顺序 = CSV 列顺序。
- `valid_count` 只含“到达当前测试项且当前值有限”；`only_item_fail_count` 是它的子集，±inf 不计“仅本项 Fail”。
- SITE 开关只改 SITE 表；直方图、统计卡、Mean/STD/CPK 与 `site_table_limits` 不变。
- 查看数据表头固定按整个文件计数；Pass/Fail/Site/列过滤不改变计数。
- 仪表板保持 11 列，原位改 Fail；不放宽其它统计列。
- 排除规则只作用于单文件分析；晶圆图、多文件、相关性、UPH、仪表板、查看数据、导出不继承。
- 排除规则不持久化；切测试项保留，切文件/换账号清空；源文件只读。
- 不改数据库 schema，不新增依赖。
- 单文件/后端源码不得超过 600 行；`SingleParamTab.vue`（589）、`DataBrowserAgGrid.vue`（600）、`analysis_views.py`（557）只做最小接线，新增逻辑进新文件。
- 所有 UI 同时维护 light/night，只用语义 CSS token；teleport 弹层必须带实例级 popper class。
- 工作树已有组合管理相关未提交改动；每笔提交只 `git add` 本任务列出的文件，禁止整目录 `git add .`。
- 每个任务先写失败测试，再实现并跑绿；提交前至少跑本任务列出的验证命令。
- 一条 Bash 命令只跑一个 Playwright 档位；判绿取日志末尾 `RESULT:` / 汇总行，不取 `$?`。
- 不 push。

---

## File Structure

### 后端

| 文件 | 责任 |
|---|---|
| `apps/analysis/services/data_services/exclusions.py`（新建） | `exclusions` 解析、校验、掩码构造、缓存键规范化 |
| `apps/analysis/views/_helpers.py` | `parse_and_apply_exclusions`；低 CPK 缓存键加入排除规则 |
| `apps/analysis/services/statistics/limits.py` | 失败上下文、`calculate_test_item_census`、`build_only_item_fail_mask` |
| `apps/analysis/services/statistics/__init__.py` | 导出普查函数 |
| `apps/analysis/services/data_services/histogram.py` | 把 SITE eligible mask 应用于 `compute_site_stats`，不改 stats/limits |
| `apps/analysis/views/analysis_views.py` | histogram 的 exclusions、普查 mask、`excluded_row_count` |
| `apps/analysis/views/param_actions.py` | serial / cpk / qq 应用排除 |
| `apps/analysis/views/statistics_views.py` | boxplot / site_stats 应用排除；site 开关 |
| `apps/datafiles/views/browse_views.py` | page1 `col_meta` 合并普查计数 |
| `apps/dashboard/services.py` | 仪表板统计项改由普查派生 |
| `apps/export/html_report/tables.py` | HTML 表头与 Top Fail 文案同步 |

### 前端

| 文件 | 责任 |
|---|---|
| `frontend/src/pages/analysis/exclusionRules.ts`（新建） | 规则类型、输入解析、标签、请求映射 |
| `frontend/src/pages/analysis/components/ExclusionRulesPanel.vue`（新建） | 排除面板、规则 chips、范围/序列号输入 |
| `frontend/src/pages/analysis/composables/useSingleExclusions.ts`（新建） | 文件切换清空规则、框选转范围规则 |
| `frontend/src/pages/analysis/singleParamTabControls.css`（新建） | 从 SingleParamTab 等价搬出的控件样式（600 行余量） |
| `frontend/src/stores/analysisTabs.ts` | single store 增加 `exclusionRules` / `siteOnlyItemFail` |
| `frontend/src/composables/useAsyncData.ts` | 暴露 `errorCode` 供全排除空态识别 |
| `frontend/src/utils/error.ts` | `empty_exclusions` 中文映射 |
| `frontend/src/pages/analysis/components/DataFilterSection.vue` | 挂载排除面板入口 |
| `frontend/src/pages/analysis/components/ChartContextMenu.vue` | 右键“排除选中数据” |
| `frontend/src/pages/analysis/composables/useChartBrushSelect.ts` | 暴露 `consumeSelection` |
| `frontend/src/pages/analysis/components/HistogramChart.vue` | 把直方图选区转成排除事件 |
| `frontend/src/pages/analysis/components/SingleParamTab.vue` | 最小接线：规则、SITE 开关、排除计数 |
| `frontend/src/pages/analysis/composables/useHistogram.ts` | 请求 exclusions/site 开关；返回 excludedRowCount |
| `frontend/src/pages/analysis/composables/useSerialDistribution.ts` | 请求 exclusions |
| `frontend/src/pages/analysis/composables/useQQPlot.ts` | 请求 exclusions |
| `frontend/src/pages/analysis/composables/useBoxPlot.ts` | 改 POST 并请求 exclusions |
| `frontend/src/api/analysis.ts` | `getBoxPlot` 改 POST body |
| `frontend/src/pages/analysis/composables/useTabFileParams.ts` | 参数列表快路径带 exclusions |
| `frontend/src/pages/analysis/composables/useSubsetPanels.ts`、`selectionGeometry.ts` | 子集请求带 exclusions；规则变化重载面板 |
| `frontend/src/pages/analysis/components/SiteStatsTable.vue` | SITE 设置齿轮与“仅此项 Fail” |
| `frontend/src/pages/data/components/browser/browserColumns.ts` | 三行表头与计数 tooltip |
| `frontend/src/pages/data/components/browser/data-browser-grid.css` | `.dp-header-3l` 第三行样式 |
| `frontend/src/pages/dashboard/components/TestItemOverviewSection.vue` | Fail 标签与 Top 10 文案 |

### 测试

| 文件 | 层 |
|---|---|
| `test/backend/test_analysis_exclusions.py`（新建） | T1 排除规则/端点矩阵 |
| `test/backend/test_fail_census.py`（新建） | T1 普查 |
| `test/backend/test_site_only_item_fail.py`（新建） | T1 histogram/site 口径 |
| `test/backend/test_browse_api.py`（修改） | T1 browse 首包 |
| `test/backend/test_dashboard_only_item_fail.py`（新建） | T1 仪表板/HTML |
| `frontend/test/unit/exclusionRules.spec.ts`（新建） | T2 纯函数 |
| `frontend/test/unit/browserColumns.spec.ts`（修改） | T2 三行表头 |
| `frontend/test/unit/{error,asyncDataAbortCoalesce,selectionGeometry}.spec.ts`（修改） | T2 错误码/请求映射 |
| `frontend/e2e/analysis/data-exclusions.spec.ts`（新建） | T3 排除接线 |
| `frontend/e2e/analysis/site-only-item-fail.spec.ts`（新建） | T3 SITE 开关 |
| `frontend/e2e/data/view-data-header.spec.ts`（修改） | T3 表头 |
| `frontend/e2e/data/view-data-header-counts.spec.ts`（新建） | T3 固定夹具计数 |
| `frontend/e2e/dashboard/dashboard.spec.ts`（修改） | T3 总览 |

---

## Task 1: 排除规则解析与请求级行过滤

**Files:**
- Create: `apps/analysis/services/data_services/exclusions.py`
- Modify: `apps/analysis/views/_helpers.py`
- Test: `test/backend/test_analysis_exclusions.py`

**Interfaces:**
- Produces:
  - `parse_exclusions(raw, df) -> (rules, mask, err)`
  - `exclusions_cache_key(rules) -> str`
  - `parse_and_apply_exclusions(request, df) -> (df_out, excluded_count, rules, err)`

- [ ] **Step 1: 写 parser 与 helper 的失败测试**

Create `test/backend/test_analysis_exclusions.py`:

```python
"""T1：统一排除规则的解析、校验与请求级行过滤。"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings.unit')

import django  # noqa: E402

django.setup()

import pandas as pd  # noqa: E402
from django.test import SimpleTestCase  # noqa: E402
from rest_framework.test import APIRequestFactory  # noqa: E402

from apps.analysis.services.data_services.exclusions import (  # noqa: E402
    exclusions_cache_key,
    parse_exclusions,
)
from apps.analysis.views._helpers import parse_and_apply_exclusions  # noqa: E402


def _frame():
    return pd.DataFrame({
        'Serial_No': [1, 2, 3, 4],
        'Site_No': ['1', '1', '2', '2'],
        'A': [1.0, 10.0, 2.0, 11.0],
        'SW_Bin': [1, 99, 1, 99],
    })


def _request(payload):
    return APIRequestFactory().post('/x', payload, format='json')


class ParseExclusionsTests(SimpleTestCase):
    def test_none_and_empty_list_are_noop(self):
        for raw in (None, '', []):
            rules, mask, err = parse_exclusions(raw, _frame())
            self.assertEqual(rules, [])
            self.assertIsNone(mask)
            self.assertIsNone(err)

    def test_value_range_is_inclusive_and_accepts_open_side(self):
        rules, mask, err = parse_exclusions(
            [{'kind': 'value_range', 'param': 'A', 'lo': 2.0, 'hi': 10.0}], _frame())
        self.assertIsNone(err)
        self.assertEqual(mask.tolist(), [False, True, True, False])
        _, mask_open, _ = parse_exclusions(
            [{'kind': 'value_range', 'param': 'A', 'lo': 10.0, 'hi': None}], _frame())
        self.assertEqual(mask_open.tolist(), [False, True, False, True])

    def test_serials_numeric_and_string_columns(self):
        df = _frame()
        _, mask, err = parse_exclusions([{'kind': 'serials', 'serials': [2, 4]}], df)
        self.assertIsNone(err)
        self.assertEqual(mask.tolist(), [False, True, False, True])
        df['Serial_No'] = ['S1', 'S2', 'S3', 'S4']
        _, mask_s, err = parse_exclusions(
            [{'kind': 'serials', 'serials': ['S2', 'S4'], 'serial_col': 'Serial_No'}], df)
        self.assertIsNone(err)
        self.assertEqual(mask_s.tolist(), [False, True, False, True])

    def test_rules_are_union(self):
        rules, mask, err = parse_exclusions([
            {'kind': 'serials', 'serials': [2]},
            {'kind': 'value_range', 'param': 'A', 'lo': 2.0, 'hi': 10.0},
        ], _frame())
        self.assertIsNone(err)
        self.assertEqual(len(rules), 2)
        self.assertEqual(mask.tolist(), [False, True, True, False])

    def test_json_string_request_form(self):
        _, mask, err = parse_exclusions(
            '[{"kind":"serials","serials":[3]}]', _frame())
        self.assertIsNone(err)
        self.assertEqual(mask.tolist(), [False, False, True, False])

    def test_invalid_forms_all_return_invalid_exclusions(self):
        bad = [
            {'kind': 'magic'},
            [1, 2],
            [{'kind': 'serials', 'serials': []}],
            [{'kind': 'serials', 'serials': [True]}],
            [{'kind': 'serials', 'serials': [float('inf')]}],
            [{'kind': 'serials', 'serials': [1], 'serial_col': 5}],
            [{'kind': 'value_range', 'param': 'NOPE', 'lo': 1, 'hi': 2}],
            [{'kind': 'value_range', 'param': 'A', 'lo': None, 'hi': None}],
            [{'kind': 'value_range', 'param': 'A', 'lo': 3, 'hi': 1}],
            [{'kind': 'value_range', 'param': 'A', 'lo': float('nan'), 'hi': 1}],
        ]
        for raw in bad:
            _, _, err = parse_exclusions(raw, _frame())
            self.assertIsNotNone(err, raw)
            self.assertEqual(err.status_code, 400)
            self.assertEqual(err.data['code'], 'invalid_exclusions')

    def test_no_serial_column_is_invalid(self):
        _, _, err = parse_exclusions(
            [{'kind': 'serials', 'serials': [1]}],
            _frame().drop(columns=['Serial_No']))
        self.assertEqual(err.data['code'], 'invalid_exclusions')

    def test_rule_cap_and_total_serial_cap(self):
        too_many = [{'kind': 'value_range', 'param': 'A', 'lo': 1, 'hi': 2}] * 51
        _, _, err = parse_exclusions(too_many, _frame())
        self.assertEqual(err.data['code'], 'invalid_exclusions')
        huge = [{'kind': 'serials', 'serials': list(range(100001))}]
        _, _, err = parse_exclusions(huge, _frame())
        self.assertEqual(err.data['code'], 'invalid_exclusions')

    def test_cache_key_is_order_insensitive_but_type_sensitive(self):
        a = [{'kind': 'serials', 'serials': [2, 1]}]
        b = [{'kind': 'serials', 'serials': [1, 2]}]
        c = [{'kind': 'serials', 'serials': ['1', '2']}]
        self.assertEqual(exclusions_cache_key(a), exclusions_cache_key(b))
        self.assertNotEqual(exclusions_cache_key(a), exclusions_cache_key(c))
        d = [
            {'kind': 'value_range', 'param': 'A', 'lo': 1.0, 'hi': 2.0},
            {'kind': 'serials', 'serials': [3]},
        ]
        e = list(reversed(d))
        self.assertEqual(exclusions_cache_key(d), exclusions_cache_key(e))


class ApplyExclusionsHelperTests(SimpleTestCase):
    def test_no_rules_returns_same_frame_and_zero(self):
        df = _frame()
        out, count, rules, err = parse_and_apply_exclusions(_request({}), df)
        self.assertIs(out, df)
        self.assertEqual(count, 0)
        self.assertEqual(rules, [])
        self.assertIsNone(err)

    def test_filters_and_counts(self):
        out, count, rules, err = parse_and_apply_exclusions(
            _request({'exclusions': [{'kind': 'serials', 'serials': [2, 4]}]}), _frame())
        self.assertIsNone(err)
        self.assertEqual(count, 2)
        self.assertEqual(out['Serial_No'].tolist(), [1, 3])
        self.assertEqual(len(rules), 1)

    def test_all_rows_excluded_is_structured_400(self):
        out, count, rules, err = parse_and_apply_exclusions(
            _request({'exclusions': [
                {'kind': 'value_range', 'param': 'A', 'lo': 0.0, 'hi': None}
            ]}), _frame())
        self.assertIsNone(out)
        self.assertEqual(count, 4)
        self.assertEqual(len(rules), 1)
        self.assertEqual(err.status_code, 400)
        self.assertEqual(err.data['code'], 'empty_exclusions')
```

- [ ] **Step 2: 跑测试确认红**

Run:
```bash
python manage.py test test.backend.test_analysis_exclusions -v 2
```
Expected: FAIL/ERROR with `No module named 'apps.analysis.services.data_services.exclusions'` and missing `parse_and_apply_exclusions`.

- [ ] **Step 3: 实现排除规则模块**

Create `apps/analysis/services/data_services/exclusions.py`:

```python
"""统一 exclusions 规则：校验、行级并集掩码与缓存键规范化。"""
import json
import math

import pandas as pd

from apps.analysis.services.statistics import get_1d_from, get_serial_column
from apps.common.errors import error_response

MAX_RULES = 50
MAX_TOTAL_SERIALS = 100_000


def _is_finite_number(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def _as_rule_list(raw):
    if raw is None or raw == '':
        return []
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except (TypeError, ValueError):
            return None
    return raw if isinstance(raw, list) else None


def _parse_serials_rule(item, serial_count):
    serials = item.get('serials')
    if not isinstance(serials, list) or not serials:
        return None, serial_count, error_response(
            'invalid_exclusions', 'serials 必须是非空数组')
    if serial_count + len(serials) > MAX_TOTAL_SERIALS:
        return None, serial_count, error_response(
            'invalid_exclusions', f'serials 合计不能超过 {MAX_TOTAL_SERIALS} 个')
    for s in serials:
        if isinstance(s, bool) or not isinstance(s, (int, float, str)):
            return None, serial_count, error_response(
                'invalid_exclusions', 'serials 元素只能是数值或字符串')
        if isinstance(s, float) and not math.isfinite(s):
            return None, serial_count, error_response(
                'invalid_exclusions', 'serials 不允许 NaN/inf')
    serial_col = item.get('serial_col')
    if serial_col is not None and (not isinstance(serial_col, str) or not serial_col):
        return None, serial_count, error_response(
            'invalid_exclusions', 'serial_col 必须是非空字符串')
    rule = {'kind': 'serials', 'serials': list(serials)}
    if serial_col:
        rule['serial_col'] = serial_col
    return rule, serial_count + len(serials), None


def _parse_range_rule(item, df):
    param = item.get('param')
    if not isinstance(param, str) or not param or param not in df.columns:
        return None, error_response('invalid_exclusions', 'value_range.param 必须是文件中的列')
    lo, hi = item.get('lo'), item.get('hi')
    for v in (lo, hi):
        if v is not None and not _is_finite_number(v):
            return None, error_response(
                'invalid_exclusions', 'value_range 边界必须是有限数或 null')
    if lo is None and hi is None:
        return None, error_response('invalid_exclusions', 'value_range 至少一侧有界')
    if lo is not None and hi is not None and lo > hi:
        return None, error_response('invalid_exclusions', 'value_range 下限不能大于上限')
    return {
        'kind': 'value_range',
        'param': param,
        'lo': float(lo) if lo is not None else None,
        'hi': float(hi) if hi is not None else None,
    }, None


def _serials_mask(df, rule):
    serial_col = get_serial_column(df, preferred=rule.get('serial_col'))
    if not serial_col:
        return None, error_response('invalid_exclusions', '该文件没有可用的序列列')
    col = get_1d_from(df, serial_col)
    if pd.api.types.is_numeric_dtype(col):
        wanted = pd.to_numeric(pd.Series(rule['serials']), errors='coerce').dropna()
        return pd.to_numeric(col, errors='coerce').isin(wanted), None
    return col.astype(str).isin([str(s) for s in rule['serials']]), None


def _range_mask(df, rule):
    values = pd.to_numeric(get_1d_from(df, rule['param']), errors='coerce')
    lo = rule['lo'] if rule['lo'] is not None else -math.inf
    hi = rule['hi'] if rule['hi'] is not None else math.inf
    return values.between(lo, hi)


def parse_exclusions(raw, df):
    parsed = _as_rule_list(raw)
    if parsed is None:
        return [], None, error_response(
            'invalid_exclusions', 'exclusions 必须是数组或 JSON 数组字符串')
    if len(parsed) > MAX_RULES:
        return [], None, error_response(
            'invalid_exclusions', f'exclusions 最多 {MAX_RULES} 条')
    rules = []
    serial_count = 0
    for item in parsed:
        if not isinstance(item, dict):
            return [], None, error_response('invalid_exclusions', '每条 exclusion 必须是对象')
        kind = item.get('kind')
        if kind == 'serials':
            rule, serial_count, err = _parse_serials_rule(item, serial_count)
        elif kind == 'value_range':
            rule, err = _parse_range_rule(item, df)
        else:
            rule, err = None, error_response(
                'invalid_exclusions', 'exclusion.kind 只能是 serials 或 value_range')
        if err is not None:
            return [], None, err
        rules.append(rule)
    if not rules:
        return [], None, None
    mask = pd.Series([False] * len(df.index), index=df.index, dtype=bool)
    for rule in rules:
        if rule['kind'] == 'serials':
            rule_mask, err = _serials_mask(df, rule)
            if err is not None:
                return [], None, err
        else:
            rule_mask = _range_mask(df, rule)
        mask = mask | rule_mask
    return rules, mask, None


def exclusions_cache_key(rules):
    canonical = []
    for rule in rules:
        if rule['kind'] == 'serials':
            canonical.append({
                'kind': 'serials',
                'serials': sorted(repr(s) for s in rule['serials']),
                'serial_col': rule.get('serial_col') or '',
            })
        else:
            canonical.append({
                'kind': 'value_range',
                'param': rule['param'],
                'lo': rule['lo'],
                'hi': rule['hi'],
            })
    canonical.sort(key=lambda x: json.dumps(x, sort_keys=True))
    return json.dumps(canonical, ensure_ascii=False, sort_keys=True, separators=(',', ':'))
```

Modify `apps/analysis/views/_helpers.py`:

```python
def parse_and_apply_exclusions(request, df):
    """请求级排除：返回过滤后的新帧、命中行数、规范化规则和结构化错误。"""
    from apps.analysis.services.data_services.exclusions import parse_exclusions

    raw = get_param(request, 'exclusions')
    rules, mask, err = parse_exclusions(raw, df)
    if err is not None:
        return None, 0, [], err
    if mask is None or not bool(mask.any()):
        return df, 0, rules, None
    excluded_count = int(mask.sum())
    out_df = df[~mask]
    if len(out_df) == 0:
        from apps.common.errors import error_response
        return None, excluded_count, rules, error_response(
            'empty_exclusions', '排除后没有剩余数据，请调整或清除排除规则')
    return out_df.copy(), excluded_count, rules, None
```

- [ ] **Step 4: 跑测试确认绿**

Run:
```bash
python manage.py test test.backend.test_analysis_exclusions -v 2
```
Expected: `OK`.

- [ ] **Step 5: 提交**

```bash
git add apps/analysis/services/data_services/exclusions.py apps/analysis/views/_helpers.py test/backend/test_analysis_exclusions.py
git commit -m "feat(analysis): add unified exclusion rule parser"
```

---

## Task 2: 失败普查纯函数

**Files:**
- Modify: `apps/analysis/services/statistics/limits.py`
- Modify: `apps/analysis/services/statistics/__init__.py`
- Test: `test/backend/test_fail_census.py`

**Interfaces:**
- Produces:
  - `calculate_test_item_census(df, metadata, fail_indices=None, fail_cells=None) -> dict[str, dict[str, int]]`
  - `build_only_item_fail_mask(df, metadata, param, fail_indices=None, fail_cells=None) -> pd.Series[bool]`
- Consumes: `detect_fail_data`, `get_columns_with_limits`, `get_bin_column_name`, `ensure_numeric`.

- [ ] **Step 1: 写失败测试**

Create `test/backend/test_fail_census.py`:

```python
"""T1：有效到达数与“仅本项 Fail”普查。"""
import copy
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings.unit')

import django  # noqa: E402

django.setup()

import pandas as pd  # noqa: E402
from django.test import SimpleTestCase  # noqa: E402

from apps.analysis.services.statistics import (  # noqa: E402
    build_only_item_fail_mask,
    calculate_test_item_census,
    detect_fail_data,
)


def _meta():
    return {
        'format': 'CTA8290D',
        'units': {'A': 'V', 'B': 'V', 'C': 'V', 'SW_Bin': ''},
        'mins': {'A': '0', 'B': '0', 'C': '0', 'SW_Bin': ''},
        'maxs': {'A': '2', 'B': '2', 'C': '2', 'SW_Bin': ''},
    }


def _main_frame():
    return pd.DataFrame({
        'Site_No': ['1'] * 50 + ['2'] * 50,
        'SW_Bin': [99] * 94 + [1] * 6,
        'A': [3.0] * 70 + [1.0] * 30,
        'B': [1.0] * 70 + [3.0] * 24 + [1.0] * 6,
        'C': [1.0] * 100,
    })


class CensusTests(SimpleTestCase):
    def test_fixed_100_row_example(self):
        df = _main_frame()
        census = calculate_test_item_census(df, _meta())
        self.assertEqual(census['A'], {'valid_count': 100, 'only_item_fail_count': 70})
        self.assertEqual(census['B'], {'valid_count': 30, 'only_item_fail_count': 24})
        self.assertEqual(census['C'], {'valid_count': 6, 'only_item_fail_count': 0})
        mask = build_only_item_fail_mask(df, _meta(), 'B')
        self.assertEqual(int(mask.sum()), 30)
        self.assertTrue(mask.iloc[70:100].all())
        self.assertFalse(mask.iloc[:70].any())

    def test_multi_fail_is_not_only_item(self):
        df = pd.DataFrame({
            'SW_Bin': [99, 99, 1],
            'A': [3.0, 1.0, 1.0],
            'B': [3.0, 3.0, 1.0],
            'C': [1.0, 1.0, 1.0],
        })
        census = calculate_test_item_census(df, _meta())
        self.assertEqual(census['A']['only_item_fail_count'], 0)
        self.assertEqual(census['B']['only_item_fail_count'], 1)
        self.assertEqual(census['C']['valid_count'], 1)

    def test_bin_only_rows_are_excluded_from_valid(self):
        df = pd.DataFrame({
            'SW_Bin': [99, 1],
            'A': [1.0, 1.0],
            'B': [1.0, 1.0],
            'C': [1.0, 1.0],
        })
        census = calculate_test_item_census(df, _meta())
        for param in ('A', 'B', 'C'):
            self.assertEqual(census[param], {'valid_count': 1, 'only_item_fail_count': 0})

    def test_inf_fail_is_not_only_item_and_not_valid(self):
        df = pd.DataFrame({
            'SW_Bin': [99],
            'A': [1.0],
            'B': [float('inf')],
            'C': [1.0],
        })
        census = calculate_test_item_census(df, _meta())
        self.assertEqual(census['B'], {'valid_count': 0, 'only_item_fail_count': 0})
        self.assertEqual(census['A']['valid_count'], 1)

    def test_no_fail_frame(self):
        df = pd.DataFrame({
            'SW_Bin': [1, 1],
            'A': [1.0, 1.0],
            'B': [1.0, 1.0],
        })
        census = calculate_test_item_census(df, _meta())
        self.assertEqual(census['A'], {'valid_count': 2, 'only_item_fail_count': 0})
        self.assertEqual(census['B'], {'valid_count': 2, 'only_item_fail_count': 0})

    def test_shared_fail_cells_are_not_mutated(self):
        df = pd.DataFrame({'SW_Bin': [99, 1], 'A': [3.0, 1.0], 'B': [1.0, 1.0]})
        fail_indices, _cols, fail_cells = detect_fail_data(df, _meta())
        before = copy.deepcopy((list(fail_indices), dict(fail_cells)))
        calculate_test_item_census(
            df, _meta(), fail_indices=fail_indices, fail_cells=fail_cells)
        self.assertEqual(fail_indices, before[0])
        self.assertEqual(fail_cells, before[1])
```

- [ ] **Step 2: 跑测试确认红**

Run:
```bash
python manage.py test test.backend.test_fail_census -v 2
```
Expected: FAIL/ERROR with `cannot import name 'build_only_item_fail_mask'`.

- [ ] **Step 3: 实现普查**

在 `limits.py` 顶部补 `import numpy as np`，追加：

```python
def _test_item_fail_context(df, metadata, fail_indices=None, fail_cells=None):
    if fail_cells is None:
        fail_indices, _cols, fail_cells = detect_fail_data(df, metadata)
    fail_cells = fail_cells or {}
    fail_indices = set(fail_indices) if fail_indices is not None else set(fail_cells)
    bin_col = get_bin_column_name(metadata.get('format', 'CTA8290D'))
    params = get_columns_with_limits(df, metadata)
    pos = {p: i for i, p in enumerate(params)}

    fail_sets = {idx: set(cols) - {bin_col} for idx, cols in fail_cells.items()}
    first_fail = pd.Series(len(params), index=df.index, dtype='int64')
    only_fail = pd.Series(None, index=df.index, dtype='object')
    bin_only = []
    for idx, cols in fail_sets.items():
        if idx not in first_fail.index:
            continue
        if not cols:
            bin_only.append(idx)
            continue
        positions = [pos[c] for c in cols if c in pos]
        first_fail.at[idx] = min(positions) if positions else 0
        if len(cols) == 1:
            only_fail.at[idx] = next(iter(cols))

    reached_base = pd.Series(True, index=df.index)
    if bin_only:
        reached_base.loc[bin_only] = False
    no_fail = pd.Series(~df.index.isin(fail_indices), index=df.index)
    return params, pos, first_fail, only_fail, reached_base, no_fail


def _finite_mask(df, param):
    values = ensure_numeric(df, param)
    return pd.Series(np.isfinite(values.to_numpy(dtype=float)), index=df.index)


def calculate_test_item_census(df, metadata, fail_indices=None, fail_cells=None):
    params, _pos, first_fail, only_fail, reached_base, _no_fail = \
        _test_item_fail_context(df, metadata, fail_indices, fail_cells)
    census = {}
    for i, param in enumerate(params):
        finite = _finite_mask(df, param)
        reached = reached_base & (first_fail >= i)
        valid = reached & finite
        only = (only_fail == param) & finite
        census[param] = {
            'valid_count': int(valid.sum()),
            'only_item_fail_count': int(only.sum()),
        }
    return census


def build_only_item_fail_mask(df, metadata, param, fail_indices=None, fail_cells=None):
    params, pos, first_fail, only_fail, reached_base, no_fail = \
        _test_item_fail_context(df, metadata, fail_indices, fail_cells)
    if param not in pos:
        return pd.Series([False] * len(df.index), index=df.index, dtype=bool)
    i = pos[param]
    finite = _finite_mask(df, param)
    reached = reached_base & (first_fail >= i)
    valid = reached & finite
    only = (only_fail == param) & finite
    return valid & (no_fail | only)
```

Modify `apps/analysis/services/statistics/__init__.py` imports and `__all__`:

```python
from .limits import (
    # ...
    calculate_test_item_census,
    build_only_item_fail_mask,
)
```

```python
__all__ = [
    # ...
    'calculate_test_item_census',
    'build_only_item_fail_mask',
]
```

- [ ] **Step 4: 跑测试确认绿**

Run:
```bash
python manage.py test test.backend.test_fail_census -v 2
```
Expected: `OK`.

- [ ] **Step 5: 提交**

```bash
git add apps/analysis/services/statistics/limits.py apps/analysis/services/statistics/__init__.py test/backend/test_fail_census.py
git commit -m "feat(analysis): add only-item fail census"
```

---

## Task 3: 直方图 SITE eligible mask

**Files:**
- Modify: `apps/analysis/services/data_services/histogram.py`
- Modify: `apps/analysis/views/analysis_views.py`
- Test: `test/backend/test_site_only_item_fail.py`

**Interfaces:**
- Consumes: Task 1 `parse_and_apply_exclusions`; Task 2 `build_only_item_fail_mask`.
- Produces: `compute_histogram_stats(..., site_only_item_fail_mask=None)`；histogram 响应顶层 `excluded_row_count`。

- [ ] **Step 1: 写服务与视图的失败测试**

Create `test/backend/test_site_only_item_fail.py`:

```python
"""T1：SITE 仅此项 Fail 只改 SITE 表，不改直方图/统计卡。"""
import os
import sys
from unittest.mock import patch

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings.unit')

import django  # noqa: E402

django.setup()

import pandas as pd  # noqa: E402
from django.test import SimpleTestCase  # noqa: E402
from rest_framework.test import APIRequestFactory, force_authenticate  # noqa: E402

from apps.analysis import test_support  # noqa: E402
from apps.analysis.services.data_services.histogram import compute_histogram_stats  # noqa: E402
from apps.analysis.services.statistics import (  # noqa: E402
    build_only_item_fail_mask,
    detect_fail_data,
)
from apps.analysis.test_support import fake_datafile  # noqa: E402
from apps.analysis.views import AnalysisViewSet  # noqa: E402


def _frame():
    return pd.DataFrame({
        'Serial_No': [1, 2, 3, 4],
        'Site_No': ['1', '1', '2', '2'],
        'SW_Bin': [99, 99, 1, 99],
        'A': [3.0, 1.0, 1.0, 1.0],
        'B': [1.0, 3.0, 1.0, 3.0],
    })


def _md():
    return {
        'format': 'CTA8290D',
        'units': {'A': 'V', 'B': 'V'},
        'mins': {'A': '0', 'B': '0'},
        'maxs': {'A': '2', 'B': '2'},
    }


def _fake_user():
    import types
    return types.SimpleNamespace(
        pk=1, is_authenticated=True, is_active=True, is_anonymous=False,
        is_staff=False, is_superuser=False, settings=None,
    )


class SiteOnlyItemFailServiceTests(SimpleTestCase):
    def test_mask_changes_only_site_totals(self):
        df = _frame()
        all_stats = compute_histogram_stats(
            df, _md(), 'B', 'Site_No', include_kde=False, degraded=[])
        mask = build_only_item_fail_mask(df, _md(), 'B')
        only_stats = compute_histogram_stats(
            df, _md(), 'B', 'Site_No', include_kde=False, degraded=[],
            site_only_item_fail_mask=mask)
        self.assertEqual(all_stats['total_count'], 4)
        self.assertEqual(only_stats['total_count'], 4)
        self.assertEqual(all_stats['site_stats'][-1]['TotalNum'], 4)
        self.assertEqual(only_stats['site_stats'][-1]['TotalNum'], 3)
        self.assertEqual(only_stats['site_stats'][-1]['FailCountNum'], 2)
        # 统计卡值仍来自全帧
        self.assertEqual(all_stats['mean'], only_stats['mean'])
        self.assertEqual(all_stats['cpk'], only_stats['cpk'])


class SiteOnlyItemFailViewTests(SimpleTestCase):
    def _post(self, payload):
        df = _frame()
        md = _md()
        restore = test_support.patch_df_loader(df, fake_datafile(), md)
        try:
            fail_indices, _cols, fail_cells = detect_fail_data(df, md)
            with patch(
                'apps.analysis.views.analysis_views.get_cached_fail_data',
                return_value=(fail_indices, [], fail_cells, {}),
            ):
                request = APIRequestFactory().post(
                    '/api/v1/analysis/histogram/', payload, format='json')
                force_authenticate(request, user=_fake_user())
                response = AnalysisViewSet.as_view({'post': 'histogram'})(request)
                response.render()
                return response
        finally:
            restore()

    def test_flag_changes_site_only(self):
        base = {'file_id': 1, 'params': ['B']}
        baseline = self._post(base)
        only = self._post({**base, 'site_only_item_fail': True})
        self.assertEqual(baseline.status_code, 200, baseline.content)
        self.assertEqual(only.status_code, 200, only.content)
        self.assertEqual(baseline.data['results']['B']['total_count'], 4)
        self.assertEqual(only.data['results']['B']['total_count'], 4)
        self.assertEqual(
            baseline.data['results']['B']['site_stats'][-1]['TotalNum'], 4)
        self.assertEqual(
            only.data['results']['B']['site_stats'][-1]['TotalNum'], 3)
```

- [ ] **Step 2: 跑测试确认红**

Run:
```bash
python manage.py test test.backend.test_site_only_item_fail -v 2
```
Expected: FAIL with `unexpected keyword argument 'site_only_item_fail_mask'` and missing view flag handling.

- [ ] **Step 3: 实现 SITE mask**

在 `compute_histogram_stats` 签名末尾加：

```python
                            include_kde=True, kde_variant=None, degraded=None,
                            site_only_item_fail_mask=None):
```

在 `site_data` 的 `compute_site_stats` 调用前，把原 `site_series = data_series` 段替换为：

```python
        site_series = data_series
        site_index = site_idx.loc[data_series.index]
        if site_only_item_fail_mask is not None:
            eligible = site_only_item_fail_mask.reindex(
                data_series.index, fill_value=False)
            site_series = data_series[eligible]
            site_index = site_index.loc[site_series.index]
        if len(site_series) == 0:
            site_data = []
        else:
            site_data = compute_site_stats(
                site_series, site_index,
                site_lo, site_hi,
                None, None, False
            )
```

保留 `site_table_limits(range_type, stats, ...)` 与 stats 计算位置不变；mask 不参与 `stats`。

Modify `analysis_views.py` imports:

```python
from apps.analysis.services.statistics import (
    get_site_column,
    get_coord_columns,
    get_columns_with_limits,
    resolve_spec_limits,
    get_1d_from,
    filter_finite,
    calculate_fail_test_item_statistics,
    build_only_item_fail_mask,
    detect_fail_data,
    filter_bin1_rows,
    filter_test_items,
)
from apps.datafiles.services import get_cached_parsed_file, get_cached_fail_data
from ._helpers import (
    clean_data,
    _filter_blank_params,
    _sanitize_numeric_params,
    _load_df_from_request,
    get_bool_param,
    get_cpk_b_threshold,
    parse_filter_flags,
    cached_low_cpk_items,
    parse_and_apply_exclusions,
)
```

在 `df, datafile, metadata, err = _load_df_from_request(request)` 成功后立即插入：

```python
        df, excluded_count, exclusion_rules, excl_err = \
            parse_and_apply_exclusions(request, df)
        if excl_err is not None:
            return excl_err
```

在读取筛选开关后加：

```python
        site_only_item_fail = get_bool_param(request, 'site_only_item_fail')
```

快速路径响应加入：

```python
            return Response({
                'file_id': datafile.id,
                'filename': datafile.filename,
                'format_type': datafile.format_type,
                'results': {p: {} for p in params},
                'excluded_row_count': excluded_count,
            })
```

计算路径在 `selection` 处理之后、per-param 循环之前准备 fail 数据：

```python
        fail_indices = fail_cells = None
        if site_only_item_fail:
            fail_indices, _fail_cols, fail_cells, _borderline = \
                get_cached_fail_data(datafile.id, request.user.pk, datafile)
            if fail_cells is None:
                fail_indices, _fail_cols, fail_cells = detect_fail_data(
                    df_full, metadata)
```

循环内、`compute_histogram_stats` 之前：

```python
            site_mask = None
            if site_only_item_fail:
                site_mask = build_only_item_fail_mask(
                    df_full, metadata, param,
                    fail_indices=fail_indices, fail_cells=fail_cells,
                ).reindex(df.index, fill_value=False)
            result = compute_histogram_stats(
                df, metadata, param, site_col,
                range_type=range_type, custom_low=custom_low, custom_high=custom_high,
                iqr_multiplier=iqr_multiplier, cpk_thresholds=cpk_thresholds,
                include_kde=include_kde, kde_variant=kde_variant,
                degraded=degraded,
                site_only_item_fail_mask=site_mask)
```

计算路径 payload 加入：

```python
            'excluded_row_count': excluded_count,
```

- [ ] **Step 4: 跑测试确认绿**

Run:
```bash
python manage.py test test.backend.test_site_only_item_fail -v 2
```
Expected: `OK`.

- [ ] **Step 5: 提交**

```bash
git add apps/analysis/services/data_services/histogram.py apps/analysis/views/analysis_views.py test/backend/test_site_only_item_fail.py
git commit -m "feat(analysis): apply only-item fail mask to site stats"
```

---

## Task 4: 其它单文件端点接线与低 CPK 缓存键

**Files:**
- Modify: `apps/analysis/views/param_actions.py`
- Modify: `apps/analysis/views/statistics_views.py`
- Modify: `apps/analysis/views/_helpers.py`
- Modify: `apps/analysis/views/analysis_views.py`
- Modify: `apps/analysis/tests_low_cpk_cache.py`
- Test: `test/backend/test_analysis_exclusions.py`

**Interfaces:**
- Consumes: Task 1 `parse_and_apply_exclusions`、`exclusions_cache_key`；Task 2 `build_only_item_fail_mask`。
- Produces: serial / cpk / qq / boxplot / site_stats 均支持 `exclusions`；low CPK 缓存键含排除规则。

- [ ] **Step 1: 追加端点矩阵与缓存键失败测试**

在 `test/backend/test_analysis_exclusions.py` 追加：

```python
import types

from apps.analysis import test_support
from apps.analysis.test_support import fake_datafile
from apps.analysis.views import AnalysisViewSet
from apps.analysis.views import statistics_views
from apps.analysis.views.statistics_views import StatisticsViewSet
from apps.analysis.views._helpers import _low_cpk_cache_key
from rest_framework.test import force_authenticate


def _endpoint_frame():
    return pd.DataFrame({
        'Serial_No': [1, 2, 3, 4],
        'Site_No': ['1', '1', '2', '2'],
        'SW_Bin': [1, 99, 1, 99],
        'A': [1.0, 10.0, 2.0, 11.0],
    })


def _endpoint_md():
    return {
        'format': 'CTA8290D',
        'units': {'A': 'V'},
        'mins': {'A': '0'},
        'maxs': {'A': '2'},
    }


def _fake_user():
    return types.SimpleNamespace(
        pk=1, is_authenticated=True, is_active=True, is_anonymous=False,
        is_staff=False, is_superuser=False, settings=None,
    )


class EndpointExclusionWiringTests(SimpleTestCase):
    def setUp(self):
        self.df = _endpoint_frame()
        self.md = _endpoint_md()
        self.restore = test_support.patch_df_loader(
            self.df, fake_datafile(), self.md)

    def tearDown(self):
        self.restore()

    def _post(self, viewset, action, payload):
        request = APIRequestFactory().post('/api/v1/x/', payload, format='json')
        force_authenticate(request, user=_fake_user())
        response = viewset.as_view({'post': action})(request)
        response.render()
        return response

    def _excl(self):
        return [{'kind': 'serials', 'serials': [2]}]

    def test_serial_distribution(self):
        base = {'file_id': 1, 'param': 'A', 'chart_config': []}
        a = self._post(AnalysisViewSet, 'serial_distribution', base)
        b = self._post(AnalysisViewSet, 'serial_distribution',
                       {**base, 'exclusions': self._excl()})
        self.assertEqual(a.status_code, 200, a.content)
        self.assertEqual(b.status_code, 200, b.content)
        self.assertEqual(a.data['pass_count'] + a.data['fail_count'], 4)
        self.assertEqual(b.data['pass_count'] + b.data['fail_count'], 3)

    def test_qqplot(self):
        base = {'file_id': 1, 'param': 'A'}
        a = self._post(AnalysisViewSet, 'qqplot', base)
        b = self._post(AnalysisViewSet, 'qqplot',
                       {**base, 'exclusions': self._excl()})
        self.assertEqual(a.data['n'], 4)
        self.assertEqual(b.data['n'], 3)

    def test_cpk_mean_changes(self):
        base = {'file_id': 1, 'params': ['A']}
        a = self._post(AnalysisViewSet, 'cpk', base)
        b = self._post(AnalysisViewSet, 'cpk',
                       {**base, 'exclusions': self._excl()})
        self.assertAlmostEqual(a.data['results']['A']['mean'], 6.0, places=6)
        self.assertAlmostEqual(b.data['results']['A']['mean'], 4.666667, places=6)

    def test_boxplot(self):
        base = {'file_id': 1, 'params': ['A']}
        a = self._post(StatisticsViewSet, 'boxplot', base)
        b = self._post(StatisticsViewSet, 'boxplot',
                       {**base, 'exclusions': self._excl()})
        self.assertEqual(a.data['results']['A']['overall']['count'], 4)
        self.assertEqual(b.data['results']['A']['overall']['count'], 3)

    def test_site_stats(self):
        base = {'file_id': 1, 'param': 'A'}
        a = self._post(StatisticsViewSet, 'site_stats', base)
        b = self._post(StatisticsViewSet, 'site_stats',
                       {**base, 'exclusions': self._excl()})
        self.assertEqual(a.data['site_data'][-1]['TotalNum'], 4)
        self.assertEqual(b.data['site_data'][-1]['TotalNum'], 3)

    def test_low_cpk_cache_key_includes_exclusions(self):
        datafile = fake_datafile(file_path='definitely-missing.csv')
        key_a = _low_cpk_cache_key(datafile, 1.33, 1.5, False, 'rules-a')
        key_b = _low_cpk_cache_key(datafile, 1.33, 1.5, False, 'rules-b')
        self.assertNotEqual(key_a, key_b)
```

- [ ] **Step 2: 跑测试确认红**

Run:
```bash
python manage.py test test.backend.test_analysis_exclusions.EndpointExclusionWiringTests -v 2
```
Expected: FAIL — 部分端点计数不随 exclusions 改变；`_low_cpk_cache_key` 不接受第 5 个参数。

- [ ] **Step 3: 接线其它端点**

`param_actions.py` 顶部加入：

```python
from ._helpers import parse_and_apply_exclusions
```

在每个 action 的 `_load_df_from_request` 成功后、参数校验前插入同一段：

```python
        df, _excluded_count, _exclusion_rules, excl_err = \
            parse_and_apply_exclusions(request, df)
        if excl_err is not None:
            return excl_err
```

作用于 `serial_distribution`、`cpk`、`qqplot`。

`statistics_views.py` 顶部加入：

```python
from apps.datafiles.services import get_cached_fail_data
from apps.analysis.services.statistics import (
    # 已有导入...
    build_only_item_fail_mask,
    detect_fail_data,
)
from ._helpers import parse_and_apply_exclusions
```

`boxplot` 在 load 后插入同一段排除调用。

`site_stats` 在 load 后插入排除调用，并改为：

```python
        df, _excluded_count, _exclusion_rules, excl_err = \
            parse_and_apply_exclusions(request, df)
        if excl_err is not None:
            return excl_err
        df_fail_base = df
        site_only_item_fail = get_bool_param(request, 'site_only_item_fail')
        # 既有范围/CL 解析不变
        if get_bool_param(request, 'data_only_bin1'):
            df = filter_bin1_rows(df, metadata)

        data_series = filter_finite(get_1d_from(df, param))
        site_col = get_site_column(df)
        if not site_col:
            return error_response('no_site_column', '该文件没有 Site 列，无法进行站点统计')

        stats = compute_range_statistics(data_series, metadata, param)
        lower_limit, upper_limit = site_table_limits(
            range_type, stats, custom_low, custom_high)

        site_idx = get_1d_from(df, site_col)
        site_series = data_series
        site_index = site_idx.loc[data_series.index]
        if site_only_item_fail:
            fail_indices, _cols, fail_cells, _b = get_cached_fail_data(
                datafile.id, request.user.pk, datafile)
            if fail_cells is None:
                fail_indices, _cols, fail_cells = detect_fail_data(
                    df_fail_base, metadata)
            eligible = build_only_item_fail_mask(
                df_fail_base, metadata, param,
                fail_indices=fail_indices, fail_cells=fail_cells,
            ).reindex(df.index, fill_value=False).reindex(
                data_series.index, fill_value=False)
            site_series = data_series[eligible]
            site_index = site_index.loc[site_series.index]

        site_result = (
            compute_site_stats(
                site_series, site_index, lower_limit, upper_limit,
                None, None, False
            ) if len(site_series) else []
        )
```

`_helpers.py` 的低 CPK key 改为：

```python
def _low_cpk_cache_key(datafile, threshold, iqr_multiplier, data_only_bin1,
                       exclusions_key=''):
    # ...原有 path/fallback...
            return (path, st.st_mtime_ns, st.st_size, format_type,
                    threshold, iqr_multiplier, data_only_bin1, exclusions_key)
    return (datafile.id, 0, 0, format_type, threshold, iqr_multiplier,
            data_only_bin1, exclusions_key)


def cached_low_cpk_items(datafile, df, metadata,
                         threshold: float, iqr_multiplier: float,
                         data_only_bin1: bool, exclusions_key: str = '') -> Set[str]:
    key = _low_cpk_cache_key(
        datafile, threshold, iqr_multiplier, data_only_bin1, exclusions_key)
```

`apps/analysis/tests_low_cpk_cache.py` 的 tuple 期望补默认空键：

```python
        self.assertEqual(
            fallback, (7, 0, 0, 'CTA8290D', 1.33, 1.5, False, ''))
        self.assertEqual(
            real, (path, st.st_mtime_ns, st.st_size, 'CTA8290D', 1.33, 1.5, False, ''))
```

`analysis_views.py`：

```python
from apps.analysis.services.data_services.exclusions import exclusions_cache_key
```

并在低 CPK 调用处传：

```python
                low_cpk_items = _cached_low_cpk_items(
                    datafile, df, metadata,
                    cpk_threshold, iqr_multiplier, data_only_bin1,
                    exclusions_key=exclusions_cache_key(exclusion_rules),
                )
```

- [ ] **Step 4: 跑测试确认绿**

Run:
```bash
python manage.py test test.backend.test_analysis_exclusions -v 2
```
Expected: `OK`.

- [ ] **Step 5: 提交**

```bash
git add apps/analysis/views/param_actions.py apps/analysis/views/statistics_views.py apps/analysis/views/_helpers.py apps/analysis/views/analysis_views.py apps/analysis/tests_low_cpk_cache.py test/backend/test_analysis_exclusions.py
git commit -m "feat(analysis): apply exclusions across analysis endpoints"
```

---

## Task 5: 查看数据首包表头计数

**Files:**
- Modify: `apps/datafiles/views/browse_views.py`
- Modify: `test/backend/test_browse_api.py`

**Interfaces:**
- Consumes: Task 2 `calculate_test_item_census`；现有 `get_cached_fail_data`、`build_col_meta`。
- Produces: page1 `col_meta[param]` 增加 `valid_count` / `only_item_fail_count`。

- [ ] **Step 1: 追加 browse 契约失败测试**

在 `test/backend/test_browse_api.py::BrowseApiTests` 追加：

```python
    def test_page1_col_meta_carries_census(self):
        body = self._browse(page_size=99999).json()
        k = body['col_meta']['KELVIN_VIN']
        self.assertEqual(k['valid_count'], 6)       # 8 行中 2 行仅 Bin fail（row7/row8）
        self.assertEqual(k['only_item_fail_count'], 3)
        self.assertEqual(body['col_meta']['EDGE_HI']['valid_count'], 3)
        self.assertEqual(body['col_meta']['EDGE_HI']['only_item_fail_count'], 0)
        self.assertNotIn('valid_count', body['col_meta']['SW_Bin'])
        self.assertNotIn('valid_count', body['col_meta']['Serial_No'])

    def test_page_gt1_omits_census_fields(self):
        body = self._browse(page=2, page_size=3).json()
        for meta in body['col_meta'].values():
            self.assertNotIn('valid_count', meta)
            self.assertNotIn('only_item_fail_count', meta)

    def test_display_filters_do_not_change_census(self):
        all_body = self._browse(page_size=99999).json()
        fail_body = self._browse(page_size=99999, pass_filter='FAIL').json()
        site_body = self._browse(page_size=99999, site_filter='1').json()
        for body in (all_body, fail_body, site_body):
            self.assertEqual(body['col_meta']['KELVIN_VIN']['valid_count'], 6)
            self.assertEqual(body['col_meta']['KELVIN_VIN']['only_item_fail_count'], 3)
```

同时修改 `test_response_structure` 的 `col_meta` 精确断言：

```python
        self.assertEqual(
            body['col_meta']['KELVIN_VIN'],
            {
                'unit': 'ohm', 'min': '0', 'max': '2',
                'valid_count': 6, 'only_item_fail_count': 3,
            },
        )
```

- [ ] **Step 2: 跑测试确认红**

Run:
```bash
python manage.py test test.backend.test_browse_api.BrowseApiTests.test_page1_col_meta_carries_census -v 2
```
Expected: FAIL — 缺 `valid_count`。

- [ ] **Step 3: 实现首包普查**

`browse_views.py` 导入：

```python
from apps.analysis.services.statistics import (
    build_col_meta,
    calculate_test_item_census,
    get_bin_column_name,
)
```

在 `get_cached_fail_data(...)` 成功后、任何 site/pass 过滤前：

```python
        census = {}
        if page == 1 and fail_cells is not None:
            census = calculate_test_item_census(
                df, metadata,
                fail_indices=fail_indices, fail_cells=fail_cells,
            )
```

新增模块级 helper（放在 `DataBrowserView` 前）：

```python
def _col_meta_json_with_census(df, metadata, census):
    raw = metadata.get('col_meta')
    if not isinstance(raw, dict):
        try:
            raw = json.loads(metadata.get('col_meta_json') or '{}')
        except (TypeError, ValueError):
            raw = {}
    col_meta = {k: dict(v) for k, v in (raw or build_col_meta(df, metadata)).items()}
    for param, counts in census.items():
        if param in col_meta:
            col_meta[param].update(counts)
    return json.dumps(col_meta, ensure_ascii=False)
```

在构造 `payload` 前：

```python
        if census:
            col_meta_json = _col_meta_json_with_census(df, metadata, census)
        else:
            col_meta_json = (metadata.get('col_meta_json')
                             or json.dumps(metadata.get('col_meta')
                                           or build_col_meta(df, metadata),
                                           ensure_ascii=False))
```

把 payload 里的原 `col_meta` 表达式替换为：

```python
            + ',"col_meta":' + col_meta_json
```

- [ ] **Step 4: 跑 browse 测试**

Run:
```bash
python manage.py test test.backend.test_browse_api.BrowseApiTests -v 2
```
Expected: `OK`（含原有 34+ 条 browse 契约）。

- [ ] **Step 5: 提交**

```bash
git add apps/datafiles/views/browse_views.py test/backend/test_browse_api.py
git commit -m "feat(data): expose per-item census in browse metadata"
```

---

## Task 6: 仪表板 Fail 改为仅本项口径

**Files:**
- Modify: `apps/dashboard/services.py`
- Modify: `apps/export/html_report/tables.py`
- Modify: `apps/dashboard/tests.py`
- Test: `test/backend/test_dashboard_only_item_fail.py`

**Interfaces:**
- Consumes: Task 2 `calculate_test_item_census`。
- Produces: `test_item_overview[].fail_count = only_item_fail_count`；`percentage = only/valid*100`；HTML 表头“仅本项 Fail”。

- [ ] **Step 1: 写仪表板失败测试**

Create `test/backend/test_dashboard_only_item_fail.py`:

```python
"""T1：仪表板 Fail 只统计仅本项失败。"""
import os
import sys
import types

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings.unit')

import django  # noqa: E402

django.setup()

import pandas as pd  # noqa: E402
from django.test import SimpleTestCase  # noqa: E402

from apps.dashboard.services import compute_dashboard_summary  # noqa: E402
from apps.export.html_report.tables import test_item_table  # noqa: E402


def _meta():
    return {
        'format': 'CTA8290D',
        'units': {'A': 'V', 'B': 'V', 'C': 'V', 'SW_Bin': ''},
        'mins': {'A': '0', 'B': '0', 'C': '0', 'SW_Bin': ''},
        'maxs': {'A': '2', 'B': '2', 'C': '2', 'SW_Bin': ''},
    }


def _frame():
    return pd.DataFrame({
        'SW_Bin': [99] * 94 + [1] * 6,
        'A': [3.0] * 70 + [1.0] * 30,
        'B': [1.0] * 70 + [3.0] * 24 + [1.0] * 6,
        'C': [1.0] * 100,
    })


def _datafile():
    return types.SimpleNamespace(id=1, filename='x.csv', program_name='P')


class DashboardOnlyItemFailTests(SimpleTestCase):
    def setUp(self):
        self.payload = compute_dashboard_summary(
            _frame(), _datafile(), 'CTA8290D', _meta())
        self.rows = {r['name']: r for r in self.payload['test_item_overview']}

    def test_fail_count_and_percentage_use_census(self):
        self.assertEqual(self.rows['A']['fail_count'], 70)
        self.assertEqual(self.rows['A']['percentage'], 70.0)
        self.assertEqual(self.rows['B']['fail_count'], 24)
        self.assertEqual(self.rows['B']['percentage'], 80.0)
        self.assertEqual(self.rows['C']['fail_count'], 0)
        self.assertEqual(self.rows['C']['percentage'], 0.0)

    def test_other_columns_keep_their_old_caliber(self):
        self.assertEqual(self.rows['B']['data_count'], 100)
        self.assertAlmostEqual(self.rows['B']['mean'], 1.48, places=6)

    def test_top_fail_order_uses_only_item_count(self):
        self.assertEqual(self.payload['fail_test_items'][0]['name'], 'A')
        self.assertEqual(self.payload['fail_test_items'][0]['fail_count'], 70)
        self.assertEqual(self.payload['fail_test_items'][1]['name'], 'B')
        self.assertEqual(self.payload['fail_test_items'][1]['fail_count'], 24)

    def test_html_table_header_uses_new_label(self):
        html = test_item_table(self.payload['test_item_overview'])
        self.assertIn('仅本项 Fail', html)
        self.assertIn('24', html)
```

- [ ] **Step 2: 跑测试确认红**

Run:
```bash
python manage.py test test.backend.test_dashboard_only_item_fail -v 2
```
Expected: FAIL — B `fail_count` 仍是 24？A 仍是 70？实际旧口径 B 失败事件 24、A 70，这两条会偶然相等；失败应落在 `percentage`（旧分母为失败事件总份额）与 HTML 标签。Expected: `percentage`/`仅本项 Fail` 断言失败。

- [ ] **Step 3: 实现普查派生**

`apps/dashboard/services.py` 导入：

```python
from apps.analysis.services.statistics import (
    calculate_fail_bin_statistics,
    calculate_test_item_census,
    get_site_column,
    get_columns_with_limits,
    compute_site_yield_data,
    get_bin_column_name,
    compute_pass_yield,
    filter_finite,
)
```

把 `compute_dashboard_summary` 中：

```python
    test_item_stats = calculate_fail_test_item_statistics(df, metadata)
    fail_test_items = [...]
```

替换为：

```python
    census = calculate_test_item_census(df, metadata)
    only_stats = {}
    for param, counts in census.items():
        only = int(counts['only_item_fail_count'])
        if only <= 0:
            continue
        valid = int(counts['valid_count'])
        only_stats[param] = {
            'fail_count': only,
            'percentage': round(only / valid * 100, 6) if valid else 0.0,
        }
    test_item_stats = dict(sorted(
        only_stats.items(), key=lambda kv: kv[1]['fail_count'], reverse=True))
    fail_test_items = [
        {'name': k, 'fail_count': v['fail_count'], 'percentage': v['percentage']}
        for k, v in list(test_item_stats.items())[:20]
    ]
```

`compute_test_item_overview` 的调用保持不变；它继续把 `fail_count`/`percentage` 写入行。

`apps/export/html_report/tables.py`：

```python
    headers = ['参数名称', '数据点数', 'Mean', 'STD', 'Min', 'Max',
               'LSL', 'USL', 'CPK', 'CPK Level', '仅本项 Fail']
```

`apps/dashboard/tests.py::SummaryApiCta8280fTests.test_fail_items_included_in_overview` 改为：

```python
        from apps.analysis.services.statistics import calculate_test_item_census
        census = calculate_test_item_census(df, meta)
        overview_by_name = {r['name']: r for r in resp.data['test_item_overview']}
        for name, counts in census.items():
            only = counts['only_item_fail_count']
            if only <= 0:
                continue
            valid = counts['valid_count']
            self.assertEqual(overview_by_name[name]['fail_count'], only)
            self.assertEqual(
                overview_by_name[name]['percentage'],
                round(only / valid * 100, 6) if valid else 0.0,
            )
```

保留原有「行集包含全部 fail 项」与「统计列非空」断言。

- [ ] **Step 4: 跑测试**

Run:
```bash
python manage.py test test.backend.test_dashboard_only_item_fail apps.dashboard.tests -v 2
```
Expected: `OK`。

- [ ] **Step 5: 提交**

```bash
git add apps/dashboard/services.py apps/export/html_report/tables.py apps/dashboard/tests.py test/backend/test_dashboard_only_item_fail.py
git commit -m "feat(dashboard): count only-item failures"
```

---

## Task 7: 前端排除规则纯函数、store 与错误码

**Files:**
- Create: `frontend/src/pages/analysis/exclusionRules.ts`
- Modify: `frontend/src/stores/analysisTabs.ts`
- Modify: `frontend/src/composables/useAsyncData.ts`
- Modify: `frontend/src/utils/error.ts`
- Test: `frontend/test/unit/exclusionRules.spec.ts`
- Test: `frontend/test/unit/error.spec.ts`
- Test: `frontend/test/unit/asyncDataAbortCoalesce.spec.ts`

**Interfaces:**
- Produces:
  - `ExclusionRule` union（serials / value_range）
  - `parseSerialInput(text) -> (string|number)[]`
  - `createRangeRule(param, loText, hiText) -> {rule} | {error}`
  - `appendExclusionRule(rules, rule) -> ExclusionRule[]`
  - `removeExclusionAt(rules, i) -> ExclusionRule[]`
  - `toRequestExclusions(rules) -> ExclusionRule[]`
  - `exclusionLabel(rule) -> string`
  - `useAsyncData().errorCode: Ref<string|null>`

- [ ] **Step 1: 写 T2 失败测试**

Create `frontend/test/unit/exclusionRules.spec.ts`:

```typescript
import { describe, expect, it } from 'vitest'

import {
  appendExclusionRule,
  createRangeRule,
  exclusionLabel,
  parseSerialInput,
  removeExclusionAt,
  toRequestExclusions,
} from '../../src/pages/analysis/exclusionRules'

describe('exclusionRules', () => {
  it('parseSerialInput 按空白/中英文逗号切分、去重保序', () => {
    expect(parseSerialInput('1, 2 2\nA，B')).toEqual(['1', '2', 'A', 'B'])
    expect(parseSerialInput('   ')).toEqual([])
  })

  it('createRangeRule 校验边界', () => {
    expect(createRangeRule('', '1', '2')).toEqual({ error: '请先选择测试项' })
    expect(createRangeRule('VCC', 'x', '2')).toEqual({ error: '范围必须是有限数值' })
    expect(createRangeRule('VCC', '', '')).toEqual({ error: '至少填写一个边界' })
    expect(createRangeRule('VCC', '2', '1')).toEqual({ error: '下限不能大于上限' })
    expect(createRangeRule('VCC', '1', '')).toEqual({
      rule: { kind: 'value_range', param: 'VCC', lo: 1, hi: null },
    })
  })

  it('appendExclusionRule 去重且不修改原数组', () => {
    const base = [{ kind: 'serials' as const, serials: [1] }]
    const rule = { kind: 'value_range' as const, param: 'VCC', lo: 1, hi: 2 }
    const next = appendExclusionRule(base as any, rule)
    expect(next).toEqual([...base, rule])
    expect(base).toEqual([{ kind: 'serials', serials: [1] }])
    expect(appendExclusionRule(next, { ...rule })).toBe(next)
  })

  it('removeExclusionAt 删除指定规则', () => {
    const rules = [
      { kind: 'serials' as const, serials: [1] },
      { kind: 'value_range' as const, param: 'VCC', lo: 1, hi: 2 },
    ]
    expect(removeExclusionAt(rules, 0)).toEqual([rules[1]])
  })

  it('toRequestExclusions 只保留后端字段', () => {
    const rules = [{ kind: 'serials' as const, serials: [1, 'A'], serial_col: 'Serial_No' }]
    expect(toRequestExclusions(rules)).toEqual(rules)
  })

  it('exclusionLabel 展示范围与序列号条数', () => {
    expect(exclusionLabel({ kind: 'serials', serials: [1, 2] })).toBe('序列号 2 条')
    expect(exclusionLabel({ kind: 'value_range', param: 'VCC', lo: 1.2, hi: null }))
      .toBe('VCC ∈ [1.2, +∞]')
  })
})
```

Modify `frontend/test/unit/error.spec.ts` 增加：

```typescript
  it('全排除空态码有中文映射', () => {
    expect(ERROR_CODE_MAP.empty_exclusions).toBe('排除后没有剩余数据，请调整或清除排除规则')
  })
```

Modify `frontend/test/unit/asyncDataAbortCoalesce.spec.ts` 增加：

```typescript
  it('错误分支暴露后端 code；成功/取消分支为 null', async () => {
    const gate = makeGate()
    const { run, errorCode } = useAsyncData<any>({ silent: true })
    const p = run(gate.fetcher)
    await vi.advanceTimersByTimeAsync(0)
    gate.rejecters[0](Object.assign(new Error('bad'), {
      response: { status: 400, data: { code: 'empty_exclusions', message: '排除后没有剩余数据' } },
    }))
    await p
    expect(errorCode.value).toBe('empty_exclusions')

    const gate2 = makeGate()
    const second = run(gate2.fetcher)
    await vi.advanceTimersByTimeAsync(0)
    gate2.resolvers[0]({ ok: true })
    await second
    expect(errorCode.value).toBeNull()
  })
```

- [ ] **Step 2: 跑测试确认红**

Run:
```bash
cd frontend && npx vitest run test/unit/exclusionRules.spec.ts test/unit/error.spec.ts test/unit/asyncDataAbortCoalesce.spec.ts
```
Expected: FAIL — 模块不存在 / `errorCode` 与 `empty_exclusions` 映射不存在。

- [ ] **Step 3: 实现纯函数与 store/errorCode**

Create `frontend/src/pages/analysis/exclusionRules.ts`:

```typescript
export type ExclusionRule =
  | { kind: 'serials'; serials: (string | number)[]; serial_col?: string }
  | { kind: 'value_range'; param: string; lo: number | null; hi: number | null }

export function parseSerialInput(text: string): (string | number)[] {
  const seen = new Set<string>()
  const out: (string | number)[] = []
  for (const token of text.split(/[\s,，]+/).map((s) => s.trim()).filter(Boolean)) {
    if (seen.has(token)) continue
    seen.add(token)
    out.push(token)
  }
  return out
}

function parseBound(text: string): number | null | undefined {
  const s = text.trim()
  if (!s) return null
  const n = Number(s)
  return Number.isFinite(n) ? n : undefined
}

export function createRangeRule(
  param: string, loText: string, hiText: string,
): { rule: ExclusionRule } | { error: string } {
  if (!param.trim()) return { error: '请先选择测试项' }
  const lo = parseBound(loText)
  const hi = parseBound(hiText)
  if (lo === undefined || hi === undefined) return { error: '范围必须是有限数值' }
  if (lo === null && hi === null) return { error: '至少填写一个边界' }
  if (lo !== null && hi !== null && lo > hi) return { error: '下限不能大于上限' }
  return { rule: { kind: 'value_range', param, lo, hi } }
}

function ruleKey(rule: ExclusionRule): string {
  if (rule.kind === 'serials') {
    return JSON.stringify({
      kind: rule.kind,
      serial_col: rule.serial_col || '',
      serials: rule.serials.map((s) => `${typeof s}:${s}`).sort(),
    })
  }
  return JSON.stringify({ kind: rule.kind, param: rule.param, lo: rule.lo, hi: rule.hi })
}

export function appendExclusionRule(
  rules: ExclusionRule[], rule: ExclusionRule,
): ExclusionRule[] {
  const key = ruleKey(rule)
  if (rules.some((r) => ruleKey(r) === key)) return rules
  return [...rules, rule]
}

export function removeExclusionAt(rules: ExclusionRule[], index: number): ExclusionRule[] {
  return rules.filter((_, i) => i !== index)
}

export function toRequestExclusions(rules: ExclusionRule[]): ExclusionRule[] {
  return rules.map((rule) => (
    rule.kind === 'serials'
      ? { kind: 'serials', serials: [...rule.serials], ...(rule.serial_col ? { serial_col: rule.serial_col } : {}) }
      : { kind: 'value_range', param: rule.param, lo: rule.lo, hi: rule.hi }
  ))
}

function fmtBound(v: number): string {
  return String(Number(v.toPrecision(6)))
}

export function exclusionLabel(rule: ExclusionRule): string {
  if (rule.kind === 'serials') return `序列号 ${rule.serials.length} 条`
  return `${rule.param} ∈ [${rule.lo === null ? '-∞' : fmtBound(rule.lo)}, ${rule.hi === null ? '+∞' : fmtBound(rule.hi)}]`
}
```

`analysisTabs.ts` 顶部：

```typescript
import type { ExclusionRule } from '../pages/analysis/exclusionRules'
```

`createSingleState()` 在 `...createFilterState(),` 后加：

```typescript
    exclusionRules: ref<ExclusionRule[]>([]),
    siteOnlyItemFail: ref(false),
```

`error.ts` 的 `ERROR_CODE_MAP` 加：

```typescript
  empty_exclusions: '排除后没有剩余数据，请调整或清除排除规则',
```

`useAsyncData.ts`：

```typescript
export interface UseAsyncDataReturn<T> {
  loading: Ref<boolean>
  data: Ref<T | null>
  error: Ref<string | null>
  errorCode: Ref<string | null>
  run: (
    fetcher: (signal?: AbortSignal) => Promise<any>,
    transform?: (raw: any) => T,
  ) => Promise<T | null>
}
```

```typescript
  const errorCode = ref<string | null>(null)
```

在 `run` 的 `error.value = null` 旁加 `errorCode.value = null`；在 catch 的 `error.value = formatError(e)` 旁加：

```typescript
      errorCode.value = (e?.response?.data?.code as string | undefined) ?? null
```

返回 `{ loading, data, error, errorCode, run }`。

- [ ] **Step 4: 跑 T2 与构建**

Run:
```bash
cd frontend && npx vitest run test/unit/exclusionRules.spec.ts test/unit/error.spec.ts test/unit/asyncDataAbortCoalesce.spec.ts
```
Expected: PASS。

Run:
```bash
cd frontend && npm run build
```
Expected: `build complete`，无 TS 错误。

- [ ] **Step 5: 提交**

```bash
git add frontend/src/pages/analysis/exclusionRules.ts frontend/src/stores/analysisTabs.ts frontend/src/composables/useAsyncData.ts frontend/src/utils/error.ts frontend/test/unit/exclusionRules.spec.ts frontend/test/unit/error.spec.ts frontend/test/unit/asyncDataAbortCoalesce.spec.ts
git commit -m "feat(analysis-ui): add exclusion rule model and error code"
```

---

## Task 8: 排除面板、直方图右键与请求接线

**Files:**
- Create: `frontend/src/pages/analysis/components/ExclusionRulesPanel.vue`
- Create: `frontend/src/pages/analysis/composables/useSingleExclusions.ts`
- Create: `frontend/src/pages/analysis/singleParamTabControls.css`
- Modify: `frontend/src/pages/analysis/components/DataFilterSection.vue`
- Modify: `frontend/src/pages/analysis/components/ChartContextMenu.vue`
- Modify: `frontend/src/pages/analysis/composables/useChartBrushSelect.ts`
- Modify: `frontend/src/pages/analysis/components/HistogramChart.vue`
- Modify: `frontend/src/pages/analysis/components/SingleParamTab.vue`
- Modify: `frontend/src/pages/analysis/composables/useHistogram.ts`
- Modify: `frontend/src/pages/analysis/composables/useTabFileParams.ts`
- Test: `frontend/test/unit/exclusionRules.spec.ts`
- Test: `frontend/e2e/analysis/data-exclusions.spec.ts`

**Interfaces:**
- Consumes: Task 7 `ExclusionRule`、`appendExclusionRule`、`toRequestExclusions`、`useAsyncData.errorCode`；Task 1/3 backend `exclusions`。
- Produces: `DataFilterSection` props `showExclusions/currentParam/excludedRowCount/exclusionRules`；`useSingleExclusions().excludeSelection`。

- [ ] **Step 1: 先为 SingleParamTab 腾出 600 行余量**

把 `SingleParamTab.vue` 当前 `<style scoped>` 内 `.serial-col-selector*`（约 548-566）与 `.site3d-view-reset*`（约 568-580）整段原样移到新文件 `frontend/src/pages/analysis/singleParamTabControls.css`，模板不动，样式块改为：

```vue
<style scoped src="../singleParamTabControls.css"></style>
```

运行 `cd frontend && npm run build`，Expected: `build complete`。

- [ ] **Step 2: 写 composable 与 e2e 的失败测试**

在 `frontend/test/unit/exclusionRules.spec.ts` 追加：

```typescript
import { nextTick, ref } from 'vue'
import { useSingleExclusions } from '../../src/pages/analysis/composables/useSingleExclusions'

it('useSingleExclusions 文件切换清空，框选转当前参数范围', async () => {
  const fileId = ref<number | null>(1)
  const param = ref('KELVIN_VIN')
  const rules = ref<any[]>([])
  const { excludeSelection } = useSingleExclusions(fileId, param, rules)
  excludeSelection({ kind: 'value_range', lo: 1.0, hi: 2.0 })
  expect(rules.value).toEqual([
    { kind: 'value_range', param: 'KELVIN_VIN', lo: 1.0, hi: 2.0 },
  ])
  fileId.value = 2
  await nextTick()
  expect(rules.value).toEqual([])
})
```

Create `frontend/e2e/analysis/data-exclusions.spec.ts`：

```typescript
import { test, expect, type Page } from '@playwright/test'
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs'
import { gotoApp } from '../helpers/nav'
import { uploadFile } from '../helpers/upload'
import { cleanupQuiet, deleteFilesByNameQuiet } from '../helpers/cleanup'
import { loginAs } from '../helpers/auth'
import { expectChartRendered, waitLoadingGone } from '../helpers/charts'
import { selectAnalysisFile, selectParam } from '../helpers/params'
import { SEEDED_FILES } from '../fixtures/test-data'

const PREFIX = 'e2e_excl_'
const SINGLE = '.single-param-tab'
const CSV = [
  'CTA8280F,',
  'Device Name,TEST_DEVICE,',
  '[Data]',
  'Index_No,Dut_No,Serial_No,Site_No,Dut_Pass,SW_Bin,X_COORD,Y_COORD,QR_Code,Test_Time,Data_Num,KELVIN_VIN,EDGE_HI,EDGE_LO,FIXED_EQ,',
  'Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,ohm,Unit,Unit,Unit,',
  'Min,Min,Min,Min,Min,Min,Min,Min,Min,Min,Min,0,0,0,1,',
  'Max,Max,Max,Max,Max,Max,Max,Max,Max,Max,Max,2,2,2,1,',
  '1,1,1,1,TRUE,1,0,0,None,4.1,10,1.0,2,0,1,',
  '2,1,2,1,TRUE,5,0,0,None,4.1,10,3.0,1,1,1,',
  '3,1,2,2,TRUE,1,0,0,None,4.2,10,1.5,0,2,1,',
  '4,1,3,1,TRUE,1,0,0,None,4.1,10,0.5,1,1,1,',
  '5,1,3,3,TRUE,7,0,0,None,4.1,10,5000.0,0,0,1,',
  '6,1,4,2,TRUE,5,0,0,None,4.1,10,2.5,2,0,1,',
  '7,1,5,1,TRUE,5,0,0,None,4.1,10,1.0,2,0,1,',
  '8,1,6,3,TRUE,5,0,0,None,4.3,10,,2,0,1,',
  '',
].join('\n')

let filename = ''
let csvPath = ''

function nValue(page: Page) {
  return page.locator('.stats-summary .stat-item')
    .filter({ has: page.locator('.stat-label', { hasText: /^N$/ }) })
    .locator('.stat-value')
}

async function openAnalysis(page: Page) {
  await gotoApp(page, '/analysis')
  await selectAnalysisFile(page, filename)
  await waitLoadingGone(page.locator(SINGLE))
  await selectParam(page, 'KELVIN_VIN')
  await waitLoadingGone(page.locator(SINGLE))
  await expectChartRendered(page.locator(`${SINGLE} [data-chart-key="hist"]`))
}

test.describe('分析数据排除', { tag: ['@p1', '@analysis'] }, () => {
  test.describe.configure({ mode: 'serial' })

  test.beforeAll(async ({ browser }) => {
    filename = `${PREFIX}${Date.now()}.csv`
    csvPath = path.join(os.tmpdir(), filename)
    fs.writeFileSync(csvPath, CSV, 'utf-8')
    const page = await browser.newPage()
    await gotoApp(page, '/data')
    await page.locator('button').filter({ hasText: '上传文件' }).click()
    await uploadFile(page, csvPath)
    await expect(page.getByText(/上传成功/).first()).toBeVisible({ timeout: 60_000 })
    await page.close()
  })

  test.afterAll(async ({ browser }) => {
    cleanupQuiet(csvPath)
    const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] } })
    const page = await ctx.newPage()
    await loginAs(page, 'admin')
    await deleteFilesByNameQuiet(page, PREFIX)
    await ctx.close()
  })

  test('手动范围排除：N 下降、计数可见、清除恢复', async ({ page }) => {
    await openAnalysis(page)
    await expect(nValue(page)).toHaveText('7')
    await page.getByTestId('exclusion-rules-trigger').click()
    await page.locator('[data-exclusion-lo] input').fill('1000')
    const resp = page.waitForResponse((r) =>
      r.url().includes('/analysis/histogram/')
      && r.request().postData()?.includes('"value_range"') === true, { timeout: 20_000 })
    await page.getByTestId('exclusion-add-range').click()
    await resp
    await expect(nValue(page)).toHaveText('6')
    await expect(page.locator('[data-exclusion-rule]')).toHaveCount(1)
    await expect(page.locator('[data-exclusion-panel]')).toContainText('已排除 1 行')

    const clearResp = page.waitForResponse((r) =>
      r.url().includes('/analysis/histogram/')
      && r.request().postData()?.includes('"exclusions":[]') === true, { timeout: 20_000 })
    await page.getByTestId('exclusion-clear').click()
    await clearResp
    await expect(nValue(page)).toHaveText('7')
    await expect(page.locator('[data-exclusion-rule]')).toHaveCount(0)
  })

  test('直方图右键排除选中数据', async ({ page }) => {
    await openAnalysis(page)
    const host = `${SINGLE} [data-chart-key="hist"] .chart-b`
    await page.locator(host).evaluate((el) => el.scrollIntoView({ block: 'start' }))
    const box = await page.locator(host).boundingBox()
    expect(box).not.toBeNull()
    const b = box!
    await page.mouse.move(b.x + b.width * 0.82, b.y + b.height * 0.5)
    await page.mouse.down()
    await page.mouse.move(b.x + b.width * 0.97, b.y + b.height * 0.5, { steps: 8 })
    await page.mouse.up()
    await page.mouse.click(b.x + b.width * 0.9, b.y + b.height * 0.5, { button: 'right' })
    await expect(page.locator('[data-chart-context-menu]')).toBeVisible({ timeout: 20_000 })
    const resp = page.waitForResponse((r) =>
      r.url().includes('/analysis/histogram/')
      && r.request().postData()?.includes('"exclusions"') === true, { timeout: 20_000 })
    await page.locator('[data-menu-exclude-selection]').click()
    await resp
    await expect(nValue(page)).toHaveText('6')
    await expect(page.locator('[data-exclusion-rule]')).toHaveCount(1)
  })

  test('全排除显示中性空态与清除入口', async ({ page }) => {
    await openAnalysis(page)
    await page.getByTestId('exclusion-rules-trigger').click()
    await page.locator('[data-exclusion-serials] textarea').fill('1 2 3 4 5 6 7 8')
    await page.getByTestId('exclusion-add-serials').click()
    await expect(page.getByTestId('exclusion-exhausted')).toBeVisible({ timeout: 20_000 })
    await expect(page.getByTestId('exclusion-clear-empty')).toBeVisible()
    await page.getByTestId('exclusion-clear-empty').click()
    await waitLoadingGone(page.locator(SINGLE))
    await selectParam(page, 'KELVIN_VIN')
    await expect(nValue(page)).toHaveText('7')
  })

  test('切参数保留规则，切文件清空', async ({ page }) => {
    await openAnalysis(page)
    await page.getByTestId('exclusion-rules-trigger').click()
    await page.locator('[data-exclusion-lo] input').fill('1000')
    await page.getByTestId('exclusion-add-range').click()
    await expect(page.locator('[data-exclusion-rule]')).toHaveCount(1)

    await selectParam(page, 'EDGE_HI')
    await waitLoadingGone(page.locator(SINGLE))
    await expect(page.locator('[data-exclusion-rule]')).toHaveCount(1)
    await expect(nValue(page)).toHaveText('7')

    await selectAnalysisFile(page, SEEDED_FILES.GAGE_S1)
    await waitLoadingGone(page.locator(SINGLE))
    await expect(page.getByTestId('exclusion-rules-trigger')).toContainText('(0)')
  })
})
```

- [ ] **Step 3: 跑 T2/T3 确认红**

Run:
```bash
cd frontend && npx vitest run test/unit/exclusionRules.spec.ts
```
Expected: FAIL — `useSingleExclusions` 不存在。

Run（单发，不并发其它 Playwright）:
```bash
cd frontend && npx playwright test e2e/analysis/data-exclusions.spec.ts --project=P1 --workers=1 --retries=0
```
Expected: FAIL — 找不到 `exclusion-rules-trigger` / 无 `data-menu-exclude-selection`。

- [ ] **Step 4: 实现面板与右键接线**

Create `frontend/src/pages/analysis/composables/useSingleExclusions.ts`:

```typescript
import { watch, type Ref } from 'vue'
import { appendExclusionRule, type ExclusionRule } from '../exclusionRules'
import type { ChartSelection } from './selectionGeometry'

export function useSingleExclusions(
  fileId: Ref<number | null>,
  selectedParam: Ref<string>,
  rules: Ref<ExclusionRule[]>,
) {
  watch(fileId, () => { rules.value = [] })

  function excludeSelection(sel: ChartSelection) {
    if (sel.kind !== 'value_range' || !selectedParam.value) return
    rules.value = appendExclusionRule(rules.value, {
      kind: 'value_range',
      param: selectedParam.value,
      lo: sel.lo,
      hi: sel.hi,
    })
  }

  return { excludeSelection }
}
```

Create `ExclusionRulesPanel.vue`:

```vue
<template>
  <el-popover trigger="click" placement="bottom-start" :width="380"
              popper-class="dp-exclusion-rules-popper">
    <template #reference>
      <button type="button" class="exclusion-trigger"
              data-testid="exclusion-rules-trigger">
        排除数据 ({{ rules.length }})
      </button>
    </template>
    <div class="exclusion-panel" data-exclusion-panel>
      <div class="exclusion-title">排除数据</div>
      <el-input v-model="serialText" type="textarea" :rows="2"
                data-exclusion-serials placeholder="序列号，逗号/空格/换行分隔" />
      <button type="button" class="exclusion-btn"
              data-testid="exclusion-add-serials" @click="addSerials">排除序列号</button>
      <div class="exclusion-row">
        <span class="exclusion-param">{{ currentParam || '未选择测试项' }}</span>
        <el-input v-model="loText" size="small" data-exclusion-lo placeholder="下限" />
        <span>~</span>
        <el-input v-model="hiText" size="small" data-exclusion-hi placeholder="上限" />
        <button type="button" class="exclusion-btn"
                data-testid="exclusion-add-range" :disabled="!currentParam"
                @click="addRange">排除范围</button>
      </div>
      <div v-if="validationError" class="exclusion-error">{{ validationError }}</div>
      <div v-if="rules.length" class="exclusion-rules">
        <span v-for="(rule, i) in rules" :key="i" class="exclusion-chip" data-exclusion-rule>
          {{ exclusionLabel(rule) }}
          <button type="button" aria-label="删除排除规则" @click="remove(i)">×</button>
        </span>
      </div>
      <div v-else class="exclusion-empty">暂无排除规则</div>
      <div class="exclusion-foot">当前规则已排除 {{ excludedCount }} 行</div>
      <div class="exclusion-help">
        仅影响当前文件分析计算；切测试项保留，切文件/换账号清空；不修改源文件。
      </div>
      <button v-if="rules.length" type="button" class="exclusion-clear"
              data-testid="exclusion-clear" @click="emit('update:rules', [])">全部清除</button>
    </div>
  </el-popover>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import {
  appendExclusionRule, createRangeRule, exclusionLabel, parseSerialInput,
  removeExclusionAt, type ExclusionRule,
} from '../exclusionRules'

const props = withDefaults(defineProps<{
  rules: ExclusionRule[]
  currentParam?: string
  excludedCount?: number
}>(), { currentParam: '', excludedCount: 0 })

const emit = defineEmits<{ 'update:rules': [rules: ExclusionRule[]] }>()
const serialText = ref('')
const loText = ref('')
const hiText = ref('')
const validationError = ref('')

function addSerials() {
  const serials = parseSerialInput(serialText.value)
  if (!serials.length) { validationError.value = '请输入至少一个序列号'; return }
  validationError.value = ''
  emit('update:rules', appendExclusionRule(props.rules, { kind: 'serials', serials }))
  serialText.value = ''
}

function addRange() {
  const result = createRangeRule(props.currentParam, loText.value, hiText.value)
  if ('error' in result) { validationError.value = result.error; return }
  validationError.value = ''
  emit('update:rules', appendExclusionRule(props.rules, result.rule))
  loText.value = ''
  hiText.value = ''
}

function remove(index: number) {
  emit('update:rules', removeExclusionAt(props.rules, index))
}
</script>

<style scoped>
.exclusion-trigger {
  border: 1px solid var(--border-2); background: var(--bg-2); color: var(--text-2);
  border-radius: 4px; height: 24px; padding: 0 8px;
  font-size: var(--p-fs-dense); cursor: pointer;
}
.exclusion-trigger:hover { color: var(--brand); border-color: var(--brand); }
.exclusion-panel { display: flex; flex-direction: column; gap: 8px; }
.exclusion-title { font-weight: 600; color: var(--text); font-size: var(--p-fs-dense); }
.exclusion-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.exclusion-param { font-size: var(--p-fs-dense); color: var(--text-2); }
.exclusion-btn, .exclusion-clear {
  border: 1px solid var(--border-2); background: var(--bg-2); color: var(--text);
  border-radius: 4px; padding: 4px 8px; font-size: var(--p-fs-dense); cursor: pointer;
}
.exclusion-btn:disabled { opacity: .5; cursor: default; }
.exclusion-error { color: var(--error-2); font-size: var(--p-fs-micro); }
.exclusion-rules { display: flex; flex-wrap: wrap; gap: 6px; }
.exclusion-chip {
  display: inline-flex; align-items: center; gap: 4px; padding: 2px 6px;
  border-radius: 4px; background: color-mix(in srgb, var(--brand) 10%, transparent);
  color: var(--text); font-size: var(--p-fs-micro);
}
.exclusion-chip button { border: 0; background: transparent; color: var(--text-2); cursor: pointer; }
.exclusion-empty, .exclusion-foot, .exclusion-help { font-size: var(--p-fs-micro); color: var(--text-2); }
.exclusion-clear { align-self: flex-start; }
</style>
```

Modify `DataFilterSection.vue`:

```vue
<script setup lang="ts">
import ExclusionRulesPanel from './ExclusionRulesPanel.vue'
import type { ExclusionRule } from '../exclusionRules'
// 现有 props 增加：
  showExclusions?: boolean
  currentParam?: string
  excludedRowCount?: number
  exclusionRules?: ExclusionRule[]
// withDefaults 增加：
  showExclusions: false,
  currentParam: '',
  excludedRowCount: 0,
  exclusionRules: () => [],
// emits 增加：
  (e: 'update:exclusionRules', val: ExclusionRule[]): void
</script>
```

模板在 `.filter-checkboxes` 之后加：

```vue
      <div v-if="showExclusions" class="exclusion-slot">
        <ExclusionRulesPanel
          :rules="exclusionRules"
          :current-param="currentParam"
          :excluded-count="excludedRowCount"
          @update:rules="emit('update:exclusionRules', $event)"
        />
      </div>
```

bar 样式追加：

```css
.filter-section--bar .exclusion-slot { order: 5; }
```

Modify `ChartContextMenu.vue`：

```vue
        <button type="button" role="menuitem" data-menu-exclude-selection
                @click="emit('exclude')">排除选中数据</button>
```

并在 `defineEmits` 加 `exclude: []`。

Modify `useChartBrushSelect.ts`：新增并返回

```typescript
  function consumeSelection(cb: (sel: ChartSelection) => void) {
    if (selection.value) cb(selection.value)
    clearSelection()
  }
```

```typescript
  return { menu, selection, clearSelection, closeMenu, createAndClose, consumeSelection }
```

Modify `HistogramChart.vue`：

```vue
    <ChartContextMenu
      :menu="brush.menu"
      @create="brush.createAndClose"
      @exclude="excludeAndClose"
      @clear="brush.clearSelection"
      @close="brush.closeMenu"
    />
```

```typescript
const emit = defineEmits<{
  'create-subset': [sel: ChartSelection]
  'exclude-selection': [sel: ChartSelection]
}>()

function excludeAndClose() {
  brush.consumeSelection((sel) => emit('exclude-selection', sel))
}
```

Modify `useHistogram.ts`：

```typescript
import { toRequestExclusions, type ExclusionRule } from '../exclusionRules'
// 参数末尾：
  exclusions: Ref<ExclusionRule[]> = ref([]),
) {
  const excludedRowCount = ref(0)
// useAsyncData 解构改为：
const {
  loading: histLoading, error: histError, errorCode: histErrorCode, run,
} = useAsyncData<any>({ silent: true })
```

返回体追加 `histErrorCode`。

请求体加：

```typescript
      exclusions: toRequestExclusions(exclusions.value),
```

`loadHistogramNow` 开头、`histError.value = null` 后加 `excludedRowCount.value = 0`；早退分支同样置 0；响应落地后：

```typescript
    if (result?.results) {
      excludedRowCount.value = Number(result.excluded_row_count ?? 0)
      histogramUpdateView(result.results as Record<string, any>)
    }
```

watch 加：

```typescript
  watch(exclusions, () => loadHistogram(), { deep: true })
```

return 加 `excludedRowCount`。

Modify `useTabFileParams.ts`：

```typescript
import type { ExclusionRule } from '../exclusionRules'

export type TabFilterPayload = {
  // ...
  exclusions?: ExclusionRule[]
}
```

Modify `SingleParamTab.vue`：

```typescript
import { useSingleExclusions } from '../composables/useSingleExclusions'
// storeToRefs 增加 exclusionRules
const { excludeSelection } = useSingleExclusions(
  fileId, localSelectedParam, exclusionRules)
// useHistogram 调用末尾追加 exclusionRules；解构增加 excludedRowCount
```

模板：

```vue
        <DataFilterSection
          variant="bar"
          v-model:ignore-no-limit="ignoreNoLimit"
          v-model:ignore-no-test-value="ignoreNoTestValue"
          v-model:data-only-bin1="dataOnlyBin1"
          v-model:only-fail-test-item="onlyFailTestItem"
          v-model:only-low-cpk="onlyLowCpk"
          v-model:outlier-handling="outlierHandling"
          v-model:iqr-multiplier="iqrMultiplier"
          show-exclusions
          :current-param="localSelectedParam"
          :excluded-row-count="excludedRowCount"
          v-model:exclusion-rules="exclusionRules"
        />
```

```vue
          <HistogramChart
            ...
            enable-selection
            @create-subset="subsetPanels.create"
            @exclude-selection="excludeSelection"
          />
```

把现有 `ErrorBanner` 改为只接非全排除错误，并在其前加中性空态。`exclusionsExhausted`
覆盖“参数列表快路径先被全排除”的情况（此时 selectedParam 为空、histogram 根本不会再发）：

```typescript
const exclusionsExhausted = computed(() =>
  exclusionRules.value.length > 0
  && !params.value.length
  && !tabLoading.value
  && !!fileId.value)
```

```vue
      <div v-if="exclusionsExhausted" class="exclusion-empty-state"
           data-testid="exclusion-exhausted">
        <span>排除后没有剩余数据</span>
        <button type="button" data-testid="exclusion-clear-empty"
                @click="exclusionRules = []">清除排除规则</button>
      </div>
      <ErrorBanner
        v-else-if="histError && histErrorCode !== 'empty_exclusions'"
        :message="histError"
        title="直方图数据加载失败"
        @retry="loadHistogram"
      />
      <div v-else-if="histErrorCode === 'empty_exclusions'" class="exclusion-empty-state"
           data-testid="exclusion-exhausted">
        <span>排除后没有剩余数据</span>
        <button type="button" data-testid="exclusion-clear-empty"
                @click="exclusionRules = []">清除排除规则</button>
      </div>
```

`SingleParamTab` 的 `useHistogram` 解构增加 `histErrorCode`。样式追加：

```css
.exclusion-empty-state {
  display: flex; align-items: center; gap: 10px;
  padding: 12px; border: 1px solid var(--border-2); border-radius: 6px;
  color: var(--text-2); font-size: var(--p-fs-dense);
}
.exclusion-empty-state button {
  border: 1px solid var(--border-2); background: var(--bg-2);
  color: var(--brand); border-radius: 4px; padding: 4px 8px; cursor: pointer;
}
```

`filters()` payload 加：

```typescript
    exclusions: exclusionRules.value,
```

- [ ] **Step 5: 跑 T2/T3 与构建**

Run:
```bash
cd frontend && npx vitest run test/unit/exclusionRules.spec.ts
```
Expected: PASS。

Run（单发）:
```bash
cd frontend && npx playwright test e2e/analysis/data-exclusions.spec.ts --project=P1 --workers=1 --retries=0
```
Expected: 本文件当前全部用例绿（Task 9 再加 serial/box 接线用例）。

Run:
```bash
cd frontend && npm run build
```
Expected: `build complete`。

- [ ] **Step 6: 提交**

```bash
git add frontend/src/pages/analysis/components/ExclusionRulesPanel.vue frontend/src/pages/analysis/composables/useSingleExclusions.ts frontend/src/pages/analysis/singleParamTabControls.css frontend/src/pages/analysis/components/DataFilterSection.vue frontend/src/pages/analysis/components/ChartContextMenu.vue frontend/src/pages/analysis/composables/useChartBrushSelect.ts frontend/src/pages/analysis/components/HistogramChart.vue frontend/src/pages/analysis/components/SingleParamTab.vue frontend/src/pages/analysis/composables/useHistogram.ts frontend/src/pages/analysis/composables/useTabFileParams.ts frontend/test/unit/exclusionRules.spec.ts frontend/e2e/analysis/data-exclusions.spec.ts
git commit -m "feat(analysis-ui): add exclusion panel and histogram action"
```

---

## Task 9: 其它图表与子集继承排除规则

**Files:**
- Modify: `frontend/src/pages/analysis/composables/useSerialDistribution.ts`
- Modify: `frontend/src/pages/analysis/composables/useQQPlot.ts`
- Modify: `frontend/src/pages/analysis/composables/useBoxPlot.ts`
- Modify: `frontend/src/api/analysis.ts`
- Modify: `frontend/src/pages/analysis/composables/selectionGeometry.ts`
- Modify: `frontend/src/pages/analysis/composables/useSubsetPanels.ts`
- Modify: `frontend/src/pages/analysis/components/SingleParamTab.vue`
- Modify: `frontend/test/unit/selectionGeometry.spec.ts`
- Modify: `frontend/e2e/analysis/data-exclusions.spec.ts`

**Interfaces:**
- Consumes: Task 7 `ExclusionRule` / `toRequestExclusions`。
- Produces: `buildSubsetRequest(...).exclusions`；serial/QQ/box 请求均带 `exclusions`；规则变化重载子集面板。

- [ ] **Step 1: 写 T2 请求映射失败测试**

在 `frontend/test/unit/selectionGeometry.spec.ts` 追加：

```typescript
import { buildSubsetRequest } from '../../src/pages/analysis/composables/selectionGeometry'

it('子集请求继承排除规则', () => {
  const exclusions = [
    { kind: 'value_range' as const, param: 'VCC', lo: 1.2, hi: 1.8 },
  ]
  const body = buildSubsetRequest({
    fileId: 1,
    ignoreNoLimit: false,
    ignoreNoTestValue: false,
    dataOnlyBin1: false,
    onlyFailTestItem: false,
    onlyLowCpk: false,
    iqrMultiplier: 1.5,
    chartConfig: ['kde'],
    exclusions,
  }, 'VCC', { kind: 'value_range', lo: 2.0, hi: null })
  expect(body.exclusions).toEqual(exclusions)
})
```

在 `frontend/e2e/analysis/data-exclusions.spec.ts` 追加一条用例与 import：

```typescript
import { ensureChartToggles } from '../helpers/params'
```

```typescript
  test('序列图与箱线图请求继承排除规则', async ({ page }) => {
    await openAnalysis(page)
    await ensureChartToggles(page, { serial: true, box: true })
    await waitLoadingGone(page.locator(SINGLE))

    const serialReq = page.waitForRequest((r) =>
      r.url().includes('/analysis/serial_distribution/')
      && r.postData()?.includes('"exclusions"') === true, { timeout: 20_000 })
    const boxReq = page.waitForRequest((r) =>
      r.url().includes('/statistics/boxplot/')
      && r.postData()?.includes('"exclusions"') === true, { timeout: 20_000 })

    await page.getByTestId('exclusion-rules-trigger').click()
    await page.locator('[data-exclusion-lo] input').fill('1000')
    await page.getByTestId('exclusion-add-range').click()
    await serialReq
    await boxReq
  })
```

- [ ] **Step 2: 跑测试确认红**

Run:
```bash
cd frontend && npx vitest run test/unit/selectionGeometry.spec.ts
```
Expected: FAIL — `ctx.exclusions` 未进入请求体。

- [ ] **Step 3: 实现接线**

`selectionGeometry.ts`：

```typescript
import { toRequestExclusions, type ExclusionRule } from '../exclusionRules'

export interface SubsetRequestCtx {
  // ...
  exclusions?: ExclusionRule[]
}

// buildSubsetRequest 返回体增加：
    exclusions: toRequestExclusions(ctx.exclusions ?? []),
```

`useSubsetPanels.ts`：

```typescript
        exclusions: store.exclusionRules,
```

在 `effectScope` 的 watch 区追加：

```typescript
    watch(() => store.exclusionRules, () => {
      for (const panel of panels.value) void load(panel)
    }, { deep: true })
```

`useSerialDistribution.ts`：

```typescript
import { toRequestExclusions, type ExclusionRule } from '../exclusionRules'
// 签名末尾：
  exclusions: Ref<ExclusionRule[]> = ref([]),
// 请求体：
      exclusions: toRequestExclusions(exclusions.value),
// watch 区：
  watch(exclusions, () => {
    if (serialEnabled.value) loadSerialDistribution()
  }, { deep: true })
```

`useQQPlot.ts`：

```typescript
import { toRequestExclusions, type ExclusionRule } from '../exclusionRules'
// 签名末尾：
  exclusions: Ref<ExclusionRule[]> = ref([]),
// 请求体：
      exclusions: toRequestExclusions(exclusions.value),
// watch 区：
  watch(exclusions, () => loadQQPlot(), { deep: true })
```

`analysis.ts`：

```typescript
  getBoxPlot(fileId: number, params: string[], groupBy?: string, dataOnlyBin1?: boolean,
             iqrMultiplier?: number, exclusions?: unknown[],
             config?: AxiosRequestConfig) {
    const body: Record<string, unknown> = {
      file_id: fileId,
      params,
      exclusions: exclusions ?? [],
    }
    if (groupBy) body.group_by = groupBy
    if (dataOnlyBin1) body.data_only_bin1 = dataOnlyBin1
    if (iqrMultiplier != null) body.iqr_multiplier = iqrMultiplier
    return api.post('/statistics/boxplot/', body, config)
  },
```

`useBoxPlot.ts`：

```typescript
import { toRequestExclusions, type ExclusionRule } from '../exclusionRules'
// 签名末尾：
  exclusions: Ref<ExclusionRule[]> = ref([]),
// 调用：
      (signal) => analysisApi.getBoxPlot(
        fileId, [selectedParam.value], groupBy.value || undefined,
        dataOnlyBin1.value, iqrMultiplier.value,
        toRequestExclusions(exclusions.value), { signal }),
// watch：
  watch(exclusions, () => { if (selectedParam.value) loadBoxPlot() }, { deep: true })
```

`SingleParamTab.vue` 的三个 composable 调用末尾追加 `exclusionRules`（位置按各自签名最后一个参数）：

```typescript
  serialCol,
  iqrMultiplier,
  customLow,
  customHigh,
  exclusionRules,
```

```typescript
  showQQPlot,
  dataOnlyBin1,
  iqrMultiplier,
  exclusionRules,
```

```typescript
  groupBy,
  showBoxPlot,
  dataOnlyBin1,
  iqrMultiplier,
  exclusionRules,
```

- [ ] **Step 4: 跑 T2/T3 与构建**

Run:
```bash
cd frontend && npx vitest run test/unit/selectionGeometry.spec.ts
```
Expected: PASS。

Run（单发）:
```bash
cd frontend && npx playwright test e2e/analysis/data-exclusions.spec.ts --project=P1 --workers=1 --retries=0
```
Expected: 全部用例绿，包含 serial/box 请求继承断言。

Run:
```bash
cd frontend && npm run build
```
Expected: `build complete`。

- [ ] **Step 5: 提交**

```bash
git add frontend/src/pages/analysis/composables/useSerialDistribution.ts frontend/src/pages/analysis/composables/useQQPlot.ts frontend/src/pages/analysis/composables/useBoxPlot.ts frontend/src/api/analysis.ts frontend/src/pages/analysis/composables/selectionGeometry.ts frontend/src/pages/analysis/composables/useSubsetPanels.ts frontend/src/pages/analysis/components/SingleParamTab.vue frontend/test/unit/selectionGeometry.spec.ts frontend/e2e/analysis/data-exclusions.spec.ts
git commit -m "feat(analysis-ui): propagate exclusions to all single-file charts"
```

---

## Task 10: SITE 设置与“仅此项 Fail”

**Files:**
- Modify: `frontend/src/pages/analysis/components/SiteStatsTable.vue`
- Modify: `frontend/src/pages/analysis/components/SingleParamTab.vue`
- Modify: `frontend/src/pages/analysis/composables/useHistogram.ts`
- Test: `frontend/e2e/analysis/site-only-item-fail.spec.ts`

**Interfaces:**
- Consumes: Task 3 backend `site_only_item_fail`；Task 7 `siteOnlyItemFail` store 字段。
- Produces: `SiteStatsTable` props `siteOnlyItemFail` / `dataOnlyBin1` + `update:siteOnlyItemFail`。

- [ ] **Step 1: 写 T3 失败测试**

Create `frontend/e2e/analysis/site-only-item-fail.spec.ts`：

```typescript
import { test, expect, type Page } from '@playwright/test'
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs'
import { gotoApp } from '../helpers/nav'
import { uploadFile } from '../helpers/upload'
import { cleanupQuiet, deleteFilesByNameQuiet } from '../helpers/cleanup'
import { loginAs } from '../helpers/auth'
import { waitLoadingGone } from '../helpers/charts'
import { selectAnalysisFile, selectParam, filterControl } from '../helpers/params'

const PREFIX = 'e2e_site_only_'
const SINGLE = '.single-param-tab'
const CSV = [
  'CTA8280F,',
  'Device Name,TEST_DEVICE,',
  '[Data]',
  'Index_No,Dut_No,Serial_No,Site_No,Dut_Pass,SW_Bin,X_COORD,Y_COORD,QR_Code,Test_Time,Data_Num,A,B,',
  'Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,V,V,',
  'Min,Min,Min,Min,Min,Min,Min,Min,Min,Min,Min,0,0,',
  'Max,Max,Max,Max,Max,Max,Max,Max,Max,Max,Max,2,2,',
  '1,1,1,1,TRUE,99,0,0,None,4.1,10,3.0,1.0,',
  '2,1,2,1,TRUE,99,0,0,None,4.1,10,1.0,3.0,',
  '3,1,3,2,TRUE,1,0,0,None,4.1,10,1.0,1.0,',
  '4,1,4,2,TRUE,99,0,0,None,4.1,10,1.0,3.0,',
  '',
].join('\n')

let filename = ''
let csvPath = ''

async function openAnalysis(page: Page) {
  await gotoApp(page, '/analysis')
  await selectAnalysisFile(page, filename)
  await waitLoadingGone(page.locator(SINGLE))
  await selectParam(page, 'B')
  await waitLoadingGone(page.locator(SINGLE))
}

test.describe('SITE 仅此项 Fail', { tag: ['@p1', '@analysis'] }, () => {
  test.describe.configure({ mode: 'serial' })

  test.beforeAll(async ({ browser }) => {
    filename = `${PREFIX}${Date.now()}.csv`
    csvPath = path.join(os.tmpdir(), filename)
    fs.writeFileSync(csvPath, CSV, 'utf-8')
    const page = await browser.newPage()
    await gotoApp(page, '/data')
    await page.locator('button').filter({ hasText: '上传文件' }).click()
    await uploadFile(page, csvPath)
    await expect(page.getByText(/上传成功/).first()).toBeVisible({ timeout: 60_000 })
    await page.close()
  })

  test.afterAll(async ({ browser }) => {
    cleanupQuiet(csvPath)
    const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] } })
    const page = await ctx.newPage()
    await loginAs(page, 'admin')
    await deleteFilesByNameQuiet(page, PREFIX)
    await ctx.close()
  })

  for (const theme of ['light', 'night'] as const) {
    test(`SITE 设置切换（${theme}）`, async ({ page }) => {
      if (theme === 'night') {
        await page.addInitScript(() => localStorage.setItem('theme', 'night'))
      }
      await openAnalysis(page)
      const table = page.locator('[data-site-stats]')
      await expect(table).toContainText('50.000%(4)')

      await page.getByTestId('site-stats-settings').click()
      await page.locator('.dp-site-stats-popper .el-checkbox')
        .filter({ hasText: '仅此项 Fail' }).click()
      await expect(table).toContainText('33.333%(3)')
      // 直方图 N 不受 SITE 开关影响
      const histN = page.locator(`${SINGLE} .stats-summary .stat-item`)
        .filter({ has: page.locator('.stat-label', { hasText: /^N$/ }) })
        .locator('.stat-value')
      await expect(histN).toHaveText('4')
    })
  }

  test('Bin1 时开关禁用', async ({ page }) => {
    await openAnalysis(page)
    await filterControl(page, 'data-only-bin1').click()
    await waitLoadingGone(page.locator(SINGLE))
    await page.getByTestId('site-stats-settings').click()
    const checkbox = page.locator('.dp-site-stats-popper .el-checkbox')
      .filter({ hasText: '仅此项 Fail' })
    await expect(checkbox).toHaveClass(/is-disabled/)
    await expect(page.locator('.dp-site-stats-popper')).toContainText('Bin1 已移除失败芯片')
  })
})
```

- [ ] **Step 2: 跑测试确认红**

Run（单发）:
```bash
cd frontend && npx playwright test e2e/analysis/site-only-item-fail.spec.ts --project=P1 --workers=1 --retries=0
```
Expected: FAIL — 无 `site-stats-settings`。

- [ ] **Step 3: 实现 SITE 设置**

`useHistogram.ts` 在签名末尾、`exclusions` 后加：

```typescript
  siteOnlyItemFail: Ref<boolean> = ref(false),
```

请求体加：

```typescript
      site_only_item_fail: siteOnlyItemFail.value,
```

watch 加：

```typescript
  watch(siteOnlyItemFail, () => loadHistogram())
```

`SiteStatsTable.vue` 改为：

```vue
<template>
  <el-card shadow="hover" :body-style="{ padding: '8px' }" data-site-stats>
    <div class="table-header">
      <span>📱 Site统计</span>
      <ChartSettingsPopover
        title="SITE 统计设置"
        popper-class="dp-site-stats-popper"
        testid="site-stats-settings"
        :width="260"
      >
        <el-checkbox
          :model-value="siteOnlyItemFail"
          :disabled="dataOnlyBin1"
          @change="emit('update:siteOnlyItemFail', $event)"
        >仅此项 Fail</el-checkbox>
        <div class="site-settings-help">排除在其他测试项也失败的芯片</div>
        <div v-if="dataOnlyBin1" class="site-settings-hint">Bin1 已移除失败芯片</div>
      </ChartSettingsPopover>
    </div>
    <el-table v-if="siteStats.length" ...>...</el-table>
    <el-empty
      v-else-if="!siteStatsError"
      :description="siteOnlyItemFail ? '当前口径下无芯片' : '暂无数据'"
      :image-size="40"
    />
    <div v-else class="error-msg">{{ siteStatsError }}</div>
  </el-card>
</template>
```

script：

```typescript
import ChartSettingsPopover from './ChartSettingsPopover.vue'

interface Props {
  siteStats: SiteStatRow[]
  siteStatsError: string
  siteOnlyItemFail?: boolean
  dataOnlyBin1?: boolean
}
withDefaults(defineProps<Props>(), {
  siteOnlyItemFail: false,
  dataOnlyBin1: false,
})
const emit = defineEmits<{ 'update:siteOnlyItemFail': [value: boolean] }>()
```

样式：

```css
.table-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.site-settings-help, .site-settings-hint {
  font-size: var(--p-fs-micro);
  color: var(--text-2);
  margin-top: 6px;
}
.site-settings-hint { color: var(--warn); }
```

`SingleParamTab.vue`：

```typescript
// storeToRefs 增加 siteOnlyItemFail
// useHistogram 调用末尾追加 siteOnlyItemFail
```

```vue
      <SiteStatsTable
        :site-stats="siteStats"
        :site-stats-error="siteStatsError"
        :data-only-bin1="dataOnlyBin1"
        v-model:site-only-item-fail="siteOnlyItemFail"
      />
```

- [ ] **Step 4: 跑 T3 与构建**

Run（单发）:
```bash
cd frontend && npx playwright test e2e/analysis/site-only-item-fail.spec.ts --project=P1 --workers=1 --retries=0
```
Expected: 3 条绿（light/night/Bin1 禁用）。

Run:
```bash
cd frontend && npm run build
```
Expected: `build complete`。

- [ ] **Step 5: 提交**

```bash
git add frontend/src/pages/analysis/components/SiteStatsTable.vue frontend/src/pages/analysis/components/SingleParamTab.vue frontend/src/pages/analysis/composables/useHistogram.ts frontend/e2e/analysis/site-only-item-fail.spec.ts
git commit -m "feat(analysis-ui): add site only-item fail setting"
```

---

## Task 11: 查看数据三行表头计数

**Files:**
- Modify: `frontend/src/pages/data/components/browser/browserColumns.ts`
- Modify: `frontend/src/pages/data/components/browser/data-browser-grid.css`
- Modify: `frontend/test/unit/browserColumns.spec.ts`
- Modify: `frontend/e2e/data/view-data-header.spec.ts`
- Create: `frontend/e2e/data/view-data-header-counts.spec.ts`

**Interfaces:**
- Consumes: Task 5 page1 `col_meta.valid_count/only_item_fail_count`。
- Produces: `BrowserColMeta` 可选计数；有计数时 `headerName` 三行、`headerClass="dp-header-2l dp-header-3l"`。

- [ ] **Step 1: 写 T2/T3 失败测试**

在 `frontend/test/unit/browserColumns.spec.ts` 追加：

```typescript
  it('有普查计数时追加第三行与 tooltip', () => {
    const byField = Object.fromEntries(defs({
      colMeta: {
        A: { unit: 'ohm', min: '0', max: '2', valid_count: 7, only_item_fail_count: 3 },
      },
    }).map((d: any) => [d.field, d]))
    expect(byField.A.headerName).toBe('A (ohm)\n[0, 2]\n有效 7 · 仅本项 Fail 3')
    expect(byField.A.headerClass).toBe('dp-header-2l dp-header-3l')
    expect(byField.A.headerTooltip).toContain('有效 7')
    expect(byField.A.headerTooltip).toContain('仅本项 Fail 3')
  })

  it('无计数时仍保持两行且不挂三行类', () => {
    const byField = Object.fromEntries(defs().map((d: any) => [d.field, d]))
    expect(byField.A.headerName).toBe('A (ohm)\n[0, 2]')
    expect(byField.A.headerClass).toBe('dp-header-2l')
  })
```

修改 `frontend/e2e/data/view-data-header.spec.ts` 现有断言：

```typescript
      const lines = text.split('\n')
      expect(lines.length, `表头应为三行，实际：${JSON.stringify(text)}`).toBe(3)
      expect(lines[1]).toMatch(/^\[.+, .+\]$/)
      expect(lines[2]).toMatch(/^有效 \d+ · 仅本项 Fail \d+$/)
      expect(geom.length, '真实行盒应恰好三行').toBe(3)
```

Create `frontend/e2e/data/view-data-header-counts.spec.ts`：

```typescript
import { test, expect } from '@playwright/test'
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs'
import { gotoApp } from '../helpers/nav'
import { uploadFile } from '../helpers/upload'
import { cleanupQuiet, deleteFilesByNameQuiet } from '../helpers/cleanup'
import { loginAs } from '../helpers/auth'
import { openViewTab } from '../helpers/viewTab'

const PREFIX = 'e2e_hdr_count_'
const CSV = [
  'CTA8280F,', 'Device Name,TEST_DEVICE,', '[Data]',
  'Index_No,Dut_No,Serial_No,Site_No,Dut_Pass,SW_Bin,X_COORD,Y_COORD,QR_Code,Test_Time,Data_Num,A,B,',
  'Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,Unit,V,V,',
  'Min,Min,Min,Min,Min,Min,Min,Min,Min,Min,Min,0,0,',
  'Max,Max,Max,Max,Max,Max,Max,Max,Max,Max,Max,2,2,',
  '1,1,1,1,TRUE,1,0,0,None,4.1,10,1.0,1.0,',
  '2,1,2,1,TRUE,99,0,0,None,4.1,10,3.0,1.0,',
  '3,1,3,2,TRUE,99,0,0,None,4.1,10,1.0,3.0,',
  '4,1,4,2,TRUE,99,0,0,None,4.1,10,1.0,1.0,',
  '',
].join('\n')

let filename = ''
let csvPath = ''

test.describe('查看数据表头普查计数', { tag: ['@p2', '@data'] }, () => {
  test.beforeAll(async ({ browser }) => {
    filename = `${PREFIX}${Date.now()}.csv`
    csvPath = path.join(os.tmpdir(), filename)
    fs.writeFileSync(csvPath, CSV, 'utf-8')
    const page = await browser.newPage()
    await gotoApp(page, '/data')
    await page.locator('button').filter({ hasText: '上传文件' }).click()
    await uploadFile(page, csvPath)
    await expect(page.getByText(/上传成功/).first()).toBeVisible({ timeout: 60_000 })
    await page.close()
  })

  test.afterAll(async ({ browser }) => {
    cleanupQuiet(csvPath)
    const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] } })
    const page = await ctx.newPage()
    await loginAs(page, 'admin')
    await deleteFilesByNameQuiet(page, PREFIX)
    await ctx.close()
  })

  test('A/B 表头显示固定全文件计数', async ({ page }) => {
    await openViewTab(page, filename)
    await expect(page.locator('.ag-row').first()).toBeVisible({ timeout: 30_000 })
    // A/B 在系统列右侧，先横向滚到表头虚拟窗口里
    await page.locator('.ag-header-viewport').evaluate((el) => {
      el.scrollLeft = el.scrollWidth
    })
    const aHeader = page.locator('.ag-header-cell').filter({ hasText: 'A (V)' }).first()
    const bHeader = page.locator('.ag-header-cell').filter({ hasText: 'B (V)' }).first()
    await expect(aHeader).toContainText('有效 3 · 仅本项 Fail 1')
    await expect(bHeader).toContainText('有效 2 · 仅本项 Fail 1')
  })
})
```

- [ ] **Step 2: 跑测试确认红**

Run:
```bash
cd frontend && npx vitest run test/unit/browserColumns.spec.ts
```
Expected: FAIL — 无第三行/三行类。

- [ ] **Step 3: 实现三行表头**

`BrowserColMeta`：

```typescript
export interface BrowserColMeta {
  unit: string
  min: string
  max: string
  valid_count?: number
  only_item_fail_count?: number
}
```

把 `buildBrowserColumnDefs` 内的 header 构造改为：

```typescript
    let lines = [col]
    let tooltipParts = [col]
    let hasRange = false
    let hasCounts = false
    if (meta) {
      const parts = [col]
      if (meta.unit && meta.unit !== '-' && meta.unit !== 'None') {
        parts.push(` (${meta.unit})`)
      }
      const nameLine = parts.join('')
      lines = [nameLine]
      tooltipParts = [nameLine]
      if (meta.min !== '' || meta.max !== '') {
        const rangeLine = `[${meta.min || '-'}, ${meta.max || '-'}]`
        lines.push(rangeLine)
        tooltipParts.push(rangeLine)
        hasRange = true
      }
      if (typeof meta.valid_count === 'number'
          && typeof meta.only_item_fail_count === 'number') {
        const countLine =
          `有效 ${meta.valid_count} · 仅本项 Fail ${meta.only_item_fail_count}`
        lines.push(countLine)
        tooltipParts.push(
          `${countLine}（到达且数值有限；全部测试项中只有该项失败）`)
        hasCounts = true
      }
    }
    const header = lines.join('\n')
    const headerTooltip = (hasRange || hasCounts) ? tooltipParts.join(' ') : undefined
    const headerClasses = []
    if (hasRange) headerClasses.push('dp-header-2l')
    if (hasCounts) headerClasses.push('dp-header-3l')
```

colDef：

```typescript
      headerName: header,
      headerTooltip,
      ...(headerClasses.length ? { headerClass: headerClasses.join(' ') } : {}),
```

删除旧的 `if (headerTooltip) ...` / `if (hasRange) ...` 两行。

`data-browser-grid.css` 追加：

```css
:deep(.ag-custom-theme.ag-theme-quartz .ag-header-cell.dp-header-3l .ag-header-cell-text) {
  line-height: 1.2;
}
```

- [ ] **Step 4: 跑 T2/T3 与构建**

Run:
```bash
cd frontend && npx vitest run test/unit/browserColumns.spec.ts
```
Expected: PASS。

Run（单发）:
```bash
cd frontend && npx playwright test e2e/data/view-data-header.spec.ts --project=P2 --workers=1 --retries=0
```
Expected: 2 条绿（light/night）。

Run（单发）:
```bash
cd frontend && npx playwright test e2e/data/view-data-header-counts.spec.ts --project=P2 --workers=1 --retries=0
```
Expected: 1 passed。

Run:
```bash
cd frontend && npm run build
```
Expected: `build complete`。

- [ ] **Step 5: 提交**

```bash
git add frontend/src/pages/data/components/browser/browserColumns.ts frontend/src/pages/data/components/browser/data-browser-grid.css frontend/test/unit/browserColumns.spec.ts frontend/e2e/data/view-data-header.spec.ts frontend/e2e/data/view-data-header-counts.spec.ts
git commit -m "feat(data-ui): show item census in table headers"
```

---

## Task 12: 仪表板总览列标签与说明

**Files:**
- Modify: `frontend/src/pages/dashboard/components/TestItemOverviewSection.vue`
- Modify: `frontend/e2e/dashboard/dashboard.spec.ts`

**Interfaces:**
- Consumes: Task 6 新 Fail 数值/百分比。
- Produces: 第 11 列表头“仅本项 Fail”，Top 区标题“Top 10 仅本项 Fail 测试项”，仍 11 列。

- [ ] **Step 1: 更新 T3 失败测试**

在 `frontend/e2e/dashboard/dashboard.spec.ts` 的 11 列表头数组改为：

```typescript
    const headers = ['参数名称', '数据点数', 'Mean', 'STD', 'Min', 'Max',
      'LSL', 'USL', 'CPK', 'CPK Level', '仅本项 Fail']
```

并追加断言：

```typescript
    await expect(table.locator('th').filter({ hasText: '仅本项 Fail' })).toHaveCount(1)
    await expect(table.locator('th').filter({ hasText: /^Fail$/ })).toHaveCount(0)
    if (await page.locator('.fail-chip').count()) {
      await expect(page.getByText('Top 10 仅本项 Fail 测试项')).toBeVisible()
    }
```

并把同文件已有旧断言：

```typescript
      await expect(page.getByText('Top 10 Fail 测试项')).toBeVisible()
```

改为：

```typescript
      await expect(page.getByText('Top 10 仅本项 Fail 测试项')).toBeVisible()
```

- [ ] **Step 2: 跑测试确认红**

Run（单发）:
```bash
cd frontend && npx playwright test e2e/dashboard/dashboard.spec.ts --project=P1 -g "测试项总览表格渲染" --workers=1 --retries=0
```
Expected: FAIL — 表头仍为 `Fail`、Top 标题仍是旧文案。

- [ ] **Step 3: 实现 UI 文案**

`TestItemOverviewSection.vue` 第 11 列：

```vue
      <el-table-column prop="fail_count" label="仅本项 Fail" width="130" align="center" sortable="custom">
        <template #default="{ row }">
          <span
            v-if="row.fail_count > 0"
            class="cell-fail"
            :title="`仅统计全部测试项中只有该项失败的芯片；分母为到达该测试项的有效芯片数`"
          >{{ row.fail_count }} ({{ formatPercent(row.percentage) }}%)</span>
          <span v-else class="cell-inactive" title="仅统计全部测试项中只有该项失败的芯片">0</span>
        </template>
      </el-table-column>
```

Top 标题：

```vue
      <div class="ov-sub">🔥 Top 10 仅本项 Fail 测试项 <span>信息形式 · 点击跳转分析</span></div>
```

- [ ] **Step 4: 跑 T3**

Run（单发）:
```bash
cd frontend && npx playwright test e2e/dashboard/dashboard.spec.ts --project=P1 -g "测试项总览" --workers=1 --retries=0
```
Expected: 总览相关用例绿。

- [ ] **Step 5: 提交**

```bash
git add frontend/src/pages/dashboard/components/TestItemOverviewSection.vue frontend/e2e/dashboard/dashboard.spec.ts
git commit -m "feat(dashboard-ui): label only-item fail column"
```

---

## Task 13: 介绍书与参考文档

**Files:**
- Modify: `docs/intro/guide/03-dashboard.md`
- Modify: `docs/intro/guide/04-data.md`
- Modify: `docs/intro/guide/05-analysis.md`
- Modify: `docs/intro/guide/10-faq.md`
- Modify: `docs/intro/.vitepress/theme/data.ts`
- Modify: `docs/intro/.vitepress/theme/components/HistDemo.vue`
- Modify: `docs/reference/ui-design-guide.md`

**Interfaces:**
- Consumes: Tasks 8–12 的最终用户可见行为。
- Produces: 介绍书与 UI 指南对排除规则、SITE 开关、三行表头与仪表板 Fail 新口径的描述。

- [ ] **Step 1: 更新文档文案**

`03-dashboard.md` / `data.ts`：

- “11 列统计 + CPK 比例条 + Top10 Fail 测试项榜”改为“11 列统计 + CPK 比例条 + Top10 仅本项 Fail 测试项榜”。
- 说明 Fail 只统计“全部测试项中只有该项失败”的芯片，百分比分母为到达该测试项的有效芯片数。

`04-data.md`：

- 查看数据表头由两行改为“参数名(单位) / 规格范围 / 有效 N · 仅本项 Fail N”。
- 写明计数按整个文件、不随 Pass/Fail/Site 筛选变化。

`05-analysis.md` / `10-faq.md`：

- 数据筛选新增排除规则：序列号与参数范围，规则取并集、切文件清空、不改源文件。
- 直方图右键“排除选中数据”与手动范围；SITE 卡右上设置“仅此项 Fail”。
- 说明 Bin1 开启时 SITE 开关禁用。

`HistDemo.vue`：

- 右键菜单增加“排除选中数据”，点击后用 toast 显示“已排除 N 颗（演示）”，计算演示图时排除选区。

`ui-design-guide.md`：

- §11.2 的“Fail 列 数量 (占比%)”改为“仅本项 Fail 列 数量 (占比%)，分母为到达数”。
- 查看数据表头描述改为三行。

- [ ] **Step 2: 构建介绍书并自检**

Run:
```bash
cd frontend && npm run intro:build
```
Expected: `build complete`。

Run:
```bash
node scripts/intro/check.mjs
```
Expected: `INTRO-CHECK PASS`。

- [ ] **Step 3: 浏览器走读**

Run 本地预览（一条命令，占一个终端）：
```bash
cd frontend && npm run intro:dev
```
检查：桌面 1440 与 420px；`/guide/05-analysis` 的排除交互、`/guide/04-data` 三行表头说明、`/guide/03-dashboard` 的仅本项 Fail 文案；控制台零 error。

- [ ] **Step 4: 提交**

```bash
git add docs/intro/guide/03-dashboard.md docs/intro/guide/04-data.md docs/intro/guide/05-analysis.md docs/intro/guide/10-faq.md docs/intro/.vitepress/theme/data.ts docs/intro/.vitepress/theme/components/HistDemo.vue docs/reference/ui-design-guide.md
git commit -m "docs(intro): document exclusions and only-item fail"
```

---

## Task 14: 全量门禁与收口

**Files:**
- Modify: `docs/tasks/todo.md`

- [ ] **Step 1: 提交前静态与单元门禁**

Run:
```bash
cd frontend && npx vitest run
```
Expected: 全绿，0 failed。

Run:
```bash
cd frontend && npm run lint:e2e
```
Expected: 无输出（tsc 通过）。

Run:
```bash
cd frontend && npm run build
```
Expected: `build complete`，无 TS 错误。

- [ ] **Step 2: 后端全套**

Run（Git Bash；枚举 apps 标签，不要写 `apps.*`）：
```bash
LABELS=$(find apps -mindepth 1 -maxdepth 1 -type d ! -name '__*' -printf 'apps.%f ')
python manage.py test test.backend $LABELS
```
Expected: `Ran N tests` + `OK`（既有 skip 可接受）；若有失败，先按 `docs/reference/testing-gates.md` 区分存量/负载抖动，不直接改用例。

- [ ] **Step 3: 功能并集 affected 档 + 全量 e2e 池**

Run（整条功能分支的并集，不从 HEAD~1 起算）：
```bash
cd frontend && node ../scripts/e2e_affected.mjs --base master
```
Expected: 末尾 `RESULT: PASS`，且打印的计划档全部执行；`NO AFFECTED TESTS` 不是绿灯。

Run（单发，不与其它门禁并跑）：
```bash
node scripts/e2e_pool.mjs --slots=4
```
Expected: 末尾 `verdict=MEASURED`；真红 0；负载抖动项独占复跑转绿。若 `VOID (infra)`，重跑才是结论。

- [ ] **Step 4: 双主题浏览器目检**

检查 1536px 与 720px，light/night：
- 分析页排除面板、规则 chip、直方图右键菜单、SITE 设置弹层；
- 查看数据第三行表头（文字不溢出、列宽 150、tooltip 可达）；
- 仪表板 11 列、表头“仅本项 Fail”、Top 10 标题。
记录截图路径/控制台错误数到 todo。

- [ ] **Step 5: 台账收口**

在 `docs/tasks/todo.md` 末尾追加任务条目，写清：
- 各任务 commit；
- T1/T2/T3 与全量门禁实际读数；
- 已知非目标与遗留（若有）。

```bash
git add docs/tasks/todo.md
git commit -m "docs(tasks): record exclusions and only-item fail gates"
```
