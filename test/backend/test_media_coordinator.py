"""OPS-6 media 协调锁：重入、跨线程/跨进程互斥、超时契约、锁序纪律。

runner: ``manage.py test test.backend.test_media_coordinator``

覆盖计划 Step 1 的三条判据（另两条在同文件末尾的 backup_all 用例）：
- 持锁时上传/删除/移动等待（这里在锁层用线程验，API 层验 503 契约）；
- 超时**不静默**：``MediaLockTimeout`` → 全局处理器答 503 / ``server_busy`` /
  ``detail.reason='media_lock'``，视图不裸 traceback；
- 备份与写入不交错（backup_all 用例 + ``test_backup_media`` 持锁用例）。

所有文件动作用临时 ``BASE_DIR``；``Data/`` 私有种子绝不进射程（MEDIA_ROOT 未
被这些用例触碰，锁文件在 BASE_DIR 下）。
"""

import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path
from unittest import mock

from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import SimpleTestCase, TransactionTestCase, override_settings

from apps.common.exceptions import custom_exception_handler
from apps.common.media_coordinator import (
    MediaLockPathError,
    MediaLockTimeout,
    lock_path,
    media_guard,
)


def _run_in_thread(fn):
    result = {}

    def target():
        try:
            result['value'] = fn()
        except BaseException as exc:  # noqa: BLE001 - 记录给主线程断言
            result['error'] = exc
    thread = threading.Thread(target=target)
    thread.start()
    return thread, result


class _LockDirMixin:
    def setUpTempBase(self):
        self.root = tempfile.mkdtemp(prefix='media-coord-')
        self.addCleanup(shutil.rmtree, self.root, True)
        override = override_settings(
            BASE_DIR=self.root, MEDIA_ROOT=os.path.join(self.root, 'media'))
        override.enable()
        self.addCleanup(override.disable)
        Path(self.root, 'media').mkdir(parents=True, exist_ok=True)


class MediaCoordinatorTests(_LockDirMixin, SimpleTestCase):
    def setUp(self):
        self.setUpTempBase()

    def test_creates_lock_file_under_base_dir(self):
        with media_guard(timeout=1):
            pass
        self.assertTrue(lock_path().is_file())
        self.assertEqual(lock_path().parent, Path(self.root))
        # 锁文件在 MEDIA_ROOT 之外，不会被 backup_media 拍进归档
        self.assertNotIn(
            os.path.realpath(Path(self.root, 'media')),
            os.path.realpath(lock_path()),
        )

    def test_reentrant_same_thread_does_not_deadlock(self):
        with media_guard(timeout=1):
            with media_guard(timeout=1):  # 同线程重入：OS 锁已是自己的
                with media_guard(timeout=1):
                    pass

    def test_concurrent_first_init_never_leaks_permission_error(self):
        """多个线程同时**首次**建锁文件：只允许出现 MediaLockTimeout（锁竞争），
        绝不允许把 flush 的 PermissionError 冒出来——这是
        ``import_path_lock`` 的既有 flaky 形状，media_guard 必须免疫。"""
        outcomes = []
        outcome_guard = threading.Lock()

        def worker():
            try:
                with media_guard(timeout=1):
                    time.sleep(0.01)
                outcome = 'acquired'
            except MediaLockTimeout:
                outcome = 'timeout'
            except BaseException as exc:  # noqa: BLE001
                outcome = f'BUG:{type(exc).__name__}:{exc}'
            with outcome_guard:
                outcomes.append(outcome)

        threads = [threading.Thread(target=worker) for _ in range(8)]
        for t in threads:
            t.start()
        for t in threads:
            t.join(20)
        bugs = [o for o in outcomes if o.startswith('BUG')]
        self.assertEqual(bugs, [], f'并发首建泄漏了非预期异常：{bugs}')
        self.assertIn('acquired', outcomes)  # 至少一个成功

    def test_other_thread_times_out_while_held(self):
        # 必须换线程：主线程自己嵌套 media_guard 是同线程重入（免费通过），
        # 拿不到「互斥」这条判据——这正是 threading.local 深度的语义。
        with media_guard(timeout=2):
            thread, result = _run_in_thread(
                lambda: _run_and_wait_media_guard(timeout=0.2))
            thread.join(10)
            exc = result.get('error')
            self.assertIsInstance(exc, MediaLockTimeout,
                                  f'等待线程未超时：{result}')
            self.assertEqual(exc.reason, 'media_lock')

    def test_other_thread_waits_then_proceeds_on_release(self):
        holder_ready = threading.Event()
        order = []

        def holder():
            with media_guard(timeout=1):
                holder_ready.set()
                order.append('holder-enter')
                time.sleep(0.4)
                order.append('holder-exit')

        def waiter():
            with media_guard(timeout=3):
                order.append('waiter')

        thread = threading.Thread(target=holder)
        thread.start()
        holder_ready.wait(2)
        wthread, result = _run_in_thread(waiter)
        wthread.join(8)
        thread.join(8)
        self.assertNotIn('error', result, result.get('error'))
        self.assertEqual(order, ['holder-enter', 'holder-exit', 'waiter'])

    def test_lock_released_when_holding_process_dies(self):
        """子进程拿到 OS 锁后被杀 → 句柄关闭 → 本进程能再拿（崩溃不留死锁）。

        直接用 msvcrt/fcntl（不经 Django）验底层释放语义；``media_guard`` 复用
        同一原语。这是「进程崩溃/被 kill 后不会永久占锁」的回归钉子。
        """
        path = str(lock_path())
        Path(path).write_bytes(b'0')
        if os.name == 'nt':
            helper = (
                'import msvcrt,sys,time\n'
                'fh=open(sys.argv[1],"a+b"); fh.seek(0)\n'
                'msvcrt.locking(fh.fileno(), msvcrt.LK_NBLCK, 1)\n'
                'print("HELD", flush=True); time.sleep(30)\n'
            )
        else:
            helper = (
                'import fcntl,sys,time\n'
                'fh=open(sys.argv[1],"a+b")\n'
                'fcntl.flock(fh.fileno(), fcntl.LOCK_EX)\n'
                'print("HELD", flush=True); time.sleep(30)\n'
            )
        proc = subprocess.Popen(
            [sys.executable, '-X', 'utf8', '-c', helper, path],
            stdout=subprocess.PIPE, text=True,
            encoding='utf-8', errors='replace')
        try:
            deadline = time.time() + 20
            held = False
            while time.time() < deadline:
                line = proc.stdout.readline()
                if not line:
                    break
                if 'HELD' in line:
                    held = True
                    break
            self.assertTrue(held, '子进程未确认持锁')
            # 子进程持锁期间本进程拿不到
            with self.assertRaises(MediaLockTimeout):
                with media_guard(timeout=0.4):
                    pass
        finally:
            proc.kill()
            proc.wait(timeout=20)
            proc.stdout.close()
        time.sleep(0.2)  # 让 OS 回收句柄
        with media_guard(timeout=2):
            pass

    def test_directory_at_lock_path_is_a_clear_error(self):
        """锁路径被目录占用：不能伪装成 30s 超时，要立刻报配置错误。"""
        path = lock_path()
        path.mkdir(parents=True)
        with self.assertRaises(MediaLockPathError) as ctx:
            with media_guard(timeout=0.3):
                pass
        self.assertIn(str(path.name), str(ctx.exception))

    def test_timeout_error_carries_context_for_the_caller(self):
        with media_guard(timeout=2):
            thread, result = _run_in_thread(
                lambda: _run_and_wait_media_guard(timeout=0.2,
                                                  context='upload publish'))
            thread.join(10)
        exc = result.get('error')
        self.assertIsInstance(exc, MediaLockTimeout)
        self.assertEqual(exc.context, 'upload publish')
        self.assertEqual(exc.timeout, 0.2)

    def test_handler_maps_lock_timeout_to_503_server_busy(self):
        """错误契约：MediaLockTimeout 是 ServerBusy 子类 → 复用全局处理器的
        503 / ``server_busy`` / Retry-After 形状，``detail.reason`` 区分瓶颈。"""
        exc = MediaLockTimeout(timeout=0.2, lock_path='/x/.media.lock',
                               context='combine move')
        response = custom_exception_handler(exc, {})
        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.data['code'], 'server_busy')
        self.assertEqual(response.data['detail']['reason'], 'media_lock')
        self.assertEqual(response.data['detail']['operation'], 'combine move')
        self.assertEqual(response['Retry-After'], '5')


def _run_and_wait_media_guard(timeout=0.2, marker=None, context=''):
    """在当前（通常是新worker）线程里进 media_guard，可选记录 marker。"""
    with media_guard(timeout=timeout, context=context):
        if marker is not None:
            time.sleep(0.05)
            return marker
        return None


class BackupAllManifestTests(_LockDirMixin, TransactionTestCase):
    """backup_all 的两条判据：manifest 同一代 + 并发不交错写同一目录。

    子命令用 ``call_command`` 替身（backup_db 在测试进程里跑不了：:memory: 库
    直接 CommandError）；``media_guard`` 用**真实**锁——串行化正是被测对象。
    TransactionTestCase：并发用例的线程里跑命令，SimpleTestCase 会禁线程连接。
    """

    def setUp(self):
        self.setUpTempBase()
        self.dest = Path(self.root) / 'backups'
        self.dest.mkdir(parents=True, exist_ok=True)
        media = Path(self.root, 'media')
        (media / 'data').mkdir(parents=True, exist_ok=True)
        (media / 'data' / 'a.csv').write_text('a', encoding='utf-8')

    def _make_fake(self, calls, seq, write_db_latest):
        def fake_call(name, **options):
            if name == 'backup_db':
                snapshot = f'lqdp-{seq()}.sqlite3'
                (self.dest / snapshot).write_bytes(b'db')
                if write_db_latest:
                    (self.dest / 'backup-db-latest.json').write_text(json.dumps({
                        'snapshot_name': snapshot,
                        'manifest_sha256': f'manifest-sha-{snapshot}',
                        'created_at': '2026-11-30T00:00:00+00:00',
                    }), encoding='utf-8')
                calls.append(('db', snapshot))
            elif name == 'backup_media':
                archive = f'media-{seq()}.tar.gz'
                (self.dest / archive).write_bytes(b'tgz')
                (self.dest / 'backup-media-latest.json').write_text(json.dumps({
                    'archive_name': archive,
                    'archive_sha256': f'media-sha-{archive}',
                    'created_at': '2026-11-30T00:00:01+00:00',
                }), encoding='utf-8')
                calls.append(('media', archive))
        return fake_call

    def _read_manifest(self):
        return json.loads(
            (self.dest / 'backup-all-latest.json').read_text(encoding='utf-8'))

    def _run_with_fake(self, write_db_latest):
        calls = []
        seq = iter(range(1, 10000)).__next__
        fake = self._make_fake(calls, seq, write_db_latest)
        with mock.patch('apps.common.management.commands.backup_all'
                        '.call_command', side_effect=fake):
            call_command('backup_all', dest=str(self.dest))
        return calls

    def test_manifest_ties_one_generation_without_db_latest(self):
        """DATA-9 之前：db_snapshot 走锁内文件系统差集，sha 落 null（不造字段）。"""
        calls = self._run_with_fake(write_db_latest=False)
        manifest = self._read_manifest()
        db_name = next(arg for kind, arg in calls if kind == 'db')
        media_name = next(arg for kind, arg in calls if kind == 'media')
        self.assertEqual(manifest['db_snapshot'], db_name)
        self.assertEqual(manifest['media_archive'], media_name)
        self.assertEqual(manifest['media_archive_sha256'], f'media-sha-{media_name}')
        self.assertIsNone(manifest['db_manifest_sha256'])
        self.assertIn('DATA-9', manifest['db_manifest_source'])
        self.assertEqual(manifest['created_at'], manifest['generation'])

    def test_manifest_uses_db_latest_when_present(self):
        """DATA-9 落地后备份 latest.json 优先，字段原样透传。"""
        calls = self._run_with_fake(write_db_latest=True)
        manifest = self._read_manifest()
        db_name = next(arg for kind, arg in calls if kind == 'db')
        self.assertEqual(manifest['db_snapshot'], db_name)
        self.assertEqual(
            manifest['db_manifest_sha256'], f'manifest-sha-{db_name}')
        self.assertEqual(manifest['db_manifest_source'], 'backup-db-latest.json')

    def test_concurrent_backup_all_never_interleave(self):
        """两次 backup_all 并发：media 段彼此串行（peak active==1），且每个
        manifest 的 db/media 引用同一次运行的 seq 对——不出现 A 的库配 B 的 media。"""
        state = {'active': 0, 'peak': 0, 'runs': []}
        guard = threading.Lock()
        seq = iter(range(1, 10000)).__next__

        def fake_call(name, **options):
            if name == 'backup_db':
                with guard:
                    state['active'] += 1
                    state['peak'] = max(state['peak'], state['active'])
                time.sleep(0.15)  # 持段内锁时拉长窗口，交错必被抓住
                snapshot = f'lqdp-{seq()}.sqlite3'
                (self.dest / snapshot).write_bytes(b'db')
                state['runs'].append(('db', threading.get_ident(), snapshot))
                with guard:
                    state['active'] -= 1
            elif name == 'backup_media':
                with guard:
                    state['active'] += 1
                    state['peak'] = max(state['peak'], state['active'])
                time.sleep(0.15)
                archive = f'media-{seq()}.tar.gz'
                (self.dest / 'backup-media-latest.json').write_text(json.dumps({
                    'archive_name': archive, 'archive_sha256': 'x',
                    'created_at': 'now'}), encoding='utf-8')
                with guard:
                    state['active'] -= 1
                    state['runs'].append(('media', threading.get_ident(),
                                          archive))

        errors = []

        def run():
            try:
                call_command('backup_all', dest=str(self.dest))
            except BaseException as exc:  # noqa: BLE001
                errors.append(exc)

        # mock.patch 是进程级属性替换，**不能**每线程各进一次 with（第二个线程
        # 退出时会把 call_command 还原成真身，第一个线程就会跑真 backup_db）。
        # 主线程 patch 一次，两个工作线程共用同一个替身。
        with mock.patch('apps.common.management.commands.backup_all'
                        '.call_command', side_effect=fake_call):
            threads = [threading.Thread(target=run) for _ in range(2)]
            for t in threads:
                t.start()
            for t in threads:
                t.join(30)
        self.assertEqual(errors, [], errors)
        self.assertEqual(state['peak'], 1, '两次 backup_all 的备份段交错了')
        runs = state['runs']
        # 串行执行 ⇒ 每个线程都跑完 db+media 两步，且 dest 只有一个终态 manifest
        self.assertEqual([r[0] for r in runs], ['db', 'media', 'db', 'media'])
        self.assertTrue((self.dest / 'backup-all-latest.json').is_file())

    def test_missing_media_latest_is_a_command_error(self):
        """子命令没产出 latest → 不写半吊子 manifest，直接 CommandError。"""
        def fake_call(name, **options):
            if name == 'backup_db':
                (self.dest / 'lqdp-x.sqlite3').write_bytes(b'd')
        with mock.patch('apps.common.management.commands.backup_all'
                        '.call_command', side_effect=fake_call):
            with self.assertRaises(CommandError):
                call_command('backup_all', dest=str(self.dest))
        self.assertFalse((self.dest / 'backup-all-latest.json').exists())

    def test_backup_all_locked_out_is_a_command_error(self):
        """别的写入者持锁时 backup_all 出声失败（非零退出），不是静默半代备份。"""
        with mock.patch(
                'apps.common.management.commands.backup_all'
                '.BACKUP_LOCK_TIMEOUT', 0.2), \
                media_guard():  # 主线程持锁；命令线程拿不到（media 段在 handle 内）
            errors = []

            def run():
                try:
                    call_command('backup_all', dest=str(self.dest))
                except CommandError as exc:
                    errors.append(str(exc))
            thread = threading.Thread(target=run)
            thread.start()
            thread.join(timeout=30)
        self.assertEqual(len(errors), 1, errors)
        self.assertIn('media 协调锁等待超时', errors[0])
        self.assertFalse((self.dest / 'backup-all-latest.json').exists())


class MediaLockViewContractTests(_LockDirMixin, TransactionTestCase):
    """入口错误契约：media 锁等待超时 → 503 ``server_busy``/``media_lock``，
    不是裸 traceback；释放后等待方照常成功（“备份持锁时上传/删除必须等待”）。"""

    MIN_CSV = (
        b'[GENERAL],\nTester_Type,CTA8290DPlus,\n[Data]\n'
        b'col1,col2\nu1,u2\nmin1,min2\nmax1,max2\n1,2\n'
    )

    def setUp(self):
        self.setUpTempBase()
        from django.contrib.auth import get_user_model
        from rest_framework.test import APIClient
        self.owner = get_user_model().objects.create_user('ops6_owner', password='x')
        self.api = APIClient()
        self.api.force_authenticate(self.owner)

    def _upload(self):
        from django.core.files.uploadedfile import SimpleUploadedFile
        return self.api.post('/api/v1/upload/', {
            'file': SimpleUploadedFile('ops6.csv', self.MIN_CSV),
        }, format='multipart')

    def _request_in_thread(self, fn):
        thread, result = _run_in_thread(fn)
        return thread, result

    def test_upload_times_out_as_503_while_locked(self):
        with override_settings(MEDIA_LOCK_TIMEOUT=0.3), media_guard():
            thread, result = self._request_in_thread(self._upload)
            thread.join(30)
        resp = result.get('value')
        self.assertIsNotNone(resp, result.get('error'))
        self.assertEqual(resp.status_code, 503)
        self.assertEqual(resp.data['code'], 'server_busy')
        self.assertEqual(resp.data['detail']['reason'], 'media_lock')
        self.assertEqual(resp['Retry-After'], '5')

    def test_delete_waits_then_succeeds_on_release(self):
        self.assertEqual(self._upload().status_code, 201)
        from apps.datafiles.models import DataFile
        row = DataFile.objects.get(filename='ops6.csv')
        with override_settings(MEDIA_LOCK_TIMEOUT=10):
            holder = threading.Thread(
                target=lambda: self._hold_then_release(row, 0.4))
            holder.start()
            thread, result = self._request_in_thread(
                lambda: self.api.delete(f'/api/v1/files/{row.pk}/'))
            holder.join(10)
            thread.join(30)
        resp = result.get('value')
        self.assertIsNotNone(resp, result.get('error'))
        self.assertEqual(resp.status_code, 204)
        self.assertFalse(DataFile.objects.filter(pk=row.pk).exists())

    def _hold_then_release(self, row, seconds):
        with media_guard(timeout=10, context='test holder'):
            time.sleep(seconds)
