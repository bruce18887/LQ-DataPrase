# B5 实施计划：wafermap 多图 / 复测合成 / Excel 导出（需求 6，2026-12-02）

## 背景与现状

- 前端 `WaferMapPanel.vue`（582 行）只允许单文件；`useWaferTabStore` 的 `fileId` 是单值。
- 后端 `wafer_map` 只吃一个 `file_id`；`compute_wafer_map_data` 内部用
  `dedupe_by_coordinate`（同一文件内按行序 keep last）处理 CP 重测。
- Excel `export_wafer_maps` 已支持**多选文件、每片一页**（Summary + 每片网格页），
  但**没有「多文件合成一片」**模式。
- 需求 6：同时展示多个 map；多份数据合成一个 wafermap（同片复测取最后一次测量）；
  Excel 也要支持合成。

用户已拍板复测口径：**最后一次测量**。本批裁定：

1. 多图入口放在晶圆图 tab 内的「多图模式」开关，不改单图/分区/信息条既有逻辑。
2. 多图模式支持 `color_by = result | bin | site`；`param` 着色仅单图支持（多图请求传 param 返回
   `param_not_supported_multi`，UI 隐藏该档）。
3. 并排模式：每个文件一张小图（最多 9 个）；合并模式：所有文件按 `created_at` 升序拼接，
   同一 `(x,y)` 保留**拼接后最后一行**（= 最新文件的最新测量）。
4. Excel：`export_wafer_maps` 增加 `merge`，合并模式产出一片（Summary 一行 + 一张网格页）。
5. 合并要求所有可用文件的 X/Y 列名一致；不一致返回 `coord_columns_mismatch`。

## Global Constraints

- 工作树：`.worktrees/b5-wafer-multi`，分支 `feat/b5-wafer-multi`（自 B4 合并后的 master）。
- Python：主检出 `.venv/Scripts/python.exe -X utf8`；TDD 先红后绿；不 push、不碰 `Data/`、不用 `git add -A`。
- 单文件 ≤600 行：`analysis_views.py` 561 行 ⇒ 多图 action 放新 mixin `wafer_multi_views.py`；
  `WaferMapPanel.vue` 582 ⇒ 多图 UI 放新组件，父组件只加开关与插槽（≤592）。
- 多图上限 9；导出上限沿用 100；一条 e2e 命令一个 Playwright 档，端口从 21721 起。
- 双主题；不改单图默认行为、不改现有 `wafer_map` 响应字段。

---

## Task 1: 后端多图/合并 API（新 mixin）

**Files:**
- Create: `apps/analysis/views/wafer_multi_views.py`
- Create: `apps/analysis/tests_wafer_map_multi.py`
- Modify: `apps/analysis/views/analysis_views.py`（类基类 + heavy_actions + import）
- Modify: `apps/analysis/views/_helpers.py`（`_load_files_from_request` 结果加 `created_at`）

**Interfaces:**
- `POST /api/v1/analysis/wafer_map_multi/`
  - body: `{file_ids: [int], merge: bool, color_by: 'result'|'bin'|'site'}`
  - separate: `{mode:'separate', maps:[{file_id, filename, x_col, y_col, points, stats, wafer, dedupe}], skipped:[{file_id, filename, reason}]}`
  - merged: `{mode:'merged', file_ids:[...], files:[{file_id,filename,created_at}], map:{...同单图...}, skipped:[...]}`
- `MAX_MULTI_WAFER_FILES = 9`。

### Step 1: T1 失败测试

新建 `apps/analysis/tests_wafer_map_multi.py`（沿用 `tests_wafer_map_points.py` 的临时 CSV/上传 helper；
若 helper 不可导入，就复制最小 CSV 构造）：
1. `test_separate_returns_one_map_per_file`：两个含 X_COORD/Y_COORD 的文件 → `mode=separate`、2 maps；
   每 map 的 `file_id` 对应；第三个无坐标文件进 `skipped`（reason `no_coord_columns`）。
2. `test_merge_keeps_last_measurement_across_files`：文件 A（created_at 较早）坐标 (1,1) 值 10；
   文件 B（较晚）同坐标值 20 → merged `points` 中该坐标 value=20，`dedupe.removed==1`；
   `stats.total` 按合并后计。
3. `test_merge_order_is_created_at_not_request_order`：请求 `file_ids=[B,A]`，结果仍 B 的值胜出。
4. `test_merge_requires_same_coord_columns`：A 用 X_COORD/Y_COORD，B 用 X/Y → 400
   `coord_columns_mismatch`。
5. `test_multi_rejects_param_and_bad_color_by`：带 `param` → 400 `param_not_supported_multi`；
   `color_by='nope'` → 400。
6. `test_multi_cap_and_min`：1 个 → 400 `need_at_least_2_files`；10 个 → `too_many_files`。
7. `test_owner_scope`：别人的文件 id 不返回（`_load_files_from_request` 静默跳过）；
   全被跳过 → 400。

### Step 2: 实现 mixin

`apps/analysis/views/wafer_multi_views.py`：

```python
"""晶圆图多图 / 多文件合并 action（从 analysis_views 拆出，保 600 行闸）。"""
import pandas as pd
from rest_framework.decorators import action
from rest_framework.response import Response

from apps.analysis.services.data_services import clean_data
from apps.analysis.services.data_services.wafer_map import compute_wafer_map_data
from apps.analysis.services.statistics.helpers import get_coord_columns
from apps.common.errors import error_response
from apps.common.params import get_param, get_param_list
from ._helpers import _load_files_from_request

MAX_MULTI_WAFER_FILES = 9
ALLOWED_COLOR_BY = {'result', 'bin', 'site'}


class WaferMultiActions:
    @action(detail=False, methods=['post'])
    def wafer_map_multi(self, request):
        file_ids = get_param_list(request, 'file_ids')
        if len(file_ids) < 2:
            return error_response('need_at_least_2_files')
        if len(file_ids) > MAX_MULTI_WAFER_FILES:
            return error_response(
                'too_many_files', f'一次最多 {MAX_MULTI_WAFER_FILES} 片')
        if get_param(request, 'param', ''):
            return error_response(
                'param_not_supported_multi', '多图模式不支持参数着色')
        color_by = get_param(request, 'color_by', 'result')
        if color_by not in ALLOWED_COLOR_BY:
            return error_response('invalid_color_by', 'color_by 必须是 result/bin/site')
        merge = str(request.data.get('merge', '')).lower() in {'1', 'true', 'yes'}

        items = _load_files_from_request(request, file_ids)
        if not items:
            return error_response('file_not_found_or_parse_failed')
        maps, skipped = [], []
        for item in items:
            x_col, y_col = get_coord_columns(item['df'])
            if not x_col or not y_col:
                skipped.append({'file_id': item['file_id'], 'filename': item['filename'],
                                'reason': 'no_coord_columns'})
                continue
            wm = compute_wafer_map_data(
                item['df'], item['metadata'], None, color_by, x_col, y_col)
            maps.append({'file_id': item['file_id'], 'filename': item['filename'],
                         'x_col': x_col, 'y_col': y_col, **wm})

        if not merge:
            if not maps:
                return error_response(
                    'no_coord_columns', '所选文件都不含坐标列（X_COORD/Y_COORD）')
            return Response(clean_data({'mode': 'separate', 'maps': maps,
                                        'skipped': skipped}))

        usable = [i for i in items if get_coord_columns(i['df'])[0]]
        if not usable:
            return error_response(
                'no_coord_columns', '所选文件都不含坐标列（X_COORD/Y_COORD）')
        cols = {get_coord_columns(i['df']) for i in usable}
        if len(cols) != 1:
            return error_response(
                'coord_columns_mismatch', '合并要求所有文件使用相同的 X/Y 列名')
        x_col, y_col = cols.pop()
        ordered = sorted(usable, key=lambda i: i.get('created_at') or '')
        merged_df = pd.concat([i['df'] for i in ordered], ignore_index=True)
        latest = ordered[-1]
        wm = compute_wafer_map_data(
            merged_df, latest['metadata'], None, color_by, x_col, y_col)
        return Response(clean_data({
            'mode': 'merged',
            'file_ids': [i['file_id'] for i in ordered],
            'files': [{'file_id': i['file_id'], 'filename': i['filename'],
                       'created_at': i.get('created_at') or ''} for i in ordered],
            'map': {'x_col': x_col, 'y_col': y_col, **wm},
            'skipped': skipped,
        }))
```

`_helpers._load_files_from_request` 的 append dict 增加：
`'created_at': datafile.created_at.isoformat() if datafile.created_at else ''`。
（`timestamp` 已存在，不要删；两者口径不同。）

`analysis_views.py`：
- import `WaferMultiActions`；类基类 list 加 `WaferMultiActions`。
- `heavy_actions` 加 `'wafer_map_multi'`。

### Step 3: 跑红→绿

```bash
"C:/.../.venv/Scripts/python.exe" -X utf8 manage.py test apps.analysis.tests_wafer_map_multi -v 2
"C:/.../.venv/Scripts/python.exe" -X utf8 manage.py test apps.analysis.tests_wafer_map_points apps.analysis.tests_wafer_map_multi -v 1
```

### Step 4: 提交

```bash
git add apps/analysis/views/wafer_multi_views.py apps/analysis/tests_wafer_map_multi.py \
  apps/analysis/views/analysis_views.py apps/analysis/views/_helpers.py
git commit -m "feat(analysis): 晶圆图多文件并排/合并接口，复测取最后一次测量"
```

---
## Task 2: Excel 导出合并模式

**Files:**
- Modify: `apps/jobs/views.py`（`_submit_wafer_maps`）
- Modify: `apps/jobs/executor.py`（`build_wafer_maps_task`）
- Modify: `apps/jobs/runner.py`（`run_export_wafer_maps`）
- Modify: `test/backend/test_wafer_map_export.py`

**Interfaces:**
- `POST /api/v1/jobs/`（`kind=export_wafer_maps`）新增 `merge: bool`；
  `merge=true` 要求 `len(file_ids)>=2`，否则 400 `need_at_least_2_files`。
- task dict 新增 `merge`；file_specs 新增 `created_at`（ISO）。
- 合并导出：所有可解析文件按 `created_at` 升序拼接，同一坐标 keep last；Summary 一行 + 一张网格页。

### Step 1: T1 失败测试

在 `test/backend/test_wafer_map_export.py` 增加（沿用该文件的临时 CSV/runner helper）：
1. `test_merge_two_files_keeps_last_measurement`：两个文件同坐标不同值，`merge=true`；
   打开产物断言 Summary 只有一行、网格页只有一张、格内值是后创建文件的 BIN。
2. `test_merge_requires_two_files`：`file_ids=[a] + merge=true` → 400 `need_at_least_2_files`。
3. `test_merge_rejects_mismatched_coord_columns`：X 列名不同 → 作业失败/明确错误。
4. `test_separate_mode_still_one_sheet_per_file`：`merge=false` 保持原多页行为（防回归）。

### Step 2: 实现

`views.py`：
```python
merge = str(request.data.get('merge', '')).lower() in {'1', 'true', 'yes'}
if merge and len(ids) < 2:
    return error_response('need_at_least_2_files', '合并导出至少选择 2 个文件')
...
file_specs.append({'file_id': df.id, 'abs_path': abs_path,
                   'fmt': df.format_type, 'filename': df.filename,
                   'created_at': df.created_at.isoformat() if df.created_at else ''})
...
job = Job.objects.create(..., params={'file_ids': ids, 'file_count': len(ids), 'merge': merge})
task = executor.build_wafer_maps_task(..., merge=merge)
```

`executor.build_wafer_maps_task(*, file_specs, result_name, job_id, owner_id, merge=False)`：
task 增加 `'merge': bool(merge)`。

`runner.run_export_wafer_maps`：
```python
if task.get('merge'):
    parsed = []
    for spec in specs:
        df, metadata = get_parser(spec['fmt']).parse(spec['abs_path'])
        x, y = get_coord_columns(df)
        if not x or not y:
            skipped.append(spec.get('filename') or os.path.basename(spec['abs_path']))
            continue
        parsed.append((spec, df, metadata, x, y))
    if not parsed:
        raise ValueError('所选文件都不含坐标列（X_COORD/Y_COORD），无法导出晶圆图')
    cols = {(x, y) for _s, _df, _m, x, y in parsed}
    if len(cols) != 1:
        raise ValueError('合并导出要求所有文件使用相同的 X/Y 列名')
    x_col, y_col = cols.pop()
    ordered = sorted(parsed, key=lambda t: t[0].get('created_at') or '')
    merged = pd.concat([t[1] for t in ordered], ignore_index=True)
    wm = compute_wafer_map_data(merged, ordered[-1][2], None, 'result', x_col, y_col)
    first_stem = os.path.splitext(
        ordered[0][0].get('filename') or os.path.basename(ordered[0][0]['abs_path']))[0]
    latest = ordered[-1][2]
    records = [{'wafer_id': f'{first_stem}_merged',
                'device_name': latest.get('device_name', ''),
                'lot_id': latest.get('lot_id', ''),
                'points': wm['points'], 'stats': wm['stats']}]
    # 进度：解析 N + 排版 1
else:
    # 现有逐文件路径原样保留
```
`runner.py` 顶部已有 `pd`？若没有，import pandas as pd；`get_coord_columns`/`compute_wafer_map_data` 已在文件内。

### Step 3: 跑绿 + 提交

```bash
"C:/.../.venv/Scripts/python.exe" -X utf8 manage.py test test.backend.test_wafer_map_export -v 2
git add apps/jobs/views.py apps/jobs/executor.py apps/jobs/runner.py test/backend/test_wafer_map_export.py
git commit -m "feat(export): 晶圆图 Excel 支持多文件合并为一片"
```

---

## Task 3: 前端多图模式（并排/合并）

**Files:**
- Create: `frontend/src/pages/analysis/composables/waferMulti.ts`
- Create: `frontend/test/unit/waferMulti.spec.ts`
- Create: `frontend/src/pages/analysis/components/WaferExportDialog.vue`
- Create: `frontend/src/pages/analysis/components/WaferMiniMap.vue`
- Create: `frontend/src/pages/analysis/components/WaferMultiMapSection.vue`
- Modify: `frontend/src/pages/analysis/components/WaferMapPanel.vue`（先抽导出对话框，再加开关 + 条件渲染）
- Modify: `frontend/src/api/analysis.ts`（`postWaferMapMulti`）

### Step 0: 先把单图导出对话框抽出（WaferMapPanel 599/600 仅余 1 行）

新建 `WaferExportDialog.vue`：把 `WaferMapPanel.vue:90-114` 的 `el-dialog` 模板与
`:167-190` 的 `exportDialog/exportFileIds/exportFileOptions/useJobExport/openExportDialog/runExport`
整体搬入。Props：
```ts
defineProps<{ visible: boolean; files: DataFile[]; defaultIds: number[]; showMerge?: boolean }>()
defineEmits<{ 'update:visible': [boolean] }>()
```
内部：`exportFileIds` 在 `visible` 变 true 时重置为 `defaultIds`；`exportMerge` 默认 false；
`runExportJob('export_wafer_maps', { file_ids, merge: exportMerge && showMerge })`；
模板保留原标题「导出晶圆图 Excel」、提示文案、`data-wafer-export-files`，
新增（仅 `showMerge`）`el-checkbox data-testid="wafer-export-merge">合并为一片</el-checkbox`。
`WaferMapPanel` 里：
- 删掉上述模板/状态/函数与 `useJobExport` import；
- 保留 `const exportDialog = ref(false)` 与按钮 `@click="exportDialog = true"`；
- 模板末尾挂
  `<WaferExportDialog v-model:visible="exportDialog" :files="files" :default-ids="fileId ? [fileId] : []" />`。
抽完 `wc -l WaferMapPanel.vue` 必须 ≤ 575，再进入 Step 1。

`WaferMultiMapSection` 复用同一个对话框：`<WaferExportDialog :visible="..." :files="files" :default-ids="fileIds" show-merge @update:visible="..."/>`。

**Interfaces:**
- `postWaferMapMulti({file_ids, merge, color_by})` → `POST /analysis/wafer_map_multi/`。
- `normalizeWaferMulti(raw)` → `{ mode:'separate'|'merged', maps: any[], skipped: any[] }`：
  merged 时把 `raw.map` 包成单元素 maps，并保留 `files`。
- `buildWaferExportParams(fileIds, merge)` → `{file_ids, merge}`（去重、保序）。
- `waferMultiTitle(map, index)` → 显示名/`图 {index}`。
- `WaferMultiMapSection` props：`files: DataFile[]`、`primaryId: number|null`；
  emits `none`（自包含）。
- `WaferMiniMap` props：`data`、`title`、`colorBy`、`height`；静态渲染，无缩放。

### Step 1: T2 失败测试

`waferMulti.spec.ts`：
```ts
import { normalizeWaferMulti, buildWaferExportParams, waferMultiTitle } from ...

it('merged 响应归一成单 map 并保留 files', () => {
  const r = normalizeWaferMulti({ mode:'merged', files:[{file_id:1,filename:'a.csv'}],
    map:{points:[], stats:{}, wafer:{}, dedupe:{applied:false}}, skipped:[] })
  expect(r.mode).toBe('merged')
  expect(r.maps).toHaveLength(1)
  expect(r.files).toEqual([{file_id:1,filename:'a.csv'}])
})
it('separate 原样 map 列表', ...)
it('导出参数去重保序并带 merge', () => {
  expect(buildWaferExportParams([2,1,2], true)).toEqual({file_ids:[2,1], merge:true})
})
```

### Step 2: 实现

`waferMulti.ts`：纯函数；无 Vue 依赖。

`WaferMiniMap.vue`：
```vue
<template>
  <div class="wafer-mini" data-testid="wafer-mini-map">
    <div class="wafer-mini-title">{{ title }}</div>
    <div ref="chartRef" class="wafer-mini-chart" :style="{ height: `${height}px` }" />
    <div v-if="note" class="wafer-mini-note">{{ note }}</div>
  </div>
</template>
```
用 `useEChartsTheme` + `useChart(() => buildWaferOption({
  data, colorBy, zoneMode:false, showEdge:true, isDark:isDark.value,
  paramScale:null, param:'', colors:colors.value,
  zoom:{xMin:null,xMax:null,yMin:null,yMax:null} /* 用现有默认形状 */,
  diePx: 8, showBinLabels:false,
}), [data, colorBy], 'chartRef', () => 'canvas')`。
（`zoom` 形状以 `wafer-option.ts` 的 `WaferZoomWindow` 为准，实现时用其默认值/工厂。）

`WaferMultiMapSection.vue`：
- 顶部：`el-select-v2 multiple filterable collapse-tags`（options = props.files 的 id/显示名），
  `el-radio-group` 并排/合并（`data-testid="wafer-multi-mode"`），
  着色 `result/bin/site`，`加载` 按钮（`data-testid="wafer-multi-load"`）。
- 默认 `fileIds = primaryId ? [primaryId] : []`；`watch(primaryId)` 同步（若空则设 primary）。
- 请求：`analysisApi.postWaferMapMulti({file_ids:fileIds, merge: mode==='merged', color_by:colorBy})`；
  `loading`/`error`（formatError）/`result`；请求序号守卫（复用 `useAsyncData` 或 `let seq`，
  本组件自包含；推荐 `useAsyncData`）。
- 渲染：
  - separate：`<div class="wafer-multi-grid">` + `WaferMiniMap v-for="(m,i) in maps"`，
    title `waferMultiTitle(m,i)`；每图 dedupe note；
  - merged：单个 `WaferMiniMap` title `合并（N 个文件）`，dedupe note 显示
    `formatDedupeNote(map.dedupe)`；
  - `skipped.length` 显示 `已跳过 N 个无坐标文件`。
- 导出：按钮 `data-testid="wafer-multi-export"` 打开对话框；多选文件（默认当前 fileIds）+
  `合并为一片` 复选框（仅 >1 可选）；`runExportJob('export_wafer_maps', buildWaferExportParams(...))`。
- 限制：`fileIds.length < 2` 时禁用加载并提示「至少选择 2 个文件」；param 着色不在多图提供。

`WaferMapPanel.vue`：
- toolbar 加 `el-checkbox v-model="multiMode" data-testid="wafer-multi-toggle">多图模式</el-checkbox>`；
- `multiMode` 为 true 时隐藏单图文件选择/控件/图表卡/导出按钮，渲染
  `<WaferMultiMapSection :files="files" :primary-id="fileId" />`；为 false 时现有模板原样。
- 行数：当前 582；只允许加 ~8 行（开关 + 条件块），>600 就把单图导出对话框等移到子组件。

### Step 3: 跑绿 + 提交

```bash
cd frontend && npx vitest run test/unit/waferMulti.spec.ts test/unit/waferOption.spec.ts
cd frontend && npm run build
wc -l frontend/src/pages/analysis/components/WaferMapPanel.vue
git add frontend/src/pages/analysis/composables/waferMulti.ts \
  frontend/test/unit/waferMulti.spec.ts \
  frontend/src/pages/analysis/components/WaferExportDialog.vue \
  frontend/src/pages/analysis/components/WaferMiniMap.vue \
  frontend/src/pages/analysis/components/WaferMultiMapSection.vue \
  frontend/src/pages/analysis/components/WaferMapPanel.vue \
  frontend/src/api/analysis.ts
git commit -m "feat(analysis): 晶圆图多图并排与多文件合并（复测取最后一次）"
```

---

## Task 4: e2e + 介绍书 + 迷你图顶距修正

**Files:**
- Create: `frontend/e2e/analysis/wafer-multi.spec.ts`
- Modify: `frontend/src/pages/analysis/components/WaferMiniMap.vue`（Task 3 复审 Minor：`grid.top` 32→48，
  避免密集坐标时顶行 die 压住保留的 Total/Yield 副标题）
- Modify: `docs/intro/.vitepress/theme/features/analysis.ts`（只改既有 `analysis.wafer.file-select` 文案，
  **不新增 feature ID**——check.mjs 要求新 ID 与截图 hotspots 双向闭环）

### Step 1: 迷你图顶距

`WaferMiniMap.vue:63` 的 `top: 32` 改 `48`，注释改为「副标题底边约 42，留 6px」。

### Step 2: e2e

`frontend/e2e/analysis/wafer-multi.spec.ts`：

```ts
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test, expect, type Page } from '@playwright/test'

import { SAMPLE_DATA_DIR } from '../fixtures/test-data'
import { gotoApp } from '../helpers/nav'
import { filePicker } from '../helpers/params'
import { popperOf } from '../helpers/elplus'
import { uploadFile, expectUploadSuccess } from '../helpers/upload'

function cpSample(): string {
  const dir = path.join(SAMPLE_DATA_DIR, 'CP')
  const hit = fs.readdirSync(dir).find((f) => f.toLowerCase().endsWith('.csv'))
  if (!hit) throw new Error('Data/SampleData/CP 样例缺失，无法跑多图 e2e')
  return path.join(dir, hit)
}

async function deleteUploadedFileQuiet(page: Page, rawName: string) {
  try {
    const token = await page.evaluate(() => localStorage.getItem('access_token'))
    if (!token) return
    const headers = { Authorization: `Bearer ${token}` }
    const list = await page.request.get(
      `/api/v1/files/?search=${encodeURIComponent(rawName)}&page_size=999`,
      { headers, failOnStatusCode: false, timeout: 30_000 },
    )
    if (!list.ok()) return
    const body = (await list.json()) as { results?: Array<{ id: number; filename: string }> }
    const hit = (body.results ?? []).find((r) => r.filename === rawName)
    if (hit?.id) {
      await page.request.delete(`/api/v1/files/${hit.id}/`, {
        headers, failOnStatusCode: false, timeout: 30_000,
      })
    }
  } catch (e) {
    // eslint-disable-next-line no-console
    console.warn(`[cleanup] 删除上传行 ${rawName} 失败（残留测试数据）:`, e)
  }
}

test.describe('晶圆图多图模式', { tag: ['@p1', '@analysis'] }, () => {
  test('并排两张 / 合并一张 / 导出带 merge', async ({ page }) => {
    const ts = Date.now()
    const uploadName = `e2e_multi_${ts}.csv`
    const tmp = path.join(os.tmpdir(), uploadName)
    fs.copyFileSync(cpSample(), tmp)

    try {
      // 1) 数据页上传第二份 CP 副本
      await gotoApp(page, '/data')
      await page.locator('button').filter({ hasText: '上传文件' }).click()
      await uploadFile(page, tmp)
      await expectUploadSuccess(page)

      // 2) 晶圆页选种子 CP（名称子串 BN281R4CYCAB）
      await gotoApp(page, '/analysis')
      await page.locator('.el-tabs__item').filter({ hasText: '晶圆图' }).click()
      const sel = filePicker(page, 'wafer')
      await expect(sel).toBeVisible({ timeout: 15_000 })
      await sel.click()
      await sel.locator('input').first().fill('BN281R4CYCAB')
      const seedOpt = popperOf(page, 'dp-file-picker-wafer')
        .locator('.el-select-dropdown__item').filter({ hasText: 'BN281R4CYCAB' }).first()
      await expect(seedOpt).toBeVisible({ timeout: 15_000 })
      await seedOpt.click()

      // 3) 开多图、补选上传副本、并排加载
      await page.getByTestId('wafer-multi-toggle').click()
      const multi = page.locator('[data-wafer-multi-files]')
      await multi.click()
      await multi.locator('input').first().fill(uploadName)
      const upOpt = page.locator('.el-select-dropdown:visible .el-select-dropdown__item')
        .filter({ hasText: uploadName }).first()
      await expect(upOpt).toBeVisible({ timeout: 15_000 })
      await upOpt.click()
      await page.keyboard.press('Escape')
      await page.getByTestId('wafer-multi-load').click()
      await expect(page.getByTestId('wafer-mini-map')).toHaveCount(2, { timeout: 90_000 })

      // 4) 合并一张 + 去重注记
      await page.getByTestId('wafer-multi-mode').getByText('合并').click()
      await page.getByTestId('wafer-multi-load').click()
      await expect(page.getByTestId('wafer-mini-map')).toHaveCount(1, { timeout: 90_000 })
      await expect(page.locator('.wafer-mini-note').first())
        .toContainText('已按坐标去重', { timeout: 90_000 })

      // 5) 导出合并一片：拦截作业请求，不等待下载
      await page.getByTestId('wafer-multi-export').click()
      const dialog = page.locator('.el-dialog').filter({ hasText: '导出晶圆图 Excel' })
      await expect(dialog).toBeVisible()
      await dialog.getByTestId('wafer-export-merge').click()
      const reqP = page.waitForRequest(
        (r) => r.url().includes('/api/v1/jobs/') && r.method() === 'POST',
      )
      await dialog.getByRole('button', { name: '开始导出' }).click()
      const job = (await reqP).postDataJSON()
      expect(job.merge).toBe(true)
      expect(job.file_ids).toHaveLength(2)
    } finally {
      fs.rmSync(tmp, { force: true })
      await deleteUploadedFileQuiet(page, uploadName)
    }
  })
})
```

### Step 3: 介绍书

`docs/intro/.vitepress/theme/features/analysis.ts` 的 `analysis.wafer.file-select`：
- `d` 追加：「支持多选进入多图模式：并排每片一张，或合并为一张并按坐标取最后一次测量；多图导出可合并为一片。」
- `how` 追加：「需要对比同片复测时分批选文件，再切「合并」加载。」

跑 `cd frontend && npm run intro:build` + `node scripts/intro/check.mjs`，末行 PASS。

### Step 4: 跑 e2e（一条命令一个档，带上既有单图导出 spec）

```bash
cd frontend && npm run build
netstat -ano | grep LISTENING | grep -E ':(21721|21722)\b' || echo PORTS-FREE
cd frontend && E2E_PORT=21721 E2E_FRONTEND_PORT=21722 E2E_SKIP_BUILD=1 \
  PYTHON_BIN="C:/Users/Administrator/Desktop/DataPrase/LQ-DataPrase/.venv/Scripts/python.exe" \
  npx playwright test e2e/analysis/wafer-multi.spec.ts e2e/analysis/wafermap-redesign.spec.ts \
  --project=P1 --workers=1 2>&1 | tee ../tasks/b5-e2e-multi.log
```
判绿取日志末尾汇总行；`wafermap-redesign` 的导出用例覆盖被抽出的 `WaferExportDialog` 单图路径。

### Step 5: 提交

```bash
git add frontend/e2e/analysis/wafer-multi.spec.ts \
  frontend/src/pages/analysis/components/WaferMiniMap.vue \
  docs/intro/.vitepress/theme/features/analysis.ts
git commit -m "test(e2e): 晶圆图多图并排/合并与合并导出接线"
```

---

## Task 5: 收口

1. 更新 `docs/tasks/todo.md` B5 条目。
2. affected 门禁带分支基点：`npm run test:e2e:affected -- --base <B5 基点>`。
3. 后端全量 + 全量 e2e 池（`--slots=3`）。
4. 整枝终审 → 一次性修复轮 + scoped 复审 → 本地 FF 合入 master（不 push）。
5. 已知存量红 `data/view-data.spec.ts:1474` 不修、照实记录。

## Rulings（预检）

- **多图入口为单图 tab 内的「多图模式」开关**，不改 `useWaferTabStore` 的 `fileId` 单值/记忆逻辑：
  成本是多图文件选择独立于单图选择器；收益是不碰分区/信息条/单图 e2e。
- **多图只支持 result/bin/site**，param 着色返回 400 并在 UI 隐藏：成本是参数着色不能多图；
  收益是避免每个文件的参数列/规格限不一致带来的语义分裂。
- **合并按 `created_at` 升序 + 文件内行序 keep last**：成本是「最后测量」依赖导入时间而非文件内时间；
  现有 CP 去重本来也是行序，口径一致。
- **合并要求 X/Y 列名一致**：成本是不同格式文件不能合并且要给 400；收益是避免半列 NaN 的假合并。
- **Excel 合并模式 Summary 一行、网格页一张**：成本是合并产物不再保留每文件页；需要逐片页时用非合并导出。

