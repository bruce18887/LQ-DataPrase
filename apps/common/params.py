"""Shared request parameter extraction helpers.

Replaces the repeated ``request.data.get('x') or request.query_params.get('x')``
pattern and the private ``_getlist`` / ``_to_float`` helpers in analysis/views.py.
"""
import math

#: 主键可进查询的上界。``DataFile.id`` 是 ``BigAutoField``，SQLite/PostgreSQL 的
#: INTEGER 都是 64 位有符号 ⇒ 超出的整数不是「查不到的 id」而是「根本不该进查询的
#: id」：``DataFile.objects.filter(pk__in=[10 ** 1000])`` 会把**整条** SELECT 打成
#: ``OverflowError``（本机 2026-11-30 实测，多片导出因此 500），而不是安静地返回空集。
#: 同一条线在 ``apps/datafiles/lookup.py`` 里由 ``run_validators`` 把守。
_MAX_DB_PK = 2 ** 63 - 1


def get_param(request, key, default=None):
    """Get a parameter from request.data with request.query_params fallback.

    Works with both JSON body and form-data (QueryDict).
    """
    val = request.data.get(key)
    if val not in (None, ''):
        return val
    return request.query_params.get(key, default)


def parse_positive_int(value):
    """严格正整数解析 —— 形状不明确者一律返回 ``None``（不截断、不真值化、不抛）。

    三条都不许「顺手能算就算」（ANALYSIS-5/S8、S9，2026-11-30）：

    * ``bool`` 排第一拒：``isinstance(True, int)`` 且 ``hash(True) == hash(1)``，
      放行等于把 ``True`` 当主键 1 去查 —— 而「主键 1 恰好不存在」会以 404 把这条
      静默掩盖掉（lessons 2026-11-15 记的是同一形状的坑，判据要钉闸门本身）。
    * 浮点只在**无损**时收：``2.0`` → 2 可以，``1.9`` → 1 是静默截断（旧写法会把
      用户指的 A 文件换成 B 文件）；``inf`` / ``nan`` 拒 —— ``int(inf)`` 抛
      ``OverflowError``，而调用方只接 ``TypeError``/``ValueError``，于是 500。
    * 超出主键范围者拒：``10 ** 1000`` 是合法 int，但会让 ``pk__in`` 整条查询溢出。
      计划 Step-3 的参考实现只判 ``value > 0``，这一格会**原样放行**，与它自己
      Step-1 要求的「``10**1000`` → 400」矛盾；上界在这里补上。
    * 字符串必须**纯数字**：``int('1_000')`` == 1000 而 ``'1_000'.isdigit()`` 是
      False，``int('1e3')`` 抛 ValueError —— 两者都挡在门外。``try/except`` 仍然
      是承重的：``'²'.isdigit()`` 为真而 ``int('²')`` 抛 ValueError。
    """
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value if 0 < value <= _MAX_DB_PK else None
    if isinstance(value, float):
        if not math.isfinite(value) or not value.is_integer():
            return None
        return int(value) if 0 < value <= _MAX_DB_PK else None
    if isinstance(value, str):
        text = value.strip()
        if not text.isdigit():
            return None
        try:
            parsed = int(text)
        except ValueError:
            return None
        return parsed if 0 < parsed <= _MAX_DB_PK else None
    return None


def get_param_float(request, key, default=None):
    """Get a float parameter from request.data or request.query_params.

    Returns *default* for blank/invalid/non-finite/bool input.
    """
    val = get_param(request, key)
    if val in (None, ''):
        return default
    # bool 不是数值参数：``isinstance(True, int)`` ⇒ 旧写法把 True 折成 1.0 当 IQR
    # 敏感度 / 自定义限用（ANALYSIS-5/S8）。判在 ``float()`` **之前**，否则
    # ``float(True) == 1.0`` 完全合法、后面没有任何一道防线看得出来。
    if isinstance(val, bool):
        return default
    try:
        val = float(val)
    except (TypeError, ValueError, OverflowError):
        # OverflowError: ``float(10 ** 1000)`` 直接抛，旧写法让它穿出成 500
        return default
    # JSON body 允许字面 NaN / Infinity（Python json.loads 默认接受）：NaN 会穿过上层的
    # `is not None` 检查直达计算层（safe_gap 的 max 语义遇 NaN 返回 NaN，
    # bin 网格全 NaN / 直方图计数全是垃圾），inf 则会一路穿到 JSON 序列化
    # （``Out of range float values are not JSON compliant`` → 500）。
    # 用 isfinite 而不是 isnan，一次把 ±Inf 一起拒收（2026-09-05 审查 L4 / ANALYSIS-5 S8）
    if not math.isfinite(val):
        return default
    return val


def get_param_list(request, key):
    """Get a list parameter from request.data or request.query_params.

    Tolerant to both dict/JSON body and QueryDict/form-data.
    Always returns a list (possibly empty).
    """
    if hasattr(request.data, 'getlist'):
        val = request.data.getlist(key)
    else:
        val = request.data.get(key)
    if val:
        return val if isinstance(val, list) else [val]
    return request.query_params.getlist(key)
