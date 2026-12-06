## 远端开发边界（优先适用）

- **Nathan 是唯一项目工作区**：源码和项目文档读写、Git、依赖、构建、测试、验证和清理均在 Nathan 执行。控制端只留连接引导和 Claude 指令；不克隆、不建本地 worktree，不下载或落盘源码、项目数据、日志或构建产物。SSH 只读调研也只取必要片段，避免大输出被工具自动保存到控制端。
- 通过 `nathan-win` 使用非交互 SSH（`BatchMode=yes`、`StrictHostKeyChecking=yes`）。远端默认 `cmd.exe`；先 `cd /d "%USERPROFILE%\Desktop\DataPrase\LQ-DataPrase"` 成功，再用 `&&` 执行项目命令。SSH 不可用时报告原因，不回退到控制端开发。
- **按执行地判断状态**：本文的项目工作树、Git hooks、依赖、样例、监听端口和日志均指 Nathan；历史实测值不视为 Nathan 当前配置。浏览器走读在 Nathan 执行，截图、trace 和报告也只留在 Nathan。
- **长任务断线**：在 Nathan 记录运行标识、进程或监听信息、日志路径和退出状态。SSH 断开不等于任务退出；重连先查原运行的进程、日志、可用报告和端口，确认结论或确认任务已停止后再决定是否重跑。只回收能确认属于本轮的进程和产物，不全局杀进程，不触碰 `Data/`。

## Workflow Orchestration（工作流编排）

### 1. Plan Node Default（默认计划节点）

- 非琐碎变更或涉及架构决策的实施须先进入计划模式。纯只读审查不要求进入实施计划模式或写 `docs/tasks/todo.md`；清楚的小改动不因命令步数多而升级。
- **先只读预检，再进计划模式**：在普通模式通过 SSH 读取 Nathan 的规则、相关 lessons、工作树状态及拟改范围；预检期间不写项目文件。再进入计划模式，用已取得的信息拟定方案和验证步骤，获批后才实施。
- **已在计划模式且缺远端事实**：不要发 SSH（即使只跑 `git status`），不要换工具或子代理绕过 hook。若现有信息不足以制定实施方案，只提交只读预检方案供审批；退出后先补齐事实，再按需提交实施计划。预检获批不等于获批修改项目。
- 同一份计划列明变更范围、验证门禁和通过标准，实现和计划内验证只审批一次；范围、方案或风险出现实质变化时停止并重新规划。控制端的审批摘要不落源码、数据或产物。

### 2. Subagent Strategy（子代理策略）

- 复杂任务优先把独立调研或复核交给子代理，每个子代理只负责一个方向。委派时明确 Nathan、SSH 命令和本地禁区；没有合规的 SSH 能力时只分配不需访问项目文件的工作，不用代理绕过权限。
- 并行默认只读。需要并行写入时先分清文件归属；`todo.md`、`lessons.md` 等共享记录由主会话协调更新，保留已有条目。

### 3. Self-Improvement Loop（自我改进循环）

- 用户纠正工作方式或指出可复发的错误时，按 `docs/tasks/lessons.md` 的维护约定补充或更新规则；普通需求变化不记为教训。
- 每次会话开始时，在 Nathan 读取通用规则及与当前任务相关的条目，不整份输出。

### 4. Verification Before Done（完成前验证）

- 绝不在证明它能工作前标记任务完成。
- 必要时对比主分支与修改行为。
- 自问：“资深工程师会批准吗？”
- 运行测试、查日志、展示正确性。

### 5. Demand Elegance (Balanced)（要求优雅但平衡）

- 非琐碎改动时暂停：“有没有更优雅的方式？”
- 如果修复感觉 hacky：“基于我现在的一切知识，实现优雅方案。”
- 简单问题不要过度工程化。
- 每次呈现前先挑战自己的工作。

### 6. Autonomous Bug Fixing（自主 Bug 修复）

- 收到 bug 或 CI 失败报告后，自主查看日志、定位根因、修复并验证，无需用户逐步指导。非琐碎修复仍须遵守计划审批；不把用户尚未授权的提交或推送当作收尾动作。

## Task Management（任务管理）

1. **记录计划**：非琐碎变更获批后、实现前，在 Nathan 的 `docs/tasks/todo.md` 增量追加带主题的可勾选清单，不覆盖其他任务。
2. **跟踪与复盘**：完成一项就勾选，说明关键进展；在本任务条目末尾添加 review，记录实际验证结果、跳过项与原因。
3. **文件归属**：计划、复盘和教训放 `docs/tasks/`；临时脚本、运行日志和测试产物放 Nathan 的 `tasks/`；正式指南、参考资料和介绍书分别放 `docs/` 下的对应目录；Claude 指令留在 `.claude/`。
4. **Git 交付**：只在用户要求时提交或推送；未提交时用工作树差异和验证记录确认成果。历史 lessons 写的「完成即提交」不是授权。

## Core Principles（核心原则）

- **简洁优先**：每次变更尽量简单，只影响最小代码。
- **绝不偷懒**：找到根因，不用临时修复，坚持资深开发者标准。
- **最小影响**：只修改必要部分，避免引入新 bug。

<br />

单个前端Vue代码或后端Django代码的行数不能超过600行，否则需要拆分组件或模块

## 600 行约束的适用面

这条从写下起只有散文，2026-10-27 起有机械 owner：判据内核 `scripts/line-limit.mjs`，
IO 壳与全仓断言 `frontend/test/unit/lineLimit.spec.ts`（T2 档，`cd frontend && npm run test:unit`，
约 0.6s、不开浏览器，**CI 的 vitest 步骤已经在跑它**）。以下为适用面界定，红字与豁免都以它为准。

- **计数对象**：`git ls-files '*.py' '*.ts' '*.vue'` 命中的**被跟踪**文件。未跟踪的、被 `.gitignore`
  掉的（含 `.venv/` 第三方包）一律不算——普查必须走 `git ls-files`，不走目录递归。验证如有新建且尚未索引的适用文件，须单独检查其行数，不能仅凭门禁通过就视为已覆盖。
- **行数口径**：按 `\n` 切分后去掉末尾空串（末尾换行不算一行）。实测与 `wc -l` 在本仓 778 个
  in-scope 文件上**逐字相同**，所以 Windows 工作树（CRLF）与 Linux CI（LF）同值。
- **`.vue` 怎么数**：**整个文件**算一份，即 `<template>` + `<script>` + `<style>` 全部计数，
  不单独放行 style 块。理由（均为 2026-10-27 实测）：最大 style 块 273 行、最大 script 块 445 行、
  最大整文件 590 行——没有哪一块占大头，而「评审时要.scroll 的那个单位」就是 SFC 本身；
  改成只数 script 需要解析 SFC，那是新工具链，本条约束明确不为它引入。
- **测试文件覆盖在内**。这是本条最容易读漏的地方：2026-10-27 实测超阈的**全部**是测试文件
  （`apps/datafiles/tests.py` 1968、`frontend/e2e/data/view-data.spec.ts` 1802、
  `frontend/e2e/data/data.spec.ts` 1042、`apps/jobs/tests_jobs.py` 846、
  `test/backend/test_sftp_search_engine_stream.py` 642），业务代码 0 件。
  五件按**精确行数**冻在 `EXEMPT` 里：豁免只免到登记的那个数，**多一行即红**；
  真拆小或删掉了，必须同时把 `EXEMPT` 条目销掉（spec 里有反向断言拦陈旧豁免）。
  豁免理由写在 `EXEMPT` 每条的 `reason` 上，别在本文复制那份表。
- **不在适用面**：`*.js` / `*.mjs` / `*.cjs`（打包期与门禁工具，规则原文只点名「前端 Vue 代码」与
  「后端 Django 代码」）、`*.md` 与 `docs/**`。这条边界不是遮掩：上述类别 2026-10-27 实测 0 件超 600。
- **要豁免一个新文件**：往 `EXEMPT` 写精确行数 + 理由（哪一次工单、为什么不该由本闸拦当下改动）。
  只拆文件的工单与挂这条绊线是 `docs/tasks/todo.md`「留给拍板」第 6 条的两个取向，别混着做。

## 测试与执行环境

所有新增或修改的功能都要添加或维护测试用例，**先选层再写断言**。测试放 `docs/reference/testing-gates.md` §2 指定的对应套件目录；维护既有用例不因本规则搬迁。
**判据与门禁节奏的正文只有一份，在 `docs/reference/testing-gates.md`（入库跟踪）——必读，本文件不再维护正文。**
实现是 `scripts/affected-rules.mjs`，由 `frontend/test/unit/e2eAffectedDecide.spec.ts` 钉住，
所以**改分层判据/门禁阈值本身只需 `npx vitest run`，不许为此开一轮浏览器全量**。
设计 rationale 与存量普查在 `docs/superpowers/specs/2026-09-26-e2e-tier-and-affected-gate-design.md`、`docs/reference/e2e-tier-triage.md`。

- 一句话口径（详见上面那份文档）：每批 commit 前 `npm run test:e2e:affected`；功能收口 / FF 并入 Nathan 工作树的 master 前
  `node scripts/e2e_pool.mjs --slots=4` + 后端全套；`NO AFFECTED TESTS` 不是绿灯；并行度只有 `--slots` 一个旋钮；跑完释放端口。
- **push 前一条命令**（§6.5 那四步的执行体，判据在 `scripts/prepush-history-check.mjs`、钉在 `prepushHistoryCheck.spec.ts`）：
  `node scripts/prepush-history-check.mjs` —— 打印本次会被带出去的提交清单与守卫根/密钥/`.gitignore` 漂移，末行 `RESULT:`。
  `githooks/pre-push` 只是载体，**装了才响，而「装」是仓库本地配置**（`git config core.hooksPath githooks`，换机器就没了）；
  确认 Nathan 工作树此刻到底会不会响：`node scripts/prepush-history-check.mjs --self-check`。别把「写了钩子」当「在跑门禁」。
- **端口卫生**：给服务选端口前，在 Nathan 执行 `netsh int ipv4 show dynamicport tcp` 并核对当前监听。历史实测临时端口区间为 **1024–15000**
  （非默认），slot 基址因此从 8101/3101 挪到 **21001/22001**；扫占用的正则必须 1–5 位
  （`\d{4}` 会漏掉五位端口，于是永远报「空闲」，两个池就会抢同一组口）。
  **别把这条当掉线的修法**：换基址后 slot 的 preview 照样掉，N=4 轮约半数会掉 1–2 个服务、掉完就成片
  `ERR_CONNECTION_REFUSED`，**真因未定**，别归因给端口。
- 后端套件的失败**不要默认归因给编码**：那条「不带 `PYTHONUTF8=1` 稳定假红 6 条」在 2026-10-16 已被当时的 A/B 实验否证（详见 `docs/reference/testing-gates.md` §4）。
- **`Data/` 是 Nathan 上的私有真实样例，任何清理都不许碰**（2026-11-27 用户点名）：`/Data/` 被 `.gitignore` 整目录忽略（含 `Data/SampleData` 种子），
  `git clean -fdx`、worktree 清理、`rm -rf` 都会把它整棵删掉，而它不随 clone 传播、删了**不能从 git 恢复**。
  清理只许走白名单回收器 `npm run clean`（`Data/` 已写进 `scripts/test_data_gc.py` 的禁区）；
  缺料时用 `python scripts/restore_sample_data.py --all --apply` 从 Nathan 上的既有副本恢复（源与布局见脚本 docstring）。

任何前端改动都要维护 dark 和 light 两套主题。

## 产品介绍书定期维护（docs/intro/）

介绍书是**随版本交付的活文档**，不是一次性产物：单一事实源 `docs/intro/`（**VitePress 工程**：markdown 章节 +
`.vitepress/theme/data.ts` 文案数据 + Vue 复刻组件），构建产物经 `frontend/vite.config.ts` 的 `introBooklet()`
插件与 `config/urls.py` 的 `intro` 挂载 serving；应用顶栏入口为 `[data-testid=open-intro]`（新标签页/新窗口；
Electron file:// 下经后端 origin）。双击 file:// 形态已放弃（ES module CORS）。

- **触发时机**：① 每次版本发布；② 任何改动 UI 页签/列名/按钮/判定口径的批次收口时；③ 新增主功能页或子页签；④ 每季度一次对照应用逐章走读。
- **动作**：版本徽标由 config.mts 自动注入只需同步 `guide/11-versions.md` 时间线 → `npm run intro:build`（app build 自动链）→
  `node scripts/intro/check.mjs` 必须 PASS → 按 `docs/reference/testing-gates.md` 选门禁档（serving 三文件 urls/vite.config/Topbar 命中全局清单 → 全量档）→
  浏览器走读改动章节（桌面 + 420px，`npm run intro:dev` 或 preview，控制台零报错）后再提交。
- **规格与截图复现配方**：`docs/superpowers/specs/2026-11-12-intro-booklet-design.md`；
  红线（真实料号/外迁兄弟工程名/凭据字面量/私有样例名）由 check.mjs 扫描，截图严禁真实数据入镜。
