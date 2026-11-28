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
