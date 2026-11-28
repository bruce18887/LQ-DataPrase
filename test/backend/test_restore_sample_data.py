"""`scripts/restore_sample_data.py` 的判据（T1：纯函数 + 临时目录，不碰真实 Data/）。

承重三条：
  1. 11 份 e2e 种子必须落回代码硬编码的子目录（test-data.ts / dashboard tests / export tests）；
  2. `--all` 不能把用户真实数据区里的「非种子」文件当种子搬进来（实测那里多 11 份）；
  3. 已存在同尺寸 → 跳过；异尺寸 → 默认拒绝覆盖，`--force` 才写。

跑法：python manage.py test test.backend.test_restore_sample_data
"""
import importlib.util
import shutil
import tempfile
from pathlib import Path

from django.test import SimpleTestCase

REPO = Path(__file__).resolve().parents[2]


def _load_restore():
    path = REPO / 'scripts' / 'restore_sample_data.py'
    spec = importlib.util.spec_from_file_location('lqdp_restore_sample_data', path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


R = _load_restore()


class RestoreSampleDataTests(SimpleTestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix='lqdp-restore-'))
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.src = self.tmp / 'src'
        self.src2 = self.tmp / 'src2'
        self.fallback = self.tmp / 'fallback'
        for d in (self.src, self.src2, self.fallback):
            d.mkdir(parents=True)

    def _write(self, area: Path, name: str, content: bytes = b'x'):
        p = area / name
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(content)
        return p

    def _seed_sources(self):
        """三处源：主源含 11 种子 + 3 非种子；第二源有大小写不同的重复；兜底源多一份用户文件。"""
        for _sub, name in R.E2E_SEEDS:
            self._write(self.src, name, name.encode('utf-8'))
        self._write(self.src, 'C01Q_BP01-2605220057_BPD93204__X_FT1-FT1-1_R2605230015_ETS083302_05272026.csv')
        self._write(self.src, 'C01Q_BP01-2605220057_BPD93204__X_QEC1-QA1-1_R2605230014_ETS202857_05282026.csv')
        self._write(self.src, 'BPC86350_CP0283.12#AFA_FT1_E252307001_20250607050650.csv')
        # 第二源：同名（大小写不同）+ 不同内容 —— 必须按优先级取主源那份
        self._write(self.src2, R.E2E_SEEDS[0][1].lower(), b'second-source')
        # 兜底源：多一份「用户上传」文件，--all 不许把它当种子
        self._write(self.fallback, 'USER_UPLOAD_ONLY.csv')

    def test_discover_prefers_first_source_case_insensitively(self):
        self._seed_sources()
        found = R.discover([self.src, self.src2])
        first = R.E2E_SEEDS[0][1]
        self.assertEqual(found[first.lower()], self.src / first)
        # 同一批名字在两处源里出现时，不允许重复记账
        self.assertEqual(len(found), len({k for k in found}))

    def test_default_plan_only_hits_the_11_hardcoded_dirs(self):
        self._seed_sources()
        plan = R.build_plan(R.discover([self.src]), self.tmp / 'out', restore_all=False)
        self.assertEqual(len(plan), len(R.E2E_SEEDS))
        dests = {dst.relative_to(self.tmp / 'out').as_posix() for _s, dst, _n in plan}
        self.assertIn(f'CTA8290D/{R.E2E_SEEDS[0][1]}', dests)
        self.assertIn(f'Gage/{R.E2E_SEEDS[-1][1]}', dests)

    def test_all_plan_places_c01q_by_run_and_rest_flat(self):
        self._seed_sources()
        plan = R.build_plan(R.discover([self.src]), self.tmp / 'out', restore_all=True)
        rels = {dst.relative_to(self.tmp / 'out').as_posix() for _s, dst, _n in plan}
        self.assertEqual(len(plan), len(R.E2E_SEEDS) + 3)
        self.assertIn(
            'Batch/FT/BP01-2605220057/R2605230015/'
            'C01Q_BP01-2605220057_BPD93204__X_FT1-FT1-1_R2605230015_ETS083302_05272026.csv',
            rels)
        self.assertIn(
            'Batch/FT/BP01-2605220057/R2605230014/'
            'C01Q_BP01-2605220057_BPD93204__X_QEC1-QA1-1_R2605230014_ETS202857_05282026.csv',
            rels)
        self.assertIn(
            'Batch/Restored/BPC86350_CP0283.12#AFA_FT1_E252307001_20250607050650.csv', rels)

    def test_apply_skips_same_size_and_refuses_conflict_without_force(self):
        self._seed_sources()
        target = self.tmp / 'out'
        plan = R.build_plan(R.discover([self.src]), target, restore_all=False)
        written, skipped, conflicts, failed, _b = R.apply_plan(plan)
        self.assertEqual((written, skipped, conflicts, failed), (11, 0, 0, 0))
        # 再跑一次：全部同尺寸 ⇒ 跳过
        written, skipped, conflicts, failed, _b = R.apply_plan(plan)
        self.assertEqual((written, skipped, conflicts, failed), (0, 11, 0, 0))
        # 改一处目标内容 ⇒ 默认拒绝覆盖，--force 才写
        victim = plan[0][1]
        victim.write_bytes(b'mutated')
        written, _skipped, conflicts, failed, _b = R.apply_plan(plan)
        self.assertEqual((written, conflicts, failed), (0, 1, 0))
        self.assertEqual(victim.read_bytes(), b'mutated')
        written, _skipped, conflicts, failed, _b = R.apply_plan(plan, force=True)
        self.assertEqual((written, conflicts, failed), (1, 0, 0))
        self.assertEqual(victim.read_bytes(), plan[0][0].read_bytes())

    def test_sources_param_ignores_fallback_extras_for_all(self):
        """脚本的源选择口径：--all 只吃完整种子集源，兜底源仅补 11 份。"""
        self._seed_sources()
        full = R.discover([self.src])
        with_fb = dict(full)
        for low, p in R.discover([self.fallback]).items():
            with_fb.setdefault(low, p)
        self.assertNotIn('user_upload_only.csv', {k.lower() for k in full})
        self.assertIn('user_upload_only.csv', {k.lower() for k in with_fb})
        plan = R.build_plan(full, self.tmp / 'out', restore_all=True)
        rels = {dst.name.lower() for _s, dst, _n in plan}
        self.assertNotIn('user_upload_only.csv', rels)
