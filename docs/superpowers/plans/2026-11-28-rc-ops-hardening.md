# 批次 C：1.0 运维加固（OPS-02 / OPS-03 / OPS-04 / REL-02 / OPS-01）

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 补上 1.0 的运维闭环：作业队列上限与重启终态、media 备份命令、Electron 日志轮转、发布产物 SHA-256、Linux 目标拓扑资产与 CI 服务器形态 job。

**Architecture:** 先做代码型加固（C1–C5，全部带 T1/T2 用例），再做部署资产与 CI（C6–C7），最后统一跑批次门禁（C8）。所有改动不触碰批次 A 的 P0 逻辑；`docs/reference/server-deployment.md` 只追加 1.0 目标拓扑一节，不重写既有方案 A 的判断依据。

**Tech Stack:** Django management command、DRF、Electron 主进程 TS、Node ESM、systemd/nginx、GitHub Actions。

**Spec:** `docs/reference/release-readiness-1.0.md`（OPS-02 §4.9、OPS-03 §4.10、OPS-04 §4.14、REL-02 §4.15、OPS-01 §4.8）

**上级计划:** `docs/superpowers/plans/2026-11-28-release-readiness-1.0.md`

**前置:** 批次 B 已打 `v1.0.0-rc.1` tag；本批完成后 tag 需要前移到新的 RC SHA（批次 D 冻结时重打，或另打 `v1.0.0-rc.2`，见 C8）。

## 本批 Global Constraints

- 600 行：`apps/jobs/views.py` 当前 420 行，新增上限检查约 25 行；`electron/main.ts` 当前 598 行，必须把日志实现整体移出到新模块，不得在 `main.ts` 内加行。
- 删除/轮转脚本必须支持 `--dry-run`，且默认不删除非目标文件；`backup_media` 只删自己命名模式 `media-*.tar.gz` 的旧归档。
- 新增设置走环境变量 + `settings` 常量，不在视图里写死数字。
- 本批不动 `apps/jobs/tests_jobs.py` 的行数（846 行豁免是精确值）；新用例放 `apps/jobs/tests_queue_limits.py`。
- CI 改动需在允许 push 的分支/PR 上验证；本地只跑等价命令。
- 本批仍不 push；tag 处理见 C8。

---

## Task C1：OPS-03——作业队列上限（全局 + 单用户）

**Files:**
- Modify: `config/settings/base.py`
- Modify: `apps/jobs/views.py`
- Test: `apps/jobs/tests_queue_limits.py`（新建）

**Interfaces:**
- Produces:
  - `settings.JOBS_MAX_ACTIVE_TOTAL`（默认 32）
  - `settings.JOBS_MAX_ACTIVE_PER_USER`（默认 8）
  - `_active_job_limit_error(user) -> Response | None`（429 `job_quota_exceeded` / 503 `server_busy`）
- 超限时**不建 Job 行**，避免留下永远无人领取的 pending。

- [ ] **Step 1：写 T1 失败测试**

Create `apps/jobs/tests_queue_limits.py`:

```python
"""作业队列上限与超时语义（OPS-03）。

runner: ``manage.py test apps.jobs.tests_queue_limits``
"""

import io
import os
import shutil
import tempfile
from unittest import mock

from django.conf import settings
from django.contrib.auth import get_user_model
from django.test import TestCase, override_settings
from rest_framework.test import APITestCase

from apps.datafiles.models import DataFile
from apps.jobs import executor, monitor
from apps.jobs.models import Job

User = get_user_model()
DUMMY_CSV = 'Index_No,Dut_No,VOLT\n1,1,1.5\n'


class QueueLimitApiTests(APITestCase):
    def setUp(self):
        self.user = User.objects.create_user(username='queue_user', password='pw')
        self.other = User.objects.create_user(username='queue_other', password='pw')
        self.client.force_authenticate(self.user)
        self.tmp = tempfile.mkdtemp(prefix='jobs-queue-')
        self.addCleanup(shutil.rmtree, self.tmp, True)
        media = override_settings(MEDIA_ROOT=os.path.join(self.tmp, 'media'))
        media.enable()
        self.addCleanup(media.disable)

        path = os.path.join(self.tmp, 'f.csv')
        with open(path, 'w', encoding='utf-8') as fh:
            fh.write(DUMMY_CSV)
        self.row = DataFile.objects.create(
            owner=self.user, filename='f.csv', file_path=path,
            file_size=os.path.getsize(path), format_type='CTA8280F',
            file_type='single', status='ready')

        for name, value in (
                ('executor_available', True), ('submit', None)):
            patcher = mock.patch.object(executor, name, return_value=value)
            patcher.start()
            self.addCleanup(patcher.stop)

    def _post(self):
        return self.client.post(
            '/api/v1/jobs/export_excel/',
            {'file_id': self.row.id, 'params': ['VOLT']},
            format='json')

    def _active(self, owner, count, status='running'):
        return [
            Job.objects.create(owner=owner, kind='export_excel',
                               status=status, params={})
            for _ in range(count)
        ]

    def test_per_user_limit_returns_429_without_creating_a_job(self):
        self._active(self.user, settings.JOBS_MAX_ACTIVE_PER_USER)
        before = Job.objects.count()
        resp = self._post()
        self.assertEqual(resp.status_code, 429, getattr(resp, 'data', resp))
        self.assertEqual(resp.data['code'], 'job_quota_exceeded')
        self.assertEqual(Job.objects.count(), before)

    def test_global_limit_returns_503(self):
        self._active(self.other, 2)
        with override_settings(JOBS_MAX_ACTIVE_TOTAL=2):
            resp = self._post()
        self.assertEqual(resp.status_code, 503, getattr(resp, 'data', resp))
        self.assertEqual(resp.data['code'], 'server_busy')

    def test_recovery_after_a_job_finishes(self):
        jobs = self._active(self.user, settings.JOBS_MAX_ACTIVE_PER_USER)
        self.assertEqual(self._post().status_code, 429)
        jobs[0].status = 'done'
        jobs[0].save(update_fields=['status'])
        resp = self._post()
        self.assertEqual(resp.status_code, 202, getattr(resp, 'data', resp))


class TimeoutSemanticsTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(username='timeout_user', password='pw')

    def test_timeout_declares_waiting_stopped_not_computation_cancelled(self):
        job = Job.objects.create(owner=self.user, kind='export_excel',
                                 status='running', params={})
        future = mock.Mock()
        future.cancel.return_value = False
        monitor._timed_out(job.id, future, 1800, {job.id: object()})
        job.refresh_from_db()
        self.assertEqual(job.status, 'error')
        self.assertIn('停止等待', job.error)
        self.assertNotIn('已中止', job.error)
```

- [ ] **Step 2：跑测试确认失败**

Run:
```bash
python manage.py test apps.jobs.tests_queue_limits --verbosity=1
```
Expected: `QueueLimitApiTests` FAIL（现在会建行并返回 202）；`TimeoutSemanticsTests` FAIL（错误文案仍是「已中止」）。

- [ ] **Step 3：加设置**

在 `config/settings/base.py` 的 SFTP 设置附近加：

```python
# 作业队列上限（OPS-03）：超限在提交侧拒绝，不建 pending 行。
# 单进程服务器默认 32 条在飞 / 单用户 8 条；按目标机内存与磁盘水位调整。
JOBS_MAX_ACTIVE_TOTAL = max(
    1, int(os.environ.get('LQDP_JOBS_MAX_ACTIVE_TOTAL', '32')))
JOBS_MAX_ACTIVE_PER_USER = max(
    1, int(os.environ.get('LQDP_JOBS_MAX_ACTIVE_PER_USER', '8')))
```

- [ ] **Step 4：加视图守卫**

`apps/jobs/views.py` 顶部 import 加：

```python
from django.conf import settings
```

在 `_timeout_seconds` 之前加：

```python
ACTIVE_JOB_STATUSES = ('pending', 'running')


def _active_job_limit_error(user):
    """提交前的队列准入：单用户上限 → 429，全局上限 → 503。

    在**建 Job 行之前**判定：超限请求不该留下没人会领取的 pending 行。
    """
    per_user = settings.JOBS_MAX_ACTIVE_PER_USER
    mine = Job.objects.filter(
        owner=user, status__in=ACTIVE_JOB_STATUSES).count()
    if mine >= per_user:
        return error_response(
            'job_quota_exceeded',
            f'当前账号排队/运行中的作业已达上限（{per_user}），请等待完成后再提交',
            429)
    total_limit = settings.JOBS_MAX_ACTIVE_TOTAL
    total = Job.objects.filter(status__in=ACTIVE_JOB_STATUSES).count()
    if total >= total_limit:
        return error_response('server_busy', '服务器作业队列已满，请稍后重试', 503)
    return None
```

在三个提交路径的 `Job.objects.create(...)` **之前**各加：

```python
        limit_error = _active_job_limit_error(request.user)
        if limit_error is not None:
            return limit_error
```

位置：
- `_submit_wafer_maps`：`stamp = timezone.localtime(...)` 之前；
- `_submit_export`：`job = Job.objects.create(...)` 之前（分组校验之后）；
- `_submit_sftp`：`remote_path` 非空校验之后、`timeout_sec` 读取之前（超限不做 SFTP 连接）。

- [ ] **Step 5：改超时文案**

`apps/jobs/monitor.py` 的 `_timed_out`：

```python
    logger.warning(
        'job %s timed out after %s s; waiting stopped, computation may continue',
        job_id, timeout)
    Job.objects.filter(pk=job_id, status='running').update(
        status='error',
        error=f'超时 {timeout // 60} 分钟，已停止等待（后台计算可能继续）',
        finished_at=timezone.now())
```

同步把该文件里「超时 N 分钟，已中止」的注释改为「已停止等待」；`apps/jobs/executor.py:470` 注释里的同一句也改。

`test/backend/job_cancel_fixtures.py` 的 `timeout_text` 改为：

```python
def timeout_text(seconds):
    """看门狗判死那句人话的口径（与 `_timed_out` 同形状，别在这里改写它）。"""
    return f'超时 {seconds // 60} 分钟，已停止等待（后台计算可能继续）'
```

- [ ] **Step 6：跑测试**

Run:
```bash
python manage.py test apps.jobs.tests_queue_limits test.backend.test_job_cancel test.backend.test_job_terminal_ownership --verbosity=1
```
Expected: 全 `OK`；超时相关既有用例改用 `timeout_text` 后仍绿。

- [ ] **Step 7：提交**

```bash
git add config/settings/base.py apps/jobs/views.py apps/jobs/monitor.py apps/jobs/executor.py test/backend/job_cancel_fixtures.py apps/jobs/tests_queue_limits.py
git commit -m "feat(jobs): cap the active queue and state timeout semantics honestly"
```

---

## Task C2：OPS-03——重启后 pending 与 running 都收敛

**Files:**
- Modify: `apps/jobs/apps.py`
- Modify: `apps/jobs/tests_jobs.py`（只改断言，不增行）

**Interfaces:**
- `mark_interrupted_jobs()` 同时把 `running` 与 `pending` 置为 `error`，返回两者行数之和；两条错误文案都以「进程重启」开头。

- [ ] **Step 1：改实现**

`apps/jobs/apps.py` 模块 docstring 改为：

```python
"""`apps.jobs` 的 AppConfig。

进程重启（打包版被杀、部署重启、崩溃自恢复）后，`running` 与 `pending` 的作业
都没有任何东西会再来改它——前端会永远轮询一个已经死掉的作业。启动时统一判成
`error`，让重试按钮出现。单进程部署里，启动那一刻本进程不可能持有任何 pending，
所以「启动时仍 pending」只可能是上一个进程留下的孤儿。

为什么不在 `ready()` 里直接查库：Django 会对「app 初始化期访问数据库」发
`RuntimeWarning`，而且 `makemigrations` / `test` 这些离线命令根本没有僵尸要收。
所以 `ready()` 只在**服务启动路径**上调度它，判据取「默认执行、只跳过点名的离线命令」——
方向必须是 fail-safe：认不出来的命令也要清僵尸，宁可多做一次无害 UPDATE，
也不要留一个永远 running 的作业。
"""
```

`mark_interrupted_jobs()` 的 try 块改为：

```python
    try:
        # 首次启动（还没 migrate）时表不存在 —— 那不是错误，是还没建库。
        now = timezone.now()
        running = Job.objects.filter(status='running').update(
            status='error', error='进程重启，作业中断，请重试', finished_at=now)
        pending = Job.objects.filter(status='pending').update(
            status='error', error='进程重启，排队作业未执行，请重试',
            finished_at=now)
        return running + pending
    except (OperationalError, ProgrammingError):
        return 0
```

- [ ] **Step 2：改既有断言（不增行）**

`apps/jobs/tests_jobs.py` 的 `test_running_jobs_are_marked_error_on_boot` 中：

```python
        # pending 不判死：它还没被领取，重启后照常可执行
        queued.refresh_from_db()
        self.assertEqual(queued.status, 'pending')
```

替换为：

```python
        queued.refresh_from_db()
        self.assertEqual(queued.status, 'error')
        self.assertIn('重启', queued.error)
```

同时把测试方法 docstring 改为「进程重启后 running 与 pending 都是僵尸」。

- [ ] **Step 3：跑测试**

Run:
```bash
python manage.py test apps.jobs.tests_jobs --verbosity=1
cd frontend && npx vitest run test/unit/lineLimit.spec.ts
```
Expected: 后端 `OK`；`tests_jobs.py` 行数仍 ≤846，lineLimit 通过。

- [ ] **Step 4：提交**

```bash
git add apps/jobs/apps.py apps/jobs/tests_jobs.py
git commit -m "fix(jobs): converge orphaned pending jobs on boot"
```

---

## Task C3：OPS-02——media 备份命令与调度单元

**Files:**
- Create: `apps/common/management/commands/backup_media.py`
- Test: `test/backend/test_backup_media.py`（新建）
- Create: `deploy/lqdp-backup-media.service`、`deploy/lqdp-backup-media.timer`
- Modify: `deploy/README.md`

**Interfaces:**
- `manage.py backup_media [--dest DIR] [--keep N] [--dry-run]`
- 归档名 `media-YYYYmmddHHMMSS.tar.gz`，根为 `media/`；排除 `media/temp/`；输出 `sha256=`；只轮转自己命名的归档。

- [ ] **Step 1：写失败测试**

Create `test/backend/test_backup_media.py`:

```python
"""media 备份命令（OPS-02）：全量 media、排除 temp、轮转、dry-run。

runner: ``manage.py test test.backend.test_backup_media``
"""

import io
import shutil
import tarfile
import tempfile
from pathlib import Path

from django.core.management import call_command
from django.test import SimpleTestCase, override_settings


class BackupMediaTests(SimpleTestCase):
    def setUp(self):
        self.root = tempfile.mkdtemp(prefix='backup-media-')
        self.addCleanup(shutil.rmtree, self.root, True)
        self.media = Path(self.root) / 'media'
        (self.media / 'data').mkdir(parents=True)
        (self.media / 'jobs' / '1').mkdir(parents=True)
        (self.media / 'temp').mkdir(parents=True)
        (self.media / 'data' / 'a.csv').write_text('a', encoding='utf-8')
        (self.media / 'jobs' / '1' / 'x.xlsx').write_bytes(b'x')
        (self.media / 'temp' / 'scratch.bin').write_bytes(b's')
        self.dest = Path(self.root) / 'backups'
        override = override_settings(
            MEDIA_ROOT=str(self.media), BASE_DIR=self.root)
        override.enable()
        self.addCleanup(override.disable)

    def _run(self, **kwargs):
        out = io.StringIO()
        call_command('backup_media', dest=str(self.dest), stdout=out, **kwargs)
        return out.getvalue()

    def _archives(self):
        return sorted(self.dest.glob('media-*.tar.gz'))

    def test_archive_contains_media_but_not_temp(self):
        out = self._run()
        archives = self._archives()
        self.assertEqual(len(archives), 1)
        self.assertIn('sha256=', out)
        with tarfile.open(archives[0], 'r:gz') as tar:
            names = set(tar.getnames())
        self.assertIn('media/data/a.csv', names)
        self.assertIn('media/jobs/1/x.xlsx', names)
        self.assertFalse(any('temp/scratch.bin' in n for n in names))

    def test_rotation_keeps_the_newest_archives(self):
        self.dest.mkdir(parents=True)
        for stamp in ('20260101000000', '20260102000000'):
            (self.dest / f'media-{stamp}.tar.gz').write_bytes(b'old')
        self._run(keep='1')
        archives = [p.name for p in self._archives()]
        self.assertEqual(len(archives), 1)
        self.assertGreater(archives[0], 'media-20260102000000.tar.gz')

    def test_dry_run_creates_nothing(self):
        out = self._run(dry_run=True)
        self.assertIn('dry-run', out)
        self.assertEqual(self._archives(), [])
```

Run:
```bash
python manage.py test test.backend.test_backup_media --verbosity=1
```
Expected: `CommandError: Unknown command: 'backup_media'`（FAIL）。

- [ ] **Step 2：实现命令**

Create `apps/common/management/commands/backup_media.py`:

```python
"""备份 MEDIA_ROOT（浏览器上传、SFTP 取回、作业产物）为 tar.gz。

    python manage.py backup_media                     # 备到 <BASE_DIR>/backups
    python manage.py backup_media --dest /srv/bak --keep 7
    python manage.py backup_media --dry-run           # 只打印目标路径

保留份数优先级：``--keep`` > ``LQDP_BACKUP_MEDIA_KEEP`` > 7。
只轮转本命令命名的 ``media-*.tar.gz``，不碰 ``backup_db`` 的三件套。
``media/temp/`` 是导出中间物，排除；``media/data/`` 与 ``media/jobs/`` 全量入包。
"""

import hashlib
import os
import tarfile
from datetime import datetime, timezone
from pathlib import Path

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open('rb') as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b''):
            digest.update(chunk)
    return digest.hexdigest()


class Command(BaseCommand):
    help = '把 MEDIA_ROOT 打包为 tar.gz（排除 temp/），并轮转保留份数'

    def add_arguments(self, parser):
        parser.add_argument('--dest', default=None,
                            help='备份目录，默认 <BASE_DIR>/backups（必须是本地盘）')
        parser.add_argument('--keep', default=None,
                            help='保留最近几份，默认 7（或 LQDP_BACKUP_MEDIA_KEEP）')
        parser.add_argument('--dry-run', action='store_true',
                            help='只打印目标路径，不写文件、不轮转')

    def handle(self, *args, **options):
        media = Path(settings.MEDIA_ROOT)
        if not media.is_dir():
            raise CommandError(f'MEDIA_ROOT 不存在或不是目录：{media}')
        dest = Path(options['dest'] or (Path(settings.BASE_DIR) / 'backups'))
        keep = max(1, int(options['keep'] or os.environ.get(
            'LQDP_BACKUP_MEDIA_KEEP', '7')))
        stamp = datetime.now(timezone.utc).strftime('%Y%m%d%H%M%S')
        archive = dest / f'media-{stamp}.tar.gz'

        if options['dry_run']:
            self.stdout.write(f'[backup_media] dry-run: {archive}')
            return
        try:
            dest.mkdir(parents=True, exist_ok=True)
        except OSError as exc:
            raise CommandError(f'备份目录创建失败（{dest}）：{exc}')

        def _filter(info):
            parts = Path(info.name).parts
            if len(parts) >= 2 and parts[1] == 'temp':
                return None
            return info

        try:
            with tarfile.open(archive, 'w:gz') as tar:
                tar.add(str(media), arcname='media', filter=_filter)
            digest = _sha256(archive)
        except (OSError, tarfile.TarError) as exc:
            raise CommandError(f'media 备份失败（上一份备份保持不动）：{exc}')

        deleted = []
        for old in sorted(dest.glob('media-*.tar.gz'))[:-keep]:
            try:
                old.unlink()
                deleted.append(old)
            except OSError as exc:
                raise CommandError(f'轮转删除失败（{old}）：{exc}')

        self.stdout.write(self.style.SUCCESS(
            f'[backup_media] {archive}（{archive.stat().st_size // 1024} KB）'
            f' sha256={digest}'))
        self.stdout.write(f'[backup_media] 保留最近 {keep} 份，本次删除 {len(deleted)} 份')
        for old in deleted:
            self.stdout.write(f'[backup_media]   删 {old.name}')
```

- [ ] **Step 3：跑测试**

Run:
```bash
python manage.py test test.backend.test_backup_media --verbosity=1
```
Expected: `Ran 3 / OK`。

- [ ] **Step 4：加 systemd 单元**

Create `deploy/lqdp-backup-media.service`:

```ini
[Unit]
Description=LQ-DataPrase media 备份（一次性）

[Service]
Type=oneshot
User=lqdp
Group=lqdp
WorkingDirectory=/srv/lqdp-src
EnvironmentFile=/etc/lqdp/server.env
ExecStart=/srv/lqdp-src/.venv/bin/python manage.py backup_media --dest /srv/lqdp-backup --keep 7
```

Create `deploy/lqdp-backup-media.timer`:

```ini
[Unit]
Description=LQ-DataPrase media 每日备份

[Timer]
OnCalendar=*-*-* 03:50:00
Persistent=true

[Install]
WantedBy=timers.target
```

在 `deploy/README.md` 的安装表加入两行，并在安装命令块加：

```bash
install -m 644 deploy/lqdp-backup-media.service /etc/systemd/system/lqdp-backup-media.service
install -m 644 deploy/lqdp-backup-media.timer /etc/systemd/system/lqdp-backup-media.timer
systemctl enable --now lqdp-backup-media.timer
systemctl start lqdp-backup-media.service
journalctl -u lqdp-backup-media.service --no-pager
```

- [ ] **Step 5：提交**

```bash
git add apps/common/management/commands/backup_media.py test/backend/test_backup_media.py deploy/lqdp-backup-media.service deploy/lqdp-backup-media.timer deploy/README.md
git commit -m "feat(ops): back up media with a rotated tar.gz command"
```

---

## Task C4：OPS-04——Electron 日志轮转与可运维性手册

**Files:**
- Create: `electron/log-file.ts`
- Modify: `electron/main.ts`（整体移出日志实现，腾出 600 行余量）
- Create: `frontend/test/unit/electronLogRotation.spec.ts`
- Create: `docs/reference/observability-1.0.md`

**Interfaces:**
- `createFileLogger({ logDir: string | (() => string), maxBytes?: number, keep?: number }) -> (level: string, args: unknown[]) => void`
- 默认 `maxBytes = 5 * 1024 * 1024`、`keep = 3`；轮转文件 `main.log.1 … main.log.3`。

- [ ] **Step 1：写 T2 失败测试**

Create `frontend/test/unit/electronLogRotation.spec.ts`:

```ts
import {
  existsSync, mkdtempSync, readFileSync, rmSync,
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createFileLogger } from '../../../electron/log-file'

const dirs: string[] = []
function tmpDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'lqdp-log-'))
  dirs.push(dir)
  return dir
}

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true })
})

describe('Electron 主进程日志轮转', () => {
  it('超过上限时轮转并只保留 keep 份', () => {
    const dir = tmpDir()
    const log = createFileLogger({ logDir: dir, maxBytes: 32, keep: 2 })

    for (let i = 0; i < 10; i++) {
      log('INFO', [`line-${i}-` + 'x'.repeat(20)])
    }

    expect(existsSync(path.join(dir, 'main.log'))).toBe(true)
    expect(existsSync(path.join(dir, 'main.log.1'))).toBe(true)
    expect(existsSync(path.join(dir, 'main.log.2'))).toBe(true)
    expect(existsSync(path.join(dir, 'main.log.3'))).toBe(false)
    expect(readFileSync(path.join(dir, 'main.log'), 'utf-8')).toContain('line-9')
  })

  it('目录不存在时自己创建，日志永不抛错', () => {
    const dir = path.join(tmpDir(), 'nested', 'logs')
    const log = createFileLogger({ logDir: () => dir, maxBytes: 1024, keep: 1 })
    log('ERROR', [new Error('boom')])
    expect(readFileSync(path.join(dir, 'main.log'), 'utf-8')).toContain('boom')
  })
})
```

Run:
```bash
cd frontend && npx vitest run test/unit/electronLogRotation.spec.ts
```
Expected: FAIL（`electron/log-file.ts` 不存在）。

- [ ] **Step 2：实现日志模块**

Create `electron/log-file.ts`:

```ts
import fs from 'node:fs'
import path from 'node:path'

export const DEFAULT_MAX_BYTES = 5 * 1024 * 1024
export const DEFAULT_KEEP = 3

export interface FileLoggerOptions {
  logDir: string | (() => string)
  maxBytes?: number
  keep?: number
}

function formatLogMessage(level: string, args: unknown[]): string {
  const message = args
    .map((a) => {
      if (a instanceof Error) {
        return `${a.message}\n${a.stack ?? ''}`
      }
      if (typeof a === 'object' && a !== null) {
        try {
          return JSON.stringify(a)
        } catch {
          return String(a)
        }
      }
      return String(a)
    })
    .join(' ')
  return `[${new Date().toISOString()}] [${level}] ${message}\n`
}

/** 超过 maxBytes 时把 main.log 滚到 .1，旧档顺移，最旧的一份删除。 */
function rotate(file: string, maxBytes: number, keep: number): void {
  let size = 0
  try {
    size = fs.statSync(file).size
  } catch {
    return
  }
  if (size < maxBytes) return
  try {
    fs.rmSync(`${file}.${keep}`, { force: true })
  } catch {
    // 最旧档删不掉也不能影响写日志
  }
  for (let i = keep - 1; i >= 1; i--) {
    try {
      fs.renameSync(`${file}.${i}`, `${file}.${i + 1}`)
    } catch {
      // 源档不存在
    }
  }
  try {
    fs.renameSync(file, `${file}.1`)
  } catch {
    // 忍痛丢弃本轮轮转，下一次 append 继续写原文件
  }
}

export function createFileLogger({
  logDir,
  maxBytes = DEFAULT_MAX_BYTES,
  keep = DEFAULT_KEEP,
}: FileLoggerOptions): (level: string, args: unknown[]) => void {
  let file = ''
  const resolveDir = () => (typeof logDir === 'function' ? logDir() : logDir)

  return (level: string, args: unknown[]) => {
    try {
      if (!file) {
        const dir = resolveDir()
        fs.mkdirSync(dir, { recursive: true })
        file = path.join(dir, 'main.log')
      }
      rotate(file, maxBytes, keep)
      fs.appendFileSync(file, formatLogMessage(level, args))
    } catch {
      // Logging must never crash the app.
    }
  }
}
```

- [ ] **Step 3：把 main.ts 的日志实现换掉**

`electron/main.ts`：

1. 在 `import type { ClientConfig } from './client-config'` 后加：
```ts
import { createFileLogger } from './log-file'
```
2. 删除从 `let LOG_FILE = ''` 到 `function logToFile(...)` 结束的整段（约 64–99 行，含注释与 `formatLogMessage`），替换为：
```ts
const logToFile = createFileLogger({
  logDir: () => path.join(app.getPath('userData'), 'logs'),
})
```
3. 保留其后的 `const originalLog = console.log` 与三个 console 包装不变。

Run:
```bash
cd frontend && npx vitest run test/unit/electronLogRotation.spec.ts test/unit/appShutdown.spec.ts
npm run electron:build:ts
cd .. && wc -l electron/main.ts
```
Expected: vitest 全绿；`electron:build:ts` 无 TS 诊断；`main.ts` 行数 < 600。

- [ ] **Step 4：写可运维性手册**

Create `docs/reference/observability-1.0.md`:

```markdown
# LQ-DataPrase 1.0 可运维性手册

- 适用：`1.0.0-rc.1` 及后续 1.0.x
- 依据：`docs/reference/release-readiness-1.0.md` OPS-04

## 1. 日志

| 形态 | 位置 | 轮转 |
|---|---|---|
| Electron 主进程 | `%APPDATA%/LQ-DataPrase/logs/main.log` | 内置：5MB × 3 份（`main.log`、`main.log.1…3`） |
| Linux 后端 | journald（`journalctl -u lqdp`） | 由 `/etc/systemd/journald.conf` 的 `SystemMaxUse` 控制，建议 1G |
| nginx | `/var/log/nginx/` | 发行版 logrotate 默认 |

诊断入口：
```bash
journalctl -u lqdp --since "24 hours ago" --no-pager
journalctl -u lqdp-backup.service --since "7 days ago" --no-pager
journalctl -u lqdp-backup-media.service --since "7 days ago" --no-pager
```

## 2. 水位与告警

| 指标 | 告警线 | 检查命令 | 责任人 |
|---|---|---|---|
| 磁盘使用率 | ≥ 80% | `df -h /srv/lqdp` | 服务器管理员 |
| 备份产物年龄 | > 26 小时无新档 | `ls -lt /srv/lqdp-backup` | 服务器管理员 |
| `GET /api/v1/health/` | 非 200 | `curl -fsS http://127.0.0.1:8000/api/v1/health/` | 服务器管理员 |
| 准入拒绝 | `last_reason=queue` 连续出现 | `curl -fsS http://127.0.0.1:8000/api/v1/metrics/` | 应用负责人 |
| 作业超时 | 单日 > 3 条 | `journalctl -u lqdp | grep 'timed out'` | 应用负责人 |
| SFTP 取回文件保留期 | 建议 30 天 | 管理员每月按批次清理；1.0 不自动删除 | 应用负责人 |

1.0 不内置告警通道：由服务器现有监控（Uptime Kuma / Zabbix / 机房巡检）消费上表命令；
告警接收人与发布/回滚/备份恢复/SFTP 密钥责任人写在同一张值班表里，随部署交付。
SFTP 取回文件的保留期是**人工策略**：1.0 不提供按来源自动清理的命令（`DataFile` 尚无
来源字段），管理员按批次删除或在磁盘水位 ≥80% 时优先清理最旧批次；这条限制写在
`release-1.0-scope.md` 的「已知限制」里。

## 3. 故障处置顺序

1. `systemctl status lqdp` 与 `journalctl -u lqdp -n 200`。
2. `curl -fsS http://127.0.0.1:8000/api/v1/health/`。
3. 磁盘水位、备份日志、`df -h`。
4. 崩溃自愈失败时：`systemctl restart lqdp`；仍失败按 `server-deployment.md` 回滚。
```

- [ ] **Step 5：提交**

```bash
git add electron/log-file.ts electron/main.ts frontend/test/unit/electronLogRotation.spec.ts docs/reference/observability-1.0.md
git commit -m "feat(electron): rotate the main-process log and document 1.0 ops"
```

---

## Task C5：REL-02——发布产物 SHA-256 与手动升级策略

**Files:**
- Create: `scripts/hash-release-artifacts.mjs`
- Create: `frontend/test/unit/releaseHash.spec.ts`
- Modify: `docs/reference/version-management.md`

**Interfaces:**
- `collectArtifactNames(names: string[]) -> string[]`（只认 `LQ-DataPrase-*-Setup.exe` / `*-win.zip`）
- `formatSums(entries: [name, hash][]) -> string`（`<hash>  <name>\n`）
- `sha256File(file: string) -> string`
- CLI：`node scripts/hash-release-artifacts.mjs [outDir]` → 写 `out/SHA256SUMS.txt`

- [ ] **Step 1：写 T2 失败测试**

Create `frontend/test/unit/releaseHash.spec.ts`:

```ts
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  collectArtifactNames, formatSums, sha256File,
} from '../../../scripts/hash-release-artifacts.mjs'

const dirs: string[] = []
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true })
})

describe('发布产物哈希', () => {
  it('只挑安装包/便携包并按名排序', () => {
    const names = [
      'LQ-DataPrase-1.0.0-rc.1-win.zip',
      'builder-debug.yml',
      'LQ-DataPrase-1.0.0-rc.1-Setup.exe',
      'LQ-DataPrase-1.0.0-rc.1-Setup.exe.blockmap',
    ]
    expect(collectArtifactNames(names)).toEqual([
      'LQ-DataPrase-1.0.0-rc.1-Setup.exe',
      'LQ-DataPrase-1.0.0-rc.1-win.zip',
    ])
  })

  it('SHA256SUMS 每行两个空格分隔，末尾换行', () => {
    expect(formatSums([['a.exe', 'abc'], ['b.zip', 'def']]))
      .toBe('abc  a.exe\ndef  b.zip\n')
  })

  it('sha256File 与已知值一致', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'lqdp-hash-'))
    dirs.push(dir)
    const file = path.join(dir, 'abc.txt')
    writeFileSync(file, 'abc')
    expect(sha256File(file))
      .toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  })
})
```

Run:
```bash
cd frontend && npx vitest run test/unit/releaseHash.spec.ts
```
Expected: FAIL（模块不存在）。

- [ ] **Step 2：实现脚本**

Create `scripts/hash-release-artifacts.mjs`:

```js
#!/usr/bin/env node
/**
 * 发布产物 SHA-256 清单（REL-02）。
 *
 *   node scripts/hash-release-artifacts.mjs            # 读仓库 out/
 *   node scripts/hash-release-artifacts.mjs D:\dist    # 读指定目录
 *
 * 只认 electron-builder 的 artifactName：LQ-DataPrase-<version>-Setup.exe / -win.zip。
 * 输出 <outDir>/SHA256SUMS.txt，格式与 sha256sum 兼容（两个空格分隔）。
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ARTIFACT = /^LQ-DataPrase-.+-(Setup\.exe|win\.zip)$/

export function collectArtifactNames(names) {
  return names.filter((name) => ARTIFACT.test(name)).sort()
}

export function formatSums(entries) {
  return entries.map(([name, hash]) => `${hash}  ${name}`).join('\n') + '\n'
}

export function sha256File(file) {
  const digest = crypto.createHash('sha256')
  digest.update(fs.readFileSync(file))
  return digest.digest('hex')
}

const SELF = fileURLToPath(import.meta.url)
if (process.argv[1] && path.resolve(process.argv[1]) === SELF) {
  const root = path.resolve(path.dirname(SELF), '..')
  const outDir = process.argv[2] || path.join(root, 'out')
  const names = collectArtifactNames(fs.readdirSync(outDir))
  if (!names.length) {
    console.error(`[hash-release] 未找到安装包：${outDir}`)
    process.exit(1)
  }
  const entries = names.map((name) => [name, sha256File(path.join(outDir, name))])
  const text = formatSums(entries)
  fs.writeFileSync(path.join(outDir, 'SHA256SUMS.txt'), text, 'utf-8')
  console.log(text)
}
```

Run:
```bash
cd frontend && npx vitest run test/unit/releaseHash.spec.ts
```
Expected: `Tests 3 passed`。

- [ ] **Step 3：补版本管理规范**

在 `docs/reference/version-management.md` 末尾追加：

```markdown
## RC / GA 流程（1.0 起）

1. **范围冻结**：`docs/reference/release-1.0-scope.md` 的 P0/P1 全部完成，开发中入口清零。
2. **RC 版本**：`frontend/package.json` 用 `1.0.0-rc.N`；同步 `package-lock.json` 与 `pyproject.toml`。
3. **固定 SHA**：干净工作树上跑完技术门（后端全套 / vitest / build / lint:e2e / intro-check / 四槽池），把 SHA 写回范围台账。
4. **打 tag**：`git tag -a v1.0.0-rc.N -m "LQ-DataPrase 1.0.0-rc.N"`；tag 只建本地，push 由负责人决定。
5. **证据**：日志、`merged.json`、skip 清单、安装包哈希、Linux/Windows 验收记录归档到 `tasks/release-1.0/<rc>/`。
6. **GA**：零 P0、零未签认 P1、回滚演练通过、观察期与回退触发条件明确后，版本改为 `1.0.0` 重新走 1–5。

## 产物哈希与分发

```bash
npm run dist:win
node scripts/hash-release-artifacts.mjs
# 产出 out/SHA256SUMS.txt，随安装包一起分发
```

公网分发前需评估代码签名；1.0 面向内网 / 共享盘分发，接受 SmartScreen 提示，发布说明必须写明：
- 手动升级频率：每个 RC/GA 由管理员统一下发；
- 公告责任人：应用负责人；
- 回退方式：保留上一版安装包与 `backup_db` / `backup_media` 产物，按 `docs/reference/server-deployment.md` 回滚。
```

- [ ] **Step 4：提交**

```bash
git add scripts/hash-release-artifacts.mjs frontend/test/unit/releaseHash.spec.ts docs/reference/version-management.md
git commit -m "feat(release): emit SHA-256 sums and document RC/GA handling"
```

---

## Task C6：OPS-01——Linux 目标拓扑：systemd + nginx TLS

**Files:**
- Modify: `deploy/lqdp.service`
- Create: `deploy/nginx-lqdp.conf.example`
- Modify: `deploy/server.env.example`
- Modify: `deploy/README.md`
- Modify: `docs/reference/server-deployment.md`

**Interfaces:**
- 进程模型仍是方案 A（`standalone.py`），但只绑回环 `127.0.0.1:8000`；对外由 nginx TLS 反代。
- `proxy_buffering off` 保 SSE 进度流；`proxy_read_timeout 3600s` 覆盖长作业轮询/下载。

- [ ] **Step 1：改 systemd 绑定**

`deploy/lqdp.service` 的 `ExecStart` 改为：

```ini
ExecStart=/srv/lqdp-src/.venv/bin/python standalone.py --host 127.0.0.1 --port 8000
```

- [ ] **Step 2：加 nginx 模板**

Create `deploy/nginx-lqdp.conf.example`:

```nginx
# LQ-DataPrase 1.0 目标拓扑：nginx TLS 反代 → systemd standalone（127.0.0.1:8000）
# 安装到 /etc/nginx/conf.d/lqdp.conf；证书路径按现场替换。
server {
    listen 80;
    server_name lqdp.example.internal;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl http2;
    server_name lqdp.example.internal;

    ssl_certificate     /etc/nginx/certs/lqdp.crt;
    ssl_certificate_key /etc/nginx/certs/lqdp.key;
    ssl_protocols TLSv1.2 TLSv1.3;

    # 浏览器上传 ZIP/CSV 与作业产物下载；按现场最大上传调整。
    client_max_body_size 2g;

    location / {
        proxy_pass http://127.0.0.1:8000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        # SSE 进度流（SFTP 下载 / 作业）不能被 nginx 缓冲，否则进度会整段卡住。
        proxy_buffering off;
        proxy_read_timeout 3600s;
    }
}
```

- [ ] **Step 3：同步环境模板**

`deploy/server.env.example` 的 `DJANGO_ALLOWED_HOSTS` 改为：

```bash
DJANGO_ALLOWED_HOSTS=lqdp.example.internal,127.0.0.1
```

并加一行注释：

```bash
# 必须与 nginx server_name 一致；生产禁止填 *（除非显式 LQDP_ALLOW_WILDCARD_HOSTS=1）
```

- [ ] **Step 4：写 1.0 安装与验收正文**

在 `docs/reference/server-deployment.md` 顶部标题改为：

```markdown
# 服务器形态部署指南（局域网 · 单进程 · nginx TLS 反代）
```

在 §6 之后追加：

```markdown
## 9. 1.0 RC 目标拓扑（2026-11-28 定）

**进程模型不变（方案 A），对外增加 nginx TLS。** 目标机全新安装按本节执行；§1–§6 的
环境变量、字体与备份判断仍然适用。

### 9.1 安装顺序

```bash
# 1) 代码与虚拟环境（略，见 §3）
# 2) 后端只绑回环
install -m 644 deploy/lqdp.service /etc/systemd/system/lqdp.service
systemctl daemon-reload
systemctl enable --now lqdp

# 3) nginx 与证书
install -m 644 deploy/nginx-lqdp.conf.example /etc/nginx/conf.d/lqdp.conf
$EDITOR /etc/nginx/conf.d/lqdp.conf            # 改 server_name 与证书路径
nginx -t && systemctl reload nginx

# 4) 防火墙只放 80/443；8000 不对外
ufw allow 80/tcp
ufw allow 443/tcp
ufw deny 8000/tcp
```

### 9.2 验收（全部在服务器本机执行）

```bash
systemctl is-active lqdp nginx
curl -fsS http://127.0.0.1:8000/api/v1/health/
curl -fsS -k https://127.0.0.1/api/v1/health/ -H 'Host: lqdp.example.internal'
curl -fsS -k -o /dev/null -w '%{http_code}\n' https://127.0.0.1/analysis -H 'Host: lqdp.example.internal'
journalctl -u lqdp -n 100 --no-pager | grep -E 'Traceback|ERROR' || true
```

**SPA 深链**：`/analysis` 返回 200 只证明外壳；必须在浏览器里看到分析页渲染（见 2026-11-23 教训）。

### 9.3 崩溃自愈与优雅停机

```bash
systemctl kill -s SIGKILL lqdp
sleep 6
systemctl is-active lqdp                     # 应为 active（Restart=always）
systemctl kill -s SIGTERM lqdp
sleep 3
journalctl -u lqdp -n 50 --no-pager          # 应看到优雅关闭，不是 traceback
```

### 9.4 升级与回滚

1. 备份：`systemctl start lqdp-backup.service` + `systemctl start lqdp-backup-media.service`，确认两个 `journalctl` 都有成功行。
2. 停服：`systemctl stop lqdp`。
3. 代码：`git fetch && git merge --ff-only origin/master`（或部署包解压）；`manage.py migrate --check`。
4. 前端：把 `frontend/dist` 同步到 `/srv/lqdp-src/frontend/dist`（服务器无 Node 时）。
5. 起服：`systemctl start lqdp`，按 §9.2 验收。
6. 回滚：`git checkout <上一 RC SHA>` + 恢复上一份 `frontend/dist` + 重启；库按 §4 的 `backup_db` 快照回退（停服后替换）。

### 9.5 责任人与告警

- 发布/回滚、备份恢复、SFTP 密钥、磁盘水位四类责任人写进交付值班表。
- 告警命令与水位线见 `docs/reference/observability-1.0.md`。
```

同时把 §5 的三处过时限制改掉：

1. §5.1 整条替换为：

```markdown
1. **传输加密由 nginx TLS 反代提供**。1.0 目标拓扑见 §9：后端只绑 `127.0.0.1:8000`，
   对外由 nginx 443 终止 TLS。若现场选择不启用 TLS（受信网段），必须由负责人签认并
   写入交付记录；代码不替现场决定。
```

2. §5.4 整条替换为：

```markdown
4. **浏览器上传与作业产物必须备份**：这两类不能从源服务器重取。SFTP 取回文件理论上
   可重取，但 1.0 不区分来源，统一由 `backup_media` 备份。恢复顺序见 §4 与
   `docs/reference/observability-1.0.md`。
```

3. §5.6 那句「上线前要么按保留期把盘配够，要么先定策略」替换为：

```markdown
   1.0 的保留期策略是 **30 天人工清理**：不自动删除（`DataFile` 尚无来源字段），
   管理员每月按批次清理，磁盘水位 ≥80% 时优先清理最旧批次；告警口径见
   `docs/reference/observability-1.0.md`。
```

- [ ] **Step 5：同步 deploy README**

在 `deploy/README.md` 的文件表加 `nginx-lqdp.conf.example` → `/etc/nginx/conf.d/lqdp.conf`，并在安装命令块加：

```bash
install -m 644 deploy/nginx-lqdp.conf.example /etc/nginx/conf.d/lqdp.conf
nginx -t && systemctl reload nginx
```

- [ ] **Step 6：本地静态核对**

Run:
```bash
grep -n "127.0.0.1:8000\|proxy_buffering off\|client_max_body_size" deploy/lqdp.service deploy/nginx-lqdp.conf.example docs/reference/server-deployment.md
```
Expected: 三处命中；`deploy/lqdp.service` 不再出现 `0.0.0.0`。

- [ ] **Step 7：提交**

```bash
git add deploy/lqdp.service deploy/nginx-lqdp.conf.example deploy/server.env.example deploy/README.md docs/reference/server-deployment.md
git commit -m "docs(ops): pin the 1.0 systemd plus nginx TLS topology"
```

---

## Task C7：OPS-01——CI 覆盖 Linux 服务器形态

**Files:**
- Modify: `.github/workflows/ci.yml`

**Interfaces:**
- 新 job `server-linux`：`ubuntu-latest` + Python 3.13，跑 `manage.py check` 与服务器形态测试（`test_server_settings_profile`、`test_backup_db`）。
- 现有 `backend`（Windows 全量）与 `frontend`（ubuntu）不变。

- [ ] **Step 1：加 job**

在 `.github/workflows/ci.yml` 的 `backend:` job 之后、`frontend:` 之前插入：

```yaml
  server-linux:
    name: 服务器形态（Linux）
    runs-on: ubuntu-latest
    timeout-minutes: 20
    env:
      DJANGO_SETTINGS_MODULE: config.settings.server
      LQDP_SERVER_BASE_DIR: ${{ github.workspace }}/.ci-server-data
      DJANGO_ALLOWED_HOSTS: localhost,127.0.0.1
      SECRET_KEY: ci-server-secret-key-0123456789abcdef0123456789abcdef
      # 32 字节全零的 Fernet key：仅 CI 用，绝不是生产密钥。
      SFTP_CONFIG_KEY: MDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDA=
      LQDP_BOOTSTRAP_ADMIN_PASSWORD: ci-bootstrap-only-0123456789
      MPLCONFIGDIR: ${{ github.workspace }}/.ci-mpl
    steps:
      - uses: actions/checkout@v4

      - uses: actions/setup-python@v5
        with:
          python-version-file: .python-version
          cache: pip
          cache-dependency-path: requirements/base.txt

      - name: Install pinned deps
        run: pip install -r requirements/base.txt

      - name: Prepare server dirs
        run: mkdir -p "$LQDP_SERVER_BASE_DIR" "$MPLCONFIGDIR"

      - name: Django server check
        run: python manage.py check

      - name: Server-shape tests
        run: python manage.py test test.backend.test_server_settings_profile test.backend.test_backup_db --verbosity=1
```

- [ ] **Step 2：本地跑等价命令**

Run（Git Bash；本地目录用 `tasks/`，跑完删除）：
```bash
mkdir -p tasks/ci-server-data tasks/ci-mpl
DJANGO_SETTINGS_MODULE=config.settings.server \
LQDP_SERVER_BASE_DIR="$PWD/tasks/ci-server-data" \
DJANGO_ALLOWED_HOSTS=localhost,127.0.0.1 \
SECRET_KEY=ci-server-secret-key-0123456789abcdef0123456789abcdef \
SFTP_CONFIG_KEY=MDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDA= \
LQDP_BOOTSTRAP_ADMIN_PASSWORD=ci-bootstrap-only-0123456789 \
MPLCONFIGDIR="$PWD/tasks/ci-mpl" \
python manage.py check
```
Expected: `System check identified no issues`。

同样环境变量下跑：
```bash
python manage.py test test.backend.test_server_settings_profile test.backend.test_backup_db --verbosity=1
```
Expected: `OK`。然后 `rm -rf tasks/ci-server-data tasks/ci-mpl`。

- [ ] **Step 3：提交**

```bash
git add .github/workflows/ci.yml
git commit -m "ci: exercise the Linux server settings profile"
```

> push 与 CI 取结论由负责人决定；本地不 push。若负责人允许，push 到分支/PR 后用
> `gh run view <id> --json status,conclusion,jobs --jq '.jobs[] | "\(.name): \(.conclusion)"'`
> 核对 `server-linux: success`，不取 `gh run watch` 末尾符号。

---

## Task C8：批次出口——门禁、前移 RC tag

**Files:** 无新增，只跑门禁与 tag/台账。

- [ ] **Step 1：跑全部门禁**

Run:
```bash
python manage.py test apps.jobs.tests_queue_limits apps.jobs.tests_jobs test.backend.test_backup_media test.backend.test_version_single_source --verbosity=1
cd frontend && npx vitest run
npm run lint:e2e
npm run build
npm run electron:build:ts
npm run intro:build
cd .. && node scripts/intro/check.mjs
node scripts/prepush-history-check.mjs
```
Expected: 后端 `OK`；vitest 全绿；lint/build/electron tsc 通过；`INTRO-CHECK PASS · 版本 v1.0.0-rc.1 同源`；末行 `RESULT: PASS`。

- [ ] **Step 2：跑四槽全量池（C 动了门禁脚本，必须重跑）**

Run（期间只读代码/写文档）：
```bash
node scripts/e2e_pool.mjs --slots=4
```
Expected: `结论 MEASURED`；`merged.json` 的 `gate.hard=[]`；若有硬门槛，修完再跑，不得带病冻结。

- [ ] **Step 3：前移 RC tag（本地、未 push）**

Run:
```bash
git status --porcelain          # 必须为空
git tag -d v1.0.0-rc.1
git tag -a v1.0.0-rc.1 -m "LQ-DataPrase 1.0.0-rc.1"
git rev-parse v1.0.0-rc.1^{commit}
```
Expected: tag 指向批次 C 收口提交。把 SHA 更新到 `tasks/release-1.0/rc.1/tag.txt`（本机证据）；范围台账不复述 SHA，避免自引用。
若 tag 已被 push 或已被他人引用：**不要移动**，改为 `v1.0.0-rc.2` 并在证据文档记录。

- [ ] **Step 4：批次出口**

- [ ] 所有新增 T1/T2 用例全绿
- [ ] `npx vitest run`、`npm run build`、`npm run lint:e2e`、intro-check 全绿
- [ ] 四槽池 `MEASURED` 且 `gate.hard=[]`
- [ ] `v1.0.0-rc.1` 指向含最新 SHA 的提交，`git status` 干净
- [ ] 未 push、未改 git config

批次 C 全绿后，进入 `docs/superpowers/plans/2026-11-28-rc-acceptance.md`，该批只消费 `v1.0.0-rc.1` 的固定 SHA。
