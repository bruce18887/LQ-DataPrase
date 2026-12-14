"""`manage.py backfill_job_artifacts`：把历史已完成的作业补登成产物行（spec §4）。

背景：产物登记是 T4 才接进 `executor._write_back` 的，那之前的 `done` 行只有
`result_path` 而没有 `Artifact` 行 —— 它们不会出现在个人产物列表里（spec §10）。
本命令按 `Job.objects.filter(status='done').exclude(result_path='')` 扫一遍存量：
文件还在盘上且该作业没有产物行，就调 `register_job_artifact` 补一条。

幂等：`Artifact.job` 是一对一，`register_job_artifact` 先查后建（已有的返回原行），
同一行跑第二次计入「已有」、不再新增；`rel_path` 唯一键因此也不会撞。
**只认 `done`**：`error` / `cancelled` 行没有产物；`pending` / `running` 行可能还在
写盘（同 `prune_jobs` 只碰终态的取向）。文件缺失计入「跳过」而不报错：历史行指向的
文件可能已被保留期清理收走，那只是没有东西可登记。

输出一行汇总：`新增 N / 跳过 M（文件缺失）/ 已有 K（+ 失败 F 仅当非零）`；
`--dry-run` 用同一套判定只统计不写库（末尾标注 `dry-run`，与 `prune_jobs` 同形）。
"""

import os

from django.core.management.base import BaseCommand

from apps.datafiles.utils import resolve_file_path
from apps.jobs.models import Job
from apps.personal.models import Artifact
from apps.personal.services import JOB_ARTIFACT_KINDS, register_job_artifact


class Command(BaseCommand):
    help = '为历史已完成的作业补登产物行（幂等：按 job_id 跳过已有行）'

    def add_arguments(self, parser):
        parser.add_argument('--dry-run', action='store_true',
                            help='只统计，不写库')

    def handle(self, *args, **options):
        dry_run = options['dry_run']
        created = skipped_missing = existing = failed = 0
        jobs = Job.objects.filter(status='done').exclude(result_path='')
        for job in jobs.iterator():
            if Artifact.objects.filter(job_id=job.pk).exists():
                existing += 1
                continue
            if job.kind not in JOB_ARTIFACT_KINDS:
                # sftp_download（结果本身就是数据文件）与遗留 kind：没有可登记的产物，
                # 既不算新增也不算「文件缺失」—— 后者会让运维去追一个不存在的洞。
                continue
            abs_path = resolve_file_path(job.result_path)
            if not abs_path or not os.path.isfile(abs_path):
                skipped_missing += 1
                continue
            if dry_run:
                created += 1
                continue
            if register_job_artifact(job, abs_path) is not None:
                created += 1
            else:
                failed += 1
                self.stderr.write(f'job {job.pk} 产物登记失败（原因见日志）')

        summary = (f'backfill_job_artifacts: 新增 {created} / '
                   f'跳过 {skipped_missing}（文件缺失）/ 已有 {existing}'
                   + (f'、失败 {failed}' if failed else '')
                   + ('（dry-run，未改动）' if dry_run else ''))
        self.stdout.write(self.style.SUCCESS(summary))
