"""归一存量 ``DataFile.program_name``：只保留路径最后一段。

解析器（CTA/STS 走 ``base.program_basename``、ETS88 同款归一）只保证**新解析**
不再写入带目录的程序名；此前在 Linux 上解析的 Windows 路径
（``C:\\remote\\path\\prog.pgs``）会被整串存进库，这里把存量行收敛成
``prog.pgs``。

反向迁移是 ``RunPython.noop``：原目录已被覆盖，没有信息可以恢复；回退只会
把库留在「已归一」的状态，不会破坏数据，但也不做逆变换。
"""

from django.db import migrations


def _basename(value: str) -> str:
    return (value or '').replace('\\', '/').rsplit('/', 1)[-1]


def normalize_program_names(apps, schema_editor):
    DataFile = apps.get_model('datafiles', 'DataFile')
    changed = []
    for row in DataFile.objects.exclude(program_name='').iterator():
        base = _basename(row.program_name)
        if base != row.program_name:
            row.program_name = base
            changed.append(row)
    if changed:
        DataFile.objects.bulk_update(changed, ['program_name'], batch_size=500)


class Migration(migrations.Migration):
    dependencies = [('datafiles', '0011_datafile_declared_row_count')]
    operations = [
        migrations.RunPython(normalize_program_names, migrations.RunPython.noop),
    ]
