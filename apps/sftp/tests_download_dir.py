"""SFTP 目录批量下载 SSE 生成器（download_dir_events）测试。

覆盖：
1. 进度按**总下载字节数**计算：percent = 累计字节 / 远端总字节（分块实时）；
2. 大文件下载期间发出中间进度事件（不再卡在低百分比）；
3. 单文件失败：清理半截文件 + error 事件 + 继续下一文件；
4. 整体超时（DirDownloadTimeout）：中止流 + 清理半截文件 + invalidate；
5. 客户端断开（GeneratorExit）：清理半截文件 + invalidate；
6. API 契约：SSE 响应 / 未连接 400 / 空目录 400 / 下载即注册；
7. DATA-4：同路径重下幂等（一行 + 计数刷新）、注册失败不得计入
   ``done.file_count`` 且必须发 error 事件（G7）。
"""

import os
import shutil
import tempfile
from unittest import mock

from django.contrib.auth import get_user_model
from django.test import override_settings

from rest_framework.test import APITestCase

from apps.common import active_temp
from apps.datafiles.models import DataCombination, DataFile
from apps.sftp import downloads as dl
from apps.sftp.views import SftpViewSet

User = get_user_model()


def _registry_key(path):
    """注册表内部归一化口径（``normcase(abspath())``），与 ``active_temp`` 一致。"""
    return os.path.normcase(os.path.abspath(str(path)))


class FakeRemoteFile:
    """按 chunk_size 分块返回内容，耗尽后返回 b''。"""

    def __init__(self, content, chunk_size):
        self._content = content
        self._chunk_size = chunk_size
        self.closed = False

    def read(self, n):
        if not self._content:
            return b''
        part = self._content[:self._chunk_size]
        self._content = self._content[self._chunk_size:]
        return part

    def close(self):
        self.closed = True


class FailAfterRemote(FakeRemoteFile):
    """读取 ``fail_after`` 次后抛出传输错误（模拟传输中断）。"""

    def __init__(self, content, chunk_size, fail_after):
        super().__init__(content, chunk_size)
        self._fail_after = fail_after
        self._calls = 0

    def read(self, n):
        self._calls += 1
        if self._calls > self._fail_after:
            raise OSError('connection reset by peer')
        return super().read(n)


class FakeSftp:
    """最小 SFTPClient 替身：open（分块读取）+ get_channel（channel_timeout 用）。"""

    def __init__(self, files, chunk_size=None, fail_after=None, broken=None):
        self._files = files                  # remote_path -> bytes
        self._chunk_size = chunk_size or dl.DOWNLOAD_CHUNK_SIZE
        self._fail_after = fail_after or {}  # remote_path -> 读取次数上限
        self._broken = broken or {}          # remote_path -> open 时抛出的异常

    def open(self, remote_path, mode='rb'):
        if remote_path in self._broken:
            raise self._broken[remote_path]
        content = self._files[remote_path]
        fail_after = self._fail_after.get(remote_path)
        if fail_after:
            return FailAfterRemote(content, self._chunk_size, fail_after)
        return FakeRemoteFile(content, self._chunk_size)

    def get_channel(self):
        ch = mock.MagicMock()
        ch.gettimeout.return_value = None
        return ch


def advancing(step):
    """返回每次调用递增 step 的假 time.time（控制节流与 deadline）。"""
    state = [0.0]

    def fake_time():
        state[0] += step
        return state[0]

    return fake_time


class _DirEventsFixture(APITestCase):
    """落盘隔离夹具：MEDIA_ROOT 与批次目录都建在本用例自己的 tmpdir 里。

    创建与删除**整体**在 ``override_settings(MEDIA_ROOT=...)`` 之下（lessons
    2026-11-27「Data/ 私有」+ 删除路径向上摘父目录那次事故）：注册链路里的
    ``store_file_path``/``import_path_key`` 都按 ``settings.MEDIA_ROOT`` 解析，
    覆盖没开就会把合成 CSV 写进真实数据目录。
    """

    def setUp(self):
        # 活动临时文件注册表是进程级全局的：先清空，避免前序用例的残留干扰断言。
        active_temp.discard_all()
        self.addCleanup(active_temp.discard_all)
        self.user = User.objects.create_user(username='dl_dir', password='pw')
        self._tmp = tempfile.mkdtemp(prefix='sftp_dir_test_')
        self.addCleanup(lambda: shutil.rmtree(self._tmp, ignore_errors=True))
        self._media_override = override_settings(
            MEDIA_ROOT=os.path.join(self._tmp, 'media')
        )
        self._media_override.enable()
        self.addCleanup(self._media_override.disable)
        self.local_dir = os.path.join(
            self._tmp, 'media', 'data', self.user.username, 'batch', 'bat')

    def _fl(self, entries):
        """构造 file_list：(remote_path, rel_path, size, mtime)。"""
        return [(r, rel, size, 0) for r, rel, size in entries]


class DownloadDirEventsTests(_DirEventsFixture):
    """download_dir_events 生成器（绕过 HTTP 层直接驱动）。"""


    def test_progress_percent_by_total_bytes(self):
        sftp = FakeSftp({
            '/r/a.csv': b'0' * 10,
            '/r/b.csv': b'1' * 20,
            '/r/c.csv': b'2' * 30,
        })
        fl = self._fl([
            ('/r/a.csv', 'a.csv', 10),
            ('/r/b.csv', 'b.csv', 20),
            ('/r/c.csv', 'c.csv', 30),
        ])
        events = list(dl.download_dir_events(
            sftp, self.user, fl, self.local_dir, 'bat', 600))

        progs = [e for e in events if e['event'] == 'progress']
        # 每个文件至少一个事件；percent = 累计字节 / 总字节（60）
        self.assertEqual([p['percent'] for p in progs], [17, 50, 100])
        self.assertEqual([p['bytes_done'] for p in progs], [10, 30, 60])
        self.assertTrue(all(p['total_bytes'] == 60 for p in progs))
        self.assertEqual(progs[-1]['current'], 3)
        self.assertEqual(progs[-1]['total'], 3)
        self.assertEqual(progs[-1]['filename'], 'c.csv')

        done = events[-1]
        self.assertEqual(done['event'], 'done')
        self.assertEqual(done['file_count'], 3)
        self.assertEqual(done['total'], 3)
        self.assertEqual(done['saved_dir'], self.local_dir)
        self.assertEqual(len([e for e in events if e['event'] == 'error']), 0)

        # 全部写出 + 下载即注册（batch）
        for name in ('a.csv', 'b.csv', 'c.csv'):
            self.assertTrue(os.path.exists(os.path.join(self.local_dir, name)))
        self.assertEqual(
            DataFile.objects.filter(owner=self.user, file_type='batch').count(), 3)

    def test_large_file_emits_intermediate_progress(self):
        sftp = FakeSftp({'/r/big.csv': b'z' * 3000}, chunk_size=700)
        fl = self._fl([('/r/big.csv', 'big.csv', 3000)])
        with mock.patch('apps.sftp.downloads.time.time',
                        side_effect=advancing(0.25)):
            events = list(dl.download_dir_events(
                sftp, self.user, fl, self.local_dir, 'bat', 600))

        progs = [e for e in events if e['event'] == 'progress']
        # 大文件分块到达：发出多个中间进度事件，百分比单调上升
        self.assertGreater(len(progs), 1)
        percents = [p['percent'] for p in progs]
        self.assertEqual(percents, sorted(percents))
        self.assertLess(progs[0]['percent'], 100)
        self.assertEqual(progs[-1]['percent'], 100)
        self.assertEqual(progs[-1]['bytes_done'], 3000)
        self.assertEqual(events[-1]['event'], 'done')

    def test_registers_batch_files_to_combination(self):
        """目录下载直接走 ``register_import_row``（不经 BatchDirImportView），
        必须自己 ensure 批次组合并挂到每个已注册文件上。"""
        sftp = FakeSftp({'/r/a.csv': b'a' * 10, '/r/b.csv': b'b' * 10})
        fl = self._fl([('/r/a.csv', 'a.csv', 10), ('/r/b.csv', 'b.csv', 10)])
        events = list(dl.download_dir_events(
            sftp, self.user, fl, self.local_dir, 'bat', 600))

        self.assertEqual(events[-1]['event'], 'done')
        combo = DataCombination.objects.get(
            owner=self.user, kind='batch', batch_name='bat')
        rows = DataFile.objects.filter(owner=self.user, file_type='batch')
        self.assertEqual(rows.count(), 2)
        self.assertEqual(
            set(rows.values_list('combination_id', flat=True)), {combo.id})

    def test_file_error_continues_and_cleans_partial(self):
        sftp = FakeSftp(
            {'/r/a.csv': b'a' * 10, '/r/b.csv': b'b' * 100, '/r/c.csv': b'c' * 10},
            chunk_size=40,
            fail_after={'/r/b.csv': 1},  # 读 40 字节后传输中断
        )
        fl = self._fl([
            ('/r/a.csv', 'a.csv', 10),
            ('/r/b.csv', 'b.csv', 100),
            ('/r/c.csv', 'c.csv', 10),
        ])
        events = list(dl.download_dir_events(
            sftp, self.user, fl, self.local_dir, 'bat', 600))

        errors = [e for e in events if e['event'] == 'error']
        self.assertEqual(len(errors), 1)
        self.assertEqual(errors[0]['filename'], 'b.csv')
        self.assertIn('connection reset', errors[0]['message'])
        self.assertEqual(events[-1]['event'], 'done')
        self.assertEqual(events[-1]['file_count'], 2)

        # b.csv 半截文件被清理（其余完整保留），未注册
        self.assertFalse(os.path.exists(os.path.join(self.local_dir, 'b.csv')))
        self.assertTrue(os.path.exists(os.path.join(self.local_dir, 'a.csv')))
        self.assertTrue(os.path.exists(os.path.join(self.local_dir, 'c.csv')))
        self.assertEqual(
            DataFile.objects.filter(owner=self.user, file_type='batch').count(), 2)

    def test_timeout_aborts_stream_and_cleans_partial(self):
        sftp = FakeSftp({'/r/a.csv': b'a' * 3000}, chunk_size=700)
        fl = self._fl([('/r/a.csv', 'a.csv', 3000)])
        with mock.patch('apps.sftp.downloads.time.time',
                        side_effect=advancing(600)), \
                mock.patch.object(dl.pool, 'invalidate') as invalidate:
            events = list(dl.download_dir_events(
                sftp, self.user, fl, self.local_dir, 'bat', 600))

        self.assertEqual([e['event'] for e in events], ['error'])
        self.assertIn('超时', events[0]['message'])
        # 半截文件被清理，未注册
        self.assertFalse(os.path.exists(os.path.join(self.local_dir, 'a.csv')))
        self.assertEqual(DataFile.objects.count(), 0)
        invalidate.assert_called_once_with(self.user.id)

    def test_generator_exit_cleans_partial(self):
        sftp = FakeSftp({'/r/a.csv': b'a' * 2000}, chunk_size=700)
        fl = self._fl([('/r/a.csv', 'a.csv', 2000)])
        with mock.patch('apps.sftp.downloads.time.time',
                        side_effect=advancing(0.2)), \
                mock.patch.object(dl.pool, 'invalidate') as invalidate:
            gen = dl.download_dir_events(
                sftp, self.user, fl, self.local_dir, 'bat', 600)
            next(gen)  # 拿到第一个中间 progress 事件（文件尚未读完）
            with self.assertRaises(GeneratorExit):
                gen.throw(GeneratorExit)

        self.assertFalse(os.path.exists(os.path.join(self.local_dir, 'a.csv')))
        self.assertEqual(DataFile.objects.count(), 0)
        invalidate.assert_called_once_with(self.user.id)

    def test_generator_exit_on_compensating_progress_cleans_part(self):
        """断连落在补偿进度事件上：part 已完整但未发布，仍必须被清理。

        远端列出的 size（2000）大于实际字节（1400）：第二块（也是最后一块）
        因节流不发进度，循环结束后补偿发一次。客户端恰好在这个补偿事件处
        断开时，旧实现已经把 ``current_partial`` 提前清空，于是完整的
        ``.part`` 留在磁盘、也永远等不到 ``.part``→最终名的发布。
        """
        sftp = FakeSftp({'/r/a.csv': b'a' * 1400}, chunk_size=700)
        fl = self._fl([('/r/a.csv', 'a.csv', 2000)])
        # 固定时间让第二块被节流（now - last_event == 0 < 0.1）
        with mock.patch('apps.sftp.downloads.time.time', return_value=1000.0), \
                mock.patch.object(dl.pool, 'invalidate') as invalidate:
            gen = dl.download_dir_events(
                sftp, self.user, fl, self.local_dir, 'bat', 600)
            next(gen)  # 第一块：循环内进度事件
            next(gen)  # 第二块被节流 ⇒ 补偿进度事件（part 已写完并关闭）
            with self.assertRaises(GeneratorExit):
                gen.throw(GeneratorExit)

        part = os.path.join(self.local_dir, 'a.csv' + dl.PART_SUFFIX)
        self.assertFalse(os.path.exists(part), '完整的 part 不得留在磁盘上')
        self.assertFalse(os.path.exists(os.path.join(self.local_dir, 'a.csv')))
        self.assertEqual(DataFile.objects.count(), 0)
        invalidate.assert_called_once_with(self.user.id)

    def test_registry_tracks_each_part_then_clears_after_publish(self):
        """每只文件传输中的 part 在册；发布成功后全部出册。"""
        sftp = FakeSftp({'/r/a.csv': b'a' * 10, '/r/b.csv': b'b' * 10})
        fl = self._fl([('/r/a.csv', 'a.csv', 10), ('/r/b.csv', 'b.csv', 10)])
        part_a = os.path.join(self.local_dir, 'a.csv' + dl.PART_SUFFIX)
        gen = dl.download_dir_events(sftp, self.user, fl, self.local_dir, 'bat', 600)
        next(gen)  # 第一只文件传输中：a 的 part 在册
        self.assertIn(_registry_key(part_a), active_temp.snapshot())

        rest = list(gen)
        self.assertEqual('done', rest[-1]['event'], rest[-1])
        self.assertEqual(rest[-1]['file_count'], 2)
        self.assertEqual(frozenset(), active_temp.snapshot(),
                         '两只都发布成功后注册表必须清空：' + repr(active_temp.snapshot()))

    def test_generator_exit_unregisters_part(self):
        sftp = FakeSftp({'/r/a.csv': b'a' * 2000}, chunk_size=700)
        fl = self._fl([('/r/a.csv', 'a.csv', 2000)])
        part = os.path.join(self.local_dir, 'a.csv' + dl.PART_SUFFIX)
        with mock.patch('apps.sftp.downloads.time.time',
                        side_effect=advancing(0.2)), \
                mock.patch.object(dl.pool, 'invalidate'):
            gen = dl.download_dir_events(sftp, self.user, fl, self.local_dir, 'bat', 600)
            next(gen)  # 第一个中间 progress 事件（文件尚未读完）
            self.assertIn(_registry_key(part), active_temp.snapshot())

            with self.assertRaises(GeneratorExit):
                gen.throw(GeneratorExit)

        self.assertFalse(os.path.exists(part))
        self.assertEqual(frozenset(), active_temp.snapshot(),
                         '断连清理删掉 part 后必须同步出册')


# 能被解析器认出 CTA8290D 的最小真料：行数不同的两份，用来验「重下同一
# rel_path 是一行 + 计数刷新」而不是「两行」。
CSV_1_ROW = (
    b'[GENERAL],\nTester_Type,CTA8290DPlus,\n[Data]\n'
    b'col1,col2\nu1,u2\nmin1,min2\nmax1,max2\n1,2\n'
)
CSV_3_ROWS = (
    b'[GENERAL],\nTester_Type,CTA8290DPlus,\n[Data]\n'
    b'col1,col2\nu1,u2\nmin1,min2\nmax1,max2\n1,2\n3,4\n5,6\n'
)


class DownloadDirIdempotentRegisterTests(_DirEventsFixture):
    """DATA-4 / D4·J3 + G7：目录下载的注册幂等与成功计数。

    旧实现每只文件调一次 ``register_import_row`` 且**无任何同路径守卫**，
    于是同一批次重下 N 次就留 N 行指向同一个物理文件（删其中一行即可
    把仍在用的文件摘掉）；``success_count += 1`` 又发生在注册**之前**，
    注册失败只留一条 warning，进度与 ``done.file_count`` 一起说谎。
    """

    def test_same_rel_path_redownloaded_registers_one_row(self):
        """同一 rel_path 连续两次：一行，且第二次是文档化的**刷新**。"""
        sftp = FakeSftp({'/r/a.csv': CSV_1_ROW})
        fl = self._fl([('/r/a.csv', 'a.csv', len(CSV_1_ROW))])

        first = list(dl.download_dir_events(
            sftp, self.user, fl, self.local_dir, 'bat', 600))
        self.assertEqual(first[-1]['event'], 'done', first[-1])
        self.assertEqual(first[-1]['file_count'], 1)
        rows_after_first = list(DataFile.objects.filter(
            owner=self.user, file_type='batch').values_list('pk', flat=True))
        self.assertEqual(len(rows_after_first), 1)

        second = list(dl.download_dir_events(
            sftp, self.user, fl, self.local_dir, 'bat', 600))
        self.assertEqual(second[-1]['event'], 'done', second[-1])
        rows = DataFile.objects.filter(owner=self.user, file_type='batch')
        self.assertEqual(
            rows.count(), 1,
            '同路径重下必须幂等：一行指向一个物理文件（D4/J3）')
        self.assertEqual(list(rows.values_list('pk', flat=True)), rows_after_first)
        # 刷新（不是 no-op）：重下仍然注册成功，计数照旧算它一只
        self.assertEqual(second[-1]['file_count'], 1)
        self.assertEqual(
            [e['event'] for e in second if e['event'] == 'error'], [])

    def test_redownload_refreshes_counters_on_the_existing_row(self):
        """远端内容变了：同一行必须把行/列计数刷成新值，而不是留旧值。"""
        fl = self._fl([('/r/a.csv', 'a.csv', len(CSV_1_ROW))])
        list(dl.download_dir_events(
            FakeSftp({'/r/a.csv': CSV_1_ROW}), self.user, fl,
            self.local_dir, 'bat', 600))
        pk = DataFile.objects.get(owner=self.user, file_type='batch').pk

        fl_grown = self._fl([('/r/a.csv', 'a.csv', len(CSV_3_ROWS))])
        events = list(dl.download_dir_events(
            FakeSftp({'/r/a.csv': CSV_3_ROWS}), self.user, fl_grown,
            self.local_dir, 'bat', 600))
        self.assertEqual(events[-1]['event'], 'done', events[-1])
        self.assertEqual(events[-1]['file_count'], 1)

        self.assertEqual(
            DataFile.objects.filter(owner=self.user, file_type='batch').count(), 1)
        row = DataFile.objects.get(pk=pk)
        self.assertGreater(
            row.row_count, 1,
            '刷新要把计数落到新内容（lessons 2026-11-29 同路径重传）')

    def test_registration_failure_is_not_counted_and_speaks_up(self):
        """G7：注册失败不得计入 file_count，且必须发 error 事件 + 出栈日志。"""
        sftp = FakeSftp({
            '/r/a.csv': CSV_1_ROW,
            '/r/b.csv': CSV_3_ROWS,
        })
        fl = self._fl([
            ('/r/a.csv', 'a.csv', len(CSV_1_ROW)),
            ('/r/b.csv', 'b.csv', len(CSV_3_ROWS)),
        ])
        # R6③：patch 消费模块的绑定（downloads 里的 register_import_row 是
        # from-import 生成的独立绑定，patch 包名或来源模块都不生效）。
        with mock.patch.object(
                dl, 'register_import_row',
                side_effect=RuntimeError('database is locked')) as reg, \
                self.assertLogs('apps.sftp.downloads', level='WARNING') as cm:
            events = list(dl.download_dir_events(
                sftp, self.user, fl, self.local_dir, 'bat', 600))

        self.assertEqual(reg.call_count, 2)
        done = events[-1]
        self.assertEqual(done['event'], 'done', done)
        self.assertEqual(
            done['file_count'], 0,
            '一只都没注册成功 ⇒ file_count 必须是 0，不是「下载了几只」')
        self.assertEqual(done['total'], 2)
        errors = [e for e in events if e['event'] == 'error']
        self.assertEqual(
            [e['filename'] for e in errors], ['a.csv', 'b.csv'], errors)
        self.assertIn('登记失败', errors[0]['message'])
        # 失败要出声：日志必须带 exc_info（否则只有消息，栈丢了）
        self.assertTrue(
            any('Traceback' in line or 'database is locked' in line
                for line in cm.output), cm.output)
        self.assertEqual(DataFile.objects.filter(owner=self.user).count(), 0)

    def test_partial_registration_failure_counts_only_registered_files(self):
        """只有第二只注册失败 ⇒ file_count == 1，且 error 事件指向第二只。"""
        sftp = FakeSftp({
            '/r/a.csv': CSV_1_ROW,
            '/r/b.csv': CSV_3_ROWS,
        })
        fl = self._fl([
            ('/r/a.csv', 'a.csv', len(CSV_1_ROW)),
            ('/r/b.csv', 'b.csv', len(CSV_3_ROWS)),
        ])
        real = dl.register_import_row
        calls = []

        def flaky(user, path, *args, **kwargs):
            calls.append(path)
            if len(calls) == 2:
                raise RuntimeError('registration exploded')
            return real(user, path, *args, **kwargs)

        with mock.patch.object(dl, 'register_import_row', side_effect=flaky):
            events = list(dl.download_dir_events(
                sftp, self.user, fl, self.local_dir, 'bat', 600))

        done = events[-1]
        self.assertEqual(done['event'], 'done', done)
        self.assertEqual(done['file_count'], 1, done)
        errors = [e for e in events if e['event'] == 'error']
        self.assertEqual([e['filename'] for e in errors], ['b.csv'], errors)
        self.assertEqual(
            list(DataFile.objects.filter(
                owner=self.user, file_type='batch').values_list(
                    'filename', flat=True)),
            ['a.csv'])


class DownloadDirApiTests(APITestCase):
    """POST /api/v1/sftp/download_dir/ 契约。"""

    def setUp(self):
        active_temp.discard_all()
        self.addCleanup(active_temp.discard_all)
        self.user = User.objects.create_user(username='dl_dir_api', password='pw')
        self.client.force_authenticate(self.user)
        self._tmp = tempfile.mkdtemp(prefix='sftp_dir_api_')
        self.addCleanup(lambda: shutil.rmtree(self._tmp, ignore_errors=True))
        self._media_override = override_settings(
            MEDIA_ROOT=os.path.join(self._tmp, 'media')
        )
        self._media_override.enable()
        self.addCleanup(self._media_override.disable)

    def test_streams_progress_with_bytes_and_done(self):
        sftp = FakeSftp({
            '/r/x.csv': b'x' * 10,
            '/r/y.csv': b'y' * 20,
        })
        file_list = [
            ('/r/x.csv', 'x.csv', 10, 0),
            ('/r/y.csv', 'y.csv', 20, 0),
        ]
        # 注意：patch 类方法后 MagicMock 不做描述符绑定，side_effect 只收到
        # 实例调用时的实参（self 不自动传入）——lambda 5 参而非 6 参
        with mock.patch.object(SftpViewSet, '_get_connection', return_value=sftp), \
                mock.patch.object(
                    SftpViewSet, '_collect_files',
                    side_effect=lambda _s, _p, result, _r, _o: result.extend(file_list)):
            resp = self.client.post(
                '/api/v1/sftp/download_dir/',
                {'path': '/r', 'timeout': 60}, format='json')

        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp['Content-Type'], 'text/event-stream')
        raw = b''.join(resp.streaming_content)
        self.assertIn(b'"event": "progress"', raw)
        self.assertIn(b'"bytes_done"', raw)
        self.assertIn(b'"total_bytes"', raw)
        self.assertIn(b'"event": "done"', raw)
        # 下载即注册（batch）
        self.assertEqual(
            DataFile.objects.filter(owner=self.user, file_type='batch').count(), 2)

    def test_padded_dir_name_registers_normalized_batch(self):
        """远端目录名带空格：本地目录、行与组合都用同一个规范化键。"""
        sftp = FakeSftp({'/r/a.csv': b'a' * 10})
        file_list = [('/r/a.csv', 'a.csv', 10, 0)]
        with mock.patch.object(SftpViewSet, '_get_connection', return_value=sftp), \
                mock.patch.object(
                    SftpViewSet, '_collect_files',
                    side_effect=lambda _s, _p, result, _r, _o: result.extend(file_list)):
            resp = self.client.post(
                '/api/v1/sftp/download_dir/',
                {'path': '/r/ LOT-PAD '}, format='json')

        self.assertEqual(resp.status_code, 200)
        b''.join(resp.streaming_content)
        local_file = os.path.join(
            self._tmp, 'media', 'data', self.user.username, 'batch',
            'LOT-PAD', 'a.csv')
        self.assertTrue(os.path.isfile(local_file), local_file)
        combo = DataCombination.objects.get(
            owner=self.user, kind='batch', batch_name='LOT-PAD')
        row = DataFile.objects.get(owner=self.user, filename='a.csv')
        self.assertEqual(row.batch_name, 'LOT-PAD')
        self.assertEqual(row.combination_id, combo.id)

    def test_same_dir_downloaded_twice_registers_one_row_per_file(self):
        """DATA-4 端到端形态：同一批次目录连下两次 ⇒ 每只文件仍只有一行。

        视图层（``download_dir``）没有重名碰撞处理（不像 ``download_and_parse``
        走 ``resolve_local_path`` 拿后缀新名）：``safe_local_file_path`` 恒返回
        同一个本地路径，第二次是覆盖写 ⇒ 旧实现必然注册出指向同一文件的第二行。
        """
        sftp = FakeSftp({'/r/a.csv': CSV_1_ROW, '/r/b.csv': CSV_3_ROWS})
        file_list = [
            ('/r/a.csv', 'a.csv', len(CSV_1_ROW), 0),
            ('/r/b.csv', 'b.csv', len(CSV_3_ROWS), 0),
        ]
        with mock.patch.object(SftpViewSet, '_get_connection', return_value=sftp), \
                mock.patch.object(
                    SftpViewSet, '_collect_files',
                    side_effect=lambda _s, _p, result, _r, _o: result.extend(file_list)):
            for _round in range(2):
                resp = self.client.post(
                    '/api/v1/sftp/download_dir/',
                    {'path': '/r', 'timeout': 60}, format='json')
                self.assertEqual(resp.status_code, 200)
                raw = b''.join(resp.streaming_content)
                self.assertIn(b'"event": "done"', raw)
                rows = DataFile.objects.filter(
                    owner=self.user, file_type='batch')
                self.assertEqual(
                    rows.count(), 2,
                    f'第 {_round + 1} 轮后行数应仍是 2（每文件一行），'
                    f'实际 {rows.count()}: '
                    f'{list(rows.values_list("pk", "file_path"))}')
                self.assertEqual(
                    rows.values_list('file_path', flat=True).distinct().count(), 2,
                    '两行不许指向同一规范化路径')

    def test_rejects_combination_id(self):
        """与 download_and_parse 同语义：批次导入自动建组合，不接受 combination_id。"""
        resp = self.client.post(
            '/api/v1/sftp/download_dir/',
            {'path': '/r', 'combination_id': 5}, format='json')
        self.assertEqual(resp.status_code, 400)
        self.assertEqual(resp.data['code'], 'batch_combination_automatic')

    def test_not_connected_returns_400(self):
        with mock.patch.object(SftpViewSet, '_get_connection', return_value=None):
            resp = self.client.post(
                '/api/v1/sftp/download_dir/', {'path': '/r'}, format='json')
        self.assertEqual(resp.status_code, 400)
        self.assertEqual(resp.data['code'], 'not_connected')

    def test_empty_dir_returns_400(self):
        with mock.patch.object(SftpViewSet, '_get_connection',
                               return_value=FakeSftp({})), \
                mock.patch.object(
                    SftpViewSet, '_collect_files',
                    side_effect=lambda _s, _p, _r, _rp, _o: None):
            resp = self.client.post(
                '/api/v1/sftp/download_dir/', {'path': '/r'}, format='json')
        self.assertEqual(resp.status_code, 400)
        self.assertIn('目录为空', resp.data['code'])
