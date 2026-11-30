"""统计端点共用的参数守卫（架构评审 P1-2 / lessons R3①）。

同一类失败必须报同一个码，否则客户端只能靠解析中文 detail 分支。改造前的实测分叉：
「请求的参数**一个都不在该文件里**」这一条同一条件，``histogram`` 报
``no_valid_params``（与「参数存在但全无有效数值」**共用同一个码**，客户端分不出
「参数不存在」和「参数没数据」），``cpk`` 报 ``param_not_found``，``param_trend`` 报
``no_valid_params`` 却写着「均不在该文件中」的文案 —— 三个端点三套说法。

本模块把这一条统一到 ``param_not_found``。刻意保留的两档，不是漏改：

* 列表级「存在但都无有效数值」→ ``no_valid_params``；
* 单参数「存在但无有效数值」→ ``param_no_valid_data``。

2026-11-30（ANALYSIS-5 第二笔）本模块多了 ``guard_param``：管的是**形状**而不是**存在性**
——七个单参数端点的 ``param`` 收到非字符串时曾是 500（``unhashable type``）或穿到
「列不存在」那一档，判据见 ``test/backend/test_param_shape_guard.py``。

**已知未覆盖**：``boxplot`` 与 ``correlation_matrix`` 走
``_sanitize_numeric_params``，那个函数把「列不存在」与「非数值/全 NaN/bool」一次滤掉，
调用方拿不到区分，所以这两处仍只能报 ``no_valid_params``。要让它们也分档，得在
sanitize 之前先 `split_params` —— 那会改变 `need_at_least_2_params` 的触发面，属独立改动。
"""
from apps.common.errors import error_response
from apps.common.params import get_param
import math

ALL_MISSING_MESSAGE = '请求的参数均不在该文件中，请重新选择文件或参数'

#: 形状闸的句子（``{}`` 填参数名）。它刻意与「列不存在」那档**字面不同**：
#: 去掉闸门后 ``param=1`` 仍会从 ``param not in df.columns`` 拿到同一个 400 同一个码
#: ``param_not_found``（serial_distribution 那处连 detail 都不给），只比状态码和码就
#: 分不清是哪道防线出的判决 —— 判据因此钉这句（lessons 2026-11-15 现象① 的同一条论证）。
PARAM_SHAPE_MESSAGE = '{} 必须是字符串（列名）'
#: ``allow_numbers=True`` 档（时长类参数，如 ``manual_test_time_sec``）的句子。
#: 数值是合法形态（API 文档示例就是 8.5），但必须**有限**：query 里的
#: ``"Infinity"`` 是字符串、服务层 ``float()`` 却会得到无限时长。
NUMERIC_PARAM_SHAPE_MESSAGE = '{} 必须是字符串或有限数值'


def split_params(df, params):
    """按「是否在该文件的列里」把参数列表切成 (存在, 不存在)，保持原顺序。"""
    columns = df.columns
    valid = [p for p in params if p in columns]
    missing = [p for p in params if p not in columns]
    return valid, missing


def guard_param(request, key='param', allow_numbers=False):
    """读「单个列名」参数并做形状闸，返回 ``(value, error_or_None)``。

    本模块已有 ``split_params`` / ``guard_all_missing`` 管**多参数**列表，这一支管
    ``param`` 这种「一个列名」的参数。收口的是 ANALYSIS-2（``f887fa12``）盘出的同族分叉
    （lessons R3①）：``correlation`` 的 ``param_x``/``param_y`` 加了 ``isinstance(str)``
    闸之后，``serial_distribution`` / ``qqplot`` / ``site_stats`` / ``zonal_yield`` /
    ``param_trend`` / ``wafer_map`` / ``multi_lot`` 传列表仍是
    ``TypeError: unhashable type: 'list'`` → 500，而「可哈希但不是字符串」那几形
    （``1`` / ``1.5`` / ``True``）会穿到下一分支报 ``param_not_found``（文案是
    「参数 1 不在该文件中」）—— 同一类失败三种结果。

    判定顺序刻意是「**缺失 / 是字符串** 就放行」，而不是「非空字符串才放行」：

    * ``None``（没传）与 ``''``（传了空串）都归各端点既有的「未指定参数」语义 ——
      required 端点报 ``param_required``，optional 端点（``zonal_yield`` / ``wafer_map`` /
      ``multi_lot`` 的全局判定）继续出 200。把空串并进本闸会把这两档改掉，
      而本项只要求「非字符串 → 400」，不动既有档位。
    * 其余一切非字符串（列表 / 字典 / 整数 / 浮点 / 布尔 / 嵌套列表）都在这里拦下，
      **含真值为假的那几个**：``[]`` / ``{}`` / ``False`` 过去从 ``if not param``
      那条真值闸溜走 —— 报 ``param_required``，或在 optional 端点被当成「未提供」
      静默出一张按全局判定着色的晶圆图。「传了个不能用的东西」和「没传」不是一回事。
    * ``False`` 之类的假值也在这一格判掉：闸口的判据是**类型**，不是真值 —— 写成
      ``if not value: return value, None`` 就等于把它退回「没传」那一档（三个假值形状
      ``[]`` / ``{}`` / ``False`` 在七个端点上各有用例钉着，真值化写法会红在那 21 格）。

    码沿用既有的 ``param_not_found``（前端 ``utils/error.ts`` 已映射为「参数不存在」）：
    非字符串的 ``param`` 必然不是该文件里的列名，与「列不存在」是同一档客户端动作
    （重新选参数）。新增一个码要同时改前端映射，属独立改动。

    ``allow_numbers=True`` 是给**时长类**参数（``manual_test_time_sec``）开的档：
    它的合法形态本来就有数值（API 文档示例 ``8.5``，前端签名 ``number``），
    把 str-only 规则原样套上去会把合法值 400 掉。该档放行字符串与**有限**数值；
    容器 / bool / NaN / ±inf 仍 400，且字符串里能 ``float()`` 成非有限数的
    （``"Infinity"`` / ``"1e999"``）也 400 —— 它们形状是字符串，但服务层的
    ``float()`` 会把它变成无限时长（UPH 静默归零），是「传了个不能用的东西」。
    ``'abc'`` 这类解析失败的字符串仍放行，交服务层既有的降级告警（200）。

    调用点（2026-11-30 收口同族三处）：``serial_distribution`` 的 ``serial_col``、
    ``uph`` 的 ``test_time_col``（str-only）与 ``manual_test_time_sec``
    （allow_numbers）。判据 ``test/backend/test_param_shape_guard_cols.py``。
    """
    value = get_param(request, key)
    if value is None or isinstance(value, str):
        if allow_numbers and _parses_to_nonfinite(value):
            return value, error_response(
                'param_not_found', NUMERIC_PARAM_SHAPE_MESSAGE.format(key))
        return value, None
    if (allow_numbers and isinstance(value, (int, float))
            and not isinstance(value, bool) and math.isfinite(value)):
        return value, None
    message = (NUMERIC_PARAM_SHAPE_MESSAGE if allow_numbers
               else PARAM_SHAPE_MESSAGE)
    return value, error_response('param_not_found', message.format(key))


def _parses_to_nonfinite(value):
    """字符串「确实是个数、但不是有限数」（``Infinity`` / ``nan`` / ``1e999``）。

    列名与 ``'abc'`` 这类解析失败的字符串返回 False —— 放行，让服务层按既有
    语义处理；只有能 ``float()`` 成 ±inf/NaN 的字符串才是时长参数的形状错误。
    """
    try:
        return not math.isfinite(float(value))
    except (TypeError, ValueError, OverflowError):
        return False


def all_missing_params(params, missing):
    """列表级「一个都不在文件里」→ 400 ``param_not_found``。

    ``requested`` / ``missing`` 是前端按名读取的字段（切文件后的 stale 参数要靠它们
    提示「重新选择文件」），键名不得改。
    """
    return error_response('param_not_found', ALL_MISSING_MESSAGE,
                          requested=params, missing=missing)


def guard_all_missing(df, params):
    """有参数、但全部不在文件里 → 返回 400 响应；否则返回 ``(params, None)``。

    空列表**不在这里判**：调用方对「没传参数」的语义各不相同（有的回退到全列、
    有的报 ``params_required``），统一反而会把某条路径改坏。
    """
    valid, missing = split_params(df, params)
    if params and not valid:
        return None, all_missing_params(params, missing)
    return valid, None
