"""Custom DRF exception handler — 统一后端错误 JSON 格式。

所有错误响应归一化为:

    {"code": "machine_code", "message": "中文可读消息", "detail": <原始 detail>}

* ``message``  给前端 toast 直接展示（中文）。
* ``code``     稳定的机器码，前端可按分支处理。
* ``detail``   保留 DRF 原始错误结构（向后兼容既有前端代码）。

未捕获的异常（之前返回 Django HTML 错误页，前端无法解析）统一转为
JSON 500，保证 SPA 总能读到响应体。
"""
import logging

from django.conf import settings
from django.http import Http404
from rest_framework.exceptions import (
    APIException,
    AuthenticationFailed,
    MethodNotAllowed,
    NotAuthenticated,
    NotFound,
    ParseError,
    PermissionDenied,
    Throttled,
    ValidationError,
)
from rest_framework.response import Response
from rest_framework.views import exception_handler

logger = logging.getLogger(__name__)

_INTERNAL_ERROR = '服务器内部错误'


class UnsafeUsernameError(APIException):
    """账号名不能当数据目录名用；400 而不是 500（不是服务器坏了）。"""
    status_code = 400
    default_detail = '账号名无法用作数据目录名'
    default_code = 'unsafe_username'


class ServerBusy(APIException):
    """重活准入拒绝；503 而不是 500 —— 此刻拒绝是为了别把整机拖慢，不是坏了。

    `reason` 区分瓶颈：``'queue'`` 是并发数占满（等超时），``'memory'`` 是内存过 hard 水位
    （淘汰后仍不达标）。前端与运维按它决定「稍后重试」还是「先关掉别的任务」。
    """
    status_code = 503
    default_detail = '服务器繁忙，请稍后重试'
    default_code = 'server_busy'

    def __init__(self, reason='queue', detail=None, code=None):
        self.reason = reason
        super().__init__(detail=detail if detail is not None else {'reason': reason},
                         code=code)


class PasswordChangeRequired(APIException):
    """强制改密门（spec 2026-11-28 §3.3）。403 而不是 401：token 本身合法，
    只是这个账号在改密前不许用业务端点 —— 401 会把前端推进「重新登录」分支。"""

    status_code = 403
    default_code = 'password_change_required'
    default_detail = '请先修改密码后继续使用'


class AccountExpired(APIException):
    """账号有效期已过（spec 2026-11-28 §3.3）。同 403：凭据有效但账号被停用。"""

    status_code = 403
    default_code = 'account_expired'
    default_detail = '账号已过期，请联系管理员延长有效期'


# (异常类型, code) -> 中文消息
_KNOWN_EXCEPTIONS = (
    (NotFound, 'not_found', '资源不存在'),
    (PermissionDenied, 'forbidden', '没有权限执行此操作'),
    (AuthenticationFailed, 'unauthorized', '认证失败，请重新登录'),
    (NotAuthenticated, 'unauthorized', '请先登录'),
    (ParseError, 'bad_request', '请求格式错误'),
    (Throttled, 'throttled', '请求过于频繁，请稍后再试'),
    (MethodNotAllowed, 'method_not_allowed', '请求方法不允许'),
    (UnsafeUsernameError, 'unsafe_username', '账号名无法用作数据目录名'),
    (ServerBusy, 'server_busy', '服务器繁忙，请稍后重试'),
    # 这两条必须登记：未登记时 `_extract_message` 会按状态码退化成 `forbidden`，
    # 而前端就是靠 code 区分「去强制改密页」和「清会话回登录页」。
    (PasswordChangeRequired, 'password_change_required', '请先修改密码后继续使用'),
    (AccountExpired, 'account_expired', '账号已过期，请联系管理员延长有效期'),
)


def _code_for_status(response_status):
    """按 HTTP 状态码推导机器码。"""
    return {
        400: 'bad_request',
        401: 'unauthorized',
        403: 'forbidden',
        404: 'not_found',
        405: 'method_not_allowed',
        429: 'throttled',
        500: 'internal_error',
        503: 'server_busy',
    }.get(response_status, f'http_{response_status}')


def _first_validation_message(detail):
    """从 ValidationError 的 detail 中提取第一条可读消息。

    detail 可能是字符串 / 列表 / {字段: [消息]} 字典。
    """
    if isinstance(detail, str):
        return detail
    if isinstance(detail, (list, tuple)):
        return str(detail[0]) if detail else '请求参数校验失败'
    if isinstance(detail, dict):
        for field, msgs in detail.items():
            if isinstance(msgs, str):
                return f'{field}: {msgs}'
            if isinstance(msgs, (list, tuple)) and msgs:
                return f'{field}: {msgs[0]}'
    return '请求参数校验失败'


def _extract_message(exc, response_status):
    """返回 (message, code)，优先用已知异常的中文映射。"""
    if isinstance(exc, Http404):
        return '资源不存在', 'not_found'
    if isinstance(exc, ValidationError):
        return _first_validation_message(exc.detail), 'validation_error'
    for exc_type, code, message in _KNOWN_EXCEPTIONS:
        if isinstance(exc, exc_type):
            return message, code
    if response_status >= 500:
        return _INTERNAL_ERROR, 'internal_error'
    # 其他 DRF 异常：detail 是字符串就直接透传，否则给兜底文案。
    detail = getattr(exc, 'detail', None)
    if isinstance(detail, str) and detail:
        return detail, _code_for_status(response_status)
    return '请求失败', _code_for_status(response_status)


def _safe_error_log(message, *args, **kwargs):
    """写 ERROR 日志；日志设施自身失效时保持静默——此刻已无处可写。"""
    try:
        logger.error(message, *args, **kwargs)
    except Exception:  # 环境级故障；信封优先，且此刻已无处可写
        pass


def _run_best_effort(name, action):
    """执行 MemoryError 分支的兜底动作（清缓存 / 记 OOM）。

    极端内存压力下动作自身也可能失败（例如清缓存时再次抛 MemoryError），
    因此逐个包裹：失败只留日志证据，绝不逸出 handler，且不影响后续动作
    （清缓存失败时 record_oom 仍必须入账）。
    """
    try:
        action()
    except Exception:
        _safe_error_log(
            'MemoryError handler side effect failed: %s', name, exc_info=True)


def custom_exception_handler(exc, context):
    if isinstance(exc, MemoryError):
        memory_mod = None
        clear_cache = None
        # 懒导入是为了避开配置加载期的循环；极端内存压力下导入自身也可能失败
        # （例如再次触发 MemoryError）。此时跳过副作用，503 信封仍必须返回。
        try:
            from apps.common import memory as memory_mod
            from apps.datafiles.services import clear_parse_cache as clear_cache
        except Exception:
            memory_mod = None
            clear_cache = None
            _safe_error_log(
                'MemoryError handler imports failed; '
                'returning 503 without side effects', exc_info=True)

        if clear_cache is not None:
            _run_best_effort('clear_parse_cache', clear_cache)
        if memory_mod is not None:
            _run_best_effort('record_oom', memory_mod.record_oom)
        request = (context or {}).get('request')
        path = getattr(request, 'path', '') or ''
        _safe_error_log(
            'MemoryError in %s', path or 'unknown',
            exc_info=(type(exc), exc, exc.__traceback__),
        )
        return Response(
            {
                'code': 'out_of_memory',
                'message': '服务器内存不足，请关闭其他任务后重试',
                'detail': {'path': path},
            },
            status=503,
            headers={'Retry-After': '5'},
        )

    response = exception_handler(exc, context)

    if response is None:
        # 非 APIException 的未捕获异常（ValueError/KeyError 等）：
        # 记录堆栈，转成 JSON 500，替代 Django 的 HTML 错误页。
        logger.error(
            'Unhandled exception in API view: %r', exc,
            exc_info=(type(exc), exc, exc.__traceback__),
        )
        detail = str(exc) if settings.DEBUG else None
        return Response(
            {'code': 'internal_error', 'message': _INTERNAL_ERROR, 'detail': detail},
            status=500,
        )

    message, code = _extract_message(exc, response.status_code)
    response.data = {'code': code, 'message': message, 'detail': response.data}
    if isinstance(exc, ServerBusy):
        # 503 的语义是「稍后再来」；不给 Retry-After，前端只能自己猜等多久。
        # 与 MemoryError 那条 503 取同一个值：两者都是「此刻重试没意义，过几秒再说」。
        response['Retry-After'] = '5'
    return response
