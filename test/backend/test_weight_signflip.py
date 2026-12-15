import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))))
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings.unit')
import django  # noqa: E402
django.setup()
from django.test import SimpleTestCase  # noqa: E402

from apps.weight.signflip import detect_sign_flip, is_reliable_flip  # noqa: E402


class SignFlipTests(SimpleTestCase):
    def test_sign_reset_shape(self):
        # code 0..7 递增到 +0.0144，code 8 跳到 -0.0167 后继续递增（斜率不变、只换符号侧）
        vals = [0, 0.0021, 0.00417, 0.00625, 0.0081, 0.0102, 0.0123, 0.0144,
                -0.0167, -0.01463, -0.01258, -0.0105, -0.00863, -0.00655, -0.00448, -0.0024]
        flip = detect_sign_flip(vals)
        self.assertIsNotNone(flip)
        self.assertEqual((flip['kind'], flip['index'], flip['rising']),
                         ('sign-reset', 8, True))
        self.assertGreaterEqual(flip['confidence'], 0.5)

    def test_slope_reversal_shape(self):
        # code 0..31 线性上升到 +0.0273，code 32 跳回 ~0 后线性下降到 -0.0258
        vals = [(i - 0.5) * 0.0273 / 31 for i in range(32)]
        vals += [-((i + 0.5) * 0.0258 / 31) for i in range(32)]
        flip = detect_sign_flip(vals)
        self.assertIsNotNone(flip)
        self.assertEqual(flip['index'], 32)
        self.assertIn(flip['kind'], ('slope-reversal', 'sign-reset'))

    def test_same_sign_tent_is_slope_reversal(self):
        # 全程同为正、无符号跳变，只能命中形态①（覆盖率由评审补钉：上方夹具实际走 sign-reset 分支）
        vals = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8,
                0.7, 0.6, 0.5, 0.4, 0.3, 0.2, 0.1, 0.0]
        flip = detect_sign_flip(vals)
        self.assertIsNotNone(flip)
        self.assertEqual((flip['kind'], flip['index'], flip['rising']),
                         ('slope-reversal', 8, True))

    def test_short_or_all_missing_returns_none(self):
        self.assertIsNone(detect_sign_flip([0.0, 0.1, 0.2]))
        self.assertIsNone(detect_sign_flip([None] * 16))

    def test_missing_points_keep_original_index(self):
        vals = [None, None] + [0, 0.0021, 0.00417, 0.00625, 0.0081, 0.0102, 0.0123, 0.0144,
                               -0.0167, -0.01463, -0.01258, -0.0105, -0.00863, -0.00655,
                               -0.00448, -0.0024]
        flip = detect_sign_flip(vals)
        self.assertEqual(flip['index'], 10)

    def test_reliability_threshold(self):
        self.assertTrue(is_reliable_flip({'confidence': 0.5}))
        self.assertFalse(is_reliable_flip({'confidence': 0.49}))
        self.assertFalse(is_reliable_flip(None))
