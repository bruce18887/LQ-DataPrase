"""bootstrap 启动期 fail-closed 判据的**唯一实现**（1.0 审查风险 A2 / AUTH-6）。

原本这些判据写在 ``standalone.py`` 里，而 ``_bootstrap`` 只有 ``standalone.py`` 的
``main()`` 一个调用方 ⇒ 用 ``manage.py runserver`` 起后端的那条路（现网 LAN/公网那台机器
是 ``start_backend.sh 18000 127.0.0.1`` + nginx，systemd 单元同形；每个开发者与
``frontend/playwright.config.ts`` 的 webServer 也都是这个命令）**一道都不评估**。
2026-11-30 用户拍板本批补这一步：判据外移到本模块，两个入口都从这里读，
runserver 侧的接线见 ``apps/common/management/commands/runserver.py``。

判据本身一字未改（产品口径在 ``docs/reference/server-deployment.md`` §2.1）：

  * :func:`requires_explicit_password` —— 服务器档旗标 ``REQUIRE_BOOTSTRAP_ADMIN_PASSWORD``
    （只有 ``config/settings/server.py`` 在导入期设）为真，或绑定主机不在回环集合内；
  * :func:`refuse_default_password_admins` —— A2：库里已有仍在用内置默认口令的**启用**
    管理员就拒绝启动，``SystemExit`` + 指名用户名与恢复命令。

``django.setup()`` 之前也必须能导入本模块（``standalone.py`` 是 PyInstaller 入口，
它在自己 setup 之前就 import 这个文件），所以 django 的依赖一律放在函数内。
"""

import os

# 回环绑定目标。其它任何值都意味着 API 对网络可达，而内置默认凭据扛不住这一点。
# 服务器档在此之上还加 REQUIRE_BOOTSTRAP_ADMIN_PASSWORD，所以判据是按档位**也**按主机
# （见 ``requires_explicit_password``）。全仓只许有这一份清单：结构钉在
# ``test/backend/test_runserver_bootstrap_guard.SharedImplementationTests``。
LOOPBACK_HOSTS = ('127.0.0.1', 'localhost', '::1')

# 内置首启凭据。保留它是因为桌面 UX 假设「一次点击就能登录」；``standalone._bootstrap``
# 与 runserver 钩子只要判定本次启动不该用默认口令，就会在它有可用管理员时拒绝启动。
DEFAULT_BOOTSTRAP_PASSWORD = 'admin123'

# 表都还不存在（runserver 不会自己 migrate）时的读法：库里没有任何账号，自然没有
# 「仍在用默认口令的启用管理员」可拒。其它 OperationalError（锁、只读盘）必须照原样抛出去
# —— 一并吞掉等于把闸门改成 fail-open。判据见 test_runserver_bootstrap_guard.SchemaToleranceTests。
_MISSING_SCHEMA_HINTS = ('no such table', 'no such module')

# 拒启文案的公共骨架：两个入口都用它，所以同一种缺陷在两处报的是同一段话
# （``manage.py changepassword`` 对两个入口都成立 —— 那改的就是同一张表里的那一行）。
_REFUSAL = (
    '[bootstrap] Refusing to start (bind {host}): enabled administrator '
    '{user!r} still uses the built-in default password. Run "manage.py changepassword '
    '{user}" before starting again.'
)


def normalize_bind_host(host):
    """把「绑定地址」的各种写法收敛成用于比对的主机名。

    runserver 侧传进来的通常是 Django ``handle()`` 已经解析好的 ``self.addr``
    （裸端口 ⇒ ``127.0.0.1``/``--ipv6`` ⇒ ``::1``，``[::1]:8000`` ⇒ ``::1``），本函数只是
    兜住绕过那条路径的调用形状（第三方子类、直接调 ``run()``）。两条规则都朝**保守**方向：
    只有确定是 ``host:port`` 或 ``[v6]:port`` 才剥掉端口，拿不准就原样返回，于是
    未知写法算网络可见而不是算回环。
    """
    value = (host or '').strip()
    if value.startswith('['):
        close = value.find(']')
        if close != -1:
            return value[1:close].lower()
    head, sep, tail = value.rpartition(':')
    if sep and tail.isdigit() and ':' not in head:
        return head.lower()
    return value.lower()


def requires_explicit_password(bind_host):
    """本次启动是否**不许**使用内置首启凭据。

    两条互相独立的理由：进程对网络可达（非回环绑定），或 settings 档位这么要求。
    ``config.settings.server`` 会设 ``REQUIRE_BOOTSTRAP_ADMIN_PASSWORD``，因为 1.0 拓扑
    把后端固定绑在回环上（外面是 nginx）—— 只按主机判的话，那条路上互锁永远不会响。
    """
    from django.conf import settings

    return (
        getattr(settings, 'REQUIRE_BOOTSTRAP_ADMIN_PASSWORD', False)
        or normalize_bind_host(bind_host) not in LOOPBACK_HOSTS
    )


def refuse_default_password_admins(bind_host='127.0.0.1') -> None:
    """库里已有仍在用内置默认口令的**启用**管理员 ⇒ 拒绝启动。

    ``_ensure_bootstrap_admin`` 里那条建号支路的互锁只管「它正要设的那个口令」。而一份
    由桌面档首启过的库里，本来就躺着用 ``DEFAULT_BOOTSTRAP_PASSWORD`` 建出来的 ``admin``
    行 —— 这个凭据随源码分发已经公开，所以同一份数据目录换成服务器档部署，过去会直接
    把网络可达的 superuser 挂上去，而互锁根本没碰到那一行。正因为如此，本函数必须跑在
    「已有启用管理员 → 直接返回」那条早退**之前**（顺序判据见
    ``test/backend/test_accounts_bootstrap_interlock.py``）。

    ``bind_host`` 只出现在拒启文案里：扫描的触发条件完全由
    ``requires_explicit_password(bind_host)`` 决定，它同时覆盖服务器档旗标与桌面档绑
    非回环这两种形态。把主机名（和具体的 ``manage.py changepassword`` 恢复动作）写进
    文案，是为了在两条入口上都说的是真话（1.0 审查 A2 订正）。
    """
    from django.contrib.auth import get_user_model
    from django.db.models import Q
    from django.db.utils import OperationalError, ProgrammingError

    User = get_user_model()
    try:
        # 必须在 try 里求值完：QuerySet 是惰性的，晚一步迭代就把异常漏到容错范围外。
        admins = list(
            User.objects.filter(is_active=True).filter(
                Q(role='administrator') | Q(is_superuser=True)
            )
        )
    except (OperationalError, ProgrammingError) as exc:
        if any(hint in str(exc).lower() for hint in _MISSING_SCHEMA_HINTS):
            return
        raise
    for admin in admins:
        if admin.check_password(DEFAULT_BOOTSTRAP_PASSWORD):
            raise SystemExit(_REFUSAL.format(host=bind_host, user=admin.username))


def enforce_bootstrap_interlocks(bind_host, requires_explicit=None):
    """按本次启动的形态跑 A2 扫描，并把它用到的判据返回给调用方。

    两个入口都只调这一个函数，「旗标/主机判据 → 扫描」这个顺序因此只有一份实现：

      * ``standalone._ensure_bootstrap_admin`` 在建号与「已有启用管理员就早退」之前调它，
        返回值继续供 A3 提升闸与建号闸使用（``requires_explicit`` 传进来是为了让一次启动
        只读一遍 settings，不是第二份判据）；
      * ``apps.common.management.commands.runserver`` 在 ``run()`` 里调它 —— 那条路既不建号
        也不提升角色，所以 A3 在那里没有对应物，A2 是它能接的那一道。

    ``requires_explicit`` 由调用方预先算好时以调用方为准（同一判据、同一个函数）。
    """
    if requires_explicit is None:
        requires_explicit = requires_explicit_password(bind_host)
    if requires_explicit:
        refuse_default_password_admins(bind_host)
    return requires_explicit


def bootstrap_password_from_env():
    """操作者显式给定的首启口令，没给则是内置默认值（``standalone`` 建号支路用）。"""
    return os.environ.get('LQDP_BOOTSTRAP_ADMIN_PASSWORD') or DEFAULT_BOOTSTRAP_PASSWORD
