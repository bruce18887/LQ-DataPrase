"""登录失败分支的写侧兜底（AUTH-2c）。

只装本次改动自己带进来的东西：`views.py` 当时 542/600，复审结论是「先切分再往里加」，
所以两条 `except User.NotUpdated` 需要的「出声 + 记审计」落在这里，`views.py` 只留响应
信封。刻意**不**从 `apps.accounts.views` 反向 import（`LOGIN_ERROR_CODES` / `_error` 在
那边，而成环的导入错误发生在收集测试之前，红起来完全没有线索）—— 本模块不认识 HTTP。
"""
import logging

from . import audit

logger = logging.getLogger(__name__)


def note_counter_write_lost(request, username):
    """失败计数那次窄写命中 0 行（行在本次请求中途被删）⇒ 出声 + 留一笔取证审计。

    `save(update_fields=…)` 在 UPDATE 没匹配到行时抛 `Model.NotUpdated`（Django 6.0.9
    `db/models/base.py` 的 update_fields 分支，引符号名不引行号）：管理员那发
    `DELETE /auth/users/<id>/` 落在视图 `filter(...).first()` 与失败分支写之间就会撞上，
    中间正夹着 ~0.3 s 的 pbkdf2（同 AUTH-5 那一族同一扇窗）。计数写天生 best-effort ——
    没有行就没有可加的东西，不接住就是 500，且这条路**未认证也能触发**。老的裸
    `save()` 在这条竞态下更糟：整行写会走 INSERT 分支，把刚删掉的账号按陈旧快照复活
    回库里。
    审计交 `target_username=` 而不是 `target=`：陈旧实例揣着一个已消失的 pk 当 FK，
    本仓 SQLite 的 `foreign_keys=1` 会让那笔 INSERT 抛（见 `apps/accounts/audit.py` 的
    `_live`），口径与 unknown_user 那一支一致 —— 行没了，快照列就是全部线索。
    """
    logger.warning(
        '登录失败计数落空：用户 %r 在本次请求中途已不存在，无行可加（按 401 收口）。',
        username,
    )
    audit.record(request, 'login_failure', target_username=username,
                 detail={'reason': 'bad_password'})
