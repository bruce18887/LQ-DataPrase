# 组合类型重构（批次组合 / 普通组合）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把「批次组合（工厂数据）」与「普通组合（实验室数据）」做成同级的 `DataCombination.kind`，批次组合与物理批次一一对应，组合管理页可安全管理两类组合。

**Architecture:** `DataCombination` 增加 `kind/batch_name`；批次组合由批次导入、`combine`、未关联批次补挂自动维护；批次报表仍按 `file_type='batch' + batch_name` 查询，不改变既有链路。前端把文件列表的双入口合并为一个「组合」弹窗，并新增组合管理列表。

**Tech Stack:** Django 6 + DRF + SQLite、Vue 3 + Element Plus、Vitest、Playwright。

**Spec:** `docs/superpowers/specs/2026-11-25-combination-kind-redesign-design.md`

## Global Constraints

- 所有 `*.py` / `*.ts` / `*.vue` 被跟踪文件不得超过 600 行；新增逻辑必须进新文件或先拆文件。
- 测试分层遵循 `docs/reference/testing-gates.md`：T1 后端契约、T2 前端纯函数、T3 只留接线证明。
- 每批 commit 前跑 `cd frontend && npm run test:e2e:affected`；功能收口跑 `node scripts/e2e_pool.mjs --slots=4` + 后端全套。
- 所有组合/文件操作必须 owner 隔离；批量操作全有或全无，不做部分成功。
- 删除组合只删组合行，成员 `combination=NULL`，绝不删除文件或批次目录。
- 批次报表、导出分组、SFTP 搜索的成员判定继续使用 `file_type='batch' + batch_name`，不读 `kind`。
- 批次导入、ZIP 上传、目录导入、`combine` 不再接受 `combination_id`；批次组合由 `batch_name` 自动维护。
- 前端新增徽标、弹窗、空态、确认框必须同时验证 light/night 两套主题。
- 每条 bash 命令只跑一个 Playwright 档位；跑前确认端口空闲，跑后释放端口。
- 提交信息使用 `feat(data):` / `fix(data):` / `test(data):` / `docs(data):` 前缀。

## File Structure

| 文件 | 责任 |
|---|---|
| `apps/datafiles/models.py` | `kind/batch_name` 字段、条件唯一约束、检查约束、按 kind 归一化名称 |
| `apps/datafiles/migrations/0009_combination_kind_batch_name.py` | 结构变更 + 存量批次补建/改挂 |
| `apps/datafiles/combination_service.py` | 名称归一化、`ensure_batch_combination`、补挂、空组合清理、成员校验 |
| `apps/datafiles/serializers.py` | 组合/文件 DTO 增加 `kind/batch_name/combination_kind` |
| `apps/datafiles/views/combination_views.py` | 组合 CRUD 的 kind 校验、批次补挂、只读字段保护 |
| `apps/datafiles/views/combine_views.py` | 新文件：从 `file_views.py` 外移 `combine/uncombine`，接入批次组合 |
| `apps/datafiles/views/batch_views.py` | 批次目录 DTO 关联字段、删除连带组合、子批次空组合清理 |
| `apps/datafiles/views/import_options.py` | 单文件导入/批次导入/combine 的参数解析拆开 |
| `apps/datafiles/views/_helpers.py` | ZIP 批次自动建组合；接收 `_validated_move_ids` |
| `apps/datafiles/views/file_views.py` | 上传入口接线；移除 combine/uncombine 方法，降到 600 行以下 |
| `apps/datafiles/urls.py` | 新增 `files/combine/`、`files/uncombine/` 路径（URL 不变） |
| `frontend/src/utils/combinationKind.ts` | 类型文案、普通组合过滤等纯函数 |
| `frontend/src/pages/data/components/CombineFilesDialog.vue` | 新统一组合弹窗 |
| `frontend/src/pages/data/composables/useFileCombine.ts` | 文件列表组合弹窗状态与提交 |
| `frontend/src/pages/data/components/combination/CombinationManagePanel.vue` | 组合管理列表 |
| `frontend/src/pages/data/components/combination/CombinationKindBadge.vue` | 类型徽标 |
| `frontend/src/pages/data/components/combination/BatchDirectorySection.vue` | 未关联批次列表 + 补挂入口 |
| `test/backend/test_combination_kinds.py` | 新 T1：kind、成员不变量、CRUD、删除 |
| `test/backend/test_combination_migration.py` | 新 T1：迁移补建/改挂/幂等 |
| `frontend/test/unit/combinationKind.spec.ts` | 新 T2：类型文案/过滤 |
| `frontend/e2e/data/combination-management.spec.ts` | 新 T3：管理页、删除两类组合 |

### Task 1: 模型字段、约束与迁移 0009

**Files:**
- Modify: `apps/datafiles/models.py`
- Modify: `apps/datafiles/combination_service.py`（只改 `normalize_combination_name` 签名）
- Create: `apps/datafiles/migrations/0009_combination_kind_batch_name.py`
- Test: `test/backend/test_combination_kinds.py`
- Test: `test/backend/test_combination_migration.py`

**Interfaces:**
- Produces: `DataCombination.kind`（`batch`/`lab`）、`DataCombination.batch_name`
- Produces: `normalize_combination_name(raw, max_length=40)`
- Produces: `backfill_batch_combinations(apps, schema_editor)`（迁移内函数，供迁移测试导入）

- [ ] **Step 1: 写失败的模型测试**

```python
# test/backend/test_combination_kinds.py
from django.contrib.auth import get_user_model
from django.db import IntegrityError, transaction
from django.test import TestCase

from apps.datafiles.models import DataCombination


class CombinationKindModelTests(TestCase):
    def setUp(self):
        self.owner = get_user_model().objects.create_user('kind_owner', password='x')

    def test_lab_is_default_and_batch_requires_batch_name(self):
        lab = DataCombination.objects.create(owner=self.owner, name='gage')
        self.assertEqual(lab.kind, 'lab')
        self.assertEqual(lab.batch_name, '')
        with self.assertRaises(ValueError):
            DataCombination.objects.create(owner=self.owner, name='FT-01', kind='batch')

    def test_batch_combination_is_unique_per_owner_and_batch_name(self):
        DataCombination.objects.create(
            owner=self.owner, name='FT-01', kind='batch', batch_name='FT-01')
        with self.assertRaises(IntegrityError), transaction.atomic():
            DataCombination.objects.create(
                owner=self.owner, name='FT-01 dup', kind='batch', batch_name='FT-01')

    def test_lab_clears_batch_name_and_batch_allows_255_name(self):
        lab = DataCombination.objects.create(
            owner=self.owner, name='lab2', kind='lab', batch_name='FT-01')
        self.assertEqual(lab.batch_name, '')
        long_name = 'F' * 255
        combo = DataCombination.objects.create(
            owner=self.owner, name=long_name, kind='batch', batch_name=long_name)
        self.assertEqual(len(combo.name), 255)
```

- [ ] **Step 2: 运行测试确认失败**

Run: `python manage.py test test.backend.test_combination_kinds.CombinationKindModelTests -v 2`
Expected: FAIL，`DataCombination` 没有 `kind` 字段或构造参数不被接受。

- [ ] **Step 3: 改服务签名与模型**

```python
# apps/datafiles/combination_service.py
def normalize_combination_name(raw, max_length=40):
    if not isinstance(raw, str):
        raise ValueError('组合名必须是字符串')
    value = raw.strip()
    if not value:
        raise ValueError('组合名不能为空')
    if len(value) > max_length:
        raise ValueError(f'组合名最长 {max_length} 字符')
    if _CONTROL_OR_SEPARATOR.search(value):
        raise ValueError('组合名不能包含 /、\\ 或控制字符')
    return value
```

```python
# apps/datafiles/models.py
class DataCombination(models.Model):
    KIND_CHOICES = [
        ('batch', '批次组合'),
        ('lab', '普通组合'),
    ]

    owner = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name='data_combinations',
    )
    name = models.CharField(max_length=255)
    name_key = models.CharField(max_length=512)
    kind = models.CharField(max_length=10, choices=KIND_CHOICES, default='lab')
    batch_name = models.CharField(max_length=255, blank=True, default='')
    description = models.TextField(blank=True, default='')
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['name']
        constraints = [
            models.UniqueConstraint(
                fields=['owner', 'name_key'],
                name='uniq_combination_owner_name_key',
            ),
            models.UniqueConstraint(
                fields=['owner', 'batch_name'],
                condition=models.Q(kind='batch'),
                name='uniq_batch_combination_owner_batch_name',
            ),
            models.CheckConstraint(
                condition=(
                    models.Q(kind='lab', batch_name='')
                    | (models.Q(kind='batch') & ~models.Q(batch_name=''))
                ),
                name='combination_kind_batch_name_coherent',
            ),
        ]

    def save(self, *args, **kwargs):
        from apps.datafiles.combination_service import normalize_combination_name
        max_length = 255 if self.kind == 'batch' else 40
        self.name = normalize_combination_name(self.name, max_length=max_length)
        self.name_key = self.name.casefold()
        if self.kind == 'batch':
            self.batch_name = (self.batch_name or '').strip()
            if not self.batch_name:
                raise ValueError('批次组合必须指定 batch_name')
        else:
            self.batch_name = ''
        super().save(*args, **kwargs)
```

- [ ] **Step 4: 创建迁移 0009**

```python
# apps/datafiles/migrations/0009_combination_kind_batch_name.py
from django.db import migrations, models


def _unique_name(DataCombination, owner_id, batch_name):
    base = (batch_name or '').strip()[:255] or '批次'
    candidates = [base, f'{base[:250]} (批次)']
    candidates.extend(f'{base[:246]} ({index})' for index in range(2, 1000))
    for candidate in candidates:
        if not DataCombination.objects.filter(
            owner_id=owner_id, name_key=candidate.casefold(),
        ).exists():
            return candidate
    raise RuntimeError('无法生成唯一的批次组合名')


def backfill_batch_combinations(apps, schema_editor):
    DataFile = apps.get_model('datafiles', 'DataFile')
    DataCombination = apps.get_model('datafiles', 'DataCombination')
    groups = (
        DataFile.objects.filter(file_type='batch')
        .exclude(batch_name='')
        .values_list('owner_id', 'batch_name')
        .distinct()
    )
    for owner_id, batch_name in groups.iterator():
        combo = DataCombination.objects.filter(
            owner_id=owner_id, kind='batch', batch_name=batch_name,
        ).first()
        if combo is None:
            name = _unique_name(DataCombination, owner_id, batch_name)
            combo = DataCombination.objects.create(
                owner_id=owner_id,
                kind='batch',
                batch_name=batch_name,
                name=name,
                name_key=name.casefold(),
            )
        DataFile.objects.filter(
            owner_id=owner_id, file_type='batch', batch_name=batch_name,
        ).update(combination_id=combo.pk)


def reverse_backfill(apps, schema_editor):
    DataCombination = apps.get_model('datafiles', 'DataCombination')
    DataCombination.objects.filter(kind='batch').delete()


class Migration(migrations.Migration):

    dependencies = [
        ('datafiles', '0008_datafile_combination_batch_no'),
    ]

    operations = [
        migrations.AddField(
            model_name='datacombination',
            name='kind',
            field=models.CharField(
                choices=[('batch', '批次组合'), ('lab', '普通组合')],
                default='lab',
                max_length=10,
            ),
        ),
        migrations.AddField(
            model_name='datacombination',
            name='batch_name',
            field=models.CharField(blank=True, default='', max_length=255),
        ),
        migrations.AlterField(
            model_name='datacombination',
            name='name',
            field=models.CharField(max_length=255),
        ),
        migrations.AlterField(
            model_name='datacombination',
            name='name_key',
            field=models.CharField(max_length=512),
        ),
        migrations.AddConstraint(
            model_name='datacombination',
            constraint=models.UniqueConstraint(
                condition=models.Q(('kind', 'batch')),
                fields=('owner', 'batch_name'),
                name='uniq_batch_combination_owner_batch_name',
            ),
        ),
        migrations.AddConstraint(
            model_name='datacombination',
            constraint=models.CheckConstraint(
                condition=(
                    models.Q(('batch_name', ''), ('kind', 'lab'))
                    | (models.Q(('kind', 'batch')) & ~models.Q(('batch_name', '')))
                ),
                name='combination_kind_batch_name_coherent',
            ),
        ),
        migrations.RunPython(backfill_batch_combinations, reverse_backfill),
    ]
```

- [ ] **Step 5: 写迁移测试并运行两组测试**

```python
# test/backend/test_combination_migration.py
import importlib

from django.apps import apps as global_apps
from django.contrib.auth import get_user_model
from django.test import TestCase

from apps.datafiles.models import DataCombination, DataFile


class CombinationMigrationTests(TestCase):
    def setUp(self):
        self.owner = get_user_model().objects.create_user('migration_owner', password='x')
        self.lab = DataCombination.objects.create(owner=self.owner, name='gage')

    def _batch_file(self, filename, batch_name, combination=None):
        return DataFile.objects.create(
            owner=self.owner,
            filename=filename,
            file_path=f'data/{self.owner.username}/batch/{batch_name}/{filename}',
            file_size=1,
            format_type='CTA8290D',
            file_type='batch',
            batch_name=batch_name,
            combination=combination,
            status='ready',
        )

    def test_backfill_creates_batch_combo_and_reassigns_lab_members(self):
        batched = self._batch_file('a.csv', 'FT-01', combination=self.lab)
        module = importlib.import_module(
            'apps.datafiles.migrations.0009_combination_kind_batch_name')
        module.backfill_batch_combinations(global_apps, None)

        combo = DataCombination.objects.get(
            owner=self.owner, kind='batch', batch_name='FT-01')
        batched.refresh_from_db()
        self.assertEqual(batched.combination_id, combo.id)
        self.assertTrue(DataCombination.objects.filter(pk=self.lab.id).exists())

        module.backfill_batch_combinations(global_apps, None)
        self.assertEqual(DataCombination.objects.filter(
            owner=self.owner, kind='batch', batch_name='FT-01').count(), 1)

    def test_blank_batch_name_is_left_ungrouped(self):
        orphan = self._batch_file('b.csv', '')
        module = importlib.import_module(
            'apps.datafiles.migrations.0009_combination_kind_batch_name')
        module.backfill_batch_combinations(global_apps, None)
        orphan.refresh_from_db()
        self.assertIsNone(orphan.combination_id)
```

Run:
`python manage.py test test.backend.test_combination_kinds.CombinationKindModelTests test.backend.test_combination_migration -v 2`
Expected: PASS。

- [ ] **Step 6: 提交**

```bash
git add apps/datafiles/models.py apps/datafiles/combination_service.py \
  apps/datafiles/migrations/0009_combination_kind_batch_name.py \
  test/backend/test_combination_kinds.py test/backend/test_combination_migration.py
git commit -m "feat(data): add batch and lab combination kinds"
```

### Task 2: 组合服务（ensure/补挂/清理/成员校验）

**Files:**
- Modify: `apps/datafiles/combination_service.py`
- Test: `test/backend/test_combination_kinds.py`

**Interfaces:**
- Consumes: `DataCombination.kind/batch_name`（Task 1）
- Produces:
  - `normalize_batch_name(raw) -> str`
  - `batch_combination_display_name(owner, batch_name) -> str`
  - `ensure_batch_combination(owner, batch_name) -> DataCombination`
  - `assign_batch_files(combination, files) -> int`
  - `remove_empty_batch_combination(owner, batch_name) -> None`
  - `backfill_batch_combinations(owner=None) -> None`
  - `validate_combination_membership(combination, files) -> list[DataFile]`

- [ ] **Step 1: 写失败的服务测试**

```python
# 追加到 test/backend/test_combination_kinds.py
from apps.datafiles.combination_service import (
    backfill_batch_combinations,
    ensure_batch_combination,
    remove_empty_batch_combination,
    validate_combination_membership,
)
from apps.datafiles.models import DataFile


class CombinationServiceTests(TestCase):
    def setUp(self):
        self.owner = get_user_model().objects.create_user('service_owner', password='x')

    def _file(self, filename, file_type='batch', batch_name='FT-01', **extra):
        return DataFile.objects.create(
            owner=self.owner,
            filename=filename,
            file_path=f'data/{self.owner.username}/{file_type}/{filename}',
            file_size=1,
            format_type='CTA8290D',
            file_type=file_type,
            batch_name=batch_name,
            status='ready',
            **extra,
        )

    def test_ensure_reuses_and_never_steals_lab_name(self):
        lab = DataCombination.objects.create(owner=self.owner, name='FT-01')
        batch = ensure_batch_combination(self.owner, 'FT-01')
        self.assertEqual(batch.kind, 'batch')
        self.assertNotEqual(batch.id, lab.id)
        self.assertNotEqual(batch.name_key, lab.name_key)
        self.assertEqual(ensure_batch_combination(self.owner, 'FT-01').id, batch.id)

    def test_backfill_reassigns_batch_files_and_is_idempotent(self):
        lab = DataCombination.objects.create(owner=self.owner, name='gage')
        batched = self._file('a.csv', combination=lab)
        single = self._file('b.csv', file_type='single', batch_name='')
        backfill_batch_combinations(self.owner)
        batched.refresh_from_db()
        single.refresh_from_db()
        combo = DataCombination.objects.get(
            owner=self.owner, kind='batch', batch_name='FT-01')
        self.assertEqual(batched.combination_id, combo.id)
        self.assertIsNone(single.combination_id)
        backfill_batch_combinations(self.owner)
        self.assertEqual(DataCombination.objects.filter(
            owner=self.owner, kind='batch', batch_name='FT-01').count(), 1)

    def test_remove_empty_batch_combination_only_when_no_rows(self):
        ensure_batch_combination(self.owner, 'FT-02')
        file = self._file('c.csv', batch_name='FT-02')
        remove_empty_batch_combination(self.owner, 'FT-02')
        self.assertTrue(DataCombination.objects.filter(
            owner=self.owner, kind='batch', batch_name='FT-02').exists())
        file.delete()
        remove_empty_batch_combination(self.owner, 'FT-02')
        self.assertFalse(DataCombination.objects.filter(
            owner=self.owner, kind='batch', batch_name='FT-02').exists())

    def test_membership_validation(self):
        batch = ensure_batch_combination(self.owner, 'FT-03')
        batch_file = self._file('d.csv', batch_name='FT-03')
        single = self._file('e.csv', file_type='single', batch_name='')
        self.assertEqual(validate_combination_membership(batch, [batch_file]), [])
        self.assertEqual(validate_combination_membership(batch, [single]), [single])
        lab = DataCombination.objects.create(owner=self.owner, name='lab-1')
        self.assertEqual(validate_combination_membership(lab, [batch_file]), [batch_file])
        self.assertEqual(validate_combination_membership(lab, [single]), [])
```

- [ ] **Step 2: 运行确认失败**

Run: `python manage.py test test.backend.test_combination_kinds.CombinationServiceTests -v 2`
Expected: FAIL，`ImportError` / `AttributeError`。

- [ ] **Step 3: 实现服务函数**

```python
# 追加到 apps/datafiles/combination_service.py
import re

from django.contrib.auth import get_user_model
from django.db import IntegrityError

from apps.datafiles.models import DataCombination, DataFile

_BATCH_NAME_INVALID = re.compile(r'[\/\\\x00-\x1f\x7f]')


def normalize_batch_name(raw):
    if not isinstance(raw, str):
        raise ValueError('批次名必须是字符串')
    value = raw.strip()
    if not value:
        raise ValueError('批次名不能为空')
    if len(value) > 255:
        raise ValueError('批次名最长 255 字符')
    if _BATCH_NAME_INVALID.search(value):
        raise ValueError('批次名不能包含 /、\\ 或控制字符')
    return value


def batch_combination_display_name(owner, batch_name):
    base = normalize_batch_name(batch_name)[:255]
    candidates = [base, f'{base[:250]} (批次)']
    candidates.extend(f'{base[:246]} ({index})' for index in range(2, 1000))
    for candidate in candidates:
        if not DataCombination.objects.filter(
            owner=owner, name_key=candidate.casefold(),
        ).exists():
            return candidate
    raise ValueError('无法生成唯一的批次组合名')


def ensure_batch_combination(owner, batch_name):
    name = normalize_batch_name(batch_name)
    existing = DataCombination.objects.filter(
        owner=owner, kind='batch', batch_name=name,
    ).first()
    if existing is not None:
        return existing
    for _attempt in range(5):
        try:
            return DataCombination.objects.create(
                owner=owner,
                kind='batch',
                batch_name=name,
                name=batch_combination_display_name(owner, name),
            )
        except IntegrityError:
            existing = DataCombination.objects.filter(
                owner=owner, kind='batch', batch_name=name,
            ).first()
            if existing is not None:
                return existing
    raise IntegrityError('无法创建批次组合')


def assign_batch_files(combination, files):
    ids = [file.pk for file in files]
    if ids:
        DataFile.objects.filter(pk__in=ids).update(combination=combination)
    return len(ids)


def remove_empty_batch_combination(owner, batch_name):
    if not DataFile.objects.filter(
        owner=owner, file_type='batch', batch_name=batch_name,
    ).exists():
        DataCombination.objects.filter(
            owner=owner, kind='batch', batch_name=batch_name,
        ).delete()


def backfill_batch_combinations(owner=None):
    queryset = DataFile.objects.filter(file_type='batch').exclude(batch_name='')
    if owner is not None:
        queryset = queryset.filter(owner=owner)
    User = get_user_model()
    groups = queryset.values_list('owner_id', 'batch_name').distinct()
    for owner_id, batch_name in groups.iterator():
        combo = ensure_batch_combination(User.objects.get(pk=owner_id), batch_name)
        DataFile.objects.filter(
            owner_id=owner_id, file_type='batch', batch_name=batch_name,
        ).update(combination=combo)


def validate_combination_membership(combination, files):
    if combination.kind == 'batch':
        return [
            file for file in files
            if file.file_type != 'batch' or file.batch_name != combination.batch_name
        ]
    return [file for file in files if file.file_type != 'single']
```

- [ ] **Step 4: 运行测试**

Run: `python manage.py test test.backend.test_combination_kinds -v 2`
Expected: PASS（模型 + 服务两组）。

- [ ] **Step 5: 提交**

```bash
git add apps/datafiles/combination_service.py test/backend/test_combination_kinds.py
git commit -m "feat(data): add batch combination service helpers"
```

### Task 3: 组合 DTO 与 CRUD（kind 感知、批次补挂）

**Files:**
- Modify: `apps/datafiles/serializers.py`
- Modify: `apps/datafiles/views/combination_views.py`
- Test: `test/backend/test_combination_kinds.py`

**Interfaces:**
- Consumes: `normalize_batch_name`、`DataCombination.kind/batch_name`（Task 1-2）
- Produces: `GET/POST/PATCH/DELETE /api/v1/combinations/` 返回 `kind/batch_name`
- Produces: 文件 DTO 的 `combination_kind`

- [ ] **Step 1: 写失败的 CRUD 测试**

```python
# 追加到 test/backend/test_combination_kinds.py
import os
import shutil

from rest_framework.test import APITestCase

from apps.datafiles.views._helpers import _user_upload_dir


class CombinationCrudKindTests(APITestCase):
    def setUp(self):
        self.owner = get_user_model().objects.create_user('crud_owner', password='x')
        self.client.force_authenticate(self.owner)

    def _batch_dir(self, name):
        path = os.path.join(_user_upload_dir(self.owner, 'batch'), name)
        os.makedirs(path, exist_ok=True)
        self.addCleanup(shutil.rmtree, path, ignore_errors=True)
        return path

    def _batch_file(self, name, batch_name):
        return DataFile.objects.create(
            owner=self.owner,
            filename=name,
            file_path=f'data/{self.owner.username}/batch/{batch_name}/{name}',
            file_size=1,
            format_type='CTA8290D',
            file_type='batch',
            batch_name=batch_name,
            status='ready',
        )

    def test_create_batch_combination_links_existing_files(self):
        self._batch_dir('FT-01')
        row = self._batch_file('a.csv', 'FT-01')
        resp = self.client.post(
            '/api/v1/combinations/',
            {'kind': 'batch', 'batch_name': 'FT-01'},
            format='json',
        )
        self.assertEqual(resp.status_code, 201, resp.data)
        self.assertEqual(resp.data['kind'], 'batch')
        self.assertEqual(resp.data['batch_name'], 'FT-01')
        row.refresh_from_db()
        self.assertEqual(row.combination_id, resp.data['id'])

    def test_batch_create_requires_dir_and_is_unique(self):
        missing = self.client.post(
            '/api/v1/combinations/',
            {'kind': 'batch', 'batch_name': 'NOPE'},
            format='json',
        )
        self.assertEqual(missing.status_code, 404)
        self.assertEqual(missing.data['code'], 'batch_not_found')

        self._batch_dir('FT-02')
        first = self.client.post(
            '/api/v1/combinations/',
            {'kind': 'batch', 'batch_name': 'FT-02'},
            format='json',
        )
        self.assertEqual(first.status_code, 201, first.data)
        second = self.client.post(
            '/api/v1/combinations/',
            {'kind': 'batch', 'batch_name': 'FT-02'},
            format='json',
        )
        self.assertEqual(second.status_code, 400)
        self.assertEqual(second.data['code'], 'duplicate_batch_combination')

    def test_lab_rejects_batch_name_and_kind_is_immutable(self):
        lab = self.client.post(
            '/api/v1/combinations/',
            {'name': 'gage', 'kind': 'lab', 'batch_name': 'FT-03'},
            format='json',
        )
        self.assertEqual(lab.status_code, 400)
        self.assertEqual(lab.data['code'], 'validation_error')

        self._batch_dir('FT-03')
        created = self.client.post(
            '/api/v1/combinations/',
            {'kind': 'batch', 'batch_name': 'FT-03'},
            format='json',
        )
        combo_id = created.data['id']
        changed_kind = self.client.patch(
            f'/api/v1/combinations/{combo_id}/', {'kind': 'lab'}, format='json')
        self.assertEqual(changed_kind.status_code, 400)
        self.assertEqual(changed_kind.data['code'], 'validation_error')
        changed_batch = self.client.patch(
            f'/api/v1/combinations/{combo_id}/',
            {'batch_name': 'FT-04'},
            format='json',
        )
        self.assertEqual(changed_batch.status_code, 400)
        renamed = self.client.patch(
            f'/api/v1/combinations/{combo_id}/', {'name': 'FT-03 批次'}, format='json')
        self.assertEqual(renamed.status_code, 200, renamed.data)

    def test_delete_combo_keeps_files_and_directory(self):
        dir_path = self._batch_dir('FT-04')
        combo = DataCombination.objects.create(
            owner=self.owner, name='FT-04', kind='batch', batch_name='FT-04')
        row = self._batch_file('b.csv', 'FT-04')
        row.combination = combo
        row.save(update_fields=['combination'])

        resp = self.client.delete(f'/api/v1/combinations/{combo.id}/')
        self.assertEqual(resp.status_code, 204)
        row.refresh_from_db()
        self.assertIsNone(row.combination_id)
        self.assertTrue(os.path.isdir(dir_path))
        listed = self.client.get('/api/v1/combinations/')
        self.assertEqual(listed.status_code, 200)
```

- [ ] **Step 2: 运行确认失败**

Run: `python manage.py test test.backend.test_combination_kinds.CombinationCrudKindTests -v 2`
Expected: FAIL，`kind` 字段未返回 / `batch_not_found` 未实现。

- [ ] **Step 3: 扩展序列化器**

```python
# apps/datafiles/serializers.py
class DataCombinationSerializer(serializers.ModelSerializer):
    file_count = serializers.IntegerField(read_only=True)
    batched_file_count = serializers.IntegerField(read_only=True)
    unbatched_file_count = serializers.IntegerField(read_only=True)

    class Meta:
        model = DataCombination
        fields = [
            'id', 'name', 'kind', 'batch_name', 'description',
            'file_count', 'batched_file_count', 'unbatched_file_count',
            'created_at', 'updated_at',
        ]
        read_only_fields = ['id', 'created_at', 'updated_at']

    def validate_name(self, value):
        kind = (
            self.instance.kind if self.instance is not None
            else self.initial_data.get('kind', 'lab')
        )
        max_length = 255 if kind == 'batch' else 40
        try:
            return normalize_combination_name(value, max_length=max_length)
        except ValueError as exc:
            raise serializers.ValidationError(str(exc)) from exc
```

在两个文件序列化器中各加：

```python
combination_kind = serializers.CharField(
    source='combination.kind', read_only=True)
```

并把 `combination_kind` 加进各自的 `fields` 列表（紧跟 `combination_name`）。

- [ ] **Step 4: 实现 kind 感知 CRUD 与批次补挂**

```python
# apps/datafiles/views/combination_views.py
import os

from apps.datafiles.combination_service import (
    normalize_batch_name,
    normalize_batch_no,
)
from apps.datafiles.models import DataCombination, DataFile
from apps.datafiles.views._helpers import _safe_batch_dir, _user_upload_dir


class DataCombinationViewSet(ModelViewSet):
    serializer_class = DataCombinationSerializer
    permission_classes = [IsAuthenticated]
    pagination_class = None

    def get_queryset(self):
        return DataCombination.objects.filter(owner=self.request.user).annotate(
            file_count=Count('files'),
            batched_file_count=Count('files', filter=~Q(files__batch_no='')),
            unbatched_file_count=Count('files', filter=Q(files__batch_no='')),
        ).order_by('name')

    def _name_taken(self, name, exclude_pk=None):
        queryset = DataCombination.objects.filter(
            owner=self.request.user, name_key=name.strip().casefold(),
        )
        if exclude_pk is not None:
            queryset = queryset.exclude(pk=exclude_pk)
        return queryset.exists()

    def create(self, request, *args, **kwargs):
        kind = request.data.get('kind', 'lab')
        if kind not in ('batch', 'lab'):
            return error_response('validation_error', 'kind 必须是 batch 或 lab')
        if kind == 'lab':
            return self._create_lab(request)
        return self._create_batch(request)

    def _create_lab(self, request):
        if request.data.get('batch_name'):
            return error_response('validation_error', '普通组合不能指定 batch_name')
        name = request.data.get('name', '')
        if not isinstance(name, str) or not name.strip():
            return error_response('combination_name_required', '组合名必填')
        if self._name_taken(name):
            return error_response('duplicate_combination', '组合名已存在')
        serializer = self.get_serializer(
            data={**request.data, 'kind': 'lab', 'batch_name': ''})
        serializer.is_valid(raise_exception=True)
        try:
            with transaction.atomic():
                combination = serializer.save(owner=request.user)
        except IntegrityError:
            return error_response('duplicate_combination', '组合名已存在')
        return Response(
            self.get_serializer(combination).data, status=status.HTTP_201_CREATED)

    def _create_batch(self, request):
        raw_batch_name = request.data.get('batch_name')
        if not isinstance(raw_batch_name, str) or not raw_batch_name.strip():
            return error_response('validation_error', 'batch_name 必填')
        try:
            batch_name = normalize_batch_name(raw_batch_name)
        except ValueError as exc:
            return error_response('validation_error', str(exc))
        batch_dir = _safe_batch_dir(
            _user_upload_dir(request.user, 'batch'), batch_name)
        if batch_dir is None or not os.path.isdir(batch_dir):
            return error_response('batch_not_found', '批次目录不存在', 404)
        if DataCombination.objects.filter(
            owner=request.user, kind='batch', batch_name=batch_name,
        ).exists():
            return error_response('duplicate_batch_combination', '该批次已有批次组合')

        name = request.data.get('name') or batch_name
        if not isinstance(name, str) or not name.strip():
            return error_response('combination_name_required', '组合名必填')
        if self._name_taken(name):
            return error_response('duplicate_combination', '组合名已存在')
        serializer = self.get_serializer(data={
            'name': name,
            'kind': 'batch',
            'batch_name': batch_name,
            'description': request.data.get('description', ''),
        })
        serializer.is_valid(raise_exception=True)
        try:
            with transaction.atomic():
                combination = serializer.save(owner=request.user)
                DataFile.objects.filter(
                    owner=request.user, file_type='batch', batch_name=batch_name,
                ).update(combination=combination)
        except IntegrityError:
            return error_response('duplicate_combination', '组合名已存在')
        return Response(
            self.get_serializer(combination).data, status=status.HTTP_201_CREATED)

    def update(self, request, *args, **kwargs):
        instance = self.get_object()
        for field in ('kind', 'batch_name'):
            if field in request.data and request.data.get(field) != getattr(instance, field):
                return error_response('validation_error', f'{field} 只读')
        name = request.data.get('name', instance.name)
        if not isinstance(name, str) or not name.strip():
            return error_response('combination_name_required', '组合名必填')
        if self._name_taken(name, exclude_pk=instance.pk):
            return error_response('duplicate_combination', '组合名已存在')
        try:
            with transaction.atomic():
                return super().update(request, *args, **kwargs)
        except IntegrityError:
            return error_response('duplicate_combination', '组合名已存在')
```

- [ ] **Step 5: 运行测试**

Run: `python manage.py test test.backend.test_combination_kinds -v 2`
Expected: PASS。

- [ ] **Step 6: 提交**

```bash
git add apps/datafiles/serializers.py apps/datafiles/views/combination_views.py \
  test/backend/test_combination_kinds.py
git commit -m "feat(data): make combination API kind aware"
```

### Task 4: `assign_combination` 成员不变量

**Files:**
- Modify: `apps/datafiles/views/combination_views.py`
- Test: `test/backend/test_combination_kinds.py`

**Interfaces:**
- Consumes: `DataCombination.kind`（Task 1）
- Produces: 批次组合/批次文件在 `assign_combination` 返回 400 `combination_kind_mismatch`

- [ ] **Step 1: 写失败测试**

```python
# 追加到 test/backend/test_combination_kinds.py
class AssignCombinationKindTests(APITestCase):
    def setUp(self):
        self.owner = get_user_model().objects.create_user('assign_owner', password='x')
        self.client.force_authenticate(self.owner)
        self.lab = DataCombination.objects.create(owner=self.owner, name='gage')
        self.batch = DataCombination.objects.create(
            owner=self.owner, name='FT-01', kind='batch', batch_name='FT-01')

    def _file(self, name, file_type, batch_name='', combination=None):
        return DataFile.objects.create(
            owner=self.owner,
            filename=name,
            file_path=f'data/{self.owner.username}/{file_type}/{name}',
            file_size=1,
            format_type='CTA8290D',
            file_type=file_type,
            batch_name=batch_name,
            combination=combination,
            status='ready',
        )

    def _assign(self, file_id, combination_id):
        return self.client.post('/api/v1/files/assign_combination/', {
            'file_ids': [file_id], 'combination_id': combination_id,
        }, format='json')

    def test_assign_rejects_batch_combination_and_batch_files(self):
        single = self._file('s.csv', 'single')
        batch_file = self._file('b.csv', 'batch', 'FT-01')
        resp = self._assign(single.id, self.batch.id)
        self.assertEqual(resp.status_code, 400)
        self.assertEqual(resp.data['code'], 'combination_kind_mismatch')
        resp = self._assign(batch_file.id, self.lab.id)
        self.assertEqual(resp.status_code, 400)
        self.assertEqual(resp.data['code'], 'combination_kind_mismatch')
        ok = self._assign(single.id, self.lab.id)
        self.assertEqual(ok.status_code, 200, ok.data)
        single.refresh_from_db()
        self.assertEqual(single.combination_id, self.lab.id)

    def test_unassign_batch_file_is_rejected(self):
        batch_file = self._file('c.csv', 'batch', 'FT-01')
        resp = self._assign(batch_file.id, None)
        self.assertEqual(resp.status_code, 400)
        self.assertEqual(resp.data['code'], 'combination_kind_mismatch')
```

- [ ] **Step 2: 运行确认失败**

Run: `python manage.py test test.backend.test_combination_kinds.AssignCombinationKindTests -v 2`
Expected: FAIL，批次组合仍可被归组。

- [ ] **Step 3: 加校验**

在 `AssignCombinationView.post` 解析出 `combination` 后加：

```python
if combination is not None and combination.kind != 'lab':
    return error_response(
        'combination_kind_mismatch', '批次文件请使用批次组合', 400)
```

在事务内取到 `rows` 后、构造 `updates` 前加：

```python
if any(row.file_type != 'single' for row in rows):
    return error_response(
        'combination_kind_mismatch', '普通组合只能包含单文件', 400)
```

- [ ] **Step 4: 运行测试**

Run: `python manage.py test test.backend.test_combination_kinds -v 2`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git add apps/datafiles/views/combination_views.py test/backend/test_combination_kinds.py
git commit -m "fix(data): enforce combination membership kinds"
```

### Task 5: 外移 `combine/uncombine` 并接入批次组合

**Files:**
- Create: `apps/datafiles/views/combine_views.py`
- Modify: `apps/datafiles/views/_helpers.py`（接收 `_validated_move_ids`）
- Modify: `apps/datafiles/views/file_views.py`（删除两个 action 与私有函数）
- Modify: `apps/datafiles/views/import_options.py`（`parse_combine_options` 拒绝 `combination_id`）
- Modify: `apps/datafiles/urls.py`
- Test: `apps/datafiles/tests.py`

**Interfaces:**
- Consumes: `ensure_batch_combination`、`remove_empty_batch_combination`（Task 2）
- Produces: `CombineFilesView` / `UncombineFilesView`，URL 仍为 `/api/v1/files/combine/`、`/api/v1/files/uncombine/`
- Produces: `parse_combine_options(request) -> (updates, error)`，只返回 `batch_no`

- [ ] **Step 1: 写失败测试**

在 `apps/datafiles/tests.py` 顶部确认导入 `DataCombination`，并在 `CombineFilesTests` 追加：

```python
def test_combine_creates_batch_combination_and_rejects_combination_id(self):
    f1 = self._make_single('kind_x.csv')
    f2 = self._make_single('kind_y.csv')
    rejected = self.client.post('/api/v1/files/combine/', {
        'ids': [f1.id, f2.id],
        'batch_name': 'LOT-K',
        'combination_id': 1,
    }, format='json')
    self.assertEqual(rejected.status_code, 400)
    self.assertEqual(rejected.data['code'], 'batch_combination_automatic')

    resp = self._post([f1.id, f2.id], 'LOT-K')
    self.assertEqual(resp.status_code, 200, resp.data)
    combo = DataCombination.objects.get(
        owner=self.user, kind='batch', batch_name='LOT-K')
    for row in (f1, f2):
        row.refresh_from_db()
        self.assertEqual(row.combination_id, combo.id)

def test_uncombine_clears_combination_and_deletes_empty_combo(self):
    f1 = self._make_single('kind_u1.csv')
    f2 = self._make_single('kind_u2.csv')
    self.assertEqual(self._post([f1.id, f2.id], 'LOT-U').status_code, 200)

    resp = self.client.post(
        '/api/v1/files/uncombine/', {'ids': [f1.id, f2.id]}, format='json')
    self.assertEqual(resp.status_code, 200, resp.data)
    for row in (f1, f2):
        row.refresh_from_db()
        self.assertEqual(row.file_type, 'single')
        self.assertIsNone(row.combination_id)
    self.assertFalse(DataCombination.objects.filter(
        owner=self.user, kind='batch', batch_name='LOT-U').exists())
```

- [ ] **Step 2: 运行确认失败**

Run: `python manage.py test apps.datafiles.tests.CombineFilesTests -v 2`
Expected: FAIL，`combination_id` 仍被接受 / 批次组合不存在。

- [ ] **Step 3: 建新视图文件**

```python
# apps/datafiles/views/combine_views.py
import logging
import os
import re
import shutil

from django.db import transaction
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.common.errors import error_response
from apps.datafiles.combination_service import (
    ensure_batch_combination,
    remove_empty_batch_combination,
)
from apps.datafiles.models import DataFile
from apps.datafiles.serializers import DataFileSerializer
from apps.datafiles.services import evict_parse_cache_for_paths
from apps.datafiles.utils import store_file_path

from ._helpers import (
    _plan_file_moves,
    _remove_empty_dirs_up_to,
    _user_upload_dir,
    _validated_move_ids,
)
from .import_options import parse_combine_options

logger = logging.getLogger(__name__)


class CombineFilesView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        ids = _validated_move_ids(request.data.get('ids'))
        batch_name = (request.data.get('batch_name') or '').strip()
        if ids is None:
            return error_response(
                'file_ids_required', 'ids must be a non-empty list of integers')
        if not batch_name:
            return error_response('param_required', 'batch_name is required')
        if re.search(r'[<>:"/\\|?*]', batch_name):
            return error_response('invalid_name_chars', 'batch_name 包含非法字符')
        metadata_updates, options_error = parse_combine_options(request)
        if options_error is not None:
            return options_error

        queryset = DataFile.objects.filter(
            owner=request.user, id__in=ids, file_type='single',
        )
        if queryset.count() != len(ids):
            return error_response(
                'file_not_found_or_not_single',
                '部分文件不存在、不属于当前用户或不是单文件（仅支持组合单文件）',
                404,
            )

        batch_base = _user_upload_dir(request.user, 'batch')
        batch_dir = os.path.join(batch_base, batch_name)
        os.makedirs(batch_dir, exist_ok=True)
        plans = _plan_file_moves(queryset.order_by('id'), batch_dir, 'combine')
        if not plans:
            return Response({
                'combined': 0, 'batch_name': batch_name, 'files': [],
            })

        try:
            combination = ensure_batch_combination(request.user, batch_name)
        except ValueError as exc:
            return error_response('validation_error', str(exc))

        updated = []
        with transaction.atomic():
            for datafile, _src, target, new_filename, _src_dir in plans:
                datafile.filename = new_filename
                datafile.file_path = store_file_path(target)
                datafile.file_type = 'batch'
                datafile.batch_name = batch_name
                datafile.sub_batch = ''
                datafile.combination = combination
                for field, value in metadata_updates.items():
                    setattr(datafile, field, value)
                datafile.save(update_fields=[
                    'filename', 'file_path', 'file_type', 'batch_name',
                    'sub_batch', 'combination', *metadata_updates, 'updated_at',
                ])
                updated.append(datafile)

        for datafile, src, target, _name, _src_dir in plans:
            try:
                shutil.move(src, target)
            except OSError:
                logger.warning(
                    'combine: file move failed after DB commit, df id=%s src=%s target=%s',
                    datafile.pk, src, target, exc_info=True,
                )

        if updated:
            evict_parse_cache_for_paths(
                [p for _df, src, target, _name, _dir in plans for p in (src, target)])

        return Response({
            'combined': len(updated),
            'batch_name': batch_name,
            'files': DataFileSerializer(updated, many=True).data,
        })


class UncombineFilesView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        ids = _validated_move_ids(request.data.get('ids'))
        if ids is None:
            return error_response(
                'file_ids_required', 'ids must be a non-empty list of integers')

        queryset = DataFile.objects.filter(
            owner=request.user, id__in=ids, file_type='batch',
        )
        if queryset.count() != len(ids):
            return error_response(
                'file_not_found_or_not_batch',
                '部分文件不存在、不属于当前用户或不是批次文件（仅支持批次文件）',
                404,
            )

        batch_names = set(queryset.values_list('batch_name', flat=True))
        single_dir = _user_upload_dir(request.user, 'single')
        batch_base = _user_upload_dir(request.user, 'batch')
        plans = _plan_file_moves(queryset.order_by('id'), single_dir, 'uncombine')
        if not plans:
            return Response({'moved': 0, 'files': []})

        moved = []
        with transaction.atomic():
            for datafile, _src, target, new_filename, _src_dir in plans:
                datafile.filename = new_filename
                datafile.file_path = store_file_path(target)
                datafile.file_type = 'single'
                datafile.batch_name = ''
                datafile.sub_batch = ''
                datafile.combination = None
                datafile.save(update_fields=[
                    'filename', 'file_path', 'file_type', 'batch_name',
                    'sub_batch', 'combination', 'updated_at',
                ])
                moved.append(datafile)
            for batch_name in batch_names:
                remove_empty_batch_combination(request.user, batch_name)

        for datafile, src, target, _name, src_dirname in plans:
            try:
                shutil.move(src, target)
                _remove_empty_dirs_up_to(src_dirname, batch_base)
            except OSError:
                logger.warning(
                    'uncombine: file move failed after DB commit, df id=%s src=%s target=%s',
                    datafile.pk, src, target, exc_info=True,
                )

        if moved:
            evict_parse_cache_for_paths(
                [p for _df, src, target, _name, _dir in plans for p in (src, target)])

        return Response({
            'moved': len(moved),
            'files': DataFileSerializer(moved, many=True).data,
        })
```

- [ ] **Step 4: 移动私有函数、挂路由、清理旧文件**

1. 把 `file_views.py:66-73` 的 `_validated_move_ids` 原样移到 `_helpers.py`。
2. 从 `file_views.py` 删除 `combine` / `uncombine` 两个 `@action` 方法（约 298-467 行）与不再使用的 `parse_combine_options`、`_plan_file_moves`、`_remove_empty_dirs_up_to` 导入。
3. `urls.py` 在 `include(router.urls)` 之前加：

```python
from apps.datafiles.views.combine_views import CombineFilesView, UncombineFilesView

path('files/combine/', CombineFilesView.as_view(), name='file-combine'),
path('files/uncombine/', UncombineFilesView.as_view(), name='file-uncombine'),
```

4. `import_options.py` 的 `parse_combine_options` 改成：

```python
def parse_combine_options(request):
    if request.data.get('combination_id') not in (None, ''):
        return None, error_response(
            'batch_combination_automatic', '批次组合由批次自动维护')
    updates = {}
    if 'batch_no' in request.data:
        try:
            updates['batch_no'] = normalize_batch_no(request.data.get('batch_no'))
        except ValueError as exc:
            return None, error_response('validation_error', str(exc))
    return updates, None
```

- [ ] **Step 5: 跑测试与行数检查**

Run:
`python manage.py test apps.datafiles.tests.CombineFilesTests -v 2`
`wc -l apps/datafiles/views/file_views.py apps/datafiles/views/_helpers.py apps/datafiles/views/combine_views.py`
Expected: 测试 PASS；三个文件都 < 600 行。

- [ ] **Step 6: 提交**

```bash
git add apps/datafiles/views/combine_views.py apps/datafiles/views/_helpers.py \
  apps/datafiles/views/file_views.py apps/datafiles/views/import_options.py \
  apps/datafiles/urls.py apps/datafiles/tests.py
git commit -m "refactor(data): move combine views and auto link batch combinations"
```

### Task 6: 导入链路（ZIP / 目录 / SFTP / 单文件）

**Files:**
- Modify: `apps/datafiles/views/import_options.py`
- Modify: `apps/datafiles/views/file_views.py`
- Modify: `apps/datafiles/views/_helpers.py`
- Modify: `apps/datafiles/views/batch_views.py`
- Modify: `apps/datafiles/tests_import_tx.py`（删除 `_register_zip_batch` 的 `combination=` 实参）
- Test: `test/backend/test_combination_import.py`

**Interfaces:**
- Consumes: `ensure_batch_combination`（Task 2）
- Produces: `parse_import_options(request, allow_combination=True)`
- Produces: 单文件上传只允许普通组合；ZIP/目录/SFTP 导入自动建批次组合并拒绝 `combination_id`

- [ ] **Step 1: 更新/新增失败测试**

在 `test/backend/test_combination_import.py` 中：

1. 所有 ZIP 的 `_upload` 调用删除 `combination_id=`；原 `test_zip_uses_parser_lot_id_and_does_not_use_zip_name` 结尾改为：

```python
combo = DataCombination.objects.get(
    owner=self.owner, kind='batch', batch_name='LOT-NAME')
self.assertEqual(row.combination_id, combo.id)
```

2. 追加：

```python
def test_zip_upload_rejects_combination_id(self):
    resp = self._upload(
        'LOT-X.zip', zip_bytes({'a.csv': MIN_CSV}),
        combination_id=str(self.combo.id),
    )
    self.assertEqual(resp.status_code, 400)
    self.assertEqual(resp.data['code'], 'batch_combination_automatic')

def test_zip_upload_auto_creates_batch_combination(self):
    resp = self._upload('LOT-Z.zip', zip_bytes({'a.csv': MIN_CSV}))
    self.assertEqual(resp.status_code, 201, resp.data)
    combo = DataCombination.objects.get(
        owner=self.owner, kind='batch', batch_name='LOT-Z')
    row = DataFile.objects.get(filename='a.csv')
    self.assertEqual(row.combination_id, combo.id)

def test_single_upload_rejects_batch_combination(self):
    os.makedirs(os.path.join(
        _user_upload_dir(self.owner, 'batch'), 'FT-01'), exist_ok=True)
    batch = DataCombination.objects.create(
        owner=self.owner, name='FT-01', kind='batch', batch_name='FT-01')
    resp = self._upload('a.csv', MIN_CSV, combination_id=str(batch.id))
    self.assertEqual(resp.status_code, 400)
    self.assertEqual(resp.data['code'], 'combination_kind_mismatch')

def test_batch_dir_import_auto_creates_combination_and_is_idempotent(self):
    self._write_batch_csv('FT-DIR', 'a.csv')
    rejected = self.client.post('/api/v1/batch-dirs/import/', {
        'dir_name': 'FT-DIR', 'combination_id': str(self.combo.id),
    }, format='json')
    self.assertEqual(rejected.status_code, 400)
    self.assertEqual(rejected.data['code'], 'batch_combination_automatic')

    for _attempt in range(2):
        resp = self.client.post(
            '/api/v1/batch-dirs/import/', {'dir_name': 'FT-DIR'}, format='json')
        self.assertEqual(resp.status_code, 201, resp.data)

    combo = DataCombination.objects.get(
        owner=self.owner, kind='batch', batch_name='FT-DIR')
    row = DataFile.objects.get(filename='a.csv', batch_name='FT-DIR')
    self.assertEqual(row.combination_id, combo.id)
    self.assertEqual(DataCombination.objects.filter(
        owner=self.owner, kind='batch', batch_name='FT-DIR').count(), 1)
```

- [ ] **Step 2: 运行确认失败**

Run: `python manage.py test test.backend.test_combination_import -v 2`
Expected: FAIL，ZIP 仍接收 `combination_id` / 批次组合未建立。

- [ ] **Step 3: 拆分导入参数**

```python
# apps/datafiles/views/import_options.py
def parse_import_options(request, allow_combination=True):
    raw_combination_id = request.data.get('combination_id')
    if not allow_combination and raw_combination_id not in (None, ''):
        return None, None, None, error_response(
            'batch_combination_automatic', '批次导入不接受 combination_id')

    combination, error = resolve_owned_combination(request, raw_combination_id)
    if error is not None:
        return None, None, None, error
    if combination is not None and combination.kind != 'lab':
        return None, None, None, error_response(
            'combination_kind_mismatch', '单文件上传只能使用普通组合')

    raw_tags = request.data.get('tags')
    if raw_tags is None or raw_tags == '':
        manual_tags = []
    else:
        if isinstance(raw_tags, str):
            try:
                raw_tags = json.loads(raw_tags)
            except (TypeError, ValueError):
                return None, None, None, error_response(
                    'validation_error', 'tags 必须是 JSON 数组')
        try:
            manual_tags = normalize_tags(raw_tags)
        except serializers.ValidationError:
            return None, None, None, error_response(
                'validation_error', 'tags 必须是 JSON 数组')

    try:
        batch_no = normalize_batch_no(request.data.get('batch_no'))
    except ValueError as exc:
        return None, None, None, error_response('validation_error', str(exc))
    return combination, batch_no, manual_tags, None
```

`parse_combine_options` 已在 Task 5 改为拒绝 `combination_id`。

- [ ] **Step 4: 上传入口按 ZIP 分流**

```python
# apps/datafiles/views/file_views.py, FileUploadView.post
has_zip = any(
    os.path.splitext(os.path.basename(item.name or ''))[1].lower() == '.zip'
    for item in files
)
combination, batch_no, manual_tags, options_error = parse_import_options(
    request, allow_combination=not has_zip)
if options_error is not None:
    return options_error
```

ZIP 分支改为：

```python
zip_created, zip_error = _register_zip_batch(
    request.user, uploaded_file, base_name,
    batch_no_override=batch_no, tags=manual_tags, failed_paths=failed_paths,
)
```

- [ ] **Step 5: ZIP 与目录导入自动建组合**

```python
# apps/datafiles/views/_helpers.py
from apps.datafiles.combination_service import (
    ensure_batch_combination,
    resolve_batch_no,
)

def _register_zip_batch(user, zip_file, filename,
                        batch_no_override='', tags=None, failed_paths=None):
    batch_name = _zip_base_name(filename)
    dest_dir = os.path.join(_user_upload_dir(user, 'batch'), batch_name)
    with import_owner_lock(user), import_path_lock(user, dest_dir):
        return _register_zip_batch_locked(
            user, zip_file, filename, batch_no_override, tags, failed_paths,
        )

def _register_zip_batch_locked(user, zip_file, filename,
                               batch_no_override='', tags=None, failed_paths=None):
    batch_name = _zip_base_name(filename)
    dest_dir = os.path.join(_user_upload_dir(user, 'batch'), batch_name)
    dir_existed = os.path.isdir(dest_dir)
    os.makedirs(dest_dir, exist_ok=True)

    try:
        extracted = _safe_extract_zip(zip_file, dest_dir)
    except zipfile.BadZipFile:
        return [], f'压缩包 {filename} 已损坏，无法解压'

    csv_paths = [p for p in extracted if _is_data_csv(os.path.basename(p))]
    if not csv_paths:
        if not dir_existed:
            shutil.rmtree(dest_dir, ignore_errors=True)
        return [], f'压缩包 {filename} 内未找到 CSV 数据文件'

    from .import_coordinator import import_or_refresh_file
    batch_base = _user_upload_dir(user, 'batch')
    combination = ensure_batch_combination(user, batch_name)
    created = []
    failed_paths = [] if failed_paths is None else failed_paths
    for fp in csv_paths:
        _, sub_batch = _batch_ctx(fp, batch_base)
        try:
            row = import_or_refresh_file(
                user, fp, 'batch', batch_name, sub_batch,
                parsed=parse_file_meta(fp), combination=combination,
                batch_no_override=batch_no_override, tags=tags,
            )
            if row is None:
                failed_paths.append(fp)
            elif getattr(row, '_import_created', False):
                created.append(row)
        except Exception:
            logger.warning(
                '_register_zip_batch: failed to register %s', fp, exc_info=True)
            failed_paths.append(fp)
    return created, None
```

```python
# apps/datafiles/views/batch_views.py, BatchDirImportView.post
combination, batch_no, manual_tags, options_error = parse_import_options(
    request, allow_combination=False)
if options_error is not None:
    return options_error

batch_base = _user_upload_dir(request.user, 'batch')
dir_path = _safe_batch_dir(batch_base, dir_name)
if dir_path is None:
    return error_response('invalid_name_chars', 'dir_name 包含非法字符')
if not os.path.isdir(dir_path):
    return error_response(
        'batch_dir_not_found', f'目录 "{dir_name}" 不存在', 404)
try:
    combination = ensure_batch_combination(request.user, dir_name)
except ValueError as exc:
    return error_response('validation_error', str(exc))

created = []
failed_paths = []
with import_owner_lock(request.user), import_path_lock(request.user, dir_path):
    for root, _dirs, files in os.walk(dir_path):
        for f in files:
            if not _is_data_csv(f):
                continue
            fp = os.path.join(root, f)
            rel_path = os.path.relpath(root, dir_path)
            sub_batch = rel_path if rel_path != '.' else ''
            try:
                df = import_or_refresh_file(
                    request.user, fp, 'batch', dir_name, sub_batch,
                    parsed=parse_file_meta(fp), combination=combination,
                    batch_no_override=batch_no, tags=manual_tags,
                )
                if df is None:
                    failed_paths.append(fp)
                elif getattr(df, '_import_created', False):
                    created.append(df)
            except Exception:
                logger.warning(
                    'BatchDirImportView: failed to register %s', fp,
                    exc_info=True,
                )
                failed_paths.append(fp)

if failed_paths:
    return error_response(
        'batch_import_incomplete', '部分文件注册失败', 409,
        failed_paths=failed_paths,
    )
return Response(
    DataFileSerializer(created, many=True).data,
    status=status.HTTP_201_CREATED,
)
```

`BatchDirImportView` 取到 `dir_name` 后统一 `.strip()`，并让目录校验、文件注册和 `ensure_batch_combination` 使用同一个值；`_zip_base_name` 也保持同一口径，避免组合的 `batch_name` 与文件行差一个空格。

SFTP `_batch_download_parse`、SFTP 目录下载和修复中心孤儿导入都直接走 `register_import_row`，三处都必须 `ensure_batch_combination` 并传 `combination`。

同时把 `apps/datafiles/tests_import_tx.py` 里所有 `_register_zip_batch` 调用的 `combination=` 实参删除；需要断言组合时改为查询自动建立的批次组合。

- [ ] **Step 6: 跑测试**

Run: `python manage.py test test.backend.test_combination_import apps.datafiles.tests_import_tx -v 2`
Expected: PASS。

- [ ] **Step 7: 提交**

```bash
git add apps/datafiles/views/import_options.py apps/datafiles/views/file_views.py \
  apps/datafiles/views/_helpers.py apps/datafiles/views/batch_views.py \
  apps/datafiles/tests_import_tx.py test/backend/test_combination_import.py
git commit -m "feat(data): auto link batch combinations on import"
```

### Task 7: 批次目录 DTO、删除连带组合、子批次清理

**Files:**
- Modify: `apps/datafiles/views/batch_views.py`
- Modify: `apps/datafiles/combination_service.py`（`remove_empty_batch_combination` 返回 bool）
- Test: `test/backend/test_combination_kinds.py`

**Interfaces:**
- Consumes: `DataCombination.kind/batch_name`
- Produces: `/api/v1/batch-dirs/` 每行含 `combination_id/combination_name/combination_kind`
- Produces: 删批次目录/删子批次响应含 `deleted_combination`

- [ ] **Step 1: 写失败测试**

```python
# 追加到 test/backend/test_combination_kinds.py
import tempfile

from django.test import override_settings


class BatchDirectoryKindTests(APITestCase):
    def setUp(self):
        self.media = tempfile.mkdtemp(prefix='batch-kind-')
        self.addCleanup(shutil.rmtree, self.media, ignore_errors=True)
        override = override_settings(MEDIA_ROOT=self.media)
        override.enable()
        self.addCleanup(override.disable)
        self.owner = get_user_model().objects.create_user('batch_kind_owner', password='x')
        self.client.force_authenticate(self.owner)

    def _batch_dir(self, name, sub_batch=''):
        path = os.path.join(_user_upload_dir(self.owner, 'batch'), name, sub_batch)
        os.makedirs(path, exist_ok=True)
        return path

    def _batch_file(self, batch_name, filename='a.csv', sub_batch=''):
        path = self._batch_dir(batch_name, sub_batch)
        full_path = os.path.join(path, filename)
        with open(full_path, 'wb') as handle:
            handle.write(b'a,b\n1,2\n')
        return DataFile.objects.create(
            owner=self.owner,
            filename=filename,
            file_path=full_path,
            file_size=8,
            format_type='CTA8290D',
            file_type='batch',
            batch_name=batch_name,
            sub_batch=sub_batch,
            status='ready',
        )

    def _combo(self, batch_name):
        return DataCombination.objects.create(
            owner=self.owner, name=batch_name, kind='batch', batch_name=batch_name)

    def test_list_includes_batch_combination_fields(self):
        combo = self._combo('FT-01')
        row_file = self._batch_file('FT-01')
        row_file.combination = combo
        row_file.save(update_fields=['combination'])
        resp = self.client.get('/api/v1/batch-dirs/')
        self.assertEqual(resp.status_code, 200)
        row = next(item for item in resp.data if item['name'] == 'FT-01')
        self.assertEqual(row['combination_id'], combo.id)
        self.assertEqual(row['combination_name'], 'FT-01')
        self.assertEqual(row['combination_kind'], 'batch')
        self.assertEqual(row['files'][0]['combination_kind'], 'batch')

    def test_unassociated_batch_has_null_combination(self):
        self._batch_file('FT-02')
        resp = self.client.get('/api/v1/batch-dirs/')
        row = next(item for item in resp.data if item['name'] == 'FT-02')
        self.assertIsNone(row['combination_id'])
        self.assertIsNone(row['combination_kind'])

    def test_delete_batch_dir_deletes_combination(self):
        combo = self._combo('FT-03')
        self._batch_file('FT-03')
        dir_path = os.path.join(_user_upload_dir(self.owner, 'batch'), 'FT-03')
        resp = self.client.delete('/api/v1/batch-dirs/FT-03/')
        self.assertEqual(resp.status_code, 200, resp.data)
        self.assertTrue(resp.data['deleted_combination'])
        self.assertFalse(DataCombination.objects.filter(pk=combo.id).exists())
        self.assertFalse(DataFile.objects.filter(batch_name='FT-03').exists())
        self.assertFalse(os.path.isdir(dir_path))

    def test_sub_batch_delete_removes_empty_combination(self):
        combo = self._combo('FT-04')
        self._batch_file('FT-04', sub_batch='sub')
        resp = self.client.delete('/api/v1/batch-dirs/FT-04/sub/sub/')
        self.assertEqual(resp.status_code, 200, resp.data)
        self.assertTrue(resp.data['deleted_combination'])
        self.assertFalse(DataCombination.objects.filter(pk=combo.id).exists())
```

- [ ] **Step 2: 运行确认失败**

Run: `python manage.py test test.backend.test_combination_kinds.BatchDirectoryKindTests -v 2`
Expected: FAIL，响应没有组合字段 / 组合未删除。

- [ ] **Step 3: 实现 DTO 与删除联动**

`combination_service.py` 改为：

```python
def remove_empty_batch_combination(owner, batch_name):
    if DataFile.objects.filter(
        owner=owner, file_type='batch', batch_name=batch_name,
    ).exists():
        return False
    deleted, _ = DataCombination.objects.filter(
        owner=owner, kind='batch', batch_name=batch_name,
    ).delete()
    return bool(deleted)
```

`batch_views.py`：

```python
from apps.datafiles.combination_service import (
    ensure_batch_combination,
    remove_empty_batch_combination,
)
from apps.datafiles.models import DataCombination, DataFile

# BatchDirListView.get 内
batch_combos = {
    combo.batch_name: combo
    for combo in DataCombination.objects.filter(
        owner=request.user, kind='batch')
}
# 文件 values 增加 'combination__kind'
# 文件行增加：
'combination_kind': df['combination__kind'],
# 结果行增加：
combo = batch_combos.get(dir_name)
'combination_id': combo.id if combo else None,
'combination_name': combo.name if combo else '',
'combination_kind': 'batch' if combo else None,
```

`BatchDirDeleteView.delete` 在行删除的同一个事务里删组合：

```python
combination = DataCombination.objects.filter(
    owner=request.user, kind='batch', batch_name=dir_name).first()
with transaction.atomic():
    deleted_count, _ = rows.delete()
    if combination is not None:
        combination.delete()

shutil.rmtree(dir_path, ignore_errors=True)
evict_parse_cache_for_paths(touched_paths)

return Response({
    'status': 'ok',
    'deleted_files': deleted_count,
    'dir_name': dir_name,
    'deleted_combination': combination is not None,
})
```

`SubBatchDeleteView.delete`：

```python
with transaction.atomic():
    deleted_count, _ = rows.delete()
    deleted_combination = remove_empty_batch_combination(request.user, batch_name)

shutil.rmtree(sub_batch_dir, ignore_errors=True)
evict_parse_cache_for_paths(touched_paths)

return Response({
    'status': 'ok',
    'deleted_files': deleted_count,
    'batch_name': batch_name,
    'sub_batch_name': sub_batch_name,
    'deleted_combination': deleted_combination,
})
```

- [ ] **Step 4: 跑测试**

Run: `python manage.py test test.backend.test_combination_kinds -v 2`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git add apps/datafiles/views/batch_views.py apps/datafiles/combination_service.py \
  test/backend/test_combination_kinds.py
git commit -m "feat(data): expose batch combinations on batch directories"
```

### Task 8: 前端类型、API 与纯函数（T2）

**Files:**
- Modify: `frontend/src/types/index.ts`
- Modify: `frontend/src/api/datafiles.ts`
- Modify: `frontend/src/api/combinations.ts`
- Modify: `frontend/src/components/common/fileSelectModel.ts`
- Create: `frontend/src/utils/combinationKind.ts`
- Test: `frontend/test/unit/combinationKind.spec.ts`
- Test: `frontend/test/unit/fileSelectModel.spec.ts`

**Interfaces:**
- Produces: `CombinationKind`、`COMBINATION_KIND_LABELS`、`filterLabCombinations`、`isBatchCombination`、`combinationKindLabel`
- Produces: `DataCombination.kind/batch_name`、`DataFile.combination_kind`、`BatchDirInfo` 关联字段

- [ ] **Step 1: 写失败的 T2 测试**

```ts
// frontend/test/unit/combinationKind.spec.ts
import { describe, expect, it } from 'vitest'
import {
  COMBINATION_KIND_LABELS,
  combinationKindLabel,
  filterLabCombinations,
  isBatchCombination,
} from '../../src/utils/combinationKind'

describe('combinationKind', () => {
  it('两类组合有明确文案', () => {
    expect(COMBINATION_KIND_LABELS.lab).toBe('普通组合')
    expect(COMBINATION_KIND_LABELS.batch).toBe('批次组合')
  })

  it('只筛出普通组合', () => {
    const rows = [{ id: 1, kind: 'lab' }, { id: 2, kind: 'batch' }]
    expect(filterLabCombinations(rows).map((row) => row.id)).toEqual([1])
  })

  it('识别批次组合', () => {
    expect(isBatchCombination({ kind: 'batch' })).toBe(true)
    expect(isBatchCombination({ kind: 'lab' })).toBe(false)
    expect(isBatchCombination(null)).toBe(false)
  })

  it('未知类型回退为普通组合', () => {
    expect(combinationKindLabel('batch')).toBe('批次组合')
    expect(combinationKindLabel(undefined)).toBe('普通组合')
  })
})
```

- [ ] **Step 2: 运行确认失败**

Run: `cd frontend && npx vitest run test/unit/combinationKind.spec.ts`
Expected: FAIL，模块不存在。

- [ ] **Step 3: 实现纯函数与类型**

文件下拉富信息行同步显示类型：

```ts
// frontend/src/components/common/fileSelectModel.ts
import { combinationKindLabel } from '../../utils/combinationKind'

export function metaText(f: DataFile): string {
  const combinationText = f.combination_name
    ? `${combinationKindLabel(f.combination_kind)} · ${f.combination_name}`
    : ''
  return [
    f.program_name,
    combinationText,
    f.format_type,
    f.batch_no,
    `${f.row_count ?? 0} 行`,
    f.file_size ? formatSize(f.file_size) : '',
    f.created_at ? formatTime(f.created_at) : '',
  ]
    .filter(Boolean)
    .join(' · ')
}
```

```ts
// 追加到 frontend/test/unit/fileSelectModel.spec.ts
it('组合富信息带类型前缀', () => {
  expect(metaText({ combination_name: 'gage', combination_kind: 'lab' } as DataFile))
    .toContain('普通组合 · gage')
  expect(metaText({ combination_name: 'FT-01', combination_kind: 'batch' } as DataFile))
    .toContain('批次组合 · FT-01')
})
```

```ts
// frontend/src/utils/combinationKind.ts
export type CombinationKind = 'batch' | 'lab'

export const COMBINATION_KIND_LABELS: Record<CombinationKind, string> = {
  lab: '普通组合',
  batch: '批次组合',
}

export function combinationKindLabel(kind?: string | null): string {
  return kind === 'batch'
    ? COMBINATION_KIND_LABELS.batch
    : COMBINATION_KIND_LABELS.lab
}

export function filterLabCombinations<T extends { kind?: string }>(
  items: T[],
): T[] {
  return items.filter((item) => item.kind !== 'batch')
}

export function isBatchCombination(
  combination?: { kind?: string } | null,
): boolean {
  return combination?.kind === 'batch'
}
```

```ts
// frontend/src/types/index.ts
export interface DataCombination {
  id: number
  name: string
  kind: 'batch' | 'lab'
  batch_name: string
  description: string
  file_count: number
  batched_file_count: number
  unbatched_file_count: number
  created_at: string
  updated_at: string
}

// DataFile 增加
combination_kind?: 'batch' | 'lab' | null
```

```ts
// frontend/src/api/datafiles.ts
export interface BatchDirInfo {
  name: string
  path: string
  file_count: number
  total_size: number
  registered: boolean
  files: DataFile[]
  files_truncated?: number
  preview_files?: Array<{ name: string; size: number }>
  combination_id: number | null
  combination_name: string
  combination_kind: 'batch' | 'lab' | null
}

export interface FileOption {
  id: number
  filename: string
  file_type: string
  batch_name: string
  sub_batch: string
  format_type: string
  program_name: string
  product_code: string
  row_count: number | null
  col_count: number | null
  file_size: number
  source_mtime: string | null
  created_at: string
  status: string
  combination_id: number | null
  combination_name: string | null
  batch_no: string
  /** 旧测试夹具可以省略；API 新响应会返回 */
  combination_kind?: 'batch' | 'lab' | null
}

export interface CombineFilesOptions {
  batchNo?: string
}

combineFiles(ids: number[], batchName: string, options: CombineFilesOptions = {}) {
  return api.post('/files/combine/', {
    ids,
    batch_name: batchName,
    ...(options.batchNo ? { batch_no: options.batchNo } : {}),
  })
}

importBatchDir(dirName: string, options: { batchNo?: string } = {}) {
  return api.post('/batch-dirs/import/', {
    dir_name: dirName,
    ...(options.batchNo ? { batch_no: options.batchNo } : {}),
  }, { timeout: 120_000 })
}
```

```ts
// frontend/src/api/combinations.ts
export interface CombinationInput {
  name: string
  description?: string
  kind?: 'batch' | 'lab'
  batch_name?: string
}
```

- [ ] **Step 4: 跑 T2**

Run: `cd frontend && npx vitest run test/unit/combinationKind.spec.ts test/unit/fileSelectModel.spec.ts`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git add frontend/src/types/index.ts frontend/src/api/datafiles.ts \
  frontend/src/api/combinations.ts frontend/src/utils/combinationKind.ts \
  frontend/src/components/common/fileSelectModel.ts \
  frontend/test/unit/combinationKind.spec.ts frontend/test/unit/fileSelectModel.spec.ts
git commit -m "feat(data-ui): add combination kind types and helpers"
```

### Task 9: 统一「组合」弹窗与文件列表接线

**Files:**
- Create: `frontend/src/pages/data/components/CombineFilesDialog.vue`
- Create: `frontend/src/pages/data/composables/useFileCombine.ts`
- Modify: `frontend/src/pages/data/components/FileListToolbar.vue`
- Modify: `frontend/src/pages/data/components/FileListTab.vue`
- Delete: `frontend/src/pages/data/components/CombineBatchDialog.vue`

**Interfaces:**
- Consumes: `filterLabCombinations`（Task 8）、`combinationsApi`、`datafilesApi`
- Produces: 单一「组合」入口；普通组合走 `assign_combination`，批次组合走 `combine`

- [ ] **Step 1: 建统一弹窗**

```vue
<!-- frontend/src/pages/data/components/CombineFilesDialog.vue -->
<template>
  <el-dialog
    :model-value="visible"
    title="组合文件"
    width="520px"
    :close-on-click-modal="false"
    @update:model-value="emit('update:visible', $event)"
    @closed="reset"
  >
    <el-alert
      :title="`共选中 ${selectedCount} 个文件`"
      type="info"
      :closable="false"
      style="margin-bottom: 14px"
    />
    <el-radio-group v-model="kind">
      <el-radio value="lab" data-testid="combine-kind-lab">普通组合（实验室数据）</el-radio>
      <el-radio value="batch" data-testid="combine-kind-batch">批次组合（工厂数据）</el-radio>
    </el-radio-group>

    <template v-if="kind === 'lab'">
      <el-select-v2
        v-model="labCombinationId"
        :options="labOptions"
        filterable
        clearable
        placeholder="选择已有普通组合"
        data-testid="combine-lab-combination"
        style="width: 100%; margin-top: 12px"
      />
      <el-input
        v-model="labNewName"
        maxlength="40"
        placeholder="或新建普通组合名（可选）"
        data-testid="combine-lab-new-name"
        style="margin-top: 10px"
      />
      <p class="combine-hint">普通组合不会移动文件；批次号可选。</p>
    </template>

    <template v-else>
      <el-radio-group v-model="batchMode" style="margin-top: 12px">
        <el-radio value="new">新建批次</el-radio>
        <el-radio value="existing" :disabled="batchOptions.length === 0">追加到已有批次</el-radio>
      </el-radio-group>
      <el-input
        v-if="batchMode === 'new'"
        v-model="newBatchName"
        placeholder="请输入新批次名称"
        data-testid="combine-new-name"
        style="margin-top: 10px"
      />
      <el-select-v2
        v-else
        v-model="existingBatchName"
        :options="batchSelectOptions"
        filterable
        placeholder="选择目标批次"
        data-testid="combine-existing-select"
        style="width: 100%; margin-top: 10px"
      />
      <p class="combine-hint">批次组合会把文件移动到批次目录，并进入批次报表。</p>
      <p v-if="batchMode === 'new' && selectedCount < 2" class="combine-warning">
        新建批次需勾选至少 2 个文件。
      </p>
    </template>

    <el-input
      v-model="batchNo"
      maxlength="40"
      placeholder="批次号（可选）"
      data-testid="combine-batch-no"
      style="margin-top: 12px"
    />
    <template #footer>
      <el-button @click="emit('update:visible', false)">取消</el-button>
      <el-button type="primary" :disabled="!valid" data-testid="combine-submit" @click="submit">
        确定组合
      </el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { DataCombination } from '../../../types'

const props = defineProps<{
  visible: boolean
  selectedCount: number
  labCombinations: DataCombination[]
  batchOptions: string[]
}>()

const emit = defineEmits<{
  'update:visible': [value: boolean]
  submit: [payload:
    | { kind: 'lab'; combinationId: number | null; newName?: string; batchNo?: string }
    | { kind: 'batch'; batchName: string; batchNo?: string }]
}>()

const kind = ref<'lab' | 'batch'>('lab')
const labCombinationId = ref<number | null>(null)
const labNewName = ref('')
const batchMode = ref<'new' | 'existing'>('new')
const newBatchName = ref('')
const existingBatchName = ref('')
const batchNo = ref('')

const labOptions = computed(() => props.labCombinations.map((combo) => ({
  value: combo.id,
  label: combo.name,
})))
const batchSelectOptions = computed(() =>
  props.batchOptions.map((name) => ({ value: name, label: name })),
)
const valid = computed(() => {
  if (kind.value === 'lab') {
    return props.selectedCount > 0
      && (labCombinationId.value != null || labNewName.value.trim().length > 0)
  }
  if (batchMode.value === 'new') {
    return newBatchName.value.trim().length > 0 && props.selectedCount >= 2
  }
  return !!existingBatchName.value
})

function reset() {
  kind.value = 'lab'
  labCombinationId.value = null
  labNewName.value = ''
  batchMode.value = 'new'
  newBatchName.value = ''
  existingBatchName.value = ''
  batchNo.value = ''
}

function submit() {
  if (!valid.value) return
  const value = batchNo.value.trim()
  if (kind.value === 'lab') {
    emit('submit', {
      kind: 'lab',
      combinationId: labCombinationId.value,
      ...(labNewName.value.trim() ? { newName: labNewName.value.trim() } : {}),
      ...(value ? { batchNo: value } : {}),
    })
    return
  }
  emit('submit', {
    kind: 'batch',
    batchName: batchMode.value === 'new'
      ? newBatchName.value.trim()
      : existingBatchName.value,
    ...(value ? { batchNo: value } : {}),
  })
}
</script>

<style scoped>
.combine-hint,
.combine-warning {
  margin: 10px 0 0;
  font-size: var(--p-fs-dense);
  color: var(--text-2);
}

.combine-warning {
  color: var(--warn);
}
</style>
```

- [ ] **Step 2: 建组合提交 composable**

```ts
// frontend/src/pages/data/composables/useFileCombine.ts
import { ref, type Ref } from 'vue'
import { ElMessage } from 'element-plus'
import { combinationsApi } from '../../../api/combinations'
import { datafilesApi } from '../../../api/datafiles'

export type CombineSubmitPayload =
  | { kind: 'lab'; combinationId: number | null; newName?: string; batchNo?: string }
  | { kind: 'batch'; batchName: string; batchNo?: string }

interface UseFileCombineOptions {
  selectedIds: Ref<number[]>
  onDone: () => void | Promise<void>
  onOpenCombination: (id: number) => void
}

export function useFileCombine({
  selectedIds,
  onDone,
  onOpenCombination,
}: UseFileCombineOptions) {
  const visible = ref(false)
  const batchNames = ref<string[]>([])

  async function open() {
    if (selectedIds.value.length === 0) {
      ElMessage.warning('请先勾选要组合的文件')
      return
    }
    try {
      const { data } = await datafilesApi.listBatchDirs()
      const dirs = Array.isArray(data) ? data : []
      batchNames.value = dirs.filter((dir) => dir.registered).map((dir) => dir.name)
    } catch {
      batchNames.value = []
    }
    visible.value = true
  }

  async function submit(payload: CombineSubmitPayload) {
    try {
      if (payload.kind === 'lab') {
        let combinationId = payload.combinationId
        if (combinationId == null && payload.newName) {
          const { data } = await combinationsApi.create({
            name: payload.newName,
            kind: 'lab',
          })
          combinationId = data.id
        }
        if (combinationId == null) return
        await datafilesApi.assignCombination({
          fileIds: [...selectedIds.value],
          combinationId,
          ...(payload.batchNo ? { batchNo: payload.batchNo } : {}),
        })
        ElMessage.success(`已将 ${selectedIds.value.length} 个文件加入普通组合`)
        visible.value = false
        await onDone()
        return
      }

      const { data } = await datafilesApi.combineFiles(
        [...selectedIds.value],
        payload.batchName,
        payload.batchNo ? { batchNo: payload.batchNo } : {},
      )
      ElMessage.success(`已组合 ${data.combined} 个文件为批次「${data.batch_name}」`)
      visible.value = false
      await onDone()
      const combinationId = data.files?.[0]?.combination_id ?? null
      if (combinationId != null) onOpenCombination(combinationId)
    } catch {
      // 错误 toast 由 axios 拦截器统一处理；失败时保留弹窗供修正。
    }
  }

  return { visible, batchNames, open, submit }
}
```

- [ ] **Step 3: 工具栏收敛为单一「组合」按钮**

`FileListToolbar.vue`：

- 删除「加入组合」按钮整块（`assign-click`）。
- 把「组合为批次」按钮改为：

```vue
<el-button
  type="primary"
  plain
  :disabled="selectedCount < 1"
  :title="selectedCount < 1 ? '请先勾选文件' : '组合为普通组合或批次组合'"
  data-testid="file-combine"
  @click="emit('combine-click')"
>
  <el-icon><Collection /></el-icon>
  组合
</el-button>
```

- 从 `defineEmits` 删除 `'assign-click': []`，从图标导入删除 `Plus`。

- [ ] **Step 4: 文件列表接线**

`FileListTab.vue`：

- 模板删除 `@assign-click="openImportDialog"`。
- `FileUploadArea` 的 `:combinations="combinations"` 改为 `:combinations="labCombinations"`。
- 删除 `ImportOptionsDialog` 整块。
- `CombineBatchDialog` 整块换成：

```vue
<CombineFilesDialog
  v-model:visible="combine.visible"
  :selected-count="selectedIds.length"
  :lab-combinations="labCombinations"
  :batch-options="combine.batchNames"
  @submit="combine.submit"
/>
```

- 脚本导入改为：

```ts
import { filterLabCombinations } from '../../../utils/combinationKind'
import CombineFilesDialog from './CombineFilesDialog.vue'
import { useFileCombine } from '../composables/useFileCombine'
```

- 删除 `CombineBatchDialog`、`ImportOptionsDialog` 导入。
- 删除 `showCombineDialog`、`combineBatchNames`、`onCombine`、`onCombineSubmit` 整段。
- 组合选择 composable 只解构仍然需要的字段：

```ts
const {
  combinations,
  combinationFilter,
  loadCombinations,
  onCombinationFilterChange,
} = useCombinationSelection({
  selectedIds,
  onFilterChange: () => {
    currentPage.value = 1
    loadFiles()
  },
  onAssigned: loadFiles,
})
```

- 增加：

```ts
const labCombinations = computed(() =>
  filterLabCombinations(combinations.value),
)

const combine = useFileCombine({
  selectedIds,
  onDone: async () => {
    tableRef.value?.clearSelection()
    selectedIds.value = []
    await loadFiles()
    filesStore.notifyFilesChanged()
  },
  onOpenCombination: (id) => emit('open-combination', id),
})
```

- [ ] **Step 5: 删除旧弹窗并验证**

```bash
cd frontend && npx vitest run test/unit/combinationKind.spec.ts
cd frontend && npm run build
wc -l src/pages/data/components/FileListTab.vue
```

Expected: vitest PASS；build 通过；`FileListTab.vue` < 600 行。

- [ ] **Step 6: 提交**

```bash
git add frontend/src/pages/data/components/CombineFilesDialog.vue \
  frontend/src/pages/data/composables/useFileCombine.ts \
  frontend/src/pages/data/components/FileListToolbar.vue \
  frontend/src/pages/data/components/FileListTab.vue
git rm frontend/src/pages/data/components/CombineBatchDialog.vue
git commit -m "feat(data-ui): unify file combination into one typed dialog"
```

### Task 10: 组合管理列表、类型徽标与批次组合只读约束

**Files:**
- Create: `frontend/src/pages/data/components/combination/CombinationKindBadge.vue`
- Create: `frontend/src/pages/data/components/combination/CombinationManagePanel.vue`
- Modify: `frontend/src/pages/data/components/combination/CombinationDataTab.vue`
- Modify: `frontend/src/pages/data/components/combination/CombinationToolbar.vue`
- Modify: `frontend/src/pages/data/components/combination/CombinationFileGroups.vue`
- Modify: `frontend/src/pages/data/DataManagement.vue`

**Interfaces:**
- Consumes: `filterLabCombinations`、`combinationKindLabel`、`isBatchCombination`（Task 8）
- Produces: 管理页同时列出两类组合；批次组合隐藏单文件上传/归组与「解除组合」

- [ ] **Step 1: 建类型徽标**

```vue
<!-- frontend/src/pages/data/components/combination/CombinationKindBadge.vue -->
<template>
  <span
    class="combination-kind-badge"
    :class="`is-${kind}`"
    data-testid="combination-kind-badge"
  >{{ label }}</span>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import {
  COMBINATION_KIND_LABELS,
  type CombinationKind,
} from '../../../../utils/combinationKind'

const props = defineProps<{ kind: CombinationKind }>()
const label = computed(() => COMBINATION_KIND_LABELS[props.kind])
</script>

<style scoped>
.combination-kind-badge {
  display: inline-flex;
  align-items: center;
  padding: 1px 8px;
  border: 1px solid var(--border-2);
  border-radius: var(--p-radius-sm);
  font-size: var(--p-fs-dense);
  font-weight: var(--p-fw-semibold);
  color: var(--text-2);
  background: var(--bg-2);
  white-space: nowrap;
}

.combination-kind-badge.is-batch {
  color: var(--brand);
  border-color: var(--brand);
}

.combination-kind-badge.is-lab {
  color: var(--text-2);
}
</style>
```

- [ ] **Step 2: 建组合管理列表**

```vue
<!-- frontend/src/pages/data/components/combination/CombinationManagePanel.vue -->
<template>
  <section class="combination-manage-panel" data-testid="combination-manage-panel">
    <header class="combination-manage-header">
      <div>
        <h3>组合列表</h3>
        <p>批次组合对应工厂批次；普通组合用于实验室数据。</p>
      </div>
      <span class="combination-manage-count">{{ combinations.length }} 个组合</span>
    </header>
    <el-table
      :data="combinations"
      size="small"
      row-key="id"
      highlight-current-row
      data-testid="combination-manage-table"
      @current-change="onCurrentChange"
    >
      <el-table-column label="名称" min-width="200">
        <template #default="{ row }">
          <div class="combination-name-cell">
            <CombinationKindBadge :kind="row.kind" />
            <strong>{{ row.name }}</strong>
          </div>
        </template>
      </el-table-column>
      <el-table-column label="批次目录" min-width="160">
        <template #default="{ row }">
          {{ row.kind === 'batch' ? row.batch_name : '—' }}
        </template>
      </el-table-column>
      <el-table-column label="文件数" width="90" prop="file_count" />
      <el-table-column label="操作" width="110">
        <template #default="{ row }">
          <el-button
            link
            type="primary"
            :data-testid="`combination-row-select-${row.id}`"
            @click="emit('select', row.id)"
          >查看</el-button>
        </template>
      </el-table-column>
    </el-table>
  </section>
</template>

<script setup lang="ts">
import type { DataCombination } from '../../../../types'
import CombinationKindBadge from './CombinationKindBadge.vue'

defineProps<{
  combinations: DataCombination[]
  activeId: number | null
}>()

const emit = defineEmits<{
  select: [id: number]
}>()

function onCurrentChange(row: DataCombination | null) {
  if (row) emit('select', row.id)
}
</script>

<style scoped>
.combination-manage-panel {
  margin-bottom: var(--p-space-4);
  padding: var(--p-space-3) var(--p-space-4);
  border: 1px solid var(--border-2);
  border-radius: var(--p-radius-lg);
  background: var(--bg-2);
}

.combination-manage-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--p-space-3);
  margin-bottom: var(--p-space-2);
}

.combination-manage-header h3 {
  margin: 0;
  font-size: var(--p-fs-small);
  color: var(--text);
}

.combination-manage-header p,
.combination-manage-count {
  margin: 4px 0 0;
  font-size: var(--p-fs-dense);
  color: var(--text-2);
}

.combination-name-cell {
  display: flex;
  align-items: center;
  gap: var(--p-space-2);
  min-width: 0;
}
</style>
```

- [ ] **Step 3: 工具栏显示类型、只新建普通组合**

`CombinationToolbar.vue`：

```ts
import { combinationKindLabel } from '../../../../utils/combinationKind'

const options = computed(() => props.combinations.map((combination) => ({
  label: `${combinationKindLabel(combination.kind)} · ${combination.name}`,
  value: combination.id,
})))
```

「新建组合」按钮文案改为「新建普通组合」。

- [ ] **Step 4: 组合页接入管理列表与批次只读约束**

`CombinationDataTab.vue`：

1. 头部改为「组合管理」，副标题改为「批次组合对应工厂批次；普通组合用于实验室数据。」
2. 在 `CombinationToolbar` 上方加：

```vue
<CombinationManagePanel
  :combinations="combinations"
  :active-id="activeId"
  @select="activeId = $event"
/>
```

3. 脚本增加：

```ts
import { filterLabCombinations, isBatchCombination } from '../../../../utils/combinationKind'
import CombinationManagePanel from './CombinationManagePanel.vue'

const labCombinations = computed(() =>
  filterLabCombinations(combinations.value),
)
const isBatchActive = computed(() =>
  isBatchCombination(activeCombination.value),
)
```

4. 「存量文件归组」与 `FileUploadArea` 外层加 `v-if="!isBatchActive"`，并加批次提示：

```vue
<el-alert
  v-if="isBatchActive"
  type="info"
  :closable="false"
  title="批次组合的文件由批次导入 / 组合为批次组合维护，不能在组合页单文件上传或归组。"
/>
```

5. `FileUploadArea` 的 `:combinations` 改为 `:combinations="labCombinations"`。
6. `ExistingAssignmentDialog` 的 `:combinations` 改为 `:combinations="labCombinations"`。
7. `CombinationFileGroups` 增加 `:show-remove-button="!isBatchActive"`。
8. `unassignFile` 开头加：

```ts
if (isBatchActive.value) return
```

9. 删除确认文案按类型区分：

```ts
const message = isBatchCombination(current)
  ? `确定删除批次组合“${current.name}”吗？批次文件会保留在批次目录中，不再属于任何组合。`
  : `确定删除组合“${current.name}”吗？文件会保留并转为未分组文件。`
```

把 `ElMessageBox.confirm` 的第一个参数从原来的模板串换成 `message`。

10. `BatchDirectorySection` 删除 `:combinations="combinations"`，并加 `ref="batchDirectoryRef"`。
11. 脚本增加：

```ts
const batchDirectoryRef = ref<InstanceType<typeof BatchDirectorySection> | null>(null)
```

删除组合成功后、`loadAll()` 之后调用 `batchDirectoryRef.value?.loadDirs()`，让“未关联批次”立即刷新。

`CombinationFileGroups.vue`：

```ts
const props = withDefaults(defineProps<{
  files: DataFile[]
  combinationId: number | null
  combinationName: string | null
  activeFileId?: number
  showRemoveButton?: boolean
}>(), {
  showRemoveButton: true,
})
```

两处 `:show-remove-button="combinationId !== null"` 改为：

```vue
:show-remove-button="showRemoveButton && combinationId !== null"
```

`DataManagement.vue` 的 Tab 显示名由「组合数据」改为「组合管理」（key 保持 `batch`）。

- [ ] **Step 5: 构建与行数检查**

```bash
cd frontend && npm run build
wc -l src/pages/data/components/combination/CombinationDataTab.vue \
  src/pages/data/components/combination/CombinationManagePanel.vue
```

Expected: build 通过；两个文件 < 600 行。

- [ ] **Step 6: 提交**

```bash
git add frontend/src/pages/data/components/combination/CombinationKindBadge.vue \
  frontend/src/pages/data/components/combination/CombinationManagePanel.vue \
  frontend/src/pages/data/components/combination/CombinationDataTab.vue \
  frontend/src/pages/data/components/combination/CombinationToolbar.vue \
  frontend/src/pages/data/components/combination/CombinationFileGroups.vue \
  frontend/src/pages/data/DataManagement.vue
git commit -m "feat(data-ui): add combination management list and kind guards"
```

### Task 11: 批次目录补挂入口、批次导入去掉组合选择

**Files:**
- Create: `frontend/src/pages/data/components/BatchImportOptionsDialog.vue`
- Modify: `frontend/src/pages/data/components/UnregisteredDirCard.vue`
- Modify: `frontend/src/pages/data/components/BatchDataTab.vue`
- Modify: `frontend/src/pages/data/components/combination/BatchDirectorySection.vue`
- Modify: `frontend/src/pages/data/components/combination/CombinationDataTab.vue`
- Delete: `frontend/src/pages/data/components/ImportOptionsDialog.vue`（若已无引用）

**Interfaces:**
- Consumes: `combinationsApi.create({ kind: 'batch', batch_name })`（Task 3）
- Produces: 未关联批次列表 + 「创建批次组合」
- Produces: 批次导入只收集批次号，不再收集组合

- [ ] **Step 1: 建批次导入弹窗（只有批次号）**

```vue
<!-- frontend/src/pages/data/components/BatchImportOptionsDialog.vue -->
<template>
  <el-dialog
    :model-value="visible"
    title="导入批次"
    width="420px"
    :close-on-click-modal="false"
    @update:model-value="emit('update:visible', $event)"
    @closed="reset"
  >
    <el-alert
      :title="`将导入 ${selectedCount} 个文件；批次组合会自动创建。`"
      type="info"
      :closable="false"
      style="margin-bottom: 14px"
    />
    <el-input
      v-model="batchNo"
      maxlength="40"
      placeholder="批次号（可选）"
      data-testid="batch-import-batch-no"
    />
    <template #footer>
      <el-button @click="emit('update:visible', false)">取消</el-button>
      <el-button type="primary" data-testid="batch-import-submit" @click="submit">
        开始导入
      </el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { ref } from 'vue'

defineProps<{
  visible: boolean
  selectedCount: number
}>()

const emit = defineEmits<{
  'update:visible': [value: boolean]
  submit: [payload: { batchNo?: string }]
}>()

const batchNo = ref('')

function reset() {
  batchNo.value = ''
}

function submit() {
  const value = batchNo.value.trim()
  emit('submit', value ? { batchNo: value } : {})
  emit('update:visible', false)
}
</script>
```

- [ ] **Step 2: 未注册目录卡片去掉组合选择**

`UnregisteredDirCard.vue`：

- 删除「新建组合」按钮。
- `ImportOptionsDialog` 换成 `BatchImportOptionsDialog`：

```vue
<BatchImportOptionsDialog
  v-model:visible="optionsVisible"
  :selected-count="dir.file_count"
  @submit="submitImport"
/>
```

- 删除 `CombinationEditDialog` 整块、`combinationsApi` 导入、`CombinationEditDialog` 导入、`DataCombination` 导入。
- Props 删除 `combinations`。
- Emits 删除 `combination-created`，`import` 改为：

```ts
import: [payload: { dir: BatchDirInfo; batchNo?: string }]
```

- `submitImport` 改为：

```ts
function submitImport(payload: { batchNo?: string }) {
  emit('import', { dir: props.dir, ...payload })
  optionsVisible.value = false
}
```

- 删除 `createCombination` 函数。

- [ ] **Step 3: 批次 Tab 去掉组合 prop 与事件**

`BatchDataTab.vue`：

- `UnregisteredDirCard` 删除 `:combinations` 与 `@combination-created`。
- Props 删除 `combinations: DataCombination[]`；如果 `DataCombination` 只用于这个 prop，删除导入。
- Emits 删除 `'combination-created'`，删除 `addCombination` 函数。
- `importDir` 签名与调用改为：

```ts
async function importDir(payload: {
  dir: BatchDirInfo
  batchNo?: string
}) {
  importingDir.value = payload.dir.name
  try {
    await datafilesApi.importBatchDir(payload.dir.name, {
      batchNo: payload.batchNo,
    })
    ElMessage.success(`批次 "${payload.dir.name}" 已导入`)
  } catch {
    // 错误 toast 由 axios 拦截器统一弹出
  } finally {
    importingDir.value = ''
    await loadBatchDirs()
    filesStore.notifyFilesChanged()
    emit('import-success')
  }
}
```

- 空态文案改为「暂无批次数据 — 上传 ZIP 压缩包，或在文件列表勾选单文件「组合」并选择批次组合」。

- [ ] **Step 4: 批次目录区加载未关联批次并可补挂**

`BatchDirectorySection.vue` 改为：

```vue
<template>
  <div class="batch-directory-wrap">
    <section
      v-if="unassociated.length"
      class="unassociated-batches"
      data-testid="unassociated-batches"
    >
      <header class="unassociated-header">
        <strong>未关联批次组合</strong>
        <span>{{ unassociated.length }} 个批次</span>
      </header>
      <div
        v-for="dir in unassociated"
        :key="dir.name"
        class="unassociated-row"
      >
        <span class="unassociated-name">{{ dir.name }} · {{ dir.file_count }} 个文件</span>
        <el-button
          size="small"
          :loading="creating === dir.name"
          data-testid="batch-create-combination"
          @click="createCombination(dir)"
        >创建批次组合</el-button>
      </div>
    </section>

    <el-collapse class="batch-directory-section" data-testid="batch-directory-section">
      <el-collapse-item name="source-directories" title="来源批次目录（ZIP / SFTP）">
        <BatchDataTab
          :active-file-id="activeFileId"
          @file-selected="emit('file-selected', $event)"
          @import-success="onBatchChanged"
        />
      </el-collapse-item>
    </el-collapse>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { ElMessage } from 'element-plus'
import { combinationsApi } from '../../../../api/combinations'
import { datafilesApi, type BatchDirInfo } from '../../../../api/datafiles'
import type { DataCombination } from '../../../../types'
import BatchDataTab from '../BatchDataTab.vue'

defineProps<{
  activeFileId?: number
}>()

const emit = defineEmits<{
  'file-selected': [id: number]
  'import-success': []
  'combination-created': [combination: DataCombination]
}>()

const dirs = ref<BatchDirInfo[]>([])
const creating = ref('')

const unassociated = computed(() =>
  dirs.value.filter((dir) => dir.combination_id == null),
)

async function loadDirs() {
  try {
    const { data } = await datafilesApi.listBatchDirs()
    dirs.value = Array.isArray(data) ? data : []
  } catch {
    dirs.value = []
  }
}

async function onBatchChanged() {
  await loadDirs()
  emit('import-success')
}

async function createCombination(dir: BatchDirInfo) {
  if (creating.value) return
  creating.value = dir.name
  try {
    const { data } = await combinationsApi.create({
      kind: 'batch',
      batch_name: dir.name,
    })
    ElMessage.success(`已为批次「${dir.name}」创建批次组合`)
    emit('combination-created', data)
    await loadDirs()
    emit('import-success')
  } catch {
    // 错误 toast 由 axios 拦截器统一处理
  } finally {
    creating.value = ''
  }
}

onMounted(loadDirs)

defineExpose({ loadDirs })
</script>
```

样式沿用现有 `.batch-directory-section`，新增 `.unassociated-*` 使用 `--border-2`、`--bg-2`、`--p-space-*` token。

- [ ] **Step 5: 清理不再使用的导入弹窗**

`CombinationDataTab.vue` 的 `BatchDirectorySection` 已不传 `combinations`。确认全仓无 `ImportOptionsDialog` 引用后：

```bash
grep -rn "ImportOptionsDialog" frontend/src || true
git rm frontend/src/pages/data/components/ImportOptionsDialog.vue
```

- [ ] **Step 6: 构建、行数与残留检查**

```bash
cd frontend && npm run build
wc -l src/pages/data/components/BatchDataTab.vue \
  src/pages/data/components/combination/BatchDirectorySection.vue
grep -rnE "组合为批次|组合数据" src/pages/data
```

Expected: build 通过；两个文件 < 600 行；产品代码中不再出现旧文案（intro 文档在 Task 12 处理）。

- [ ] **Step 7: 提交**

```bash
git add frontend/src/pages/data/components/BatchImportOptionsDialog.vue \
  frontend/src/pages/data/components/UnregisteredDirCard.vue \
  frontend/src/pages/data/components/BatchDataTab.vue \
  frontend/src/pages/data/components/combination/BatchDirectorySection.vue \
  frontend/src/pages/data/components/combination/CombinationDataTab.vue
git rm frontend/src/pages/data/components/ImportOptionsDialog.vue
git commit -m "feat(data-ui): associate unlinked batches and simplify batch import"
```

### Task 12: T3 接线证明、介绍书与旧文案清理

**Files:**
- Modify: `frontend/e2e/data/combine.spec.ts`
- Modify: `frontend/e2e/data/combination-data.spec.ts`
- Create: `frontend/e2e/data/combination-management.spec.ts`
- Modify: `docs/intro/guide/04-data.md`
- Modify: `docs/intro/.vitepress/theme/data.ts`

**Interfaces:**
- Consumes: `file-combine`、`combine-kind-batch`、`combine-kind-lab`、`unassociated-batches`、`combination-manage-table` testid（Task 9-11）
- Produces: 两类组合在管理页的浏览器接线证明；介绍书文案同步

- [ ] **Step 1: 更新旧 e2e 文案与流程**

```bash
grep -rnE "组合为批次|组合数据|加入组合" frontend/e2e/data
```

逐处替换：

- 「组合为批次」按钮定位改为 `page.getByTestId('file-combine')`，点击后先点 `page.getByTestId('combine-kind-batch')`，再填 `combine-new-name`。
- Tab 文案「组合数据」改为「组合管理」。
- `combine.spec.ts` 的三个用例（新建/追加/移出）都要先显式选择批次类型，因为新弹窗默认是普通组合。
- 成功 toast 文案变为 `已组合 N 个文件为批次「X」`；e2e 用不含引号的子串匹配（如 `已组合 2 个文件为批次`）。
- 普通组合成功 toast 变为 `已将 N 个文件加入普通组合`；旧的「加入组合」断言同步更新。

- [ ] **Step 2: 新增管理页 e2e**

```ts
// frontend/e2e/data/combination-management.spec.ts
import { test, expect, type Page } from '@playwright/test'
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs'
import { PRIMARY_SAMPLE_FILE } from '../fixtures/test-data'
import { gotoApp } from '../helpers/nav'
import { uploadMultipleFiles, expectUploadSuccess } from '../helpers/upload'
import { cleanupQuiet } from '../helpers/cleanup'

async function uploadSingles(page: Page, prefix: string, count: number): Promise<string[]> {
  const ts = Date.now()
  const paths: string[] = []
  for (let index = 0; index < count; index += 1) {
    const filePath = path.join(os.tmpdir(), `e2e_${prefix}_${ts}_${index}.csv`)
    fs.copyFileSync(PRIMARY_SAMPLE_FILE, filePath)
    paths.push(filePath)
  }
  const uploadVisible = await page.locator(
    '.content-section:visible .upload-section').isVisible().catch(() => false)
  if (!uploadVisible) {
    await page.locator('button').filter({ hasText: '上传文件' }).click()
  }
  await uploadMultipleFiles(page, paths)
  await expectUploadSuccess(page)
  return paths
}

function rowByName(page: Page, name: string) {
  return page
    .locator('.content-section:visible .el-table .el-table__row')
    .filter({ hasText: name })
}

async function deleteBatchViaApi(page: Page, name: string) {
  await page.evaluate(async (batchName) => {
    const token = localStorage.getItem('access_token')
    await fetch(`/api/v1/batch-dirs/${encodeURIComponent(batchName)}/`, {
      method: 'DELETE',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    })
  }, name).catch(() => {})
}

async function deleteCombinationByNameViaApi(page: Page, name: string) {
  await page.evaluate(async (combinationName) => {
    const token = localStorage.getItem('access_token')
    const headers = token ? { Authorization: `Bearer ${token}` } : {}
    const listed = await fetch('/api/v1/combinations/', { headers })
    if (!listed.ok) return
    const rows = await listed.json()
    const row = (Array.isArray(rows) ? rows : [])
      .find((item: { id: number; name: string }) => item.name === combinationName)
    if (!row) return
    await fetch(`/api/v1/combinations/${row.id}/`, { method: 'DELETE', headers })
  }, name).catch(() => {})
}

test.describe('组合管理', { tag: ['@p2', '@data'] }, () => {
  for (const theme of ['light', 'night'] as const) {
  test(`${theme}：两类组合同列；删除批次组合保留批次文件`, async ({ page }) => {
    await page.addInitScript((value) => localStorage.setItem('theme', value), theme)
    test.skip(!fs.existsSync(PRIMARY_SAMPLE_FILE), '样例数据缺失，跳过')
    await gotoApp(page, '/data')
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    const paths = await uploadSingles(page, 'mgmt', 2)
    const names = paths.map((item) => path.basename(item))
    const stamp = `${theme}_${Date.now()}`
    const batchName = `E2E_MGMT_${stamp}`
    const labName = `e2e_lab_${stamp}`

    try {
      for (const name of names) {
        await rowByName(page, name).locator('.el-checkbox').first().click()
      }
      await page.getByTestId('file-combine').click()
      await page.getByTestId('combine-kind-batch').click()
      await page.getByTestId('combine-new-name').fill(batchName)
      await page.getByTestId('combine-submit').click()
      await expect(page.getByText('已组合 2 个文件为批次').first())
        .toBeVisible({ timeout: 20_000 })
      await expect(page.getByTestId('combination-manage-table')).toContainText(batchName)

      await page.getByTestId('combination-create').click()
      await page.getByTestId('combination-name-input').fill(labName)
      await page.getByTestId('combination-save').click()
      const table = page.getByTestId('combination-manage-table')
      await expect(table).toContainText(labName)
      await expect(table).toContainText(batchName)

      await table.locator('tr', { hasText: batchName }).click()
      await page.getByTestId('combination-delete').click()
      await page.getByRole('button', { name: '确认删除组合', exact: true }).click()
      await expect(table).not.toContainText(batchName)
      await expect(page.getByTestId('unassociated-batches')).toContainText(batchName)
      await expect(page.getByTestId('combination-kind-badge').first()).toBeVisible()
    } finally {
      for (const filePath of paths) cleanupQuiet(filePath)
      await deleteBatchViaApi(page, batchName)
      await deleteCombinationByNameViaApi(page, labName)
    }
  })
  }
})
```

- [ ] **Step 3: 分档跑 T3（每条命令只跑一个 spec）**

先确认端口空闲，再逐条执行：

```bash
cd frontend && npx playwright test e2e/data/combine.spec.ts --project=P2 --workers=1
```

```bash
cd frontend && npx playwright test e2e/data/combination-data.spec.ts --project=P2 --workers=1
```

```bash
cd frontend && npx playwright test e2e/data/combination-management.spec.ts --project=P2 --workers=1
```

Expected: 三个 spec 全绿；判绿看末尾汇总行，不只看退出码。

- [ ] **Step 4: 更新介绍书**

```bash
grep -rnE "组合数据|组合为批次|加入组合" docs/intro
```

- `docs/intro/guide/04-data.md`：Tab 名改为「组合管理」；「组合为批次」改为「组合（普通组合 / 批次组合）」；「加入组合」改为「组合」。
- `docs/intro/.vitepress/theme/data.ts`：同步相同文案。
- 不新增截图；如需截图，按既有红线不得出现真实料号/凭据。

```bash
cd frontend && npm run intro:build
node scripts/intro/check.mjs
```

Expected: 构建成功；check PASS。

- [ ] **Step 5: 提交**

```bash
git add frontend/e2e/data/combine.spec.ts \
  frontend/e2e/data/combination-data.spec.ts \
  frontend/e2e/data/combination-management.spec.ts \
  docs/intro/guide/04-data.md docs/intro/.vitepress/theme/data.ts
git commit -m "test(data): cover combination management and update intro"
```

### Task 13: 全量门禁、任务记录与收口

**Files:**
- Modify: `docs/tasks/todo.md`
- Modify: `docs/tasks/lessons.md`（仅当开发中出现需要沉淀的纠正）

**Interfaces:**
- Consumes: 前 12 个任务
- Produces: 全量门禁结论、任务 review、可交付状态

- [ ] **Step 1: 跑 T2 与构建**

```bash
cd frontend && npm run test:unit
cd frontend && npm run build
cd frontend && npm run lint:e2e
```

Expected: 全部 PASS。

- [ ] **Step 2: 跑后端全套与 E2E 池**

按 `docs/reference/testing-gates.md` §1 的全量口径执行：

```bash
node scripts/e2e_pool.mjs --slots=4
```

后端全套的应用标签由 `scripts/e2e_nightly.mjs:129-136` 的同一枚举给出，不要手打 `apps.*`。Expected: e2e 池与后端全套均按日志末尾汇总判绿；跑完释放端口。

- [ ] **Step 3: 行数门禁复核**

```bash
git ls-files '*.py' '*.ts' '*.vue' | xargs wc -l | sort -nr | head -20
```

Expected: 没有新的超 600 行文件；`file_views.py`、`FileListTab.vue`、`BatchDataTab.vue` 都在阈值内。

- [ ] **Step 4: 写任务记录**

在 `docs/tasks/todo.md` 追加：

```markdown
# 任务：组合类型重构（2026-11-25）

- [x] 模型 kind/batch_name + 迁移 0009
- [x] 组合服务与 T1
- [x] 组合 CRUD / 归组不变量 / combine / uncombine
- [x] 导入链路自动建批次组合
- [x] 批次目录 DTO 与删除联动
- [x] 前端类型/API/组合弹窗/管理列表
- [x] 批次目录补挂与批次导入简化
- [x] T2/T3、介绍书、全量门禁

## Review

- T1：`test/backend/test_combination_kinds.py`、`test_combination_migration.py`、`test_combination_import.py`、`apps/datafiles/tests.py`。
- T2：`frontend/test/unit/combinationKind.spec.ts`、`combinationTags.spec.ts`。
- T3：`combine.spec.ts`、`combination-data.spec.ts`、`combination-management.spec.ts`。
- 已知非目标：多组归属、批次目录改名、批次报表口径变更。
```

- [ ] **Step 5: 最终提交**

```bash
git add docs/tasks/todo.md docs/tasks/lessons.md
git commit -m "docs(tasks): record combination kind redesign completion"
```

## Execution Handoff

Plan complete and saved to `docs/superpowers/plans/2026-11-25-combination-kind-redesign.md`. Two execution options:

1. **Subagent-Driven (recommended)** — 每个 Task 派一个新子代理，任务间做两阶段 review，迭代快。
2. **Inline Execution** — 在当前会话按 executing-plans 分批执行，设检查点。

选择后我再开始改代码。
