# B3 实施计划：文件列表搜索框（需求 7，2026-12-02）

## 背景与现状证据

B2 已 FF 合入本地 master `85dd506a`（收口记录 `422fbe74`）。B3 做 9 项需求中的第 7 项：

- 需求 7：文件列表搜索框「没法正确匹配」，且「打一个字符就查询一次很卡」。

2026-12-02 在 master 上实测（dev 库 183 个 DataFile，warm）：

- `search=ETS88` → `count=0`：表格「格式」列可见 `ETS88`，但后端完全不搜 `format_type`。
- `search=40842` → `count=0`：表格「ID」列可见，但后端不搜 ID。
- `search="BPC86750 FT"` → `count=0`：整串子串匹配，多词不会按 AND 跨字段匹配。
- `search=BPC86750` 单次 16–28ms → 后端在分页前对当前作用域**全部行**做 Python 标签扫描 + 大 `id__in`；
  文件数线性放大，慢输入时每次停顿都重新全表扫一遍。
- 前端 `loadFiles` 无 AbortController、无序号守卫；旧请求慢返回会覆盖新关键词结果（最直接的「匹配不正确」）。
- 现防抖 300ms；用户常速输入约 200–350ms/键，300ms 会每键触发一次请求。

用户已授权「按建议顺序、子代理驱动」，本批无需再拍板。需求 7 的口径定为：

1. **匹配**：搜索覆盖表格可见文本列（文件名、产品、格式、程序、批次名/子批、标签、组合名、ID），多词按
   **每个词都命中任一字段**（AND）匹配；不引入模糊/拼音/分词。
2. **性能**：保留 300→**500ms 防抖**（连打不请求，停顿才请求）；请求可取消并保序；后端不再对全部行做
   Python 标签扫描 —— 只在有标签的行上扫，managed 标签走 SQL 拼接。
3. 标签表头筛选（精确匹配）本次不动，仍走原 Python 扫描；留跟单。

## Global Constraints

- 工作树：`C:\Users\Administrator\Desktop\DataPrase\LQ-DataPrase\.worktrees\b3-search`，分支 `feat/b3-search`。
  `frontend/node_modules` 与 `Data` 是主检出的 Junction，**删工作树前先删联接**，绝不删目标。
- Python：`C:/Users/Administrator/Desktop/DataPrase/LQ-DataPrase/.venv/Scripts/python.exe -X utf8`（工作树无 `.venv`）。
- TDD：先写失败测试（RED）→ 最小实现（GREEN）→ 提交；报告附命令与末尾结论行。
- 测试层：T1 `apps/*/tests_*.py`、`test/backend/`；T2 `frontend/test/unit/`；T3 `frontend/e2e/`。
- **`apps/datafiles/tests.py` 是 1993 行冻结在 `EXEMPT` 的文件，本批一行都不加**；新后端用例进
  `apps/datafiles/tests_search.py`。
- **`frontend/src/pages/data/components/FileListTab.vue` 现 594 行（上限 600）**：本批改动必须是净减行；
  超了就先把纯函数拆到 `composables/`，不许放宽闸。
- 单文件 ≤600 行（`git ls-files '*.py' '*.ts' '*.vue'` 口径）；`file_views.py` 497 行，搜索逻辑放新模块。
- 前端双主题 light/night；本次无新颜色。
- 不 push；不碰 `Data/`；不用 `git add -A`；只提交本任务文件。
- e2e：一条 bash 命令只跑一个 Playwright 档；跑前 `netstat -ano | grep LISTENING` 确认端口空闲；
  `PYTHON_BIN="C:/Users/Administrator/Desktop/DataPrase/LQ-DataPrase/.venv/Scripts/python.exe"`、
  `E2E_SKIP_BUILD=1`、唯一 `E2E_PORT`/`E2E_FRONTEND_PORT`（B3 用 21681/21682）；日志落
  `tasks/b3-*.log`（不提交）。判绿取日志末尾汇总行，不取退出码。
- 已知存量红 `frontend/e2e/data/view-data.spec.ts:1474`（band.y 413 vs 412）不修、照实记录。
- 不派子代理；撞轮次上限就提交已验证部分并写 BLOCKED。

---

## Task 1: 后端搜索匹配面 + 去全表标签扫描

**Files:**
- Create: `apps/datafiles/search.py`
- Modify: `apps/datafiles/views/file_views.py:127-148`（替换搜索块；顶部加 import）
- Create: `apps/datafiles/tests_search.py`

**Interfaces:**
- `parse_search_terms(raw: str) -> list[str]`：按空白切分并小写，丢弃空串。
- `annotate_managed_tag(queryset) -> QuerySet`：注解 `_search_managed_tag = 组合名 + ' / ' + batch_no`。
- `build_search_q(queryset, raw: str) -> Q | None`：每词一个 Q，词间 AND；词内 OR 文本列 / managed 标签 /
  手动标签命中 id / 数字 ID 精确匹配。
- 视图消费：`annotate_managed_tag` 后把 `build_search_q` 的返回值交给 `.filter()`。

### Step 1: 写失败测试

新建 `apps/datafiles/tests_search.py`：

```python
from django.contrib.auth import get_user_model
from rest_framework.test import APITestCase

from apps.datafiles.models import DataFile

FILES_URL = '/api/v1/files/'
User = get_user_model()


def make_file(owner, filename='plain.csv', **kwargs):
    defaults = dict(
        file_path=f'/tmp/{filename}',
        file_size=1,
        format_type='CTA8290D',
        product_code='',
    )
    defaults.update(kwargs)
    return DataFile.objects.create(owner=owner, filename=filename, **defaults)


class FileSearchApiTests(APITestCase):
    def setUp(self):
        self.user = User.objects.create_user(username='search_u', password='x')
        self.client.force_authenticate(self.user)

    def search(self, term):
        resp = self.client.get(FILES_URL, {'search': term, 'page_size': 100})
        self.assertEqual(resp.status_code, 200, resp.content)
        return [row['id'] for row in resp.data['results']]

    def test_matches_product_code_column(self):
        target = make_file(self.user, 'plain_a.csv', product_code='XYZ123')
        make_file(self.user, 'plain_b.csv', product_code='QQQ')
        self.assertEqual(self.search('xyz123'), [target.id])

    def test_matches_format_type_column(self):
        target = make_file(self.user, 'plain_a.csv', format_type='ETS88')
        make_file(self.user, 'plain_b.csv', format_type='CTA8290D')
        self.assertEqual(self.search('ETS88'), [target.id])

    def test_multi_terms_are_anded_across_fields(self):
        target = make_file(self.user, 'alpha_zeta.csv', format_type='ETS88')
        other = make_file(self.user, 'alpha_only.csv', format_type='CTA8290D')
        self.assertEqual(self.search('alpha ETS88'), [target.id])
        self.assertEqual(self.search('alpha CTA8290D'), [other.id])
        self.assertEqual(self.search('alpha STS8200'), [])

    def test_numeric_term_matches_id(self):
        target = make_file(self.user, 'plain_a.csv')
        make_file(self.user, 'plain_b.csv')
        self.assertIn(target.id, self.search(str(target.id)))
        self.assertEqual(self.search('987654321'), [])

    def test_matches_chinese_manual_tag(self):
        target = make_file(self.user, 'plain_tag.csv', tags=['内部批次'])
        make_file(self.user, 'plain_other.csv', tags=['外部'])
        self.assertEqual(self.search('内部'), [target.id])

    def test_manual_tag_is_substring_matched(self):
        target = make_file(self.user, 'plain_tag.csv', tags=['HotLoop'])
        self.assertEqual(self.search('hot'), [target.id])

    def test_tag_and_text_terms_can_combine(self):
        target = make_file(self.user, 'foo.csv', tags=['内部'])
        make_file(self.user, '内部_other.csv', tags=[])
        self.assertEqual(self.search('内部 foo'), [target.id])

    def test_blank_search_returns_all(self):
        make_file(self.user, 'plain_a.csv')
        make_file(self.user, 'plain_b.csv')
        self.assertEqual(len(self.search('   ')), 2)
```

### Step 2: 跑红

```bash
"C:/Users/Administrator/Desktop/DataPrase/LQ-DataPrase/.venv/Scripts/python.exe" -X utf8 manage.py test apps.datafiles.tests_search -v 2
```

期望：产品/格式/多词/ID/中文标签用例 FAIL；空搜索与子串标签可能已绿。

### Step 3: 实现 `apps/datafiles/search.py`

```python
"""File-list keyword search: visible text columns, tags, and numeric ID."""
from __future__ import annotations

from django.db.models import CharField, Q, QuerySet, Value
from django.db.models.functions import Coalesce, Concat

TEXT_LOOKUPS = (
    'filename',
    'program_name',
    'batch_name',
    'sub_batch',
    'product_code',
    'format_type',
    'batch_no',
    'combination__name',
)

MANAGED_TAG_ALIAS = '_search_managed_tag'


def parse_search_terms(raw: str) -> list[str]:
    return [term for term in (raw or '').lower().split() if term]


def annotate_managed_tag(queryset: QuerySet) -> QuerySet:
    return queryset.annotate(**{
        MANAGED_TAG_ALIAS: Concat(
            Coalesce('combination__name', Value('')),
            Value(' / '),
            Coalesce('batch_no', Value('')),
            output_field=CharField(),
        ),
    })


def _manual_tag_ids_by_term(queryset: QuerySet, terms: list[str]) -> dict[str, list[int]]:
    matched = {term: [] for term in terms}
    # 只有带标签的行才需要 Python 扫描；JSON 里的中文/大小写按真实值比。
    for row in queryset.exclude(tags=[]).values('id', 'tags'):
        values = [str(value).lower() for value in (row.get('tags') or [])]
        for term in terms:
            if any(term in value for value in values):
                matched[term].append(row['id'])
    return matched


def _term_q(term: str, manual_tag_ids: list[int]) -> Q:
    query = Q()
    for field in TEXT_LOOKUPS:
        query |= Q(**{f'{field}__icontains': term})
    query |= Q(**{f'{MANAGED_TAG_ALIAS}__icontains': term})
    if term.isdigit() and len(term) <= 18:
        query |= Q(id=int(term))
    if manual_tag_ids:
        query |= Q(id__in=manual_tag_ids)
    return query


def build_search_q(queryset: QuerySet, raw: str) -> Q | None:
    terms = parse_search_terms(raw)
    if not terms:
        return None
    manual = _manual_tag_ids_by_term(queryset, terms)
    query = _term_q(terms[0], manual[terms[0]])
    for term in terms[1:]:
        query &= _term_q(term, manual[term])
    return query
```

### Step 4: 接线视图

`apps/datafiles/views/file_views.py`：

1. 顶部 import 区加：
   ```python
   from apps.datafiles.search import annotate_managed_tag, build_search_q
   ```
2. 把 127–148 行整块替换为：
   ```python
        # Custom search: visible text columns + manual/managed tags + numeric ID.
        search = self.request.query_params.get('search', '').strip()
        if search:
            queryset = annotate_managed_tag(queryset)
            search_q = build_search_q(queryset, search)
            if search_q is not None:
                queryset = queryset.filter(search_q)
   ```
   同步删掉块内 `from apps.datafiles.combination_service import managed_tags_for` 与 Python 循环。
   下方 `tag` 表头精确筛选保持原样（仍是独立的 Python 扫描，本批不动）。

### Step 5: 跑绿 + 回归

```bash
"C:/Users/Administrator/Desktop/DataPrase/LQ-DataPrase/.venv/Scripts/python.exe" -X utf8 manage.py test apps.datafiles.tests_search -v 2
"C:/Users/Administrator/Desktop/DataPrase/LQ-DataPrase/.venv/Scripts/python.exe" -X utf8 manage.py test apps.datafiles test.backend.test_combination_file_queries test.backend.test_admin_files_api -v 1
```

期望：新文件全绿；`apps.datafiles` 全量（含 `tests.py`、`tests_hidden.py`）与组合/管理员作用域用例全绿。
报告附实测：dev 库 warm 下 `search=BPC86750` 从 16–28ms 降到 <10ms（仅记录，不做时序断言）。

### Step 6: 提交

```bash
git add apps/datafiles/search.py apps/datafiles/views/file_views.py apps/datafiles/tests_search.py
git commit -m "feat(data): 文件搜索覆盖产品/格式/多词/ID，标签只扫带标签行"
```

**验收**：只改上述 3 个文件；`file_views.py` < 600；无新迁移；隐藏/组合/标签精确筛选旧行为不变。

---
## Task 2: 前端防抖（500ms）+ Enter/清除立即生效

**Files:**
- Create: `frontend/src/pages/data/composables/searchDebounce.ts`
- Modify: `frontend/src/pages/data/components/FileListToolbar.vue:76-87, 128, 188-197`
- Create: `frontend/test/unit/searchDebounce.spec.ts`
- Modify: `docs/intro/.vitepress/theme/features/data.ts:7`

**Interfaces:**
- `createDebouncedEmitter<T>(delayMs: number, emit: (value: T) => void)` 返回
  `{ schedule(value: T): void; flush(force?: boolean): void; cancel(): void }`。
- `schedule` 重置定时器；`flush` 立即发待发值（`force` 跳过「与上次相同不发」的抑制）；
  `cancel` 丢弃待发值且不再发。

### Step 1: 写失败测试（T2）

新建 `frontend/test/unit/searchDebounce.spec.ts`：

```ts
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createDebouncedEmitter } from '../../src/pages/data/composables/searchDebounce'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('createDebouncedEmitter', () => {
  it('连打只在停顿后发最后一发', () => {
    const emit = vi.fn()
    const d = createDebouncedEmitter<string>(500, emit)
    d.schedule('b'); vi.advanceTimersByTime(120)
    d.schedule('bp'); vi.advanceTimersByTime(120)
    d.schedule('bpd')
    expect(emit).not.toHaveBeenCalled()
    vi.advanceTimersByTime(500)
    expect(emit).toHaveBeenCalledTimes(1)
    expect(emit).toHaveBeenLastCalledWith('bpd')
  })

  it('两次停顿各发一次', () => {
    const emit = vi.fn()
    const d = createDebouncedEmitter<string>(500, emit)
    d.schedule('a'); vi.advanceTimersByTime(500)
    d.schedule('ab'); vi.advanceTimersByTime(500)
    expect(emit.mock.calls).toEqual([['a'], ['ab']])
  })

  it('flush 立即发待发值，且定时器不再重复发', () => {
    const emit = vi.fn()
    const d = createDebouncedEmitter<string>(500, emit)
    d.schedule('x')
    d.flush()
    expect(emit.mock.calls).toEqual([['x']])
    vi.advanceTimersByTime(1000)
    expect(emit).toHaveBeenCalledTimes(1)
  })

  it('与上次相同的值不再发，force 例外', () => {
    const emit = vi.fn()
    const d = createDebouncedEmitter<string>(500, emit)
    d.schedule('same'); d.flush()
    d.schedule('same'); d.flush()
    expect(emit).toHaveBeenCalledTimes(1)
    d.schedule('same'); d.flush(true)
    expect(emit).toHaveBeenCalledTimes(2)
  })

  it('cancel 丢弃待发值', () => {
    const emit = vi.fn()
    const d = createDebouncedEmitter<string>(500, emit)
    d.schedule('gone')
    d.cancel()
    vi.advanceTimersByTime(1000)
    expect(emit).not.toHaveBeenCalled()
  })
})
```

### Step 2: 跑红

```bash
cd frontend && npx vitest run test/unit/searchDebounce.spec.ts
```

期望：模块不存在，整文件收集失败。

### Step 3: 实现 `searchDebounce.ts`

```ts
export interface DebouncedEmitter<T> {
  schedule(value: T): void
  flush(force?: boolean): void
  cancel(): void
}

export function createDebouncedEmitter<T>(
  delayMs: number,
  emit: (value: T) => void,
): DebouncedEmitter<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  let pending: T | undefined
  let hasPending = false
  let last: T | undefined
  let hasLast = false

  function clearTimer() {
    if (timer !== undefined) {
      clearTimeout(timer)
      timer = undefined
    }
  }

  function flush(force = false) {
    clearTimer()
    if (!hasPending) return
    const value = pending as T
    hasPending = false
    if (!force && hasLast && value === last) return
    last = value
    hasLast = true
    emit(value)
  }

  return {
    schedule(value) {
      pending = value
      hasPending = true
      clearTimer()
      timer = setTimeout(() => flush(), delayMs)
    },
    flush,
    cancel() {
      clearTimer()
      hasPending = false
    },
  }
}
```

### Step 4: 接线工具栏

`FileListToolbar.vue`：

1. 模板 76–87 行的 `el-input` 改为：
   ```html
       <el-input
         v-model="searchText"
         placeholder="搜索文件名/产品/格式/标签"
         clearable
         class="search-input"
         @input="onSearchInput"
         @keyup.enter="onSearchEnter"
         @clear="onSearchClear"
       >
   ```
2. `script setup` 首行 import 改 `import { computed, onBeforeUnmount, ref } from 'vue'`，并加
   `import { createDebouncedEmitter } from '../composables/searchDebounce'`（放在现有相对导入旁）。
3. 188–197 行整块替换为：
   ```ts
   const searchText = ref('')

   // 500ms：常速输入（约 200-350ms/键）不会在字间发请求，停顿才发一发。
   const searchEmitter = createDebouncedEmitter<string>(500, (text) => emit('search', text))

   function onSearchInput() {
     searchEmitter.schedule(searchText.value)
   }

   // Enter 是显式动作：同词也允许再查一次。
   function onSearchEnter() {
     searchEmitter.flush(true)
   }

   function onSearchClear() {
     searchText.value = ''
     searchEmitter.schedule('')
     searchEmitter.flush()
   }

   onBeforeUnmount(() => searchEmitter.cancel())
   ```

### Step 5: 更新产品介绍书文案

`docs/intro/.vitepress/theme/features/data.ts:7` 的 `d` 改为：

```ts
  { id: 'data.files.search', t: '工具栏搜索', d: '按文件名、产品、格式、测试程序、批次或标签搜索，支持空格分词（每个词都要命中）；输入停止 500ms 后请求服务端，搜索会回到第 1 页并清空看不见的勾选。', how: '在搜索框输入关键字；点清除图标恢复列表。' },
```

### Step 6: 跑绿 + 构建 + 介绍书检查

```bash
cd frontend && npx vitest run test/unit/searchDebounce.spec.ts
cd frontend && npm run build
cd frontend && npm run intro:build
cd .. && node scripts/intro/check.mjs
```

期望：T2 全绿；build（含 `vue-tsc -b`）通过；check.mjs 末行 PASS。

### Step 7: 提交

```bash
git add frontend/src/pages/data/composables/searchDebounce.ts \
  frontend/src/pages/data/components/FileListToolbar.vue \
  frontend/test/unit/searchDebounce.spec.ts \
  docs/intro/.vitepress/theme/features/data.ts
git commit -m "feat(data): 搜索防抖 500ms，Enter/清除立即生效"
```

**验收**：连打期间零请求、停顿一发；同值不重复发；组件卸载不再发；工具栏 220px 宽下占位不溢出。

---

## Task 3: 列表请求可取消 + 过期限流（复用 useAsyncData）

**Files:**
- Create: `frontend/src/pages/data/composables/fileListPage.ts`
- Modify: `frontend/src/api/datafiles.ts:212-214`（`listFiles` 增加 `signal?: AbortSignal`）
- Modify: `frontend/src/pages/data/components/FileListTab.vue:94-99, 125-130, 272-305`
- Create: `frontend/test/unit/fileListPage.spec.ts`

**Interfaces:**
- `normalizeFilesPage<T>(raw: any): { items: T[]; total: number }`：数组响应与分页响应统一。
- `datafilesApi.listFiles(params?: ListFilesParams, signal?: AbortSignal)`。
- `loadFiles` 改用 `useAsyncData<any>({ silent: true }).run`：新请求自动 abort 旧请求、过期响应不落地、
  取消不写 error；真失败才清空列表。

### Step 1: 写失败测试（T2）

新建 `frontend/test/unit/fileListPage.spec.ts`：

```ts
import { describe, expect, it } from 'vitest'

import { normalizeFilesPage } from '../../src/pages/data/composables/fileListPage'

describe('normalizeFilesPage', () => {
  it('数组响应：items 原样、total 取长度', () => {
    expect(normalizeFilesPage([{ id: 1 }, { id: 2 }])).toEqual({
      items: [{ id: 1 }, { id: 2 }], total: 2,
    })
  })

  it('分页响应：items=results、total=count', () => {
    expect(normalizeFilesPage({ count: 42, results: [{ id: 3 }] })).toEqual({
      items: [{ id: 3 }], total: 42,
    })
  })

  it('results 缺失按空数组；count 非数字回退长度', () => {
    expect(normalizeFilesPage({ count: 'x' })).toEqual({ items: [], total: 0 })
    expect(normalizeFilesPage(null)).toEqual({ items: [], total: 0 })
  })
})
```

### Step 2: 跑红

```bash
cd frontend && npx vitest run test/unit/fileListPage.spec.ts
```

期望：模块不存在，收集失败。

### Step 3: 实现 `fileListPage.ts`

```ts
export interface FilesPage<T = any> {
  items: T[]
  total: number
}

export function normalizeFilesPage<T = any>(raw: any): FilesPage<T> {
  if (Array.isArray(raw)) return { items: raw, total: raw.length }
  const items = Array.isArray(raw?.results) ? (raw.results as T[]) : []
  const total = typeof raw?.count === 'number' && Number.isFinite(raw.count)
    ? raw.count
    : items.length
  return { items, total }
}
```

### Step 4: API 增加 signal

`frontend/src/api/datafiles.ts:212-214`：

```ts
  listFiles(params: ListFilesParams = {}, signal?: AbortSignal) {
    return api.get('/files/', { params: cleanParams(params), signal })
  },
```

其余调用方不传第二参，行为不变。

### Step 5: 重写 `FileListTab.loadFiles`

1. import 区加：
   ```ts
   import { useAsyncData } from '../../../composables/useAsyncData'
   import { normalizeFilesPage } from '../composables/fileListPage'
   ```
2. 删掉 `const loading = ref(false)`，改为：
   ```ts
   const { loading, error: filesError, run: runFiles } = useAsyncData<any>({ silent: true })
   ```
3. 272–305 行整块替换为：
   ```ts
   async function loadFiles() {
     const page = await runFiles(
       (signal) => datafilesApi.listFiles({
         page: currentPage.value,
         search: currentSearch.value,
         file_type: 'single',
         product_code: filters.productCode,
         format_type: filters.formatType,
         filename__icontains: filters.filename,
         program_name__icontains: filters.program,
         tag: filters.tag,
         combination_id: combinationFilter.value ?? undefined,
         include_hidden: hiddenFilter.value === 'all' ? 1 : undefined,
         hidden_only: hiddenFilter.value === 'hidden' ? 1 : undefined,
         ordering: ordering.value,
       }, signal),
       (raw) => normalizeFilesPage(raw),
     )
     if (page) {
       files.value = page.items
       total.value = page.total
       emit('total-change', total.value)
     } else if (filesError.value) {
       files.value = []
       total.value = 0
       emit('total-change', 0)
     } else {
       return // 被更新请求中止：保留当前列表，不 reconcile
     }
     reconcileSelection()
   }
   ```
   说明：`useAsyncData` 的 `run` 在新请求起来时 abort 上一个；被 abort 的一趟返回 `null` 且不写
   `error`，所以「取消」走 `else return`（不动列表），「真失败」走清空分支。`loading` 只在最后一趟
   结束时归 false（composable 内序号守卫）。

### Step 6: 跑绿 + 构建

```bash
cd frontend && npx vitest run test/unit/fileListPage.spec.ts test/unit/asyncDataAbortCoalesce.spec.ts
cd frontend && npm run build
```

期望：T2 全绿；build 通过；`FileListTab.vue` 行数 ≤594（净减）。

### Step 7: 提交

```bash
git add frontend/src/pages/data/composables/fileListPage.ts \
  frontend/src/api/datafiles.ts \
  frontend/src/pages/data/components/FileListTab.vue \
  frontend/test/unit/fileListPage.spec.ts
git commit -m "fix(data): 文件列表请求可取消并保序，旧响应不再覆盖新搜索"
```

**验收**：快速改搜索词时旧响应不落地；失败仍清空；取消不清空、不弹错；`reconcileSelection` 只在新数据
或真失败后跑。

---
## Task 4: e2e 接线证明（匹配面 + 防抖只发一发）

**Files:**
- Create: `frontend/e2e/data/file-search.spec.ts`
- Modify: `frontend/e2e/helpers/viewTab.ts:14`（注释里的「300ms debounce」改 500ms）

**Interfaces:**
- 依赖 Task 1 的格式/多词/ID 匹配，Task 2 的 500ms 防抖，Task 3 的请求保序。
- 使用 `SEEDED_FILES`：`ETS88_FT`（文件名/程序名不含 `ETS88`，只能靠格式列命中）、`CTA8290D_FT`
  （含唯一片段 `C01F40`）、`GAGE_S1`（格式 `CTA8290D`，用于负向断言）。

### Step 1: 写 e2e

新建 `frontend/e2e/data/file-search.spec.ts`：

```ts
import { test, expect } from '@playwright/test'

import { SEEDED_FILES } from '../fixtures/test-data'
import { gotoApp } from '../helpers/nav'

const ETS88 = SEEDED_FILES.ETS88_FT
const CTA = SEEDED_FILES.CTA8290D_FT
const GAGE = SEEDED_FILES.GAGE_S1

test.describe('数据管理 /data 工具栏搜索', { tag: ['@data'] }, () => {
  test('@p1 搜索覆盖格式/多词/ID', async ({ page }) => {
    await gotoApp(page, '/data')
    const rows = page.locator('.content-section:visible .el-table .el-table__row')
    await expect(rows.first()).toBeVisible({ timeout: 15_000 })
    const search = page.locator('.file-list-tab input[placeholder*="搜索"]')

    // 格式列：目标文件名/程序名都不含 ETS88，旧实现 count=0。
    // 表格列序：expand(1) selection(2) ID(3) 文件名(4) 产品(5) 格式(6)。
    await search.fill('ETS88')
    await expect(rows.filter({ hasText: ETS88 })).toBeVisible({ timeout: 15_000 })
    const formats = await rows.locator('td:nth-child(6)').allInnerTexts()
    expect(formats.length).toBeGreaterThan(0)
    for (const text of formats) expect(text.trim()).toBe('ETS88')

    // 多词 AND：文件名唯一片段 + 格式值，两个词命中不同字段
    await search.fill('C01F40 CTA8290D')
    const ctaRow = rows.filter({ hasText: CTA })
    await expect(ctaRow).toBeVisible({ timeout: 15_000 })
    await expect(rows.filter({ hasText: GAGE })).toHaveCount(0)

    // ID 列：读当前行 ID，再按 ID 搜回同一行
    const id = (await ctaRow.locator('td').nth(2).innerText()).trim()
    expect(id).toMatch(/^\d+$/)
    await search.fill(id)
    await expect(rows.filter({ hasText: CTA })).toBeVisible({ timeout: 15_000 })
  })

  test('@p1 连打只发一次搜索请求', async ({ page }) => {
    await gotoApp(page, '/data')
    const rows = page.locator('.content-section:visible .el-table .el-table__row')
    await expect(rows.first()).toBeVisible({ timeout: 15_000 })
    const search = page.locator('.file-list-tab input[placeholder*="搜索"]')
    await search.click()

    const searched: string[] = []
    page.on('request', (req) => {
      const url = req.url()
      if (req.method() === 'GET' && url.includes('/api/v1/files/') && /[?&]search=/.test(url)) {
        searched.push(url)
      }
    })

    // 6 键 × 40ms：500ms 防抖内不请求；旧 300ms 实现会发多次。
    await search.pressSequentially('BPD932', { delay: 40 })
    await expect(rows.filter({ hasText: ETS88 })).toBeVisible({ timeout: 15_000 })
    await page.waitForTimeout(800)
    expect(searched).toHaveLength(1)
  })

  test('@p1 Enter 停顿后仍重查，清除立即请求', async ({ page }) => {
    await gotoApp(page, '/data')
    const rows = page.locator('.content-section:visible .el-table .el-table__row')
    await expect(rows.first()).toBeVisible({ timeout: 15_000 })
    const search = page.locator('.file-list-tab input[placeholder*="搜索"]')
    await search.click()

    type Req = { url: string; at: number }
    const requests: Req[] = []
    page.on('request', (req) => {
      if (req.method() === 'GET' && /\/api\/v1\/files\/\?/.test(req.url())) {
        requests.push({ url: req.url(), at: Date.now() })
      }
    })
    const searchCount = () => requests.filter((r) => /[?&]search=/.test(r.url)).length

    // 防抖先生效，然后停顿 >500ms（此时没有待发值）
    await search.pressSequentially('BPD932', { delay: 40 })
    await expect(rows.filter({ hasText: ETS88 })).toBeVisible({ timeout: 15_000 })
    await page.waitForTimeout(700)
    const before = searchCount()
    expect(before).toBe(1)

    // Enter 是显式动作：停顿后同词也要再发一发
    await search.press('Enter')
    await expect.poll(searchCount, { timeout: 5_000 }).toBe(before + 1)

    // 清除必须立即发（远早于 500ms 防抖）；URL 不带 search
    await search.hover()
    const clearIcon = page.locator('.file-list-tab .search-input .el-input__clear')
    await expect(clearIcon).toBeVisible()
    const beforeClear = requests.length
    const clickedAt = Date.now()
    await clearIcon.click()
    await expect.poll(() => requests.length, { timeout: 5_000 }).toBeGreaterThan(beforeClear)
    const clearReq = requests.slice(beforeClear).find((r) => !/[?&]search=/.test(r.url))
    expect(clearReq).toBeTruthy()
    expect(clearReq!.at - clickedAt).toBeLessThan(450)
    await expect(rows.filter({ hasText: ETS88 })).toBeVisible({ timeout: 15_000 })
  })

  test('@p1 旧搜索响应不覆盖新结果（取消保序）', async ({ page }) => {
    await gotoApp(page, '/data')
    const rows = page.locator('.content-section:visible .el-table .el-table__row')
    await expect(rows.first()).toBeVisible({ timeout: 15_000 })
    const search = page.locator('.file-list-tab input[placeholder*="搜索"]')

    let firstSent = false
    await page.route('**/api/v1/files/?*', async (route) => {
      if (/[?&]search=BPD93204\b/.test(route.request().url())) {
        firstSent = true
        await new Promise((r) => setTimeout(r, 1500))
        try { await route.continue() } catch { /* 已被前端 abort */ }
        return
      }
      await route.continue()
    })

    await search.fill('BPD93204')
    await expect.poll(() => firstSent, { timeout: 5_000 }).toBe(true)
    await search.fill('C01F40')
    await expect(rows.filter({ hasText: CTA })).toBeVisible({ timeout: 15_000 })
    // 等第一发慢响应（若未被 abort）落地：不得把列表覆盖回 ETS88
    await page.waitForTimeout(2_000)
    await expect(rows.filter({ hasText: CTA })).toBeVisible()
    await expect(rows.filter({ hasText: ETS88 })).toHaveCount(0)
  })

  test('@p1 搜索失败清空列表，解除故障后恢复', async ({ page }) => {
    await gotoApp(page, '/data')
    const rows = page.locator('.content-section:visible .el-table .el-table__row')
    await expect(rows.first()).toBeVisible({ timeout: 15_000 })
    const search = page.locator('.file-list-tab input[placeholder*="搜索"]')

    let fail = true
    await page.route('**/api/v1/files/?*', async (route) => {
      if (fail && /[?&]search=FAILME\b/.test(route.request().url())) {
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ code: 'server_error', message: 'e2e forced failure' }),
        })
        return
      }
      await route.continue()
    })

    await search.fill('FAILME')
    await expect(rows).toHaveCount(0, { timeout: 15_000 })
    fail = false
    await search.fill('BPD93204')
    await expect(rows.filter({ hasText: ETS88 })).toBeVisible({ timeout: 15_000 })
  })
})
```

### Step 2: 先跑一次（应绿；若红，先查是不是语法/选择器）

```bash
cd frontend && npm run build
netstat -ano | grep LISTENING | grep -E ':(21681|21682)\b' || echo PORTS-FREE
cd frontend && E2E_PORT=21681 E2E_FRONTEND_PORT=21682 E2E_SKIP_BUILD=1 \
  PYTHON_BIN="C:/Users/Administrator/Desktop/DataPrase/LQ-DataPrase/.venv/Scripts/python.exe" \
  npx playwright test e2e/data/file-search.spec.ts --project=P1 --workers=1 2>&1 | tee ../tasks/b3-e2e-search.log
```

判绿取日志末尾 `passed` 汇总行；整档拒连先按 testing-gates.md 的「一条命令一个 Playwright 档」排除服务问题。

### Step 3: 提交

```bash
git add frontend/e2e/data/file-search.spec.ts frontend/e2e/helpers/viewTab.ts
git commit -m "test(e2e): 文件搜索覆盖格式/多词/ID 与防抖/Enter/清除接线"
```

**验收**：2 条用例绿；请求计数断言在同轮内稳定；不依赖列表页 `page_size` 或第 1/2 页位置。

---

## 收口（全部任务完成后）

1. 更新 `docs/tasks/todo.md`：新增「B3 文件列表搜索框（需求 7）」条目（完成内容、验证数字、跟单）。
2. 批次门禁（判据取日志末尾 `RESULT:`）：
   ```bash
   cd frontend && npm run test:e2e:affected
   ```
3. 功能收口档：
   - `cd frontend && npm run test:unit`（全量 T2，含 lineLimit）
   - `cd frontend && npm run lint:e2e`
   - `cd frontend && npm run build`
   - 后端全量：`"C:/.../.venv/Scripts/python.exe" -X utf8 manage.py test <枚举 apps.* 与 test.backend>`（按
     testing-gates.md 的 label 取法，别手打 `apps.*`）
   - 全量 e2e 池：`node scripts/e2e_pool.mjs --slots=3`（free commit 不足时降 slot，日志记实际档位）
4. 整枝终审（最严模型）→ 一次性修复轮 + scoped 复审查 → 残留裁决。
5. 本地 FF 合入 master（不 push）；先删联接再删工作树；证据复制到 `tasks/b3-sdd/`。

**Rulings（预检，成本记录）**：

- **多词 AND + 数字 ID 精确匹配**：整串子串（含空格）不再作为短语匹配。成本：想按短语搜的人会得到更宽的
  结果；可改回。收益：`BPC86750 FT` 这类真实用法能命中。
- **只扫带标签行**：手动标签仍 Python 子串匹配（保住中文 JSON 语义），managed 标签改 SQL 拼接。
  成本：若 `exclude(tags=[])` 对异常数据（tags 为 NULL/字符串）有盲点，T1 会抓；最坏退回全表扫。
- **300→500ms 防抖**：常速输入不再每键请求。成本：停顿后到结果多 200ms；随时可调回。
- **用 `useAsyncData` 而不是手写 seq**：复用已由 T2 钉住的中止/过期/静默取消语义。成本：失败清空逻辑
  依赖 `filesError` 判分支，由 T2+review 覆盖。
- **`apps/datafiles/tests.py` 一行不加**：新用例进 `tests_search.py`，避免动 1993 行 EXEMPT 冻结值。
- **标签表头精确筛选不动**：仍是全表 Python 扫描，留跟单；本批只修工具栏搜索。


