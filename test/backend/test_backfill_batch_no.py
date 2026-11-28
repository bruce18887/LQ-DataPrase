"""T1: ``backfill_batch_no`` fills only empty batch_no on batch rows, from LotID."""
import io
import os
import shutil
import tempfile

from django.contrib.auth import get_user_model
from django.core.management import call_command
from django.test import TestCase, override_settings

from apps.datafiles.models import DataFile


LOT_CSV = b"""\
CTA8280F,,,,,,,,,,
TestFileName,/remote/path/program2.pgs
LotID,LOT-B
Operator,bob
[Data]
Index_No,Dut_No,Serial_No,Site_No,TestA,TestB
,,,,V,A
,,,,0,0
,,,,10,5
0,1,100,1,1.5,2.5
"""

NO_LOT_CSV = b"""\
CTA8280F,,,,,,,,,,
TestFileName,/remote/path/program2.pgs
Operator,bob
[Data]
Index_No,Dut_No,Serial_No,Site_No,TestA,TestB
,,,,V,A
,,,,0,0
,,,,10,5
0,1,100,1,1.5,2.5
"""


class BackfillBatchNoTests(TestCase):
    def setUp(self):
        self.media = tempfile.mkdtemp(prefix='backfill-batch-no-')
        self.addCleanup(shutil.rmtree, self.media, ignore_errors=True)
        override = override_settings(MEDIA_ROOT=self.media)
        override.enable()
        self.addCleanup(override.disable)
        self.user = get_user_model().objects.create_user('bfu', password='x')

    def _make_row(self, filename, content, *, file_type='batch',
                  batch_name='B1', batch_no=''):
        rel = os.path.join('data', 'bfu', 'batch', batch_name, filename)
        abs_path = os.path.join(self.media, rel)
        os.makedirs(os.path.dirname(abs_path), exist_ok=True)
        with open(abs_path, 'wb') as fh:
            fh.write(content)
        return DataFile.objects.create(
            owner=self.user,
            filename=filename,
            file_path=rel,
            file_size=len(content),
            format_type='CTA8280F',
            file_type=file_type,
            batch_name=batch_name,
            batch_no=batch_no,
            status='ready',
        )

    def _run(self, *args):
        out = io.StringIO()
        call_command('backfill_batch_no', *args, stdout=out)
        return out.getvalue()

    def test_fills_empty_batch_no_from_lot_id(self):
        row = self._make_row('a.csv', LOT_CSV)

        output = self._run()

        row.refresh_from_db()
        self.assertEqual(row.batch_no, 'LOT-B')
        self.assertIn('filled=1', output)

    def test_dry_run_writes_nothing(self):
        row = self._make_row('a.csv', LOT_CSV)

        output = self._run('--dry-run')

        row.refresh_from_db()
        self.assertEqual(row.batch_no, '')
        self.assertIn('Would fill', output)
        self.assertIn('filled=1', output)
        self.assertIn('dry_run=True', output)

    def test_leaves_single_and_already_filled_rows_alone(self):
        single = self._make_row(
            's.csv', LOT_CSV, file_type='single', batch_name='')
        filled_batch = self._make_row('b.csv', LOT_CSV, batch_no='KEEP')

        self._run()

        single.refresh_from_db()
        filled_batch.refresh_from_db()
        self.assertEqual(single.batch_no, '')
        self.assertEqual(filled_batch.batch_no, 'KEEP')

    def test_missing_file_and_file_without_lot_id_stay_empty(self):
        missing = self._make_row('m.csv', LOT_CSV)
        os.remove(os.path.join(self.media, missing.file_path))
        no_lot = self._make_row('n.csv', NO_LOT_CSV)

        output = self._run()

        missing.refresh_from_db()
        no_lot.refresh_from_db()
        self.assertEqual(missing.batch_no, '')
        self.assertEqual(no_lot.batch_no, '')
        self.assertIn('missing_file=1', output)
        self.assertIn('no_lot_id=1', output)
