"""OPS-6 C2 · 作业产物的**落盘形状**判据：`apps/jobs/runner.py::_write_out`。

`backup_media` 会把 `media/jobs/` 整层 tar 走（既有判据
`test.backend.test_backup_media::test_archive_contains_media_but_not_temp` 钉的就是这条），
而作业产物在 OPS-6 之前是**直接写最终文件名**的：一次中断（磁盘满 / 进程被杀 / 渲染抛错）
就在最终名下留一个半截 xlsx，备份把它归档走 —— 而「tar 拍到半截文件」按
`apps/common/media_coordinator.py` 模块头的话说是**唯一没有收敛路径**的那族状态。
本文件把「中断 ⇒ 最终名下什么都不剩」钉成判据。

四类断言，各钉一侧：

1. **中断**（`WriteOutAtomicPublishTests.test_interrupted_write_leaves_neither_final_file_nor
   _staging_part`）：写一半失败 ⇒ 产物目录里既没有最终名、也没有 `*.part` 残片。
   改动前这条红在断言自己的那句「中断在最终名下留下了产物文件（N/总字节）」上——把
   `_write_out` 还原成 `open(最终名,'wb')` 直写即可复现该红（判据不依赖任何未入库的日志）。
2. **成功**（同类的 `..._keeps_the_final_name_and_bytes` 与
   `..._creates_the_missing_directory`）：最终文件名与字节**逐字不变**——作业产物是按
   名字被 `JobDownloadView` 回传给用户的，改名或改内容就是把 C2 修成一个新的用户可见回归。
3. **与备份互斥**：本进程有 app registry 时（同步降级 `_sync_fallback`、单测、任何 Django
   侧调用），发布必须排在 `media_guard` 之后：有持锁者时要么等到对方放锁再发布，要么以
   类型化的 `MediaLockTimeout` 失败，**两种都不许留下半截文件**。
4. **子进程侧**（`PoolChildPublishTests`）：作业 worker 跑在 `ProcessPoolExecutor` 的 spawn
   子进程里，那里没有 `django.setup()`，`apps.common.media_coordinator` 的 import 链会撞
   `AppRegistryNotReady`（判据 `apps/jobs/tests_jobs.py::WorkerModuleIsolationTests` 钉的是
   「runner 不得依赖 Django」，而这条钉的是「**取不到锁时也必须照样原子发布**」——两侧都
   要，少一侧就是把不变式写成一句愿望）。

`prune_jobs` 侧（`PruneRmtreeMediaLockTests`）钉的是同一个不变式的另一头：它的 `rmtree`
是「删一半的目录」那一族，timer（04:10）紧贴 03:30 的备份，慢 tar 能与之直接交错。
**围栏本身一字未动**（形状/归属两道闸的判据在 `test.backend.test_prune_jobs_fence`，
本文件只补一条「接锁之后围栏仍然拒 `jobs/` 之外的形状」的镜像用例，证明接线没有把闸挪位）。

跑法：
    LQDP_UNIT_DATA_DIR=/tmp/lqdp-ops6c2 python -X utf8 manage.py test \\
        test.backend.test_jobs_artifact_publish
"""

import builtins
import contextlib
import glob
import json
import os
import shutil
import subprocess
import sys
import tempfile
import textwrap
import threading
import time
from unittest import mock

from django.conf import settings
from django.core.management.base import CommandError
from django.test import SimpleTestCase, TestCase, override_settings

from apps.common.media_coordinator import MediaLockTimeout, media_guard
from apps.jobs.management.commands import prune_jobs
from apps.jobs.models import Job
from apps.jobs.runner import _write_out
from test.backend.prune_jobs_fixtures import PruneDirCaseMixin

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
PAYLOAD = b'OPS-6-C2' * 32768          # 256 KB，足以让 BufferedWriter 分多趟落盘


def _listing(dir_path):
    return sorted(os.listdir(dir_path)) if os.path.isdir(dir_path) else []


@contextlib.contextmanager
def _interrupted_writes(artifact_dir, keep_bytes=4096):
    """让 `artifact_dir` 里**任何一次** `open(...,'w')` 写成功 keep_bytes 字节后抛 ENOSPC。

    拦的是 `builtins.open` 返回的文件对象，不是 `os.write`：`BufferedWriter.write` 走 C 层
    `_io_Write`，根本不看 Python 的 `os.write` 属性（拿 `patch('os.write')` 试过，一次都不
    命中，判据会绿在没被执行的桩上）。目录外的 open（media 锁文件等）原样放行。
    """
    real_open = builtins.open

    class _HalfWriter:
        def __init__(self, fh):
            self._fh = fh

        def write(self, data):
            n = self._fh.write(data[:keep_bytes])
            self._fh.flush()                       # 半截字节**真的**落进盘里
            raise OSError(28, 'No space left on device（用例注入）')

        def __getattr__(self, name):
            return getattr(self._fh, name)

        def __enter__(self):
            return self

        def __exit__(self, *exc_info):
            self._fh.close()
            return False

    def fake_open(file, *args, **kwargs):
        fh = real_open(file, *args, **kwargs)
        target = os.path.normcase(os.path.abspath(str(file)))
        if os.path.dirname(target) != os.path.normcase(os.path.abspath(artifact_dir)):
            return fh
        if 'w' not in (args[0] if args else kwargs.get('mode', 'r')):
            return fh
        return _HalfWriter(fh)

    with mock.patch('builtins.open', side_effect=fake_open):
        yield


class _TempArtifactMixin:
    """产物目录与锁文件都搬进临时树：`Data/` 与真实 `~/LQ-DataPrase` 一律不进射程。"""

    def setUpTempTree(self):
        self.root = tempfile.mkdtemp(prefix='lqdp-ops6c2-')
        self.addCleanup(shutil.rmtree, self.root, True)
        override = override_settings(
            BASE_DIR=self.root, MEDIA_ROOT=os.path.join(self.root, 'media'))
        override.enable()
        self.addCleanup(override.disable)
        self.artifact_dir = os.path.join(self.root, 'media', 'jobs', '7', '3')
        os.makedirs(self.artifact_dir)

    def assertTreeIsTemp(self):
        """绊线（同 `prune_jobs_fixtures._assert_media_root_is_temp`）：没接管就**立刻**红，
        别去动真实 `MEDIA_ROOT`（本机那棵树里是用户真的作业产物）与仓库根的锁文件。"""
        self.assertEqual(self.root, str(settings.BASE_DIR),
                         'BASE_DIR 没被临时目录接管，media 锁文件会被写进仓库根')
        self.assertEqual(os.path.join(self.root, 'media'), str(settings.MEDIA_ROOT),
                         'MEDIA_ROOT 没被临时目录接管，产物会写进真实数据盘')

    def _final(self, name='export.xlsx'):
        return os.path.join(self.artifact_dir, name)


class WriteOutAtomicPublishTests(_TempArtifactMixin, SimpleTestCase):
    """1/2/3：`_write_out` 的中断、字节一致与持锁互斥。"""

    def setUp(self):
        self.setUpTempTree()
        self.assertTreeIsTemp()

    def test_interrupted_write_leaves_neither_final_file_nor_staging_part(self):
        final = self._final()
        with self.assertRaises(OSError):
            with _interrupted_writes(self.artifact_dir):
                _write_out(PAYLOAD, final)
        leftovers = _listing(self.artifact_dir)
        truncated = os.path.getsize(final) if os.path.exists(final) else None
        self.assertFalse(os.path.exists(final),
                         f'中断在最终名下留下了产物文件（{truncated}/{len(PAYLOAD)} 字节，'
                         f'目录残留={leftovers}）：backup_media 会把这个半截文件按最终名归档')
        self.assertEqual([], glob.glob(final + '.part'),
                         '中断后 *.part 残片没人收')
        self.assertEqual([], _listing(self.artifact_dir),
                         '产物目录里还剩别的东西（既非最终名也非 .part 的第三种落盘）')

    def test_successful_write_keeps_the_final_name_and_bytes(self):
        final = self._final('report.xlsx')
        size = _write_out(PAYLOAD, final)
        self.assertEqual(len(PAYLOAD), size, '返回值仍是写入字节数（executor 用它写 bytes_written）')
        with open(final, 'rb') as fh:
            self.assertEqual(PAYLOAD, fh.read(), '发布后的字节与 payload 不一致')
        self.assertEqual(['report.xlsx'], _listing(self.artifact_dir),
                         '目录里除最终名之外还有东西 ⇒ 发布没把 staging 文件收干净')

    def test_publish_creates_the_missing_directory(self):
        """作业目录是 worker 进来才建的：深层不存在时也要能建出来并原子发布。"""
        deep = os.path.join(self.artifact_dir, 'nested', 'deeper')
        final = os.path.join(deep, 'out.xlsx')
        self.assertFalse(os.path.isdir(deep))
        _write_out(PAYLOAD, final)
        self.assertTrue(os.path.isfile(final))
        self.assertEqual(['out.xlsx'], _listing(deep))

    def test_media_guard_holder_blocks_the_publish_with_typed_timeout(self):
        """有持锁者时：要么等到锁再发布，要么以 `MediaLockTimeout` 失败——不许写半截。"""
        final = self._final()
        release = threading.Event()
        held = threading.Event()

        def holder():
            with media_guard(timeout=10):
                held.set()
                release.wait(20)

        thread = threading.Thread(target=holder, daemon=True)
        thread.start()
        self.assertTrue(held.wait(10), '持锁线程没起来，本条判据没在测并发')
        outcome = {}

        def writer():
            try:
                with override_settings(MEDIA_LOCK_TIMEOUT=0.2):
                    outcome['size'] = _write_out(PAYLOAD, final)
            except BaseException as exc:      # noqa: BLE001 - 交回主线程断言类型
                outcome['error'] = exc

        writer_thread = threading.Thread(target=writer)
        writer_thread.start()
        writer_thread.join(20)
        release.set()
        thread.join(20)

        self.assertIsInstance(outcome.get('error'), MediaLockTimeout,
                              f'持锁期间发布没有等锁、也没有报类型化超时：{outcome}')
        self.assertFalse(os.path.exists(final), '等不到锁却把产物发到了最终名下')
        self.assertEqual([], _listing(self.artifact_dir),
                         '锁超时之后 .part 残片留在盘上（下一次同名发布之外没人收它）')

    def test_publish_waits_for_the_holder_and_then_completes(self):
        """另一侧：持锁者很快放锁时，发布必须**等**到它、然后正常落地（不是直接失败）。"""
        final = self._final()
        release = threading.Event()
        held = threading.Event()

        def holder():
            with media_guard(timeout=10):
                held.set()
                release.wait(5)

        thread = threading.Thread(target=holder, daemon=True)
        thread.start()
        self.assertTrue(held.wait(10))
        outcome = {}

        def writer():
            with override_settings(MEDIA_LOCK_TIMEOUT=10):
                outcome['size'] = _write_out(PAYLOAD, final)

        writer_thread = threading.Thread(target=writer)
        writer_thread.start()
        time.sleep(0.6)
        self.assertTrue(writer_thread.is_alive(),
                        '持锁者还在锁内 writer 就返回了 ⇒ 发布根本没排在 media 锁上')
        release.set()
        writer_thread.join(20)
        thread.join(20)
        self.assertNotIn('error', outcome, outcome.get('error'))
        self.assertEqual(len(PAYLOAD), outcome.get('size'))
        with open(final, 'rb') as fh:
            self.assertEqual(PAYLOAD, fh.read())
        self.assertEqual(['export.xlsx'], _listing(self.artifact_dir))


class PoolChildPublishTests(SimpleTestCase):
    """4：没有 app registry 的子进程里，`_write_out` 仍然原子发布、且不碰 Django。"""

    PROBE = textwrap.dedent('''
        import builtins, json, os, sys
        sys.path.insert(0, sys.argv[1])
        from apps.jobs.runner import _app_registry_ready, _write_out

        mode, artifact_dir = sys.argv[2], sys.argv[3]
        payload = b'OPS-6-C2' * 32768
        final = os.path.join(artifact_dir, 'export.xlsx')
        real_open = builtins.open

        class HalfWriter:
            def __init__(self, fh):
                self._fh = fh

            def write(self, data):
                self._fh.write(data[:4096])
                self._fh.flush()
                raise OSError(28, 'ENOSPC (injected)')

            def __getattr__(self, name):
                return getattr(self._fh, name)

            def __enter__(self):
                return self

            def __exit__(self, *exc):
                self._fh.close()
                return False

        def fake_open(file, *args, **kwargs):
            fh = real_open(file, *args, **kwargs)
            target = os.path.normcase(os.path.abspath(str(file)))
            mode_arg = args[0] if args else kwargs.get('mode', 'r')
            if mode != 'interrupted':
                return fh
            if os.path.dirname(target) == os.path.normcase(artifact_dir) and 'w' in mode_arg:
                return HalfWriter(fh)
            return fh

        builtins.open = fake_open
        info = {}
        try:
            info['size'] = _write_out(payload, final)
        except BaseException as exc:                  # noqa: BLE001 - 报类型给父进程
            info['error'] = type(exc).__name__
        builtins.open = real_open
        info['final_exists'] = os.path.exists(final)
        info['registry_ready'] = _app_registry_ready()
        info['listing'] = sorted(os.listdir(artifact_dir))
        print(json.dumps(info))
    ''')

    def setUp(self):
        self.root = tempfile.mkdtemp(prefix='lqdp-ops6c2-child-')
        self.addCleanup(shutil.rmtree, self.root, True)
        self.probe = os.path.join(self.root, 'probe.py')
        with open(self.probe, 'w', encoding='utf-8') as fh:
            fh.write(self.PROBE)

    def _run_probe(self, mode):
        artifact_dir = os.path.join(self.root, mode)
        os.makedirs(artifact_dir)
        env = dict(os.environ)
        # 与 WorkerModuleIsolationTests 同一条前提：清空它，否则子进程会悄悄 setup 出 Django。
        env.pop('DJANGO_SETTINGS_MODULE', None)
        proc = subprocess.run(
            [sys.executable, self.probe, REPO, mode, artifact_dir],
            capture_output=True, text=True, encoding='utf-8', errors='replace',
            env=env, cwd=REPO, timeout=180)
        self.assertEqual(
            0, proc.returncode,
            f'子进程探针没跑起来（Django 依赖漏进 worker？）：\n{proc.stderr[-1500:]}')
        return json.loads(proc.stdout.strip().splitlines()[-1]), artifact_dir

    def test_child_publishes_without_app_registry(self):
        info, artifact_dir = self._run_probe('success')
        self.assertNotIn('error', info, f'worker 子进程里发布失败：{info}')
        self.assertFalse(info['registry_ready'],
                         '探针里的 app registry 竟然已就绪 ⇒ 本条没在测子进程那条退化通路')
        self.assertEqual(['export.xlsx'], info['listing'],
                         f'子进程发布后目录里还有别的东西：{info}')
        with open(os.path.join(artifact_dir, 'export.xlsx'), 'rb') as fh:
            self.assertEqual(b'OPS-6-C2' * 32768, fh.read())

    def test_child_interrupted_write_leaves_no_final_file(self):
        info, _ = self._run_probe('interrupted')
        self.assertEqual('OSError', info.get('error'), f'注入的写失败没冒出来：{info}')
        self.assertFalse(info['registry_ready'],
                         '探针里的 app registry 竟然已就绪 ⇒ 本条没在测子进程那条退化通路')
        self.assertFalse(info['final_exists'],
                         'worker 子进程在最终名下留下了截断产物（这正是 C2 的原始形状）')
        self.assertEqual([], info['listing'], f'子进程里 .part 残片没人清：{info}')


class PruneRmtreeMediaLockTests(PruneDirCaseMixin, TestCase):
    """`prune_jobs` 的 rmtree 接进 media 锁，但**围栏的严格度一字不动**。"""

    def _lock_probe_from_other_thread(self, timeout=0.2):
        result = {}

        def target():
            try:
                with media_guard(timeout=timeout):
                    result['acquired'] = True
            except BaseException as exc:              # noqa: BLE001
                result['acquired'] = False
                result['error'] = exc

        thread = threading.Thread(target=target)
        thread.start()
        thread.join(10)
        return result

    def test_rmtree_runs_inside_the_media_lock(self):
        probes = []
        real_rmtree = shutil.rmtree

        def spy(path, *args, **kwargs):
            probes.append(self._lock_probe_from_other_thread())
            return real_rmtree(path, *args, **kwargs)

        job = self._job('done')
        self._dir(job.pk)
        with mock.patch.object(prune_jobs.shutil, 'rmtree', side_effect=spy):
            summary = self._run()
        self.assertEqual(1, len(probes), f'rmtree 没有被调用：{summary}')
        self.assertFalse(probes[0].get('acquired'),
                         'prune 删目录时别的线程能同时拿到 media 锁 ⇒ 备份能拍到删一半的树')
        self.assertIsInstance(probes[0].get('error'), MediaLockTimeout)
        self.assertIn('删目录 1', summary)

    def test_lock_holder_defers_the_whole_pass_without_losing_rows(self):
        """等不到锁：整轮 prune 以 CommandError 收口，行与目录**都原样留着**下一轮再试。"""
        release = threading.Event()
        held = threading.Event()

        def holder():
            with media_guard(timeout=10):
                held.set()
                release.wait(20)

        thread = threading.Thread(target=holder, daemon=True)
        thread.start()
        self.assertTrue(held.wait(10), '持锁线程没起来')
        job = self._job('done')
        target_dir = self._dir(job.pk)
        try:
            with override_settings(MEDIA_LOCK_TIMEOUT=0.2):
                with self.assertRaises(CommandError) as captured:
                    self._run()
        finally:
            release.set()
            thread.join(20)
        self.assertIn('media 协调锁', str(captured.exception))
        self.assertTrue(os.path.isdir(target_dir), '等不到锁却把目录删了一半')
        self.assertTrue(Job.objects.filter(pk=job.pk).exists(),
                        '没删成目录却把行删了 ⇒ 该目录再没有任何东西能推出它')

    def test_dry_run_does_not_take_the_media_lock(self):
        """`--dry-run` 不动盘，就不该被备份挡住（否则运维在备份窗口里连「看一眼」都做不到）。"""
        release = threading.Event()
        held = threading.Event()

        def holder():
            with media_guard(timeout=10):
                held.set()
                release.wait(20)

        thread = threading.Thread(target=holder, daemon=True)
        thread.start()
        self.assertTrue(held.wait(10))
        job = self._job('done')
        self._dir(job.pk)
        try:
            with override_settings(MEDIA_LOCK_TIMEOUT=0.2):
                summary = self._run(dry_run=True)
        finally:
            release.set()
            thread.join(20)
        self.assertIn('dry-run', summary)
        self.assertTrue(Job.objects.filter(pk=job.pk).exists())

    def test_fence_still_refuses_same_length_sibling_after_the_lock_is_wired(self):
        """接线没有挪动围栏：`jobs/` 之外、与 `jobs` 同长度的兄弟目录照旧拒删。

        与 `test.backend.test_prune_jobs_fence::
        PrunePathSafetyTests.test_refuses_same_length_sibling_via_the_production_result_path_route`
        同一个形状，只是这次跑的是**接锁之后**的那条通路（`_guard_target` 本体一字未改）。
        """
        sibling = self._protected(os.path.join(self.media, 'jobz', str(self.user.pk), '1'))
        job = self._job('done')
        Job.objects.filter(pk=job.pk).update(
            result_path=os.path.join('jobz', str(self.user.pk), '1', 'x.xlsx'))
        self.assertEqual(('', ()), prune_jobs._guard_target(os.path.dirname(
            os.path.join(self.media, 'jobz', str(self.user.pk), '1', 'x.xlsx'))),
            '同长度兄弟目录经 resolve_file_path 绕回来仍被判成合法目标（围栏被接线挪动了）')
        summary = self._run()
        self.assertTrue(os.path.exists(sibling),
                        'prune 删掉了 jobs/ 之外、与 jobs 同长度的兄弟目录')
        self.assertIn('删行 1、删目录 0', summary)
