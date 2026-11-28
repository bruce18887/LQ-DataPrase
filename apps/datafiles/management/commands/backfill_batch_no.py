"""Fill ``DataFile.batch_no`` for batch rows that never recorded a LotID.

``batch_no`` landed on 2026-11-25 (migration 0008) without an automatic
backfill, so batch rows imported earlier stayed ``''`` even when their CSV
carries a LotID. This command re-parses only ``file_type='batch'`` rows whose
``batch_no`` is still empty and fills it from the parser's ``metadata.lot_id``
(2026-11-24 口径): it never derives a batch number from the batch directory
name, never overwrites a non-empty value, and leaves combination/tags/
``updated_at`` untouched.

Usage:
    python manage.py backfill_batch_no --dry-run  # report only, no writes
    python manage.py backfill_batch_no            # do it
"""
import os

from django.core.management.base import BaseCommand

from apps.datafiles.combination_service import resolve_batch_no
from apps.datafiles.models import DataFile
from apps.datafiles.utils import resolve_file_path
from apps.datafiles.views._helpers import parse_file_meta


class Command(BaseCommand):
    help = (
        "Backfill DataFile.batch_no for batch rows still empty, using each "
        "file's parser LotID."
    )

    def add_arguments(self, parser):
        parser.add_argument(
            '--dry-run',
            action='store_true',
            help='Only print what would change; do not write to the DB.',
        )

    def handle(self, *args, **options):
        dry_run = options['dry_run']
        verb = 'Would fill' if dry_run else 'Filled'

        filled = 0
        no_lot = 0
        missing = 0
        for df in DataFile.objects.filter(
            file_type='batch', batch_no='',
        ).order_by('id').iterator():
            path = resolve_file_path(df.file_path)
            if not path or not os.path.isfile(path):
                missing += 1
                self.stdout.write(
                    f'  [missing] id={df.id} filename={df.filename!r} path={path!r}'
                )
                continue
            _fmt, _df, metadata, _rows, _cols, _prog = parse_file_meta(path)
            lot_id = resolve_batch_no('', metadata or {})
            if not lot_id:
                no_lot += 1
                self.stdout.write(
                    f'  [no-lot] id={df.id} filename={df.filename!r}'
                )
                continue
            self.stdout.write(
                f'  {verb} id={df.id} filename={df.filename!r}: {lot_id!r}'
            )
            if not dry_run:
                # Conditional update: only fill rows still empty, so a
                # concurrent import that wrote first is never overwritten.
                DataFile.objects.filter(pk=df.pk, batch_no='').update(
                    batch_no=lot_id)
            filled += 1

        self.stdout.write(self.style.SUCCESS(
            f'Backfill summary: filled={filled} no_lot_id={no_lot} '
            f'missing_file={missing} dry_run={dry_run}'
        ))
