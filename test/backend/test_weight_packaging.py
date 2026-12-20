import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings.unit')
import django  # noqa: E402
django.setup()
from django.test import TestCase  # noqa: E402


class PackagingTests(TestCase):
    def test_weight_modules_registered_in_pyinstaller_spec(self):
        from pathlib import Path
        root = Path(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
        spec = (root / 'lq_dataprase.spec').read_text(encoding='utf-8')
        for py in (root / 'apps' / 'weight').glob('*.py'):
            if py.name in ('__init__.py',):
                continue
            mod = f'apps.weight.{py.stem}'
            ok = f"'{mod}'" in spec or f'"{mod}"' in spec
            self.assertTrue(ok, f'{mod} 未登记进 lq_dataprase.spec 的 _hiddenimports')

    def test_personal_modules_registered_in_pyinstaller_spec(self):
        from pathlib import Path
        root = Path(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
        spec = (root / 'lq_dataprase.spec').read_text(encoding='utf-8')
        for py in (root / 'apps' / 'personal').glob('*.py'):
            if py.name == '__init__.py' or py.name.startswith('tests'):
                continue
            mod = f'apps.personal.{py.stem}'
            ok = f"'{mod}'" in spec or f'"{mod}"' in spec
            self.assertTrue(ok, f'{mod} 未登记进 lq_dataprase.spec 的 _hiddenimports')

    def test_stale_views_and_xlsx_hiddenimports_removed(self):
        from pathlib import Path
        root = Path(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
        spec = (root / 'lq_dataprase.spec').read_text(encoding='utf-8')
        self.assertNotIn("'apps.weight.views'", spec)
        self.assertNotIn("'apps.weight.xlsx'", spec)
