"""0009 回填迁移的「真实迁移路径」测试。

刻意**不**拿 live model（``django.apps.apps``）直接调迁移函数：live model 的 ``save()``
会重算 ``name_key``、按 ``kind`` 收紧 ``name``，于是 0009 里两条只属于迁移代码的路径——
显式 ``name_key=name.casefold()`` 与 ``_unique_name`` 的撞名后缀分支——都会被 ``save()``
掩盖（把 ``name_key=`` 删掉，用 live model 的测试仍然全绿）。
这里改用 ``MigrationExecutor`` 把库退到 0008、写入旧数据、再迁到 0009，全程只碰历史模型，
断言的就是升级时会真正跑的那段代码。
"""
from django.db import connection
from django.db.migrations.executor import MigrationExecutor
from django.test import TransactionTestCase


class CombinationMigrationTests(TransactionTestCase):
    """在 0008 → 0009 的数据库状态之间来回搬数据，成功后必须把库恢复到最新叶子。"""

    migrate_from = [('datafiles', '0008_datafile_combination_batch_no')]
    migrate_to = [('datafiles', '0009_combination_kind_batch_name')]

    def setUp(self):
        super().setUp()
        executor = MigrationExecutor(connection)
        executor.migrate(self.migrate_from)
        # 0008 时点的历史模型：没有 kind/batch_name，只有 name/name_key。
        self.old_apps = executor.loader.project_state(self.migrate_from).apps
        self.owner_a = self._create_owner('migration_owner_a')
        self.owner_b = self._create_owner('migration_owner_b')

    def tearDown(self):
        # 断言失败也要恢复 schema：后续套件（以及本类的下一个用例）都按最新模型跑。
        executor = MigrationExecutor(connection)
        executor.loader.build_graph()  # 重新读 django_migrations，别复用 setUp 那份缓存
        executor.migrate(executor.loader.graph.leaf_nodes())
        super().tearDown()

    def _create_owner(self, username):
        User = self.old_apps.get_model('accounts', 'User')
        return User.objects.create(username=username, password='!')

    def _lab_combo(self, owner, name):
        DataCombination = self.old_apps.get_model('datafiles', 'DataCombination')
        return DataCombination.objects.create(
            owner_id=owner.pk, name=name, name_key=name.casefold())

    def _batch_file(self, owner, filename, batch_name, **extra):
        DataFile = self.old_apps.get_model('datafiles', 'DataFile')
        directory = batch_name or 'ungrouped'
        return DataFile.objects.create(
            owner_id=owner.pk,
            filename=filename,
            file_path=f'data/{owner.username}/batch/{directory}/{filename}',
            file_size=1,
            format_type='CTA8290D',
            file_type='batch',
            batch_name=batch_name,
            status='ready',
            **extra,
        )

    def _migrate_forward(self):
        executor = MigrationExecutor(connection)
        executor.migrate(self.migrate_to)
        return executor.loader.project_state(self.migrate_to).apps

    def test_backfill_names_clashing_batch_combo_with_suffix(self):
        """owner A 已有同名 lab 组合 ⇒ 必须走 ``_unique_name`` 的 ``(批次)`` 后缀分支。

        owner B 用同一个 ``batch_name`` 但没撞名，应拿到各自的 ``FT-01``；
        两种情况下 ``name_key`` 都只能由迁移显式写入（历史模型不跑 ``save()``）。
        """
        lab = self._lab_combo(self.owner_a, 'FT-01')
        file_a = self._batch_file(
            self.owner_a, 'a.csv', 'FT-01', combination_id=lab.pk, batch_no='LOT-1')
        file_b = self._batch_file(self.owner_b, 'b.csv', 'FT-01')

        new_apps = self._migrate_forward()
        DataCombination = new_apps.get_model('datafiles', 'DataCombination')
        DataFile = new_apps.get_model('datafiles', 'DataFile')

        combo_a = DataCombination.objects.get(
            owner_id=self.owner_a.pk, kind='batch', batch_name='FT-01')
        combo_b = DataCombination.objects.get(
            owner_id=self.owner_b.pk, kind='batch', batch_name='FT-01')

        self.assertEqual(combo_a.name, 'FT-01 (批次)')
        self.assertEqual(combo_a.name_key, 'FT-01 (批次)'.casefold())
        self.assertEqual(combo_b.name, 'FT-01')
        self.assertEqual(combo_b.name_key, 'FT-01'.casefold())
        self.assertNotEqual(combo_a.pk, combo_b.pk)

        file_a_after = DataFile.objects.get(pk=file_a.pk)
        file_b_after = DataFile.objects.get(pk=file_b.pk)
        self.assertEqual(file_a_after.combination_id, combo_a.pk)
        self.assertEqual(file_b_after.combination_id, combo_b.pk)
        self.assertEqual(file_a_after.batch_no, 'LOT-1')

        # 原本挂着 lab 组合的批次文件被改挂到批次组合，lab 组合本身不受影响。
        lab_after = DataCombination.objects.get(pk=lab.pk)
        self.assertEqual(
            (lab_after.kind, lab_after.name, lab_after.batch_name), ('lab', 'FT-01', ''))

    def test_blank_batch_name_is_left_ungrouped(self):
        lab = self._lab_combo(self.owner_a, 'gage')
        orphan = self._batch_file(
            self.owner_a, 'orphan.csv', '', combination_id=lab.pk)
        whitespace = self._batch_file(
            self.owner_a, 'ws.csv', '   ', combination_id=lab.pk)

        new_apps = self._migrate_forward()
        DataCombination = new_apps.get_model('datafiles', 'DataCombination')
        DataFile = new_apps.get_model('datafiles', 'DataFile')

        self.assertIsNone(DataFile.objects.get(pk=orphan.pk).combination_id)
        # 空白名按规范化口径也归空：行名字收敛成 ''、组合清空（旧 lab 组合不再挂着）。
        whitespace_after = DataFile.objects.get(pk=whitespace.pk)
        self.assertEqual(whitespace_after.batch_name, '')
        self.assertIsNone(whitespace_after.combination_id)
        self.assertFalse(DataCombination.objects.filter(kind='batch').exists())
        # lab 组合本身不受影响。
        self.assertTrue(DataCombination.objects.filter(pk=lab.pk).exists())

    def test_padded_batch_name_is_normalized_into_one_group(self):
        """带空格的批次名必须与同名无空格组挂到同一个组合，行名字也收敛。"""
        padded = self._batch_file(self.owner_a, 'p.csv', ' FT-01 ')
        plain = self._batch_file(self.owner_a, 'q.csv', 'FT-01')

        new_apps = self._migrate_forward()
        DataCombination = new_apps.get_model('datafiles', 'DataCombination')
        DataFile = new_apps.get_model('datafiles', 'DataFile')

        combo = DataCombination.objects.get(
            owner_id=self.owner_a.pk, kind='batch', batch_name='FT-01')
        self.assertEqual(combo.name, 'FT-01')
        for pk in (padded.pk, plain.pk):
            row = DataFile.objects.get(pk=pk)
            self.assertEqual(row.batch_name, 'FT-01')
            self.assertEqual(row.combination_id, combo.pk)
        self.assertEqual(
            DataCombination.objects.filter(kind='batch').count(), 1)
