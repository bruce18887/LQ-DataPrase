"""统一 exclusions 规则：校验、行级并集掩码与缓存键规范化。

三种 kind：``serials``（序列号）、``value_range``（闭区间值域）、
``limit_fail``（按文件 Min/Max 严格越限，side=below/above/any）。
"""
import json
import math

import pandas as pd

from apps.analysis.services.statistics import (
    get_1d_from, get_serial_column, resolve_spec_limits)
from apps.analysis.services.statistics.helpers import false_mask
from apps.common.errors import error_response

MAX_RULES = 50
MAX_TOTAL_SERIALS = 100_000


def _is_finite_number(v):
    """有限数判定：bool 与非法类型显式拒收；超大 int 先转换后判定。

    不许对 int 直接调 ``math.isfinite``：``math.isfinite(10**1000)`` 本身抛
    ``OverflowError: int too large to convert to float``，crafted 规则会以 500
    收场（S11，2026-11-30）。isfinite 只接 float；int 的「能否表示为 float」
    由转换本身判定。``bool`` 单列拒绝：``isinstance(True, int)`` 且
    ``math.isfinite(True)`` 为真，不挡就会拿 True 当 1 参与值域比较。
    """
    if isinstance(v, bool) or not isinstance(v, (int, float)):
        return False
    if isinstance(v, int):
        try:
            v = float(v)
        except OverflowError:
            return False
    return math.isfinite(v)


def _as_rule_list(raw):
    if raw is None or raw == '':
        return []
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except (TypeError, ValueError):
            return None
    return raw if isinstance(raw, list) else None


def _parse_serials_rule(item, serial_count, df):
    serials = item.get('serials')
    if not isinstance(serials, list) or not serials:
        return None, serial_count, error_response(
            'invalid_exclusions', 'serials 必须是非空数组')
    if serial_count + len(serials) > MAX_TOTAL_SERIALS:
        return None, serial_count, error_response(
            'invalid_exclusions', f'serials 合计不能超过 {MAX_TOTAL_SERIALS} 个')
    for s in serials:
        if isinstance(s, bool) or not isinstance(s, (int, float, str)):
            return None, serial_count, error_response(
                'invalid_exclusions', 'serials 元素只能是数值或字符串')
        if isinstance(s, float) and not math.isfinite(s):
            return None, serial_count, error_response(
                'invalid_exclusions', 'serials 不允许 NaN/inf')
        if isinstance(s, int):
            # bool 已在上一分支拒收。超大 int 必须在校验层拦：
            # pd.to_numeric(errors='coerce') 对 int too large 不回落 NaN，
            # 而是在 mask 阶段抛 OverflowError（本机 2026-11-30 实测，
            # pandas/_libs/lib.pyx maybe_convert_objects）⇒ 500。
            try:
                float(s)
            except OverflowError:
                return None, serial_count, error_response(
                    'invalid_exclusions', 'serials 整数超出可计算范围')
    serial_col = item.get('serial_col')
    if serial_col is not None and (not isinstance(serial_col, str) or not serial_col):
        return None, serial_count, error_response(
            'invalid_exclusions', 'serial_col 必须是非空字符串')
    if serial_col and serial_col not in df.columns:
        return None, serial_count, error_response(
            'invalid_exclusions', f'serial_col {serial_col} 不在文件列中')
    rule = {'kind': 'serials', 'serials': list(serials)}
    if serial_col:
        rule['serial_col'] = serial_col
    return rule, serial_count + len(serials), None


def _parse_range_rule(item, df):
    param = item.get('param')
    if not isinstance(param, str) or not param or param not in df.columns:
        return None, error_response('invalid_exclusions', 'value_range.param 必须是文件中的列')
    lo, hi = item.get('lo'), item.get('hi')
    for v in (lo, hi):
        if v is not None and not _is_finite_number(v):
            return None, error_response(
                'invalid_exclusions', 'value_range 边界必须是有限数或 null')
    if lo is None and hi is None:
        return None, error_response('invalid_exclusions', 'value_range 至少一侧有界')
    if lo is not None and hi is not None and lo > hi:
        return None, error_response('invalid_exclusions', 'value_range 下限不能大于上限')
    return {
        'kind': 'value_range',
        'param': param,
        'lo': float(lo) if lo is not None else None,
        'hi': float(hi) if hi is not None else None,
    }, None


def _serials_mask(df, rule):
    serial_col = get_serial_column(df, preferred=rule.get('serial_col'))
    if not serial_col:
        return None, error_response('invalid_exclusions', '该文件没有可用的序列列')
    col = get_1d_from(df, serial_col)
    if pd.api.types.is_numeric_dtype(col):
        wanted = pd.to_numeric(pd.Series(rule['serials']), errors='coerce').dropna()
        return pd.to_numeric(col, errors='coerce').isin(wanted), None
    return col.astype(str).isin([str(s) for s in rule['serials']]), None


def _range_mask(df, rule):
    values = pd.to_numeric(get_1d_from(df, rule['param']), errors='coerce')
    lo = rule['lo'] if rule['lo'] is not None else -math.inf
    hi = rule['hi'] if rule['hi'] is not None else math.inf
    return values.between(lo, hi)


def _parse_limit_fail_rule(item, df, metadata):
    param = item.get('param')
    if not isinstance(param, str) or not param or param not in df.columns:
        return None, error_response('invalid_exclusions', 'limit_fail.param 必须是文件中的列')
    side = item.get('side')
    if side not in ('below', 'above', 'any'):
        return None, error_response(
            'invalid_exclusions', 'limit_fail.side 只能是 below/above/any')
    lower, upper = resolve_spec_limits(metadata or {}, param)
    if side == 'below' and lower is None:
        return None, error_response('invalid_exclusions', '该测试项没有有效下限')
    if side == 'above' and upper is None:
        return None, error_response('invalid_exclusions', '该测试项没有有效上限')
    if side == 'any' and lower is None and upper is None:
        return None, error_response('invalid_exclusions', '该测试项没有有效上下限')
    return {'kind': 'limit_fail', 'param': param, 'side': side}, None


def _limit_fail_mask(df, rule, metadata):
    values = pd.to_numeric(get_1d_from(df, rule['param']), errors='coerce')
    lower, upper = resolve_spec_limits(metadata or {}, rule['param'])
    if rule['side'] == 'below':
        return values < lower
    if rule['side'] == 'above':
        return values > upper
    mask = false_mask(df.index)
    if lower is not None:
        mask = mask | (values < lower)
    if upper is not None:
        mask = mask | (values > upper)
    return mask


def parse_exclusions(raw, df, metadata=None):
    parsed = _as_rule_list(raw)
    if parsed is None:
        return [], None, error_response(
            'invalid_exclusions', 'exclusions 必须是数组或 JSON 数组字符串')
    if len(parsed) > MAX_RULES:
        return [], None, error_response(
            'invalid_exclusions', f'exclusions 最多 {MAX_RULES} 条')
    rules = []
    serial_count = 0
    for item in parsed:
        if not isinstance(item, dict):
            return [], None, error_response('invalid_exclusions', '每条 exclusion 必须是对象')
        kind = item.get('kind')
        if kind == 'serials':
            rule, serial_count, err = _parse_serials_rule(item, serial_count, df)
        elif kind == 'value_range':
            rule, err = _parse_range_rule(item, df)
        elif kind == 'limit_fail':
            rule, err = _parse_limit_fail_rule(item, df, metadata)
        else:
            rule, err = None, error_response(
                'invalid_exclusions',
                'exclusion.kind 只能是 serials / value_range / limit_fail')
        if err is not None:
            return [], None, err
        rules.append(rule)
    if not rules:
        return [], None, None
    mask = false_mask(df.index)
    for rule in rules:
        if rule['kind'] == 'serials':
            rule_mask, err = _serials_mask(df, rule)
            if err is not None:
                return [], None, err
        elif rule['kind'] == 'limit_fail':
            rule_mask = _limit_fail_mask(df, rule, metadata)
        else:
            rule_mask = _range_mask(df, rule)
        mask = mask | rule_mask
    return rules, mask, None


def exclusions_cache_key(rules):
    canonical = []
    for rule in rules:
        if rule['kind'] == 'serials':
            canonical.append({
                'kind': 'serials',
                'serials': sorted({repr(s) for s in rule['serials']}),
                'serial_col': rule.get('serial_col') or '',
            })
        elif rule['kind'] == 'limit_fail':
            canonical.append({
                'kind': 'limit_fail',
                'param': rule['param'],
                'side': rule['side'],
            })
        else:
            canonical.append({
                'kind': 'value_range',
                'param': rule['param'],
                'lo': rule['lo'],
                'hi': rule['hi'],
            })
    canonical.sort(key=lambda x: json.dumps(x, sort_keys=True))
    return json.dumps(canonical, ensure_ascii=False, sort_keys=True, separators=(',', ':'))
