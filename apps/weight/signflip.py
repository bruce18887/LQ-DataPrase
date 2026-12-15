# apps/weight/signflip.py
"""trim code 有符号补码翻转检测（移植参考工程 signflip.js）。"""
from __future__ import annotations

from typing import Sequence


def _sgn(v: float) -> int:
    return 1 if v > 0 else (-1 if v < 0 else 0)


def _avg(vals: Sequence[float]) -> float:
    return sum(vals) / len(vals) if vals else 0.0


def detect_sign_flip(values: Sequence[float | None], min_points: int = 8) -> dict | None:
    pts = [(i, v) for i, v in enumerate(values)
           if v is not None and isinstance(v, (int, float)) and v == v and abs(v) != float('inf')]
    if len(pts) < min_points:
        return None
    idx = [p[0] for p in pts]
    v = [float(p[1]) for p in pts]
    n = len(v)
    span = max((abs(x) for x in v), default=0.0) or 1.0

    # 形态②符号重置：跳变后符号翻转且两侧有足够落点
    steps = sorted(abs(v[i] - v[i - 1]) for i in range(1, n))
    med_step = steps[len(steps) // 2] if steps else 0.0
    jump_min = max(med_step * 4, span * 0.2)
    need = max(2, int(n * 0.08))
    best = None
    for i in range(1, n - 1):
        jump = abs(v[i] - v[i - 1])
        if jump < jump_min:
            continue
        ls = _avg(v[max(0, i - 4):i])
        rs = _avg(v[i:min(n, i + 4)])
        if not _sgn(ls) or not _sgn(rs) or _sgn(ls) == _sgn(rs):
            continue
        hit_l = sum(1 for k in range(max(0, i - need), i) if _sgn(v[k]) == _sgn(ls))
        hit_r = sum(1 for k in range(i, min(n, i + need))
                    if _sgn(v[k]) == _sgn(rs) or abs(v[k]) < span * 0.02)
        if hit_l < -(-need * 3 // 5) or hit_r < -(-need * 3 // 5):
            continue
        score = jump / span + (0.5 if abs(v[i]) < span * 0.35 else 0.0)
        if best is None or score > best[0]:
            best = (score, i)
    if best is not None:
        i = best[1]
        left_slope = v[i - 1] - v[max(0, i - 4)]
        return {
            'index': idx[i],
            'rising': left_slope >= 0,
            'confidence': min(1.0, 0.7 + best[0] * 0.2),
            'kind': 'sign-reset',
        }

    # 形态①斜率反转
    half = max(2, n // 2)
    up = down = 0
    for i in range(half - 1):
        d = v[i + 1] - v[i]
        if d > 0:
            up += 1
        elif d < 0:
            down += 1
    rising = up >= down
    tol = max(2, int(n * 0.04))
    flip_pos = -1
    for i in range(1, n - 1):
        cnt = 0
        end = min(n - 1, i + tol)
        for j in range(i, end):
            d = v[j + 1] - v[j]
            if (d < 0) if rising else (d > 0):
                cnt += 1
        if cnt >= tol:
            flip_pos = i
            break
    if flip_pos < 0 or flip_pos + 1 >= n:
        return None
    first = flip_pos + 1
    left, right = v[:first], v[first:]
    crosses = (min(left) < 0 < max(right)) or (max(left) > 0 > min(right))
    near_zero = abs(v[first]) / span < 0.35
    confidence = min(1.0, (0.6 if crosses else 0.25) + (0.3 if near_zero else 0.1))
    return {'index': idx[first], 'rising': rising, 'confidence': confidence,
            'kind': 'slope-reversal'}


def is_reliable_flip(flip: dict | None) -> bool:
    return bool(flip) and flip.get('confidence', 0) >= 0.5
