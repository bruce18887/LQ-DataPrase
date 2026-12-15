"""按 Item 名称推断单位（移植参考工程 units.js，规则顺序即优先级）。"""
from __future__ import annotations

import re

_RULES: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r'(\d+)\s*uA\b', re.I), 'µA'),
    (re.compile(r'(\d+)\s*mA\b', re.I), 'mA'),
    (re.compile(r'(\d+)\s*nA\b', re.I), 'nA'),
    (re.compile(r'(\d+)\s*mV\b', re.I), 'mV'),
    (re.compile(r'(\d+)\s*uV\b', re.I), 'µV'),
    (re.compile(r'(\d*\.?\d+)\s*[kK]Hz\b', re.I), 'kHz'),
    (re.compile(r'(\d*\.?\d+)\s*[mM]Hz\b', re.I), 'MHz'),
    (re.compile(r'(\d*\.?\d+)\s*Hz\b', re.I), 'Hz'),
    (re.compile(r'(\d+)\s*%'), '%'),
    (re.compile(r'\d[Pp.]?\d*\s*V\b'), 'V'),
    (re.compile(r'VREF|BG_|VDD|VCOMP|VINSEN', re.I), 'V'),
    (re.compile(r'IREF|ISINK|ISRC', re.I), 'µA'),
    (re.compile(r'OSC|FREQ|CLK', re.I), 'kHz'),
)


def suggest_unit(item_name: str) -> str:
    s = str(item_name or '').strip()
    if not s:
        return ''
    for pattern, unit in _RULES:
        if pattern.search(s):
            return unit
    return ''
