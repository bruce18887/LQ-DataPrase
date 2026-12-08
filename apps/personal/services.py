"""个人中心服务层：文件活动留痕（spec 2026-12-08 §3）。

贯穿本文件的一条纪律：**记账绝不阻断业务**。对外入口自己吞掉异常
（``IntegrityError`` 是并发撞唯一键的正常结果，其余一律 warning + exc_info），
调用方拿不到异常，最坏情况只是少一条活动行。

去重键 = ``(user, day, action, subject_type, subject_key)``（模型的唯一约束）：
同一天对同一目标做同一类动作用一行表达；``subject_name`` 变了只更新那一列，
同一只文件当天改过显示名不该多出一条历史。
"""

import logging

from django.db import IntegrityError, transaction
from django.utils import timezone

from .models import FileActivity

logger = logging.getLogger(__name__)

# DRF `view.action` → 活动码（spec §3 的映射表）。表里只放**真实存在**的 action：
# 其余一切（历史上冒出过的 `low_cpk` 一类叫法、前端拼错、将来新加的端点）都按
# `DEFAULT_VIEW_ACTION` 记 —— 宁可归到「单文件分析」也不要丢历史。
ACTION_BY_VIEW_ACTION = {
    # 单文件分析
    'histogram': 'analysis',
    'qqplot': 'analysis',
    'boxplot': 'analysis',
    'serial_distribution': 'analysis',
    'site_stats': 'analysis',
    'param_trend': 'analysis',
    'multi_lot': 'analysis',
    'cpk': 'analysis',
    'uph': 'analysis',
    'detect_fail': 'analysis',
    'bin_stats': 'analysis',
    'bin_trend': 'analysis',
    'correlation_matrix': 'analysis',
    # 晶圆图
    'wafer_map': 'wafer',
    'wafer_map_multi': 'wafer',
    'zonal_yield': 'wafer',
    # SPC
    'spc_capability': 'spc',
    'spc_imr': 'spc',
    # 文件相关性对比（`correlation` 那个 action 是单文件相关矩阵，留在 analysis）
    'file_correlation': 'correlation',
    'file_correlation_serials': 'correlation',
    'file_correlation_export': 'correlation',
}
DEFAULT_VIEW_ACTION = 'analysis'

# 截断上限直接取列宽：改模型时这里跟着走，不存在两份数字漂移。
SUBJECT_KEY_MAX = FileActivity._meta.get_field('subject_key').max_length
SUBJECT_NAME_MAX = FileActivity._meta.get_field('subject_name').max_length


def activity_for_view_action(action):
    """``view.action`` → 活动码；未知 / 空值一律回退 ``analysis``（spec §3）。"""
    return ACTION_BY_VIEW_ACTION.get(action, DEFAULT_VIEW_ACTION)


def record_activity(user, action, *, subject_type, subject_key, subject_name,
                    datafile=None):
    """best-effort 写一条活动（绝不外抛）。

    ``subject_key`` / ``subject_name`` 按列宽截断后再写：权重画图的文件名可达
    255 字符，注入拼接后的 key 会超 128 —— 不截断就是写入直接失败、活动静默丢失。
    """
    if user is None or getattr(user, 'pk', None) is None:
        return
    try:
        key = str(subject_key)[:SUBJECT_KEY_MAX]
        name = str(subject_name)[:SUBJECT_NAME_MAX]
        # 显式 atomic：并发撞键时 get_or_create 的 IntegrityError 在测试的
        # 外层事务里被吞掉会让后续语句报「事务已损坏」，savepoint 把伤害收在段内。
        with transaction.atomic():
            row, created = FileActivity.objects.get_or_create(
                user=user,
                day=timezone.localdate(),
                action=action,
                subject_type=subject_type,
                subject_key=key,
                defaults={'subject_name': name, 'datafile': datafile},
            )
            if not created and row.subject_name != name:
                row.subject_name = name
                row.save(update_fields=['subject_name'])
    except IntegrityError:
        # 并发下两边同时 get_or_create：唯一键由 DB 兜底，后到的那条丢掉即可，
        # 已有行本来就是它对的那一条。
        pass
    except Exception:
        logger.warning(
            'record_activity 失败（action=%s, subject_type=%s, subject_key=%s）',
            action, subject_type, subject_key, exc_info=True)


def _request_view(request):
    """取 DRF 的 ``view``（``parser_context`` 是 initialize_request 建的 dict）。"""
    context = getattr(request, 'parser_context', None)
    if not isinstance(context, dict):
        return None
    return context.get('view')


def record_request_activity(request, datafile):
    """按当前请求的 ``view.action`` 记一条文件活动（绝不外抛）。

    取不到 ``view.action`` 时直接返回：活动码的语义就是 action 名，裸调用 loader
    （内部复用、缓存预热、直调 helper 的测试）没有「用户点了哪个页签」这回事，
    既不记，也**不给 loader 添 SQL** —— 那两条查询预算是被
    ``test/backend/test_analysis_load_db_count.py`` 逐条钉住的契约。
    """
    try:
        user = getattr(request, 'user', None)
        if user is None or not getattr(user, 'is_authenticated', False):
            return
        if datafile is None or getattr(datafile, 'pk', None) is None:
            return
        action = getattr(_request_view(request), 'action', None)
        if not isinstance(action, str) or not action:
            # 这条早退是查询预算契约的守卫：test/backend/test_analysis_load_db_count.py
            # 逐条钉死两条 loader 的语句数（缓存命中只准 1 条 SELECT），没有 action
            # 仍然记账会让那批用例整体转红。
            return
        record_activity(
            user, activity_for_view_action(action),
            subject_type='file',
            subject_key=str(datafile.pk),
            subject_name=datafile.filename,
            datafile=datafile,
        )
    except Exception:
        logger.warning('record_request_activity 失败', exc_info=True)
