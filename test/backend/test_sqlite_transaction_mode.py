"""SQLite 写事务必须从 ``BEGIN IMMEDIATE`` 起手（见 ``config/settings/base.py`` 的
``SQLITE_OPTIONS``）。

裸 ``BEGIN``（deferred）先把事务开成读事务，之后第一条写语句才去升级 —— 而**升级路径
不受 ``busy_timeout`` 保护**：别的写者已持锁时它直接 ``SQLITE_BUSY``，
这正是 27/120 次设置 PUT 冒 500 的根因（外层 ``transaction.atomic()`` 里
``get_or_create`` 先 SELECT 后 INSERT）。所以这条契约不能只写在注释里：两个 profile
各自覆盖 ``DATABASES``，谁漏了 ``transaction_mode`` 都不该静默通过。

运行：``manage.py test test.backend.test_sqlite_transaction_mode``
"""
from django.conf import settings
from django.db import connection
from django.test import TestCase


class SqliteTransactionModeTests(TestCase):
    def test_default_database_uses_immediate_begin(self):
        self.assertEqual(
            settings.DATABASES['default']['OPTIONS'].get('transaction_mode'),
            'IMMEDIATE',
        )

    def test_connection_reports_immediate_mode(self):
        connection.ensure_connection()
        self.assertEqual(connection.transaction_mode, 'IMMEDIATE')
