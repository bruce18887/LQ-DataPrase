# apps/weight/source_model.py
"""三种输入格式的统一中间产物（workspace.py 合并前的通用结构）。"""
from __future__ import annotations

from dataclasses import dataclass, field


@dataclass
class SourceSeries:
    name: str
    display: str
    values: list[float | None]
    decimals: int = 5
    meta: dict[str, str] = field(default_factory=dict)


@dataclass
class SourceItem:
    name: str
    width: int
    unit: str = ''
    flip_hint: int | None = None
    series: list[SourceSeries] = field(default_factory=list)


@dataclass
class ParsedSource:
    kind: str                      # 'trimtable' | 'datalog' | 'weight_table'
    items: list[SourceItem]
    series_count: int
    dut_count: int | None = None
    filtered_values: int = 0
