# 批次 D：1.0 RC 验收门与 GA 签署（QA-02 / QA-03 / OPS-01 / OPS-02 / PERF-01）

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在固定的 `v1.0.0-rc.1` SHA 上完成全量测试、Windows 真安装包、Linux 服务器、备份恢复与迁移演练、20 人性能验收，并形成可签署的 GA 证据包。

**Architecture:** 本批**不改产品代码**。D1 冻结 SHA 并跑技术门；D2/D3/D4/D5 分别产出 Windows、Linux、备份/迁移、性能证据；D6 汇总签署。任何产品缺陷都退回批次 A/B/C 修复，重新出 RC（`rc.2`），不得在验收批里热改代码。

**Tech Stack:** Django test runner、Vitest、Playwright slot 池、electron-builder NSIS、systemd/nginx、`scripts/perf_load20.py`。

**Spec:** `docs/reference/release-readiness-1.0.md`（§5 发布门禁、QA-02 §4.6、QA-03 §4.7、OPS-01 §4.8、OPS-02 §4.9、PERF-01 §4.11、GA §5.4）

**上级计划:** `docs/superpowers/plans/2026-11-28-release-readiness-1.0.md`

**前置:** 批次 C 出口全绿；`v1.0.0-rc.1` 指向待验收的固定 SHA；工作树干净。

## 本批 Global Constraints

- **固定 SHA**：D1 第一步记录 `git rev-parse v1.0.0-rc.1^{commit}`；后续所有证据必须标注同一 SHA。SHA 变了，D1 全部重跑。
- **门禁判绿取日志本体**：`RESULT:`、`Ran … / OK`、`结论 MEASURED`、CI `conclusion`；不取 `$?`/`tail` 退出码。
- **不并跑**：技术门期间不跑另一套测试、不构建、不压测；池跑完释放端口。
- **不改代码**：D 批只允许写证据/台账；发现缺陷 → 停批、回对应批次修、出 `rc.2`。
- **证据不入库**：`tasks/release-1.0/<rc>/` 本机归档；仓库只提交 `docs/reference/release-evidence-<version>.md` 签署摘要。
- **不做破坏性操作**：迁移反向演练只在一次性副本上做；生产/共享库不试回滚。

---

## Task D1：QA-02——固定 SHA 的全量技术门与证据归档

**Files:**
- Create: `tasks/release-1.0/rc.1/**`（本机证据，gitignored）
- Create: `docs/reference/release-evidence-1.0.0-rc.1.md`（签署摘要，入库）

**Interfaces:**
- Produces: 固定 SHA、后端全套日志、vitest/build/lint/intro 日志、四槽池 `merged.json`、skip 清单与复跑判级。

- [ ] **Step 1：冻结 SHA 并确认环境**

Run:
```bash
git status --porcelain
git rev-parse v1.0.0-rc.1^{commit}
git log --oneline -1
```
Expected: 工作树无输出；SHA 与 `tasks/release-1.0/rc.1/tag.txt` 中记录的 RC SHA 一致。

确认没有孤儿后端/预览进程与占用端口：
```bash
netstat -ano | grep LISTENING | grep -E ':(8000|3000|210[0-9][0-9]|220[0-9][0-9])\b' || true
```
Expected: 无输出；有则先按进程树清理（`taskkill /PID <pid> /T /F`），再继续。

- [ ] **Step 2：建证据目录并跑历史自检**

Run:
```bash
mkdir -p tasks/release-1.0/rc.1
node scripts/prepush-history-check.mjs | tee tasks/release-1.0/rc.1/prepush.log
tail -5 tasks/release-1.0/rc.1/prepush.log
```
Expected: 末行 `RESULT: PASS`。

- [ ] **Step 3：后端全套（唯一一次，不并跑）**

Run:
```bash
python manage.py test --verbosity=1 2>&1 | tee tasks/release-1.0/rc.1/backend.log
tail -20 tasks/release-1.0/rc.1/backend.log
grep -cE '^(FAIL|ERROR):' tasks/release-1.0/rc.1/backend.log
```
Expected: 末行 `OK (skipped=N)`；`grep -c` 输出 `0`。记录 `Ran N tests` 与 `skipped=N`。

单独取证「坏池 / 内存不足 / 连续过载后能恢复」：
```bash
python manage.py test apps.jobs.tests_jobs apps.jobs.tests_jobs_sftp test.backend.test_admission --verbosity=1 2>&1 | tee tasks/release-1.0/rc.1/ops-recovery.log
```
Expected: `OK`；坏池走同步降级/丢弃、准入在过载后能重新放行，均在这三个模块的既有判据内。

- [ ] **Step 4：前端三件套与介绍书**

Run:
```bash
cd frontend
npx vitest run 2>&1 | tee ../tasks/release-1.0/rc.1/vitest.log
npm run lint:e2e 2>&1 | tee ../tasks/release-1.0/rc.1/lint-e2e.log
npm run build 2>&1 | tee ../tasks/release-1.0/rc.1/build.log
cd ..
node scripts/intro/check.mjs | tee tasks/release-1.0/rc.1/intro-check.log
```
Expected: vitest `Tests … passed`；lint 无诊断；build 成功；`INTRO-CHECK PASS`。

- [ ] **Step 5：四槽全量池**

Run（6–8 分钟；期间只读代码/写文档）：
```bash
node scripts/e2e_pool.mjs --slots=4 2>&1 | tee tasks/release-1.0/rc.1/pool.log
```
Expected: 末尾 `结论 MEASURED`；`门禁硬门槛未过` 不出现；复跑判级 `悬而未决 0`。把产物复制归档：
```bash
cp tasks/e2e-pool/latest/merged.json tasks/release-1.0/rc.1/merged.json
```
核对 `merged.json`：
```bash
node -e "const j=require('./tasks/release-1.0/rc.1/merged.json'); console.log(JSON.stringify({verdict:j.verdict, specs:j.specs, gate:j.gate, recheck:j.recheck && {confirmed:j.recheck.confirmed.length, loadFlakes:j.recheck.loadFlakes.length, unresolved:j.recheck.unresolved.length}}, null, 2))"
```
Expected: `verdict=MEASURED`；`gate.hard=[]`；`unresolved=0`。

- [ ] **Step 6：skip 清单逐项签认**

Run:
```bash
grep -nE 'skipped|skipUnless|SKIP' tasks/release-1.0/rc.1/backend.log | head -50
```
把每条 skip 的原因填入证据文档的「skip 签认」表；不允许用「非本批引入」代替产品正确性判断。已知 `SampleData` 缺失类 skip 在 CI 是预期，但 RC 机器上必须先 `python scripts/restore_sample_data.py --all --apply` 再跑，禁止以缺料 skip 冒充通过。

- [ ] **Step 7：写证据摘要**

Create `docs/reference/release-evidence-1.0.0-rc.1.md`:

```markdown
# LQ-DataPrase 1.0.0-rc.1 验收证据

- RC SHA：`<填写 D1 Step 1 的 SHA>`
- 验收日期：2026-11-28
- 证据目录：`tasks/release-1.0/rc.1/`（本机，不入库）

## 技术门

| 档 | 命令 | 判据行 | 结论 |
|---|---|---|---|
| push 历史自检 | `node scripts/prepush-history-check.mjs` | `RESULT:` | |
| 后端全套 | `python manage.py test --verbosity=1` | `Ran N / OK (skipped=M)` | |
| 前端单测 | `npx vitest run` | `Tests N passed` | |
| e2e 类型 | `npm run lint:e2e` | 无诊断 | |
| 构建 | `npm run build` | 成功 | |
| 介绍书 | `node scripts/intro/check.mjs` | `INTRO-CHECK PASS` | |
| 四槽池 | `node scripts/e2e_pool.mjs --slots=4` | `MEASURED` / `gate.hard=[]` | |

## skip 签认

| # | 文件::用例 | skip 原因 | 签认人 | 结论 |
|---|---|---|---|---|
| 1 | | | | |

## 回归说明

（已知 flake / 复跑判级 / 未决项；没有就写“无”。）

## 签署

- 测试负责人：
- 应用负责人：
- 日期：
```

- [ ] **Step 8：提交证据摘要**

```bash
git add docs/reference/release-evidence-1.0.0-rc.1.md
git commit -m "docs(release): record 1.0.0-rc.1 technical gate evidence"
```

---

## Task D2：QA-03——Windows 真安装包生命周期验收

**Files:**
- 证据：`tasks/release-1.0/rc.1/windows/**`（截图、哈希、安装日志）

**Interfaces:**
- 产物：`out/LQ-DataPrase-1.0.0-rc.1-Setup.exe` 与 `out/LQ-DataPrase-1.0.0-rc.1-win.zip`
- 哈希：`out/SHA256SUMS.txt`

- [ ] **Step 1：构建安装包并记哈希**

Run:
```bash
npm run dist:win 2>&1 | tee tasks/release-1.0/rc.1/dist-win.log
ls -l out/LQ-DataPrase-1.0.0-rc.1-Setup.exe out/LQ-DataPrase-1.0.0-rc.1-win.zip
node scripts/hash-release-artifacts.mjs | tee tasks/release-1.0/rc.1/windows/SHA256SUMS.txt
```
Expected: 两个产物存在，Setup 约 220–250MB；`SHA256SUMS.txt` 两行 64 位十六进制哈希。

- [ ] **Step 2：干净 Windows VM 首装**

前置：一台未装过本应用的 Windows 10/11 VM；准备一个可登录账号、一个可连接 SFTP 靶机（或负责人指定的测试 SFTP）。

逐项执行并截图：
1. 运行 `Setup.exe`，安装到默认目录；安装器不报错。
2. 首启：窗口打开，后端启动；登录后顶栏徽标显示 `v1.0.0-rc.1`；关于对话框版本一致。
3. 上传一个 CSV → 数据管理可见 → 查看数据可加载。
4. 单文件分析：直方图/CPK 有数据；切换 dark / light 主题各看一次。
5. 导出：查看数据 Excel 走作业并下载；批次良率 Excel 下载可打开的 xlsx。
6. SFTP：连接靶机 → 浏览目录 → 目录下载完成并注册批次。
7. 杀进程恢复：任务管理器结束 Python 后端进程；等待 Electron 自动重启后端；页面轮询恢复，无需重启应用。
8. 旧版升级：先装 v0.9.0，登录并上传一个文件；再运行 RC 安装包覆盖升级；确认数据库、媒体文件、登录状态与批次均在。
9. 卸载选择「保留数据」→ 重装 → 数据仍在（DB / `%APPDATA%\LQ-DataPrase` / media / logs / secret.key）。
10. 卸载选择「删除数据」→ 确认 `%APPDATA%\LQ-DataPrase` 被清理。

- [ ] **Step 3：记录**

在 `docs/reference/release-evidence-1.0.0-rc.1.md` 追加：

```markdown
## Windows 安装包

- 产物：`out/LQ-DataPrase-1.0.0-rc.1-Setup.exe`
- SHA-256：`<粘贴>`
- VM：Windows <版本 / 干净快照名>
- 首装 / 升级 / 两种卸载 / 重装：全部通过（截图在 `tasks/release-1.0/rc.1/windows/`）
- 例外：无
```

- [ ] **Step 4：提交**

```bash
git add docs/reference/release-evidence-1.0.0-rc.1.md
git commit -m "docs(release): record Windows installer acceptance"
```

---

## Task D3：OPS-01——目标 Linux 服务器验收

**Files:**
- 证据：`tasks/release-1.0/rc.1/linux/**`

- [ ] **Step 1：按 C6 拓扑全新安装**

在目标 Linux（Ubuntu 22.04/24.04）按 `docs/reference/server-deployment.md` §9.1 安装：代码、`.venv`、`deploy/lqdp.service`、`deploy/server.env.example`、`deploy/nginx-lqdp.conf.example`、证书、systemd 单元、备份 timer。装完先跑 §1.2 的中文字体自检。

- [ ] **Step 2：逐项验收**

| # | 项目 | 命令 / 操作 | 通过判据 |
|---|---|---|---|
| 1 | 服务 | `systemctl is-active lqdp nginx` | 两者 `active` |
| 2 | 健康 | `curl -fsS http://127.0.0.1:8000/api/v1/health/` | 200 |
| 3 | TLS | `curl -kfsS https://<host>/api/v1/health/` | 200，证书链正确 |
| 4 | 登录 | 浏览器登录 | 进入仪表板，顶栏 `v1.0.0-rc.1` |
| 5 | 上传 | 浏览器上传 CSV/ZIP | 列表出现，解析 ready |
| 6 | 分析 | 打开直方图 / 晶圆 / 相关性 | 有数据，console 0 错误 |
| 7 | 中文导出 | 导出含中文标题的图表/报表 | 无豆腐块 |
| 8 | SPA 深链 | 浏览器直接刷新 `/analysis` | 页面渲染分析页，不是 404 |
| 9 | 崩溃自愈 | `systemctl kill -s SIGKILL lqdp; sleep 6` | 服务自动 `active`，health 200 |
| 10 | 优雅停机 | `systemctl kill -s SIGTERM lqdp; sleep 3` | 日志有优雅关闭，无 traceback |
| 11 | 迁移 | `manage.py migrate --check` | 退出 0 / 无未应用迁移 |
| 12 | 备份 | `systemctl start lqdp-backup.service`、`lqdp-backup-media.service` | 两个 journal 有成功行，产物在 `/srv/lqdp-backup` |
| 13 | 升级 | 从 v0.9.0 起服 → 按 §9.4 升级到 RC | 版本徽标/health/业务全绿 |
| 14 | 回滚 | 按 §9.4 回退到 v0.9.0 再升回 RC | 数据未丢，回滚步骤可复现 |

- [ ] **Step 3：记录并提交**

把每项结果、关键命令输出与截图路径写入证据文档「Linux 服务器」一节：

```markdown
## Linux 服务器

- 拓扑：systemd `standalone.py`（127.0.0.1:8000）+ nginx TLS
- 主机 / 发行版 / Python：
- 字体自检输出：
- 14 项验收：全部通过（明细见 `tasks/release-1.0/rc.1/linux/`）
- 例外：无
```

```bash
git add docs/reference/release-evidence-1.0.0-rc.1.md
git commit -m "docs(release): record Linux server acceptance"
```

---

## Task D4：OPS-02——备份恢复与不可逆迁移演练

**Files:**
- 证据：`tasks/release-1.0/rc.1/restore/**`

- [ ] **Step 1：准备含三类媒体的实例**

在隔离数据目录（非生产）建实例，确保同时包含：
1. 浏览器上传的单文件（`media/data/<user>/single/`）；
2. SFTP 取回的批次文件（`media/data/<user>/batch/<batch>/`）；
3. 至少一个已完成作业的产物（`media/jobs/<job_id>/`）。
记录每类的 `DataFile` id、文件绝对路径与大小。

- [ ] **Step 2：备份 → 破坏 → 恢复**

Run（隔离目录；不要指向真实 `~/LQ-DataPrase`）：
```bash
python manage.py backup_db --dest tasks/release-1.0/rc.1/restore/db
python manage.py backup_media --dest tasks/release-1.0/rc.1/restore/media
# 停服后把隔离实例的 MEDIA_ROOT 与 db.sqlite3 移走（模拟丢失）
# 恢复：先放回 db 快照与 secret.key / system_config.json，再展开 media 归档
tar xzf tasks/release-1.0/rc.1/restore/media/media-<stamp>.tar.gz -C <实例根>
```
恢复后逐项验证：
- 三类 `DataFile` 行的 `file_path` 都能在盘上找到；
- 打开浏览器上传文件、SFTP 批次、作业产物下载均成功；
- 备份归档的 `sha256=` 与 `SHA256SUMS` 记录一致。

- [ ] **Step 3：迁移与反向演练（只在一次性副本）**

1. 复制一份包含「批次文件原属普通组合」的存量库到临时目录；
2. 在副本上从 `datafiles 0008` 迁到最新（`migrate`），验证文件归属/组合类型/标签；
3. 在**另一个**一次性副本上执行 `migrate datafiles 0008`，确认 `0009` 不可逆；记录生产回滚只能靠 `backup_db` 快照，不靠反向迁移；
4. 删除两个副本。

- [ ] **Step 4：记录并提交**

```markdown
## 备份恢复与迁移

- 备份命令：`backup_db` + `backup_media`（均成功，哈希核对一致）
- 恢复后三类媒体：浏览器上传 / SFTP 取回 / 作业产物全部可读
- `0009` 正向迁移：通过；反向迁移：不可逆，已确认回滚走 DB 快照
- 证据：`tasks/release-1.0/rc.1/restore/`
```

```bash
git add docs/reference/release-evidence-1.0.0-rc.1.md
git commit -m "docs(release): record backup restore and migration drills"
```

---

## Task D5：PERF-01——目标 Linux 上 20 人性能验收

**Files:**
- 证据：`tasks/release-1.0/rc.1/perf/**`

**建议门限（执行前由负责人签认，签认后写入本节）：**

| 指标 | 门限 |
|---|---|
| browse（dashboard / files）P95 | ≤ 1500ms |
| 作业提交稳定态 P95 | ≤ 3000ms |
| 重活期间轻请求劣化 | ≤ 2× 基线 P95 |
| 错误率（5xx / 连接失败） | < 1% |
| 后端峰值 RSS | ≤ 4GB |
| 服务器磁盘可用 | ≥ 20% |

- [ ] **Step 1：起隔离后端（目标 Linux，不碰生产库）**

Run:
```bash
LQDP_E2E_SLOT_DIR=test/perf-data DJANGO_SETTINGS_MODULE=config.settings.e2e_slot \
  .venv/bin/python manage.py runserver 0.0.0.0:21099 --noreload
```
（目标机没有 Node 也能跑；压测脚本只打 HTTP。）

- [ ] **Step 2：独立客户端跑 mixed + heavy**

Run（客户端机器；先跑一轮 warmup）：
```bash
python scripts/perf_load20.py --base http://<server>:21099 --users 20 --rounds 6 \
  --warmup 1 --out tasks/release-1.0/rc.1/perf/mixed.json
python scripts/perf_load20.py --base http://<server>:21099 --users 20 --rounds 6 \
  --heavy job --job-submits 2 --compare tasks/release-1.0/rc.1/perf/mixed.json \
  --out tasks/release-1.0/rc.1/perf/heavy-job.json
python scripts/perf_load20.py --base http://<server>:21099 --users 20 --rounds 6 \
  --heavy upload --out tasks/release-1.0/rc.1/perf/heavy-upload.json
python scripts/perf_load20.py --base http://<server>:21099 --users 20 --rounds 6 \
  --heavy export --out tasks/release-1.0/rc.1/perf/heavy-export.json
```
Expected: 每份 JSON 有 P50/P95/max、错误数；`--compare` 打印 P95 倍数。

- [ ] **Step 3：SFTP 下载组合场景**

在 `mixed` 跑的同时，用另一个账号在浏览器执行一次目录下载（真实 SFTP 靶机），记录：
- 下载是否完成、进度条是否前进；
- 同期轻请求是否出现 503 `server_busy` / 超时；
- 后端 RSS 峰值与磁盘增长。

- [ ] **Step 4：比对门限并记录**

把四份 JSON 的关键值与门限表比对，写入证据文档：

```markdown
## 20 人性能（目标 Linux）

- 服务器：<CPU/RAM/磁盘/OS>；客户端：<独立机器>
- 夹具：`Data/SampleData` 固定批次（记录文件名与大小）
- browse P95：；作业提交稳定态 P95：；重活劣化：；错误率：；峰值 RSS：；磁盘可用：
- 结论：满足 / 不满足（不满足项与处置）
- 证据：`tasks/release-1.0/rc.1/perf/`
```

```bash
git add docs/reference/release-evidence-1.0.0-rc.1.md
git commit -m "docs(release): record 20-user performance acceptance"
```

---

## Task D6：GA 签署门

**Files:**
- Modify: `docs/reference/release-evidence-1.0.0-rc.1.md`
- Modify: `frontend/package.json` / `package-lock.json` / `pyproject.toml`（仅 GA 时）
- Modify: `docs/reference/release-1.0-scope.md`（GA 版本与 SHA）

- [ ] **Step 1：核对 GA 条件**

逐项确认（全部为“是”才继续）：

- [ ] 零 P0 未修；零未签认 P1。
- [ ] D1 技术门全绿，skip 全部签认。
- [ ] D2 Windows 首装/升级/两种卸载/重装全通过。
- [ ] D3 Linux 14 项全通过（含崩溃自愈、SIGTERM、字体、SPA 深链、迁移、升级、回滚）。
- [ ] D4 备份恢复与迁移演练通过，回滚路径可复现。
- [ ] D5 性能门限由负责人签认。
- [ ] 回滚包（上一版安装包 + `backup_db` + `backup_media`）已归档并演练。
- [ ] 发布说明、已知限制、责任人、观察期与回退触发条件明确。

- [ ] **Step 2：观察期与回退触发**

在证据文档写明：
- 观察期：GA 后 7 天。
- 回退触发：出现数据丢失/损坏、认证绕过、批量导出失败率 > 5%、服务器不可用 > 10 分钟且无法自愈、或任一 P0 级缺陷。
- 回退动作：按 `server-deployment.md` §9.4 回退代码与 dist，按 `backup_db` 快照回退库；桌面端回退到上一版安装包。

- [ ] **Step 3：GA 版本与 tag（负责人签署后）**

Run:
```bash
cd frontend && npm version 1.0.0 --no-git-tag-version
cd .. && # 编辑 pyproject.toml 为 1.0.0
python manage.py test test.backend.test_version_single_source --verbosity=1
npm run intro:build && node scripts/intro/check.mjs
git status --porcelain
```
Expected: 版本守卫 OK；介绍书 PASS；工作树只含版本相关改动。提交后：

```bash
git add frontend/package.json frontend/package-lock.json pyproject.toml docs/intro
git commit -m "chore(release): promote 1.0.0"
git tag -a v1.0.0 -m "LQ-DataPrase 1.0.0"
```
（push 与分发由负责人决定；本计划不自动 push。）

- [ ] **Step 4：签署表**

在证据文档补：

```markdown
## GA 签署

| 角色 | 姓名 | 结论 | 日期 |
|---|---|---|---|
| 测试负责人 | | 通过 / 拒绝 | |
| 应用负责人 | | 通过 / 拒绝 | |
| 运维负责人 | | 通过 / 拒绝 | |
| 产品负责人 | | 通过 / 拒绝 | |

观察期：2026-11-29 ~ 2026-12-06；回退触发与动作见上。
```

- [ ] **Step 5：最终提交**

```bash
git add docs/reference/release-evidence-1.0.0-rc.1.md docs/reference/release-1.0-scope.md
git commit -m "docs(release): sign off 1.0 GA evidence"
```

---

## 批次 D 出口

- [ ] 证据文档五节齐全：技术门、Windows、Linux、备份/迁移、性能。
- [ ] 所有 skip 有签认；所有例外有负责人签字。
- [ ] `v1.0.0-rc.1` 证据对应同一 SHA；GA 版本与 tag 在同一提交上。
- [ ] 回滚包与步骤可复现。
- [ ] 工作树干净，未 push、未改 git config。

至此 `docs/reference/release-readiness-1.0.md` 的 14 项发现全部闭环：P0 代码在批次 A，发布治理与 UX 在批次 B，运维加固在批次 C，验收证据与 GA 签署在批次 D。
