# LQ-DataPrase 1.0.0-rc.1 验收证据

- RC SHA：`a8d955704e36dd29a2f01939e3e32a8ad64143b3`（`v1.0.0-rc.1`）
- 验收日期：2026-11-28
- 证据目录：`tasks/release-1.0/rc.1/`（本机，不入库）

## 技术门

| 档 | 命令 | 判据行 | 结论 |
|---|---|---|---|
| push 历史自检 | `node scripts/prepush-history-check.mjs` | `RESULT: PASS` | 通过 |
| 后端全套 | `.venv/Scripts/python.exe manage.py test --verbosity=1` | `Ran 3119 tests / OK (skipped=17)` | 通过（0 FAIL/ERROR，815.738s） |
| 作业恢复子集 | `manage.py test apps.jobs.tests_jobs apps.jobs.tests_jobs_sftp test.backend.test_admission` | `Ran 75 tests / OK` | 通过 |
| 前端单测 | `npx vitest run` | `101 files / 1232 tests passed` | 通过 |
| e2e 类型 | `npm run lint:e2e` | 无诊断 | 通过 |
| 构建 | `npm run build` | 成功（vite build，981ms） | 通过 |
| Electron 主进程 tsc | `npm run electron:build:ts` | 成功 | 通过 |
| 介绍书构建 | `npm run intro:build` + `node scripts/intro/check.mjs` | `INTRO-CHECK PASS`（v1.0.0-rc.1 同源） | 通过 |
| 四槽全量池 | `node scripts/e2e_pool.mjs --slots=4` | `结论 MEASURED`、`gate.hard=[]` | 613 例 / 12.3min / 真红 0 / 负载抖动 3 / 悬而未决 0 |

补充：D1 开始时 3000/8000 由另一会话的开发服务占用（PID 15072/57828，10:41 起，非本批）；
后端全套与四槽池不使用这两个端口，未终止对方进程。`tasks/release-1.0/rc.1/gates.log` 记录全部门禁原文。

## skip 签认

| # | 文件::用例 | skip 原因 | 签认人 | 结论 |
|---|---|---|---|---|
| 1–16 | `test.backend.test_static_assets`：`StaticAssetServingTests` 7 条、`SpaAdminRouteServingTests` 4 条、`IntroBookletServingTests` 5 条 | 默认测试档未挂 `TEMPLATES[0]['DIRS']=frontend/dist`（`npm run build` 已产出）；属测试档差异，不是产品缺口。已用 `DJANGO_SETTINGS_MODULE=config.settings.server` 补跑同一模块：`Ran 16 tests / OK`（`tasks/release-1.0/rc.1/static-server-profile.log`） | 待测试负责人签认 | 补跑通过 |
| 17 | `test.backend.test_test_data_gc.PlanTests.test_symlinked_root_is_refused_wholesale` | 本机 Windows 建目录联接需要特权；该用例是平台防御性判据。其余链接场景用例已执行 | 待测试负责人签认 | 环境限制 |

## 回归说明

- 四槽池首轮 3 个红文件（`analysis/histogram-degraded.spec.ts`、`exports/exports.spec.ts`、`exports/grouped-export.spec.ts`）逐文件独占 slot 复跑均绿 ⇒ 负载抖动，真红 0、悬而未决 0。
- 后端全套无 `FAIL:` / `ERROR:`；恢复子集 75 例全绿。
- 已在 `v1.0.0-rc.1` 固定 SHA 上完成；验收期间未改产品代码。

## 签署

- 测试负责人：
- 应用负责人：
- 日期：

> 本文件由自动化验收生成；Windows 安装包、Linux 服务器、备份恢复/迁移与 20 人性能证据按批次 D 的 D2–D5 追加，人工签认后再进入 GA。

## Linux 服务器（WSL 预演，非目标机）

- 环境：Ubuntu 24.04 WSL2、systemd running、nginx 1.24.0、Python 3.13.17 / Django 6.0.9；RC SHA `a8d95570`。
- 拓扑：isolated `/srv/lqdp-rc1-src` + `/srv/lqdp-rc1`；`lqdp-rc1.service` 按 `deploy/lqdp.service` 只绑 `127.0.0.1:8000`，nginx 443 TLS 反代，自签证书 SAN `DNS:lqdp.example.internal,IP:127.0.0.1`。
- 已完成（WSL 内实测）：
  1. `systemctl is-active lqdp-rc1 nginx` → 两者 `active`。
  2. `curl http://127.0.0.1:8000/api/v1/health/` → 200 `{"status":"ok"}`。
  3. `curl --cacert ... --resolve lqdp.example.internal:443:127.0.0.1 https://lqdp.example.internal/api/v1/health/` → 200。
  4. 无头 Chromium 登录 → `/dashboard`，顶栏 `v1.0.0-rc.1`，管理员角色；控制台 0 error。
  5. 上传 CTA8280F 样例（12,160,961 B）→ `ready`，10,000 行 × 188 列。
  6. `/analysis/histogram/`、`/analysis/wafer_map/`、`/analysis/correlation/` 均 200；`/analysis` 浏览器渲染，控制台 0 error。
  7. matplotlib 解析到 `NotoSansCJK-Regular.ttc`（Linux .ttc 首面为 JP；`Noto Sans CJK SC` 未单独注册），中文标题 PNG 非空（11,222 B）；**视觉无豆腐块仍需人工看一次**。
  8. 浏览器/curl 访问 `/analysis` 深链 → SPA 200；刷新渲染分析页。
  9. `systemctl kill -s KILL --kill-whom=main lqdp-rc1` 后 8s → active、health 200。
  10. `systemctl kill -s SIGTERM --kill-whom=main lqdp-rc1` 后 6s → active、health 200；日志无 traceback（服务器档未打印优雅关闭行，属既有日志口径）。
  11. `manage.py migrate --check` → `MIGRATE_CHECK_OK`。
  12. `backup_db --dest /srv/lqdp-rc1-backup --keep 14` → 296 KB 快照；`backup_media --dest ... --keep 7` → 4,470 KB，`sha256=11e5543e…3f9a12`。
- 未完成：13) v0.9.0→RC 升级、14) 回滚演练（WSL 没有 v0.9.0 安装包/旧 dist）；局域网真实访问与目标机容量不可验。

## 备份恢复与迁移（WSL 预演）

- 备份：`backup_db` 296 KB + `backup_media` 4.4 MB（含 `media/data/rc1user/single/rc1-sample.csv`，sha256 与命令输出一致）。
- 破坏/恢复：停 `lqdp-rc1`，把 `db.sqlite3` 与 `media/` 移入 `*.lost-*`，放回 DB 快照并解包 media；重启后 health 200、登录 200、`DataFile id=1` 回到 `ready`，恢复文件 12 MB 存在。
- 迁移反向：在备份快照副本上 `migrate datafiles 0008` 返回 0（依次 unapply 0010/0009），但 0009 的 reverse 只删批次组合、不恢复原 lab 归属 ⇒ **语义上不可逆**；生产回滚仍必须走 `backup_db` 快照，不能依赖反向迁移。
- 范围限制：本次实例只有浏览器上传媒体（`media/data/.../single`）；SFTP 批次目录与作业产物两类媒体及目标机恢复演练仍需在目标服务器补做。

## 20 人性能（WSL 预演）

未执行目标机性能门限。WSL 的 CPU/磁盘/网卡与目标服务器不同，且 NAT 不能模拟局域网 20 人并发；`scripts/perf_load20.py` 的 P95/RSS 结果不能写入门限或作为 GA 证据。D5 仍需目标 Linux 服务器。
