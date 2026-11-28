"""组合新增 kind/batch_name，并按批次把历史批次文件挂到批次组合上。

**不可逆**：``reverse_backfill`` 只能删掉本迁移建出来的批次组合
（``kind='batch'``）。删除后 ``DataFile.combination`` 走 ``SET_NULL``，而迁移前
这些批次文件手动挂的普通组合（lab combo）**没有留底**，无法还原 —— 回退后它们
统一留在 ``combination_id=NULL``。要保住归属，回退前先自行备份
``DataFile(id, combination_id)``。
"""
import re

from django.db import migrations, models

# 与运行时 ``normalize_batch_name`` 同一字符口径（分隔符 + 控制字符）。
_INVALID_BATCH_NAME = re.compile(r'[\/\\\x00-\x1f\x7f]')


def _normalized_batch_name(raw):
    """迁移期的名字规范化：strip，``.``/``..`` 与非法字符视为空。

    与运行时 ``normalize_batch_name`` 的差别只有一处：迁移是单次升级，不能因为
    一条脏历史行整批失败，所以不可用的名字**置空**（该组文件留作未归组）而不是
    抛错。运行时的批次入口会拒绝这些名字，建不出对应的组合。
    """
    value = (raw or '').strip()
    if not value or value in ('.', '..') or _INVALID_BATCH_NAME.search(value):
        return ''
    return value


def _unique_name(DataCombination, owner_id, batch_name):
    base = (batch_name or '').strip()[:255] or '批次'
    candidates = [base, f'{base[:250]} (批次)']
    candidates.extend(f'{base[:246]} ({index})' for index in range(2, 1000))
    for candidate in candidates:
        if not DataCombination.objects.filter(
            owner_id=owner_id, name_key=candidate.casefold(),
        ).exists():
            return candidate
    raise RuntimeError('无法生成唯一的批次组合名')


def backfill_batch_combinations(apps, schema_editor):
    DataFile = apps.get_model('datafiles', 'DataFile')
    DataCombination = apps.get_model('datafiles', 'DataCombination')
    groups = list(
        DataFile.objects.filter(file_type='batch')
        # DataFile.Meta.ordering 会把 created_at 带进 SELECT，DISTINCT 就退化成
        # 每个文件一组；先清掉默认排序，分组才是 (owner, batch_name)。
        # 必须**整体取出**再写：边 iterating 边 UPDATE 同一张表，SQLite 下分组
        # 结果无保证（可能漏组）。
        .order_by()
        .values_list('owner_id', 'batch_name')
        .distinct()
    )
    for owner_id, raw_name in groups:
        batch_name = _normalized_batch_name(raw_name)
        rows = DataFile.objects.filter(
            owner_id=owner_id, file_type='batch', batch_name=raw_name)
        if not batch_name:
            # 空/空白/不可用的历史批次名：批次语义下它们不属于任何批次，
            # 连同迁移前手动挂的 lab 组合一起清掉（见模块文档的不可逆说明）。
            rows.update(combination_id=None, batch_name='')
            continue
        combo = DataCombination.objects.filter(
            owner_id=owner_id, kind='batch', batch_name=batch_name,
        ).first()
        if combo is None:
            name = _unique_name(DataCombination, owner_id, batch_name)
            combo = DataCombination.objects.create(
                owner_id=owner_id,
                kind='batch',
                batch_name=batch_name,
                name=name,
                name_key=name.casefold(),
            )
        # 行的 batch_name 一并收敛成组合键：否则带空格的目录会留下「行 raw、
        # 组合 stripped」两套键，列表按 stripped 查不到自己的组合。
        rows.update(combination_id=combo.pk, batch_name=batch_name)


def reverse_backfill(apps, schema_editor):
    # 不可逆：只删批次组合（行被 SET_NULL），原来的 lab 组合归属无法恢复。
    DataCombination = apps.get_model('datafiles', 'DataCombination')
    DataCombination.objects.filter(kind='batch').delete()


class Migration(migrations.Migration):

    dependencies = [
        ('datafiles', '0008_datafile_combination_batch_no'),
    ]

    operations = [
        migrations.AddField(
            model_name='datacombination',
            name='kind',
            field=models.CharField(
                choices=[('batch', '批次组合'), ('lab', '普通组合')],
                default='lab',
                max_length=10,
            ),
        ),
        migrations.AddField(
            model_name='datacombination',
            name='batch_name',
            field=models.CharField(blank=True, default='', max_length=255),
        ),
        migrations.AlterField(
            model_name='datacombination',
            name='name',
            field=models.CharField(max_length=255),
        ),
        migrations.AlterField(
            model_name='datacombination',
            name='name_key',
            field=models.CharField(max_length=512),
        ),
        migrations.AddConstraint(
            model_name='datacombination',
            constraint=models.UniqueConstraint(
                condition=models.Q(('kind', 'batch')),
                fields=('owner', 'batch_name'),
                name='uniq_batch_combination_owner_batch_name',
            ),
        ),
        migrations.AddConstraint(
            model_name='datacombination',
            constraint=models.CheckConstraint(
                condition=(
                    models.Q(('batch_name', ''), ('kind', 'lab'))
                    | (models.Q(('kind', 'batch')) & ~models.Q(('batch_name', '')))
                ),
                name='combination_kind_batch_name_coherent',
            ),
        ),
        migrations.RunPython(backfill_batch_combinations, reverse_backfill),
    ]
