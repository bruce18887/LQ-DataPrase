# 测试分层与门禁节奏

本文是「一次改动该跑哪一档验证」的**唯一事实来源**，被 git 跟踪。`.claude/CLAUDE.md` 与 `AGENTS.md`
只做入口指向本文，不复制正文（避免双份漂移）。判据表的实现是 `scripts/affected-rules.mjs`，
由 `frontend/test/unit/e2eAffectedDecide.spec.ts` 钉住——**改判据只需跑 vitest，不需要开浏览器**。

设计 rationale 与存量普查在 `docs/superpowers/specs/2026-09-26-e2e-tier-and-affected-gate-design.md`、
`docs/reference/e2e-tier-triage.md`；本文只写**当下该执行什么**。

## 1. 该跑哪一档

| 时机 | 命令 | 实测成本 |
|---|---|---|
| 每批 commit 前 | `cd frontend && npm run test:e2e:affected` | 模块档 = 该模块的 spec 数（2026-10-21 实测 analysis 档 36 文件 / 加权 588s / 计划 3 slot）；无门禁 ~3s |
| 改门禁判据 / 阈值 / 图标判据 | `npx vitest run` | 0.6s |
| 功能收口、FF 并入本地 master 前 | `node scripts/e2e_pool.mjs --slots=4` + 后端全套 | 约 10–13min（612 例、无权重分桶）+ 后端 |
| 全量兜底轮（**手动，未注册 automation**） | `node scripts/e2e_nightly.mjs` | 同上（前置不过则 SKIPPED；触发者与产物落点见 §8） |
| GitHub CI | 自动 | 后端全套 + build + vitest + lint:e2e，**刻意不跑 Playwright** |

硬口径：

- **看到 `NO AFFECTED TESTS` 不等于绿灯**，它表示本轮没有测试承重；快门禁会同时打印 `note:`
  说明那部分改动由哪条通路验证（CI、打包期图标工具、门禁编排器各有各的通路）。
- **判绿/红取日志末尾的 `RESULT:` 行，不取 `$?`**（2026-10-20 实测：`… 2>&1 | tail -45`
  的退出码是 `tail` 的，于是「exit 0」与「FAILED (failures=1)」出自同一条命令）。
  affected 门禁把每档结果打成 `档: <name> ok|FAIL|SKIP|ABORTED` + 末行 `RESULT:`，
  故意放最后 —— 任何 `tail -N` 的窗口都盖不住它。非要读退出码就 `| tee` 或 `set -o pipefail`。
- **CI 侧同一个口径：判绿取 run/job 的 `conclusion`，不取 `gh run watch` 末尾的 `X` 行**（2026-10-25 实测）。
  `watch` 结尾会把 problem matcher 抓到的每条 `::error::` 注解打成一个两行块
  （第一行 `X <消息>`，第二行 `<job 名>: <文件路径>#<行号>`），
  而**后端用例里有故意抛的模拟异常**，它们在通过的用例里照样生成注解：
  `apps/jobs/tests_jobs.py:489` 让 `os.makedirs` 抛 `OSError('read-only filesystem')`
  （那条断言的是「进度写不进去也不能让导出失败」）、`test/backend/test_sftp_guards.py:167`
  抛 `OSError('boom')`（批量下载里坏掉那一个）。这两处所在的那轮 run `40175066760`
  真实结论是 `conclusion=success`、两个 job 全绿 —— 看着却像红。
  取法只认结论：`gh run view <id> --json status,conclusion,jobs --jq '.jobs[] | "\(.name): \(.conclusion)"'`。
  **分辨真假**：注解指的那行如果是 `raise`（模拟外部失效）就是噪音，如果是断言失败/traceback 终点才算红。
  ⚠ 这坑还有第二层：`gh run watch … | tail -N` 的退出码是 `tail` 的，上面那条 `$?` 口径在这里原样复现，
  于是「打完 `X` 又退 0」= 两个假信号叠成一次误判，别拿它当结论。
- **每一档都会执行**：`planStages()` 只由改动集决定，签名里没有退出码，所以一档红改不了
  后面跑什么（旧写法 `code ||= runPool('')` 在 code 已非零时连右值都不求值，后端一红
  整条 T3 根本没启动，日志只剩一个非零码，读起来像「跑到浏览器那档才失败」）。
  该跑的档**跑不了**（如 `python` 无 pytest）判 `ABORTED` → `RESULT: FAIL`，不再 print 完就退 0；
  只有显式 `--no-backend` 记成 `SKIP` 且不拦绿，但它必须出现在结论行里。
- **门禁打印的命令必须就是执行的命令**（2026-10-21 修）：旧 `runPool()` 把文件表只拼进
  `printCmd`，`cmd` 永远是裸的 `--slots=auto` ⇒ 「命中模块档」其实一直在跑 75 文件全量
  （实测：打印 `-- e2e/analysis`，池自己却说 `文件 75 · 计划 slot 4`）。分层节奏表里的成本口径
  与「改一个页面只测那个页面」的选例判据，那时全都只存在于打印里。现在命令由纯函数
  `poolCmd()` 构造、目录由 `expandPoolFiles()` 先摊成 spec 文件（给池目录它查不到权重，
  `autoSlots` 会退回 1 slot 串行），两者都由 vitest 钉住。
  **验这一步的判据是池自己打印的「文件 N」**（N 应等于选中模块的 spec 数），不是门禁的命令行；
  展开后为空（目录改名/读不到）判 `POOL ABORTED` 退 1，绝不留空文件表去静默跑全量。
- **并行度只有 `--slots` / `E2E_SLOTS` 一个旋钮**，不要手改 playwright 的 `workers`。
  判据是**打印出来的实际 slot 数与加权总量**，不是命令行写了什么：缺 `tasks/e2e-nightly` 产物时
  按文件数均分到各 slot（日志标注「无夜跑 JSON ⇒ 按文件数均分」）；权重表不完整时，
  有实测的文件走 LPT，无权重文件按桶内文件数轮转（日志标注「N/M 文件无权重」）。
  两种情况都不会退回串行，但分桶不如完整 LPT 均衡；想拿回时长权重，
  跑前把父检出的 `tasks/e2e-nightly` 拷进当前树。
- **e2e 与后端套件的落盘面已分开（2026-10-16）**：e2e 的库 / `MEDIA_ROOT` / 临时区由
  `config.settings.e2e_slot` 指认（串行 = `test/e2e-data`，池 = 各 slot 自己的目录），后端套件由
  `config.settings.unit` 指认（`test/unit-data`，`manage.py test` 默认走这档）。旧那条「绝不可并跑：
  共用 `media/` 与 `db.sqlite3`」的**根因**（两边都写仓库根 `media/`）已经消失，并**并跑已实测**
  （2026-10-24，同一棵树先 solo 再并发、两条命令逐字相同）：
  后端 `manage.py test test.backend apps.<13 个目录>` solo `Ran 1851 … OK (skipped=8) / 368.6s`，
  并发侧 **1851 例逐字相同、OK**，墙钟 417.2s（**+13%**）；
  e2e `--slots=2 -- e2e/settings e2e/analysis` solo 与并发**完全同构**（190 例 / 12.8min /
  3.57 vs 3.56 s/例 / `verdict=MEASURED` / 真红集合相同 / 负载抖动文件相同 / 零拒连 / 零崩池）
  ⇒ **并跑的验收判据是「红集合相等 + 例数相同」，不是「必须零红」**；这句从此算正式放行。
  ⚠ 两个别越过的边界：① 并跑只省「串起来等」的时间（墙钟取 max），别顺手把 `--slots` 一起抬高 ——
  崩池判据照旧（**看 commit，不看 available 内存**，见 §4）；② 实测覆盖的是「后端套件 + 池」，
  **不含** dev server 占着 `:8000/:3000` 的形态。
  跑完全量要释放端口。
  ⚠ 后端全量的 label **别手打 `apps.*`**：那不是合法标签，会当成模块名去 import，
  实测只跑 1104 例并带一条 `ModuleNotFoundError: No module named 'apps.*'` 的 error（看着像回归）。
  取法与夜跑同源：`scripts/e2e_nightly.mjs:129-136` 枚举 `apps/` 下每个目录成 `apps.<name>`。
- **落盘面要定期回收，大头在仓库外**：统一回收入口 `npm run clean`（报告，默认 dry-run）/
  `npm run clean:apply`（真删），底层 `scripts/test_data_gc.py`（引擎）+ `scripts/gc_categories.py`（注册表/选择器）。
  **手动触发，不挂 cron** —— 垃圾反复堆积的根因就是旧工具没有触发机制（槽 18 天内从 1.1GB 涨回 5GB）。
  五类：`test-data`（`C:\lqdp-e2e\slots` 池孤儿轮 + `test/e2e-data` + `test/unit-data`）、
  `artifacts`（out/dist/build/frontend-dist/electron-dist，可再生）、`caches`（.vite/.pytest_cache/`__pycache__` 等）、
  `scratch`（tasks 草稿 + 夜跑轮次 + 根 db 备份 + probe.local）、`electron`（**opt-in**：`--all` 或
  `--only electron` 才收，只清 Chromium 缓存子目录 —— userData 同时是 Django 数据根，media/secret.key 绝不碰）。
  护栏：默认 dry-run、白名单、真实数据禁区（`~/LQ-DataPrase` 整棵树拒绝）、龄限守卫（`--older-than-days` 不能为 0）、
  **被 git 跟踪的文件绝不删**（`tasks/e2e-nightly/LATEST.md` 靠 keep 白名单 + 跟踪守卫双重保护）。
  池自己只在**正常退出**时 `rmSync` 本轮目录（`e2e_pool.mjs:105,373,483`），崩池轮与被杀的会话必然留下孤儿。
  体积别按 `st_size` 加总：夹具是**硬链接**进每个 slot 的（`e2e_pool.mjs:113`），同一 inode 实测最多被 34 轮共享
  ⇒ 2026-11-11 实测 slots 表观 22.4GB 里只有 4.3GB 真占盘，全类合计「删完即掉」≈6.2GB。
  交叉核对用 `du -sh C:\lqdp-e2e\slots`（实测 4.4G ≈ 唯一 4440.8M）—— **du 按 inode 去重，连 `--apparent-size`
  也去重**，所以它核对的是「唯一」口径，复现不出表观 22.4GB（那是逐条目 `st_size` 不去重的朴素加总，只有回收器的「表观」列给）。
- **一条 bash 命令只跑一个 playwright 档位**（2026-11-13 实测立，起因见 `docs/tasks/lessons.md` 同日条目）：
  要跑多个档就分多次工具调用，**每次跑前 `netstat -ano | grep LISTENING` 确认那一档的端口空闲、跑后核对日志末尾的汇总行**。
  根因不是用例、也不是产品：`playwright.config.ts:190-191` 记着「preview 会无声消失」，而那层监督器
  `scripts/e2e_preview_supervised.mjs` 只挂在 **slot 档**（`:195` 的 `CURRENT_SLOT` 分支），非 slot 档没人记退出码 ⇒
  串行两档时后一发继承前一发的死服务器，整档 `net::ERR_CONNECTION_REFUSED`（`page.goto` 就死，一条断言都没走到），
  看着完全像产品回归。实测形状：同一条命令先 view-data（`36 passed`）再 exports ⇒ `8 failed / 2 passed`，
  14 处失败逐字全是 `localhost:<前端口>` 拒连、`netstat` 那端口已无监听、日志里 `➜ Local:` 之后无声消失；
  **单跑、换干净端口重跑都正常** ⇒ 与当批改动无关。**判绿前先排除这一档**：整档红 + 失败清一色拒连 = 服务器问题，别去改用例。
- **下拉族的门禁档要含 `e2e/analysis/tab-independent-files.spec.ts`**（2026-11-13 补）：
  `frontend/e2e/helpers/params.ts` 的 `pickOutlierMode`（`:132`）/ `pickSensitivity`（`:140`）在本批被统一改走
  谓词入口 `popperOf`。`grep -rn` 现数（2026-11-13）：**`pickSensitivity` 全仓唯一调用方就是本文件**
  （`:153`/`:188`）；`pickOutlierMode` 另有 5 处调用分布在 5 个文件（`analysis/` 的 histogram-fail-bins、
  iqr-multiplier-propagation、outlier-handling、table-zoom-fit + `theme/night-visibility`）——
  那 5 个文件是否已在档内**没有逐条核过**，别把这条读成已覆盖；不列本文件则是**确定**零门禁（`pickSensitivity` 那一半）。
  跑法（同 §5 的定向档，一条命令只有这一发）：
  `E2E_PORT=<空闲> E2E_FRONTEND_PORT=<空闲> E2E_SKIP_BUILD=1 npx playwright test e2e/analysis/tab-independent-files.spec.ts --project=P1 --workers=2`
  → 复审实测 `1 failed / 8 passed (33.9s)`，那 4 处谓词调用全绿；红的 `:195`（「未选到有效文件时各 tab 自己出空态」）
  **单跑 `3 passed (15.1s)`** ⇒ 既有 flake，不是本批引入、也不是这条新档位的门槛，别把它算成新伤。
  2026-11-13 收口复跑同一条命令两次 `9 passed (19.0s / 19.2s)`，0 skipped / 0 flaky（含 `:195`）—— 与「flake 而非存量红」一致。
  汇总口径：该文件 7 条用例 + 2 条 `auth.setup` ⇒ 末尾行就是 `9`，复审那轮的 `1 failed / 8 passed` 是同一个数。

## 2. 三层判据（写新断言之前先选层）

| 层 | 位置 | 判据 | 实测规模与单价 |
|---|---|---|---|
| **T1 后端契约** | `test/backend/`、`apps/*/tests_*.py` | 响应体 / service 返回值就能表达：数值、状态码、错误码、字段存在性 | `def test_` 计数 1561（test/backend 935 + apps/* 626）；2026-10-16 实跑 `Ran 1427`；≈3.6 例/秒 |
| **T2 前端纯函数** | `frontend/test/unit/`（vitest，node 环境，不装 jsdom） | 入参→出参，无 DOM 无网络 | 523 例 / 36 文件 / ≈1.0s（2026-10-27 实跑 `npm run test:unit`；同日上一账 501 例 / 35 文件的差值就是 §6.5.1 那颗 `prepushHistoryCheck.spec.ts`（22 例）；再上一账 486 例 / 34 文件是 2026-10-25，档间差值都在 run-to-run 噪音内） |
| **T3 浏览器不可替代** | `frontend/e2e/`（Playwright） | 只有五类：真实渲染（canvas / ag-grid 虚拟化 / 轴像素）、双主题对比度、跨页跨 tab 状态与路由守卫、上传下载与 Electron IPC、`data-*` 契约本身 | 420 次展开 / 79 文件（P1 253 · P2 141 · P0 14 · Edge 10 · setup 2；逐 project 的 `--list` 各含 setup 那 2 条，取净数要减；2026-10-27 `npx playwright test --list` 实测，旧账 418/78、390/75 与 P0 13 已过期）；单价 2.9–3.1 s/例 |

**冲突裁决**：同一判据 T1 与 T3 都能表达时，T1 写全组合，T3 只留一条「接线证明」（例：CPK 八组边界进后端，
e2e 只断页面渲染出 CPK 且非空）。**不要在浏览器里逐组合点按钮。**

**`.claude/CLAUDE.md` 那条「600 行硬约束」的机械 owner 也落在 T2**（2026-10-27 挂上）：判据内核
`scripts/line-limit.mjs`（纯函数），IO 壳与全仓断言 `frontend/test/unit/lineLimit.spec.ts`。
它按 `git ls-files '*.py' '*.ts' '*.vue'` 数行，**适用面的界定**（含「测试文件在约束内」「`.vue` 数整个 SFC」
两条最容易读漏的）写在 `.claude/CLAUDE.md`「600 行约束的适用面」，不在本文重复。
基线是**精确计数**而不是「>0 就算过」：五个存量超限件按各自行数冻在 `EXEMPT` 里，
豁免只免到登记值——**多一行报红，拆小后要把登记一起销**（spec 里有反向断言拦陈旧豁免）。

**单价不由断言条数决定**，由 SPA 冷启动（echarts 1.1MB + ag-grid 1.2MB + element-plus 1.0MB）与
`gotoApp`/sleep/poll 决定。所以真正省墙钟只有三条路：整条用例消失、砍掉不必要的昂贵前置、
删掉被 `.catch` 吞掉的等待。**混合用例拆薄几乎不省时间**。

## 3. 门禁会升级成全量的三种情形

1. 改动命中「明确的全局清单」——`config/`、`frontend/playwright.config.ts`、`frontend/src/stores|router|layouts|styles|theme|types|constants|composables|utils/`、
   未被 T2 钉住的 `frontend/e2e/helpers|fixtures|global|smoke/`、`manage.py`、`standalone.py`、`build.bat`、依赖清单等。
2. 命中 `*/*/migrations/*.py`（schema 变了谁都说不准）或 `.env*`。
3. 命中 **6 个以上** e2e 模块（`MAX_MODULES_BEFORE_FULL`）。

以及**兜底：未知路径一律全量，宁可多跑也不漏**。这条方向不许改——要放宽只能把具体类目
写进 `RULES` 并说清「它为什么不由浏览器承载」，同时在 vitest 里钉住双向判据。

### 已被实测确认的放行类目（2026-10-16）

这些改动一行产品代码都不动，跑浏览器只是把没变的东西再测一遍：

- `.gitignore`（任意层级）、`.lqdp_startup.lock`、`.commandcode/`、`.superpowers/`、`.workbuddy-ai/`、
  根级诊断截图（`frontend/xxx.png` 这类单层位图；入库资产住 `frontend/public/` 与 `src/assets/`）；
- `.github/`——CI 配置由 CI 自己验；
- 打包期图标工具：`scripts/icon-lib.cjs`（判据已由 `iconLib.spec.ts` / `appIcon.spec.ts` 钉住）、
  `icon-audit.cjs`、`icon-metrics.cjs`、`gen-icon.ico.js`、`generate_icon.py`；
- 门禁自己的判据与编排器：`nightly-gates.mjs`（`e2eNightlyGates.spec.ts`）、`pool-core.mjs`
  （`e2ePoolCore.spec.ts` 68 例 + `e2ePoolSkipRegistry.spec.ts` 24 例；`cd frontend && npx vitest run test/unit/e2ePoolCore.spec.ts test/unit/e2ePoolSkipRegistry.spec.ts` → 92）、
  `scripts/e2e_*`。
  2026-10-20 起编排**判据**（`planStages` / `executePlan` / `gateVerdict`）已从 `e2e_affected.mjs`
  搬进 `affected-rules.mjs`、由 `e2eAffectedDecide.spec.ts` 钉住；脚本里只剩 IO 壳
  （取改动集、探测解释器、spawn）。⚠ **IO 壳仍没有单测**，改完必须自证 `--dry-run` 并核对打印的
  判定、slot 数与末尾 `RESULT:` 行 ——
  「门禁坏了但没人知道」不能被判成绿灯（2026-10-13 就撞过一次：后端分支 cwd 拼错，那条快门禁从没跑通过）。
- **`e2e:附带P0` 档只能带 `P0_SPEC_FILES` 里那些「真的含 @p0」的文件，不能按模块目录塞**
  （2026-10-25 实测修）：`--project=P0` 遇到一份没有 P0 用例的文件会 `Error: No tests found.` 退 1，
  池把它记成红档 —— 77 个 spec 里只有 6 个带 `@p0`，按权重切 4 桶时**必然**出现空桶，
  那条 FAIL 既不是产品回归也不是用例问题（本轮就是它把一次正常的 spec 改动判成门禁 FAIL）。
  按目录塞还有一个静默漏洞：`smoke` 从来不在 `MODULES` 里 ⇒ 那 6 条页面可达冒烟一直没进快门禁；
  按文件列之后 14 条 P0 用例（= `--project=P0 --list` 去掉 setup）恰好一条不重不漏，
  墙钟从「4 桶 58 文件」缩到 0.4min。**未覆盖部分里没有 P0 用例时必须是显式 `skip` 档**：
  空 `files` 交给池会被当全量档跑掉整轮。常量与磁盘的集合相等、以及这三条形状，
  都由 `e2eAffectedDecide.spec.ts` 钉住（改判据只需 vitest，不开浏览器）。
- `apps/<app>/tests*` 只出后端测试标签，**不牵动 e2e 选例**。这 11 条规则此前写在 `apps/<app>/` 之后，
  而判据表是「首条命中即生效」，于是它们全是死规则；2026-10-16 调整顺序后由
  `e2eAffectedDecide.spec.ts` 钉住。

**效果实测**：最近 25 个提交（跨约 29 小时）逐个重放判定，升级成全量的比例
**13/25（52%）→ 5/25（20%）**；剩下的 5 个确实动了 `playwright.config.ts` / `apps/*` 视图 / 产品代码。

## 4. 退化阈值

单源在 `frontend/e2e/helpers/nightly-gates.mjs`，改阈值只改那里（`e2e_nightly.mjs` 与池都引它）：
墙钟 15min（仅 ≥4 slot 硬判）· 单价 4.5s/例（告警）· 效率 <0.7×N（告警）· 用例 720 · flake 8。
硬门槛 = 墙钟（≥4 slot）/ 用例数 / flake / 真红，参与池与夜跑退出码；单价与效率只进趋势账本。
有复跑判级时以判级为准，但硬门槛仍生效：红文件复跑转绿只解释 unexpected 那部分，
解释不了墙钟 / 用例数超标与含 `loadFlakes` 的 flake 累计。
夜跑同样守这条：脚本**最后打印的一行**是 `RESULT: <verdict> · unit=<exit> t1=<exit> t3=<exit> hard=<n>`，
没跑的那一档打 `-`（不是 0），`--dry-run` / `--report-only` 分别打 `RESULT: DRY-RUN …` / `RESULT: REPORT-ONLY …`
且都不判绿；`run.log` 收 unit/T1/T3 三档全文 —— 只因 unit 单独红的轮次也必须能事后归因。
用例阈值 720 的依据：2026-11-30 `node scripts/e2e_pool.mjs --slots=2 --dry-run` 实测「文件 131 · 计划用例 651」，
留 ~10.6% 余量。上一档 660 是 2026-11-28 按 `--list` 614 例（含 2 条 setup，业务 612）+ ~8% 标的，
余量只剩 9 例，而 1.0 整改批还要在 ~20 个任务里继续加 T3 断言 ⇒ 撞 ceiling 报的是「套件变大」这条假退化。
改阈值前先按 `nightly-gates.mjs` 注释里的命令重测计划数（阈值只有那一份，本节只记节奏与依据）。

flake 8 的依据：基线 `c8302689` 与同日 Wave 1 收口轮的 flake 都是 6（前者 flaky 3 + 判负载抖动 3）；A/B 修复后的两轮收口为 flake 6（flaky 1 + 判负载抖动 5）与 flake 8（flaky 3 + 判负载抖动 5，触线未超）；多出的抖动文件随负载漂移（`analysis/chart-filter-switches.spec.ts`、`analysis/serial-subset-panel.spec.ts` 等）。三个反复出现的抖动文件：`exports/exports.spec.ts`、`exports/grouped-export.spec.ts`、`settings/settings.spec.ts`。复现命令 `node scripts/e2e_pool.mjs --slots=4`，读池自己打印的「复跑判级」行；回退条件：那三个文件一旦被治掉，阈值回压到 6。
墙钟 15min 的依据：同一天四槽实测 12.3min（612 例、无权重按文件数均分，最重桶 199 例），留 22% 余量；
1/2 slot 的全量轮（`--slots=1` 复现污染、`--slots=2` 自证、无权重时 `autoSlots` 退回 1）墙钟只告警。

- **崩池轮什么都不判**：池自判 `verdict=VOID (infra)`（退出码 3、现场不清），那种轮的单价/红数不可信，
  **重跑才是结论**，别当退化读、更别去改用例。判据三条任一：拒连 ≥5、红占比 ≥50% 且绝对数 ≥20、
  **`specs === 0`**（2026-10-21 补：slot 的 Django 在启动期死于 `OpenBLAS error: Memory allocation
  still failed`（提交内存耗尽）时红数与拒连都是 0，旧判据把「一条用例都没跑成」判成了 `MEASURED`）。
- **效率只在「本轮没有重跑」时判**（`hasRetries`）：失败的 attempt 吃墙钟却不进分子，
  实测零红轮 3.04、有两个红文件被复跑的两轮 2.73 / 2.34。
- 改完阈值用 `--report-only <既有 results.json|merged.json>` 验算，**不要为确认一个公式再跑一轮全量**。
- ⚠ **后端套件的子进程捕获必须显式给 `encoding`**。旧断言在此撤回：本文件先前写「夜跑给后端那步注入
  `PYTHONIOENCODING=utf-8`，无害，先留着」—— **实测不成立**。那次「中文 Windows 不带 `PYTHONUTF8=1`
  稳定假红 6 条」被 A/B 否证时只填了**读文件**那一半，另一半在**捕获子进程输出**：
  `subprocess.run(..., text=True)` 不给 `encoding=` 就按本机 locale（cp936）解码，父进程一带上
  `PYTHONIOENCODING=utf-8`，子进程那份 UTF-8 中文 traceback 会让 `_readerthread` 抛
  `UnicodeDecodeError`，而**该异常被读取线程吞掉、`result.stderr` 落成 `None`** ⇒ 断言收到空串。
  实测因果：`test_server_settings_profile` + `test_e2e_slot_settings` 不带该变量 **21 例全绿**，
  带上即 **5 FAIL + 1 ERROR**。现已修 —— 三处捕获统一加 `encoding='utf-8', errors='replace'`，
  并在子进程 env 里钉死 `PYTHONIOENCODING=utf-8`（两种父环境各跑一遍 **27 例 OK**）。
  留给将来的判据：红项报 `not found in ''` 或 `argument of type 'NoneType' is not iterable`，
  先查捕获有没有给 encoding，**别靠预设环境变量来"防"**。
  ~~残留同族写法：`test/backend/test_sftp_search_integration.py:66`（stderr 走文件句柄），本轮未动。~~
  → 2026-10-24 收口（`8851d83`）：那条「残留」**只有一半成立** —— 该文件的 stderr 走文件句柄、
  `_drain_stderr()` 早就是显式 `.decode('utf-8', errors='replace')`，缺的是 `stdout=PIPE` 那一半。
  现已补齐，并由 `test/backend/test_subprocess_capture_hygiene.py` 盯着全仓
  （`test/` + `scripts/` 里任何 `subprocess.*` 文本捕获带 `text=True` 却不给 `encoding=` 就报红；
  该测试先自证扫描器抓得住单行与跨行两种形状，才对全仓下断言）。

## 5. 各入口速查（哪个贵、哪个已没人用）

| 命令 | 实际覆盖 |
|---|---|
| `npm run test:e2e:affected` | **默认该用的**，按改动选例 |
| `node scripts/e2e_pool.mjs --slots=N -- <files>` | 并行全量/小集合的唯一入口；`--slots=1` 用于同桶顺序污染复现 |
| `npx playwright test --project=P1 --workers=1` | 单模块定向；SFTP 用例**必须**带 `--project=P1`，否则被 Edge project 的 `grepInvert` 静默跳过（假绿） |
| `npm run test:e2e` | 裸跑 420 次全量（§2 同一轮 2026-10-27 `--list`），且 `workers=6` 打单进程 Django 会造出与改动无关的硬红——**不要用** |
| `npm run test:e2e:quick` | 名义 quick，实为 Edge+P0+P1 = 279/420 ≈ **66% 套件**；不在本节奏表里、无人认领，别当快档用 |
| `npm run lint:e2e` | e2e 静态体检（`tsconfig.e2e.json`）。**e2e 不在 `npm run build` 的 include 覆盖内**，删用例留下的死 import 只有这条通路能发现 |

每次提交前的检查集：`npx vitest run` + `npm run lint:e2e` + `npm run build`（含 `vue-tsc -b`）。

用例产物默认**不录视频**（`frontend/playwright.config.ts`）：录制为每个用例跑一次 ffmpeg，四槽空隙稳定由 196s 降到 69–78s，每槽通过耗时平均 −18s；**墙钟收益未被复现**（干净轮 492s / 确认轮 537s，基线 538s），因为重试一次就能吃掉 20–40s。失败排查由 `trace: on-first-retry` 承担，需要视频时显式 `PW_VIDEO=1`。

池收尾的报告与计时（2026-12-05）：HTML 报告**默认不生成** —— 报告只是诊断产物，统计落盘、端口释放之后
再卡在 `merge-reports` 不该继续占着门禁（实测卡住过一轮收尾）。需要时加 `--html` 或 `LQDP_E2E_HTML=1`，
且固定 120s 上限，超时树杀、只记一行、不影响退出码。`merged.json` 的 `stages` 分记
`prepareMs / mainMs / recheckMs / reportMs / totalMs`，`wallMs` 仍是**主跑**语义（不含复跑与报告），
读趋势和 15min 硬门槛时别换成 `totalMs`。

## 6. CI 检出的自足性（2026-10-16 三条根因）

CI 跑的是**干净检出**，本机绿不代表它绿。这三条都是「本机在跑、CI 永远红」的形状：

- **包标记必须入库**。`.gitignore` 的 `/test/*` 曾只例外了 `test/backend/` 与 `test/type-snapshot/`，
  漏了 `test/__init__.py` ⇒ CI 检出里 77 个测试文件都在、`import test.backend` 却失败
  （`ModuleNotFoundError` 逐字可复现：只造 `test/backend/__init__.py` 而不造 `test/__init__.py`）。
- **对被忽略的目录，git 不会往下找例外**。`/Data/` + `!/Data/SampleData/Gage/` 这个组合**不生效**，
  必须逐级 `/Data/*` → `!/Data/SampleData/` → `/Data/SampleData/*` → `!/Data/SampleData/Gage/`。
  （本仓**最终没走这条路**，见下面「夹具虚拟化」——但这条 gitignore 语义本身是成立的事实，
  将来真要放开某个子树时用得上。）验收判据是 `git status --porcelain --untracked-files=all` 的
  **条数恰好等于放开的文件数**，不能只看目标文件出现了。
  ⚠ 与之相对，`!/test/fixtures/` **一条就够**：`/test/*` 里的 `*` 不跨 `/`，只挡一层
  （本仓 `!/test/backend/` 能跟踪 76 个文件即同例）。两种情形易混，判据是实测条数，不是感觉。
- **测试期望值里别写死路径分隔符**。前端 job 在 ubuntu，实现用 `path.join` 产出 `/`，
  而夹具根路径是字符串字面量 ⇒ 断言整条串必挂。断**basename**或两边都用 `path.join` 构造。
  跨平台断言的验算办法：把 `path.win32` 与 `path.posix` 各跑一遍同一条公式，
  posix 下算出的值应当**与 CI 报的 Received 逐字相同**，这才叫复现。
- **子目录没有 `__init__.py` 就不被收集**。`test/backend/batch_report/` 缺包标记，
  那 160 例从来没进过「后端全量」的账（`DiscoverRunner` 不递归非包目录，Python 3.11+ 起尤严）。
  想让它进账就补 `__init__.py`——注意那文件 `import pytest`，而 `requirements/base.txt` 没有 pytest，
  补了就是新的 CI 红。
- 样例夹具缺了要**显式 skip**，别让它 error：`apps/dashboard/tests.py:165`、
  `apps/export/tests.py:182/269/397`、`apps/export/tests_chart_dpi.py:94` 对 `SampleData/*`
  带 `skipUnless(os.path.exists(...))`，在 CI 上算 skip 不算红。
- **起子进程的解释器别写死 `.venv`**。`.venv/` 不入库 ⇒ 干净检出（含 GitHub runner）里两档候选
  都不存在，`subprocess` 在 `Popen` 处 `FileNotFoundError: [WinError 2]`。
  正确做法是最后回退 `sys.executable`（`test_server_settings_profile.py:27-35`）。
  这 10 条以前不红只是因为 `test/__init__.py` 缺失让整个 `test.backend` 没被收集 —— **解禁旧遮蔽会带出新红，属正常，不是回归**。

### 虚拟化夹具（真实 datalog 不入库的正解）

真实 `Data/SampleData/Gage/` 含内部绝对路径、机台主机名、内部账号与产品代号，而仓库是**公开**的。
所以不给它开入库口子，而是用 `scripts/make_gage_ci_fixture.py` 派生 `test/fixtures/gage/`：
332 个测试项名**按位次**换 `PAR0001..PAR0332`（真实名中 48 个互为前缀，按串替换会互啃）、
料号家族与路径换假值但保住 `B<字母><数字>` 整词 + `_FT` token 与同样的目录层级/扩展名
（`parsers/cta8290d.py` 从 `TestFile` 的 basename 推 product_code/stage）。
**原样保留**：全部数值、行数、`[Data],` 位次、13 个系统列名、`Unit/Min/Max` 三行、
`CTA8290DPlus`（`base.py:70` 靠小写子串 `cta8290d` 判格式）、`LotID`、`Tester_ID=140000`
（S1 出现 15 次、14 次是数据值 `1.140000` 的巧合，禁止全文替换）。

- 两个无守卫的模块（`apps/batch_report/tests.py`、`apps/buyoff/tests.py`、`apps/gage/tests.py`，共 15 例）改指夹具；
  带 `skipUnless` 的仍指真实样例，CI 上继续 skip。
- 夹具入库必须配 `.gitattributes` 的 `test/fixtures/gage/*.csv -text`：
  本仓只有 `core.autocrlf=true` 这一半，Linux 检出会把 CRLF 变 LF、每文件少 534 字节，而行尾形态是解析承重项。
- **派生脚本与 MANIFEST 里禁止出现真实标识符字面量**：第一版把料号/主机名/内部路径写成「禁止残留串」常量表、
  又把 332 条真实名→假名映射写进 `MANIFEST.txt`，而这两者都要入库 —— 等于把刚虚拟化掉的东西再发布一遍。
  现在禁止串运行时从真实输入现取，映射只按需 `--emit-mapping <Data/ 下的路径>` 导出（那儿不入库）。

## 6.5 push 之前的历史自检（2026-10-16 事故）

真实 gage CSV 曾被一笔「放开 `/Data/` 入库」的提交带进历史，随后**被一条无关的 `git push` 一起推上公开仓库**。
前向修复（把文件从树里摘掉）**挡不住这个**：blob 还在历史里，按 commit SHA 可直接取。

1. **push 推的是整条链，不是「我这一笔」。** 提交前要跑 `git log --oneline origin/master..HEAD`
   逐条看会被带出去什么——里面常有别人未推送的提交（2026-10-27 实测：本仓一次待推的 4 笔里，
   有一笔是会话进行中新出现的）。现在这条由 `prepush-history-check.mjs` 打印，见 §6.5.1。
2. 凡动过「本该不入库的目录」（`Data/`、`tasks/`、`.venv/`、密钥类）的提交，
   **要么别提交，要么在 push 前重写历史摘掉**，不能指望后续删除补救。
   绊线：`git log --diff-filter=A --name-only origin/master | grep -E '^Data/'` 应为空
   （现在这条绊线在脚本里有对应断言，为空也打印出来，见 §6.5.1）。
3. **重写后强推要先验内容、再带 lease**：`git diff --stat <备份ref> master` 必须 0 字节（只动历史不动内容）；
   `git push --force-with-lease=refs/heads/master:<服务端旧值>`。本仓 12 条重写后内容差异为 0。
4. **强推不等于撤回公开。** 已核实：分支链里 `c6b7bd8` 已不可达、新 master 上该路径 404，
   但按旧 SHA 请求 `Data/SampleData/Gage/gage_m_S1.csv` **仍返回 size 291657**（游离提交未被 GC）。
   服务端只剩 `refs/heads/master` 一个引用，没有分支/PR 钉住它，所以 GC 后会自动消失；
   在此之前按「已泄露」处理，不要按「已修复」处理。要立刻抹除得提 GitHub 支持工单。

### 6.5.1 这四步现在由谁执行（2026-10-27 落码）

判据只有一份：`scripts/prepush-history-check.mjs`（纯函数内核 + IO 壳；T2 档钉在
`frontend/test/unit/prepushHistoryCheck.spec.ts`，22 例，`npx vitest run` 毫秒级、不开浏览器）。
它覆盖**能机器判定的步骤 1–2**：打印本次会被带出去的提交清单（步 1）、守卫根 / 密钥形状 /
`.gitignore` 漂移（步 2），以及步 2 那条绊线的代码化结果。末行是 `RESULT: PASS|FAIL`
——按 §1 的口径取结论行，不取 `$?`。步骤 3–4 仍是人的动作：脚本把它们打印成「下一步」，不代做，
自动重写历史不是这道门的职责。

| 通路 | 命令 | 什么时候算数 |
|---|---|---|
| **手跑（权威）** | `node scripts/prepush-history-check.mjs` | 任何一台检出都能跑，不依赖钩子装没装 |
| 复核某条链 | `node scripts/prepush-history-check.mjs --range <base>..HEAD` | 想看某一笔起头会带出去什么 |
| 钩子（便利） | `git push` 自动触发 `githooks/pre-push` | 只对装过的那台机器生效 |
| 接线自检 | `node scripts/prepush-history-check.mjs --self-check` | 想知道这道门此刻**到底会不会响** |

命中即退 1 拦住 push，并把下一步打成可复制的命令。放行表（`ALLOWED_EXCEPTIONS`）里登记过的文件
打印成 `allow` 而不是拦——当下那笔只放行 `tasks/e2e-nightly/LATEST.md` 的改动就是靠这个过的；
一道天天误报的门禁，第一次使用就会被 `--no-verify` 绕过，那等于没有门禁。

**装钩子只有一条命令，而它是仓库本地配置**：`git config core.hooksPath githooks`。
必须这样写清的原因：`core.hooksPath` 住在 `.git/config` 里，既不在库中也不在 `.git/hooks`，
换机器、重新 clone、新开 worktree 都会丢。**本机实测的失效形状**（2026-10-27）：这条配置指向一个
**已被删除的兄弟工程** `…\DataPrase\DataPhrase_Django\.git\hooks`，于是 git 静默跳过所有钩子——
`git push --dry-run` 退 0、零告警，上面四步一次都没执行过。钩子失效从来不报错，
所以**别把「装了」当「在跑」**，先跑 `--self-check`（它打印主机名、解析到的目录、以及该目录是否存在）。
`.git/hooks/` 下另有两只 10 字节的 `post-checkout` / `post-commit`，内容只有 `#!/bin/sh`，
本来就是空壳，换指向前后都不跑，行为无变化。
`githooks/*` 在 `.gitattributes` 里钉了 `text eol=lf`：本机 `core.autocrlf=true`，一旦检出成 CRLF，
`sh` 会把行尾的 `\r` 算进命令名，这道门就又静默消失一次（fresh clone 实测 CR=0、LF=15）。

⚠ **生效范围＝本机一台**（别写成项目事实）：主机 `nathan` 已于 2026-10-27 装好，`--self-check` 报
「本次 push 会触发自检」；其它任何检出——第二台机器、CI、别人的 worktree——**默认未装**，
push 不会自动跑这道门，在那边只有上面「手跑」那一行算数。

**为什么不放 CI**：CI 在 push **之后**才跑，一条红色的作业救不回已经公开的 blob——这次事故正是
「被一条无关的 `git push` 一起推上公开仓库」。写进 `ci.yml` 只会制造「已经兜住了」的错觉。
**验证通路 = 沙箱桩**（不拿本仓做反证，也不拿真实 push 或重写历史当验证）：临时仓库装同一个载体，
干净的链退 0 放行、加一笔 `Data/x.csv` 退 1 拦住、摘掉 `/Data/` 那条忽略规则也退 1；
`PATH` 里没有 node 时载体退 1（fail-closed，宁可挡住也不静默放过）。

## 7. 未闭环（2026-10-16 记，2026-10-25 在本机逐条复核）

- **夜跑兜底层不存在** —— 但形态和当年记的不同：**这台机器上根本没有这条 automation**。
  `schtasks /query /fo LIST /v` 查不到 nightly / e2e 相关任务名，`qoder_cron list` 返回**空数组**。
  2026-10-16 写的「已注册但 `enabled=false`（manual pause）、prompt 仍是 slot 池之前的串行旧形态」
  是**另一台机器 / 另一份会话配置**的状态 ⇒ 别按「重启」估工，要按「**从零新建**」估。
  两条前置今天核过：① 那个「工作区必须干净」的门**有逃生口** —— `scripts/e2e_nightly.mjs:8` 就写着
  `--allow-dirty`，新建 prompt 里得显式带上（`2026-10-15-0346` 那轮正是被它 SKIPPED 的：「工作区有 1 项
  未提交改动 —— 全量结果会算到本不归属它的会话头上」）；② 记录是**只留最近 7 轮**的滚动窗口
  （`tasks/e2e-nightly/latest.json` 现为 7 条，`LATEST.md` 同表）＝
  3 SKIPPED / 2 FAILED / 1 VOID / **1 ⚠ DEGRADED PASSED**（`2026-10-17-0330`：8.6min / 389 例 /
  flaky 6 / 4-slot 效率 2.24）⇒「没有一次成功真跑」这句已过期，但**结论不变**：
  唯一跑成的那次是**降级通过**，且此后再没跑过。
  **2026-10-27 复核 + 更正**：「只留最近 7 轮」这句要改 —— 保留条数由代码定（`e2e_nightly.mjs`
  末尾的 `history.slice(-30)` = 最近 **30** 轮），当时记的 7 只是**已经跑过的条数**，
  `LATEST.md` 表头的「最近 N 轮」打印的就是 `history.length`。
  同一天把这一档定为**手动触发 + 结论表入库**（见 §8）；注册 automation 仍受
  slot 池设计 §13.3 那道「暂不注册」的闸口拦着，解锁条件也写在 §8。
- 32 例（分诊的 8%）无处可落：缺「ECharts option 层断言 / 前端出站请求体 / 组件内联逻辑」这一档，
  而当初明确选了「不做组件/DOM 层」，这个矛盾待重新拍板。
- ~~试点簇 #2 `custom-limit-cpk`、#3 `settings/cpk-thresholds` 未做~~ —— **2026-10-25 结案：两件都在**。
  `frontend/e2e/analysis/custom-limit-cpk.spec.ts`（落在 analysis，不在 settings）与
  `frontend/e2e/settings/cpk-thresholds.spec.ts`（223 行）。后者 `:109` 那条今天改成「等这个文件自己的响应」，
  定性与验证见 `docs/tasks/todo.md` 文末「已修：`settings/cpk-thresholds.spec.ts:109`」一节。
- 套件里仍有点同一个图表开关的盲点写法（已收敛 13 处，其余目前绿所以没动；
  **2026-10-25 逐文件复量仍是 22 处未收敛**），
  清单见 `docs/tasks/todo.md`「遗留地雷清单」。

## 8. 全量兜底轮：触发者、前置门、结论落点（2026-10-27 定）

**触发者 = 人（或一个显式起它的代理会话），不注册 automation。** 这不是漏建，两道闸口都在库里：
`docs/superpowers/specs/2026-10-14-e2e-slot-pool-parallel-design.md:400` 记着用户定的「夜间 cron **暂不注册**」，
要等 `preview-slot<i>.err.log` 抓到具体是哪一种 fatal —— 而 `:389` 实测那条仍是 **0 字节**
（「没打印」还是「没接住」已用一次刻意的坏 `--config` 验过通路，问题是那一轮根本没产生 fatal 文本）；
`docs/reference/e2e-tier-triage.md:469` 那道「绿了才建」的三条虽已于 10-14 全部结案，
但唯一跑成的 `2026-10-17-0330` 那轮带 breach（`flake 6 > 5`，见 `LATEST.md`）。
⇒ 解锁注册的线：**崩池本身修掉**（`docs/tasks/todo.md` 记内存治理批2/批3 与崩池「三条至今零代码」）
**且出现一次零 breach 的 PASSED 轮**。到线才谈 `schtasks`，届时 prompt 里必须显式处理
`--allow-dirty` 与解释器这两条（§7 已核过的前置）。

确切命令只有这四个入口，别在别处拼：

| 目的 | 命令 |
|---|---|
| 看计划、什么都不跑 | `node scripts/e2e_nightly.mjs --dry-run`（不写 `latest.json`/`LATEST.md`，也不碰前置门） |
| 真跑一轮 | `node scripts/e2e_nightly.mjs`（并行度只有 `E2E_SLOTS` 一个旋钮，默认 4） |
| 只复盘既有产物 | `node scripts/e2e_nightly.mjs --report-only tasks/e2e-nightly/<stamp>/merged.json` |
| 明知有别人的在制品仍要跑 | 加 `--allow-dirty`，并在结论里写明这轮跳过了脏门 |

**前置门四道，但只有两道归 `precheck()` 管**（任一命中即打印 `SKIPPED: <原因>` 并**退 0** —— 跳过不是失败，
把跳过报成失败会让兜底轮失去可信度）：① 端口 —— 8000/3000 加上从 `pool-core.mjs:16-17` 的 slot 基址起各 60 个口，
跨度住在 `scripts/e2e_pool.mjs` 的 `PORT_SPAN = 60`，而夜跑那份探测把 60 写死在 `e2e_nightly.mjs` 的 `portsBusy()` ——
**改跨度必须两处同改**，否则一边报空闲、另一边报占用；② 脏门 —— `git status --porcelain --untracked-files=no`，
只拦被跟踪文件的未提交改动。另两道各有自己的时序位置，不写在 `precheck()` 里：③ **锁** —— `e2e-nightly.lock` 由
`frontend/e2e/helpers/nightly-orchestration.mjs` 的 `acquireLock()` 用 `wx` **独占创建**（旧写法
`existsSync`→`writeFileSync` 两步能让两个会话同时过），4 小时内视为已有轮在跑，超 4 小时当上一轮的崩溃残留回收 ——
回收走 `renameSync` 原子挪出、**挪完再验一次 mtime**：是活锁就原样放回并让位（2026-11-30 实测：只做 rename 仍会输，
镜像时序里 A 的 rename 挪走的是 B 刚建的活锁）；收尾 `releaseLock()` 读回 `pid=` token 验属主才摘
（只看「我拿过」会把别人正在持有的锁清掉）。拿不到锁同样 `SKIPPED` + 退 0。④ **解释器** —— `python -c "import pytest"`
不成立就拒跑（免得 .venv 缺 pytest 把导入失败伪装成回归），它排在**取锁之后、`npm run test:unit` 之前**：
先跑 unit 会让解释器缺失时那条 unit 红随 SKIPPED 一起被丢掉。

**判级**：判绿取末尾结论行（同 §1 的 `RESULT:` 纪律）；崩池轮 `verdict=VOID (infra)` 不计退化、不比单价，
**重跑才是结论**。退化阈值只住在 `frontend/e2e/helpers/nightly-gates.mjs` 一份，
`LATEST.md` 表头那行数字是它打印出来的 —— **不要在第三处写这些数**。

**结论落点与谁读它**：`tasks/e2e-nightly/LATEST.md` 自 2026-10-27 起**入库跟踪**
（`.gitignore` 只放行这一个文件，`/tasks/*` 其余照旧），于是 `.github/workflows/ci.yml:11`
所指的「全量结论权威」在任何一台检出里都读得到 —— 功能收口 / FF 并入本地 master 前必读最近一轮，
它与 §1 的收口档是同一条纪律。明细（`latest.json`、各轮目录里的 `merged.json`、`slot<i>.run.log`、
合并 HTML、锁）**仍不入库** ⇒ `LATEST.md` 里「最近一轮明细：`tasks/e2e-nightly/<stamp>/`」那行
只在跑这轮的机器上存在，换检出要按名去那台机器上取，别把它当成仓库里该有的路径。

**跟踪带来的新副作用（不自查一定会撞）**：`LATEST.md` 现在是被跟踪文件，跑完一轮必然留下 1 项未提交改动
⇒ **下一轮的脏门会把自己上一轮的产物判成「别人的在制品」而 SKIPPED**。出路只有两条，选一条并写明：
跑完把 `tasks/e2e-nightly/LATEST.md` 带进当次提交；或显式带 `--allow-dirty`。
**别为了让门过去改脏门的口径** —— 它是 2026-10-14 为「另一会话在夜跑中途改测试文件、
制造一条自相矛盾的假失败」建的。
