# LQ-DataPrase 1.0 RC 收口实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 按 `docs/reference/release-readiness-1.0.md` 把 14 项发布发现收口为可签署的 `1.0.0-rc.1`：修完 P0 安全/正确性缺陷、统一发布治理与文档口径、补齐运维加固，并在同一 RC SHA 上完成全量测试、Linux 服务器、Windows 安装包、备份恢复与 20 人性能验收。

**Architecture:** 分五个可独立验收的批次顺序执行：批次 A（P0 代码）→ 批次 B（范围与治理）→ 批次 C（运维加固）→ 批次 D（验收门与 GA 签署）。A/B/C 各自产出可工作、可测试的软件；D 只消费固定 SHA 的产物，不改代码。每个批次对应的详细任务书是独立文件，本文件只做程序索引、决策记录与批次闸口。

**Tech Stack:** Django 6.0.5 / DRF（Python 3.13，基线以 `requirements/base.txt` 为准）、Vue 3 + TypeScript + Vite、Playwright（slot 池）、Vitest、Electron 31 + electron-builder（NSIS）、systemd + nginx（Linux）、SQLite WAL。

**Spec:** `docs/reference/release-readiness-1.0.md`

## 负责人已定决策（2026-11-28）

| 决策点 | 结论 |
|---|---|
| 计划范围 | **全部发现**（P0 + P1 + P2），含代码、治理与人工验收 |
| PRD-01 批次 Excel | **实现真实导出**，不保留假按钮 |
| 开发中能力范围 | **全部纳入 1.0**；介绍书不得再有 `dev: true` 功能卡 |
| SEC-02 SFTP 目标边界 | **允许普通用户连接任意 host/port**，作为明确安全姿态写入 1.0 安全边界；不新增 allowlist 代码 |

执行时仍需负责人签认的开放项（已给推荐值，见批次 C/D 任务）：

| 开放项 | 推荐值 | 签认落点 |
|---|---|---|
| Linux 正式拓扑 | systemd `standalone.py` 绑 `127.0.0.1:8000` + nginx TLS 反代（保留线上 HTTPS，补崩溃自愈） | 批次 C Task C7、批次 D Task D3 |
| media 备份范围 | 1.0 全量备份 `MEDIA_ROOT`（排除 `temp/`）；SFTP 缓存不单独排除 | 批次 C Task C3 |
| 20 人性能门限 | browse P95 ≤ 1.5s、作业提交稳定态 P95 ≤ 3s、轻请求劣化 ≤ 2×、错误率 < 1%、峰值 RSS ≤ 4GB、磁盘水位 ≥ 20% | 批次 D Task D5 |

## 工作区约定

- Task 0 在当前 `master` 工作树上提交在途介绍书改造（这些改动本来就属于当前树）。
- Task 0 完成后创建发布分支 `release/1.0-rc.1`（或按 `superpowers:using-git-worktrees` 建同名 worktree），A–D 在分支上推进；每批出口 FF 回本地 `master`，不 push。
- **worktree 里没有 `Data/`**：`Data/` 被 `.gitignore` 整目录忽略，不随 worktree 传播。全量池、样例解析、packaged 验收需要样例时，先在目标树跑 `python scripts/restore_sample_data.py --all --apply`，或直接在主工作树跑门禁；不要用 `git clean`/`rm -rf` 清理任何含 `Data/` 的目录。
- 共享工作树里发现非本批未提交文件时，先 `git status --short` 与 `git show HEAD:<file>` 定性，不把别人的在制品带进提交。

## 子计划索引（按执行顺序）

| 批次 | 文件 | 覆盖发现 | 独立可验收产物 |
|---|---|---|---|
| 0 + A | `docs/superpowers/plans/2026-11-28-rc-p0-blockers.md` | 基线收口、SEC-01、PRD-01、PRD-02、QA-01 | P0 四项修复 + T1/T2/T3 用例全绿 |
| B | `docs/superpowers/plans/2026-11-28-rc-governance-ux.md` | REL-01、UX-01、SEC-02 | `1.0.0-rc.1` 版本、`v1.0.0-rc.1` tag、1.0 范围台账、文档口径统一 |
| C | `docs/superpowers/plans/2026-11-28-rc-ops-hardening.md` | OPS-02、OPS-03、OPS-04、REL-02、OPS-01（代码/模板/CI） | 队列上限、media 备份命令、日志轮转、SHA-256 清单、Linux 拓扑资产与 CI job |
| D | `docs/superpowers/plans/2026-11-28-rc-acceptance.md` | QA-02、QA-03、OPS-01、OPS-02、PERF-01、GA 签署 | 固定 RC SHA 的全量证据、VM/服务器验收记录、性能报告、GA 签署表 |

## 依赖关系

```
Batch 0 (干净工作树)
   └─> A (P0 代码)
         └─> B (范围/版本/tag)   ← B 的版本号必须打在 A 全部合入后的 SHA 上
               └─> C (运维加固 + CI)
                     └─> D (固定 RC SHA 上跑验收)
                           └─> GA 签署
```

硬规则：

- **A 未全绿不进 B**：B 要冻结功能清单，不能把“待修 P0”写进 1.0。
- **C 合入后必须重新跑一次全量池**：C 动了 `scripts/e2e_pool.mjs` 与 CI，属于测试基础设施，不得拿 C 之前的池结论充当 RC 证据。
- **D 期间不改产品代码**：D 只允许改证据/台账文档。发现产品缺陷 → 回到对应批次修复，重新冻结新的 RC SHA（如 `1.0.0-rc.2`）。

## Global Constraints（每个任务都隐含遵守）

- **版本单一事实源**：`frontend/package.json` 的 `version`；同步 `frontend/package-lock.json` 顶部两处与 `pyproject.toml`。根 `package.json` 固定 `0.0.0`，不动。见 `docs/reference/version-management.md`。
- **600 行硬约束**：`git ls-files '*.py' '*.ts' '*.vue'` 命中的被跟踪文件，按 `\n` 切分后不得超 600 行；`.vue` 数整个 SFC；测试文件也在约束内。判据 `frontend/test/unit/lineLimit.spec.ts`（T2，`cd frontend && npx vitest run`）。新拆文件不得新增 `EXEMPT`。
- **测试先选层**：判据与门禁节奏唯一事实源是 `docs/reference/testing-gates.md`。T1 后端契约（`test/backend/`、`apps/*/tests_*.py`）、T2 前端纯函数（`frontend/test/unit/`，node 环境无 DOM）、T3 浏览器（`frontend/e2e/`）。同一判据 T1/T3 都能表达时，T1 写全组合，T3 只留一条接线证明。
- **门禁判绿取日志本体**：affected 取末行 `RESULT:`；后端取 `Ran … / OK`；池取 `结论 MEASURED` 与复跑判级；CI 取 `conclusion`。不取 `$?`、不取 `tail` 的退出码。
- **门禁在跑时不并跑任何测试**：只允许读代码、写文档/台账；并跑会造出 `VOID (infra)` 崩池轮。
- **一条 bash 命令只跑一个 Playwright 档位**：跑前 `netstat -ano | grep LISTENING` 确认端口空闲，跑后核对汇总行并释放端口。
- **前端改动维护 dark + light 双主题**：组件只认 CSS token；图表颜色走 `useChartTheme()`；禁止页面级全局 night 覆盖。
- **`Data/` 是禁区**：任何清理不得碰 `Data/`；清理只许 `npm run clean` 白名单回收器。缺料用 `python scripts/restore_sample_data.py --all --apply`。
- **测试文件位置**：后端测试放 `test/backend/` 或 `apps/*/tests_*.py`；前端测试放 `frontend/test/unit/` 或 `frontend/e2e/`；临时脚本/日志放 `tasks/`；正式文档放 `docs/`。
- **不做计划外功能**：每批只做任务书写明的改动；顺手发现的问题记入 `docs/tasks/lessons.md` 或 `docs/tasks/todo.md`，不在本批修。
- **不 push、不强推、不改 git config**：所有提交留在本地；tag 只建本地 annotated tag。需要 push/PR 时由负责人明确点头。
- **发布产物不入库**：`out/`、安装包、SHA-256 清单归档到 `tasks/release-1.0/` 与发布介质；仓库只提交签署摘要。

## 批次闸口（本文件只列判据，细节在各子计划）

### 批次 A 出口

- `python manage.py test apps.sftp.tests_download_fence test.backend.test_batch_report_payload test.backend.test_duplicate_coordinates` 全绿。
- `cd frontend && npx vitest run` 全绿（含新增 `batchExport.spec.ts`、`e2eNightlyGates.spec.ts`、`e2ePoolCore.spec.ts`）。
- 定向 T3 三条全绿：`batch-export.spec.ts`、`analysis-files-error.spec.ts`（B 批实现后）、`cp-duplicate-coords.spec.ts` 回归。
- `node scripts/e2e_pool.mjs --slots=4` 在完整树上 `结论 MEASURED`、真红 0、无硬门槛 breach；`merged.json` 出现 `gate.hard=[]`。

### 批次 B 出口

- `node scripts/prepush-history-check.mjs` 末行 `RESULT: PASS`。
- `frontend/package.json`、`package-lock.json`、`pyproject.toml` 三处均为 `1.0.0-rc.1`；`manage.py test test.backend.test_version_single_source` OK。
- `npm run intro:build` + `node scripts/intro/check.mjs` 输出 `INTRO-CHECK PASS`。
- `git status --porcelain` 为空，`git tag --list` 含 `v1.0.0-rc.1`（初版；批次 C 完成后前移到最终 RC SHA）。

### 批次 C 出口

- 新增 T1/T2 用例全绿（队列上限、pending 收敛、backup_media、释放产物哈希、Electron 日志轮转）。
- `manage.py check`、`npm run build`、`npm run lint:e2e`、`npx vitest run` 全绿。
- CI 的 `server-linux` job 在允许 push 的分支/PR 上 `conclusion=success`（本地等价命令见 C7）。

### 批次 D 出口

- 固定 SHA 上后端全套 `OK`、vitest/build/lint:e2e/intro-check 通过、四槽全量池 `MEASURED` 且零硬门槛 breach。
- skip 清单逐项签认；Windows VM 与 Linux 服务器验收记录、备份恢复与迁移演练记录、20 人性能报告齐全。
- `docs/reference/release-evidence-1.0.0-rc.1.md` 由负责人签署后，才允许把版本改为 `1.0.0` 并进入 GA。

## 记录纪律

- 每完成一个 Task 立即勾选并提交（磁盘才是事实）；一个 Task 一个 commit，commit message 按 `git diff` 实际内容写。
- 每批收口在 `docs/tasks/todo.md` 追加「任务：1.0 RC 收口 · 批次 X」条目，链接本计划与证据目录。
- 遇到纠正或新坑，按「现象 → 根因 → 规则」追加 `docs/tasks/lessons.md`；可归入 R1–R8 的不重复写。
- 证据目录：`tasks/release-1.0/rc.1/`（本机，gitignored），签署摘要提交到 `docs/reference/release-evidence-1.0.0-rc.1.md`。

## 执行交接

批次 A 起点：`docs/superpowers/plans/2026-11-28-rc-p0-blockers.md` 的 Task 0。

推荐用 `superpowers:subagent-driven-development`：每个 Task 派一个全新子代理，Task 间由主会话复核 diff 与门禁输出；批次之间回到本文件核对出口条件。若选择当前会话内联执行，用 `superpowers:executing-plans` 按 Task 分批推进，每批结束停下核对闸口。
