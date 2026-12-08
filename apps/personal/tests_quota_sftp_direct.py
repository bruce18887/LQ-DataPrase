"""SFTP 其余三个写盘端点的配额闸（Task 6 评审修复轮 2，主控裁决）。

轮 1 已封 ``download`` / ``download_dir``（``tests_quota.py::SftpDirectWriteQuotaTests``）。
本文件补齐同族另外三个「落 ``data/<username>/`` 并注册 DataFile」的端点：

* ``download_file_stream`` —— SSE 单文件，下载即注册；
* ``download_batch`` —— 多文件 JSON，逐文件注册；
* ``download_and_parse`` —— 单文件 / 批次解析入口，两个分支都写盘注册。

闸从「视图内内联 4 行」收敛为 ``apps.personal.quota.reject_over_quota`` 装饰器：
``apps/sftp/views.py`` 已 599 行（600 红线），五处内联复制会把文件顶破。装饰器
置于 ``@action`` **之下**，靠 ``functools.wraps`` 保留原名 —— DRF 用
``func.__name__`` 推导 ``url_path`` / ``url_name`` / ``mapping`` 的处理器名，
失去原名会把五个端点挤到同一路径（路由注册另由既有 URL 用例兜底）。

判据与 ``tests_quota.py`` 同口径（软上限：只看 ``used >= quota``）：

- 超限 ⇒ 413 + ``storage_quota_exceeded`` + ``used`` / ``quota``，且闸先于
  ``_get_connection`` 与写盘（前后 MEDIA_ROOT 文件集合不变、DataFile 零新增）；
- null / 未超限 ⇒ 走回原路径（SSE 端点只断言 200 + 流开始，不消费整条流）。

runner: ``manage.py test apps.personal.tests_quota_sftp_direct``
"""

import os

from apps.datafiles.models import DataFile
from apps.personal.tests_quota import _FakeSftp, _QuotaBase
from apps.sftp import views as sftp_views
from apps.sftp.views import SftpViewSet

STREAM_URL = '/api/v1/sftp/download_file_stream/'
BATCH_URL = '/api/v1/sftp/download_batch/'
PARSE_URL = '/api/v1/sftp/download_and_parse/'


def _writing_sftp(content='a,b\n1,2\n'):
    """``_FakeSftp`` + 会落盘的 ``get``（``fetch_media_file`` 的真实调用面）。"""
    sftp = _FakeSftp()

    def fake_get(_remote, local_path):
        os.makedirs(os.path.dirname(local_path), exist_ok=True)
        with open(local_path, 'w', encoding='utf-8') as fh:
            fh.write(content)

    sftp.get = fake_get
    return sftp


class _DirectEndpointBase(_QuotaBase):
    """连接替身与「闸先于连接」的共用断言（子类只写用例，不重复 helper）。"""

    def _connect(self, sftp=None):
        return self._patch((SftpViewSet, '_get_connection'),
                           return_value=sftp if sftp is not None else _FakeSftp())

    def assertBlockedBeforeConnect(self, resp, before, conn, used, quota):
        self.assertQuotaBlocked(resp, used, quota)
        self.assertNoWrites(before)
        self.assertFalse(conn.called, '配额闸必须先于 SFTP 连接')
        self.assertEqual(0, DataFile.objects.filter(owner=self.user).count())


class StreamEndpointQuotaTests(_DirectEndpointBase):
    def test_stream_blocked_before_connection(self):
        conn = self._connect()
        self._set_quota(0)
        before = self._snapshot()
        resp = self._post(STREAM_URL, {'path': '/r/a.csv'})
        self.assertBlockedBeforeConnect(resp, before, conn, 0, 0)

    def test_stream_allowed_with_null_quota(self):
        self._connect()
        # 事件生成替身：本条只钉「闸放行后仍走到 SSE 装配」，落盘/进度由
        # ``apps/sftp/tests_download_stream.py`` 的真实生成器用例覆盖。
        self._patch((sftp_views, 'download_file_events'),
                    return_value=iter([{'event': 'progress', 'percent': 0}]))
        self._set_quota(None)
        resp = self._post(STREAM_URL, {'path': '/r/a.csv', 'timeout': 60})
        self.assertEqual(200, resp.status_code, getattr(resp, 'content', b''))
        self.assertIn('text/event-stream', resp['Content-Type'])
        # 只取第一块即证「流已开始」，不消费完整条流。
        first = next(iter(resp.streaming_content))
        self.assertTrue(first.startswith(b'data: '), first)


class BatchEndpointQuotaTests(_DirectEndpointBase):
    def test_batch_blocked_before_connection(self):
        conn = self._connect()
        self._set_quota(0)
        before = self._snapshot()
        resp = self._post(BATCH_URL, {'paths': ['/r/a.csv', '/r/b.csv']})
        self.assertBlockedBeforeConnect(resp, before, conn, 0, 0)

    def test_batch_allowed_below_quota(self):
        self._connect(_writing_sftp())
        self._under_quota()
        resp = self._post(BATCH_URL, {'paths': ['/r/a.csv', '/r/note.txt']})
        self.assertEqual(200, resp.status_code, getattr(resp, 'content', b''))
        self.assertEqual(1, resp.json()['count'])
        self.assertEqual(1, DataFile.objects.filter(owner=self.user).count())


class ParseEndpointQuotaTests(_DirectEndpointBase):
    def test_parse_blocked_before_connection(self):
        conn = self._connect()
        self._set_quota(0)
        before = self._snapshot()
        # 用 ``paths`` 分支：证明闸在分支分发之前；去掉闸后这条会走
        # ``_batch_download_parse`` 并真的建目录/落盘（无闸时必红）。
        resp = self._post(PARSE_URL, {'paths': ['/r/a.csv']})
        self.assertBlockedBeforeConnect(resp, before, conn, 0, 0)

    def test_parse_allowed_below_quota(self):
        self._connect(_writing_sftp())
        self._under_quota()
        resp = self._post(PARSE_URL, {'path': '/r/a.csv'})
        self.assertEqual(200, resp.status_code, getattr(resp, 'content', b''))
        self.assertEqual(1, DataFile.objects.filter(owner=self.user).count())
