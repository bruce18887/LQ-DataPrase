# SQLite 写锁修复与 1.0 服务器切换实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 消除 20 并发 settings 写入的 `database is locked`，用局域网客户端复测 D5；通过 D5 后按 `server-deployment.md` §9.1 把目标机切到 server 档并跑完整 D3。

**Architecture:** SQLite 的默认 `BEGIN` 是 deferred；请求事务先读后写时，从读快照升级写事务会直接 `SQLITE_BUSY`，`busy_timeout` 不覆盖这条升级路径。修复是让 SQLite 档统一使用 `transaction_mode=IMMEDIATE`，在事务开始时先拿写锁；随后用独立客户端复测 20 人负载。D3 阶段沿用 §9.1 的 `standalone.py + systemd + nginx TLS`，保留现有数据并准备可执行回滚包。

**Tech Stack:** Django 6.0.9 / SQLite WAL / systemd / nginx TLS / Playwright / `scripts/perf_load20.py` / Python 3.13.17。

**Spec:**
- `docs/reference/server-deployment.md` §9（1.0 拓扑、D3 验收、升级回滚）
- `docs/superpowers/plans/2026-11-28-rc-acceptance.md` Task D3/D5
- `docs/reference/release-readiness-1.0.md`

## Global Constraints

- 不 push、不 force-push、不改 git config；只做本地提交。需要共享分支/发布动作时先停。
- 主 checkout `C:\Users\Administrator\Desktop\DataPrase\LQ-DataPrase` 另有会话在用；只在 `.worktrees\1.0-rc.1` 改代码。
- 不删除或清理 `Data/`；只允许 `npm run clean` 白名单。
- 跟踪的 `.py/.ts/.vue` 单文件不超过 600 行。
- TDD：先写失败测试再改实现；提交前按 `docs/reference/testing-gates.md` 选验证档。
- 同一时间只跑一个 Playwright tier；不与 e2e 池并跑。后端全套与 perf 不并跑。
- 判据只看日志正文（`RESULT:`、`Ran N / OK`、`结论 MEASURED`、`gate.hard=[]`、perf JSON），不看 `$?` 或 `tail` 的退出码。
- 不编造验收证据；D3/D5 结果必须来自目标机日志并由负责人签认。
- 服务器切换前必须有可用的 DB/media 快照与旧代码/旧前端回滚包；切换窗口内不执行不可逆清理。
- 不把 token、密码、密钥写入仓库或计划；perf token 文件只作为临时 600 权限文件，用完删除。

---

## 根因与方案

D5 目标机 journal 已给出 trace：`UserSettingsView.put()` 在 `transaction.atomic()` 内调用 `get_user_setting(create=True)` → `provision_user_setting()` → `UserSetting.objects.get_or_create()`；20 个线程同时「SELECT 未命中 → INSERT」时，SQLite 的 deferred 读事务升级写事务会立即报 `database is locked`。`apps/common/db_pragmas.py` 的 30s `busy_timeout` 只覆盖普通等锁，不覆盖这条升级路径，因此出现 27/120 个 500。

采用 `OPTIONS['transaction_mode'] = 'IMMEDIATE'`：Django 6 的 SQLite 后端在事务开始执行 `BEGIN IMMEDIATE`，写锁在第一次读之前取得，其他写者按 `busy_timeout` 排队。该值放在 `config/settings/base.py` 的共享常量里，并由各 SQLite 档显式带入，避免 server 档与 e2e/perf 档漂移。

不做：只加重试（掩盖根因）、进程内 `threading.Lock`（只对单进程有效）、把 settings PUT 改成 no-op（只能消掉测试里的同值写，不能修真实并发写）、换 PostgreSQL（超出 1.0 部署约束）。

## 文件结构

- Modify: `config/settings/base.py` — 新增 `SQLITE_OPTIONS` 并用于 base 的 SQLite。
- Modify: `config/settings/development.py`、`standalone.py`、`server.py`、`e2e_slot.py`、`unit.py` — 所有覆盖 `DATABASES` 的档带入同一 `OPTIONS`。
- Create: `test/backend/test_sqlite_transaction_mode.py` — 钉住配置与连接实际模式。
- Modify: `scripts/perf_load20.py` — 增加 `--seed-only/--tokens-out/--tokens-json/--upload-file`，让局域网客户端不碰服务器 ORM。
- Modify: `docs/reference/release-evidence-1.0.0-rc.1.md` — D3/D5 最终证据。
- Modify: `docs/reference/server-deployment.md` — 把 §9.6 的预验结论更新为最终切换结论。
- Modify: `docs/tasks/todo.md` — 记录本批进度与阻塞。

---

## Task 1：用 IMMEDIATE 事务模式修掉写锁

**Files:**
- Create: `test/backend/test_sqlite_transaction_mode.py`
- Modify: `config/settings/base.py:175-185`
- Modify: `config/settings/development.py:46-51`
- Modify: `config/settings/standalone.py:83-88`
- Modify: `config/settings/server.py:115-123`
- Modify: `config/settings/e2e_slot.py:46-51`
- Modify: `config/settings/unit.py:49-54`

**Interfaces:**
- Produces: `SQLITE_OPTIONS: dict[str, str]`，值为 `{'transaction_mode': 'IMMEDIATE'}`；所有 SQLite `DATABASES['default']['OPTIONS']` 引用它。
- Consumes: Django 6 SQLite 后端已支持 `transaction_modes = {'DEFERRED','IMMEDIATE','EXCLUSIVE'}`（本地 6.0.5 已核对；目标机 6.0.9 同大版本）。

- [ ] **Step 1：先写失败测试**

创建 `test/backend/test_sqlite_transaction_mode.py`：

```python
from django.conf import settings
from django.db import connection
from django.test import TestCase


class SqliteTransactionModeTests(TestCase):
    def test_default_database_uses_immediate_begin(self):
        self.assertEqual(
            settings.DATABASES['default']['OPTIONS'].get('transaction_mode'),
            'IMMEDIATE',
        )

    def test_connection_reports_immediate_mode(self):
        connection.ensure_connection()
        self.assertEqual(connection.transaction_mode, 'IMMEDIATE')
```

- [ ] **Step 2：确认测试先失败**

Run:

```bash
cd /c/Users/Administrator/Desktop/DataPrase/LQ-DataPrase/.worktrees/1.0-rc.1
python manage.py test test.backend.test_sqlite_transaction_mode --verbosity=2
```

Expected: FAIL，第一条断言得到 `None`（`unit` 档尚未带 `transaction_mode`）。

- [ ] **Step 3：在 base 定义共享常量并注释原因**

在 `config/settings/base.py` 的数据库注释后、`DATABASES` 前加入：

```python
# SQLite 的默认 BEGIN 是 deferred：同一事务先 SELECT、再 INSERT 时，
# 其他写者已持锁会让这次「读事务升级写事务」直接 SQLITE_BUSY，
# busy_timeout 不会覆盖这条升级路径。BEGIN IMMEDIATE 在事务开始先拿写锁，
# 让并发写者按 busy_timeout 排队。所有 SQLite 档必须共用这一份值。
SQLITE_OPTIONS = {'transaction_mode': 'IMMEDIATE'}
```

把 base 的 `'OPTIONS': {}` 改成 `'OPTIONS': dict(SQLITE_OPTIONS)`。

- [ ] **Step 4：五个 profile 全部带入**

每个覆盖 `DATABASES` 的文件都把 `'OPTIONS'` 设为 `dict(SQLITE_OPTIONS)`（没有该键的补上）：

```python
DATABASES = {
    'default': {
        'ENGINE': 'django.db.backends.sqlite3',
        'NAME': ...,
        'OPTIONS': dict(SQLITE_OPTIONS),
    }
}
```

涉及：`development.py`、`standalone.py`、`server.py`、`e2e_slot.py`、`unit.py`。`server.py` 原有「busy_timeout 不重复写」的注释保留，并在其后补一句「transaction_mode 走同一 OPTIONS」；`e2e_slot.py`/`unit.py` 的整体覆盖注释保留。

- [ ] **Step 5：跑目标测试**

Run:

```bash
python manage.py test test.backend.test_sqlite_transaction_mode --verbosity=2
```

Expected: `Ran 2 tests ... OK`。

- [ ] **Step 6：跑 settings 既有回归**

Run:

```bash
python manage.py test apps.accounts test.backend.test_accounts_write_paths test.backend.test_user_setting_reads --verbosity=1
```

Expected: `OK`，无 FAIL/ERROR。重点看 `SettingsPutAtomicityTests`、`SettingsPutWriteShapeTests`、`MissingRowRaceTests` 仍绿。

- [ ] **Step 7：跑后端全套（配置改动影响所有 SQLite 档）**

Run:

```bash
python manage.py test --verbosity=1
```

Expected: `Ran 3121 tests ... OK`（基线 3119 + 本任务新增 2；若计数不同先核对收集结果，不能只看退出码）。
这条与 perf/e2e 不并跑；若失败，先修正 `transaction_mode` 对测试档的影响再提交。

- [ ] **Step 8：提交**

```bash
git add config/settings/base.py config/settings/development.py config/settings/standalone.py \
  config/settings/server.py config/settings/e2e_slot.py config/settings/unit.py \
  test/backend/test_sqlite_transaction_mode.py
git commit -m "fix(db): use immediate sqlite transactions for concurrent writes"
```

---

## Task 2：给 perf 脚本加独立客户端 token 模式

**Files:**
- Modify: `scripts/perf_load20.py:152-203`（seed 后增加只导出分支）
- Modify: `scripts/perf_load20.py:355-441`（CLI 与 heavy upload 路径）

**Interfaces:**
- Produces:
  - `--seed-only`：服务器侧建 20 个用户/DataFile，写 `--tokens-out` 后退出。
  - `--tokens-json PATH`：独立客户端读取 `[[token, file_id], ...]`，**不调用** `seed()`、不连 Django ORM。
  - `--upload-file PATH`：`--heavy upload` 使用客户端本地大文件。
- Consumes: 服务器侧 `LQDP_E2E_SLOT_DIR` 与 `DJANGO_SETTINGS_MODULE=config.settings.e2e_slot`。

- [ ] **Step 1：先确认当前脚本只能同机 seed+跑**

Run:

```bash
python scripts/perf_load20.py --help
```

Expected: 没有 `--tokens-json` / `--seed-only` / `--upload-file`。这一条是改动前的基线。

- [ ] **Step 2：加 CLI 参数**

在 `main()` 的 `--out` 后加入：

```python
ap.add_argument('--tokens-json', default='',
                help='独立客户端：读取服务器 seed 出的 [[token,file_id],...]，不建用户/不连库')
ap.add_argument('--seed-only', action='store_true',
                help='只在服务器侧建 perf 用户/DataFile，写 --tokens-out 后退出')
ap.add_argument('--tokens-out', default='',
                help='--seed-only 时写 tokens JSON（权限 600）')
ap.add_argument('--upload-file', default='',
                help='--heavy upload 的本地大文件；缺省用 Data/SampleData 的 BIG_REL')
```

- [ ] **Step 3：把 seed 与 load 解耦**

在 `probe_health(args.base)` 之后、创建 `clients` 之前改成：

```python
if args.seed_only:
    pairs = seed(args.base, args.users, True)
    if not args.tokens_out:
        sys.exit('--seed-only 需要 --tokens-out')
    with open(args.tokens_out, 'w', encoding='utf-8') as f:
        json.dump(pairs, f)
    print(f'tokens -> {args.tokens_out}', flush=True)
    return 0

if args.tokens_json:
    with open(args.tokens_json, encoding='utf-8') as f:
        rows = json.load(f)
    pairs = [(row[0], row[1]) for row in rows]
else:
    pairs = seed(args.base, args.users, True)
```

- [ ] **Step 4：heavy upload 使用显式文件**

把 `--heavy upload` 的存在性检查改成：

```python
upload_path = args.upload_file or os.path.join(ROOT, BIG_REL)
if args.heavy == 'upload' and not os.path.exists(upload_path):
    sys.exit('--heavy upload 需要基线大文件（--upload-file 或 Data/SampleData）')
```

把 `_run_heavy` 分支里的 `os.path.join(ROOT, BIG_REL)` 改成 `upload_path`。不改变 `--heavy job/export` 语义。

- [ ] **Step 5：静态检查**

Run:

```bash
python -m py_compile scripts/perf_load20.py
python scripts/perf_load20.py --help | grep -E -- '--tokens-json|--seed-only|--tokens-out|--upload-file'
```

Expected: 四个参数都出现，编译无输出。

- [ ] **Step 6：提交**

```bash
git add scripts/perf_load20.py
git commit -m "test(perf): allow lan client to reuse server-seeded tokens"
```

---

## Task 3：局域网客户端复测 D5（硬门）

**本任务变量（执行前填实到 shell，不写进仓库）：**

```bash
TARGET_HOST=<部署服务器 SSH 别名>
TARGET_LAN_IP=<服务器局域网 IP>
LAN_CLIENT=<与服务器同局域网的 Windows 客户端>
PERF_USER=bpsemi
PERF_ROOT=/home/$PERF_USER/lqdp-perf
VENV=/home/$PERF_USER/project/LQ_DataPrase/.venv/bin/python
APP_SHA=a8d955704e36dd29a2f01939e3e32a8ad64143b3
```

**Files:**
- Create (server, temp): `$PERF_ROOT/src`、`$PERF_ROOT/slot`
- Create (local evidence): `tasks/release-1.0/rc.1/perf-target/*.json`
- Test: `python scripts/perf_load20.py`（Task 2 已加参数）

**Interfaces:**
- Consumes: Task 1 的 `transaction_mode=IMMEDIATE`；Task 2 的 `--seed-only/--tokens-json/--upload-file`。
- Produces: `perf-target/{mixed,heavy-job,heavy-upload,heavy-export}.json` 与服务器 RSS 峰值记录。

- [ ] **Step 1：在服务器建隔离 perf 实例（不碰生产库）**

```bash
# 本地：把 RC 代码打包并上传
git archive --format=tar.gz -o /tmp/lqdp-perf-$APP_SHA.tar.gz "$APP_SHA"
scp /tmp/lqdp-perf-$APP_SHA.tar.gz "$TARGET_HOST":/tmp/
ssh "$TARGET_HOST" 'set -e
  rm -rf "$HOME/lqdp-perf"; mkdir -p "$HOME/lqdp-perf/src" "$HOME/lqdp-perf/slot/media" "$HOME/lqdp-perf/slot/temp"
  tar -xzf /tmp/lqdp-perf-'"$APP_SHA"'.tar.gz -C "$HOME/lqdp-perf/src"
  # 性能夹具按仓库 Data/SampleData 的同一相对路径准备（20M 与 276M 两只）
  mkdir -p "$HOME/lqdp-perf/src/Data/SampleData/Batch/FT/BP01-2605220057/R2605230015"'
```

把 `Data/SampleData/Batch/FT/BP01-2605220057/R2605230015/` 下 `FT1-FT1-1`（276M）与 `FT1-FT1-2`（20M）两只 CSV 上传到同路径；不复制整个 `Data/`。

- [ ] **Step 2：建 perf slot 并 seed token**

```bash
ssh "$TARGET_HOST" 'set -e
  cd "$HOME/lqdp-perf/src"
  export LQDP_E2E_SLOT_DIR="$HOME/lqdp-perf/slot"
  export DJANGO_SETTINGS_MODULE=config.settings.e2e_slot
  export MPLCONFIGDIR="$HOME/lqdp-perf/slot/.mpl"
  '"$VENV"' manage.py migrate --noinput
  nohup '"$VENV"' manage.py runserver 0.0.0.0:21099 --noreload \
    > "$HOME/lqdp-perf/server.log" 2>&1 & echo $! > "$HOME/lqdp-perf/server.pid"
  sleep 3
  curl -fsS http://127.0.0.1:21099/api/v1/health/
  '"$VENV"' scripts/perf_load20.py --base http://127.0.0.1:21099 --users 20 \
    --seed-only --tokens-out "$HOME/lqdp-perf/tokens.json"
  chmod 600 "$HOME/lqdp-perf/tokens.json"'
```

Expected: `health 200`，`tokens 20 first_file_id ...`（seed 的 20 个 DataFile 都指向 20M 文件）。

- [ ] **Step 3：只放行局域网客户端到 21099**

```bash
ssh "$TARGET_HOST" 'sudo ufw allow from '"$LAN_CLIENT"' to any port 21099 proto tcp'
```

若现场没有 ufw，用既有防火墙做同等最小放行；测试结束在 Step 7 删除。不要把 21099 暴露到公网。

- [ ] **Step 4：客户端准备 token 与本地大文件**

```bash
mkdir -p tasks/release-1.0/rc.1/perf-target
scp "$TARGET_HOST":/home/bpsemi/lqdp-perf/tokens.json tasks/release-1.0/rc.1/perf-target/tokens.json
chmod 600 tasks/release-1.0/rc.1/perf-target/tokens.json
# 客户端本地准备 276M 样例；路径写入 UPLOAD_FILE
```

`LAN_CLIENT` 必须与 `TARGET_HOST` 同一局域网，不能走 Tailscale/公网；否则 P95 不是 D5 口径。

- [ ] **Step 5：跑 mixed 与三类 heavy**

```bash
python scripts/perf_load20.py --base http://$TARGET_LAN_IP:21099 --users 20 --rounds 6 \
  --warmup 1 --tokens-json tasks/release-1.0/rc.1/perf-target/tokens.json \
  --out tasks/release-1.0/rc.1/perf-target/mixed.json

python scripts/perf_load20.py --base http://$TARGET_LAN_IP:21099 --users 20 --rounds 6 \
  --warmup 1 --tokens-json tasks/release-1.0/rc.1/perf-target/tokens.json \
  --heavy job --job-submits 6 \
  --compare tasks/release-1.0/rc.1/perf-target/mixed.json \
  --out tasks/release-1.0/rc.1/perf-target/heavy-job.json

python scripts/perf_load20.py --base http://$TARGET_LAN_IP:21099 --users 20 --rounds 6 \
  --warmup 1 --tokens-json tasks/release-1.0/rc.1/perf-target/tokens.json \
  --heavy upload --upload-file "$UPLOAD_FILE" \
  --out tasks/release-1.0/rc.1/perf-target/heavy-upload.json

python scripts/perf_load20.py --base http://$TARGET_LAN_IP:21099 --users 20 --rounds 6 \
  --warmup 1 --tokens-json tasks/release-1.0/rc.1/perf-target/tokens.json \
  --heavy export \
  --out tasks/release-1.0/rc.1/perf-target/heavy-export.json
```

- [ ] **Step 6：记录 RSS 与磁盘，并按门限判定**

```bash
ssh "$TARGET_HOST" 'ps -o pid,rss,vsz,etime,cmd -p "$(cat "$HOME/lqdp-perf/server.pid")"; df -h /'
```

门限（与 D5 一致）：

| 指标 | 门限 | 判定 |
|---|---:|---|
| browse（dashboard / files）P95 | ≤1500ms | 必须通过 |
| 作业提交稳定态 P95 | ≤3000ms | 必须通过 |
| 重活期间轻请求劣化 | ≤2× mixed P95 | 必须通过 |
| 错误率（5xx/连接失败） | <1% | 必须通过 |
| 后端峰值 RSS | ≤4GB | 必须通过 |
| 服务器磁盘可用 | ≥20% | 必须通过 |

**硬门：** 只要 `database is locked` 仍出现，或错误率 ≥1%，或 browse P95 >1500ms，Task 3 失败。失败时保留 JSON/日志、停止后续 D3 切换，另开性能整改；不得改门限、不得把 Tailscale 结果冒充局域网结果。

- [ ] **Step 7：清理隔离 perf 环境**

```bash
ssh "$TARGET_HOST" 'set -e
  kill "$(cat "$HOME/lqdp-perf/server.pid")" 2>/dev/null || true
  rm -rf "$HOME/lqdp-perf"
  sudo ufw delete allow from '"$LAN_CLIENT"' to any port 21099 proto tcp 2>/dev/null || true'
rm -f tasks/release-1.0/rc.1/perf-target/tokens.json
```

确认 21099 无监听；生产 18000/8124 未动。证据 JSON 不入库，路径留在本机证据目录。

---

## Task 4：切换前冻结、备份与回滚包

**本任务变量：**

```bash
TARGET_HOST=<部署服务器 SSH 别名>
APP_HOST=<当前用户访问的域名或 IP，禁止填 *>
APP_SHA=a8d955704e36dd29a2f01939e3e32a8ad64143b3
OLD_SRC=/home/bpsemi/project/LQ_DataPrase
OLD_DATA=/home/bpsemi/LQ-DataPrase
ROLLBACK_ROOT=/srv/lqdp-rollback-$(date +%Y%m%d%H%M)
```

**Files:**
- Create: `$ROLLBACK_ROOT/{old-src.tar.gz,old-dist.tar.gz,db.sqlite3,media.tar.gz,server.env,nginx.conf}`（服务器，权限 600）
- Create: `tasks/release-1.0/rc.1/rollback/PLAYBOOK.md`（本机证据，记录实际路径）

- [ ] **Step 1：冻结代码与前端**

```bash
git fetch --tags
git rev-parse "$APP_SHA"
git describe --tags --exact-match "$APP_SHA"   # 期望 v1.0.0-rc.1
npm run build                                  # 产出 frontend/dist
sha256sum frontend/dist/index.html
```

Expected: SHA 与 tag 一致；build 成功。此后不改产品代码，只允许修本计划内的配置/脚本。

- [ ] **Step 2：记录线上基线**

```bash
ssh "$TARGET_HOST" 'set -e
  mkdir -p '"$ROLLBACK_ROOT"'
  chmod 700 '"$ROLLBACK_ROOT"'
  ps -o pid,lstart,etime,args -p "$(pgrep -f "manage.py runserver 127.0.0.1:18000" | head -1)" \
    > '"$ROLLBACK_ROOT"'/live-process.txt
  curl -fsS http://127.0.0.1:18000/api/v1/health/ > '"$ROLLBACK_ROOT"'/health-http.txt
  curl -kfsS https://127.0.0.1:8124/api/v1/health/ > '"$ROLLBACK_ROOT"'/health-tls.txt
  sha256sum '"$OLD_DATA"'/db.sqlite3 /etc/nginx/conf.d/lqdp-tls.conf > '"$ROLLBACK_ROOT"'/baseline.sha256
  find '"$OLD_DATA"'/media -type f | wc -l > '"$ROLLBACK_ROOT"'/media-count.txt
  du -sb '"$OLD_DATA"'/media > '"$ROLLBACK_ROOT"'/media-size.txt'
```

Expected: HTTP/TLS 200；记录 PID、DB 哈希、nginx 哈希、媒体数量/大小。

- [ ] **Step 3：做停写一致的 DB 快照与 media 归档**

```bash
ssh "$TARGET_HOST" 'set -e
  '"$OLD_SRC"'/.venv/bin/python - '"$OLD_DATA"'/db.sqlite3 '"$ROLLBACK_ROOT"'/db.sqlite3 <<'"'"'PY'"'"'
import sqlite3, sys
src = sqlite3.connect(f"file:{sys.argv[1]}?mode=ro", uri=True, timeout=30)
dst = sqlite3.connect(sys.argv[2])
src.backup(dst); dst.close(); src.close()
print("db snapshot ok")
PY
  tar -czf '"$ROLLBACK_ROOT"'/media.tar.gz -C '"$OLD_DATA"' media
  cp '"$OLD_SRC"'/.env '"$ROLLBACK_ROOT"'/server.env
  cp /etc/nginx/conf.d/lqdp-tls.conf '"$ROLLBACK_ROOT"'/nginx.conf
  tar -czf '"$ROLLBACK_ROOT"'/old-src.tar.gz -C '"$OLD_SRC"' \
    --exclude=.venv --exclude=.git --exclude=node_modules --exclude=Data .
  tar -czf '"$ROLLBACK_ROOT"'/old-dist.tar.gz -C '"$OLD_SRC"' frontend/dist
  chmod 600 '"$ROLLBACK_ROOT"'/*
  ls -lh '"$ROLLBACK_ROOT"'
  sha256sum '"$ROLLBACK_ROOT"'/* > '"$ROLLBACK_ROOT"'/SHA256SUMS'
```

Expected: DB 快照可打开；media 归档可列出顶层 `media/`；`server.env` 含现有 `SECRET_KEY`（不打印值）。

这是**预检快照**；切流时 Task 6 会在旧进程停止后再做一次 `db-final.sqlite3` 与
`media-final.tar.gz`，正式回滚使用后者。

- [ ] **Step 4：确保旧 key 能解既有 SFTP 配置**

当前线上 `SFTP_CONFIG_KEY` 为空，development 档用
`PBKDF2(SECRET_KEY, b'dataphrase.sftp.config', 390000)` 派生。server 档要求显式值；
切换前生成同一派生值到临时文件（不打印）：

```bash
ssh "$TARGET_HOST" 'set -e
  '"$OLD_SRC"'/.venv/bin/python - "$OLD_SRC/.env" /tmp/sftp-config.key <<'"'"'PY'"'"'
import base64, sys
from pathlib import Path
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC
line = next(l for l in Path(sys.argv[1]).read_text().splitlines() if l.startswith("SECRET_KEY="))
secret = line.split("=", 1)[1].strip().strip('"').strip("'")
kdf = PBKDF2HMAC(algorithm=hashes.SHA256(), length=32,
                 salt=b"dataphrase.sftp.config", iterations=390000)
Path(sys.argv[2]).write_text(base64.urlsafe_b64encode(kdf.derive(secret.encode())).decode() + "\n")
PY
  chmod 600 /tmp/sftp-config.key
  # 用副本库验证能解一条现存 SFTP 配置；只打印 succeeded，不打印明文
  '"$OLD_SRC"'/.venv/bin/python - '"$ROLLBACK_ROOT"'/db.sqlite3 /tmp/sftp-config.key <<'"'"'PY'"'"'
import os, sqlite3, sys
os.environ["DJANGO_SETTINGS_MODULE"] = "config.settings.server"
os.environ["LQDP_SERVER_BASE_DIR"] = "/tmp/lqdp-key-probe"
os.environ["DJANGO_ALLOWED_HOSTS"] = "127.0.0.1,localhost"
os.environ["SECRET_KEY"] = "probe-only"
os.environ["SFTP_CONFIG_KEY"] = open(sys.argv[2]).read().strip()
import django; django.setup()
db = sqlite3.connect(sys.argv[1])
row = db.execute("SELECT password FROM sftp_sftpconfig LIMIT 1").fetchone()
if not row:
    print("sftp config: none")
else:
    from apps.sftp.crypto import decrypt
    decrypt(row[0])
    print("sftp config: decrypt ok")
PY'
```

Expected: `sftp config: decrypt ok`（无配置时 `none` 也算通过）。把 `/tmp/sftp-config.key` 的值写入新 `server.env` 后删除临时文件。

- [ ] **Step 5：写回滚 PLAYBOOK**

在本机 `tasks/release-1.0/rc.1/rollback/PLAYBOOK.md` 写清：

```markdown
# 1.0 切换回滚
- 旧进程：<PID/启动命令>
- 旧数据：/home/bpsemi/LQ-DataPrase
- 快照：<ROLLBACK_ROOT>/db.sqlite3 和 media.tar.gz
- 停止新服务：systemctl stop lqdp
- 恢复库：cp <ROLLBACK_ROOT>/db.sqlite3 <OLD_DATA>/db.sqlite3
- 恢复媒体：rm -rf <OLD_DATA>/media && tar -xzf <ROLLBACK_ROOT>/media.tar.gz -C <OLD_DATA>
- 恢复代码/环境：解包 old-src/old-dist，恢复 .env 与 nginx 配置
- 启动旧进程：<旧启动命令；必须与 live-process.txt 一致>
- 验收：HTTP 18000 + TLS 8124 health 200；浏览器登录；DB/media 计数核对
- 触发条件：D3 任一硬项失败、登录/上传/分析不可用、迁移不可完成、5xx 持续
```

PLAYBOOK 只写路径与命令，不写任何密钥值。

- [ ] **Step 6：安排窗口并通知**

在 `docs/tasks/todo.md` 记录窗口、影响（登录/上传/分析短暂中断）、回滚触发条件。
未得到窗口确认前，不执行 Task 6 的切流。

---

## Task 5：按 §9.1 安装 server 档（staging，不切流）

**Files:**
- Create: `/srv/lqdp-src`、`/srv/lqdp`、`/srv/lqdp-backup`、`/etc/lqdp/server.env`
- Install: `deploy/lqdp.service`、`deploy/lqdp-backup.service/.timer`、`deploy/lqdp-backup-media.service/.timer`
- Modify: `/etc/nginx/conf.d/lqdp.conf`（先备份现有配置）

**Interfaces:**
- Consumes: Task 4 的 `/tmp/sftp-config.key`、`$ROLLBACK_ROOT/db.sqlite3`、media 归档、RC `frontend/dist`。
- Produces: system user `lqdp`、`/srv/lqdp-src/.venv`、可启动的 `lqdp.service`、未切流的 staging 实例。

- [ ] **Step 1：创建服务用户与目录**

```bash
ssh "$TARGET_HOST" 'sudo useradd --system --home /srv/lqdp-src --shell /usr/sbin/nologin lqdp || true
  sudo install -d -o lqdp -g lqdp -m 750 /srv/lqdp /srv/lqdp-backup /srv/lqdp-src
  sudo install -d -o root -g lqdp -m 750 /etc/lqdp'
```

- [ ] **Step 2：安装 RC1 代码与前端**

```bash
git archive --format=tar.gz -o /tmp/lqdp-$APP_SHA.tar.gz "$APP_SHA"
scp /tmp/lqdp-$APP_SHA.tar.gz "$TARGET_HOST":/tmp/
tar -czf /tmp/lqdp-dist-$APP_SHA.tar.gz -C . frontend/dist
scp /tmp/lqdp-dist-$APP_SHA.tar.gz "$TARGET_HOST":/tmp/
ssh "$TARGET_HOST" 'sudo tar -xzf /tmp/lqdp-'"$APP_SHA"'.tar.gz -C /srv/lqdp-src
  sudo mkdir -p /srv/lqdp-src/frontend
  sudo tar -xzf /tmp/lqdp-dist-'"$APP_SHA"'.tar.gz -C /srv/lqdp-src/frontend --strip-components=1
  sudo chown -R lqdp:lqdp /srv/lqdp-src'
```

- [ ] **Step 3：建 venv 并装依赖**

```bash
ssh "$TARGET_HOST" 'sudo -u lqdp python3.13 -m venv /srv/lqdp-src/.venv
  sudo -u lqdp /srv/lqdp-src/.venv/bin/pip install --upgrade pip
  sudo -u lqdp /srv/lqdp-src/.venv/bin/pip install -r /srv/lqdp-src/requirements/base.txt'
```

Expected: `python -V` = 3.13.x；`pip show django` = 6.0.9（与 RC 依赖一致）。

- [ ] **Step 4：写 server.env**

```bash
ssh "$TARGET_HOST" 'set -e
  OLD_ENV=/home/bpsemi/project/LQ_DataPrase/.env
  APP_HOST='"$APP_HOST"'
  SECRET=$(sed -n "s/^SECRET_KEY=//p" "$OLD_ENV" | head -1)
  SFTP=$(cat /tmp/sftp-config.key)
  BOOT=$(openssl rand -hex 16)
  umask 077
  cat > /tmp/lqdp-server.env <<EOF
DJANGO_SETTINGS_MODULE=config.settings.server
LQDP_SERVER_BASE_DIR=/srv/lqdp
DJANGO_ALLOWED_HOSTS=$APP_HOST,127.0.0.1,localhost
SECRET_KEY=$SECRET
SFTP_CONFIG_KEY=$SFTP
LQDP_BOOTSTRAP_ADMIN_PASSWORD=$BOOT
MPLCONFIGDIR=/srv/lqdp/.mpl
EOF
  sudo install -o root -g lqdp -m 640 /tmp/lqdp-server.env /etc/lqdp/server.env
  rm -f /tmp/lqdp-server.env
  sudo grep -n CHANGE_ME /etc/lqdp/server.env || true'
```

Expected: 无 `CHANGE_ME`；`SECRET_KEY` 与旧 `.env` 一致；`SFTP_CONFIG_KEY` 为派生值。
不要用 `*` 作为 `DJANGO_ALLOWED_HOSTS`。

- [ ] **Step 5：安装中文字体与备份 unit**

```bash
ssh "$TARGET_HOST" 'sudo apt-get update && sudo apt-get install -y fontconfig fonts-noto-cjk
  cd /srv/lqdp-src
  sudo install -m 644 deploy/lqdp.service /etc/systemd/system/lqdp.service
  sudo install -m 644 deploy/lqdp-backup.service deploy/lqdp-backup.timer \
    deploy/lqdp-backup-media.service deploy/lqdp-backup-media.timer /etc/systemd/system/
  sudo systemd-analyze verify /etc/systemd/system/lqdp.service \
    /etc/systemd/system/lqdp-backup.service /etc/systemd/system/lqdp-backup.timer \
    /etc/systemd/system/lqdp-backup-media.service /etc/systemd/system/lqdp-backup-media.timer
  sudo systemctl daemon-reload'
```

同时把 `deploy/lqdp.service` 里的 `WorkingDirectory/ExecStart` 与 §9.1 核对为
`/srv/lqdp-src`、`standalone.py --host 127.0.0.1 --port 8000`；不要复制完不改用户/路径。

- [ ] **Step 6：准备 staging 数据副本**

```bash
ssh "$TARGET_HOST" 'set -e
  sudo cp '"$ROLLBACK_ROOT"'/db.sqlite3 /srv/lqdp/db.sqlite3
  sudo tar -xzf '"$ROLLBACK_ROOT"'/media.tar.gz -C /srv/lqdp
  sudo mkdir -p /srv/lqdp/.mpl
  sudo chown -R lqdp:lqdp /srv/lqdp'
```

不要移动或删除 `/home/bpsemi/LQ-DataPrase`；它是回滚源。

- [ ] **Step 7：启动 staging 并验最小面**

```bash
ssh "$TARGET_HOST" 'sudo systemctl start lqdp
  sleep 6
  systemctl is-active lqdp
  curl -fsS http://127.0.0.1:8000/api/v1/health/'
```

Expected: `active`，health 200；`journalctl -u lqdp -n 80` 无 traceback。
随后用 SSH 隧道在浏览器打开 `http://127.0.0.1:8000`，用真实账号登录，确认
`v1.0.0-rc.1`、文件列表非空、`/analysis` 深链渲染；**此时 nginx 仍指向旧 18000，用户无感**。

- [ ] **Step 8：迁移检查与备份命令 dry run**

```bash
ssh "$TARGET_HOST" 'set -a; . /etc/lqdp/server.env; set +a
  cd /srv/lqdp-src
  .venv/bin/python manage.py migrate --check
  .venv/bin/python manage.py backup_db --dest /srv/lqdp-backup --dry-run
  .venv/bin/python manage.py backup_media --dest /srv/lqdp-backup --dry-run'
```

Expected: `migrate --check` rc=0；两个 dry-run 成功（若命令不支持 `--dry-run`，改用
`--help` 确认参数后跳过，不写假结果）。

---

## Task 6：切流并跑完整 D3（14 项）

**Files:**
- Modify: `/etc/nginx/conf.d/lqdp.conf` 或现场 vhost（先备份）
- Evidence: `tasks/release-1.0/rc.1/linux-target/**`

**Interfaces:**
- Consumes: Task 5 的 `lqdp.service`、`/srv/lqdp` staging 数据、`$ROLLBACK_ROOT`。
- Produces: 线上 `systemd standalone.py + nginx TLS`、D3 14 项结果、可回滚的 RC1 运行态。

- [ ] **Step 1：切流前最后一次停写快照**

```bash
ssh "$TARGET_HOST" 'set -e
  # 1) 停旧手工进程（命令必须与 live-process.txt 一致）
  kill "$(pgrep -f "manage.py runserver 127.0.0.1:18000" | head -1)"
  for i in $(seq 1 20); do pgrep -f "manage.py runserver 127.0.0.1:18000" >/dev/null || break; sleep 0.5; done
  # 2) 旧进程退出后做最终一致性快照
  '"$OLD_SRC"'/.venv/bin/python - '"$OLD_DATA"'/db.sqlite3 '"$ROLLBACK_ROOT"'/db-final.sqlite3 <<'"'"'PY'"'"'
import sqlite3, sys
src = sqlite3.connect(f"file:{sys.argv[1]}?mode=ro", uri=True, timeout=30)
dst = sqlite3.connect(sys.argv[2]); src.backup(dst); dst.close(); src.close(); print("final db ok")
PY
  tar -czf '"$ROLLBACK_ROOT"'/media-final.tar.gz -C '"$OLD_DATA"' media
  sudo systemctl stop lqdp
  sudo cp '"$ROLLBACK_ROOT"'/db-final.sqlite3 /srv/lqdp/db.sqlite3
  sudo rm -rf /srv/lqdp/media && sudo tar -xzf '"$ROLLBACK_ROOT"'/media-final.tar.gz -C /srv/lqdp
  sudo chown -R lqdp:lqdp /srv/lqdp
  sudo systemctl start lqdp
  sleep 6
  systemctl is-active lqdp
  curl -fsS http://127.0.0.1:8000/api/v1/health/'
```

Expected: `active`、health 200；启动日志中迁移只跑 0007–0010/jobs 0002（若已跑过则为 no-op）。

- [ ] **Step 2：切 nginx 到新后端**

先备份现有 vhost，并保留现有外部端口映射（`18124 → 8124`）；如现场允许 443，
同一 server 块可额外 `listen 443 ssl`，不改变现有书签入口。

```bash
ssh "$TARGET_HOST" 'set -e
  sudo cp /etc/nginx/conf.d/lqdp-tls.conf /etc/nginx/conf.d/lqdp-tls.conf.pre-1.0
  sudo python3 - <<PY
from pathlib import Path
p = Path("/etc/nginx/conf.d/lqdp-tls.conf")
s = p.read_text()
s = s.replace("proxy_pass http://127.0.0.1:18000;", "proxy_pass http://127.0.0.1:8000;")
p.write_text(s)
PY
  sudo nginx -t
  sudo systemctl reload nginx
  curl -kfsS https://127.0.0.1:8124/api/v1/health/'
```

Expected: `nginx -t` successful；TLS health 200；客户端仍用原 `https://<APP_HOST>:18124` 入口。
若 `server_name`/`ALLOWED_HOSTS` 不一致，先按 §9.1 同步并重签/复制证书，再 reload。

- [ ] **Step 3：跑 §9.2 的 14 项并逐项记录**

在服务器本机与浏览器执行，证据写入 `tasks/release-1.0/rc.1/linux-target/`：

| # | 命令/操作 | 通过判据 |
|---|---|---|
| 1 | `systemctl is-active lqdp nginx` | 两者 `active` |
| 2 | `curl -fsS http://127.0.0.1:8000/api/v1/health/` | 200 |
| 3 | `curl --resolve <APP_HOST>:8124:127.0.0.1 --cacert <crt> https://<APP_HOST>:8124/api/v1/health/` | 200；证书 SAN 含 `<APP_HOST>` |
| 4 | 浏览器登录 | 进入仪表板，顶栏 `v1.0.0-rc.1` |
| 5 | 浏览器上传 CSV/ZIP | 列表出现，解析 `ready` |
| 6 | 打开直方图/晶圆/相关性 | 有数据，console 0 error |
| 7 | 导出含中文标题的图表/报表 | 产物无豆腐块（必须走导出作业，不是直接 matplotlib） |
| 8 | 浏览器直接刷新 `/analysis` | 渲染分析页，不是 404 |
| 9 | `systemctl kill -s SIGKILL lqdp; sleep 6` | active，health 200 |
| 10 | `systemctl kill -s SIGTERM lqdp; sleep 3` | 日志有优雅关闭、无 traceback |
| 11 | `set -a; . /etc/lqdp/server.env; set +a; cd /srv/lqdp-src; .venv/bin/python manage.py migrate --check` | rc=0 |
| 12 | `systemctl start lqdp-backup.service lqdp-backup-media.service` | 两个 journal 有成功行，产物在 `/srv/lqdp-backup` |
| 13 | 本次 v0.9.0→RC1 切流 | 版本徽标/health/业务全绿；DataFile/批次组合计数与 Task 4 基线一致（本轮记录 122/7，以切流前实测为准） |
| 14 | 按 §9.4 回退 v0.9.0 再升回 RC1 | 数据未丢，回滚步骤可复现 |

第 7 项执行细节：在分析页选一个 `ready` 文件，提交导出作业；下载产物后用
`openpyxl` 读取工作表并查看图表/标题，或打开导出的 PNG 直接确认中文不是方块；
把产物路径与检查结果写进证据，不只看“导出成功”。

第 14 项执行细节（维护窗口内，用户不可写）：

1. `sudo systemctl stop lqdp`；nginx 暂不改（仍指 8000，先停流）。
2. 恢复旧数据：`cp $ROLLBACK_ROOT/db-final.sqlite3 $OLD_DATA/db.sqlite3`；
   恢复 `$ROLLBACK_ROOT/media-final.tar.gz` 到 `$OLD_DATA`。
3. 启动旧进程（`live-process.txt` 里的命令；`cd $OLD_SRC`，`source .env`，
   `python manage.py runserver 127.0.0.1:18000 --noreload`）；nginx 临时改回 18000。
4. 验证旧版 health 200、浏览器登录、DataFile 计数与 Task 4 基线一致；记录 `v0.9.0` 证据。
5. 停旧进程；把 nginx 改回 8000；`sudo systemctl start lqdp`；必要时把 RC1 的
   `/srv/lqdp` 数据恢复到切流前快照（若回退期间没有写，可直接沿用）。
6. 再次 health/版本/业务验证，记录“已升回 RC1”。

- [ ] **Step 4：D3 结果判定**

只有 14/14 全通过才可写 `Linux 服务器：全部通过`。任何一项失败按 Task 4 的
PLAYBOOK 回滚，不得把 staging 结果当成正式 D3，也不得用 `--insecure`/跳过证书校验
伪造第 3 项。

---

## Task 7：证据、观察期与收口

**Files:**
- Modify: `docs/reference/release-evidence-1.0.0-rc.1.md`
- Modify: `docs/reference/server-deployment.md` §9.6
- Modify: `docs/tasks/todo.md`

- [ ] **Step 1：更新证据文档**

在 `release-evidence-1.0.0-rc.1.md` 增加：
- `v1.0.0-rc.1` 同一 SHA 的 D5 四份 JSON 关键值、门限判定与客户端网络说明；
- D3 14 项命令/结果/证据路径；
- 备份恢复与回滚包路径；
- 观察期起止、回退触发条件、责任人。
不得把 D3 预验的“10 通过/4 部分”写成 14/14；不得把 Tailscale 结果写成局域网结果。

- [ ] **Step 2：更新 server-deployment §9.6**

把预验段落的结论替换为本次正式切换结果：拓扑、端口、14 项结果、D5 数值、
遗留例外与签认人。保留“当前生产曾用 dev 档”的历史记录，避免下次误判。

- [ ] **Step 3：跑收口门禁**

```bash
cd /c/Users/Administrator/Desktop/DataPrase/LQ-DataPrase/.worktrees/1.0-rc.1
python manage.py test --verbosity=1                     # 后端全套，日志看 Ran/OK
cd frontend && npx vitest run                           # 前端单测
npm run lint:e2e                                        # e2e 类型
```

后端全套与 perf/e2e 不并跑；每条命令独立执行。任何 FAIL/ERROR 先修再收口。

- [ ] **Step 4：清理与保留**

- 删除 perf slot、临时 nginx、临时 token、staging 副本；确认 `18001/18100/21099` 无监听。
- 保留 `$ROLLBACK_ROOT`、D3/D5 证据、`db-final.sqlite3`、`media-final.tar.gz` 至少到观察期结束。
- 旧进程/旧数据目录在观察期内不删除；回滚包必须可解包验证一次。

- [ ] **Step 5：记录阻塞**

在 `docs/tasks/todo.md` 写明：
- D3/D5 是否通过、例外、签认人；
- D2 Windows 安装包与 D6 GA 签署仍未完成；
- 未通过 D5 时不得打 1.0 GA tag、不得对外宣布 1.0。

- [ ] **Step 6：提交（仅代码/文档，不 push）**

```bash
git add config/settings scripts/perf_load20.py test/backend/test_sqlite_transaction_mode.py \
  docs/superpowers/plans/2026-11-28-sqlite-lock-and-d3-cutover.md \
  docs/reference/release-evidence-1.0.0-rc.1.md docs/reference/server-deployment.md docs/tasks/todo.md
git commit -m "chore(release): record sqlite lock fix and target d3/d5 verification"
```

---

## Self-Review

- **Spec coverage:** D5 锁根因/修复/局域网复测 → Task 1–3；§9.1 安装与数据切换 → Task 4–6；
  D3 14 项 → Task 6 Step 3；证据/观察期/回滚 → Task 7。D2 Windows 与 D6 GA 签署明确不在本计划。
- **Placeholder scan:** 环境变量均为执行前填实的 SSH/主机变量；没有 TBD/“稍后实现”；
  `server.env` 的密钥不写入计划，由旧 env 与派生文件在服务器现场生成。
- **Type consistency:** `SQLITE_OPTIONS`、`--tokens-json/--seed-only/--tokens-out/--upload-file`
  在 Task 1/2/3 中命名一致；D3 的 `lqdp.service`/`/srv/lqdp`/`/srv/lqdp-src` 与
  `server-deployment.md` §9.1 一致。

## Execution Handoff

计划已保存到 `docs/superpowers/plans/2026-11-28-sqlite-lock-and-d3-cutover.md`。

两种执行方式：

1. **Subagent-Driven（推荐）**：每个 Task 派新实现者，Task 后做规格+质量审查，失败最多 5 轮修复；适合本计划跨代码、性能、部署三层。
2. **Inline Execution**：在当前会话按 Task 批量执行，每个 Task 结束设检查点。

选哪种？
