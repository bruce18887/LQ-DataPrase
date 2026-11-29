# 批次 A：1.0 RC P0 阻塞修复（SEC-01 / PRD-01 / PRD-02 / QA-01）

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 修完 `docs/reference/release-readiness-1.0.md` 的四个 P0 代码项，让 `1.0.0-rc.1` 具备可冻结的代码基线。

**Architecture:** 四项互不依赖，按 Task 1→4 顺序执行。每项都先写失败测试（T1 后端契约 / T2 纯函数 / T3 浏览器下载与渲染），再写最小实现。SEC-01 在 `apps/sftp/downloads.py` 内加纯函数围栏；PRD-01 后端补 `file_id`、前端改为真实下载；PRD-02 先把 `correlation` 动作从满 600 行的 `analysis_views.py` 拆成 mixin，再按 die 帧对齐筛选；QA-01 把退化判据做成纯函数并接入池/夜跑退出码。

**Tech Stack:** Django 6.0.5 / DRF、pandas 3 / numpy、Vue 3 + TS、Vitest（node 环境）、Playwright、Node ESM 门禁脚本。

**Spec:** `docs/reference/release-readiness-1.0.md`（SEC-01 §4.1、PRD-01 §4.2、PRD-02 §4.3、QA-01 §4.5）

**上级计划:** `docs/superpowers/plans/2026-11-28-release-readiness-1.0.md`

## 本批 Global Constraints

- 600 行硬约束：`apps/analysis/views/analysis_views.py` 当前实测 **600/600**，PRD-02 必须先拆后改；`electron/main.ts` 不在本批。
- 新测试位置：SEC-01 → `apps/sftp/tests_download_fence.py`；PRD-01 后端 → `test/backend/test_batch_report_payload.py`、前端 → `frontend/test/unit/batchExport.spec.ts`、浏览器 → `frontend/e2e/batch/batch-export.spec.ts`；PRD-02 → `test/backend/test_correlation_scatter_low_cpk.py`（`test_duplicate_coordinates.py` 已 561 行，不再加行）；QA-01 → `frontend/test/unit/e2eNightlyGates.spec.ts`、`frontend/test/unit/e2ePoolCore.spec.ts`。
- 前端改动维护 dark + light；本批前端只碰下载与门禁，不新增样式。
- 门禁判绿取日志本体：后端 `Ran … / OK`；vitest `Tests … passed`；池 `结论 MEASURED`；不取 `$?`。
- 不跑全量池验证单项任务；Task 4 收口时跑一次四槽全量（`node scripts/e2e_pool.mjs --slots=4`），此前每 Task 只跑 affected/定向。
- `docs/intro` 的状态更新统一放批次 B，本批不改介绍书。

---

## Task 0：基线收口——提交在途介绍书改造

**Files:**
- Modify/Add: 当前 `git status` 里的 `docs/intro/**`、`README.md`、`docs/tasks/todo.md`、`docs/superpowers/specs/2026-11-12-intro-booklet-design.md`、`frontend/e2e/theme/intro-*.spec.ts`、`frontend/test/unit/intro*.spec.ts`、`scripts/intro/check.mjs`
- Do not touch: `docs/superpowers/specs/2026-11-28-spc-design.md`（疑似另一会话在制品，除非确认归属）

**Interfaces:**
- Consumes: 无
- Produces: 干净工作树（`git status --porcelain` 为空或只剩明确排除项），供后续所有任务在同一基线上提交

- [ ] **Step 1：盘点工作树归属，确认本批要提交的路径**

Run:
```bash
git status --short
git diff --stat
```
Expected: 列出 14 个已跟踪修改 + 介绍书截图/规格的新增与删除。逐项确认都属于 2026-11-28 介绍书改造；`docs/superpowers/specs/2026-11-28-spc-design.md` 若不认识归属，保持未跟踪、不提交。

- [ ] **Step 2：先跑介绍书自身门禁，避免把坏树带进 RC**

Run:
```bash
cd frontend && npx vitest run test/unit/introCoverage.spec.ts test/unit/introCheck.spec.ts
npm run intro:build
cd .. && node scripts/intro/check.mjs
```
Expected: vitest 全绿；`INTRO-CHECK PASS · … · 版本 v0.9.0 同源`。

- [ ] **Step 3：跑一次介绍书浏览器档（单条命令、单档位）**

先确认端口空闲：
```bash
netstat -ano | grep LISTENING | grep -E ':(21031|22031)\b' || true
```
Run:
```bash
cd frontend && E2E_PORT=21031 E2E_FRONTEND_PORT=22031 E2E_SKIP_BUILD=1 npx playwright test e2e/theme/intro-layout.spec.ts e2e/theme/intro-responsive.spec.ts e2e/theme/intro-annotations.spec.ts --project=P2 --workers=1
```
Expected: 末尾 `X passed`，0 failed / 0 skipped 非预期项；跑完端口释放。

- [ ] **Step 4：提交介绍书基线**

Run:
```bash
git add README.md docs/intro docs/tasks/todo.md docs/superpowers/specs/2026-11-12-intro-booklet-design.md frontend/e2e/theme/intro-layout.spec.ts frontend/e2e/theme/intro-responsive.spec.ts frontend/e2e/theme/intro-annotations.spec.ts frontend/test/unit/introCoverage.spec.ts frontend/test/unit/introCheck.spec.ts scripts/intro/check.mjs
git status --short
git commit -m "$(cat <<'EOF'
docs(intro): rebuild screenshots and unify booklet baseline

Refresh the 1.0 booklet screenshots, coverage cards and responsive
layouts so the release tree starts from a committed intro baseline.
EOF
)"
```
Expected: `git status --porcelain` 只剩 `?? docs/superpowers/specs/2026-11-28-spc-design.md`（或为空）；`git log -1 --stat` 只含上述路径。

- [ ] **Step 5：把上级计划与评估文档纳入跟踪**

Run:
```bash
git add docs/reference/release-readiness-1.0.md docs/superpowers/plans/2026-11-28-release-readiness-1.0.md docs/superpowers/plans/2026-11-28-rc-*.md
git commit -m "docs(release): add 1.0 readiness assessment and RC plan"
```
Expected: 提交成功，工作树仍干净（`docs/superpowers/specs/2026-11-28-spc-design.md` 若属另一会话则保持未跟踪）。

---

## Task 1：SEC-01——SFTP 目录下载路径围栏

**Files:**
- Modify: `apps/sftp/downloads.py`
- Test: `apps/sftp/tests_download_fence.py`（新建）

**Interfaces:**
- Produces:
  - `MAX_REMOTE_DEPTH: int = 32`
  - `is_safe_rel_name(name: str) -> bool`——单个远端路径分段是否合法
  - `safe_local_file_path(local_dir: str, rel_path: str) -> str | None`——把不可信相对路径安全落到 `local_dir` 内；非法返回 `None`
- Consumes: `apps.sftp.downloads.collect_files` / `download_dir_events` 现有调用方（`apps/sftp/views.py:413`、`apps/jobs/sftp_job.py:80`），签名不变

- [ ] **Step 1：写失败测试（纯函数 + 生成器 + 收集器）**

Create `apps/sftp/tests_download_fence.py`:

```python
"""SFTP 目录下载的本地路径围栏（SEC-01）。

远端目录名/条目名不可信：``listdir_attr()`` 的 ``attr.filename`` 由服务端给定，
包含 ``..``、绝对路径、Windows 盘符或反斜杠时，旧实现会把它拼进本地路径并
``makedirs``/``open``，可写出本次下载目录。

runner: ``manage.py test apps.sftp.tests_download_fence``
"""

import os
import shutil
import stat
import tempfile
import unittest

from django.contrib.auth import get_user_model
from django.test import SimpleTestCase, TestCase, override_settings

from apps.sftp import downloads as dl

User = get_user_model()


class RemoteNameFenceTests(SimpleTestCase):
    def test_rejects_traversal_absolute_drive_and_separators(self):
        bad = [
            '', '.', '..', '../evil.csv', 'a/../../evil.csv',
            '/etc/passwd', '\\evil.csv', 'C:evil.csv', 'C:\\evil.csv',
            'a\\b.csv', 'a/b.csv', '..\\evil.csv', 'sub/..\\evil.csv',
            'nul\x00byte.csv',
        ]
        for name in bad:
            self.assertFalse(dl.is_safe_rel_name(name), repr(name))

    def test_accepts_normal_components(self):
        for name in ['a.csv', 'FT1-1.csv', '中文.csv', 'a..b.csv', '...']:
            self.assertTrue(dl.is_safe_rel_name(name), repr(name))


class SafeLocalPathTests(SimpleTestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix='sftp-fence-')
        self.addCleanup(shutil.rmtree, self.root, True)

    def test_returns_path_inside_root(self):
        p = dl.safe_local_file_path(self.root, 'sub/a.csv')
        self.assertIsNotNone(p)
        self.assertEqual(
            os.path.realpath(p),
            os.path.realpath(os.path.join(self.root, 'sub', 'a.csv')))
        self.assertTrue(
            os.path.realpath(p).startswith(os.path.realpath(self.root) + os.sep))

    def test_rejects_unsafe_paths_without_creating_anything(self):
        before = set(os.listdir(self.root))
        for rel in ['../evil.csv', 'sub/../../evil.csv', '/abs.csv',
                    'C:\\evil.csv', 'a\\b.csv', '..\\evil.csv', '']:
            self.assertIsNone(dl.safe_local_file_path(self.root, rel), rel)
        self.assertEqual(set(os.listdir(self.root)), before)

    def test_rejects_symlink_escape(self):
        outside = tempfile.mkdtemp(prefix='sftp-outside-')
        self.addCleanup(shutil.rmtree, outside, True)
        link = os.path.join(self.root, 'link')
        try:
            os.symlink(outside, link, target_is_directory=True)
        except (OSError, NotImplementedError):
            self.skipTest('symlink unavailable')
        self.assertIsNone(dl.safe_local_file_path(self.root, 'link/evil.csv'))


class DownloadDirFenceTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(username='fence_user', password='pw')
        self.tmp = tempfile.mkdtemp(prefix='sftp-dl-fence-')
        self.addCleanup(shutil.rmtree, self.tmp, True)
        override = override_settings(MEDIA_ROOT=os.path.join(self.tmp, 'media'))
        override.enable()
        self.addCleanup(override.disable)
        self.local_dir = os.path.join(
            self.tmp, 'media', 'data', self.user.username, 'batch', 'bat')
        os.makedirs(self.local_dir)

    def _fl(self, entries):
        return [(remote, rel, len(data), 0) for remote, rel, data in entries]

    def test_malicious_entries_are_rejected_and_never_written(self):
        from apps.sftp.tests_download_dir import FakeSftp
        files = {
            '/r/ok.csv': b'a,b\n1,2\n',
            '/r/bad.csv': b'evil',
        }
        fl = self._fl([
            ('/r/ok.csv', 'ok.csv', files['/r/ok.csv']),
            ('/r/bad.csv', '../evil.csv', files['/r/bad.csv']),
            ('/r/bad.csv', 'C:\\evil.csv', files['/r/bad.csv']),
            ('/r/bad.csv', 'a\\b.csv', files['/r/bad.csv']),
            ('/r/bad.csv', 'sub/../../evil.csv', files['/r/bad.csv']),
        ])
        events = list(dl.download_dir_events(
            FakeSftp(files), self.user, fl, self.local_dir, 'bat', 600))

        errors = [e for e in events if e['event'] == 'error']
        self.assertEqual(len(errors), 4)
        done = events[-1]
        self.assertEqual(done['event'], 'done')
        self.assertEqual(done['file_count'], 1)
        self.assertTrue(os.path.isfile(os.path.join(self.local_dir, 'ok.csv')))
        self.assertFalse(os.path.exists(os.path.join(self.tmp, 'evil.csv')))
        self.assertFalse(os.path.exists(os.path.join(self.local_dir, 'sub')))
        for root, _dirs, names in os.walk(self.local_dir):
            for name in names:
                real = os.path.realpath(os.path.join(root, name))
                self.assertTrue(
                    real.startswith(os.path.realpath(self.local_dir) + os.sep),
                    real)


class CollectFilesFenceTests(SimpleTestCase):
    class _Attr:
        def __init__(self, filename, mode=stat.S_IFREG | 0o644):
            self.filename = filename
            self.st_mode = mode
            self.st_size = 1
            self.st_mtime = 0

    class _ListingSftp:
        def __init__(self, tree):
            self.tree = tree
            self.calls = []

        def listdir_attr(self, path):
            self.calls.append(path)
            return self.tree.get(path, [])

    def test_collect_skips_unsafe_names(self):
        sftp = self._ListingSftp({
            '/r': [
                self._Attr('ok.csv'),
                self._Attr('..'),
                self._Attr('/abs.csv'),
                self._Attr('a\\b.csv'),
                self._Attr('dir', stat.S_IFDIR | 0o755),
            ],
            '/r/dir': [self._Attr('inner.csv')],
        })
        out = []
        dl.collect_files(sftp, '/r', out, '', True)
        self.assertEqual([rel for _, rel, _, _ in out], ['ok.csv', 'dir/inner.csv'])

    def test_depth_is_capped(self):
        tree = {}
        for i in range(40):
            tree[f'/d{i}'] = [
                self._Attr(f'd{i + 1}', stat.S_IFDIR | 0o755)]
        sftp = self._ListingSftp(tree)
        out = []
        dl.collect_files(sftp, '/d0', out, '', True)
        self.assertEqual(out, [])
        self.assertLessEqual(len(sftp.calls), dl.MAX_REMOTE_DEPTH + 1)
```

- [ ] **Step 2：跑测试确认失败**

Run:
```bash
python manage.py test apps.sftp.tests_download_fence --verbosity=1
```
Expected: FAIL/ERROR，因为 `dl.is_safe_rel_name` / `dl.safe_local_file_path` / `dl.MAX_REMOTE_DEPTH` 尚不存在。

- [ ] **Step 3：实现围栏**

在 `apps/sftp/downloads.py` 顶部 `import json` 后加 `import re`；在 `collect_files` 之前加入：

```python
# 远端目录递归深度上限：异常/恶意结构不能让 collect_files 无限递归。
MAX_REMOTE_DEPTH = 32

_WINDOWS_DRIVE = re.compile(r'^[A-Za-z]:')


def is_safe_rel_name(name: str) -> bool:
    """单个远端路径分段是否可安全落盘。

    拒绝 ``.``/``..``、空名、绝对路径、Windows 盘符、正/反斜杠与 NUL。
    远端用 ``/`` 作分隔符，因此任何分段内的 ``/`` 或 ``\\`` 都是异常输入。
    """
    if not name or name in ('.', '..'):
        return False
    if '\x00' in name:
        return False
    if name.startswith('/') or name.startswith('\\'):
        return False
    if _WINDOWS_DRIVE.match(name):
        return False
    if '/' in name or '\\' in name:
        return False
    return True


def safe_local_file_path(local_dir: str, rel_path: str):
    """把不可信 ``rel_path`` 落到 ``local_dir`` 内；非法返回 ``None``。

    第一道按分段拒绝非法名；第二道用 ``realpath`` + ``commonpath`` 兜住
    符号链接等真实路径逃逸。Windows 跨盘时 ``commonpath`` 抛 ``ValueError``，
    与越界同判。
    """
    parts = rel_path.split('/')
    if not parts or any(not is_safe_rel_name(part) for part in parts):
        return None
    root = os.path.realpath(local_dir)
    target = os.path.realpath(os.path.join(root, *parts))
    try:
        common = os.path.commonpath([root, target])
    except ValueError:
        return None
    if os.path.normcase(common) != os.path.normcase(root):
        return None
    return target
```

在 `collect_files` 的 `remote_dir = remote_dir.rstrip('/')` 之后、`try: attrs = ...` 之前加：

```python
    if depth > MAX_REMOTE_DEPTH:
        logger.warning(
            "SFTP listdir depth limit %s reached at %s",
            MAX_REMOTE_DEPTH, remote_dir)
        return
```

在 `for attr in attrs:` 内、`if name.startswith('.'): continue` 之后加：

```python
        if not is_safe_rel_name(name):
            logger.warning(
                "SFTP listing rejected unsafe name %r under %s",
                name, remote_dir)
            continue
```

在 `download_dir_events` 的文件循环里，把这三行：

```python
                rel_path_os = rel_path.replace('/', os.sep)
                local_file_path = os.path.join(local_dir, rel_path_os)
                os.makedirs(os.path.dirname(local_file_path), exist_ok=True)
```

替换为：

```python
                local_file_path = safe_local_file_path(local_dir, rel_path)
                if local_file_path is None:
                    logger.warning(
                        'SFTP download rejected unsafe rel_path %r under %s',
                        rel_path, local_dir)
                    yield {
                        'event': 'error',
                        'filename': os.path.basename(rel_path.replace('\\', '/')),
                        'message': '目录条目包含非法路径，已拒绝',
                    }
                    continue
                os.makedirs(os.path.dirname(local_file_path), exist_ok=True)
```

- [ ] **Step 4：跑测试确认通过**

Run:
```bash
python manage.py test apps.sftp.tests_download_fence apps.sftp.tests_download_dir test.backend.test_sftp_guards --verbosity=1
```
Expected: 三个模块全 `OK`；`Ran … / OK`。

- [ ] **Step 5：提交**

```bash
git add apps/sftp/downloads.py apps/sftp/tests_download_fence.py
git commit -m "fix(sftp): fence directory downloads inside the batch dir"
```

---

## Task 2：PRD-01——批次良率 Excel 改为真实导出

**Files:**
- Modify: `apps/batch_report/services.py`（`phases.append` 补 `file_id`）
- Modify: `frontend/src/api/batch.ts`（`generateReport` 带 `batch_name`、`silent`）
- Modify: `frontend/src/pages/dashboard/composables/useBatchExport.ts`（真实 ID + 下载 + Blob 错误）
- Test: `test/backend/test_batch_report_payload.py`（追加类）
- Test: `frontend/test/unit/batchExport.spec.ts`（新建）
- Test: `frontend/e2e/batch/batch-export.spec.ts`（新建）
- 不改 `docs/intro`：介绍书状态由批次 B 统一更新

**Interfaces:**
- Produces:
  - `batchApi.generateReport(fileIds: number[], batchName?: string)` → `POST /batch-report/generate_report/`，`{ file_ids, batch_name }`，`responseType: 'blob'` + `silent: true`
  - `compute_batch_yield_data(...).phases[*].file_id: int`
- Consumes: 后端既有 `generate_report`（`apps/batch_report/views.py:106-184`）与 `downloadBlob` / `extractFilenameFromContentDisposition` / `parseBlobError`

- [ ] **Step 1：写后端失败测试**

在 `test/backend/test_batch_report_payload.py` 末尾追加：

```python
class PhaseFileIdContractTests(_BatchFixture):
    """批次 Excel 导出靠 phases[*].file_id 取真实文件；阶段序号不是文件 ID。"""

    def test_phases_carry_real_file_ids(self):
        out = compute_batch_yield_data(self.user, 'D3')
        ids = [p.get('file_id') for p in out['phases']]
        self.assertEqual(set(ids), set(self.ids))
        self.assertTrue(all(isinstance(fid, int) for fid in ids), ids)
```

Run:
```bash
python manage.py test test.backend.test_batch_report_payload.PhaseFileIdContractTests --verbosity=1
```
Expected: FAIL（`file_id` 不在 phases 里，ids 全是 None）。

- [ ] **Step 2：实现后端 file_id**

在 `apps/batch_report/services.py` 的 `phases.append({` 里，`'filename': df_obj.filename,` 后加一行：

```python
            'file_id': df_obj.id,
```

Run:
```bash
python manage.py test test.backend.test_batch_report_payload apps.batch_report.tests --verbosity=1
```
Expected: 全部 `OK`（14 把顶层键判据不受影响；既有 `generate_report` 的 xlsx 内容用例同时回归）。

- [ ] **Step 3：写前端 T2 失败测试**

Create `frontend/test/unit/batchExport.spec.ts`:

```ts
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { generateReport, downloadBlob, extractFilename, warning, error } = vi.hoisted(() => ({
  generateReport: vi.fn(),
  downloadBlob: vi.fn(),
  extractFilename: vi.fn(),
  warning: vi.fn(),
  error: vi.fn(),
}))

vi.mock('../../src/api/index', () => ({ default: {} }))
vi.mock('../../src/api/batch', () => ({ batchApi: { generateReport } }))
vi.mock('../../src/utils/download', () => ({
  downloadBlob,
  extractFilenameFromContentDisposition: extractFilename,
}))
vi.mock('element-plus', () => ({
  ElMessage: { warning, error, info: vi.fn() },
}))
vi.mock('../../src/utils/error', () => ({
  formatError: () => '请求失败',
  parseBlobError: vi.fn(async () => '批次不存在'),
}))

import { useBatchExport } from '../../src/pages/dashboard/composables/useBatchExport'

describe('useBatchExport.exportExcel', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    generateReport.mockResolvedValue({
      data: new Blob(['x']),
      headers: {
        'content-disposition': "attachment; filename*=UTF-8''LOT-1.xlsx",
      },
    })
    extractFilename.mockReturnValue('LOT-1.xlsx')
  })

  it('用 phases 的真实 file_id 请求并下载 xlsx', async () => {
    const data = {
      batch_name: 'LOT-1',
      phases: [{ file_id: 11 }, { file_id: 22 }],
    }
    const { exportExcel } = useBatchExport(() => data)

    await exportExcel()

    expect(generateReport).toHaveBeenCalledWith([11, 22], 'LOT-1')
    expect(downloadBlob).toHaveBeenCalledWith(expect.any(Blob), 'LOT-1.xlsx')
    expect(warning).not.toHaveBeenCalled()
    expect(error).not.toHaveBeenCalled()
  })

  it('没有 file_id 时只警告、不发请求', async () => {
    const { exportExcel } = useBatchExport(() => ({
      batch_name: 'LOT-1',
      phases: [{ phase: 'CP1' }],
    }))

    await exportExcel()

    expect(generateReport).not.toHaveBeenCalled()
    expect(warning).toHaveBeenCalledWith('当前批次没有可导出的文件')
  })

  it('失败时显示后端 Blob 错误体里的原因', async () => {
    generateReport.mockRejectedValue(new Error('400'))
    const { exportExcel } = useBatchExport(() => ({
      batch_name: 'LOT-1',
      phases: [{ file_id: 11 }],
    }))

    await exportExcel()

    expect(error).toHaveBeenCalledWith('批次不存在')
    expect(downloadBlob).not.toHaveBeenCalled()
  })
})
```

Run:
```bash
cd frontend && npx vitest run test/unit/batchExport.spec.ts
```
Expected: FAIL（`generateReport` 收到的是阶段序号且没有下载；`ElMessage.info('导出功能开发中')` 仍在）。

- [ ] **Step 4：实现前端真实导出**

`frontend/src/api/batch.ts` 的 `generateReport` 改为：

```ts
  async generateReport(fileIds: number[], batchName = '') {
    // 系统设置里的「导出超时」必须真的管住这条：整批报表是全 app 最慢的同步生成之一，
    // 不传就走 api/index.ts 的 30s 默认值 ⇒ 用户把上限调到 600 秒也照样在半路被掐断。
    // silent：错误体是 Blob，由调用方 parseBlobError 解析后端原因后自己提示。
    const timeout = await getExportTimeoutMs()
    return api.post(
      '/batch-report/generate_report/',
      { file_ids: fileIds, batch_name: batchName },
      { responseType: 'blob', silent: true, timeout },
    )
  },
```

`frontend/src/pages/dashboard/composables/useBatchExport.ts`：顶部 import 改为

```ts
import { ref } from 'vue'
import { ElMessage } from 'element-plus'

import api from '../../../api'
import { batchApi } from '../../../api/batch'
import { downloadBlob, extractFilenameFromContentDisposition } from '../../../utils/download'
import { formatError, parseBlobError } from '../../../utils/error'
import { getExportTimeoutMs } from '../../../utils/exportTimeout'
```

把整个 `exportExcel` 替换为：

```ts
  /** 批次良率 Excel：phases[*].file_id 是真实文件 ID，响应就是 xlsx 流。 */
  async function exportExcel() {
    const data = getBatchData()
    if (!data) return
    const fileIds = (data.phases || [])
      .map((p: any) => p.file_id)
      .filter((id: any) => Number.isInteger(id))
    if (!fileIds.length) {
      ElMessage.warning('当前批次没有可导出的文件')
      return
    }
    exporting.value = true
    try {
      const resp = await batchApi.generateReport(fileIds, data.batch_name || '')
      const fname = extractFilenameFromContentDisposition(
        resp.headers?.['content-disposition'],
      ) ?? `Batch_Report_${data.batch_name || 'batch'}.xlsx`
      downloadBlob(resp.data as Blob, fname)
    } catch (err) {
      const msg = await parseBlobError(err)
      ElMessage.error(msg ?? formatError(err))
    } finally {
      exporting.value = false
    }
  }
```

Run:
```bash
cd frontend && npx vitest run test/unit/batchExport.spec.ts test/unit/exportTimeoutWiring.spec.ts
```
Expected: 两个文件全绿。`exportTimeoutWiring.spec.ts` 的 `toMatchObject({ responseType: 'blob', timeout })` 允许新增 `silent`。

- [ ] **Step 5：写浏览器下载用例**

Create `frontend/e2e/batch/batch-export.spec.ts`:

```ts
import { test, expect } from '@playwright/test'
import path from 'node:path'
import fs from 'node:fs'
import { DATA_DIR, PRIMARY_SAMPLE_FILE } from '../fixtures/test-data'
import { gotoApp } from '../helpers/nav'

const BATCH_BASE_DIR = path.join(DATA_DIR, 'media', 'data', 'admin', 'batch')

test.describe('批次良率 Excel 导出', { tag: ['@p2', '@batch'] }, () => {
  test('@p2 导出真实 xlsx 并触发下载', async ({ page }) => {
    const ts = Date.now()
    const batchName = `000_E2E_XLSX_${ts}`
    const batchDir = path.join(BATCH_BASE_DIR, batchName)
    fs.mkdirSync(batchDir, { recursive: true })
    for (const name of [`E2E_${ts}_CP1_20260726.csv`, `E2E_${ts}_FT1_20260726.csv`]) {
      fs.copyFileSync(PRIMARY_SAMPLE_FILE, path.join(batchDir, name))
    }

    try {
      await gotoApp(page, '/dashboard')
      const status = await page.evaluate(async (dirName) => {
        const token = localStorage.getItem('access_token')
        const res = await fetch('/api/v1/batch-dirs/import/', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({ dir_name: dirName }),
        })
        return res.status
      }, batchName)
      expect(status, `batch-dirs/import 应返回 201，实际 ${status}`).toBe(201)

      await page.reload()
      await page.locator('.el-tabs__item').filter({ hasText: '批次良率' }).click()
      const select = page.locator('.batch-selector .el-select').first()
      await select.click()
      const option = page
        .locator('.el-select-dropdown:visible').last()
        .locator('.el-select-dropdown__item')
        .filter({ hasText: batchName })
        .first()
      await expect(option).toBeVisible({ timeout: 10_000 })
      await option.click()

      const loadBtn = page.getByRole('button', { name: /加载批次报表/ })
      await expect(loadBtn).toBeEnabled()
      const yieldResp = page.waitForResponse(
        (r) => r.url().includes('/batch-report/batch_yield_data/'),
        { timeout: 30_000 },
      )
      await loadBtn.click()
      expect((await yieldResp).status()).toBe(200)

      const downloadPromise = page.waitForEvent('download', { timeout: 60_000 })
      await page.getByRole('button', { name: /导出 Excel/ }).click()
      const download = await downloadPromise

      expect(download.suggestedFilename()).toMatch(/\.xlsx$/)
      const saved = path.join(DATA_DIR, `batch-export-${ts}.xlsx`)
      await download.saveAs(saved)
      expect(fs.statSync(saved).size).toBeGreaterThan(0)
      fs.rmSync(saved, { force: true })
    } finally {
      fs.rmSync(batchDir, { recursive: true, force: true })
    }
  })
})
```

- [ ] **Step 6：跑浏览器用例**

先确认端口空闲：
```bash
netstat -ano | grep LISTENING | grep -E ':(21041|22041)\b' || true
```
Run（一条命令只跑这一档）：
```bash
cd frontend && E2E_PORT=21041 E2E_FRONTEND_PORT=22041 E2E_SKIP_BUILD=1 npx playwright test e2e/batch/batch-export.spec.ts --project=P1 --workers=1
```
Expected: `2 passed`（含 1 条 auth.setup）或仅本用例通过；`download.suggestedFilename()` 以 `.xlsx` 结尾。

- [ ] **Step 7：提交**

```bash
git add apps/batch_report/services.py test/backend/test_batch_report_payload.py frontend/src/api/batch.ts frontend/src/pages/dashboard/composables/useBatchExport.ts frontend/test/unit/batchExport.spec.ts frontend/e2e/batch/batch-export.spec.ts
git commit -m "feat(dashboard): make batch yield Excel export download a real xlsx"
```

---

## Task 3：PRD-02——散点与矩阵统一 die 口径

**Files:**
- Create: `apps/analysis/views/correlation_scatter_views.py`
- Modify: `apps/analysis/views/analysis_views.py`（删 `correlation` 动作、改 mixin 继承与 import）
- Test: `test/backend/test_correlation_scatter_low_cpk.py`（新建；`test_duplicate_coordinates.py` 已 561 行，不再往里加）

**Interfaces:**
- Produces: `CorrelationScatterActions.correlation`（同一个 `@action` 路由 `/analysis/correlation/`）
- Consumes:
  - `dedupe_by_coordinate(df) -> (df, info)`（`apps.analysis.services.statistics.helpers`）
  - `cached_low_cpk_items(..., frame_key='coord-dedupe')`（既有 `frame_key` 参数，见 `apps/analysis/views/_helpers.py:73`）
  - `compute_correlation_scatter(df, x, y, metadata, iqr_multiplier=...)`（服务层内部会再调一次去重，已是幂等）

**前置事实：** `wc -l apps/analysis/views/analysis_views.py` = **600**；不先拆就会触发 600 行闸。

- [ ] **Step 1：写失败测试**

Create `test/backend/test_correlation_scatter_low_cpk.py`:

```python
"""散点端点的 only_low_cpk 必须在 die 去重帧上算，与相关矩阵同口径（PRD-02）。

``test/backend/test_duplicate_coordinates.py`` 已 561 行（600 行闸），本批
不在那里加行；夹具形状与该文件的 CP 重测用例同源。

runner: ``manage.py test test.backend.test_correlation_scatter_low_cpk``
"""

import types
from unittest import mock

import pandas as pd
from django.test import SimpleTestCase


class CorrelationScatterLowCpkDieFrameTests(SimpleTestCase):
    _META = {
        'format': 'CTA8290D',
        'mins': {'P1': '0', 'P2': '9'},
        'maxs': {'P1': '10', 'P2': '11'},
        'units': {},
    }

    def _post(self, df, payload):
        from rest_framework.test import APIRequestFactory, force_authenticate
        from apps.analysis.test_support import fake_datafile, patch_df_loader
        from apps.analysis.views import AnalysisViewSet

        restore = patch_df_loader(df, fake_datafile(), self._META)
        self.addCleanup(restore)
        request = APIRequestFactory().post(
            '/api/v1/analysis/correlation/', payload, format='json')
        force_authenticate(request, user=types.SimpleNamespace(
            pk=1, is_authenticated=True, is_active=True, is_anonymous=False,
            is_staff=False, is_superuser=False))
        response = AnalysisViewSet.as_view({'post': 'correlation'})(request)
        response.render()
        return response

    def _duplicate_frame(self):
        # 5 行 / 3 die：前两行是 (1,1)/(2,2) 的旧重测。
        # 原始帧 P1 CPK 为负（20/30 拉低）；去重帧 P1=[4,5,6] CPK≈2.0。
        return pd.DataFrame({
            'X_COORD': [1, 2, 1, 2, 3],
            'Y_COORD': [1, 2, 1, 2, 3],
            'P1': [20.0, 30.0, 4.0, 5.0, 6.0],
            'P2': [10.3, 10.4, 10.0, 10.1, 10.2],
        })

    def test_only_low_cpk_does_not_drop_param_that_is_high_on_die_frame(self):
        resp = self._post(self._duplicate_frame(), {
            'file_id': 1, 'param_x': 'P1', 'param_y': 'P2',
            'only_low_cpk': True,
        })

        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual(resp.data['n'], 3)
        self.assertAlmostEqual(resp.data['pearson_r'], 1.0, places=6)
        self.assertEqual(resp.data['dedupe'], {
            'applied': True, 'rows_before': 5, 'rows_after': 3,
            'removed': 2, 'duplicate_coords': 2})

    def test_call_site_uses_coord_dedupe_frame_key(self):
        from apps.analysis.views import correlation_scatter_views as csv

        with mock.patch.object(
                csv, 'cached_low_cpk_items',
                return_value={'P1', 'P2'}) as spy:
            resp = self._post(self._duplicate_frame(), {
                'file_id': 1, 'param_x': 'P1', 'param_y': 'P2',
                'only_low_cpk': True,
            })

        self.assertEqual(resp.status_code, 200, resp.content)
        spy.assert_called_once()
        pos, kwargs = spy.call_args
        self.assertEqual(len(pos[1]), 3, '低 CPK 必须在去重帧上算')
        self.assertEqual(kwargs.get('frame_key'), 'coord-dedupe')

    def test_non_coordinate_file_is_unchanged(self):
        df = pd.DataFrame({
            'P1': [1.0, 2.0, 3.0],
            'P2': [10.0, 10.1, 10.2],
        })
        resp = self._post(df, {
            'file_id': 1, 'param_x': 'P1', 'param_y': 'P2',
            'only_low_cpk': True,
        })
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual(resp.data['n'], 3)
        self.assertEqual(resp.data['dedupe'], {
            'applied': False, 'rows_before': 3, 'rows_after': 3,
            'removed': 0, 'duplicate_coords': 0})
```

Run:
```bash
python manage.py test test.backend.test_correlation_scatter_low_cpk --verbosity=1
```
Expected: 第一条 FAIL（400 `no_valid_params`：P1 在原始帧被判低 CPK 后筛掉）；第二条 ERROR（`correlation_scatter_views` 不存在）。

- [ ] **Step 2：先拆出 correlation 动作（不改行为）**

Create `apps/analysis/views/correlation_scatter_views.py`:

```python
"""单文件相关性散点端点。

从 ``analysis_views.py`` 拆出：该文件已到 600 行上限，PRD-02 的口径对齐
需要在这里加「先按 die 去重、再算低 CPK」的筛选链。
"""

from rest_framework.decorators import action
from rest_framework.response import Response

from apps.analysis.services.data_services import compute_correlation_scatter
from apps.analysis.services.statistics import (
    calculate_fail_test_item_statistics,
    filter_bin1_rows,
    filter_test_items,
)
from apps.analysis.services.statistics.helpers import dedupe_by_coordinate
from apps.common.errors import error_response
from apps.common.params import get_param

from ._helpers import (
    _load_df_from_request,
    _sanitize_numeric_params,
    cached_low_cpk_items,
    clean_data,
    get_cpk_b_threshold,
    parse_filter_flags,
)


class CorrelationScatterActions:
    @action(detail=False, methods=['get', 'post'])
    def correlation(self, request):
        """Return raw data for two selected parameters, organized by Site for scatter plot."""
        df, datafile, metadata, err = _load_df_from_request(request)
        if err:
            return error_response(err)

        param_x = get_param(request, 'param_x')
        param_y = get_param(request, 'param_y')
        if not param_x or not param_y:
            return error_response('param_x_and_param_y_required')

        if param_x not in df.columns or param_y not in df.columns:
            return error_response('param_not_found')

        flags = parse_filter_flags(request)
        cpk_threshold = get_cpk_b_threshold(request.user)
        iqr_multiplier = flags['iqr_multiplier']

        # 去重先于 only-fail / low-CPK / bin1 等用户筛选：与 correlation_matrix
        # 同一份 die 口径（2026-11-28，PRD-02）。服务层还会再调一次
        # dedupe_by_coordinate，对已经是 die 帧的输入是幂等的。
        df, dedupe = dedupe_by_coordinate(df)

        fail_items = None
        if flags['only_fail_test_item']:
            fail_items = set(calculate_fail_test_item_statistics(
                df, metadata, columns=[param_x, param_y]).keys())
        low_cpk_items = None
        if flags['only_low_cpk']:
            # 与相关矩阵同键：同一 datafile+阈值下 raw 帧与 coord-dedupe 帧
            # 的集合不同，frame_key 漏传会随 tab 顺序互相污染。
            low_cpk_items = cached_low_cpk_items(
                datafile, df, metadata,
                cpk_threshold, iqr_multiplier, flags['data_only_bin1'],
                frame_key='coord-dedupe')
        if flags['data_only_bin1']:
            df = filter_bin1_rows(df, metadata)

        if len(_sanitize_numeric_params(df, [param_x, param_y])) < 2:
            return error_response(
                'no_valid_params', '请求的参数不是有效数值列，请重新选择参数',
                requested=[param_x, param_y])
        keep = filter_test_items(
            df, metadata, [param_x, param_y],
            ignore_no_test_value=flags['ignore_no_test_value'],
            only_fail_test_item=flags['only_fail_test_item'],
            only_low_cpk=flags['only_low_cpk'],
            cpk_threshold=cpk_threshold,
            fail_items=fail_items,
            iqr_multiplier=iqr_multiplier,
            low_cpk_items=low_cpk_items,
        )
        if len(keep) < 2:
            return error_response(
                'no_valid_params',
                '参数在当前数据筛选下无效（如非 Fail 测试项），请调整筛选或参数')

        result = compute_correlation_scatter(
            df, param_x, param_y, metadata, iqr_multiplier=iqr_multiplier)
        # 服务层对已去重帧再算一次，其 dedupe 恒为 applied=False；用视图层
        # 的那一份，前端「重测已去重 N 条」提示才是真实值。
        result['dedupe'] = dedupe
        return Response(clean_data(result))
```

在 `apps/analysis/views/analysis_views.py`：

1. 删除 `correlation` 动作（第 539 行到文件末尾的 `@action ... def correlation` 整段）。
2. 删除已无引用的 import：`compute_correlation_scatter`、`_sanitize_numeric_params`、`get_cpk_b_threshold`。
3. 在 `from .file_correlation_views import FileCorrelationActions` 后加：
```python
from .correlation_scatter_views import CorrelationScatterActions
```
4. 类声明改为：
```python
class AnalysisViewSet(HeavyActionMixin, FileCorrelationActions,
                      CorrelationScatterActions, ParamStatActions,
                      viewsets.GenericViewSet):
```

- [ ] **Step 3：跑测试确认通过 + 600 行闸**

Run:
```bash
python manage.py test test.backend.test_correlation_scatter_low_cpk test.backend.test_duplicate_coordinates apps.analysis.tests_api_contract apps.analysis.tests_param_guards --verbosity=1
cd frontend && npx vitest run test/unit/lineLimit.spec.ts
```
Expected: 后端 `OK`；lineLimit `Tests … passed`，`analysis_views.py` 不再超限。

- [ ] **Step 4：提交**

```bash
git add apps/analysis/views/correlation_scatter_views.py apps/analysis/views/analysis_views.py test/backend/test_correlation_scatter_low_cpk.py
git commit -m "fix(analysis): align scatter low-CPK filtering with the die frame"
```

---

## Task 4：QA-01——退化阈值接入池与夜跑退出码

**Files:**
- Modify: `frontend/e2e/helpers/nightly-gates.mjs`
- Modify: `frontend/e2e/helpers/pool-core.mjs`
- Modify: `scripts/e2e_pool.mjs`
- Modify: `scripts/e2e_nightly.mjs`
- Test: `frontend/test/unit/e2eNightlyGates.spec.ts`
- Test: `frontend/test/unit/e2ePoolCore.spec.ts`
- Modify: `docs/reference/testing-gates.md` §4

**Interfaces:**
- Produces:
  - `THRESHOLDS.specs = 660`（2026-11-28 实测 `npx playwright test --list` = 612 例，含 2 条 setup；业务 ~610，留 ~8% 余量）
  - `gateBreaches(rep, slots) -> Array<{ key: 'wall'|'perSpec'|'specs'|'flakes'|'efficiency'|'red', hard: boolean, message: string }>`
  - `evaluateGates(rep, slots) -> string[]`（兼容既有调用，内部改为 `gateBreaches(...).map(b => b.message)`）
  - `poolGateOutcome(rep, slots, { fullRun }) -> { gated: boolean, hard: Breach[], advisory: Breach[], exitCode: 0|1 }`
- 硬门槛：`wall`、`specs`、`flakes`、`red`；趋势告警：`perSpec`、`efficiency`。
- `poolGateOutcome` 只在 `fullRun=true`（`FILES.length === 0`）时判退化；affected 的模块子集不套全量阈值。
- **Fix round 口径（2026-11-28，以下代码块若与本节冲突以本节为准）**：`THRESHOLDS.wallMs=15min`；`wall` 仅 `slots>=4` 硬判（`WALL_HARD_MIN_SLOTS=4`），低并行度只告警；`gateBreaches(rep, slots=1)`；新增 `poolExitCode` 纯函数，退出码顺序 VOID 3 → recheck 真红 1 → gate 硬 1 → 只剩抖动 0 → codes/unexpected；`fullRun` 判据是 `FILES.length === 0 && only === null`。**不要恢复旧的 `if (recheck) return ...` 链**（会把 flakes/wall 硬门槛变成死码）。

- [ ] **Step 1：先改测试为期望的新形状（会失败）**

`frontend/test/unit/e2eNightlyGates.spec.ts`：import 加 `gateBreaches`；把阈值断言改成

```ts
  it('墙钟 15min，单价 4.5s，用例 660，flake 5，效率下限 0.7N', () => {
    expect(THRESHOLDS.wallMs).toBe(15 * 60_000)
    expect(THRESHOLDS.perSpecMs).toBe(4_500)
    expect(THRESHOLDS.specs).toBe(660)
    expect(THRESHOLDS.flakes).toBe(5)
    expect(THRESHOLDS.efficiencyFloorFactor).toBe(0.7)
  })
```

把那条 `specs: 451` 的用例改成 `specs: 661`，并在文件末尾追加：

```ts
describe('硬门槛与趋势告警', () => {
  it('墙钟 / 用例数 / flake / 真红是硬门槛', () => {
    expect(gateBreaches({ ...clean, wallMs: 16 * 60_000 }, 4)
      .find((b) => b.key === 'wall')?.hard).toBe(true)
    expect(gateBreaches({ ...clean, specs: 661 }, 4)
      .find((b) => b.key === 'specs')?.hard).toBe(true)
    expect(gateBreaches({ ...clean, stats: { unexpected: 0, flaky: 6 } }, 4)
      .find((b) => b.key === 'flakes')?.hard).toBe(true)
    expect(gateBreaches({ ...clean, stats: { unexpected: 1, flaky: 0 } }, 4)
      .find((b) => b.key === 'red')?.hard).toBe(true)
  })

  it('单价与效率只是趋势告警，不拦退出码', () => {
    expect(gateBreaches({ ...clean, perSpecMs: 4_600 }, 4)
      .every((b) => b.hard === false)).toBe(true)
    expect(gateBreaches({ ...clean, efficiency: 2.0 }, 4)
      .every((b) => b.hard === false)).toBe(true)
  })
})
```

`frontend/test/unit/e2ePoolCore.spec.ts`：import 加 `poolGateOutcome`，文件末尾追加：

```ts
describe('poolGateOutcome（池的退化闸口）', () => {
  const rep = {
    specs: 600, wallMs: 7 * 60_000, perSpecMs: 3_000,
    efficiency: 3.0, stats: { unexpected: 0, flaky: 0 },
  }

  it('affected 的模块子集不判退化', () => {
    expect(poolGateOutcome(rep, 4, { fullRun: false })).toEqual({
      gated: false, hard: [], advisory: [], exitCode: 0,
    })
  })

  it('全量档的硬门槛参与退出码', () => {
    const out = poolGateOutcome({ ...rep, specs: 661 }, 4, { fullRun: true })
    expect(out.gated).toBe(true)
    expect(out.hard.map((b) => b.key)).toEqual(['specs'])
    expect(out.exitCode).toBe(1)
  })

  it('只有趋势告警时退 0', () => {
    const out = poolGateOutcome({ ...rep, perSpecMs: 4_600 }, 4, { fullRun: true })
    expect(out.hard).toEqual([])
    expect(out.advisory.map((b) => b.key)).toEqual(['perSpec'])
    expect(out.exitCode).toBe(0)
  })

  it('崩池轮不判退化', () => {
    const out = poolGateOutcome(
      { ...rep, verdict: 'VOID (infra)' }, 4, { fullRun: true })
    expect(out.hard).toEqual([])
    expect(out.exitCode).toBe(0)
  })
})
```

Run:
```bash
cd frontend && npx vitest run test/unit/e2eNightlyGates.spec.ts test/unit/e2ePoolCore.spec.ts
```
Expected: FAIL（`gateBreaches` / `poolGateOutcome` 未导出，阈值仍是 450）。

- [ ] **Step 2：改 `nightly-gates.mjs`**

保留 `isVoided` / `blockingReds` / `flakeTotal` / `hasRetries` 原实现；把 `THRESHOLDS` 与 `evaluateGates` 这一半改为：

```js
export const THRESHOLDS = {
  wallMs: 15 * 60_000,
  perSpecMs: 4_500,
  // 2026-11-28 `npx playwright test --list` 实测 612 例（含 2 条 setup）。
  // 旧 450 是 2026-10-15 的 384 例基线；按当前规模重标并留 ~8% 余量。
  specs: 660,
  flakes: 5,
  efficiencyFloorFactor: 0.7,
}

export const WALL_HARD_MIN_SLOTS = 4

/**
 * 退化判据的完整形状。`hard=true` 参与退出码；`hard=false` 只进结论账本
 * （趋势告警：单价与并行效率受争用/负载影响，单轮不足以判产品退化；
 * 墙钟在 slot 数不足时同样只是目标提示，见 `WALL_HARD_MIN_SLOTS`）。
 * @param {number} [slots=1] 本轮实际并行度（N），效率下限与墙钟硬判门槛都按它算
 */
export function gateBreaches(rep, slots = 1) {
  if (isVoided(rep)) return []
  const out = []
  if (rep.wallMs > THRESHOLDS.wallMs) {
    const wallHard = slots >= WALL_HARD_MIN_SLOTS
    out.push({ key: 'wall', hard: wallHard,
      message: `墙钟 ${(rep.wallMs / 60000).toFixed(1)}min > ${THRESHOLDS.wallMs / 60000}min`
        + `（目标闸门兼挂死探测；≥4 slot 硬判${wallHard ? '' : `，本轮 ${slots} slot 只告警`}）` })
  }
  if (rep.perSpecMs > THRESHOLDS.perSpecMs) {
    out.push({ key: 'perSpec', hard: false,
      message: `单价 ${(rep.perSpecMs / 1000).toFixed(2)}s/例 > ${THRESHOLDS.perSpecMs / 1000}s/例` })
  }
  if (rep.specs > THRESHOLDS.specs) {
    out.push({ key: 'specs', hard: true,
      message: `用例数 ${rep.specs} > ${THRESHOLDS.specs}` })
  }
  const flakes = flakeTotal(rep)
  if (flakes > THRESHOLDS.flakes) {
    out.push({ key: 'flakes', hard: true,
      message: `flake ${flakes} > ${THRESHOLDS.flakes}` })
  }
  const floor = THRESHOLDS.efficiencyFloorFactor * slots
  // 效率字段缺失 = 这轮不是并行产物（旧的串行 results.json），缺字段不等于违规
  if (rep.efficiency != null && !hasRetries(rep) && rep.efficiency < floor) {
    out.push({ key: 'efficiency', hard: false,
      message: `效率 ${rep.efficiency.toFixed(2)} < ${floor.toFixed(1)}（0.7×${slots} slot）—— 并行在空转，查拖尾或争用` })
  }
  const red = blockingReds(rep)
  if (red.count > 0) {
    out.push({ key: 'red', hard: true,
      message: `真红 ${red.confirmed}${red.unresolved ? ` + 悬而未决 ${red.unresolved}` : ''}（负载抖动已判级不计入）` })
  }
  return out
}

/** 兼容既有调用：只要人话消息。 */
export function evaluateGates(rep, slots) {
  return gateBreaches(rep, slots).map((b) => b.message)
}
```

- [ ] **Step 3：改 `pool-core.mjs`**

顶部加：

```js
import { gateBreaches, isVoided } from './nightly-gates.mjs'
```

文件末尾加：

```js
/**
 * 池的退化闸口。只有全量轮（调用方没给文件表）才套退化阈值；
 * affected 的模块子集用 specs/效率阈值会必然误报。
 */
export function poolGateOutcome(rep, slots, { fullRun }) {
  if (!fullRun || isVoided(rep)) {
    return { gated: !!fullRun, hard: [], advisory: [], exitCode: 0 }
  }
  const breaches = gateBreaches(rep, slots)
  const hard = breaches.filter((b) => b.hard)
  const advisory = breaches.filter((b) => !b.hard)
  return { gated: true, hard, advisory, exitCode: hard.length ? 1 : 0 }
}

/**
 * 池退出码链（Fix round C-1）：recheck 非空时**不能**先 return，否则
 * wall/specs/flakes 硬门槛永远不可达。顺序：VOID 3 → 真红 1 → 硬门槛 1
 * → 只剩负载抖动 0 → 原始 codes/unexpected。
 */
export function poolExitCode({ verdict, recheck, gate, codes = [], unexpected = 0 }) {
  if (verdict !== 'MEASURED') return 3
  if (recheck?.countsBlock) return 1
  if (gate?.exitCode) return 1
  if (recheck) return 0
  return codes.some((c) => c !== 0) ? 1 : (unexpected > 0 ? 1 : 0)
}
```

- [ ] **Step 4：接进 `scripts/e2e_pool.mjs`**

import 列表加 `poolGateOutcome, poolExitCode`。在 `if (only !== null) merged.partial = true` 之后、写 `merged.json` 之前加：

```js
  const gate = poolGateOutcome(merged, buckets.length, {
    fullRun: FILES.length === 0 && only === null,
  })
  merged.gate = { gated: gate.gated, hard: gate.hard, advisory: gate.advisory }
```

在既有汇总日志后加：

```js
  if (gate.hard.length) log(`门禁硬门槛未过：${gate.hard.map((b) => b.message).join('; ')}`)
  if (gate.advisory.length) log(`趋势告警（不拦）：${gate.advisory.map((b) => b.message).join('; ')}`)
```

退出码链改为单次调用（**不要**保留旧的 `if (recheck) return …` 链）：

```js
  return poolExitCode({ verdict, recheck, gate, codes, unexpected: merged.stats.unexpected })
```

- [ ] **Step 5：接进 `scripts/e2e_nightly.mjs`**

import 把 `evaluateGates` 换成 `gateBreaches`；`breach()` 改为：

```js
function breach(rep, slots = 1) {
  return gateBreaches(rep, slots)
}
```

`const breaches = breach(rep, slotsUsed)` 之后加 `const hard = breaches.filter((b) => b.hard)`。把：

```js
        } else if (breaches.length) {
          console.log(`⚠ DEGRADED: ${breaches.join('; ')}`)
        }
```

改为：

```js
        } else if (breaches.length) {
          console.log(`⚠ DEGRADED: ${breaches.map((b) => b.message).join('; ')}`)
        }
```

`series.push` 的 `result` 与 `breaches` 字段改为：

```js
          result: isVoided(rep)
            ? 'VOID-INFRA'
            : (blockingReds(rep).count > 0 || t1.status || unit.status || hard.length)
              ? 'FAILED' : 'PASSED',
          breaches: isVoided(rep) ? [] : breaches.map((b) => b.message),
          hardBreaches: isVoided(rep) ? [] : hard.map((b) => b.message),
```

`LATEST.md` 模板里阈值行与判级行改为：

```js
阈值：墙钟 ${THRESHOLDS.wallMs / 60000}min（目标兼挂死）· 单价 ${THRESHOLDS.perSpecMs / 1000}s/例（告警）· 用例 ${THRESHOLDS.specs} · flaky ${THRESHOLDS.flakes} · 效率 ≥${THRESHOLDS.efficiencyFloorFactor}×slot（告警）
判级：硬门槛 = 墙钟 / 用例数 / flaky / 真红；单价与效率只记趋势。真红与"复跑没验成"拦。崩池轮 verdict=VOID 不计退化。
```

- [ ] **Step 6：跑 T2 门禁单测**

Run:
```bash
cd frontend && npx vitest run test/unit/e2eNightlyGates.spec.ts test/unit/e2ePoolCore.spec.ts test/unit/e2eAffectedDecide.spec.ts
```
Expected: 三个文件全绿（`Tests … passed`）。

- [ ] **Step 7：更新测试门禁文档**

`docs/reference/testing-gates.md` 第 178 行那句改为：

```
墙钟 >12min、单价 >4.5s/例（告警）、效率 <0.7×N（告警）、用例 >660、flake >5。
硬门槛 = 墙钟 / 用例数 / flake / 真红，参与池与夜跑退出码；单价与效率只进趋势账本。
用例阈值 660 的依据：2026-11-28 `npx playwright test --list` 实测 612 例（含 2 条 setup），留 ~8% 余量。
```

- [ ] **Step 8：跑一次四槽全量，确认 `gate.hard` 为空**

先确认端口与孤儿进程：
```bash
netstat -ano | grep LISTENING | grep -E ':(2100[1-9]|2200[1-9]|8000|3000)\b' || true
```
Run（6–8 分钟；期间只读代码/写文档）：
```bash
node scripts/e2e_pool.mjs --slots=4
```
Expected: 末尾 `结论 MEASURED`；日志出现 `门禁硬门槛未过` 才算红；`tasks/e2e-pool/latest/merged.json` 的 `gate.hard` 为 `[]`，`gate.advisory` 可有条目。跑完释放端口。

- [ ] **Step 9：提交**

```bash
git add frontend/e2e/helpers/nightly-gates.mjs frontend/e2e/helpers/pool-core.mjs scripts/e2e_pool.mjs scripts/e2e_nightly.mjs frontend/test/unit/e2eNightlyGates.spec.ts frontend/test/unit/e2ePoolCore.spec.ts docs/reference/testing-gates.md
git commit -m "fix(gates): fail pool and nightly runs on hard degradation breaches"
```

---

## 批次 A 收口检查

- [ ] 后端：`python manage.py test apps.sftp.tests_download_fence apps.sftp.tests_download_dir test.backend.test_sftp_guards test.backend.test_batch_report_payload test.backend.test_correlation_scatter_low_cpk test.backend.test_duplicate_coordinates` → `OK`
- [ ] 前端：`cd frontend && npx vitest run` → 全绿
- [ ] 类型/构建：`cd frontend && npm run lint:e2e && npm run build` → 通过
- [ ] 定向 T3：`batch-export.spec.ts`、`cp-duplicate-coords.spec.ts` 各单跑一次全绿
- [ ] 全量池：`node scripts/e2e_pool.mjs --slots=4` → `MEASURED`，`gate.hard=[]`
- [ ] `git status --porcelain` 为空；批次 A 的 commit 都在本地，未 push

批次 A 全绿后，进入 `docs/superpowers/plans/2026-11-28-rc-governance-ux.md`。
