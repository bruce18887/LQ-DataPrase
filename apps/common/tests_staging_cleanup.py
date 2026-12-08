"""T1：启动清扫 staging 残留（``apps/common/staging_cleanup.py``）的行为契约。

为什么要一个启动清扫器：上传发布（``.upload-*.tmp``）、头像原子写（``.avatar-*.tmp``）、
SFTP/作业产物发布（``*.part``）、excelize 中转（``lqdp_export_*.xlsx``）与 matplotlib
配置目录（``mpl_*``）都遵循「先写暂存名、再原子改名」。进程**被强杀**时暂存名永远留在
盘上：最终名侧没有半截文件（OPS-6 已解决的问题），但暂存件会一轮轮累积。

本文件钉两半：

* 行为面 —— 只认五类已知模式、按 mtime 判龄、``.bak-*`` 只报告不删、``dry_run`` 不取锁
  不删、删除失败只进 ``errors`` 不抛、``MEDIA_ROOT`` 之外（同级 ``Data/``）一个字节都不碰；
* 接线面 —— ``standalone._bootstrap`` 与影子 ``runserver`` 都在起服务前调用同一个函数，
  且清扫失败绝不阻止启动。

无关文件（``.csv`` / 其它 ``.tmp`` / 其它 ``.xlsx``）必须原样保留：清扫器是**白名单**，
不是「清空 temp 目录」。同理 ``.bak-*`` 是发布补偿留下的旧内容完整副本，删掉就再也没有
回滚路径了。

测试隔离：每个用例一棵 ``TemporaryDirectory``，``BASE_DIR`` / ``MEDIA_ROOT`` 都指进去
—— ``media_guard`` 的锁文件落在 ``BASE_DIR``，绝不能写到仓库根。

运行：``manage.py test apps.common.tests_staging_cleanup``
"""
import os
import shutil
import tempfile
from pathlib import Path
from unittest import mock

from django.conf import settings
from django.test import SimpleTestCase, override_settings
from django.test.utils import captured_stdout

from apps.common import staging_cleanup
from apps.common.media_coordinator import LOCK_FILENAME

#: 注入的时钟：所有 mtime 都相对它回拨，用例因此不依赖本机时间。
NOW = 1_700_000_000.0
STALE_HOURS = 48.0
FRESH_HOURS = 1.0

EMPTY_SUMMARY = {
    'removed_files': 0,
    'removed_dirs': 0,
    'reclaimed_bytes': 0,
    'backups': [],
    'errors': [],
}


class SweepTestBase(SimpleTestCase):
    """一个用例一棵临时树：``<tmp>/media``、``<tmp>/temp``，另留 ``<tmp>/Data`` 给禁区判据。"""

    def setUp(self):
        self._dir = tempfile.TemporaryDirectory()
        self.addCleanup(self._dir.cleanup)
        self.root = Path(self._dir.name)
        self.media = self.root / 'media'
        self.temp = self.root / 'temp'
        self.media.mkdir()
        self.temp.mkdir()
        # media_guard 的锁文件落在 settings.BASE_DIR，所以 BASE_DIR 也必须进临时树。
        override = override_settings(BASE_DIR=self.root, MEDIA_ROOT=self.media)
        override.enable()
        self.addCleanup(override.disable)

    def write(self, rel, age_hours=STALE_HOURS, size=8):
        """造一个文件，mtime 按 ``age_hours`` 相对 ``NOW`` 回拨。``rel`` 相对临时树根。"""
        path = self.root / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b'\0' * size)
        self.touch(path, age_hours)
        return path

    def makedirs(self, rel, age_hours=STALE_HOURS):
        path = self.root / rel
        path.mkdir(parents=True, exist_ok=True)
        self.touch(path, age_hours)
        return path

    @staticmethod
    def touch(path, age_hours):
        stamp = NOW - age_hours * 3600.0
        os.utime(path, (stamp, stamp))

    def sweep(self, **kwargs):
        kwargs.setdefault('media_root', self.media)
        kwargs.setdefault('temp_root', self.temp)
        kwargs.setdefault('now', NOW)
        return staging_cleanup.sweep_stale_staging(**kwargs)

    def assertExists(self, path, message=''):
        self.assertTrue(Path(path).exists(), message or f'被误删：{path}')

    def assertMissing(self, path):
        self.assertFalse(Path(path).exists(), f'残留没被清掉：{path}')


# --- 行为面：五类已知模式与「只报告不删」 ------------------------------------


class KnownPatternTests(SweepTestBase):
    """五类暂存件超龄即删；同名但太新的保留；``.bak-*`` 只点名。"""

    def test_removes_stale_part_upload_and_avatar_staging(self):
        part = self.write('media/data/u1/one.csv.part')
        upload = self.write('media/data/u1/.upload-abc123.tmp')
        avatar = self.write('media/avatars/.avatar-abc123.tmp')

        summary = self.sweep()

        for path in (part, upload, avatar):
            self.assertMissing(path)
        self.assertEqual(3, summary['removed_files'])
        self.assertEqual(24, summary['reclaimed_bytes'])
        self.assertEqual(0, summary['removed_dirs'])
        self.assertEqual([], summary['errors'])

    def test_keeps_fresh_candidates(self):
        part = self.write('media/data/u1/one.csv.part', age_hours=FRESH_HOURS)
        upload = self.write('media/data/u1/.upload-abc123.tmp', age_hours=FRESH_HOURS)
        avatar = self.write('media/avatars/.avatar-abc123.tmp', age_hours=FRESH_HOURS)

        summary = self.sweep()

        for path in (part, upload, avatar):
            self.assertExists(path, 'mtime 在 max_age_hours 之内的暂存件不该动')
        self.assertEqual(0, summary['removed_files'])
        self.assertEqual(0, summary['reclaimed_bytes'])

    def test_stale_backup_is_reported_and_never_removed(self):
        backup = self.write('media/data/u1/one.csv.bak-0f3a9c')

        with self.assertLogs(staging_cleanup.__name__, level='WARNING') as logs:
            summary = self.sweep()

        self.assertExists(backup, '.bak-* 是发布补偿唯一的回滚副本：只报告不删')
        self.assertEqual(0, summary['removed_files'])
        self.assertEqual(1, len(summary['backups']))
        self.assertTrue(summary['backups'][0].endswith('one.csv.bak-0f3a9c'),
                        summary['backups'])
        self.assertEqual(1, len(logs.output), '汇总只该有一条 warning')
        self.assertIn('one.csv.bak-0f3a9c', logs.output[0])

    def test_keeps_unrelated_names(self):
        csv = self.write('media/data/u1/one.csv')
        other_tmp = self.write('media/data/u1/scratch.tmp')
        xlsx = self.write('media/data/u1/report.xlsx')

        summary = self.sweep()

        for path in (csv, other_tmp, xlsx):
            self.assertExists(path, '清扫器是白名单：只认 .part / .upload-*.tmp / .avatar-*.tmp')
        self.assertEqual(0, summary['removed_files'])
        self.assertEqual([], summary['backups'])

    def test_removes_stale_temp_root_residue(self):
        mpl = self.makedirs('temp/mpl_abc123')
        (mpl / 'fontlist.json').write_bytes(b'{}')
        self.touch(mpl, STALE_HOURS)      # 写入子项会刷新 mtime，最后再回拨
        export = self.write('temp/lqdp_export_abc.xlsx')
        bystander = self.write('temp/keep.csv.part')

        summary = self.sweep()

        self.assertMissing(mpl)
        self.assertMissing(export)
        self.assertExists(bystander, 'temp_root 只认 mpl_* 目录与 lqdp_export_*.xlsx')
        self.assertEqual(1, summary['removed_dirs'])
        self.assertEqual(1, summary['removed_files'])

    def test_keeps_fresh_temp_root_residue(self):
        mpl = self.makedirs('temp/mpl_abc123', age_hours=FRESH_HOURS)
        export = self.write('temp/lqdp_export_abc.xlsx', age_hours=FRESH_HOURS)

        summary = self.sweep()

        self.assertExists(mpl)
        self.assertExists(export)
        self.assertEqual((0, 0), (summary['removed_dirs'], summary['removed_files']))


class ScopeTests(SweepTestBase):
    """清扫范围与符号链接：一个字节都不许越出 ``media_root`` / ``temp_root``。"""

    def test_sibling_data_directory_outside_media_root_is_untouched(self):
        part = self.write('Data/keep.csv.part')
        upload = self.write('Data/.upload-keep.tmp')
        backup = self.write('Data/keep.csv.bak-0f3a')

        summary = self.sweep()

        for path in (part, upload, backup):
            self.assertExists(path, 'MEDIA_ROOT 之外的私有样例目录一个字节都不碰')
        self.assertEqual(0, summary['removed_files'])
        self.assertEqual([], summary['backups'])

    def test_does_not_follow_directory_symlinks(self):
        outside = self.root / 'outside'
        outside.mkdir()
        target = outside / 'leak.csv.part'
        target.write_bytes(b'x' * 4)
        self.touch(target, STALE_HOURS)
        link = self.media / 'data' / 'linked'
        link.parent.mkdir(parents=True, exist_ok=True)
        try:
            os.symlink(outside, link, target_is_directory=True)
        except (OSError, NotImplementedError, AttributeError) as exc:
            self.skipTest(f'本机不允许创建目录符号链接：{exc}')

        summary = self.sweep()

        self.assertExists(target, '清扫沿目录符号链接走出了 MEDIA_ROOT')
        self.assertEqual(0, summary['removed_files'])


class DryRunTests(SweepTestBase):
    """``dry_run=True`` 只统计候选：不上锁、不删除。"""

    def test_dry_run_counts_candidates_without_deleting_or_locking(self):
        part = self.write('media/data/u1/one.csv.part', size=12)
        mpl = self.makedirs('temp/mpl_abc123')
        backup = self.write('media/data/u1/one.csv.bak-0f3a')

        with self.assertLogs(staging_cleanup.__name__, level='WARNING'):
            summary = self.sweep(dry_run=True)

        self.assertExists(part)
        self.assertExists(mpl)
        self.assertExists(backup)
        self.assertEqual(1, summary['removed_files'])
        self.assertEqual(1, summary['removed_dirs'])
        self.assertEqual(12, summary['reclaimed_bytes'])
        self.assertEqual(1, len(summary['backups']))
        self.assertFalse((self.root / LOCK_FILENAME).exists(),
                         'dry_run 不该去碰 media 协调锁')


class FailureIsolationTests(SweepTestBase):
    """单个删除失败只进 ``errors`` 并继续下一个：清扫是 best-effort，绝不抛。"""

    def test_remove_failure_lands_in_errors_and_sweep_continues(self):
        bad = self.write('media/data/u1/a.csv.part')
        good = self.write('media/data/u1/b.csv.part')
        real_remove = os.remove

        def flaky(target, *args, **kwargs):
            if os.path.basename(os.fspath(target)) == 'a.csv.part':
                raise OSError(13, 'permission denied')
            return real_remove(target, *args, **kwargs)

        with mock.patch.object(staging_cleanup.os, 'remove', flaky):
            with self.assertLogs(staging_cleanup.__name__, level='WARNING') as logs:
                summary = self.sweep()

        self.assertExists(bad)
        self.assertMissing(good)
        self.assertEqual(1, summary['removed_files'])
        self.assertEqual(1, len(summary['errors']))
        self.assertIn('a.csv.part', summary['errors'][0])
        self.assertIn('a.csv.part', logs.output[0])

    def test_rmtree_failure_lands_in_errors_and_sweep_continues(self):
        bad = self.makedirs('temp/mpl_bad')
        good = self.makedirs('temp/mpl_good')
        real_rmtree = shutil.rmtree

        def flaky(target, *args, **kwargs):
            if os.path.basename(os.fspath(target)) == 'mpl_bad':
                raise OSError(32, 'in use')
            return real_rmtree(target, *args, **kwargs)

        with mock.patch.object(staging_cleanup.shutil, 'rmtree', flaky):
            with self.assertLogs(staging_cleanup.__name__, level='WARNING') as logs:
                summary = self.sweep()

        self.assertExists(bad)
        self.assertMissing(good)
        self.assertEqual(1, summary['removed_dirs'])
        self.assertEqual(1, len(summary['errors']))
        self.assertIn('mpl_bad', logs.output[0])


class SummaryContractTests(SweepTestBase):
    """返回字典键固定：调用方（启动摘要行、运维台账）按这套键取值。"""

    def test_summary_keys_and_types_are_pinned(self):
        summary = self.sweep()
        self.assertEqual(
            {'removed_files', 'removed_dirs', 'reclaimed_bytes', 'backups', 'errors'},
            set(summary))
        self.assertIsInstance(summary['removed_files'], int)
        self.assertIsInstance(summary['removed_dirs'], int)
        self.assertIsInstance(summary['reclaimed_bytes'], int)
        self.assertIsInstance(summary['backups'], list)
        self.assertIsInstance(summary['errors'], list)

    def test_missing_subtrees_are_not_errors(self):
        """全新安装没有 ``media/data``，temp 目录也可能不存在 —— 那不是错误。"""
        summary = staging_cleanup.sweep_stale_staging(
            media_root=self.media / 'missing', temp_root=self.temp / 'missing', now=NOW)
        self.assertEqual([], summary['errors'])
        self.assertEqual(0, summary['removed_files'])
        self.assertEqual(0, summary['removed_dirs'])


class FromSettingsTests(SimpleTestCase):
    """``sweep_stale_staging_from_settings`` 只负责取两个根，规则仍住在同一个实现里。"""

    def test_reads_media_root_from_settings_and_tempdir(self):
        with mock.patch.object(staging_cleanup, 'sweep_stale_staging',
                               return_value=dict(EMPTY_SUMMARY)) as spy, \
                mock.patch.object(staging_cleanup.tempfile, 'gettempdir',
                                  return_value='C:/tmp-root'):
            summary = staging_cleanup.sweep_stale_staging_from_settings(
                max_age_hours=6.0, dry_run=True)

        kwargs = spy.call_args.kwargs
        self.assertEqual(settings.MEDIA_ROOT, kwargs['media_root'])
        self.assertEqual('C:/tmp-root', kwargs['temp_root'])
        self.assertEqual(6.0, kwargs['max_age_hours'])
        self.assertTrue(kwargs['dry_run'])
        self.assertEqual(EMPTY_SUMMARY, summary)


class SkipEnvGuardTests(SweepTestBase):
    """``LQDP_SKIP_STAGING_SWEEP``：测试探针不得真扫、更不得真删**宿主机**的 temp 目录。

    ``test/backend/test_server_settings_profile.py`` 用子进程探针真调
    ``standalone._bootstrap``，而 ``sweep_stale_staging_from_settings`` 的 ``temp_root``
    是 ``tempfile.gettempdir()`` —— 那是本机的系统 temp，不是临时树。开关存在的唯一理由
    就是让这类探针不打真盘；因此本类的判据是「零值摘要 + 盘上一个字节没动 + 连锁都没取」。
    """

    ENV_KEY = 'LQDP_SKIP_STAGING_SWEEP'

    def setUp(self):
        super().setUp()
        # 本机若恰好留了这个变量，不该由它决定本类的红绿：先摘掉，用例各自 patch 后还原。
        prior = os.environ.pop(self.ENV_KEY, None)
        if prior is not None:
            self.addCleanup(os.environ.__setitem__, self.ENV_KEY, prior)

    def _sweep_from_settings(self):
        """走 settings 包装层，但把 ``gettempdir`` 钉进临时树。

        即便守卫失效（RED 态）也不能让用例去扫本机 temp —— 那正是本次要消灭的副作用。
        """
        with mock.patch.object(staging_cleanup.tempfile, 'gettempdir',
                               return_value=os.fspath(self.temp)):
            return staging_cleanup.sweep_stale_staging_from_settings()

    def test_truthy_values_skip_without_touching_stale_part(self):
        part = self.write('media/data/u1/one.csv.part')

        for value in ('1', 'true', 'TRUE', 'Yes', 'on', 'ON'):
            with self.subTest(value=value):
                with mock.patch.dict(os.environ, {self.ENV_KEY: value}):
                    summary = self._sweep_from_settings()
                self.assertExists(part, f'{self.ENV_KEY}={value} 时清扫仍动了盘')
                self.assertEqual(dict(EMPTY_SUMMARY), summary)

        self.assertIsInstance(summary['removed_files'], int)
        self.assertIsInstance(summary['backups'], list)
        self.assertIsInstance(summary['errors'], list)
        self.assertFalse((self.root / LOCK_FILENAME).exists(),
                         '跳过时必须连 media 锁都不取')

    def test_other_values_do_not_disable_the_sweep(self):
        """守卫按**真值字面量**判，不是「变量出现过就算」：``0`` 必须照常清扫。"""
        part = self.write('media/data/u1/one.csv.part')

        with mock.patch.dict(os.environ, {self.ENV_KEY: '0'}):
            summary = self._sweep_from_settings()

        self.assertMissing(part)
        self.assertEqual(1, summary['removed_files'])

    def test_explicit_roots_api_is_not_gated(self):
        """守卫只挂在 settings 包装层：显式传根的 API 仍按调用者的参数工作。"""
        part = self.write('media/data/u1/one.csv.part')

        with mock.patch.dict(os.environ, {self.ENV_KEY: '1'}):
            summary = self.sweep()

        self.assertMissing(part)
        self.assertEqual(1, summary['removed_files'])


# --- 接线面：启动入口 --------------------------------------------------------


class RunserverWiringTests(SimpleTestCase):
    """影子 ``runserver`` 在 ``super().run()`` 之前清扫；清扫抛错不许拦启动。"""

    @staticmethod
    def _patches(order_list):
        from apps.common.management.commands import runserver as command_module
        from django.core.management.commands.runserver import Command as CoreCommand

        def fake_sweep(**_kwargs):
            order_list.append('sweep')
            return dict(EMPTY_SUMMARY, removed_files=0)

        def fake_guard(bind_host, *args, **kwargs):
            order_list.append(f'guard:{bind_host}')

        def fake_run(_self, **options):
            order_list.append('serve')

        return command_module, CoreCommand, fake_sweep, fake_guard, fake_run

    def test_sweep_runs_after_the_guard_and_before_serving(self):
        order = []
        command_module, core, fake_sweep, fake_guard, fake_run = self._patches(order)
        with mock.patch.object(command_module, 'bootstrap_guard') as guard_stub, \
                mock.patch.object(staging_cleanup, 'sweep_stale_staging_from_settings',
                                  fake_sweep), \
                mock.patch.object(core, 'run', fake_run):
            guard_stub.enforce_bootstrap_interlocks.side_effect = fake_guard
            command_module.Command().run(addrport='127.0.0.1:8000')

        self.assertEqual(['guard:127.0.0.1:8000', 'sweep', 'serve'], order)

    def test_sweep_failure_never_blocks_startup(self):
        order = []
        command_module, core, _fake_sweep, _fake_guard, fake_run = self._patches(order)

        def boom(**_kwargs):
            raise RuntimeError('sweep exploded')

        with mock.patch.object(command_module, 'bootstrap_guard') as guard_stub, \
                mock.patch.object(staging_cleanup, 'sweep_stale_staging_from_settings', boom), \
                mock.patch.object(core, 'run', fake_run):
            guard_stub.enforce_bootstrap_interlocks.side_effect = lambda *a, **k: None
            with self.assertLogs(command_module.__name__, level='WARNING') as logs:
                command_module.Command().run(addrport='127.0.0.1:8000')

        self.assertEqual(['serve'], order, '清扫抛错不许把 runserver 拦在起服务之前')
        self.assertIn('sweep exploded', logs.output[0])


class StandaloneBootstrapWiringTests(SweepTestBase):
    """``standalone._bootstrap`` 末尾清扫并打印一行摘要；失败只打 warning。"""

    def _drive_bootstrap(self, sweep):
        import standalone

        with mock.patch.object(standalone, '_ensure_bootstrap_admin', return_value=None), \
                mock.patch.object(standalone, '_promote_superusers', return_value=[]), \
                mock.patch('django.core.management.call_command'), \
                mock.patch.object(staging_cleanup, 'sweep_stale_staging_from_settings', sweep), \
                override_settings(
                    BASE_DIR=self.root, MEDIA_ROOT=self.media,
                    STATIC_ROOT=self.root / 'static', WHITENOISE_USE_FINDERS=True), \
                captured_stdout() as out:
            standalone._bootstrap('127.0.0.1')
        return out.getvalue()

    def test_bootstrap_prints_one_summary_line(self):
        def fake_sweep(**_kwargs):
            return dict(EMPTY_SUMMARY, removed_files=2, removed_dirs=1, reclaimed_bytes=64)

        output = self._drive_bootstrap(fake_sweep)

        self.assertIn('[bootstrap] Staging sweep', output, output)

    def test_bootstrap_survives_sweep_failure(self):
        def boom(**_kwargs):
            raise RuntimeError('sweep exploded')

        output = self._drive_bootstrap(boom)

        self.assertIn('staging sweep skipped', output, output)
