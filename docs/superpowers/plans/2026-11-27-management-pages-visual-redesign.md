# 三页视觉重做 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 按已确认设计重做操作审计、全部文件、组合管理三页的页内视觉与信息层级，并补齐两个只读统计端点。

**Architecture:** 不抽共用组件、不修改全局表格基线；每页在自身文件内重排为“统计带 → 工具条 → 内容卡/工作台”。后端只新增两个只读聚合视图，前端通过现有 API 客户端取数。

**Tech Stack:** Django + DRF、Vue 3 + Element Plus 2.14、Vitest、Playwright。

**Spec:** `docs/superpowers/specs/2026-11-27-management-pages-visual-redesign-design.md`

## Global Constraints

- 单文件不超过 600 行（`scripts/line-limit.mjs` 判据）。
- 字号只用九档 `--p-fs-*`；不得写死 px 字号。
- 双主题只走语义 token；不得新增页面级 night 覆盖块。
- 不新增共用组件；不修改 `frontend/src/styles/element-plus-theme.css`。
- 不新增页面级 `:deep(.el-table)`；表格变量挂在卡片容器上。
- 现有 testid 与 e2e 文案优先保留；先迁移脆弱选择器，再改版式。
- 每批提交前跑对应测试；提交信息按实际 diff 书写。

---

## File Map

- Create: `apps/accounts/audit_summary_views.py`（审计统计视图）
- Create: `test/backend/test_audit_summary_api.py`
- Create: `apps/datafiles/views/admin_file_stats_views.py`（文件统计视图）
- Create: `test/backend/test_admin_file_stats_api.py`
- Create: `frontend/test/unit/auditTone.spec.ts`
- Create: `frontend/src/utils/adminFileStats.ts`
- Create: `frontend/test/unit/adminFileStats.spec.ts`
- Create: `frontend/src/pages/data/components/combination/combinationStats.ts`
- Create: `frontend/test/unit/combinationStats.spec.ts`
- Create: `frontend/src/pages/data/components/combination/CombinationStatBand.vue`
- Modify: `apps/accounts/urls.py`、`apps/datafiles/views/__init__.py`、`apps/datafiles/urls.py`
- Modify: `frontend/src/api/audit.ts`、`frontend/src/api/adminFiles.ts`、`frontend/src/utils/audit.ts`
- Modify: `frontend/src/pages/admin/AuditLogPage.vue`、`frontend/src/pages/admin/AdminFiles.vue`
- Modify: `frontend/src/pages/data/components/combination/CombinationDataTab.vue`
- Modify: `frontend/src/pages/data/components/combination/CombinationManagePanel.vue`
- Modify: `frontend/src/pages/data/components/combination/CombinationToolbar.vue`
- Modify: `frontend/src/pages/data/components/combination/CombinationFileGroups.vue`
- Modify: `frontend/src/pages/data/components/combination/BatchDirectorySection.vue`
- Modify: `frontend/e2e/admin/audit.spec.ts`、`frontend/e2e/admin/files.spec.ts`
- Modify: `frontend/e2e/data/combination-management.spec.ts`、`combination-data.spec.ts`

---

### Task 1: 选择器迁移（不改观感）

**Files:**
- Modify: `frontend/src/pages/admin/AuditLogPage.vue`
- Modify: `frontend/src/pages/admin/AdminFiles.vue`
- Modify: `frontend/src/pages/data/components/combination/CombinationToolbar.vue`
- Test: `frontend/e2e/admin/audit.spec.ts`、`frontend/e2e/admin/files.spec.ts`、`frontend/e2e/data/combination-data.spec.ts`

**Interfaces:**
- Produces: `data-testid="audit-table"`、`data-testid="audit-event-cell"`、`data-testid="admin-files-table"`、`data-testid="admin-files-kpis"`、`data-testid="combination-scope-count"`、`data-testid="combination-detail-empty"`。

- [ ] **Step 1: 在组件上挂 testid（保留现有类名）**

`AuditLogPage.vue` 表格：

```vue
<el-table v-loading="loading" :data="rows" class="audit-table" data-testid="audit-table" row-key="id" scrollbar-always-on>
```

事件列模板：

```vue
<el-table-column label="事件" width="150">
  <template #default="{ row }">
    <span data-testid="audit-event-cell">{{ auditEventLabel(row.event) }}</span>
  </template>
</el-table-column>
```

`AdminFiles.vue`：

```vue
<div class="admin-files-kpis" data-testid="admin-files-kpis">
```

```vue
<el-table ... class="admin-files-table" data-testid="admin-files-table" ...>
```

`CombinationToolbar.vue` 文件数：

```vue
<span class="combination-scope-count" data-testid="combination-scope-count">{{ total }} 个文件</span>
```

右侧详情卡未选组合时的引导文案：

```vue
<p v-else class="combination-detail-meta" data-testid="combination-detail-empty">
  从左侧选择组合，或新建普通组合
</p>
```

- [ ] **Step 2: 迁移 e2e 定位**

`audit.spec.ts` 中 `.audit-table` → `page.getByTestId('audit-table')`；
`td:nth-child(3)` → `page.getByTestId('audit-event-cell')`。
`files.spec.ts` 中 `.admin-files-kpis` → `page.getByTestId('admin-files-kpis')`；
`.admin-files-table` → `page.getByTestId('admin-files-table')`。
`combination-data.spec.ts` 中 `.combination-scope-count` → `page.getByTestId('combination-scope-count')`；
`combination-no-selection` → `combination-detail-empty`（三处无选择断言）。

- [ ] **Step 3: 跑迁移后的相关 e2e**

Run: `cd frontend && npx playwright test e2e/admin/audit.spec.ts e2e/admin/files.spec.ts e2e/data/combination-data.spec.ts`
Expected: 全部 PASS，且失败时能明确指向 testid。

- [ ] **Step 4: 提交**

```bash
git add frontend/src/pages/admin/AuditLogPage.vue frontend/src/pages/admin/AdminFiles.vue frontend/src/pages/data/components/combination/CombinationToolbar.vue frontend/e2e/admin/audit.spec.ts frontend/e2e/admin/files.spec.ts frontend/e2e/data/combination-data.spec.ts
git commit -m "test(e2e): stabilize management page selectors"
```

---

### Task 2: 后端审计统计端点

**Files:**
- Create: `apps/accounts/audit_summary_views.py`
- Modify: `apps/accounts/urls.py`
- Test: `test/backend/test_audit_summary_api.py`

**Interfaces:**
- Produces: `GET /api/v1/auth/audit-events/summary/`，响应
  `{window_days: 7, total: int, login_failures: int, account_locks: int, account_changes: int, by_event: Record<string, number>}`。

- [ ] **Step 1: 先写失败的 T1**

创建 `test/backend/test_audit_summary_api.py`：

```python
"""审计统计带端点：固定近 7 个自然日，与列表筛选解耦。"""
import os
import sys
from datetime import timedelta

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings.unit')

import django  # noqa: E402

django.setup()

from django.test import RequestFactory, TestCase  # noqa: E402
from django.utils import timezone  # noqa: E402
from rest_framework.test import APIClient  # noqa: E402

from apps.accounts import audit  # noqa: E402
from apps.accounts.models import AuditEvent, User  # noqa: E402

SUMMARY_URL = '/api/v1/auth/audit-events/summary/'
PASSWORD = 'x-pass-12345678'


class AuditSummaryTests(TestCase):
    def setUp(self):
        self.admin = User.objects.create_user(
            'sum_admin', 'sa@localhost', PASSWORD, role='administrator')
        self.plain = User.objects.create_user('sum_plain', 'sp@localhost', PASSWORD)
        self.ip = '10.0.0.9'

    def _seed(self, event, days_ago):
        request = RequestFactory().get('/api/v1/auth/login/', REMOTE_ADDR=self.ip)
        audit.record(request, event)
        row = AuditEvent.objects.order_by('-id').first()
        self.assertIsNotNone(row, 'audit.record() 没有落行')
        AuditEvent.objects.filter(pk=row.pk).update(
            created_at=timezone.now() - timedelta(days=days_ago))
        return row.pk

    def _client(self, user=None):
        client = APIClient()
        if user is not None:
            client.force_authenticate(user=user)
        return client

    def test_counts_seven_day_window_and_zero_fills_events(self):
        self._seed('login_success', 0)
        self._seed('login_failure', 1)
        self._seed('account_locked', 2)
        self._seed('user_created', 3)
        self._seed('password_reset', 8)
        resp = self._client(self.admin).get(SUMMARY_URL)
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual(set(resp.data), {
            'window_days', 'total', 'login_failures', 'account_locks',
            'account_changes', 'by_event',
        })
        self.assertEqual(resp.data['window_days'], 7)
        self.assertEqual(resp.data['total'], 4)
        self.assertEqual(resp.data['login_failures'], 1)
        self.assertEqual(resp.data['account_locks'], 1)
        self.assertEqual(resp.data['account_changes'], 1)
        self.assertEqual(resp.data['by_event']['password_reset'], 0)
        self.assertEqual(len(resp.data['by_event']), 10)

    def test_permissions(self):
        self.assertEqual(self._client(self.plain).get(SUMMARY_URL).status_code, 403)
        self.assertEqual(self._client().get(SUMMARY_URL).status_code, 401)

    def test_empty_db_returns_zero_values(self):
        resp = self._client(self.admin).get(SUMMARY_URL)
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual(resp.data['total'], 0)
        self.assertEqual(resp.data['by_event']['login_failure'], 0)
```

- [ ] **Step 2: 跑测试确认失败**

Run: `python -X utf8 manage.py test test.backend.test_audit_summary_api`
Expected: FAIL（404 或路由不存在）。

- [ ] **Step 3: 写实现**

创建 `apps/accounts/audit_summary_views.py`：

```python
"""GET /api/v1/auth/audit-events/summary/ —— 审计页统计带（只读）。

固定近 7 个自然日窗口，与列表筛选解耦；边界按 TIME_ZONE 的整日零点。
"""
from datetime import datetime, time, timedelta

from django.db.models import Count
from django.utils import timezone
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts import audit
from apps.accounts.models import AuditEvent
from apps.accounts.permissions import FeaturePermission

WINDOW_DAYS = 7
ACCOUNT_CHANGE_EVENTS = (
    'password_changed',
    'password_reset',
    'user_created',
    'user_updated',
    'user_deleted',
)


class AuditEventSummaryView(APIView):
    permission_classes = [IsAuthenticated, FeaturePermission]
    required_feature = 'audit_log_view'

    def get(self, request):
        start_day = timezone.localdate() - timedelta(days=WINDOW_DAYS - 1)
        start = timezone.make_aware(datetime.combine(start_day, time.min))
        queryset = AuditEvent.objects.filter(created_at__gte=start)
        counts = {
            row['event']: row['count']
            for row in queryset.values('event').annotate(count=Count('id'))
        }
        by_event = {code: counts.get(code, 0) for code in audit.AUDIT_EVENTS}
        return Response({
            'window_days': WINDOW_DAYS,
            'total': queryset.count(),
            'login_failures': by_event['login_failure'],
            'account_locks': by_event['account_locked'],
            'account_changes': sum(by_event[code] for code in ACCOUNT_CHANGE_EVENTS),
            'by_event': by_event,
        })
```

修改 `apps/accounts/urls.py`：

```python
from .audit_summary_views import AuditEventSummaryView
```

```python
path('audit-events/summary/', AuditEventSummaryView.as_view(), name='audit-events-summary'),
path('audit-events/', AuditEventListView.as_view(), name='audit-events'),
```

- [ ] **Step 4: 跑测试确认通过**

Run: `python -X utf8 manage.py test test.backend.test_audit_summary_api`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git add apps/accounts/audit_summary_views.py apps/accounts/urls.py test/backend/test_audit_summary_api.py
git commit -m "feat(audit): add seven-day audit event summary endpoint"
```

---

### Task 3: 后端文件统计端点

**Files:**
- Create: `apps/datafiles/views/admin_file_stats_views.py`
- Modify: `apps/datafiles/views/__init__.py`、`apps/datafiles/urls.py`
- Test: `test/backend/test_admin_file_stats_api.py`

**Interfaces:**
- Produces: `GET /api/v1/admin/files/stats/?owner_id=<id>`，响应
  `{file_count: int, hidden_count: int, by_format: Record<string, number>}`。

- [ ] **Step 1: 先写失败的 T1**

创建 `test/backend/test_admin_file_stats_api.py`：

```python
"""管理员文件统计端点：只统计目标用户，不混磁盘口径。"""
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings.unit')

import django  # noqa: E402

django.setup()

from django.test import TestCase  # noqa: E402
from rest_framework.test import APIClient  # noqa: E402

from apps.accounts.models import User  # noqa: E402
from apps.datafiles.models import DataFile  # noqa: E402

STATS_URL = '/api/v1/admin/files/stats/'
PASSWORD = 'x-pass-12345678'


class AdminFileStatsTests(TestCase):
    def setUp(self):
        self.admin = User.objects.create_user(
            'stats_admin', 'sa@localhost', PASSWORD, role='administrator')
        self.plain = User.objects.create_user('stats_plain', 'sp@localhost', PASSWORD)
        self.target = User.objects.create_user('stats_target', 'st@localhost', PASSWORD)
        self._file(self.target, 'a.csv', 'CTA8290D', hidden=False)
        self._file(self.target, 'b.csv', 'ETS88', hidden=True)
        self._file(self.admin, 'own.csv', 'STS8200', hidden=False)

    def _file(self, owner, filename, fmt, *, hidden):
        return DataFile.objects.create(
            owner=owner, filename=filename,
            file_path=f'data/{owner.username}/single/{filename}',
            file_size=128, format_type=fmt, status='ready', is_hidden=hidden,
        )

    def _client(self, user=None):
        client = APIClient()
        if user is not None:
            client.force_authenticate(user=user)
        return client

    def test_counts_only_target_owner(self):
        resp = self._client(self.admin).get(STATS_URL, {'owner_id': self.target.id})
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual(resp.data, {
            'file_count': 2,
            'hidden_count': 1,
            'by_format': {'CTA8290D': 1, 'ETS88': 1},
        })

    def test_permissions(self):
        self.assertEqual(
            self._client(self.plain).get(STATS_URL, {'owner_id': self.target.id}).status_code,
            403,
        )
        self.assertEqual(
            self._client().get(STATS_URL, {'owner_id': self.target.id}).status_code,
            401,
        )

    def test_missing_or_bad_owner_id_is_validation_error(self):
        for params in ({}, {'owner_id': 'abc'}):
            resp = self._client(self.admin).get(STATS_URL, params)
            self.assertEqual(resp.status_code, 400, resp.content)
            self.assertEqual(resp.data['code'], 'validation_error')
```

- [ ] **Step 2: 跑测试确认失败**

Run: `python -X utf8 manage.py test test.backend.test_admin_file_stats_api`
Expected: FAIL（404）。

- [ ] **Step 3: 写实现**

创建 `apps/datafiles/views/admin_file_stats_views.py`：

```python
"""GET /api/v1/admin/files/stats/?owner_id= —— 管理员文件统计（只读）。

格式分布来自 DataFile.format_type，与 usage.by_type 的磁盘目录口径不是同一件事。
"""
from django.db.models import Count
from rest_framework.exceptions import ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.permissions import FeaturePermission
from apps.datafiles.models import DataFile


class AdminFileStatsView(APIView):
    permission_classes = [IsAuthenticated, FeaturePermission]
    required_feature = 'data_view_all'

    def get(self, request):
        raw = (request.query_params.get('owner_id') or '').strip()
        if not raw:
            raise ValidationError({'owner_id': '必须提供整数 owner_id'})
        try:
            owner_id = int(raw)
        except (TypeError, ValueError):
            raise ValidationError({'owner_id': '必须是整数'})
        queryset = DataFile.objects.filter(owner_id=owner_id)
        by_format = {
            row['format_type']: row['count']
            for row in queryset.values('format_type').annotate(count=Count('id')).order_by('format_type')
        }
        return Response({
            'file_count': queryset.count(),
            'hidden_count': queryset.filter(is_hidden=True).count(),
            'by_format': by_format,
        })
```

`apps/datafiles/views/__init__.py` 追加：

```python
from .admin_file_stats_views import AdminFileStatsView  # noqa: F401
```

`apps/datafiles/urls.py`：

```python
from apps.datafiles.views import (
    AdminFileStatsView,
    ...
)
```

```python
path('admin/files/stats/', AdminFileStatsView.as_view(), name='admin-file-stats'),
path('admin/files/users/', AdminFileUserUsageView.as_view(), name='admin-file-users'),
```

- [ ] **Step 4: 跑测试确认通过**

Run: `python -X utf8 manage.py test test.backend.test_admin_file_stats_api`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git add apps/datafiles/views/admin_file_stats_views.py apps/datafiles/views/__init__.py apps/datafiles/urls.py test/backend/test_admin_file_stats_api.py
git commit -m "feat(files): add admin per-user file stats endpoint"
```

---

### Task 4: 审计页重排

**Files:**
- Modify: `frontend/src/api/audit.ts`
- Modify: `frontend/src/utils/audit.ts`
- Modify: `frontend/src/pages/admin/AuditLogPage.vue`
- Test: `frontend/test/unit/auditTone.spec.ts`、`frontend/e2e/admin/audit.spec.ts`

**Interfaces:**
- Produces: `AuditSummary`、`auditApi.getSummary()`、`auditEventTone(event)`、
  `auditDetailEntries(detail)`；页面 testid `audit-summary`、`audit-summary-total`。

- [ ] **Step 1: 先写纯函数测试**

创建 `frontend/test/unit/auditTone.spec.ts`：

```ts
import { describe, expect, it } from 'vitest'

import { AUDIT_EVENT_LABELS, auditDetailEntries, auditEventTone } from '../../src/utils/audit'

describe('auditEventTone：十个事件码都有语义色，未知码回退中性', () => {
  it('覆盖全部事件码', () => {
    for (const code of Object.keys(AUDIT_EVENT_LABELS)) {
      expect(auditEventTone(code), code).not.toBe('neutral')
    }
  })

  it('关键码的色调固定', () => {
    expect(auditEventTone('login_success')).toBe('success')
    expect(auditEventTone('login_failure')).toBe('danger')
    expect(auditEventTone('account_locked')).toBe('warn')
    expect(auditEventTone('user_created')).toBe('info')
    expect(auditEventTone('unknown_code')).toBe('neutral')
  })
})

describe('auditDetailEntries：展开行的键值网格', () => {
  it('对象转 key/value，数组与标量可读', () => {
    expect(auditDetailEntries({ role: 'admin', fields: ['a', 'b'], n: 2 })).toEqual([
      { key: 'role', value: 'admin' },
      { key: 'fields', value: 'a/b' },
      { key: 'n', value: '2' },
    ])
  })

  it('非对象与空对象给空数组', () => {
    expect(auditDetailEntries(null)).toEqual([])
    expect(auditDetailEntries([])).toEqual([])
    expect(auditDetailEntries({})).toEqual([])
  })
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd frontend && npx vitest run test/unit/auditTone.spec.ts`
Expected: FAIL（`auditEventTone` / `auditDetailEntries` 未导出）。

- [ ] **Step 3: 实现纯函数与 API 客户端**

`frontend/src/utils/audit.ts` 追加：

```ts
export type AuditTone = 'success' | 'warn' | 'danger' | 'info' | 'neutral'

const AUDIT_EVENT_TONES: Record<string, AuditTone> = {
  login_success: 'success',
  login_failure: 'danger',
  account_locked: 'warn',
  account_unlocked: 'info',
  password_changed: 'info',
  password_reset: 'info',
  user_created: 'info',
  user_updated: 'info',
  user_deleted: 'info',
  system_paths_changed: 'warn',
}

export const auditEventTone = (event: string): AuditTone =>
  Object.hasOwn(AUDIT_EVENT_TONES, event) ? AUDIT_EVENT_TONES[event] : 'neutral'

export interface AuditDetailEntry {
  key: string
  value: string
}

export function auditDetailEntries(detail: unknown): AuditDetailEntry[] {
  if (!detail || typeof detail !== 'object' || Array.isArray(detail)) return []
  return Object.entries(detail).map(([key, value]) => ({ key, value: renderValue(value) }))
}
```

`frontend/src/api/audit.ts` 追加：

```ts
export interface AuditSummary {
  window_days: number
  total: number
  login_failures: number
  account_locks: number
  account_changes: number
  by_event: Record<string, number>
}

export const auditApi = {
  listEvents(params: Record<string, string | number>) {
    return api.get<AuditPage>('/auth/audit-events/', { params })
  },
  getSummary() {
    return api.get<AuditSummary>('/auth/audit-events/summary/')
  },
}
```

- [ ] **Step 4: 重排页面**

`AuditLogPage.vue` 模板结构按以下顺序重写（保留 `AdminPageToolbar`、筛选控件与现有 testid）：

```vue
<div class="audit-log">
  <section class="audit-summary" data-testid="audit-summary">
    <div v-if="summaryError" class="audit-summary__error">统计不可用</div>
    <div v-else class="audit-summary__items">
      <div class="audit-summary__item">
        <span class="audit-summary__label">近 {{ summary?.window_days ?? 7 }} 天事件</span>
        <strong class="audit-summary__value" data-testid="audit-summary-total">{{ summary?.total ?? '—' }}</strong>
      </div>
      <div class="audit-summary__item">
        <span class="audit-summary__label">登录失败</span>
        <strong class="audit-summary__value audit-summary__value--danger">{{ summary?.login_failures ?? '—' }}</strong>
      </div>
      <div class="audit-summary__item">
        <span class="audit-summary__label">账号锁定</span>
        <strong class="audit-summary__value audit-summary__value--warn">{{ summary?.account_locks ?? '—' }}</strong>
      </div>
      <div class="audit-summary__item">
        <span class="audit-summary__label">账号变更</span>
        <strong class="audit-summary__value audit-summary__value--info">{{ summary?.account_changes ?? '—' }}</strong>
      </div>
    </div>
  </section>

  <el-form ...>...</el-form>

  <el-card class="table-card">
    <div class="audit-table-header">
      <span>审计记录 <em>共 {{ total }} 条</em></span>
      <el-button size="small" :loading="loading" @click="refresh">刷新</el-button>
    </div>
    <el-table ... data-testid="audit-table" ...>
      ...
      <el-table-column label="事件" width="150">
        <template #default="{ row }">
          <span
            class="audit-event-tag"
            :class="`audit-event-tag--${auditEventTone(row.event)}`"
            data-testid="audit-event-cell"
          >{{ auditEventLabel(row.event) }}</span>
        </template>
      </el-table-column>
      ...
      <template #empty>
        <Empty v-if="!loading" :description="...">
          <el-button size="small" type="primary" @click="resetFilters">重置筛选</el-button>
        </Empty>
      </template>
      <el-table-column type="expand">
        <template #default="{ row }">
          <div class="detail-grid">
            <template v-for="entry in auditDetailEntries(row.detail)" :key="entry.key">
              <span class="detail-grid__key">{{ entry.key }}</span>
              <span class="detail-grid__value">{{ entry.value }}</span>
            </template>
          </div>
          <el-collapse class="detail-raw">
            <el-collapse-item title="原始 JSON" name="raw">
              <pre class="detail-json">{{ auditDetailJson(row.detail) }}</pre>
            </el-collapse-item>
          </el-collapse>
        </template>
      </el-table-column>
    </el-table>
    <div class="audit-pagination">...</div>
  </el-card>
</div>
```

脚本部分：

```ts
import { onMounted, reactive, ref } from 'vue'
import Empty from '../../components/common/Empty.vue'
import {
  auditApi,
  type AuditEventRow,
  type AuditSummary,
} from '../../api/audit'
import {
  AUDIT_PLACEHOLDER,
  auditDetailEntries,
  auditDetailJson,
  auditEventLabel,
  auditEventTone,
  ...
} from '../../utils/audit'

const summary = ref<AuditSummary | null>(null)
const summaryError = ref(false)

async function loadSummary() {
  summaryError.value = false
  try {
    const { data } = await auditApi.getSummary()
    summary.value = data
  } catch {
    summary.value = null
    summaryError.value = true
  }
}

function refresh() {
  load()
  loadSummary()
}

function setQuickRange(days: number) {
  const end = new Date()
  const start = new Date()
  start.setDate(end.getDate() - (days - 1))
  filters.dateFrom = toDay(start)
  filters.dateTo = toDay(end)
  applyFilters()
}

function toDay(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

onMounted(() => {
  load()
  loadSummary()
})
```

工具条右侧快捷按钮：

```vue
<el-button-group>
  <el-button size="small" @click="setQuickRange(1)">今日</el-button>
  <el-button size="small" @click="setQuickRange(7)">近 7 天</el-button>
  <el-button size="small" @click="setQuickRange(30)">近 30 天</el-button>
</el-button-group>
```

样式要点（全部用 token）：

```css
.audit-summary { display: flex; padding: 12px 16px; background: var(--card); border: 1px solid var(--border); border-radius: 12px; box-shadow: var(--shadow-sm); }
.audit-summary__items { display: flex; flex-wrap: wrap; gap: 24px; width: 100%; }
.audit-summary__item { display: grid; gap: 4px; min-width: 120px; }
.audit-summary__label { color: var(--text-2); font-size: var(--p-fs-dense); }
.audit-summary__value { color: var(--text); font-size: var(--p-fs-title); font-variant-numeric: tabular-nums; }
.audit-event-tag { display: inline-flex; align-items: center; padding: 2px 8px; border-radius: 999px; font-size: var(--p-fs-dense); }
.audit-event-tag--success { color: var(--success); background: color-mix(in srgb, var(--success) 12%, transparent); }
.audit-event-tag--danger { color: var(--error); background: color-mix(in srgb, var(--error) 12%, transparent); }
.audit-event-tag--warn { color: var(--warn); background: color-mix(in srgb, var(--warn) 12%, transparent); }
.audit-event-tag--info { color: var(--info); background: color-mix(in srgb, var(--info) 12%, transparent); }
.audit-event-tag--neutral { color: var(--text-2); background: color-mix(in srgb, var(--text-2) 10%, transparent); }
.detail-grid { display: grid; grid-template-columns: minmax(120px, 200px) 1fr; gap: 6px 16px; padding: 12px 16px; }
.detail-grid__key { color: var(--text-2); font-size: var(--p-fs-dense); font-weight: 600; }
.detail-grid__value { color: var(--text); font-size: var(--p-fs-dense); overflow-wrap: anywhere; }
```

去掉 `stripe`；保留 `.audit-table` 与 `data-testid="audit-table"`。
不得给审计表新增固定列或第二张审计表：`audit-event-cell` 现为全域定位，固定列会复制单元格 DOM，
导致 `count()` 静默翻倍。若必须固定列，同步把定位收窄到 `audit-table` 容器内。
`auditFormat.spec.ts` 要求页面仍以两空格缩进导入 `formatAuditTime,` 与 `auditDetailJson,`，
且不得定义同名本地函数、不得出现 `const PLACEHOLDER =`，实现时必须保留。

- [ ] **Step 5: 跑单测与类型检查**

Run: `cd frontend && npx vitest run test/unit/auditTone.spec.ts test/unit/auditFormat.spec.ts test/unit/audit.spec.ts`
Expected: PASS。
Run: `cd frontend && npm run build`
Expected: 类型检查通过。

- [ ] **Step 6: 补 e2e 并跑审计页**

`audit.spec.ts` 增加：

```ts
test('@p2 统计带渲染近七天口径', async ({ page }) => {
  await loginAs(page, 'admin')
  await page.goto('/admin/audit')
  const band = page.getByTestId('audit-summary')
  await expect(band).toBeVisible()
  await expect(band).toContainText('近 7 天事件')
  await expect(band).toContainText('登录失败')
  await expect(band).toContainText('账号锁定')
  await expect(band).toContainText('账号变更')
  await expect(page.getByTestId('audit-summary-total')).toHaveText(/\d+/)
})

test('@p2 统计带失败降级且表格不受影响', async ({ page }) => {
  await page.route('**/auth/audit-events/summary/**', route => route.fulfill({ status: 500, body: '{}' }))
  await loginAs(page, 'admin')
  await page.goto('/admin/audit')
  await expect(page.getByTestId('audit-summary')).toContainText('统计不可用')
  await expect(page.getByTestId('audit-summary-total')).toHaveCount(0)
  await expect(page.getByTestId('audit-table').locator('tbody tr').first()).toBeVisible()
})
```

Run: `cd frontend && npx playwright test e2e/admin/audit.spec.ts`
Expected: PASS。

- [ ] **Step 7: 提交**

```bash
git add frontend/src/api/audit.ts frontend/src/utils/audit.ts frontend/src/pages/admin/AuditLogPage.vue frontend/test/unit/auditTone.spec.ts frontend/e2e/admin/audit.spec.ts
git commit -m "feat(ui): rebuild audit page with summary band and readable detail"
```

---

### Task 5: 全部文件页重排

**Files:**
- Modify: `frontend/src/api/adminFiles.ts`
- Create: `frontend/src/utils/adminFileStats.ts`
- Modify: `frontend/src/pages/admin/AdminFiles.vue`
- Test: `frontend/test/unit/adminFileStats.spec.ts`、`frontend/e2e/admin/files.spec.ts`

**Interfaces:**
- Produces: `AdminFileStats`、`adminFilesApi.getStats(ownerId)`、`visibleFormatStats(byFormat)`；
  页面 testid `admin-files-summary`、`admin-files-format-stats`。

- [ ] **Step 1: 先写纯函数测试**

创建 `frontend/test/unit/adminFileStats.spec.ts`：

```ts
import { describe, expect, it } from 'vitest'

import { visibleFormatStats } from '../../src/utils/adminFileStats'

describe('visibleFormatStats：只留非零项并按数量降序', () => {
  it('过滤零值并排序', () => {
    expect(visibleFormatStats({ CTA8290D: 0, ETS88: 3, CTA8280F: 5 })).toEqual([
      { format: 'CTA8280F', count: 5 },
      { format: 'ETS88', count: 3 },
    ])
  })

  it('空对象给空数组', () => {
    expect(visibleFormatStats({})).toEqual([])
  })
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd frontend && npx vitest run test/unit/adminFileStats.spec.ts`
Expected: FAIL（模块不存在）。

- [ ] **Step 3: 实现纯函数与 API 客户端**

创建 `frontend/src/utils/adminFileStats.ts`：

```ts
export interface FormatStat {
  format: string
  count: number
}

export function visibleFormatStats(byFormat: Record<string, number>): FormatStat[] {
  return Object.entries(byFormat)
    .filter(([, count]) => count > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([format, count]) => ({ format, count }))
}
```

`frontend/src/api/adminFiles.ts` 追加：

```ts
export interface AdminFileStats {
  file_count: number
  hidden_count: number
  by_format: Record<string, number>
}

export const adminFilesApi = {
  listUsers() {
    return api.get<AdminUserUsagePage>('/admin/files/users/')
  },
  getStats(ownerId: number) {
    return api.get<AdminFileStats>('/admin/files/stats/', { params: { owner_id: ownerId } })
  },
}
```

- [ ] **Step 4: 重排页面**

`AdminFiles.vue` 模板改为：

```vue
<section class="admin-files-summary" data-testid="admin-files-summary">
  <p v-if="ownerId === null" class="admin-files-summary__hint">先选择一个用户，查看其占用与文件</p>
  <template v-else>
    <div class="admin-files-summary__items">
      <div class="admin-files-summary__item">
        <span class="admin-files-summary__label">数据体积</span>
        <strong class="admin-files-summary__value" data-testid="admin-files-data-bytes">{{ kpis[0].value }}</strong>
      </div>
      <div class="admin-files-summary__item">
        <span class="admin-files-summary__label">作业产物体积</span>
        <strong class="admin-files-summary__value" data-testid="admin-files-jobs-bytes">{{ kpis[1].value }}</strong>
      </div>
      <div class="admin-files-summary__item">
        <span class="admin-files-summary__label">总占用</span>
        <strong class="admin-files-summary__value" data-testid="admin-files-total-bytes">{{ kpis[2].value }}</strong>
      </div>
      <div class="admin-files-summary__item">
        <span class="admin-files-summary__label">文件数</span>
        <strong class="admin-files-summary__value">{{ stats?.file_count ?? '—' }}</strong>
      </div>
    </div>
    <p v-if="statsError" class="admin-files-summary__hint">统计不可用</p>
    <div v-else-if="formatStats.length" class="admin-files-summary__formats" data-testid="admin-files-format-stats">
      <span v-for="item in formatStats" :key="item.format" class="admin-files-format-chip">
        {{ item.format }} <strong>{{ item.count }}</strong>
      </span>
    </div>
  </template>
</section>

<AdminPageToolbar>...</AdminPageToolbar>
<p v-if="usersErrored" class="admin-files__hint">...</p>

<el-card class="table-card">...</el-card>
```

脚本：

```ts
import { visibleFormatStats } from '../../utils/adminFileStats'
import { adminFilesApi, type AdminFileStats, type AdminUserUsage } from '../../api/adminFiles'

const stats = ref<AdminFileStats | null>(null)
const statsError = ref(false)
const formatStats = computed(() => visibleFormatStats(stats.value?.by_format ?? {}))

async function loadStats() {
  const requested = ownerId.value
  stats.value = null
  statsError.value = false
  if (requested === null) return
  try {
    const { data } = await adminFilesApi.getStats(requested)
    if (ownerId.value !== requested) return
    stats.value = data
  } catch {
    if (ownerId.value !== requested) return
    statsError.value = true
  }
}

watch(ownerId, () => {
  filters.page = 1
  loadStats()
  loadFiles()
})

async function refresh() {
  await loadUsers()
  if (ownerId.value !== null) {
    await loadStats()
    await loadFiles()
  }
}
```

表格：去掉 `stripe`，产品列改小标签，格式列改中性标签，大小/时间等宽；保留 `data-testid="admin-files-table"`。
未选用户时 `Empty` 文案保持“请先选择一个用户”。

跨任务口径（来自 Task 3 与 Task 4 审查）：
- `file_count` 含隐藏文件；表格 list 已带 `include_hidden: 1`，两者口径一致。
- `by_format` 只含非零键，空用户为 `{}`；前端不得假设四个格式都存在。
- 未知/已删用户 id 返回 200 + 全 0，不能拿 stats 当用户存在性判据；只对 users 清单里的用户调 stats。
- 若既有 list 响应 waiter 用 `**/files/**` 这类宽匹配，必须排除 `/admin/files/stats/`，
  否则统计请求会错误满足列表等待。

- [ ] **Step 5: 跑单测与构建**

Run: `cd frontend && npx vitest run test/unit/adminFileStats.spec.ts`
Expected: PASS。
Run: `cd frontend && npm run build`
Expected: PASS。

- [ ] **Step 6: 补 e2e 并跑文件页**

`files.spec.ts` 增加：

```ts
test('选中用户后统计带出现格式分布', async ({ page }) => {
  await loginAs(page, 'admin')
  await page.goto('/admin/files')
  await expect(page.getByTestId('admin-files-summary')).toBeVisible()
  await page.getByTestId('admin-files-user').locator('.el-select').click()
  await page.locator('.el-select-dropdown__item').filter({ hasText: 'admin' }).first().click()
  await expect(page.getByTestId('admin-files-format-stats')).toBeVisible()
})
```

Run: `cd frontend && npx playwright test e2e/admin/files.spec.ts`
Expected: PASS。

- [ ] **Step 7: 提交**

```bash
git add frontend/src/api/adminFiles.ts frontend/src/utils/adminFileStats.ts frontend/src/pages/admin/AdminFiles.vue frontend/test/unit/adminFileStats.spec.ts frontend/e2e/admin/files.spec.ts
git commit -m "feat(ui): rebuild admin files page with summary band"
```

---

### Task 6: 组合管理页重排

**Files:**
- Create: `frontend/src/pages/data/components/combination/combinationStats.ts`
- Create: `frontend/src/pages/data/components/combination/CombinationStatBand.vue`
- Modify: `frontend/src/pages/data/components/combination/CombinationDataTab.vue`
- Modify: `frontend/src/pages/data/components/combination/CombinationToolbar.vue`
- Modify: `frontend/src/pages/data/components/combination/CombinationManagePanel.vue`
- Modify: `frontend/src/pages/data/components/combination/BatchDirectorySection.vue`
- Test: `frontend/test/unit/combinationStats.spec.ts`、`frontend/e2e/data/combination-management.spec.ts`

**Interfaces:**
- Produces: `summarizeCombinations(combinations, files)`、`CombinationStatBand`；
  页面 testid `combination-summary`。

- [ ] **Step 1: 先写统计纯函数测试**

创建 `frontend/test/unit/combinationStats.spec.ts`：

```ts
import { describe, expect, it } from 'vitest'

import type { DataCombination, DataFile } from '../../src/types'
import { summarizeCombinations } from '../../src/pages/data/components/combination/combinationStats'

const combo = (id: number, kind: 'lab' | 'batch', fileCount: number) =>
  ({ id, kind, file_count: fileCount }) as DataCombination
const file = (id: number, combinationId: number | null, fileType: 'single' | 'batch') =>
  ({ id, combination_id: combinationId, file_type: fileType }) as DataFile

describe('summarizeCombinations', () => {
  it('汇总组合数、批次组合数、组合内文件数与未分组单文件数', () => {
    expect(summarizeCombinations(
      [combo(1, 'lab', 3), combo(2, 'batch', 5)],
      [file(1, 1, 'single'), file(2, null, 'single'), file(3, null, 'batch')],
    )).toEqual({ total: 2, batch: 1, files: 8, ungrouped: 1 })
  })
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `cd frontend && npx vitest run test/unit/combinationStats.spec.ts`
Expected: FAIL（模块不存在）。

- [ ] **Step 3: 实现统计函数与统计带组件**

创建 `combinationStats.ts`：

```ts
import type { DataCombination, DataFile } from '../../../../types'

export interface CombinationStats {
  total: number
  batch: number
  files: number
  ungrouped: number
}

export function summarizeCombinations(
  combinations: DataCombination[],
  files: DataFile[],
): CombinationStats {
  return {
    total: combinations.length,
    batch: combinations.filter((item) => item.kind === 'batch').length,
    files: combinations.reduce((sum, item) => sum + item.file_count, 0),
    ungrouped: files.filter((item) => item.combination_id == null && item.file_type === 'single').length,
  }
}
```

创建 `CombinationStatBand.vue`：

```vue
<template>
  <section class="combination-summary" data-testid="combination-summary">
    <div class="combination-summary__item">
      <span class="combination-summary__label">组合总数</span>
      <strong class="combination-summary__value">{{ stats.total }}</strong>
    </div>
    <div class="combination-summary__item">
      <span class="combination-summary__label">批次组合</span>
      <strong class="combination-summary__value">{{ stats.batch }}</strong>
    </div>
    <div class="combination-summary__item">
      <span class="combination-summary__label">组合内文件</span>
      <strong class="combination-summary__value">{{ stats.files }}</strong>
    </div>
    <div class="combination-summary__item">
      <span class="combination-summary__label">未分组单文件</span>
      <strong class="combination-summary__value">{{ stats.ungrouped }}</strong>
    </div>
  </section>
</template>

<script setup lang="ts">
import type { CombinationStats } from './combinationStats'

defineProps<{ stats: CombinationStats }>()
</script>

<style scoped>
.combination-summary {
  display: flex;
  flex-wrap: wrap;
  gap: 24px;
  padding: 12px 16px;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 12px;
  box-shadow: var(--shadow-sm);
}
.combination-summary__item { display: grid; gap: 4px; min-width: 120px; }
.combination-summary__label { color: var(--text-2); font-size: var(--p-fs-dense); }
.combination-summary__value {
  color: var(--text);
  font-size: var(--p-fs-title);
  font-variant-numeric: tabular-nums;
}
</style>
```

- [ ] **Step 4: 重排组合管理页**

`CombinationDataTab.vue`：

```vue
<template>
  <div class="combination-data-tab" data-testid="combination-upload">
    <CombinationStatBand :stats="stats" />

    <div class="combination-page-toolbar">
      <span class="combination-page-toolbar__hint">组合文件与来源批次目录</span>
      <div class="combination-page-toolbar__actions">
        <el-button type="primary" data-testid="combination-create" @click="openCreate">
          新建普通组合
        </el-button>
        <el-button
          :disabled="ungroupedFiles.length === 0"
          data-testid="combination-existing"
          @click="openExistingAssignment"
        >存量归组（{{ ungroupedFiles.length }}）</el-button>
      </div>
    </div>

    <section class="combination-workspace" data-testid="combination-workspace">
      <CombinationManagePanel ... />
      <CombinationToolbar
        :active-combination="activeCombination"
        :total="total"
        :is-batch-active="isBatchActive"
        @rename="openRename"
        @delete="removeActiveCombination"
        @open-report="openReport"
      />
    </section>

    <section v-if="activeId !== null" class="combination-files-panel" aria-label="组合文件">
      <header v-if="activeCombination?.kind === 'batch'" class="combination-files-panel__header">
        <strong>{{ activeCombination?.name }}</strong>
        <span>{{ total }} 个文件</span>
      </header>
      <CombinationFileGroups ... />
    </section>
    ...
  </div>
</template>
```

删除原先 `v-else` 的 `combination-no-selection` 空态块；未选组合时由右侧详情卡的
`combination-detail-empty` 单点引导（testid 已在 Task 1 迁到该卡）。

脚本追加：

```ts
import CombinationStatBand from './CombinationStatBand.vue'
import { summarizeCombinations } from './combinationStats'

const stats = computed(() => summarizeCombinations(combinations.value, files.value))
```

样式：

```css
.combination-page-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: var(--p-space-3);
  margin: var(--p-space-4) 0;
  padding: var(--p-space-2) var(--p-space-3);
  background: var(--bg-3);
  border: 1px solid var(--border-2);
  border-radius: var(--p-radius-md);
}
.combination-page-toolbar__hint { color: var(--text-2); font-size: var(--p-fs-dense); }
.combination-page-toolbar__actions { display: flex; gap: var(--p-space-2); margin-left: auto; }
.combination-files-panel__header {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--p-space-3);
  padding: var(--p-space-2) var(--p-space-3);
  margin-bottom: var(--p-space-2);
  background: color-mix(in srgb, var(--bg-2) 60%, var(--card));
  border: 1px solid var(--border);
  border-radius: var(--p-radius-md);
}
.combination-files-panel__header strong { color: var(--text); font-size: var(--p-fs-base); font-weight: var(--p-fw-bold); }
.combination-files-panel__header span { color: var(--text-2); font-size: var(--p-fs-dense); }
```

> 卡头只给批次组合（`v-if="activeCombination?.kind === 'batch'"`）：普通组合由组头承担卡头，批次组合保留外层汇总条。

`CombinationToolbar.vue`：

- 删除“新建普通组合”“存量归组”两块（`combination-create`、`combination-existing` 随迁到页级工具条）；
- 删除 `ungroupedCount` prop 与 `create` / `existing` emits；
- 保留重命名、删除、Gage/Buyoff 与批次提示；
- 卡头文件数保留 `data-testid="combination-scope-count"`。

`CombinationManagePanel.vue` 选中态：

```css
.combination-row-select {
  border-left: 3px solid transparent;
  padding-left: var(--p-space-2);
  border-radius: var(--p-radius-sm);
}
.combination-row-select[aria-pressed='true'] {
  border-left-color: var(--brand);
  background: color-mix(in srgb, var(--brand) 8%, transparent);
}
```

`BatchDirectorySection.vue` 只调样式：外层 `background: var(--bg-2)` 改为更轻的
`background: color-mix(in srgb, var(--bg-2) 60%, var(--card))`，卡头字号降为 `var(--p-fs-small)`；
结构与 testid 不动。

- [ ] **Step 5: 跑单测、构建与组合页 e2e**

Run: `cd frontend && npx vitest run test/unit/combinationStats.spec.ts`
Expected: PASS。
Run: `cd frontend && npm run build`
Expected: PASS。
Run: `cd frontend && npx playwright test e2e/data/combination-management.spec.ts e2e/data/combination-final-fixes.spec.ts e2e/data/combination-data.spec.ts e2e/data/combine.spec.ts`
Expected: PASS；若并排/堆叠断言因内边距变化越界，按实测调整卡头高度而非放宽断言。

- [ ] **Step 6: 补统计带 e2e**

`combination-management.spec.ts` 增加：

```ts
test('组合页统计带渲染四指标', async ({ page }) => {
  await loginAs(page, 'admin')
  await page.goto('/data')
  await page.locator('.tabs-nav .tab-btn').filter({ hasText: '组合管理' }).click()
  const summary = page.getByTestId('combination-summary')
  await expect(summary).toBeVisible()
  for (const label of ['组合总数', '批次组合', '组合内文件', '未分组单文件']) {
    await expect(summary).toContainText(label)
  }
  const values = summary.locator('.combination-summary__value')
  await expect(values).toHaveCount(4)
  for (let i = 0; i < 4; i += 1) {
    await expect(values.nth(i), `统计带第 ${i + 1} 格不是数字`).toHaveText(/^\d+$/)
  }
  await expect(page.getByTestId('combination-files')).toHaveCount(0)
})
```

同时保留 `CombinationToolbar.vue` 的 `v-if="activeCombination"` 包裹文件数统计，
否则 `combination-data.spec.ts:122` 的 `combination-scope-count` 计数 0 断言会红。

- [ ] **Step 7: 提交**

```bash
git add frontend/src/pages/data/components/combination/combinationStats.ts frontend/src/pages/data/components/combination/CombinationStatBand.vue frontend/src/pages/data/components/combination/CombinationDataTab.vue frontend/src/pages/data/components/combination/CombinationToolbar.vue frontend/src/pages/data/components/combination/CombinationManagePanel.vue frontend/src/pages/data/components/combination/BatchDirectorySection.vue frontend/test/unit/combinationStats.spec.ts frontend/e2e/data/combination-management.spec.ts
git commit -m "feat(ui): rebuild combination workspace with summary band"
```

---

### Task 7: 双主题与全量收口

**Files:**
- 仅修复前六步暴露的问题；不新增功能。

本 worktree 无 `.venv`；所有 playwright/e2e 命令前置
`PYTHON_BIN="D:/Program Files/Python/Python313/python.exe"`，端口用空闲且 >15001 的值。
后端命令用系统 `python -X utf8`。

- [ ] **Step 1: 跑前端单测与构建**

Run: `cd frontend && npm run test:unit`
Expected: 全绿（含 `fonts.spec.ts` 与 `lineLimit.spec.ts`）。
Run: `cd frontend && npm run build`
Expected: 全绿。

- [ ] **Step 2: 跑 affected e2e**

Run: `cd frontend && npm run test:e2e:affected`
Expected: 改动命中的 admin/data 模块用例全绿；`NO AFFECTED TESTS` 不算通过。

- [ ] **Step 3: 双主题走查**

在 1366×768 与 1920×1080 下分别切 light/night：
- 三页统计带数字与标签可读；
- 审计事件标签四种语义色在两种主题下都能分辨；
- 组合页选中态竖条可见；
- 无横向溢出。

Run（主题可见性回归）：`cd frontend && npx playwright test e2e/theme/night-visibility.spec.ts`
Expected: PASS。

- [ ] **Step 4: 全量门禁**

Run: `node scripts/e2e_pool.mjs --slots=4`
Expected: 全量 e2e 全绿；跑完释放端口。
Run: `python -X utf8 manage.py test test.backend apps`
Expected: 后端全套 OK。本机 `.venv` 缺 `pyvenv.cfg`（2026-11-27 实测），后端命令用系统 `python`；
若 `.venv` 可用则优先用它。

- [ ] **Step 5: 提交收口**

先复核暂存内容，只提交本轮设计涉及的文件，不带上工作区里无关的在途修改：

```bash
git status --short
git add frontend/src/pages/admin frontend/src/pages/data/components/combination frontend/src/api frontend/src/utils frontend/e2e/admin frontend/e2e/data frontend/test/unit apps/accounts/audit_summary_views.py apps/accounts/urls.py apps/datafiles/views/admin_file_stats_views.py apps/datafiles/views/__init__.py apps/datafiles/urls.py test/backend/test_audit_summary_api.py test/backend/test_admin_file_stats_api.py
git diff --cached --stat
git commit -m "chore(ui): polish management pages for both themes"
```



