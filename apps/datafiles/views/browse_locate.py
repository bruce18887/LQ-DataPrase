"""首包序列定位的纯函数（pandas-only，不 import Django）。

口径：数值/字符串分流比较、命中取首个 0-based 位置、缺列返回 None 而非抛错。
site 为可选第二键（2026-11-30）：同一 serial 跨多 Site 时按 (serial, site) 精确定位。
"""

import pandas as pd


def _find_site_column(df):
    for col in df.columns:
        if 'site' in str(col).lower():
            return col
    return None


def _match_column(column, wanted):
    if pd.api.types.is_numeric_dtype(column):
        target = pd.to_numeric(pd.Series([wanted]), errors='coerce').iloc[0]
        return pd.to_numeric(column, errors='coerce') == target
    return column.astype(str) == str(wanted)


def resolve_locate_index(df, locate_serial, locate_col, serial_column,
                         locate_site=None, locate_site_col=None):
    """返回 ``(index, 实际使用的列)`` 或 ``(None, '')``；只读 ``df``，不抛列缺失。

    * ``locate_serial`` 为 ``None``/空串视为未提供；
    * 显式 ``locate_col`` 在帧上存在则用，否则回退 ``serial_column``——回退后
      仍做 membership 校验，两者都不在帧上 → ``(None, '')``（定位是增强，缺列不该 500）；
    * ``locate_site`` 非空时追加 (serial, site) 双键；缺 Site 列或双键无命中
      → ``(None, col_name)``——点级定位要求精确，不回退成「首个同 serial 行」；
    * 数值列按 ``pd.to_numeric`` 比较（不可解析者为 NaN、不参与匹配），
      其余列按字符串比较；
    * 命中取**首个** 0-based 位置；未命中 index 为 ``None``（列名照旧返回）。
    """
    if locate_serial is None or locate_serial == '':
        return None, ''
    col_name = locate_col if locate_col and locate_col in df.columns else (serial_column or '')
    if not col_name or col_name not in df.columns:
        return None, ''
    hit = _match_column(df[col_name], locate_serial)
    if locate_site not in (None, ''):
        site_col = (locate_site_col if locate_site_col and locate_site_col in df.columns
                    else _find_site_column(df))
        if not site_col:
            return None, col_name
        hit = hit & _match_column(df[site_col], locate_site)
    positions = hit.to_numpy().nonzero()[0]
    return (int(positions[0]), col_name) if len(positions) else (None, col_name)
