"""histogram 选区（子集直方图）：解析 + 行级过滤。

选区是现有统计管线的前置过滤步骤：视图在既有过滤链（Bin1 / 测试项开关）之后、
compute_histogram_stats 之前调用 filter_df_by_selection。分箱强制 DR（子集自身
值域）由视图覆盖；CPK 锚定原规格限是 compute_histogram_stats 的既有口径。

守卫纪律（lessons R3/R4）：非法形态在解析层就 400，绝不放进计算层；数值入口
一律 pd.to_numeric(errors='coerce')，bool 不算数值。
"""
import math

import pandas as pd

from apps.analysis.services.statistics import get_serial_column, get_site_column
from apps.common.errors import error_response

MAX_SERIALS = 100_000


def _is_finite_number(v):
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)


def _is_key_scalar(v):
    """chip 的 site/serial 标量：有限数或字符串（bool 不算数值）。"""
    if isinstance(v, bool):
        return False
    if isinstance(v, (int, float)):
        return math.isfinite(v)
    return isinstance(v, str)


def _norm_series(col):
    """列值 → 比较键：数值列统一 float（NaN→None），其余列统一 str（缺失→None）。"""
    if pd.api.types.is_numeric_dtype(col):
        return pd.to_numeric(col, errors='coerce').map(
            lambda v: None if pd.isna(v) else float(v))
    return col.map(lambda v: None if pd.isna(v) else str(v))


def _norm_ref(numeric, v):
    """selection 里的引用值按**列**的 dtype 归一；不可解析的数值引用 → None（不匹配）。"""
    if numeric:
        n = pd.to_numeric(pd.Series([v]), errors='coerce').iloc[0]
        return None if pd.isna(n) else float(n)
    return str(v)


def parse_selection(raw):
    """request.data['selection'] → (selection | None, 400 响应 | None)。

    None/缺省 = 无选区（旧口径逐字不变）。value_range 的 lo/hi 各为有限数或
    null（null = 该侧无界，D6 兜底柱语义），至少一个非 null。
    """
    if raw is None:
        return None, None
    if not isinstance(raw, dict):
        return None, error_response('invalid_selection', 'selection 必须是对象')
    kind = raw.get('kind')
    if kind == 'value_range':
        lo, hi = raw.get('lo'), raw.get('hi')
        for v in (lo, hi):
            if v is not None and not _is_finite_number(v):
                return None, error_response('invalid_selection', 'value_range 边界必须是有限数或 null')
        if lo is None and hi is None:
            return None, error_response('invalid_selection', 'value_range 至少一侧有界')
        if lo is not None and hi is not None and lo > hi:
            return None, error_response('invalid_selection', 'value_range 下限不能大于上限')
        return {'kind': 'value_range',
                'lo': float(lo) if lo is not None else None,
                'hi': float(hi) if hi is not None else None}, None
    if kind == 'serials':
        serials = raw.get('serials')
        if not isinstance(serials, list) or not serials or len(serials) > MAX_SERIALS:
            return None, error_response('invalid_selection', f'serials 需要 1..{MAX_SERIALS} 个元素的数组')
        for s in serials:
            if isinstance(s, bool) or not isinstance(s, (int, float, str)):
                return None, error_response('invalid_selection', 'serials 元素只能是数值或字符串')
            if isinstance(s, float) and not math.isfinite(s):
                return None, error_response('invalid_selection', 'serials 不允许 NaN/inf')
        serial_col = raw.get('serial_col')
        if serial_col is not None and (not isinstance(serial_col, str) or serial_col == ''):
            return None, error_response('invalid_selection', 'serial_col 必须是字符串')
        out = {'kind': 'serials', 'serials': serials}
        if serial_col:
            out['serial_col'] = serial_col
        return out, None
    if kind == 'chips':
        chips = raw.get('chips')
        if not isinstance(chips, list) or not chips or len(chips) > MAX_SERIALS:
            return None, error_response('invalid_selection', f'chips 需要 1..{MAX_SERIALS} 个元素的数组')
        out_chips = []
        for chip in chips:
            if not isinstance(chip, dict):
                return None, error_response('invalid_selection', 'chips 元素必须是对象')
            if 'serial' not in chip or not _is_key_scalar(chip['serial']):
                return None, error_response('invalid_selection', 'chips 元素需要 serial（有限数或字符串）')
            item = {'serial': chip['serial']}
            site = chip.get('site')
            if site is not None:
                if not _is_key_scalar(site):
                    return None, error_response('invalid_selection', 'chips.site 只能是有限数或字符串')
                item['site'] = site
            out_chips.append(item)
        serial_col = raw.get('serial_col')
        site_col = raw.get('site_col')
        for key, val in (('serial_col', serial_col), ('site_col', site_col)):
            if val is not None and (not isinstance(val, str) or val == ''):
                return None, error_response('invalid_selection', f'{key} 必须是字符串')
        out = {'kind': 'chips', 'chips': out_chips}
        if serial_col:
            out['serial_col'] = serial_col
        if site_col:
            out['site_col'] = site_col
        return out, None
    return None, error_response('invalid_selection', 'selection.kind 只能是 value_range、serials 或 chips')


def filter_df_by_selection(df, param, selection):
    """按选区过滤行 → (df, 400 响应 | None)。param 已由 guard_all_missing 保证在列里。

    selection 必须非 None（调用方以 `if selection is not None` 守卫）；本函数不再重复判空。
    """
    if selection['kind'] == 'value_range':
        values = pd.to_numeric(df[param], errors='coerce')
        # pandas 3.x 的 between(None, …) 全 False（None 不是无界），用 ±inf 表达无界侧；
        # NaN 与 ±inf 比较仍为 False，脏值行自动落选。
        lo = selection['lo'] if selection['lo'] is not None else -math.inf
        hi = selection['hi'] if selection['hi'] is not None else math.inf
        out = df[values.between(lo, hi)]
    elif selection['kind'] == 'serials':
        preferred = selection.get('serial_col')
        if preferred and preferred not in df.columns:
            return df, error_response('invalid_selection', 'serial_col 不在该文件的列中')
        serial_col = get_serial_column(df, preferred=preferred)
        if not serial_col:
            return df, error_response('invalid_selection', '该文件没有可用的序列列')
        col = df[serial_col]
        wanted = selection['serials']
        if pd.api.types.is_numeric_dtype(col):
            col_nums = pd.to_numeric(col, errors='coerce')
            wanted_nums = pd.to_numeric(pd.Series(wanted), errors='coerce').dropna()
            out = df[col_nums.isin(wanted_nums)]
        else:
            out = df[col.astype(str).isin([str(s) for s in wanted])]
    else:  # chips：按 (site, serial) 点级圈定；site 缺省 = 只按 serial 匹配
        preferred = selection.get('serial_col')
        if preferred and preferred not in df.columns:
            return df, error_response('invalid_selection', 'serial_col 不在该文件的列中')
        serial_col = get_serial_column(df, preferred=preferred)
        if not serial_col:
            return df, error_response('invalid_selection', '该文件没有可用的序列列')
        preferred_site = selection.get('site_col')
        if preferred_site and preferred_site not in df.columns:
            return df, error_response('invalid_selection', 'site_col 不在该文件的列中')
        chips = selection['chips']
        site_chips = [c for c in chips if c.get('site') is not None]
        serial_only = [c['serial'] for c in chips if c.get('site') is None]
        site_col = None
        if site_chips:
            site_col = preferred_site or get_site_column(df)
            if not site_col:
                return df, error_response('invalid_selection', '该文件没有可用的 Site 列')
        serial_numeric = pd.api.types.is_numeric_dtype(df[serial_col])
        serial_norm = _norm_series(df[serial_col])
        mask = pd.Series(False, index=df.index)
        if serial_only:
            wanted = {r for r in (_norm_ref(serial_numeric, s) for s in serial_only) if r is not None}
            if wanted:
                mask |= serial_norm.isin(wanted)
        if site_chips:
            site_numeric = pd.api.types.is_numeric_dtype(df[site_col])
            site_norm = _norm_series(df[site_col])
            keys = {
                (_norm_ref(site_numeric, c['site']), _norm_ref(serial_numeric, c['serial']))
                for c in site_chips
            }
            # 不可解析的引用（数值列 + 非数值文本）不得与缺失值行误配
            keys = {k for k in keys if k[0] is not None and k[1] is not None}
            pair_hit = pd.Series(
                [k in keys for k in zip(site_norm.tolist(), serial_norm.tolist())],
                index=df.index)
            mask |= pair_hit
        out = df[mask]
    if len(out) == 0:
        return out, error_response('empty_selection', '选区内没有数据行')
    return out, None


def resolve_selection_serials(df):
    """value_range 选区命中行的序列号 + 列名 → (serials, col) | None。

    供前端把选区固化成 serials 跨参数重查（契约 Global Constraints #11）。
    numpy 标量转 Python 原生（int/float），字符串保持 str；丢弃 NaN/None，
    保持行序。无序列列、丢弃后为空或超 MAX_SERIALS → None（响应两字段缺席，
    旧口径不变）。
    """
    serial_col = get_serial_column(df)
    if serial_col is None:
        return None
    serials = []
    for v in df[serial_col].tolist():
        if pd.isna(v):
            continue
        if hasattr(v, 'item'):  # numpy 标量 → 原生；str 无 item，原样保留
            v = v.item()
        serials.append(v)
    if not serials:
        return None
    # 上限与 parse_selection 的 serials 守卫对齐：超限固化会在跨参数重查时被
    # parse_selection 判 400（面板卡死、重试也失败）。宁可不固化（返回 None，
    # 两字段缺席，前端保持 value_range），也不截断——截断会静默丢芯片身份。
    if len(serials) > MAX_SERIALS:
        return None
    return serials, serial_col


def resolve_selection_chips(df):
    """value_range 命中行的 (site, serial) 芯片身份 → (chips, serial_col, site_col) | None。

    前端优先消费 chips（点级圈定），从根上阻止「同 serial 跨 Site 全亮」；
    无 Site 列或该行 site 缺失时 chip 只带 serial。守卫与
    resolve_selection_serials 对齐：无序列列 / 丢弃后为空 / 超 MAX_SERIALS
    都返回 None（响应字段缺席），不截断——截断会静默丢芯片身份。
    """
    serial_col = get_serial_column(df)
    if serial_col is None:
        return None
    site_col = get_site_column(df)
    serials = df[serial_col].tolist()
    sites = df[site_col].tolist() if site_col else [None] * len(serials)
    chips = []
    seen = set()
    for serial, site in zip(serials, sites):
        if pd.isna(serial):
            continue
        if hasattr(serial, 'item'):  # numpy 标量 → 原生；str 无 item，原样保留
            serial = serial.item()
        if site is not None and not pd.isna(site):
            if hasattr(site, 'item'):
                site = site.item()
        else:
            site = None
        # 类型进键：数值 4 与字符串 '4' 是不同身份，不得互相去重
        key = (type(site).__name__, site, type(serial).__name__, serial)
        if key in seen:
            continue
        seen.add(key)
        chip = {'serial': serial}
        if site is not None:
            chip['site'] = site
        chips.append(chip)
    if not chips or len(chips) > MAX_SERIALS:
        return None
    return chips, serial_col, site_col
