"""
Helper utilities and constants for statistical analysis.

Provides column lookup functions, data accessors, and basic numeric helpers
used across the statistics sub-modules.
"""
from typing import Optional, Dict, List, Tuple
import re
import numpy as np
import pandas as pd

from apps.common.constants import NON_NUMERIC_KEYWORDS

# 机台 Bin 列名的唯一来源：解析、统计、导出、看板都查这张表。曾经 parser 各写一份
# 字面量（共 6 份），跨模块契约多份必漂——由 test/backend/test_bin_column_single_source.py
# 扫描 parsers/ 并交叉核对 SYSTEM_COLUMNS 钉住。
BIN_COLUMN_MAPPING = {
    'CTA8290D': 'SW_Bin',
    'CTA8280F': 'SW_Bin',
    'ETS88': 'Bin',
    'STS8200': 'SOFT_BIN',
}


def get_bin_column_name(format_type: str) -> str:
    return BIN_COLUMN_MAPPING.get(format_type, 'SW_Bin')


def find_column_by_pattern(df: pd.DataFrame, patterns: List[str]) -> Optional[str]:
    for col in df.columns:
        col_lower = col.lower()
        for pattern in patterns:
            if pattern in col_lower:
                return col
    return None


def get_site_column(df: pd.DataFrame) -> Optional[str]:
    return find_column_by_pattern(df, ['site'])


def _dut_column_match(cl: str) -> bool:
    """Dut_No 分词精确匹配；排除 Dut_Pass / Dut_Fail 等布尔列。"""
    words = set(re.split(r'[^a-z0-9]+', cl))
    return 'dut' in words and 'no' in words and not (words & {'pass', 'fail'})


# 序列列候选优先级（集中式：serial_distribution / wafer_map / file_correlation /
# 参数列表排除等所有消费者共用，禁止在各处复制回退逻辑）。
# 匹配语义：serial 子串（Serial_No / Serial #）；dut 分词精确匹配（Dut_No）；
# part+id 双子串（PART_ID，STS8200 回退）。
SERIAL_COLUMN_PRIORITY = (
    ('serial', lambda cl: 'serial' in cl),
    ('dut', _dut_column_match),
    ('part_id', lambda cl: 'part' in cl and 'id' in cl),
)


def get_serial_candidates(df: pd.DataFrame) -> List[str]:
    """按优先级返回所有可作 serial 的列名（保序、去重）。

    先按模式优先级分组，组内按列序排列——即使 Dut_No 列序在 Serial_No
    之前，Serial_No 仍优先。调用方可用第一个（自动）或让用户显式选择其一。
    """
    seen = set()
    result = []
    for _name, match in SERIAL_COLUMN_PRIORITY:
        for col in df.columns:
            if col in seen:
                continue
            if match(str(col).lower()):
                seen.add(col)
                result.append(col)
    return result


def get_serial_column(df: pd.DataFrame,
                      preferred: Optional[str] = None) -> Optional[str]:
    """返回 serial 列：显式 ``preferred`` 优先，否则按优先级取第一个候选。"""
    if preferred and preferred in df.columns:
        return preferred
    candidates = get_serial_candidates(df)
    return candidates[0] if candidates else None


def get_coord_columns(df: pd.DataFrame) -> Tuple[Optional[str], Optional[str]]:
    x_col = None
    y_col = None
    for col in df.columns:
        col_lower = col.lower()
        if 'x' in col_lower and 'coord' in col_lower:
            x_col = col
        elif 'y' in col_lower and 'coord' in col_lower:
            y_col = col
    return x_col, y_col


def _dedupe_info(rows_before, rows_after, duplicate_coords) -> Dict:
    return {
        'applied': rows_after < rows_before,
        'rows_before': int(rows_before),
        'rows_after': int(rows_after),
        'removed': int(rows_before - rows_after),
        'duplicate_coords': int(duplicate_coords),
    }


# 坐标多样性守卫（2026-11-27 裁决）：非 CP 文件常带恒定占位坐标——实测 Gage
# ``gage_m_S1.csv`` 100 行/1 坐标、CTA8280F 10000 行/1 坐标、CTA8290D 2525 行/1
# 坐标。把它们当重测去重会塌成 1 die（良率失真、相关性/仪表板样本被毁）。
# 真实 CP 样例（17159 行 / 15103 坐标 ≈ 88%）远远过线，不会受影响。
MIN_UNIQUE_COORDS = 2
MIN_UNIQUE_RATIO = 0.2
# 例外：多文件合并共用同一坐标网格时占比被文件数除小 ⇒ ``wafer_map_multi`` 的合并
# 分支传 ``min_unique_ratio=0.0`` 绕过比例闸（「至少 2 个唯一坐标」仍兜底）。


def coordinate_axes(df: pd.DataFrame, x_col: str,
                    y_col: str) -> Tuple[np.ndarray, np.ndarray]:
    """晶圆两轴的一维 float 数组（非数值→NaN），行序与 ``df`` 严格对齐。

    取列口径与 :func:`finite_coordinate_mask` 同源（都走 :func:`ensure_numeric`），
    已经拿过轴的调用方不必再转一遍；需要的是**掩码**而不是轴时直接调谓词本身。
    """
    return (ensure_numeric(df, x_col).to_numpy(),
            ensure_numeric(df, y_col).to_numpy())


def finite_values(values) -> np.ndarray:
    """一列数值的有限性判据：**NaN 与 ±inf 都不算有效读数**。

    全仓唯一实现：坐标谓词 :func:`coordinate_finiteness` 与
    ``limits._finite_array``（Fail 普查/红格）都委派到这里。
    输入须是已经数值化的一维数组/Series（``ensure_numeric`` 或
    ``to_numpy(dtype=float)``）；``np.isfinite`` 对 object 数组会抛错，
    这正是「先数值化、再判有限」的原因（lessons R4①）。
    """
    return np.isfinite(values)


def coordinate_finiteness(xs: np.ndarray, ys: np.ndarray) -> np.ndarray:
    """两轴都有限才算一个真实 die 位置（NaN 与 ±inf 都不算）。"""
    return finite_values(xs) & finite_values(ys)


def finite_coordinate_mask(df: pd.DataFrame, x_col: Optional[str],
                           y_col: Optional[str]) -> np.ndarray:
    """坐标「是不是一个真实 die 位置」的唯一判据：两轴都必须**有限**。

    返回与 ``df`` 行序对齐的**位置化** numpy bool 数组（不是带标签的 Series）：
    消费点全部按位置切片（``df.iloc[np.flatnonzero(mask)]``、``coords = frame[valid]``），
    而去重/过滤后的 ``df.index`` 有缺口、甚至非唯一，按标签取值会静默错位
    （lessons 2026-11-28）。需要标签时自己走 ``df.index[i]``。

    与 ``notna()`` 的区别就是 ANALYSIS-1 修的洞：``inf`` 通过 ``notna()`` 却
    不是坐标——它会进 ``min``/``max`` 把晶圆外接圆推成 ±inf（``clean_data``
    再把整块几何清成 null，圆环静默消失），还会被 :func:`dedupe_by_coordinate`
    当成合法重测网格折叠掉。去重、晶圆图、分区良率三处共用本谓词。

    ``.astype(float)``（在 :func:`ensure_numeric` 里）与 :func:`filter_finite`
    同理不可省：``pd.to_numeric`` **不会**把 bool dtype 转成数值（实测真实
    CTA8290D 的 ``Dut_Pass`` 进去仍是 bool），可空整型（``UInt8`` + ``pd.NA``）
    也要靠它摊平成 NaN；字符串列经 ``errors='coerce'`` 变 NaN 后自然被滤掉，
    而不是像老的逐行 ``abs(x) < float('inf')`` 那样在 str 元素上抛 ``TypeError``。
    重名列走 :func:`get_1d_from` 的「取首列」语义，与其余取列点一致。
    """
    return coordinate_finiteness(*coordinate_axes(df, x_col, y_col))


def dedupe_by_coordinate(df: pd.DataFrame, x_col: Optional[str] = None,
                         y_col: Optional[str] = None,
                         min_unique_ratio: float = MIN_UNIQUE_RATIO,
                         ) -> Tuple[pd.DataFrame, Dict]:
    """同一 (x, y) 只保留行序最后一条，返回 ``(df, info)``。

    只在 CP 重测场景生效：测试机把重测记录追加在文件尾部，所以「最新」
    = 行序最后一条（``keep='last'``）。坐标缺失/非数值/**非有限**（±inf）的行
    不参与去重、原样保留——判据是 :func:`finite_coordinate_mask`；结果按原始
    index 排序保证顺序稳定；入参 df 不被修改。

    先去经过坐标多样性守卫：唯一坐标数 < ``MIN_UNIQUE_COORDS`` 或
    ``unique_coords / valid_rows < min_unique_ratio`` 时视为占位坐标
    （非 CP 文件的恒定 X/Y），整表 no-op 返回同一 df 对象。比例闸默认
    ``MIN_UNIQUE_RATIO``；**多文件合并**（N 片共用同一网格 ⇒ 占比被文件数除小）
    传 ``0.0`` 绕过它，否则真实复测会整表 no-op —— 「至少 2 个唯一坐标」那条
    兜底仍然生效，真正的恒定占位坐标依旧不去重。

    ``duplicate_coords`` 数的是「有 >1 条有效记录的不同坐标」，同一坐标
    测了 3 次以上时与 ``removed``（记录数之差）不相等。
    """
    if not x_col or not y_col:
        auto_x, auto_y = get_coord_columns(df)
        x_col = x_col or auto_x
        y_col = y_col or auto_y
    rows_before = int(len(df))
    if not x_col or not y_col:
        return df, _dedupe_info(rows_before, rows_before, 0)

    # 有效坐标 = 两轴都有限，而不是 merely notna（ANALYSIS-1/S6）：inf 一列过去
    # 会被当成合法重测网格折叠。谓词与晶圆图/分区共用 finite_coordinate_mask。
    xs, ys = coordinate_axes(df, x_col, y_col)
    valid = coordinate_finiteness(xs, ys)
    # 坐标按位置（而非 index 标签）重建，index 非唯一/非单调时也不会错位
    coords = pd.DataFrame({'x': xs, 'y': ys})[valid]
    kept_pos = coords.drop_duplicates(['x', 'y'], keep='last').index
    valid_rows = int(valid.sum())
    unique_coords = int(len(kept_pos))
    removed = valid_rows - unique_coords
    if removed == 0:
        return df, _dedupe_info(rows_before, rows_before, 0)
    # removed > 0 蕴含 valid_rows >= 2，除法安全；退化网格（占位坐标）no-op
    if (unique_coords < MIN_UNIQUE_COORDS
            or unique_coords / valid_rows < min_unique_ratio):
        return df, _dedupe_info(rows_before, rows_before, 0)

    duplicate_coords = int((coords.groupby(['x', 'y'], sort=False).size() > 1).sum())
    keep_mask = np.zeros(rows_before, dtype=bool)
    keep_mask[kept_pos.to_numpy()] = True
    keep_mask |= ~valid
    deduped = df.iloc[keep_mask].sort_index()
    return deduped, _dedupe_info(rows_before, rows_before - removed,
                                 duplicate_coords)


def get_bin_column(df: pd.DataFrame, metadata: Dict) -> Optional[str]:
    """Return the Bin column name based on metadata format type, if it exists in df."""
    format_type = metadata.get('format', '')
    target_col = get_bin_column_name(format_type)
    if target_col and target_col in df.columns:
        return target_col
    return None


def get_1d_from(df: pd.DataFrame, col: str) -> pd.Series:
    s = df[col]
    if isinstance(s, pd.DataFrame):
        s = s.iloc[:, 0]
    return s


def _dense_x_grid(x_min: float, x_max: float, n_points: int,
                  center: float, spread: float) -> np.ndarray:
    """等距网格；分布宽度远小于网格间距时在 ``[center±6*spread]`` 加密。

    窄分布（σ 或数据范围 << bin 宽度）下，等距采样点会全部落在数据密集
    区之外，曲线取整后整条消失（此前前端用 ``std < binGap`` 补 ±6σ 点，
    #17 后端化后此逻辑下沉到这里，屏幕/导出统一）。返回排序去重网格。
    """
    x = np.linspace(x_min, x_max, n_points)
    step = (x_max - x_min) / (n_points - 1)
    if spread < step:
        extra = np.linspace(center - 6 * spread, center + 6 * spread, 60)
        x = np.union1d(x, extra)
    return x


def normal_pdf_curve(mean: float, std: float, x_min: float, x_max: float,
                     n_points: int = 200) -> Optional[List[List[float]]]:
    """正态 PDF 曲线采样，与 ``kde_curve`` 同格式 ``[[x, y], ...]``。

    公式单一来源：前端 ECharts 与导出 matplotlib 都消费本函数的结果
    （此前三处各自实现高斯公式，改一处漏一处必然分叉）。
    ``std <= 0``（退化数据）返回 None，调用方静默跳过曲线。
    """
    if std <= 0:
        return None
    x = _dense_x_grid(x_min, x_max, n_points, mean, std)
    scale = 1.0 / (std * np.sqrt(2.0 * np.pi))
    y = scale * np.exp(-0.5 * ((x - mean) / std) ** 2)
    return [[round(float(xi), 6), round(float(yi), 6)] for xi, yi in zip(x, y)]


def filter_finite(series: pd.Series) -> pd.Series:
    """移除 NaN 与 ±inf（向量化），并强制 float dtype。

    等价于 ``pd.to_numeric(errors='coerce').astype(float).dropna()`` 后再滤 inf，
    一步完成；替代历史 ``series.apply(lambda x: abs(x) < float('inf'))`` 逐行模式
    （依赖 NaN 比较语义且慢）。返回 Series（索引为原索引子集）。

    ``.astype(float)`` 是不可省的一步：``pd.to_numeric`` **不会**把 bool 列转成
    数值 dtype（实测真实 CTA8290D 文件的 ``Dut_Pass`` 进去仍是 bool），而 bool
    Series 上做减法（``.quantile()`` 内部）在 numpy 2.x 抛
    ``TypeError: numpy boolean subtract, the '-' operator, is not supported``。
    同理 ``abs(series)`` 在 pandas 3.0 的 str 列（实测 ``Start_T``）上抛
    ``TypeError: bad operand type for abs(): 'str'``——一个非数值列就能把整个
    请求打断，而正确行为是 coerce 成 NaN 后自然被滤掉。
    统一走本函数即同时消除这两类崩溃（与 ``computations.compute_boxplot_stats``
    已修好的写法同源）。
    """
    clean = pd.to_numeric(series, errors='coerce').astype(float)
    return clean[np.isfinite(clean.values)]


def site_sort_key(site_name):
    """站点名排序：纯数字站点排前面（按数值），非数字按字符串。"""
    try:
        return (0, float(site_name), '')
    except (ValueError, TypeError):
        return (1, 0, str(site_name))


def ensure_numeric(df: pd.DataFrame, col: str) -> pd.Series:
    """取列并强制为 float（无法转换的值→NaN）。

    ``.astype(float)`` 的理由同 ``filter_finite``：``pd.to_numeric`` 不改 bool
    dtype，而下游的 ``.quantile()`` / ``.std()`` / 算术在 bool 上会抛
    numpy boolean subtract。保留 NaN（不 dropna），由调用方决定语义。
    """
    return pd.to_numeric(get_1d_from(df, col), errors='coerce').astype(float)


def false_mask(index) -> pd.Series:
    """与 ``index`` 等长、全 False 的掩码（索引逐元素保留）—— 全 False 掩码的唯一构造点。

    函数体刻意保留列表写法而不用 ``pd.Series(False, index=index, dtype=bool)``：它是四处
    内联字面量的逐字替代品，**空索引**上前者沿用其 object dtype（非空为 bool），换写法会
    静默改变空掩码的 dtype（判据 ``test/backend/test_false_mask_single_source.py``）。
    传 ``index`` 而不是 Series：调用点既有 ``df.index`` 也有 ``data_series.index``。
    """
    return pd.Series([False] * len(index), index=index)


def safe_gap(min_val: float, max_val: float) -> float:
    gap = (max_val - min_val) / 20
    return max(gap, 1e-9)
