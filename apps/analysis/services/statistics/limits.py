"""规格限解析与失效数据检测（statistics 侧）。

识别有有效规格限的列、解析 Min/Max 文本、检测失败行，并算 per-bin /
per-test-item 的失效统计。与 ``services/range_limits.py`` 是两件事：那个把
``RDL/DR/CL/S3/S4/S6`` 六种取数口径映射成一对上下限，这里管的是文件自带的
规格限（见评审 P1-3 —— 两者曾同名并存为 ``limits.py``）。
"""
from typing import Optional, Dict, List, Tuple
import math
import numpy as np
import pandas as pd
from pandas.api.types import is_bool_dtype, is_numeric_dtype

from .helpers import (
    NON_NUMERIC_KEYWORDS,
    false_mask,
    finite_values,
    get_bin_column_name,
    ensure_numeric,
    get_1d_from,
)


def get_columns_with_limits(df: pd.DataFrame, metadata: Dict) -> List[str]:
    cols_with_limits = []
    for col in df.columns:
        if col not in metadata.get('mins', {}) or col not in metadata.get('maxs', {}):
            continue
        min_str = str(metadata['mins'][col]).strip()
        max_str = str(metadata['maxs'][col]).strip()
        if not min_str or not max_str:
            continue
        if min_str.lower() in NON_NUMERIC_KEYWORDS or max_str.lower() in NON_NUMERIC_KEYWORDS:
            continue
        try:
            float(min_str)
            float(max_str)
            cols_with_limits.append(col)
        except (ValueError, TypeError):
            continue
    return cols_with_limits


def resolve_spec_limit(limit_str) -> Optional[float]:
    """解析单个规格限字段，**没有真实限值时返回 None**。

    这是限值解析的单一实现（``parse_limit_string`` 已降为它的兼容壳）。

    两类输入都归为 None：

    1. 占位/缺失：空串、``n/a``、``na``、``-``、``none``、``nan`` 等
       ``NON_NUMERIC_KEYWORDS``。
    2. 字面 ``'Min'`` / ``'Max'`` / ``'Lower Limit'`` / ``'Upper Limit'``
       关键字。

    第 2 类是旧实现最大的错：它把 ``'Min'``/``'Max'`` 解析成 **数据自身的
    极值** 当成 LSL/USL。实测真实文件的 ``Test_Time`` 限值字段就是字面
    ``'Min'``/``'Max'``，于是 LSL/USL = 5.22721/7.51017（即数据 min/max），
    算出 cpk=0.4245、判 D 级红。这在数学上是必然的：μ ∈ [min, max] 且
    n 较大时 range ≈ 6.9σ，Cpk 上限 ≈ 0.5，**任何工艺能力都会被判红**；
    同时 outlier 栅栏被数据 min 钳死，``outlier_count`` 恒为 0。
    需要数据范围时请显式用 ``stats['dr']``，不要伪装成规格限。

    旧实现对第 1 类回退 ``default_min``（各调用点传的 0.0），造成「幻影
    规格限 0.0」：CPK 变成 ``−|μ|/(3σ)`` 的大负数，``detect_outliers_iqr``
    的 ``min(lower_bound, 0.0)`` 把低侧栅栏钳死使低侧异常值永远检不出，
    导出 PPT 的直方图因为 bin 区间变成 −2.5..22.5 而捕获 0 个数据点（全空白）。
    真实的 ``[0, 0]`` 规格与「缺失」本来就无法区分，所以一律用 None 表达。
    """
    if limit_str is None:
        return None
    raw = str(limit_str).strip()
    if not raw or raw.lower() in NON_NUMERIC_KEYWORDS:
        return None
    try:
        value = float(raw)
    except (ValueError, TypeError):
        return None
    return value if math.isfinite(value) else None


def resolve_spec_limits(metadata: Dict, param: str) -> Tuple[Optional[float], Optional[float]]:
    """一次取回参数的 ``(LSL, USL)``，缺失侧为 None。

    集中一处读取 ``metadata['mins']``/``['maxs']``，避免各调用点重复
    ``str(metadata.get('mins', {}).get(param, ''))`` 并各自忘记处理 None。
    """
    mins = metadata.get('mins', {}) if isinstance(metadata, dict) else {}
    maxs = metadata.get('maxs', {}) if isinstance(metadata, dict) else {}
    if not isinstance(mins, dict) or not isinstance(maxs, dict):
        return None, None
    return (resolve_spec_limit(mins.get(param, '')),
            resolve_spec_limit(maxs.get(param, '')))


def parse_limit_string(limit_str: str, data_series: pd.Series = None,
                       default_min: float = 0.0, default_max: float = 0.0) -> float:
    """DEPRECATED — 请改用 :func:`resolve_spec_limit` / :func:`resolve_spec_limits`。

    保留只是因为尚有调用方按「总是返回 float」写代码；它委派给
    ``resolve_spec_limit``，所以解析逻辑只有一份。缺失时返回 ``default_min``
    （历史上的幻影 0.0 行为）——**不要在新代码里用它**，那正是 CPK 变负数、
    outlier 栅栏被钳死的根因。
    """
    value = resolve_spec_limit(limit_str)
    return default_min if value is None else value


def _scan_limit_cells(df: pd.DataFrame, metadata: Dict, columns: Optional[List[str]],
                      want_borderline: bool):
    """红格与临界橙格共用的一次列扫描。

    ``fail_cells`` 与 ``borderline_cells`` 的键都是原始 df index；
    ``borderline_cells`` 只在 ``want_borderline`` 时计算，避免分析/导出
    等不需要橙格的调用方多付一次等值比较。
    """
    fail_indices = []
    fail_columns = []
    fail_cells = {}
    borderline_cells = {}

    format_type = metadata.get('format', 'CTA8290D')
    target_bin_col = get_bin_column_name(format_type)

    fail_row_mask = false_mask(df.index)
    if target_bin_col in df.columns:
        bin_num = ensure_numeric(df, target_bin_col)
        # bin 缺失（NaN）的行不是 fail：`!= 1` 利用 NaN 比较恒 False 的语义把
        # NaN 判成 fail，而 bin_stats/trend 的分母（value_counts）不含这些行，
        # 跨端点良率互相矛盾（2026-09-05 审查 L3）。对齐口径：只有「确认不是
        # 1」的行才 fail，无 bin 结果的行既非 pass 也非 fail。
        fail_row_mask = bin_num.notna() & (bin_num != 1)

    # ``columns`` narrows the over-limit scan (used by the analysis compute
    # path, which only needs the requested test items) — the bin column
    # bookkeeping below always runs.
    cols_with_limits = columns if columns is not None else get_columns_with_limits(df, metadata)

    for col in cols_with_limits:
        # 必须走 resolve_spec_limit 而不能裸 float()：当 ``columns`` 由调用方
        # 显式传入时（如 analysis_views.histogram 传 columns=params），上面的
        # ``cols_with_limits = columns if columns is not None else ...`` 会
        # **绕过 get_columns_with_limits 的占位过滤**，于是限值为 'Min'/'Max'/
        # 'n/a'/'' 的列直接进 float() → ValueError: could not convert string to
        # float: 'Min' → POST /analysis/histogram/ 500（e2e 实测，真实
        # gage_m_S1.csv 有 13 个系统列的限值就是字面 'Min'/'Max'）。
        # .get(col) 同时修掉「显式 columns 含 metadata 里没有的列」时的 KeyError。
        # 无有效双限的参数无法判定越限，跳过（与 get_columns_with_limits 同语义）。
        min_val = resolve_spec_limit(metadata.get('mins', {}).get(col))
        max_val = resolve_spec_limit(metadata.get('maxs', {}).get(col))
        if min_val is None or max_val is None:
            continue
        col_data = ensure_numeric(df, col)
        # 非有限读数（NaN/±inf）不是超限红格：它们与 `valid_count` 的灰色口径
        # 一致——既不是 pass 也不是 fail，只是「数据缺失」。±inf 会穿过裸比较的
        # `> max` 被涂红，而同一份文件的普查分子/分母早已把它排除
        # （ANALYSIS-4）；红格与表头 `Fail N` 因此要落在同一个有限框上。
        # 谓词与坐标/普查共用 finite_values（helpers.py 的唯一实现）。
        finite = finite_values(col_data.to_numpy(dtype=float))
        fail_mask = fail_row_mask & finite & (
            (col_data < min_val) | (col_data > max_val))
        fail_rows = df.index[fail_mask].tolist()
        for idx in fail_rows:
            fail_indices.append(idx)
            fail_columns.append(col)
            if idx not in fail_cells:
                fail_cells[idx] = []
            fail_cells[idx].append(col)

        # 临界橙格：真规格窗（min<max）端点的精确等值 —— 只对 fail 行。
        # min==max 的固定值测试等值是常态（通过态），其失败已由上面的严格
        # 越限判红；把它们标橙会在真实 ETS88 文件里造出 4000+ 个橙格。
        if want_borderline and col != target_bin_col and min_val < max_val:
            edge_mask = fail_row_mask & ((col_data == min_val) | (col_data == max_val))
            for idx in df.index[edge_mask].tolist():
                borderline_cells.setdefault(idx, []).append(col)

    if target_bin_col in df.columns:
        fail_bin_indices = df.index[fail_row_mask].tolist()
        # 用集合做去重：每行都重建 set(fail_indices) 是 O(n²)，
        # 10 万行全 fail 时把整次分析拖到数分钟（回归：tiny-fail-bar）
        seen_fail_indices = set(fail_indices)
        for idx in fail_bin_indices:
            if idx not in fail_cells:
                fail_cells[idx] = []
            if target_bin_col not in fail_cells[idx]:
                fail_cells[idx].append(target_bin_col)
            if idx not in seen_fail_indices:
                seen_fail_indices.add(idx)
                fail_indices.append(idx)

    return fail_indices, fail_columns, fail_cells, borderline_cells


def detect_fail_data(df: pd.DataFrame, metadata: Dict, ignore_no_limit: bool = True,
                     columns: Optional[List[str]] = None) -> Tuple[List[int], List[str], Dict[int, List[str]]]:
    """红格判定（旧契约，三元组）——分析/导出侧继续用它。"""
    fail_indices, fail_columns, fail_cells, _ = _scan_limit_cells(
        df, metadata, columns, want_borderline=False)
    return fail_indices, fail_columns, fail_cells


def detect_fail_data_with_borderline(
    df: pd.DataFrame, metadata: Dict, ignore_no_limit: bool = True,
    columns: Optional[List[str]] = None,
) -> Tuple[List[int], List[str], Dict[int, List[str]], Dict[int, List[str]]]:
    """红格 + 临界橙格（/browse/ 使用）。

    ``borderline_cells`` 语义：``bin`` 有值且 != 1、``min < max``、值恰好等于
    min 或 max。与 ``fail_cells`` 互斥（严格越限优先），且只对 fail 行计算。
    """
    return _scan_limit_cells(df, metadata, columns, want_borderline=True)


def calculate_fail_bin_statistics(df: pd.DataFrame, metadata: Dict) -> Dict:
    format_type = metadata.get('format', 'CTA8290D')
    target_bin_col = get_bin_column_name(format_type)

    if target_bin_col not in df.columns:
        return {}

    bin_counts = get_1d_from(df, target_bin_col).value_counts().sort_index()
    # 分母 = 有 bin 结果的行数，而不是 len(df)：``value_counts`` 丢 NaN 键，
    # 旧写法用 len(df) 会让一条 1/3 行无 bin 的文件百分比只加到 66.7%。
    # 与 ``_scan_limit_cells``（NaN bin 行既非 pass 也非 fail）和
    # ``compute_pass_yield`` 同一个有限框（A2，2026-11-30）。
    total_count = int(bin_counts.sum())

    result = {}
    for bin_value, count in bin_counts.items():
        percentage = (count / total_count * 100) if total_count > 0 else 0.0
        # 6 位小数：1/50000 = 0.002% 不因 round(…, 2) 归零（回归：tiny-fail-bar）
        result[bin_value] = {'count': int(count), 'percentage': round(percentage, 6)}

    return result


def is_pass_bin(bin_value) -> bool:
    """Check if a bin value represents 'pass' (Bin 1).

    Handles all known variants: int 1, float 1.0, str "1", "1.0",
    "Bin1", "Bin 1", "BIN1", etc.  Unified to replace 3 divergent
    inline checks across dashboard/batch_report/export.
    """
    s = str(bin_value).strip()
    # Numeric path: "1", "1.0", "1.00" etc.
    try:
        return int(float(s)) == 1
    except (ValueError, TypeError):
        pass
    # Text path: "Bin1", "Bin 1", "BIN1" etc.
    return s.lower().replace(" ", "") in ("bin1",)


def compute_pass_yield(bin_stats: dict, total_rows: int) -> dict:
    """Compute pass/fail counts and yield percentage from bin statistics.

    Parameters
    ----------
    bin_stats : dict
        Output of ``calculate_fail_bin_statistics`` —
        ``{bin_value: {'count': int, 'percentage': float}}``.
    total_rows : int
        Total number of rows in the dataframe. **只作账本参考，不进良率分母**：
        ``bin_stats`` 只覆盖有 bin 结果的记录，NaN bin 行既不是 pass 也不是
        fail（与 ``_scan_limit_cells`` 同口径）；把它们算成 fail 正是 A2 修的
        旧缺陷（1/3 行无 bin 时 fail = total - pass 多算 1 份）。

    Returns
    -------
    dict with keys: ``pass_count``, ``fail_count``, ``yield_pct``.
    ``yield_pct`` 的分母 = ``pass_count + fail_count``（判定过的记录数）：
    没有任何记录有 bin 结果时为 0.0，而不是拿总行数去凑一个「全 fail」。
    """
    pass_count = 0
    fail_count = 0
    for bin_value, info in bin_stats.items():
        count = info.get('count', 0)
        if is_pass_bin(bin_value):
            pass_count += count
        else:
            fail_count += count
    judged = pass_count + fail_count
    # 6 位小数：49999/50000 = 99.998 不显示成误导性的 100.0（0.002% fail 被吞）
    yield_pct = round((pass_count / judged * 100), 6) if judged > 0 else 0.0
    return {'pass_count': pass_count, 'fail_count': fail_count, 'yield_pct': yield_pct}


def build_fail_mask(fail_cells: Dict[int, List[str]]) -> Dict[str, List[str]]:
    """Convert fail_cells (int keys) to string-keyed mask for JSON serialization.

    Parameters
    ----------
    fail_cells : dict
        Output of ``detect_fail_data`` — ``{row_idx: [col_name, ...]}``.

    Returns
    -------
    dict with string keys: ``{"0": ["col_a", "col_b"], ...}``.
    """
    return {str(idx): cols for idx, cols in fail_cells.items()}


def build_col_meta(df: pd.DataFrame, metadata: Dict) -> Dict[str, Dict[str, str]]:
    """Build per-column metadata (unit, min, max) for frontend display.

    Parameters
    ----------
    df : pd.DataFrame
    metadata : dict
        Must contain ``units``, ``mins``, ``maxs`` keys.

    Returns
    -------
    dict: ``{col_name: {'unit': str, 'min': str, 'max': str}}``.
    """
    units = metadata.get('units', {})
    mins = metadata.get('mins', {})
    maxs = metadata.get('maxs', {})
    return {
        col: {
            'unit': units.get(col, '') if isinstance(units, dict) else '',
            'min': mins.get(col, '') if isinstance(mins, dict) else '',
            'max': maxs.get(col, '') if isinstance(maxs, dict) else '',
        }
        for col in df.columns
    }


def calculate_fail_test_item_statistics(df: pd.DataFrame, metadata: Dict, ignore_no_limit: bool = True,
                                        columns: Optional[List[str]] = None) -> Dict:
    fail_indices, fail_columns, fail_cells = detect_fail_data(df, metadata, ignore_no_limit, columns)

    if not fail_cells:
        return {}

    format_type = metadata.get('format', 'CTA8290D')
    target_bin_col = get_bin_column_name(format_type)

    test_item_fail_count = {}
    total_fail_count = 0

    for row_idx, failed_cols in fail_cells.items():
        for col in failed_cols:
            if col == target_bin_col:
                continue
            if col not in test_item_fail_count:
                test_item_fail_count[col] = 0
            test_item_fail_count[col] += 1
            total_fail_count += 1

    result = {}
    for test_item, fail_count in test_item_fail_count.items():
        percentage = (fail_count / total_fail_count * 100) if total_fail_count > 0 else 0.0
        # 6 位小数：占 fail 总数极小份额的测试项不归零（回归：tiny-fail-bar）
        result[test_item] = {'fail_count': int(fail_count), 'percentage': round(percentage, 6)}

    return dict(sorted(result.items(), key=lambda x: x[1]['fail_count'], reverse=True))


def _test_item_fail_context(df, metadata, fail_indices=None, fail_cells=None):
    """把 fail_cells 归约成普查/掩码共用的五个量。

    口径（灰度）：一行只要某项测试项红，就再也到不了它后面的测试项；
    ``first_fail`` 记录该行第一个红的测试项位置（无测试项红 = ``len(params)``）。
    ``bin_only`` 是仅 Bin!=1、无测试项红的行为——它们不算到达任何测试项，
    所以 ``reached_base`` 里被置 False；仅坏一项的行 ``only_fail`` 记下那项。
    """
    if fail_cells is None:
        fail_indices, _cols, fail_cells = detect_fail_data(df, metadata)
    fail_cells = fail_cells or {}
    fail_indices = set(fail_indices) if fail_indices is not None else set(fail_cells)
    bin_col = get_bin_column_name(metadata.get('format', 'CTA8290D'))
    params = get_columns_with_limits(df, metadata)
    pos = {p: i for i, p in enumerate(params)}

    fail_sets = {idx: set(cols) - {bin_col} for idx, cols in fail_cells.items()}
    first_fail = pd.Series(len(params), index=df.index, dtype='int64')
    only_fail = pd.Series(None, index=df.index, dtype='object')
    bin_only = []
    for idx, cols in fail_sets.items():
        if idx not in first_fail.index:
            continue
        if not cols:
            bin_only.append(idx)
            continue
        positions = [pos[c] for c in cols if c in pos]
        first_fail.at[idx] = min(positions) if positions else 0
        if len(cols) == 1:
            only_fail.at[idx] = next(iter(cols))

    reached_base = pd.Series(True, index=df.index, dtype=bool)
    if bin_only:
        reached_base.loc[bin_only] = False
    no_fail = pd.Series(~df.index.isin(fail_indices), index=df.index)
    return (params, pos, first_fail, only_fail, reached_base, no_fail,
            fail_sets)


def _finite_mask(df, param):
    values = ensure_numeric(df, param)
    return pd.Series(np.isfinite(values.to_numpy(dtype=float)), index=df.index)


def _finite_array(df, param):
    """``_finite_mask`` 的 numpy 形态：数值列直取底层数组，避免两次 pandas 拷贝。

    普查对每个测试项都要做一次全列有限性判定；宽文件上 ``ensure_numeric``
    的 ``to_numeric`` + ``astype(float)`` 两跳是全流程最大的单项开销
    （2026-11-27 实测 1700 列 × 5000 行：Series 版 336ms → 本函数 118ms）。
    非数值列（str/object/bool）仍走 ``ensure_numeric``，语义与旧实现逐字相同。
    """
    series = get_1d_from(df, param)
    if is_numeric_dtype(series) and not is_bool_dtype(series):
        values = series.to_numpy(dtype=float, na_value=np.nan)
    else:
        values = ensure_numeric(df, param).to_numpy(dtype=float)
    return finite_values(values)


def _finite_fail_count(index, labels, finite):
    """某测试项「判红 **且** 读数有限」的芯片数（分子与分母同一个有限框）。

    ``fail_cells`` 的键是 df 的 index **标签**（``_scan_limit_cells`` 用
    ``df.index[mask]`` 建），而 ``finite`` 是**位置**数组：解析/去重后的帧 index
    有缺口甚至乱序，把标签当行号用会静默数到别的芯片（lessons 2026-11-28）。
    ``Index.isin`` 返回与 ``index`` 同序的位置掩码，重复标签一律算命中 —— 与本模块
    ``first_fail.at[idx]`` 的标签语义一致；帧里没有的标签（缓存带来的失败格来自另一
    份帧）不命中，与 ``_test_item_fail_context`` 里 ``idx not in first_fail.index``
    的跳过同语义。只有确实判红的参数才会进这里，无 Fail 的列零额外开销。
    """
    if not labels:
        return 0
    return int(np.count_nonzero(index.isin(labels) & finite))


def calculate_test_item_census(df, metadata, fail_indices=None, fail_cells=None,
                               include_total_fail=False):
    """每个测试项的 ``valid_count`` / ``only_item_fail_count`` 普查。

    ``valid_count`` = 到达该测试项且当前值有限的μ数（口径：到达 = 前面的
    测试项都没红，且该行不是仅 Bin!=1）；``only_item_fail_count`` = 该行
    失败格集合恰为本项的个数（当前值必须有限，±inf / NaN 不算）。

    ``include_total_fail=True`` 时每项额外带 ``total_fail_count``（该测试项
    失败的芯片数，**含同时在其他项失败**，即旧仪表板 Fail 列口径）与
    ``total_fail_percentage``（分母 = 该参数读数有限的芯片数，与 valid 的
    「到达」口径不同：更早失败但本项有读数的芯片也进分母）。

    **分子与分母同框**（评审 S5）：非有限读数既不进分子也不进分母 —— inf 越限
    在红格里是真的红（``_scan_limit_cells`` 的判据），但一个有限读数都没有时
    比率无定义，此时 ``total_fail_percentage`` 为 **None** 而不是 0.0（旧写法把
    inf 数进分子、又把它挡在分母外，整列 inf 的参数会报「Fail 3 (0.00%)」）。
    None 蕴含 ``total_fail_count`` 与 ``only_item_fail_count`` 都是 0，所以
    消费方（``apps/dashboard/services.py`` 的「only 与 total 皆 0 则跳过」、
    ``browse_views`` 只取 ``total_fail_count``）不会把 None 漏进数值字段；
    该不变量由 ``test/backend/test_fail_census.py`` 钉住。
    """
    (params, _pos, first_fail, only_fail, reached_base, _no_fail,
     fail_sets) = _test_item_fail_context(
        df, metadata, fail_indices, fail_cells)
    ff = first_fail.to_numpy(dtype='int64')
    rb = reached_base.to_numpy(dtype=bool)
    of = only_fail.to_numpy(dtype=object)
    # 按参数倒排「判红的 index 标签」，与 totals 不同：留标签才能在该参数的
    # finite 掩码上做与运算（同一帧、同一形状），而不是先数完再套到别的框上。
    fail_labels = {}
    if include_total_fail:
        for idx, cols in fail_sets.items():
            for param in cols:
                fail_labels.setdefault(param, []).append(idx)
    census = {}
    for i, param in enumerate(params):
        finite = _finite_array(df, param)
        reached = rb & (ff >= i)
        counts = {
            'valid_count': int(np.count_nonzero(reached & finite)),
            'only_item_fail_count': int(np.count_nonzero((of == param) & finite)),
        }
        if include_total_fail:
            finite_count = int(np.count_nonzero(finite))
            total = _finite_fail_count(df.index, fail_labels.get(param), finite)
            counts['total_fail_count'] = total
            counts['total_fail_percentage'] = (
                round(total / finite_count * 100, 6) if finite_count else None)
        census[param] = counts
    return census


def build_only_item_fail_masks(df, metadata, params, fail_indices=None,
                               fail_cells=None):
    """一次构建失败上下文，返回多个参数的资格掩码 ``{param: Series}``。

    到达 ``param`` 且该行只红这一项（或全绿）的掩码；排除「前面已有测试项红」
    的行、仅 Bin!=1 的行、以及本项值非有限的失效行。多参数请求（直方图一次带
    几个 params）走这里，失败上下文只扫一遍全帧。
    """
    _params, pos, first_fail, only_fail, reached_base, no_fail, _fail_sets = \
        _test_item_fail_context(df, metadata, fail_indices, fail_cells)
    masks = {}
    for param in params:
        if param not in pos:
            masks[param] = false_mask(df.index)
            continue
        i = pos[param]
        finite = _finite_mask(df, param)
        reached = reached_base & (first_fail >= i)
        valid = reached & finite
        only = (only_fail == param) & finite
        masks[param] = valid & (no_fail | only)
    return masks


def build_only_item_fail_mask(df, metadata, param, fail_indices=None, fail_cells=None):
    """到达 ``param`` 且该行只红这一项（或全绿）的掩码。

    单参数兼容壳，语义全在 :func:`build_only_item_fail_masks`（多参数共用一次
    失败上下文，避免逐参数重建）。
    """
    return build_only_item_fail_masks(
        df, metadata, [param], fail_indices, fail_cells)[param]
