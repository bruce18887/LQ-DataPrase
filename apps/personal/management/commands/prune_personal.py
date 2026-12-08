"""``manage.py prune_personal --days=30``：按用户保留期清同步产物与活动历史。

与 ``prune_jobs`` 的分工：作业产物（``Artifact.job`` 非空、盘上 ``jobs/<owner>/<id>/``）
由 ``prune_jobs`` 按行索引负责；本命令只清**同步导出**的产物
（``jobs/<owner>/artifacts/``，行 ``job IS NULL``）与 ``FileActivity`` 历史。
保留期见 ``apps/personal/pruning.py`` 的模块 docstring（用户设置默认 7、可设 1–30，
``--days`` 是**全局上限**）。

``--dry-run`` 只统计不删。命令是批处理/运维命令，必须同时登记进
``apps/jobs/apps.py::OFFLINE_COMMANDS``：否则 systemd 跑它的那个进程会把库里
``running``/``pending`` 的作业误判成「进程重启中断」（同 ``backfill_job_artifacts``）。
"""

from django.core.management.base import BaseCommand, CommandError

from apps.common.media_coordinator import MediaLockPathError, MediaLockTimeout
from apps.personal.pruning import RETENTION_MAX, prune_all

DAYS_DEFAULT = 30


class Command(BaseCommand):
    help = '按用户保留期删除过期的同步产物与活动历史（--days 是全局上限）'

    def add_arguments(self, parser):
        parser.add_argument('--days', type=int, default=DAYS_DEFAULT,
                            help=f'全局保留期上限（天），用户设置只能更短；默认 {DAYS_DEFAULT}')
        parser.add_argument('--dry-run', action='store_true',
                            help='只打印会删什么，不动盘也不动库')

    def handle(self, *args, **options):
        days = options['days']
        if days < 0:
            raise CommandError('--days 不能为负')
        dry_run = options['dry_run']
        try:
            rows = prune_all(days, dry_run=dry_run)
        except MediaLockTimeout as exc:
            # 与 prune_jobs 同一契约：备份正持锁 ⇒ 本轮到此为止、非零退出 + 一句原因，
            # 已处理的用户留在库里/盘上，下一轮按同一条行再试（不是静默跳过）。
            raise CommandError(
                f'media 协调锁等待超时（{exc.timeout:.0f}s，备份/批量写入占用中），'
                f'本轮 prune_personal 提前结束（锁文件 {exc.lock_path}）')
        except MediaLockPathError as exc:
            raise CommandError(f'media 协调锁路径不可用（部署配置坏了），本轮未继续：{exc}')

        totals = {'artifacts': 0, 'kept': 0, 'activities': 0}
        for row in rows:
            totals['artifacts'] += row['artifacts']
            totals['kept'] += row['kept']
            totals['activities'] += row['activities']
            self.stdout.write(
                f'用户 {row["username"]}：产物 {row["artifacts"]} 条'
                f'（留盘 {row["kept"]}）/ 活动 {row["activities"]} 行')
        cap_note = (f'（用户设置上限 {RETENTION_MAX} 天，--days 只收紧不放宽）'
                    if days < RETENTION_MAX else '')
        self.stdout.write(self.style.SUCCESS(
            f'prune_personal: {days} 天为全局上限{cap_note} → 覆盖用户 {len(rows)} 个、'
            f'产物 {totals["artifacts"]} 条（留盘 {totals["kept"]}）、'
            f'活动 {totals["activities"]} 行'
            + ('（dry-run，未改动）' if dry_run else '')))
