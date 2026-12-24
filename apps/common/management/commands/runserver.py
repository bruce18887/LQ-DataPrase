"""``manage.py runserver`` 的项目级影子命令：把 bootstrap 的 A2 互锁接到这条入口上。

AUTH-6（2026-11-30 拍板）。判据与文案都在 ``apps.common.bootstrap_guard`` 里，本文件只负责
「在这条入口的恰当位置调用它」—— 命令本身**不**含任何口令、主机清单或旗标读取，否则就成了
第二份实现（结构钉在 ``test/backend/test_runserver_bootstrap_guard``）。

两个必须照实的细节（都是本机实测，不是推定）：

1. **基类是 ``django.contrib.staticfiles`` 那份，不是 core 那份。** ``get_commands()`` 按
   INSTALLED_APPS **逆序**逐个覆盖同名命令，所以赢的是列表里最靠前、且自带 runserver 的 app
   —— 本仓实测是 ``django.contrib.staticfiles``（它加了 ``--nostatic``/``--insecure`` 并在
   DEBUG 下用 StaticFilesHandler 包一层）。继承 core 那份会把静态服务一起换掉，开发环境当场坏。
   而 ``apps.common`` 原本排在 staticfiles **后面** ⇒ 光放文件不会生效，``config/settings/base.py``
   的 INSTALLED_APPS 因此把 ``apps.common`` 挪到 staticfiles 之前。
2. **钩子挂在 ``run()``，不是 ``handle()`` 也不是 ``inner_run()``。** ``run()`` 在
   ``handle()`` 解析完 addrport 之后（``self.addr`` 已是 ``127.0.0.1``/``::1``/``0.0.0.0``
   这样的干净主机名，无需第二个解析器），且在 ``run_with_reloader``/``inner_run`` 之前
   —— autoreload 下父进程在这里就拒掉，子进程根本不会被拉起；而 ``inner_run`` 每次热重载都会
   再跑一遍，挂那里会在同一进程里反复扫描。放行路径 guard 一个字都不输出，所以跨进程
   （父 + 子）各扫一次也不会出现两条日志。
"""

import logging

from django.contrib.staticfiles.management.commands.runserver import Command as StaticfilesCommand

from apps.common import bootstrap_guard

logger = logging.getLogger(__name__)


class Command(StaticfilesCommand):
    """与 Django/staticfiles 的 ``runserver`` 同形，只在开始服务前多跑一道启动互锁。"""

    def run(self, **options):
        """``self.addr`` 是 Django 自己解析出来的绑定主机 ⇒ 复用它，不写第二个解析器。

        万一有人绕过 ``handle()`` 直接调 ``run()``（测试桩、第三方子类），地址是未知的：
        那种情形按**网络可见**处理，宁可多拒一次也不把公开已知的凭据挂到网上。
        """
        bind_host = getattr(self, 'addr', None) or options.get('addrport') or '::'
        bootstrap_guard.enforce_bootstrap_interlocks(bind_host)
        self._sweep_staging_residue()
        # 与 standalone.py 同一份停机路径：没有它，停 runserver 时 spawn 出来的作业池
        # worker 会变成 PPID=1 的孤儿（服务器日志实测 14 个 / 2.2GB）。
        from apps.common.shutdown import install_signal_handlers

        install_signal_handlers()
        super().run(**options)

    @staticmethod
    def _sweep_staging_residue():
        """启动清扫 staging 残片（规则住在 ``apps/common/staging_cleanup.py``）。

        与 ``standalone._bootstrap`` 调的是**同一个**函数；``import`` 放在函数内是为了
        两个理由：① 模块级 import 会让 ``manage.py`` 的其它命令在没起服务时也背上
        这条 import 链；② 测试与运维只需 patch 一个模块属性就能替换整段清扫。
        **绝不阻断启动**：清扫是 best-effort，异常只记一条 warning。
        """
        try:
            from apps.common.staging_cleanup import sweep_stale_staging_from_settings

            swept = sweep_stale_staging_from_settings()
        except Exception:  # noqa: BLE001 —— 清扫永不允许拦住启动
            logger.warning('staging sweep skipped at startup', exc_info=True)
            return
        if swept['removed_files'] or swept['removed_dirs'] or swept['backups']:
            logger.info(
                'staging sweep: removed %d file(s) / %d dir(s), %d byte(s) reclaimed, '
                '%d .bak-* kept', swept['removed_files'], swept['removed_dirs'],
                swept['reclaimed_bytes'], len(swept['backups']))
