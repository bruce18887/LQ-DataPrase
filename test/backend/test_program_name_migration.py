"""0012 存量 program_name 归一的「真实迁移路径」测试。

解析器只保证**新解析**不再写入带目录的 program_name；存量行由
``0012_normalize_program_name`` 归一。这里照 0009 测试的范式用
``MigrationExecutor``：退到 0011 写入旧数据，再迁到 0012，断言的就是升级时
真正跑的那段迁移代码（含迁移内联的 ``_basename``，不 import 活代码）。

反向迁移是 noop（原路径已被覆盖，无法恢复），所以只断言正向；
tearDown 必须把库恢复到最新叶子，否则后续套件按旧 schema 跑。
"""
from django.db import connection
from django.db.migrations.executor import MigrationExecutor
from django.test import TransactionTestCase


class ProgramNameMigrationTests(TransactionTestCase):
    """在 0011 → 0012 的数据库状态之间搬数据，成功后必须把库恢复到最新叶子。"""

    migrate_from = [('datafiles', '0011_datafile_declared_row_count')]
    migrate_to = [('datafiles', '0012_normalize_program_name')]

    def setUp(self):
        super().setUp()
        executor = MigrationExecutor(connection)
        executor.migrate(self.migrate_from)
        self.old_apps = executor.loader.project_state(self.migrate_from).apps
        User = self.old_apps.get_model('accounts', 'User')
        self.owner = User.objects.create(username='program_name_owner', password='!')

    def tearDown(self):
        # 断言失败也要恢复 schema：后续套件（以及本类的下一个用例）都按最新模型跑。
        executor = MigrationExecutor(connection)
        executor.loader.build_graph()  # 重新读 django_migrations，别复用 setUp 那份缓存
        executor.migrate(executor.loader.graph.leaf_nodes())
        super().tearDown()

    def _datafile(self, filename, program_name):
        DataFile = self.old_apps.get_model('datafiles', 'DataFile')
        return DataFile.objects.create(
            owner_id=self.owner.pk,
            filename=filename,
            file_path=f'data/program_name_owner/batch/{filename}',
            file_size=1,
            format_type='CTA8290D',
            status='ready',
            program_name=program_name,
        )

    def _migrate_forward(self):
        executor = MigrationExecutor(connection)
        executor.migrate(self.migrate_to)
        return executor.loader.project_state(self.migrate_to).apps

    def test_program_names_are_reduced_to_final_segment(self):
        """Windows 反斜杠 / POSIX 斜杠 / 裸文件名三类存量行都归一到最后一段。"""
        windows = self._datafile('a.csv', r'Z:\dir\prog.pgs')
        posix = self._datafile('b.csv', '/opt/x/y.pgs')
        bare = self._datafile('c.csv', 'ok.pgs')

        new_apps = self._migrate_forward()
        DataFile = new_apps.get_model('datafiles', 'DataFile')

        self.assertEqual(DataFile.objects.get(pk=windows.pk).program_name, 'prog.pgs')
        self.assertEqual(DataFile.objects.get(pk=posix.pk).program_name, 'y.pgs')
        # 已经是裸文件名的行必须原样保留（迁移不得做无谓改写）。
        self.assertEqual(DataFile.objects.get(pk=bare.pk).program_name, 'ok.pgs')

    def test_blank_program_name_is_left_untouched(self):
        """空 program_name 是合法存量（无法解析出程序名），迁移不得碰它。"""
        blank = self._datafile('d.csv', '')

        new_apps = self._migrate_forward()
        DataFile = new_apps.get_model('datafiles', 'DataFile')

        self.assertEqual(DataFile.objects.get(pk=blank.pk).program_name, '')
