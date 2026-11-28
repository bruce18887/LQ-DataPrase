# LQ-DataPrase 1.0 正式版发布就绪评估

- 评估日期：2026-11-28
- 评估对象：本地 `master`（评估时 HEAD 为 `f73dbf3b`）及其未提交工作树
- 已发布基线：v0.9.0，提交 `c602573`
- 评估方式：代码、配置、测试脚本、发布台账与产品文档的静态交叉审查
- 评估限制：本轮未重跑后端全套、Playwright 全量池或 Windows 安装包；运行态结论必须在最终 RC 树上实测确认

## 1. 执行摘要

**当前项目已经具备较完整的产品形态，距离 1.0 的主要差距不是继续堆功能，而是正式版收口。**

核心的数据上传/SFTP、解析、可视化分析、报表导出、用户权限、后台作业、双主题和产品介绍书均已存在。项目可以进入发布候选（RC）阶段，但不建议直接把版本号改为 `1.0.0` 后发布。

发布前必须解决的核心问题分为五类：

1. **安全边界**：SFTP 目录下载缺少本地落盘路径围栏，恶意远端条目可能越界写文件。
2. **产品正确性**：批次良率 Excel 导出仍是占位实现；CP 重测数据的散点 low-CPK 与矩阵口径不一致。
3. **发布治理**：没有 1.0/RC 范围、冻结、签署和 tag 锚点；当前版本号、代码树和发布文档三者尚未统一。
4. **验证门禁**：测试池的退化阈值没有真正接入退出码，存在“规模或 flake 超标仍报绿”的漏洞。
5. **交付与运维**：当前树缺少最终全量证据，Linux 正式部署、Windows 真安装包、备份恢复和 20 人性能验收尚未闭环。

**建议决策：先进入 RC 收口，不直接 GA。**

## 2. 当前发布状态

### 2.1 已确认事实

| 项目 | 评估时状态 | 证据 |
|---|---|---|
| 应用版本 | 仍为 `0.9.0` | `frontend/package.json:4`、`frontend/package-lock.json:3`、`pyproject.toml:18` |
| 已发布版本 | v0.9.0，2026-11-23 发布 | `docs/tasks/todo.md:1676-1737` |
| 已发布提交 | `c602573` | `docs/tasks/todo.md:1680` |
| 当前开发树 | 包含 v0.9.0 之后的大量功能增强 | `docs/tasks/todo.md:2453-2575` |
| 发布边界文档 | 仍将软隐藏、组合重构、CP 去重、记住我等列为“下一版开发中” | `docs/intro/guide/11-versions.md:39-41` |
| 版本 tag | `git tag --list` 无输出 | Git 只读检查 |
| 工作树 | 有 14 个已跟踪文件未提交 | `git status --short` |
| 发布基线祖先关系 | `git merge-base --is-ancestor c602573 HEAD` 返回非零 | Git 只读检查 |
| 1.0/GA 制度 | 未发现 RC、code freeze、发布签署或正式版验收清单 | `docs/reference/version-management.md:18-24` |

### 2.2 需要特别说明的版本问题

当前“版本号相同”不代表“当前代码就是已发布代码”。

- `frontend/package.json` 仍为 `0.9.0`，但代码树已经包含多个尚未发布的增强。
- 历史清理折叠了部分提交，当前 `master` 与已发布 `c602573` 不保持祖先关系；相关记录见 `docs/tasks/todo.md:2569-2575`。
- 这不一定造成功能丢失，但会使按旧发布提交做差异审查、验收归属和回滚不够直观。
- 当前工作树中的介绍书修改可能正是在修复发布状态冲突；在冻结 RC 前必须提交并重新核验，不能把在途修改直接当成发布事实。

## 3. 已具备的基础

以下能力不需要从零重建，1.0 的工作重点是验证和收口：

- 核心业务链路已经覆盖上传、SFTP、解析、查看数据、仪表板、分析、导出和管理。
- 已建立 T1 后端契约、T2 前端纯函数、T3 浏览器测试三层体系，见 `docs/reference/testing-gates.md:111-131`。
- 后台作业、过载准入、进度侧车、崩溃后的坏池丢弃等机制已经存在。
- 已有备份命令、备份 timer、作业产物回收、管理员 metrics 和健康检查。
- SFTP 已有 TOFU 主机密钥校验，不是无条件接受任意主机公钥。
- Electron/PyInstaller/electron-builder 打包链路已经串通。
- 产品介绍书已经覆盖主要页面、子页签和功能，并具备构建与静态检查。
- push 前历史自检钩子在评估时已安装且可执行；`node scripts/prepush-history-check.mjs --self-check` 结论为会触发自检。

## 4. 发布阻塞与主要缺口

优先级定义：

- **P0**：1.0 发布前必须解决，否则安全性、正确性或发布可信度不足。
- **P1**：RC 期间必须完成或由负责人明确签署接受。
- **P2**：不默认阻塞 1.0，但应形成后续治理项。

| ID | 优先级 | 状态 | 发现 |
|---|---|---|---|
| SEC-01 | P0 | 确认 | SFTP 目录下载可越界写文件 |
| PRD-01 | P0 | 确认 | 批次良率 Excel 导出是占位假按钮 |
| PRD-02 | P0 | 确认 | CP 散点 low-CPK 与矩阵去重口径不一致 |
| REL-01 | P0 | 确认 | 缺 1.0/RC 冻结、版本 tag 和统一发布状态 |
| QA-01 | P0 | 确认 | 测试池退化阈值未接入退出码 |
| QA-02 | P1 | 确认 | 当前树缺最终全量测试证据，已知后端时序 flake 未清零 |
| QA-03 | P1 | 确认 | Electron 只有模拟环境测试，缺真实安装包生命周期验收 |
| QA-04 | P1 | 已签认残余 | 并发 DELETE + 上传时 `import_or_refresh_file` 的读后写事务可能撞 SQLite `SQLITE_BUSY_SNAPSHOT`（upload 500）；e2e 已用测试等待规避，产品未修；Batch A 四槽池为唯一判定轮，若再现则升 P0 |
| OPS-01 | P1 | 确认 | Linux 正式部署形态与线上实际形态不一致，CI 不覆盖 Linux 服务器形态 |
| OPS-02 | P1 | 确认 | 备份恢复、media 保留和不可逆迁移演练不足 |
| OPS-03 | P1 | 确认 | 作业队列无界，超时不一定真正停止 RUNNING 作业 |
| PERF-01 | P1 | 确认 | 20 人性能目标未闭环，优化后未在目标 Linux 复测 |
| UX-01 | P1 | 确认 | 错误态、开发中入口和产品文档状态尚未完全收口 |
| SEC-02 | P1 | 待威胁模型确认 | SFTP 允许普通用户连接任意主机，缺少目标 allowlist/DNS 边界 |
| OPS-04 | P2 | 确认 | 指标仅进程内短窗，日志轮转、告警和值班机制不足 |
| REL-02 | P2 | 确认 | 无代码签名和自动更新策略，公网分发需明确接受 SmartScreen 风险 |

### 4.1 SEC-01：SFTP 目录下载路径越界

**证据**

- `apps/sftp/downloads.py:80-93` 直接使用远端 `attr.filename` 拼接 `rel_path`。
- `apps/sftp/downloads.py:330-340` 将 `rel_path` 转为本地路径后直接 `os.path.join`、`os.makedirs` 和 `open(..., 'wb')`。
- 未发现针对下载链路的 `..` 分段拒绝、绝对路径拒绝或 `realpath/commonpath` 围栏。

**影响**

恶意或异常 SFTP 服务端返回包含 `..`、绝对路径、盘符或反斜杠的条目时，可能把文件写出本次批次目录，覆盖其他用户媒体文件，甚至覆盖服务账号可写的数据库或配置文件。

**验收标准**

- 构造包含 `..`、绝对路径、Windows 盘符、反斜杠和混合分隔符的远端条目。
- 所有非法条目必须被拒绝，不能创建目录或文件。
- 合法文件的最终 `realpath` 必须严格位于本次下载目录内。
- 增加目录递归深度的合理上限，避免异常远端结构造成无限递归。

### 4.2 PRD-01：批次良率 Excel 导出是假按钮

**证据**

- 入口正常显示：`frontend/src/pages/dashboard/components/BatchYieldTab.vue:24`。
- 实现把阶段序号映射为 `file_ids` 请求：`frontend/src/pages/dashboard/composables/useBatchExport.ts:38-46`。
- 请求成功后不下载响应，固定提示“导出功能开发中”：`frontend/src/pages/dashboard/composables/useBatchExport.ts:46`。
- 后端实际存在报表生成端点：`apps/batch_report/views.py:106-144`。

**影响**

用户会等待、收到错误报表或报错。正式版保留这种入口会直接伤害产品可信度。

**验收标准**

- 使用真实批次数据点击导出。
- 请求体中的 `file_ids` 必须是真实文件 ID，不能是阶段序号。
- 必须产生可打开的 xlsx，批次范围、统计值和文件名正确。
- 失败时显示明确原因；如果 1.0 不准备支持，应移除入口而不是保留占位按钮。

### 4.3 PRD-02：CP 散点 low-CPK 口径不一致

**证据**

- 散点端点明确保留原始行帧：`apps/analysis/views/analysis_views.py:565-569`。
- 相关矩阵已按 die 去重：`apps/analysis/views/statistics_views.py:248-280`。
- 台账已登记该遗留：`docs/tasks/todo.md:2376-2379`。

**影响**

同一 CP 重测文件在不同页面可能保留不同参数，用户会看到相互矛盾的筛选结果和相关性结论。

**验收标准**

构造“原始行帧与 die 去重后 low-CPK 集合不同”的重复坐标夹具，断言：

- 散点与矩阵选出的参数集合一致。
- 样本量 `n` 与相关系数 `r` 都按 die 口径计算。
- 非 CP 文件和普通文件行为不变。

### 4.4 REL-01：缺 1.0/RC 冻结和版本锚点

**证据**

- 发版规范只有改版本、构建、发布：`docs/reference/version-management.md:18-24`。
- 未发现 RC、code freeze、缺陷等级门槛、发布签署人或观察期制度。
- 当前无版本 tag。
- `c602573` 不是当前 HEAD 的祖先。
- 功能介绍书存在状态冲突：`docs/intro/.vitepress/theme/features/data.ts:18,33-39,50,57` 将部分能力标为 `since: '0.9.0'` 且未设 `dev: true`，但 `docs/intro/guide/04-data.md:46-48,78-80` 明确称这些能力开发中。

**影响**

无法清楚回答“1.0 到底包含什么”“哪个 SHA 已验收”“如何回滚”，也无法保证对外文档与交付包一致。

**验收标准**

- 建立 1.0 feature id 清单，每项关联路由、API、测试和发布状态。
- 未进入 RC 的能力统一 `dev: true`，已进入 RC 的能力统一发布口径。
- RC 使用独立版本号，例如 `1.0.0-rc.1`。
- 冻结干净工作树，创建不可变 tag。
- 发布说明、功能矩阵、关于页、顶栏徽标和安装包版本一致。

### 4.5 QA-01：测试池阈值未真正拦门

**证据**

- 退化阈值定义在 `frontend/e2e/helpers/nightly-gates.mjs:7-14`：墙钟、单价、用例数、flake、效率。
- `scripts/e2e_pool.mjs:432-490` 主要判断 INFRA、真红和复跑结果，没有调用退化阈值参与退出码。
- 当前 Playwright 列表约 608 条（含 setup），已经超过 450 条阈值。

**影响**

测试池可以在用例规模或 flake 超阈值时仍返回 0，形成“收口绿灯掩盖性能与稳定性漂移”。

**验收标准**

- 根据当前约 600 例规模重定阈值，不机械保留旧基线。
- 池与夜跑使用同一套判据，并共同参与退出码和结论账本。
- 明确哪些指标是硬门槛、哪些只是趋势告警。
- 修改判据后先跑对应 vitest，不为此重复跑浏览器全量。

### 4.6 QA-02：当前树缺最终全量证据

**证据**

- `tasks/e2e-nightly/LATEST.md:1-13` 停在 2026-10-17，且最近一轮为降级通过。
- 2026-11-28 的 591 例池结果主要记录在未入库的 `tasks/e2e-pool/latest/merged.json`。
- `test_job_cancel.RealPoolQueueWindowTests.test_cancellability_flips_at_workers_plus_extra_queued_calls` 在多个历史全套中间歇失败，局部复跑通过。
- v0.9.0 后端全套也出现过该用例真红：`docs/tasks/todo.md:1697`。

**影响**

无法证明当前 RC 完整通过，也不能把旧 CI 绿灯或单文件复跑当作当前树的全量结论。

**验收标准**

- 固定唯一 RC SHA。
- 在干净检出上运行后端全套、前端三件套和四槽全量池。
- 原始日志、JSON、skip 清单和复跑判级作为发布资产归档。
- 所有 skip 逐项签认；不允许用“非本批引入”代替产品正确性判断。

### 4.7 QA-03：真实 Electron 交付未验收

**证据**

- `frontend/e2e/electron/electron.spec.ts:1-10` 明确说明仅模拟 Electron 环境。
- 真实窗口、后端生命周期和原生对话框需要另一套 harness。
- CI 不构建安装包：`.github/workflows/ci.yml:27-90`。

**影响**

安装器、相对路径、IPC、后端退出清理和升级流程可能在测试全绿后仍然失效。

**验收标准**

在干净 Windows VM 上对真实 NSIS 包执行：

1. 首次安装与启动。
2. 登录、上传/SFTP、分析、导出。
3. 杀进程后的恢复。
4. 旧版升级到 RC。
5. 卸载时选择保留数据和不保留数据两种路径。
6. 重装后核对数据库、媒体文件、日志和密钥。

### 4.8 OPS-01：服务器正式形态不统一

**证据**

- 部署文档定义 Linux + systemd + standalone：`docs/reference/server-deployment.md:8-11`。
- systemd 模板已经存在：`deploy/lqdp.service:6-17`。
- v0.9.0 线上实际使用 `dev_spa + autoreload + nohup`：`docs/tasks/todo.md:1707-1718`。
- 文档仍描述“无 nginx、内网明文”，但线上台账记录了 nginx SSL：`docs/tasks/todo.md:1709-1710`。
- CI 后端只跑 Windows：`.github/workflows/ci.yml:13-18,30`。

**影响**

开发服务器上线、配置不可复现、缺崩溃守护；文档与线上拓扑不一致，安全边界也无法准确评估。

**验收标准**

- 确认 1.0 正式拓扑究竟采用 systemd 直出还是 nginx TLS + 后端。
- 按选定拓扑在目标 Linux 全新安装。
- 验证崩溃自愈、SIGTERM、中文字体、SPA 深链刷新、迁移、升级和回滚。
- 将最终拓扑、环境变量、密钥责任和联系人写入唯一 runbook。

### 4.9 OPS-02：备份、缓存与迁移闭环不足

**证据**

- 备份命令明确排除 media：`apps/common/management/commands/backup_db.py:8-11,82-86`。
- 浏览器直接上传也受支持：`apps/datafiles/views/file_views.py:367-451`。
- SFTP 取回文件无自动回收：`docs/reference/server-deployment.md:250-256`。
- 组合迁移 `0009` 不可逆改写历史归属：`apps/datafiles/migrations/0009_combination_kind_batch_name.py:1-7,55-84`。

**影响**

恢复后数据库可能指向不存在的媒体文件；缓存可能写满磁盘；升级后历史组合归属可能无法通过反向迁移恢复。

**验收标准**

- 使用同时包含浏览器上传、SFTP 取回和作业产物的实例做真实恢复。
- 明确哪些媒体可从源服务器重取、哪些必须备份。
- 定义 SFTP 缓存保留期、磁盘水位线和告警。
- 使用包含“批次文件原属普通组合”的存量库演练迁移、失败回滚和反向迁移。

### 4.10 OPS-03：作业队列与超时语义不足

**证据**

- 每次提交直接建行并投池，没有队列深度或用户配额限制：`apps/jobs/executor.py:347-387`。
- 超时主要更新状态并调用 `future.cancel()`：`apps/jobs/monitor.py:75-80`。
- RUNNING 作业的 `cancel()` 可能返回 False，worker 仍继续计算和写盘。
- 重启自愈主要处理 `running`，需验证 `pending` 的终态收敛。

**影响**

过载时资源持续累积；界面显示失败但后台仍在运行；重启后可能留下长期无终态的作业。

**验收标准**

- 增加全局和单用户队列上限，超限返回明确 429/503。
- 验证超时后 worker 确实退出，或明确宣告“只停止等待，不取消计算”的产品语义。
- 重启后 `pending` 和 `running` 都能收敛到确定终态。
- 验证坏池、内存不足和连续过载后能恢复。

### 4.11 PERF-01：20 人性能未闭环

**证据**

- 20 人并发下作业提交稳态中位约 1.7 秒：`docs/reference/perf-baseline-2026-10-24-dual-profile.md:64-73`。
- 后续载荷优化完成，但目标 Linux 复测未跑、门禁阈值未定：同文件 `137-142`。
- 数据来自单机/WSL，不能外推真实局域网容量：同文件 `151-156`。

**影响**

当前改动后的容量未知，正式版无法承诺 20 人同时使用时的响应和稳定性。

**验收标准**

- 在目标 Linux、独立客户端、固定夹具和冷热协议下复测。
- 批准 browse、作业提交、轻请求劣化、错误率、内存和磁盘水位线。
- 至少覆盖 20 并发 + 上传 + 导出 + SFTP 下载的组合场景。
- 不把大文件真实导出耗时直接放进 CI。

### 4.12 UX-01：错误态、开发中入口与文档状态未收口

**证据**

- 分析页文件列表失败被静默吞掉，用户看到“请先上传”：`frontend/src/pages/analysis/AnalysisPage.vue:3,64-72`。
- 顶栏保留禁用“搜索（开发中）”：`frontend/src/components/layout/Topbar.vue:26-36`。
- 最近九项增强的文档同步曾因并行修改未完成：`docs/tasks/todo.md:2566-2568`。
- 功能卡仍写 `Only Fail`，代码实际使用 `total_fail_count`：`docs/intro/.vitepress/theme/features/data.ts:50`、`frontend/src/pages/data/components/browser/browserColumns.ts:104-114`。

**影响**

用户无法区分“没有数据”和“请求失败”；正式版暴露未完成入口；文档与真实口径漂移。

**验收标准**

- 拦截 `/files/options/` 返回 401/403/500，页面必须显示对应错误和重试入口。
- 移除或正式实现禁用搜索入口。
- 最近九项增强各有 feature id、指南说明和验收用例。
- 明确 1.0 的最小视口；若不支持 420px 手机形态，应写明，而不是留下半适配布局。

### 4.13 SEC-02：SFTP 目标边界待确认

**证据**

- 普通用户可直接提交任意 host/port 并立即建连：`apps/sftp/views.py:142-159,204-212`。
- 序列器主要限制端口范围，没有目标 allowlist 或解析后地址检查。

**影响**

服务器可被普通用户用于探测内网或访问仅服务器可达的 SFTP/SSH 服务。若产品本来就允许任意 SFTP 地址，这属于明确接受的安全姿态，而不是单纯编码错误。

**验收标准**

- 由负责人确认是否允许普通用户连接任意主机。
- 若不允许，增加管理员 allowlist、DNS 解析后地址校验和重绑定/重定向绕过测试。
- 无论选择哪种方案，都写入 1.0 安全边界说明。

### 4.14 OPS-04：可运维性不足

**证据**

- metrics 为进程内短窗采样：`apps/common/metrics.py:71-94`。
- Electron 日志持续追加，未发现统一轮转策略：`electron/main.ts:85-95`。
- 未找到告警、值班和发布责任人制度。

**影响**

故障不能提前发现，重启后历史指标丢失，磁盘可能被日志或缓存缓慢占满。

**验收标准**

- 日志轮转和保留期。
- 磁盘、备份失败、503 过载、服务不可用的告警。
- 发布、回滚、备份恢复和 SFTP 密钥管理的责任人表。

### 4.15 REL-02：签名与更新策略

**证据**

- 未配置代码签名：`electron-builder.yml:84-87`。
- `publish: null`，无 autoUpdater：`electron-builder.yml:124-125`。

**影响**

公网下载可能触发 SmartScreen；版本更新依赖人工分发。若主要面向内网二十人和共享盘分发，可以不作为 1.0 硬阻塞。

**验收标准**

- 发布产物提供 SHA-256 校验。
- 明确手动升级频率、公告责任人和失败回退方式。
- 若转公网分发，再评估代码签名和自动更新。

### 4.16 QA-04：并发删除 + 上传的残余写竞争（已签认）

- **证据**：2026-11-28 四槽池 `data/combine.spec.ts` 的 22 文件上传与 finally 的逐文件 DELETE 并发，
  `/api/v1/upload/` 500 + `database is locked`；traceback `apps/datafiles/views/file_views.py:441`
  → `apps/datafiles/views/import_coordinator.py:173`。
- **根因**：`import_or_refresh_file` 在 WAL 下先读后写，另一连接提交后升级写锁得到
  `SQLITE_BUSY_SNAPSHOT`，`busy_timeout` 不覆盖这一种。
- **处置**：e2e 侧已改为等全部上传注册完成再断言/清理（`combine.spec.ts`）；
  产品侧并发写竞争留作 1.0 已知限制（P1），后续修复必须带「并发 DELETE + 上传」的后端回归。
- **升级条件**：Batch A 出口四槽全量若再出现 upload 500 / `database is locked`，升 P0 并在本批补产品修复。

## 5. 1.0 发布门禁建议

### 5.1 范围冻结门

- 1.0 feature id 清单完成。
- 所有 P0 问题修复并通过回归。
- 开发中能力统一标识，未实现入口移除。
- 文档、关于页、版本铃铛和功能矩阵口径一致。
- 最小视口、服务器拓扑和 SFTP 目标边界完成决策。

### 5.2 RC 技术门

在同一个干净 RC SHA 上执行：

```bash
git status --porcelain
node scripts/prepush-history-check.mjs

python manage.py test --verbosity=1

cd frontend
npx vitest run
npm run lint:e2e
npm run build
node ../scripts/intro/check.mjs
cd ..

node scripts/e2e_pool.mjs --slots=4
```

通过标准：

- 后端全套通过；已知时序 flake 修复或有明确根因与签认。
- vitest、build、lint:e2e、intro-check 全部通过。
- 全量池零真红、零未决；退化指标满足重新批准的 RC 阈值。
- skip 清单逐项签认。
- 门禁结论取日志末尾 `RESULT:`，CI 取 job `conclusion`，不取管道退出码或 `gh run watch` 末尾符号。

### 5.3 目标环境门

**Linux 服务器**

- 全新安装、迁移、首启管理员、Host 校验、权限对照。
- 服务崩溃自愈、SIGTERM、中文字体导出、SPA 深链刷新。
- 备份恢复、升级、回滚。
- 20 人并发性能测试。
- SFTP 下载路径安全测试。

**Windows 桌面包**

- `npm run dist:win` 成功。
- UI、关于页、更新说明、安装包版本一致。
- 干净 VM 首启、核心业务、导出、崩溃恢复。
- 旧版升级、两种卸载选择、重装数据保留。
- 产物 SHA-256 归档。

### 5.4 GA 签署门

- 零 P0、零未签认 P1。
- RC tag、测试证据、安装包、服务器验收记录齐全。
- 回滚包和回滚步骤经过演练。
- 发布说明、已知限制和责任人确认。
- 发布后观察期和回退触发条件明确。

## 6. 建议实施顺序

### 阶段 1：安全与正确性

1. 修复 SFTP 下载路径围栏。
2. 完成或移除批次 Excel 假按钮。
3. 统一 CP 散点与矩阵 low-CPK 口径。
4. 修复作业超时与重启终态问题。
5. 完成备份恢复和迁移演练。

### 阶段 2：范围与发布治理

1. 冻结 1.0 feature 清单。
2. 统一发布状态和文档。
3. 移除或实现开发中入口。
4. 确定服务器拓扑、SFTP 边界、最小视口。
5. 建立 RC tag 和发布签署表。

### 阶段 3：验证与交付

1. 重定并接入测试池阈值。
2. 在干净 RC 上跑完整技术门。
3. 完成 Linux 服务器和 Windows 安装包验收。
4. 完成 20 人性能复测。
5. 归档全部证据后发布 GA。

## 7. 需要负责人拍板的事项

1. 1.0 是否纳入当前所有已实现但标注“开发中”的能力。
2. 服务器最终采用 systemd 直出，还是 nginx TLS + 后端；线上事实与部署文档以哪个为准。
3. 普通用户是否允许连接任意 SFTP 主机。
4. 浏览器上传的媒体文件是否必须纳入备份。
5. 1.0 的最小支持视口是否为桌面端。
6. 20 人性能的 P95、错误率、内存和磁盘水位线。
7. 是否需要代码签名和自动更新，还是继续内网手动分发。

## 8. 最终判断

**当前项目适合进入 RC，不适合直接发布 1.0。**

主要差距已经不是产品功能数量，而是：

- 少量但明确的正确性和安全问题；
- 发布范围、版本和文档状态不统一；
- 测试门禁与最终证据不闭环；
- Windows 安装包、Linux 服务器、备份恢复和 20 人性能尚未完成同一 RC SHA 上的验收。

建议在 1.0 前暂停新增功能，集中完成上述收口工作。
