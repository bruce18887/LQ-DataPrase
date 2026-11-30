"""DATA-4：统一幂等注册（``register_import_row`` 走同一守卫）+ 并发边界。

钉的是「同一个物理路径只能有一行」这条不变量，以及它**由谁保证**：

- 旧实现里 ``register_import_row``（SFTP 下载、目录下载、修复中心孤儿导入共用）
  直接调 ``_helpers._register_file``，**没有** ``import_or_refresh_file`` 的
  同路径守卫，也没有任何导入锁 —— 于是同一批数据重下 N 次就留 N 行指向同一个
  文件（D4/J3），删其中一行能把仍在用的文件摘掉（DATA-5 的入口条件）。
- 六个调用点（``apps/sftp/downloads.py`` ×2、``apps/sftp/views.py`` ×4、
  ``apps/datafiles/views/browse_views.py`` ×1）当时**都不持** ``import_owner_lock``
  （grep 可验：这三个模块连该符号都没导入），所以「owner 锁由调用方持有」这句
  计划前提不成立：守卫必须在 ``register_import_row`` 内部取，否则注册变成
  完全无锁，竞态只会更糟。

runner: ``manage.py test test.backend.test_registration_idempotency``
"""

import os
import shutil
import tempfile
import threading
from concurrent.futures import ThreadPoolExecutor
from contextlib import nullcontext
from unittest.mock import patch

import pandas as pd
from django.contrib.auth import get_user_model
from django.db import connections
from django.db.models import QuerySet
from django.test import TransactionTestCase, override_settings

from apps.datafiles.models import DataFile
from apps.datafiles.views import _helpers
from apps.datafiles.views.import_coordinator import (
    import_owner_lock,
    import_path_key,
    register_import_row,
)

User = get_user_model()

# 解析器认得的 CTA8290D 最小料（与 test_combination_integrity 同形）：
# 两份行数不同，用来区分「刷新」与「再建一行」。
CSV_1 = (
    b'[GENERAL],\nTester_Type,CTA8290DPlus,\n[Data]\n'
    b'col1,col2\nu1,u2\nmin1,min2\nmax1,max2\n1,2\n'
)
CSV_3 = (
    b'[GENERAL],\nTester_Type,CTA8290DPlus,\n[Data]\n'
    b'col1,col2\nu1,u2\nmin1,min2\nmax1,max2\n1,2\n3,4\n5,6\n'
)


def parsed_of(rows, cols, fmt='CTA8290D', program='PROG_A', declared=None):
    """构造 ``parse_file_meta`` 的 6 元组返回形状（``(fmt, df, meta, rc, cc, prog)``）。

    ``df`` 用真 ``DataFrame``：注册链路的创建分支会把它交给
    ``put_cached_parsed_file``（要 ``df.columns`` 等真属性），替身会让本用例
    以崩溃代红 —— 判据要红在断言上，不是红在前置炸掉上。
    """
    df = pd.DataFrame(
        [[n * cols + c for c in range(cols)] for n in range(rows)],
        columns=[f'col{c}' for c in range(cols)],
    )
    meta = {'declared_total': declared} if declared is not None else {}
    return (fmt, df, meta, rows, cols, program)


class _RegisterFixture(TransactionTestCase):
    def setUp(self):
        self.media = tempfile.mkdtemp(prefix='reg-idem-')
        self.addCleanup(shutil.rmtree, self.media, ignore_errors=True)
        override = override_settings(MEDIA_ROOT=self.media)
        override.enable()
        self.addCleanup(override.disable)
        self.user = User.objects.create_user('reg_owner', password='x')

    def disk_file(self, rel, content=CSV_1):
        """在 MEDIA_ROOT 内落一只真文件（注册要 stat 它）。

        返回绝对路径 —— 注册链路自己会经 ``store_file_path`` 相对化入库，
        测试拿绝对路径才能和 ``import_path_key`` 的口径对齐。
        """
        path = os.path.join(self.media, rel)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, 'wb') as fh:
            fh.write(content)
        return path


class RegisterImportRowIdempotencyTests(_RegisterFixture):
    """``register_import_row`` 与上传/ZIP 目录共用同一条幂等守卫。"""

    def test_same_path_twice_yields_one_row_and_is_a_refresh(self):
        path = self.disk_file('data/reg_owner/batch/LOT/a.csv')

        first = register_import_row(self.user, path, 'batch', 'LOT')
        second = register_import_row(self.user, path, 'batch', 'LOT')

        rows = DataFile.objects.filter(owner=self.user, file_type='batch')
        self.assertEqual(
            rows.count(), 1,
            '同一物理路径注册两次必须只有一行（D4/J3）')
        self.assertEqual(first.pk, second.pk, '第二次是刷新既有行，不是新建')
        self.assertTrue(getattr(first, '_import_created', False))
        self.assertFalse(
            getattr(second, '_import_created', None),
            '刷新必须如实标记未新建：调用方靠它区分 created/refreshed')

    def test_relative_stored_form_and_absolute_input_share_a_row(self):
        """库存相对形式、调用方传绝对形式 ⇒ 守卫仍要认得出同一路径。

        注意输入契约：``register_import_row`` 的 ``file_path`` 必须是**磁盘上
        真的存在**的路径（``_register_file`` 直接 ``os.path.getsize`` 它），
        相对路径会按进程 CWD 解析而不是 MEDIA_ROOT ⇒ 双格式只出现在**入库后**
        的 ``file_path`` 列上（2026-08-21 起相对化）。要验的是「用库里那串相对
        值反解出的绝对路径再注册一次，必须命中同一行」，而这正是
        ``import_path_key`` 先 ``resolve_file_path`` 再 normcase 的理由。
        """
        abs_path = self.disk_file('data/reg_owner/batch/LOT/a.csv')
        first = register_import_row(self.user, abs_path, 'batch', 'LOT')
        self.assertFalse(
            os.path.isabs(first.file_path),
            f'前提：新行按相对形式入库,实际 {first.file_path!r}')

        reread = _helpers.resolve_file_path(first.file_path)
        second = register_import_row(self.user, reread, 'batch', 'LOT')

        self.assertEqual(DataFile.objects.filter(owner=self.user).count(), 1)
        self.assertEqual(first.pk, second.pk)
        self.assertEqual(import_path_key(abs_path), import_path_key(reread))

    def test_case_only_variant_reuses_one_row_on_windows(self):
        """幂等键 == ``import_path_key``（含 normcase），不是逐字串比较。

        仅 Windows 成立：POSIX 上大小写不同是两只真文件，必须各留一行
        （CI 跑 Linux，所以这条按 ``os.name`` 跳过，别让它变成假绿）。
        """
        if os.name != 'nt':
            self.skipTest('Windows paths are case-insensitive')
        lower = self.disk_file('data/reg_owner/batch/LOT/a.csv')
        upper = os.path.join(os.path.dirname(lower), 'A.CSV')
        self.assertEqual(
            import_path_key(lower), import_path_key(upper),
            '前提：本机 normcase 认为这是同一只文件')

        register_import_row(self.user, lower, 'batch', 'LOT')
        register_import_row(self.user, upper, 'batch', 'LOT')
        self.assertEqual(
            DataFile.objects.filter(owner=self.user, file_type='batch').count(), 1,
            '孤儿扫描的大小写重复（DATA-6）在注册这层必须收敛成一行')

    def test_refresh_updates_only_counter_columns_not_whole_metadata(self):
        """刷新只 UPDATE 计数/格式列：整份 parser metadata 不落库。

        探针打在 ``QuerySet.update`` 的类方法上（写法照
        ``test_combination_integrity.test_refresh_conditional_update_zero_rows_…``，
        按 ``queryset.model is DataFile`` 过滤），断的是**写形**而不是读回来的
        值 —— ``DataFile.save()`` 的整行写会把 10 个解析列重新塞进 UPDATE 列表，
        那种写法在这里必须红（lessons 2026-11-29「同路径重传不要写整份
        parser metadata」）。
        """
        path = self.disk_file('data/reg_owner/batch/LOT/a.csv')
        row = register_import_row(self.user, path, 'batch', 'LOT')
        original_pk = row.pk

        allowed = {
            'row_count', 'col_count', 'declared_row_count', 'format_type',
            'status', 'program_name', 'combination_id', 'batch_no', 'tags',
            'updated_at',
        }
        original_update = QuerySet.update
        writes = []

        def probing_update(queryset, **kwargs):
            if queryset.model is DataFile:
                writes.append(kwargs)
            return original_update(queryset, **kwargs)

        with patch.object(QuerySet, 'update', probing_update):
            refreshed = register_import_row(
                self.user, path, 'batch', 'LOT',
                parsed=parsed_of(9, 4, declared=9))

        self.assertIsNotNone(refreshed)
        self.assertEqual(refreshed.pk, original_pk)
        self.assertTrue(writes, f'刷新没走 QuerySet.update: {writes}')
        for written in writes:
            self.assertFalse(
                set(written) - allowed,
                f'刷新写了白名单之外的列: {sorted(set(written) - allowed)}')
            self.assertNotIn('metadata', written,
                             '同路径重传不得把整份 parser metadata 落库')

        refreshed.refresh_from_db()
        self.assertEqual(refreshed.row_count, 9)
        self.assertEqual(refreshed.col_count, 4)
        self.assertEqual(refreshed.declared_row_count, 9)
        self.assertEqual(refreshed.metadata, {})

    def test_post_create_invariant_rejects_a_second_row_for_one_path(self):
        """不变量由**库里的实际行数**兜底，而不是调用方守不守规矩。

        把守卫本身短路掉（``find_existing_import_row`` 恒返 None，模拟「另一个
        写者在我们读之前就插了行」）：注册必须失败并回滚，库里仍只有一行。
        这条是「app-level etiquette → DB-level invariant」的正向证据。
        """
        from apps.datafiles.views import import_coordinator

        path = self.disk_file('data/reg_owner/batch/LOT/a.csv')
        register_import_row(self.user, path, 'batch', 'LOT')
        self.assertEqual(DataFile.objects.count(), 1)

        real_find = import_coordinator.find_existing_import_row
        import_coordinator.find_existing_import_row = (
            lambda *a, **k: None)  # 守卫被绕过
        self.addCleanup(
            setattr, import_coordinator, 'find_existing_import_row', real_find)

        with self.assertRaises(Exception) as ctx:
            register_import_row(self.user, path, 'batch', 'LOT')
        self.assertIn('同路径', str(ctx.exception))
        self.assertEqual(
            DataFile.objects.filter(owner=self.user).count(), 1,
            '第二行必须随事务回滚：宁可注册失败，不许两行指一个文件')

    def test_owner_and_path_locks_are_acquired_internally(self):
        """计划前提订正：现存调用点都不持导入锁 ⇒ 锁必须在函数内部取。

        只数「取了几次锁」，不数锁的语义（语义由
        ``test_combination_integrity`` 的 ``test_owner_import_lock_serializes_same_owner``
        / ``test_import_path_lock_serializes_threads`` 钉）。
        """
        from apps.datafiles.views import import_coordinator

        path = self.disk_file('data/reg_owner/batch/LOT/a.csv')
        owners, targets = [], []
        real_owner = import_coordinator.import_owner_lock
        real_target = import_coordinator.import_path_lock

        def spy_owner(owner):
            owners.append(owner.pk)
            return real_owner(owner)

        def spy_target(owner, target):
            targets.append(target)
            return real_target(owner, target)

        import_coordinator.import_owner_lock = spy_owner
        import_coordinator.import_path_lock = spy_target
        self.addCleanup(setattr, import_coordinator, 'import_owner_lock', real_owner)
        self.addCleanup(setattr, import_coordinator, 'import_path_lock', real_target)

        register_import_row(self.user, path, 'batch', 'LOT')

        # owner 锁的实现本身就是「对 .owner-import 这个假目标取一次路径锁」，
        # 所以判据必须是**目标等于这只文件**，不是「取过锁」——上一版只数
        # len(targets)==1，结果旧实现（只取 owner 锁）也凑够 1 而假绿。
        wanted = import_path_key(path)
        self.assertEqual(owners, [self.user.pk], '注册必须持 owner 锁')
        self.assertEqual(
            sum(1 for t in targets if import_path_key(t) == wanted), 1,
            f'必须且只一次对目标文件路径取锁,实际下沉到 OS 锁: {targets}')

    def test_same_path_different_identity_is_two_rows_pinned_for_data5(self):
        """已知边界（钉住，不是背书）：守卫的同一性元组含 file_type/batch_name。

        所以「同一文件既当 single 又当 batch 登记」仍是两行 —— 那属于 DATA-5
        的删除侧保护范围（``path_has_other_references`` 扫的是全部行），
        本批刻意不改 ``find_existing_import_row`` 的语义（DATA-2/3 已评审过它）。
        """
        path = self.disk_file('data/reg_owner/batch/LOT/a.csv')
        single = register_import_row(self.user, path, 'single')
        batch = register_import_row(self.user, path, 'batch', 'LOT')
        self.assertNotEqual(single.pk, batch.pk)
        self.assertEqual(DataFile.objects.filter(owner=self.user).count(), 2)


class OwnerLockReentrancyTests(_RegisterFixture):
    """``import_owner_lock`` 必须可重入，否则嵌套调用会自锁死。

    ``register_import_row`` 现在自己取 owner 锁。将来任何调用方（例如
    ``_helpers._register_zip_batch_locked`` 那一类「已持锁」的写法）在外面包
    一层，就会在同一线程上对同一把文件锁二次加锁：Windows ``msvcrt.locking``
    与 POSIX ``flock`` 都是**按 fd** 生效的，第二个 fd 会永远排队 —— 症状是
    下载线程挂死，不是报错。

    本用例的第一版让 spy 透传到真锁，跑出来**直接挂死**（2026-11-30 实测：
    ``data4-red`` 那一轮卡在同一条用例上，整轮 >7min 被杀）—— 那正是这条风险
    的实证。所以判据改成数「下沉到 OS 锁几次」：嵌套应当免费（1 次），而 spy
    用 ``nullcontext`` 顶替真锁，用例本身永不可能再挂死。
    """

    def test_nested_owner_lock_does_not_touch_the_os_lock(self):
        """spy 用 ``nullcontext`` 顶替真锁：只数下沉次数，用例本身不可能挂死。"""
        from apps.datafiles.views import import_coordinator

        calls = []
        real = import_coordinator.import_path_lock

        def counting(owner, target):
            calls.append(target)
            return nullcontext()

        import_coordinator.import_path_lock = counting
        self.addCleanup(
            setattr, import_coordinator, 'import_path_lock', real)

        with import_owner_lock(self.user):
            with import_owner_lock(self.user):
                pass

        self.assertEqual(
            len(calls), 1,
            f'嵌套取同一把 owner 锁应当免费，实际下沉到 OS 锁 {len(calls)} 次: {calls}')

    def test_different_owners_still_take_their_own_lock(self):
        """重入判定按 owner 分键：换账号必须真去取锁（别把守卫改成恒 no-op）。"""
        from apps.datafiles.views import import_coordinator

        other = User.objects.create_user('reg_other', password='x')
        targets = []
        real = import_coordinator.import_path_lock

        def spy(owner, target):
            targets.append((owner.pk, target))
            return real(owner, target)

        import_coordinator.import_path_lock = spy
        self.addCleanup(
            setattr, import_coordinator, 'import_path_lock', real)

        with import_owner_lock(self.user):
            with import_owner_lock(other):
                pass

        self.assertEqual(len(targets), 2, targets)
        self.assertEqual({pk for pk, _ in targets},
                         {self.user.pk, other.pk})


class ConcurrentRegisterTests(TransactionTestCase):
    """并发注册同一物理路径 ⇒ 只能一行。

    **能复现什么**：两条真线程各自开一条 SQLite 连接，同时进
    ``register_import_row``。``TransactionTestCase`` 不包外层原子块，写下去就是
    真提交，所以「两个人同时读到没有既有行」这段窗口是**真在跑**的：没锁、没
    守卫的旧实现必然落两行（红），加了 owner 锁 + 路径锁 + 库内后置校验的新
    实现落到一行（绿）。

    **不能复现什么**：跨**进程**争用（多 worker 部署才是真实形态）。文件锁
    ``import_path_lock`` 是按 OS 文件生效的，跨进程确实会互斥，但单进程测试里
    只有线程维度；SQLite 的库级写锁又会把纯 DB 竞态抹平，所以「只靠
    ``select_for_update`` 挡住」这种说法在这里既证不真也证不伪 —— 真正兜住
    跨进程的是 owner 锁 + 那条库内后置校验（见
    ``test_post_create_invariant_rejects_a_second_row_for_one_path``，它是用短路
    守卫的方式把同一形状造出来的）。跑完必须 ``connections.close_all()``，
    否则线程留下的连接会毒化后续用例。
    """

    def setUp(self):
        self.media = tempfile.mkdtemp(prefix='reg-conc-')
        self.addCleanup(shutil.rmtree, self.media, ignore_errors=True)
        override = override_settings(MEDIA_ROOT=self.media)
        override.enable()
        self.addCleanup(override.disable)
        self.user = User.objects.create_user('reg_conc', password='x')
        self.path = os.path.join(
            self.media, 'data', 'reg_conc', 'batch', 'LOT', 'a.csv')
        os.makedirs(os.path.dirname(self.path), exist_ok=True)
        with open(self.path, 'wb') as fh:
            fh.write(CSV_1)

    def test_two_threads_same_path_register_one_row(self):
        barrier = threading.Barrier(2)
        errors = []

        def worker():
            try:
                barrier.wait(timeout=5)
                register_import_row(self.user, self.path, 'batch', 'LOT')
            except Exception as exc:  # pragma: no cover - 失败信息进断言
                errors.append(exc)
            finally:
                connections.close_all()

        try:
            with ThreadPoolExecutor(max_workers=2) as pool:
                list(pool.map(lambda _: worker(), range(2)))
        finally:
            connections.close_all()

        rows = list(DataFile.objects.filter(
            owner=self.user, file_type='batch').values_list('pk', 'file_path'))
        self.assertFalse(errors, f'并发注册抛错: {errors}')
        self.assertEqual(
            len(rows), 1, f'同一物理路径并发注册出了 {len(rows)} 行: {rows}')
