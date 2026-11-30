"""SFTP 非流式下载端点的落盘原子性（OPS-6 C2 同族，`apps/sftp/views.py`）。

`fa5cbc86` 的作者复核指出：`views.py` 四个直接落盘的端点用 ``sftp.get(...)`` 把字节
**写到最终文件名**，既没有 staging 也没有 media 锁 —— 与 OPS-6 为上传侧消掉的同一
个缺陷类：整个传输窗口里 ``MEDIA_ROOT`` 下摆着一份半截 CSV，``backup_media`` 一拍就
把它 tar 进归档（「tar 拍到半截文件」没有任何收敛路径，见
``apps/common/media_coordinator.py`` 模块头的推论）。

对**每个**端点各钉三件事：
1. 传输期间最终名下不许存在任何东西（写盘只许发生在 ``<最终名>.part``）；
2. ``os.replace`` 发布发生在 media 临界区内（复用 ``media_publish`` 那对原语，
   而不是再写第三份改名逻辑）；
3. 失败（传输断 / 发布撞 ``PermissionError``）之后不留 part、不留最终名、不落行；
   成功则最终文件名与字节与整改前逐字一致。

``download_file_stream`` / ``download_dir`` 不在此列：它们把写盘委托给
``downloads.py``（OPS-6 起即 part+publish，判据在 ``apps/sftp/tests_publish_error.py``），
本模块留一条对照用例守住「这两个端点自己不落盘」。

runner: ``manage.py test test.backend.test_sftp_views_staging``
"""

import os
import shutil
import tempfile
from unittest import mock

from django.contrib.auth import get_user_model
from django.test import override_settings
from rest_framework.test import APITestCase

from apps.common import media_coordinator
from apps.datafiles.models import DataFile
from apps.sftp import downloads as dl
from apps.sftp import views as sftp_views
from apps.sftp.views import SftpViewSet

User = get_user_model()

CSV = (b'[GENERAL],\nTester_Type,CTA8290DPlus,\n[Data]\n'
       b'col1,col2\nu1,u2\nmin1,min2\nmax1,max2\n1,2\n')

#: 四个会自己写盘的端点（两个 SSE 端点见对照用例）
WRITING_ENDPOINTS = ('download', 'download_batch', 'parse_single', 'parse_batch')


#: 每个端点各用一个文件名：``subTest`` 在同一个用例里共享 tmpdir 与数据库，四段
#: 共用一个名字会让前一段的产物污染后一段（碰撞后缀 + 行数累加），判据就成了假的。
ENDPOINT_FILE = {'download': 'epdl', 'download_batch': 'epdlb',
                 'parse_single': 'eppa', 'parse_batch': 'eppb'}


class StagingSftp:
    """``sftp.get`` 替身：把字节写进**它拿到的**那个本地路径。

    顺手记下两个磁盘事实，取在「写完、还没返回」那一刻 —— 正是备份真会拍到的窗口：
    ``get_paths``（被要求落到哪个路径）与 ``during_write``（那一刻最终名是否已存在）。
    """

    def __init__(self, expected_final, content=CSV, fail_after_write=False,
                 half=b'a,b\n'):
        self.expected_final = expected_final
        self._content = content
        self._fail_after_write = fail_after_write
        self._half = half
        self.get_paths = []
        self.during_write = []

    def get(self, remote_path, local_path):
        self.get_paths.append(local_path)
        os.makedirs(os.path.dirname(local_path), exist_ok=True)
        with open(local_path, 'wb') as fh:
            fh.write(self._half if self._fail_after_write else self._content)
            fh.flush()
            self.during_write.append((
                local_path,
                os.path.exists(self.expected_final),
                os.path.getsize(self.expected_final)
                if os.path.exists(self.expected_final) else None,
            ))
        if self._fail_after_write:
            raise OSError('connection reset by peer')

    def listdir_attr(self, path):
        return []


def replace_blocked(exc_factory):
    """``os.replace`` 替身：只拦 ``*.part`` 的发布，其余照放（不误伤仓内其他改名）。"""
    real = os.replace

    def spy(src, dst, *args, **kwargs):
        if str(src).endswith(dl.PART_SUFFIX):
            raise exc_factory()
        return real(src, dst, *args, **kwargs)

    return spy


def _collect_stub(file_list):
    """``_collect_files(sftp, remote, result, rel_prefix, only)`` 的桩。

    patch 类方法后 MagicMock 不做描述符绑定 ⇒ self 不自动传入（同
    ``apps/sftp/tests_download_dir.py`` 的注释），所以这里是 5 参不是 6 参。
    """
    def _collect(_sftp, _remote, result, _rel, _only):
        result.extend(file_list)
    return _collect


class _StagingApiBase(APITestCase):
    """四个端点的统一入口；创建与清理整体在 ``MEDIA_ROOT=tempdir`` 之内。"""

    def setUp(self):
        self.user = User.objects.create_user(
            username='sftp_stage', password='pw')
        self.client.force_authenticate(self.user)
        self._tmp = tempfile.mkdtemp(prefix='sftp_stage_')
        self.addCleanup(lambda: shutil.rmtree(self._tmp, ignore_errors=True))
        media = override_settings(MEDIA_ROOT=os.path.join(self._tmp, 'media'))
        media.enable()
        self.addCleanup(media.disable)
        self.media_root = os.path.join(self._tmp, 'media')

    def _case(self, kind, name=None):
        """端点表：(url, payload, 最终名所在目录)。``('batch', X)`` = batch/X。"""
        name = name or ENDPOINT_FILE[kind]
        if kind == 'download':
            return ('/api/v1/sftp/download/', {'path': f'/r/{name}.csv'},
                    'single')
        if kind == 'download_batch':
            return ('/api/v1/sftp/download_batch/',
                    {'paths': [f'/r/{name}.csv']}, 'single')
        if kind == 'parse_single':
            return ('/api/v1/sftp/download_and_parse/',
                    {'path': f'/r/{name}.csv'}, 'single')
        if kind == 'parse_batch':
            return ('/api/v1/sftp/download_and_parse/',
                    {'paths': [f'/remote/LOT-{name}/{name}.csv']},
                    ('batch', f'LOT-{name}'))
        raise AssertionError(f'unknown endpoint kind: {kind}')

    def _final_path(self, kind, name=None):
        name = name or ENDPOINT_FILE[kind]
        subdir = self._case(kind, name)[2]
        if isinstance(subdir, tuple):
            base, leaf = subdir
            return os.path.join(self.media_root, 'data', self.user.username,
                                base, leaf, f'{name}.csv')
        return os.path.join(self.media_root, 'data', self.user.username,
                            subdir, f'{name}.csv')

    def _post(self, kind, sftp, extra_patchers=(), name=None):
        """打桩连接后 POST 一次，返回 response（落盘事实由 sftp/磁盘自己记）。"""
        url, payload, _subdir = self._case(kind, name)
        patcher = mock.patch.object(SftpViewSet, '_get_connection',
                                    return_value=sftp)
        patcher.start()
        self.addCleanup(patcher.stop)
        for extra in extra_patchers:
            extra.start()
            self.addCleanup(extra.stop)
        return self.client.post(url, payload, format='json')

    def _claimed(self, kind, resp):
        """端点有没有把这只文件报成成功产物（400 / 空清单 = 没有）。"""
        if resp.status_code != 200:
            return False
        data = getattr(resp, 'data', None) or {}
        if 'count' in data:
            return bool(data['count'])
        if 'files' in data:
            return bool(data['files'])
        return True                       # download / parse_single：200 即成功回执

    def _parts_on_disk(self):
        found = []
        for root, _dirs, names in os.walk(self.media_root):
            found.extend(os.path.join(root, n) for n in names
                         if n.endswith(dl.PART_SUFFIX))
        return found


class StagedWritePerEndpointTests(_StagingApiBase):
    """成功路径：暂存后缀、临界区内的发布、以及逐字不变的最终产物。"""

    def _run(self, kind):
        final = self._final_path(kind)
        sftp = StagingSftp(final)
        depths = []
        real_replace = os.replace

        def spy(src, dst, *a, **kw):
            if str(src).endswith(dl.PART_SUFFIX):
                depths.append(getattr(media_coordinator._state, 'depth', 0))
            return real_replace(src, dst, *a, **kw)

        resp = self._post(kind, sftp,
                          [mock.patch('os.replace', side_effect=spy)])
        return final, sftp, depths, resp

    def test_every_writing_endpoint_stages_before_the_final_name(self):
        for kind in WRITING_ENDPOINTS:
            with self.subTest(endpoint=kind):
                final, sftp, depths, resp = self._run(kind)
                self.assertEqual(resp.status_code, 200,
                                 getattr(resp, 'data', resp))
                self.assertTrue(sftp.get_paths, f'{kind}: 没有任何落盘尝试')
                for local in sftp.get_paths:
                    self.assertTrue(
                        local.endswith(dl.PART_SUFFIX),
                        f'{kind}: sftp.get 被要求直接写最终名 {local}')
                for local, exists, size in sftp.during_write:
                    self.assertFalse(
                        exists,
                        f'{kind}: 写盘期间最终名已存在（{local} ⇒ size={size}），'
                        'backup_media 会拍到半截文件')
                self.assertTrue(depths, f'{kind}: 没有走 os.replace 原子发布')
                self.assertTrue(
                    all(d >= 1 for d in depths),
                    f'{kind}: 发布不在 media 临界区内（depth={depths}）')
                self.assertTrue(os.path.isfile(final), final)
                with open(final, 'rb') as fh:
                    self.assertEqual(fh.read(), CSV,
                                     f'{kind}: 最终文件字节变了')
                self.assertEqual(self._parts_on_disk(), [])
                self.assertEqual(
                    DataFile.objects.filter(
                        owner=self.user,
                        filename=f'{ENDPOINT_FILE[kind]}.csv').count(), 1,
                    f'{kind}: 成功下载必须且只能落一行')

    def test_streaming_endpoints_do_not_write_themselves(self):
        """对照：两个 SSE 端点把写盘整块交给 downloads.py（不许自己 sftp.get）。"""
        sftp = StagingSftp(self._final_path('download', 'x'))
        file_list = [('/r/x.csv', 'x.csv', len(CSV), 0)]
        # R6③：views 是 from-import 出来的独立绑定，patch 来源模块不生效。
        with mock.patch.object(sftp_views, 'download_file_events',
                               return_value=iter([])) as single, \
                mock.patch.object(sftp_views, 'download_dir_events',
                                  return_value=iter([])) as batching, \
                mock.patch.object(
                    SftpViewSet, '_collect_files',
                    side_effect=_collect_stub(file_list)), \
                mock.patch.object(SftpViewSet, '_get_connection',
                                  return_value=sftp):
            stream = self.client.post('/api/v1/sftp/download_file_stream/',
                                      {'path': '/r/x.csv', 'timeout': 60},
                                      format='json')
            b''.join(stream.streaming_content)
            batch = self.client.post('/api/v1/sftp/download_dir/',
                                     {'path': '/r', 'timeout': 60},
                                     format='json')
            b''.join(batch.streaming_content)
        self.assertEqual(stream.status_code, 200, getattr(stream, 'data', stream))
        self.assertEqual(batch.status_code, 200, getattr(batch, 'data', batch))
        self.assertTrue(single.called and batching.called,
                        'SSE 端点应把写盘委托给 downloads 的 part 路径')
        self.assertEqual(sftp.get_paths, [], 'SSE 端点自己用了 sftp.get')
        self.assertEqual(self._parts_on_disk(), [])
        self.assertEqual(DataFile.objects.count(), 0)


class StagedWriteFailureTests(_StagingApiBase):
    """失败路径：part 与最终名都不许留下，不许落行，也不许报成功。"""

    def _assert_clean(self, kind, resp):
        name = ENDPOINT_FILE[kind]
        self.assertFalse(self._claimed(kind, resp),
                         f'{kind}: 失败却把文件报成了成功产物')
        self.assertFalse(os.path.exists(self._final_path(kind)),
                         f'{kind}: 失败后最终名仍存在')
        self.assertEqual(
            self._parts_on_disk(), [],
            f'{kind}: .part 漏在 MEDIA_ROOT（_scan_orphaned_disk 认不出 '
            'x.csv.part，于是每轮 backup_media 都会 tar 走它）')
        self.assertEqual(
            DataFile.objects.filter(owner=self.user,
                                    filename=f'{name}.csv').count(), 0)

    def test_transfer_failure_leaves_nothing(self):
        for kind in WRITING_ENDPOINTS:
            with self.subTest(endpoint=kind):
                sftp = StagingSftp(self._final_path(kind),
                                   fail_after_write=True)
                self._assert_clean(kind, self._post(kind, sftp))

    def test_publish_permission_failure_leaves_nothing(self):
        """Windows 常态：目标 CSV 正被 Excel 打开 ⇒ os.replace 撞 PermissionError。"""
        for kind in WRITING_ENDPOINTS:
            with self.subTest(endpoint=kind):
                sftp = StagingSftp(self._final_path(kind))
                patcher = mock.patch(
                    'os.replace',
                    side_effect=replace_blocked(
                        lambda: PermissionError(13, 'Permission denied')))
                self._assert_clean(kind, self._post(kind, sftp, [patcher]))

    def test_publish_lock_path_failure_leaves_nothing(self):
        for kind in WRITING_ENDPOINTS:
            with self.subTest(endpoint=kind):
                sftp = StagingSftp(self._final_path(kind))
                patcher = mock.patch(
                    'os.replace',
                    side_effect=replace_blocked(
                        lambda: media_coordinator.MediaLockPathError(
                            'media 协调锁路径被目录占用')))
                self._assert_clean(kind, self._post(kind, sftp, [patcher]))


class StagedWritePartialBatchTests(_StagingApiBase):
    """批量端点：一只失败不许牵连其余，也不许把失败那只算进成功清单。"""

    def test_download_batch_mixed(self):
        final_ok = self._final_path('download_batch', 'good')
        sftp = StagingSftp(final_ok)
        url = self._case('download_batch', 'good')[0]
        payload = {'paths': ['/r/bad.csv', '/r/good.csv']}
        real_get = sftp.get

        def mixed(remote_path, local_path):
            real_get(remote_path, local_path)
            if 'bad' in remote_path:
                raise OSError('boom')

        sftp.get = mixed
        resp = self._post_raw(url, payload, sftp)
        self.assertEqual(resp.status_code, 200, getattr(resp, 'data', resp))
        self.assertEqual(resp.data['count'], 1, resp.data)
        self.assertTrue(os.path.isfile(final_ok), final_ok)
        self.assertFalse(os.path.exists(self._final_path('download_batch', 'bad')))
        self.assertEqual(self._parts_on_disk(), [])
        self.assertEqual(
            list(DataFile.objects.values_list('filename', flat=True)),
            ['good.csv'])

    def test_parse_batch_mixed(self):
        url, _payload, _subdir = self._case('parse_batch', 'good')
        final_ok = self._final_path('parse_batch', 'good')
        final_bad = os.path.join(self.media_root, 'data', self.user.username,
                                 'batch', 'LOT-good', 'bad.csv')
        sftp = StagingSftp(final_ok)
        real_get = sftp.get

        def mixed(remote_path, local_path):
            real_get(remote_path, local_path)
            if 'bad' in remote_path:
                raise OSError('boom')

        sftp.get = mixed
        resp = self._post_raw(url, {'paths': ['/remote/LOT-good/bad.csv',
                                              '/remote/LOT-good/good.csv']},
                              sftp)
        self.assertEqual(resp.status_code, 200, getattr(resp, 'data', resp))
        self.assertEqual([f['filename'] for f in resp.data['files']],
                         ['good.csv'], resp.data)
        self.assertTrue(os.path.isfile(final_ok), final_ok)
        self.assertFalse(os.path.exists(final_bad))
        self.assertEqual(self._parts_on_disk(), [])

    def _post_raw(self, url, payload, sftp):
        patcher = mock.patch.object(SftpViewSet, '_get_connection',
                                    return_value=sftp)
        patcher.start()
        self.addCleanup(patcher.stop)
        return self.client.post(url, payload, format='json')
