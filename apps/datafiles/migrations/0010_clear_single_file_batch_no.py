"""普通组合不带批次：清空单文件（file_type='single'）的 batch_no。

2026-11-26 口径收窄——批次号只属于批次语境（批次导入/批次组合）。此前单文件
导入会把 parser 的 LotID 写进 batch_no，普通组合因此被拆成「有批次/无批次」并
生成「组合名 / 批次号」系统标签。**只动单文件行**：批次行（file_type='batch'）
的 batch_no 与批次组合的分组/标签完全保留。回退不恢复原值（值可从源 CSV 的
LotID 重新解析）。
"""

from django.db import migrations


def clear_single_file_batch_no(apps, schema_editor):
    DataFile = apps.get_model('datafiles', 'DataFile')
    DataFile.objects.filter(file_type='single').exclude(batch_no='').update(
        batch_no='')


class Migration(migrations.Migration):

    dependencies = [
        ('datafiles', '0009_combination_kind_batch_name'),
    ]

    operations = [
        migrations.RunPython(clear_single_file_batch_no, migrations.RunPython.noop),
    ]
