# 服务器形态部署指南（局域网 · 单进程 · nginx TLS 反代）

适用：把 LQ-DataPrase 后端部署到一台局域网服务器上，约 20 人用浏览器访问。
形态依据见 `docs/specs/2026-10-14-server-deployment-first-run-design.md`（单进程 + Django 同源服务 SPA）。
可直接安装的环境文件与 systemd 模板在仓库 `deploy/`（入库跟踪），**配置正文只在那里维护**，
本文只写判断依据、安装顺序与验收。

**服务器 OS 已拍板：Linux（2026-10-23）。** 进程模型走**方案 A**：systemd 直接跑
`standalone.py`（单进程、`runserver --noreload`、Django 自己对外发静态与 SPA）。
gunicorn 那一档（方案 B）记在 §6，本轮不做。本文的命令行全部按 bash/systemd 写；
`set X=...` 那种 cmd 写法已经没有了。

## 1. 必须提前准备的东西

| 环境变量 | 必填 | 说明 |
|---|---|---|
| `DJANGO_SETTINGS_MODULE` | 是 | 固定 `config.settings.server` |
| `LQDP_SERVER_BASE_DIR` | 是 | 可写**本地盘**。决定 `db.sqlite3` / `media/` / `staticfiles/` 的位置。**不能指网络盘**（WAL 依赖共享内存映射，NFS/SMB 上不安全） |
| `DJANGO_ALLOWED_HOSTS` | 是 | 逗号分隔的具体 IP/主机名，例：`lqdp.example.internal,127.0.0.1`。**必须包含 nginx 的 `server_name`**（它原样转发 Host，见 §9），否则所有请求被判 400；忘记设就不启动；填 `*` 也需要另外设 `LQDP_ALLOW_WILDCARD_HOSTS=1` |
| `SECRET_KEY` | 是 | 不能用 `base.py` 里那个 `django-insecure-…` 开发默认值（它随源码分发，等同没有密钥） |
| `SFTP_CONFIG_KEY` | 是 | Fernet 密钥：`python -c "from cryptography.fernet import Fernet;print(Fernet.generate_key().decode())"`。**必须环境给定，本档不提供从 SECRET_KEY 派生的回落**（见 §5 缺陷说明） |
| `LQDP_BOOTSTRAP_ADMIN_PASSWORD` | 首次启动必填 | 见 §2；建完管理员就可以撤掉 |

生成 `SECRET_KEY`：
```
python -c "from django.core.management.utils import get_random_secret_key;print(get_random_secret_key())"
```

### 1.1 系统包与运行时前置件

| 项 | 要求 | 为什么 |
|---|---|---|
| Python | 3.13.x，与开发机同一大版本 | `requirements/base.txt` 的钉版（Django 6.0.5 / pandas 3.0.3 / numpy 2.4.6 / matplotlib 3.10.9）是按 3.13 的二进制兼容窗口选的 |
| systemd | 发行版自带即可 | §3 的 unit 负责守护与自愈（`runserver` 自己没有） |
| nginx | 例：`apt install nginx` | §9 的 TLS 反代——后端只绑 `127.0.0.1:8000`，对外的 443 入口是它 |
| fontconfig + 中文字体 | 例：`apt install fontconfig fonts-noto-cjk` | 导出图形的中文渲染，见 §1.2。**这条不做，导出的图是静默坏的** |
| 数据目录 | 本地 ext4/xfs 可写目录，例 `/srv/lqdp` | 承上表 `LQDP_SERVER_BASE_DIR` |
| Node | 只有构建前端时需要 | 在服务器上 `npm ci && npm run build`，或从 Windows 开发机把 `frontend/dist` 同步过来（§3） |

不需要 Go 工具链，也不需要 `unrar`/`p7zip` 这类外部二进制：`excelize==0.0.9` 在 PyPI 上是
`py3-none-any` 的纯 Python 端口；`py7zr`/`rarfile` 在 `apps/` 里没有运行时导入点。

### 1.2 中文字体：装完必须自证 matplotlib 认得

`apps/export/fonts.py` 的 matplotlib 候选是
`SimHei / Microsoft YaHei / SimSun / Noto Sans CJK SC / Noto Sans CJK JP / DejaVu Sans`。
前三个是 Windows 随附字族，Linux 上都不存在；若 Noto 那两项也没命中，就落到 DejaVu Sans ——
而 DejaVu **没有中文字形**，直方图与箱线图的轴标题、图例会变成一片豆腐块。这不是报错，
是「导出成功但产物不可用」，所以必须主动验。

matplotlib 在 Linux 上通过 `fc-list` 枚举系统字体（读本机装的 3.10.9 源码
`matplotlib/font_manager.py:findSystemFonts` 确认，Windows 分支走的是注册表那一侧），
因此装完字体还要：

1. 清一次字体缓存，且要清**服务账号**那份：`rm -rf /srv/lqdp/.mpl`（§3 用 `MPLCONFIGDIR` 把它钉在数据目录里）。
2. 用服务账号跑这条自检，输出里必须出现候选列表中的名字：

```
sudo -u lqdp MPLCONFIGDIR=/srv/lqdp/.mpl /srv/lqdp-src/.venv/bin/python -c \
  "from matplotlib import font_manager as fm; \
   print(sorted({f.name for f in fm.fontManager.ttflist \
                 if any(k in f.name for k in ('CJK','Source Han','WenQuanYi','Noto Sans'))}))"
```

（Windows 侧另验过一次首项解析：`fm.findfont(FontProperties(family='SimHei'))` →
`C:\Windows\Fonts\simhei.ttf`，即 SimHei 仍然第一个命中，既有 PNG 观感不变。）

⚠ 有的发行版把 Noto CJK 打成 `.ttc` 字体集合，而 matplotlib 只读集合的**第一面**
（`findSystemFonts` 把 `.ttc` 当普通 ttf 收，`FontEntry` 里根本没有 face_index 概念 ——
读 3.10.9 源码确认）⇒ 上面可能只列出 `Noto Sans CJK JP` 而不是 `SC`。
候选列表里 JP 排在 SC 之后就是为了这种情况；如果两个都没有，说明字体包没装对或
fontconfig 没索引到，**继续往列表里加名字是没用的**。

## 2. 首次启动必须显式给管理员口令（务必先读）

服务器上的库是空的 → 首次启动时 `_bootstrap` 现场创建管理员账号。服务器档
（`config.settings.server`）设 `REQUIRE_BOOTSTRAP_ADMIN_PASSWORD = True`，所以**没设
`LQDP_BOOTSTRAP_ADMIN_PASSWORD` 时进程会直接拒绝启动**并提示原因（`standalone.py` 里的互锁：
内置默认口令 `admin123` 是公开已知的，不能交给任何真实部署）。

1.0 拓扑把后端固定在回环（§9），互锁**不再**靠 bind host 触发 —— 「绑回环所以安全」这个旧前提
已被 nginx 反代推翻（回环经 nginx 对局域网可达）。所以口令是必填项，不是可选动作：
第一次启动前先设好一个真实口令。这不是 bug，是设计。

同理，`seed_users` 命令在非开发档也会拒绝执行（它硬编码三个演示口令）。给真实用户开号请走
管理界面「用户管理」，不要用 `seed_users`。

### 2.1 启动前那两道确认（1.0 起，都是**拒启**，不是打条警告就上线）

`_bootstrap` 在起服务前还会做两项确认，任一不满足进程就退出，`journalctl -u lqdp` 里
会看到 `[bootstrap] Refusing to ...`：

1. **库里已有的启用管理员仍在用内置默认口令 → 拒启**。上面那道 `LQDP_BOOTSTRAP_ADMIN_PASSWORD`
   只管「这次新建的账号」，看不见库里已经躺着的那一行 —— 而「这台机器先跑过桌面档
   （首启就是默认口令建的号）、同一份数据目录再换成服务器档部署」正是最常见的来路。
   报错会指名用户名，处置是先把那个账号的口令改掉，再重启：

   ```bash
   set -a; . /etc/lqdp/server.env; set +a
   cd /srv/lqdp-src
   .venv/bin/python manage.py changepassword <报错里那个用户名>
   ```

   设 `LQDP_BOOTSTRAP_ADMIN_PASSWORD` 绕不过这一条（它只作用于建号）。按 §8.1 升级既有
   服务器时同理：重启前先确认管理员口令不是内置默认值，免得服务停在
   `Restart=always` 的重启循环里。

2. **网络可见 / 服务器档 + 没有启用管理员，而 bootstrap 用户名（默认 `admin`）被一个
   普通账号占着 → 拒启**。把既有账号升成超管，等于把整机数据交给一个归属没核对过的凭据，
   所以要操作者显式确认：

   ```
   LQDP_ALLOW_BOOTSTRAP_PROMOTE_EXISTING=1
   ```

   **默认关闭，只在网络可见 / 服务器档要求**（2026-11-30 拍板 A3 收窄）：判据是
   `_requires_explicit_password(bind_host)` —— 服务器档旗标 `REQUIRE_BOOTSTRAP_ADMIN_PASSWORD`
   为真，或 `bind_host` 不在 `127.0.0.1` / `localhost` / `::1` 之内。**桌面档绑回环**
   （Electron 打包版恒 `--host 127.0.0.1`）不要求这一行，会原地提升、口令不变，
   免得「最后一个管理员被降级」的装机黑启动。只有你核对过那个账号确实该当管理员，
   才把这一行加进 `/etc/lqdp/server.env`，起不来就撤掉；紧急回滚临时设它的，按批次口径
   在值班记录里签名。它只确认「该不该当管理员」，**不放行口令**：该账号若还在用内置
   默认口令，仍按上面第 1 条拒启（两道互锁都受同一条 `_requires_explicit_password` 门
   控制，无论走哪档都一样）。提升也不会改它的口令（用的是它原有口令），提升完按 §7
   第 4 条走一次登录验收。

**两道确认现在两个入口都跑**（2026-11-30 AUTH-6）：判据与拒启文案住在
`apps/common/bootstrap_guard.py`，`standalone._bootstrap`（打包版/Electron）与
`manage.py runserver` 的项目级影子命令（`apps/common/management/commands/runserver.py`）
读同一份，所以两个入口不可能再各说各话。对本指南的 1.0 拓扑而言这意味着：
§9 与 `deploy/lqdp.service` 用的那条 `python manage.py runserver 127.0.0.1:8000 --noreload`
在**绑非回环地址**或**跑在服务器档**（`REQUIRE_BOOTSTRAP_ADMIN_PASSWORD`）时，同样会在起服务前
退出并打印 `[bootstrap] Refusing to start (bind …)`；绑回环的单用户开发机行为不变（第 1 条的
扫描与第 2 条的 opt-in 都按同一条 `_requires_explicit_password` 门控制）。
runserver 这条入口不建号也不提升角色，所以第 2 条在它还有一层含义：那个闸门只在
`standalone._bootstrap` 建号时才可能撞上。

## 3. 启动

### 3.1 环境文件

`/etc/lqdp/server.env`（`chown root:lqdp`、`chmod 640`，服务账号可读即可）。模板是仓库里的
`deploy/server.env.example`：

```
install -d -o root -g lqdp -m 750 /etc/lqdp
install -o root -g lqdp -m 640 deploy/server.env.example /etc/lqdp/server.env
$EDITOR /etc/lqdp/server.env
grep -n CHANGE_ME /etc/lqdp/server.env      # 应无输出，有输出说明还有占位值没填
```

systemd 的 `EnvironmentFile` 不做 shell 展开、也不剥行内注释，所以每行只写 `KEY=值`，
**不要在值后面加 `#` 注释**（那会被当成值的一部分）。首次启动建完管理员后，
把 `LQDP_BOOTSTRAP_ADMIN_PASSWORD` 那一行删掉再重启。

### 3.2 systemd unit

模板：`deploy/lqdp.service`。安装并第一次拉起：

```
install -m 644 deploy/lqdp.service /etc/systemd/system/lqdp.service
systemctl daemon-reload
systemctl enable --now lqdp
journalctl -u lqdp -f          # 看 bootstrap 与访问日志，见 §7 验收
```

关于这个 unit 的四个决定：

- **只跑一个进程，不要复制成多个。** SQLite 的写并发与两处进程内状态
  （解析 LRU 缓存、SFTP 连接池）都只在单进程下成立；多 worker 换来的是
  `database is locked`。
- **`Restart=always`** 是 `runserver` 自己缺的那块（无守护、无请求超时、无 worker 自愈）
  的补偿；进程崩了 5 秒后回来，SQLite 的 WAL 在下次打开时自行回滚未完成的写。
- **`TimeoutStopSec=20` 够用**：`standalone.py` 在起服务前就装了 SIGTERM/SIGINT 处理器
  （`apps/common/shutdown.py`），收到停止信号会先关闭所有数据库连接（SQLite 由此
  checkpoint WAL 并释放文件锁）再退出，整个动作是百毫秒级。Linux 上**不需要**
  `POST /api/v1/system/shutdown/` 那条通路 —— 那是为 Windows 准备的（那里的 SIGTERM
  根本不会作为信号送达），服务器档也不必设 `LQDP_SHUTDOWN_TOKEN`（不设则该路由 404）。
- **`MPLCONFIGDIR` 要显式给**：服务账号通常没有可写的家目录，matplotlib 会退回一个临时
  目录当配置与缓存并打一条警告 —— 字体缓存因此留不下来，每个新进程都要重扫一遍系统字体。
  指到数据目录下一个固定位置最省事。
  `PrivateTmp=true` 之类可以继续加，但注意「设置 → 存储路径」显示的临时目录会变成那个私有 `/tmp`。

`standalone.py` 一条命令就把「迁移 + 建管理员 + 起服务」做完了；它对 settings 档用的是
`os.environ.setdefault`，所以上面环境文件第 1 行就能把桌面档换成服务器档，**无需改代码**。

前端产物必须先构建：服务器档从**源码树里的** `frontend/dist` 同源发送 SPA
（`config/settings/server.py` 按代码位置算这个路径，**不看** `LQDP_SERVER_BASE_DIR`，
所以 `dist` 必须和 `manage.py` 在同一棵目录里；实测：`/` 返回 200（1719 字节的 `index.html`），
前端路由 `/pages/analysis` 同样 200，不会 404）。nginx 只做 TLS 与反代，静态资源仍归 Django 发。
目录不存在时会在启动时给一条可见警告，届时浏览器打开根路径会 404。

**升级前端的正确顺序：`npm run build` → 重启服务。**（完整升级发布流程见 §8。）
`DEBUG=False` 下 Django 的缓存模板加载器会把 SPA 的 `index.html` 常驻进程内存，只换磁盘文件的话，
进程仍在发旧 HTML，而旧 HTML 引用的 chunk 名已被新构建替换 → **整页空白且没有任何报错**
（2026-10-14 实测：`#app` 零子节点，`document.scripts` 还指向上一次的 hash）。

另注意构建模式：给 Electron 用的产物必须是 `npx cross-env VITE_ELECTRON=true npm run build`（相对 base），
普通 `npm run build` 产出绝对路径 `/assets/...`，在 `file://` 下同样静默白屏。服务器档走 http 同源，两者都能用。

**进程模型 = 方案 A（已拍板）**：`runserver --noreload` 默认是**多线程**的
（读本机 Django 6.0.5 源码确认：只有 `--nothreading` 会把它关掉），20 人档够用，
但它是 Django 的开发服务器 —— 没有 TLS、没有慢客户端隔离、没有请求超时，
绑定端口时会固定打一条
`WARNING: This is a development server. Do not use it in a production setting.`
（不想要就在环境文件里加 `DJANGO_RUNSERVER_HIDE_WARNING=true`：该分支在 `runserver` 的
`on_bind()` 里，只影响这一条横幅）。
接受这些缺口的理由是单进程与 SQLite/进程内状态的兼容性，代价由 `Restart=always` 兜一半。
想换成 gunicorn（方案 B）的条件见 §6。

首启日志里还会有一条 `RuntimeWarning: Accessing the database during app initialization`。
它不是部署故障：`apps/jobs/apps.py` 的 `ready()` 在**服务启动路径**上会查一次库，
把上次崩溃/重启留下的 `running`/`pending` 僵尸作业判成 `error`（否则前端会永远轮询一个已死的作业）。
判据取的是 `manage.py` 的第二个词去撞「离线命令」名单，而 `python standalone.py --host …`
的第二个词是 `--host`（或根本没有），名单里都没有 ⇒ 每次开机都会打这条警告。取舍写在 `apps/jobs/apps.py`
的模块头里：宁可多做一次无害 UPDATE，也不留一个永远 `running`/`pending` 的作业。


## 4. 备份

备份三样再**加一份 media**：浏览器上传与作业产物不能从源服务器重取；SFTP 取回文件理论上
可重取，但 1.0 不区分来源，统一由 `backup_media` 打包（`media/temp/` 排除，`media/data`、
`media/jobs` 全量入包）。

手工在服务器上跑下面这些命令**必须先 sourcing** 环境文件（与 §8.1 第 0 步同形）。不 sourcing 的话
`LQDP_SERVER_BASE_DIR`/`MEDIA_ROOT` 落到开发默认，`backup_db` 还会在 `--dest` 留下空快照
并被保留份数轮转计入。

```
set -a; . /etc/lqdp/server.env; set +a
cd /srv/lqdp-src
.venv/bin/python manage.py backup_db                        # 备到 <BASE_DIR>/backups，默认保留 14 份
.venv/bin/python manage.py backup_db --dest /srv/lqdp-backup --keep 30
LQDP_BACKUP_KEEP=30 .venv/bin/python manage.py backup_db     # 保留份数也可以走环境变量
.venv/bin/python manage.py backup_media --dest /srv/lqdp-backup --keep 7   # 产 media-<UTC时间戳>.tar.gz
```

保留份数的优先级是 `--keep` > `LQDP_BACKUP_KEEP` > 14；`--dest` 缺省用 `LQDP_SERVER_BASE_DIR/backups`。
服务器档跑这条会固定多打一行警告（`未携带 secret.key：本次根密钥来自环境变量 SECRET_KEY…`），
那是下面「服务器档没有 secret.key」那条的预期输出，不是失败。

- 用 `VACUUM INTO` 而不是复制文件：库跑在 WAL 下，未 checkpoint 的提交帧只在 `-wal` 侧文件里，
  复制主库文件会得到一个连表都没有的库。
- `secret.key`：**桌面/打包档**下它是根密钥的唯一副本（刻意不随 `data_dir` 迁移），
  缺了命令会直接报错拒绝交付 —— 漏了它，恢复出来的实例 JWT 签名与所有派生密钥都对不上。
- **服务器档没有 `secret.key` 文件**：本档要求 `SECRET_KEY` 与 `SFTP_CONFIG_KEY` 由环境变量
  给定，所以 `backup_db` 不会（也无法）把它们放进备份，跑完会出一条警告。**这两个变量的备份
  责任在部署配置那一侧**（systemd unit / 环境文件 / 密钥管理器），请与库备份同等对待：
  缺任何一个都恢复不出可用实例。
- 备份目录同样必须是本地盘。
- 定时调度用 systemd timer（OS 已拍板 Linux，2026-10-23）。**不要**直接写 cron ——
  cron 拿不到 §3.1 那个环境文件，命令会落到开发档默认目录（甚至可能在 `--dest` 留下空快照）；
  用 systemd timer 或在手工命令前 sourcing 环境文件。
  模板是 `deploy/lqdp-backup.service` 与 `deploy/lqdp-backup.timer`：

```
install -m 644 deploy/lqdp-backup.service /etc/systemd/system/lqdp-backup.service
install -m 644 deploy/lqdp-backup.timer /etc/systemd/system/lqdp-backup.timer
mkdir -p /srv/lqdp-backup && chown lqdp:lqdp /srv/lqdp-backup
systemctl daemon-reload
systemctl enable --now lqdp-backup.timer
systemctl list-timers lqdp-backup.timer          # 下次触发时间
systemctl start lqdp-backup.service              # 先手跑一次，别等第二天
journalctl -u lqdp-backup.service --no-pager     # 看到 [backup] ok 才算数
```

`RandomizedDelaySec` 避开整点、`Persistent=true` 让关机错过的日子在开机后补跑（两条都在 timer 模板里）。

`media/` 的备份从 OPS-6 起**并入上面那个 `lqdp-backup.service` 的 `backup_all`**（库 + media
同锁同代、03:30 一次跑完，并写 `backup-all-latest.json` 把两个产物绑成同一代；media 写入
（上传发布/解压/落盘/删除）在同一把 `BASE_DIR/.media-coordinator.lock` 上排队，等锁超时对 API
答 503（`code=server_busy`、`detail.reason=media_lock`））。
`deploy/lqdp-backup-media.service` + `.timer`（每天 03:50、`RandomizedDelaySec=600`、
`Persistent=true`、`--keep 7`）已标 **DEPRECATED**：新装机器**只安装、不 enable**，已 enable 的
机器切换时必须 disable —— 两侧轮转共用 `media-*.tar.gz` 这一个 glob，不会翻倍占盘，但 03:30 与
03:50 各出一只会把 `--keep 7` 的实际保留天数砍半。

**顺序不能反：先上代码 → 装 unit → `systemctl daemon-reload` → disable media timer。**
`backup_all` 是新代码才有的管理命令；unit 先上而代码没上，03:30 那一档会以
`Unknown command: 'backup_all'` 失败，**那一晚一个备份都没有**（库和 media 一起没）。落后较多
的机器要先现证命令存在再动 unit —— 公网那台 2026-11-11 实测落后 86 个提交（见
`deployment-tls-termination-runbook-2026-11-11.md` §Task 2），别假设它已经有 `backup_all`。

```
cd /srv/lqdp-src && .venv/bin/python manage.py help | grep -c backup_all   # 必须是 1；为 0 先上代码
install -m 644 deploy/lqdp-backup-media.service /etc/systemd/system/lqdp-backup-media.service
install -m 644 deploy/lqdp-backup-media.timer /etc/systemd/system/lqdp-backup-media.timer
systemctl daemon-reload                              # 让 systemd 读到改过的 ExecStart（backup_all）
systemctl disable --now lqdp-backup-media.timer 2>/dev/null || true   # 从没 enable 过 = 无害的空操作
systemctl list-unit-files 'lqdp-backup-media*'       # 两行都应是 disabled/static（新机器是 static）
systemctl start lqdp-backup.service                  # 先手跑一次，别等第二天
journalctl -u lqdp-backup.service --no-pager         # 看到 [backup_all] 同代备份完成 才算数
```

回滚要**两条一起**才等价于旧行为：`systemctl enable --now lqdp-backup-media.timer`，并把
`lqdp-backup.service` 的 `ExecStart` 换回 `manage.py backup_db --dest /srv/lqdp-backup` 后
`systemctl daemon-reload`（只回滚其中一条 = 两份 media 归档或零份 media 归档）。unit 文件与
旧平铺归档按 1.0 修复总计划 §6 的共存约定保留至少一个保留周期，恢复演练确认无误后再清理。

保留期清理用同一形态的 oneshot timer：`deploy/lqdp-prune-jobs.service` + `.timer`（见 §4.4-6），
一个 timer 里跑两条命令：`prune_jobs`（作业产物行 + 目录）与 `prune_personal`（同步导出产物与
活动历史）。**保留期自 T7（2026-12-08）起按用户生效**：每用户有效保留期 =
`min(UserSetting.artifact_retention_days（默认 7 天，可设 1–30）, --days)`；模板里的
`--days=30` 是**全局上限**（运维旋钮），不是所有人的保留期 —— 没设的用户仍按默认 7 天清，
设了 30 天的用户在 30 天上限下留 30 天。一个用户设不了超过 30 天（序列化层与清理端都钳）。
OPS-6 C2 起 `prune_jobs` 的 `rmtree` 也在同一把 media 锁里排队：撞上还在跑的备份会以
`media 协调锁等待超时…` **非零退出**，行与目录都原样留给下一轮（不是丢数据，但那一晚没清盘，
`journalctl -u lqdp-prune-jobs.service` 里要看得见这一句）。`prune_personal` 的删除同样在
`media_guard(context='prune_personal')` 内；它由本人页面 GET 触发的惰性清理只等 2 秒锁
（备份持锁时请求不被挂住，超时只 warning、当天不再试），命令层仍等默认 30 秒。
两条命令是两条平级 `ExecStart=`（不是 `ExecStartPost=`），且 `prune_jobs` 那行带 `-` 前缀：
它撞锁或其它失败只记 journal、**不阻断**紧随其后的 `prune_personal`；`prune_personal` 不带
`-`，它的失败仍会把 unit 置 failed。反过来，「unit 绿」**不**代表 `prune_jobs` 跑成功——
要在 journal 里核对 `prune_jobs: 保留期上限 …` 那行与 ExecStart 的退出码，别把 unit 的成败
读成两条命令都清干净了。

- **没做过恢复演练的备份等于没有备份**。

恢复：停进程（`systemctl stop lqdp`）→ 用备份覆盖 `db.sqlite3` + `secret.key` + `system_config.json`（若有）→
把环境文件导进当前 shell 后补迁移 → 起进程 → 验证能登录且 SFTP 连接可用。

```
set -a; . /etc/lqdp/server.env; set +a
cd /srv/lqdp-src && .venv/bin/python manage.py migrate --run-syncdb
```

media 归档（`backup_media` 产物，归档内顶层目录就是 `media/`）同样在停服后解回
`LQDP_SERVER_BASE_DIR`：

```
tar -xzf /srv/lqdp-backup/media-<时间戳>.tar.gz -C /srv/lqdp
```

## 5. 已知限制（上线前请逐条确认接受）

1. **传输加密由 nginx TLS 反代提供**。1.0 目标拓扑见 §9：后端只绑 `127.0.0.1:8000`，
   对外由 nginx 443 终止 TLS。若现场选择不启用 TLS（受信网段），必须由负责人签认并
   写入交付记录；代码不替现场决定。
2. **已存的 SFTP 口令不会跟着库走**。2026-10-14 实测：既有那条存密是用 `base.py` 里写死的
   **开发期默认密钥**加密的；而且开发档与打包档的 KDF 参数不同
   （`apps/sftp/crypto.py:32-33` 的 `dataphrase.sftp.config`/390k vs 打包档
   `config/settings/standalone.py` 里 `SFTP_CONFIG_KEY` 的 PBKDF2 派生块：`sftp-config`/100k），
   **换档即解不开**。服务器档因此要求显式给定 `SFTP_CONFIG_KEY`、不给回落。
   后果：从桌面/dev 搬过来的 `sftp_sftpconfig` 行在新档下解不开 → **请在服务器上重新录入 SFTP 配置**
   （与"服务器从头开始"的既定口径一致）。若要保留旧 token，需要单独做一次 re-key（旧 key 解、新 key 存）。
   ⚠ 2026-11-28 目标机预验：现有部署的 `.env` 中 `SFTP_CONFIG_KEY=` 为空，development 档靠
   `SECRET_KEY` 的 PBKDF2 兜底；直接切 server 档会因 `_require` 拒绝启动。验证时只能用与 dev 档
   同一 KDF 派生的 key 做迁移桥接，**生产仍应重录或做一次显式 re-key**；不要把空值当成“未启用 SFTP”。
3. **单次 browse 一块最多 500 行**（与账号设置「默认每页行数」的上限同源）。直连接口要更多会被钳回 500。
   2026-10-23 起还要**再按列数钳一次**：单块**目标** ≤ 约 35.5 万个单元格（渲染进程内存预算，见
   `docs/reference/renderer-memory-baseline-2026-10-22.md` §6/§11），但 `blockCap.effectiveBlockSize`
   同时保证**每块不低于 50 行** ⇒ 列数超过约 **7,100**（`355,029 ÷ 50 = 7,100.58`）时**该下限生效（赢）**、
   让位的是单元格预算，
   单块格数**可以超预算**（10,000 列就是 50 × 10,000 = 500,000 格）。所以 4,000 列的文件即使设置 500 行
   也只取 88 行一块；窄文件（列数少）不受影响，仍是纯的行上限。驻留的历史块数同样按单元格预算封顶（最多 20 块）。
   百兆链路下前端默认块 100 行 ≈1.2MB ≈0.1–0.2s，够用；大文件的导出下载才是真流量，导出侧的
   定向压缩尚未做（见 spec §5）。
4. **浏览器上传与作业产物必须备份**：这两类不能从源服务器重取。SFTP 取回文件理论上
   可重取，但 1.0 不区分来源，统一由 `backup_media` 备份。备份与恢复步骤见 §4
   （media 归档解回 `LQDP_SERVER_BASE_DIR`）。
5. **非管理员看不到存储路径**。桌面形态「设置 → 存储路径」对所有角色展示（那一行写的是用户
   自己的磁盘）；服务器形态这几个字段披露的是**服务器**的目录结构、库文件与配置文件位置，
   所以 `SYSTEM_PATHS_VISIBLE_TO_ALL=False` 让 `GET /api/v1/system/paths/` 对非管理员返回 403，
   该页只显示「存储路径仅管理员可见」。连带影响：用户指南里「去设置页找落盘目录」这条路径
   在服务器形态只对管理员成立。（2026-10-23 本机实跑：管理员带 token `GET` 返回 200 且 `data_dir`
   就是 `LQDP_SERVER_BASE_DIR`；未认证 `GET` 返回 401；非管理员角色 `GET` 返回
   **403 `code:"forbidden"`**，而同一个 token 读 `/api/v1/auth/profile/` 是 200
   —— 有这条对照，403 才只能是权限闸门，不是账号失效。那次跑用的是当时还在的第三种角色
   `viewer`，它已由迁移 0012 归并进 `user`、choices 由 0013 删除；闸门读的是
   `FEATURE_PERMISSIONS['system_config'] = ['administrator']`（`apps/common/views.py`
   的 `SystemPathsView.required_feature`），与角色名无关，所以这条对照现在照旧成立，
   只是探针账号换成 `user`。）
6. **`media/` 的作业产物与同步产物已有自动回收，SFTP 取回文件没有**。清理命令有两条，
   同一个 `deploy/lqdp-prune-jobs.service` + `.timer`（每天 04:10）调度：
   * `apps/jobs/management/commands/prune_jobs.py`：删已结束（done/error/cancelled）的
     **作业产物**行与其 `jobs/<owner>/<id>/` 目录；
   * `apps/personal/management/commands/prune_personal.py`：删**同步导出**产物
     （`jobs/<owner>/artifacts/`）与个人中心活动历史。
   两条命令的保留期口径同一份（`apps/personal/pruning.py::effective_retention_days`）：
   **每用户有效保留期 = `min(用户设置（默认 7 天，可设 1–30）, --days)`**；模板用
   `--days=30`，它是**全局上限/运维旋钮**，不是所有人的保留期（没设的用户仍按默认 7 天清，
   2026-11-22 的「保留期 7 天」因此理解为「默认值」）。改口径只改 `ExecStart` 的 `--days`，
   不要改命令本体；安装步骤见 `deploy/README.md`。两条命令都**不动** SFTP 取回的数据文件。所以磁盘的**取回文件那一半**仍按**取回量 × 保留期**线性增长
   （按每天几十 GB 估，30 天就是 TB 级），不是按「缓存窗口」自动收敛；
   1.0 的保留期策略是 **30 天人工清理**：不自动删除（`DataFile` 尚无来源字段），
   管理员每月按批次清理，磁盘水位 ≥80% 时优先清理最旧批次；告警口径见
   `docs/reference/observability-1.0.md`。

## 6. 已定 / 还等哪些拍板

**已定（2026-10-23）**：

- 服务器 OS = **Linux**；进程模型 = **方案 A**（§3 的 systemd + `standalone.py`）。
- 备份调度 = systemd timer（§4）。
- 作业进程池的启动语义在 Linux 上不再靠平台默认：`apps/jobs/executor.py` 显式钉了
  `mp_context=spawn`（Windows 默认本来就是 spawn，Linux 是 fork；CPython 3.14 起
  Linux 默认还要改成 forkserver）。判据见 `apps/jobs/tests_jobs.py`
  的 `test_pool_mp_context_is_pinned_not_left_to_default` —— 它断言的是「实参存在」，
  所以在 Windows 上也能拦住「删掉这个参数」。

**过载准入（2026-11-22 起可用）**：

- 重活端点（分析 / Gage / Buyoff / 批次报告共 23 个 action）走准入信号量；
  `histogram` 不带 `params` 的参数列表快路径不占槽。
- `LQDP_HEAVY_CONCURRENCY` 默认 2（夹 1–8）；`LQDP_HEAVY_WAIT_S` 默认 10 秒（夹 0–60）。
- 被拒返回 503 `server_busy` + `Retry-After: 5`；内存打爆仍是 503 `out_of_memory`。
- 运维观察：`GET /api/v1/metrics/` 的 `admission` 段（`active/waiting/rejected/last_reason`）。
  20 人档若频繁出现 `last_reason=queue`，先调大 `LQDP_HEAVY_CONCURRENCY` / `LQDP_HEAVY_WAIT_S`，不要改代码。

**还等的两件**：

- 现场是否启用 TLS 的签认与交付记录（§5.1，默认拓扑已含 nginx TLS）。
- 自助找回密码：现状只有管理员能给别人重置口令（`/api/v1/auth/users/{id}/reset_password/`），
  没有「忘记密码」入口。20 人共用一台服务器时这是运营摩擦。

**方案 B（gunicorn）什么时候再动**：`requirements/production.txt` 里 gunicorn 是全树唯一
故意没钉版本的一条，注释写明「Windows 上装不上所以量不了」—— Linux 上现在能量了，但方案 A
用不到它，所以本轮**不**钉版本、**不**装。真要换 B 之前必须先解决两件事，否则会把方案 A
躲开的问题一次引进来：

1. spawn 子进程会重跑父进程的 `__main__`，而 gunicorn 的控制台脚本没有 `if __name__` 保护
   ⇒ 子进程可能再去启动一个服务。这条**尚未在 Linux 上实测**，是先决实验，不是结论。
2. `config/wsgi.py` 目前不装 `install_signal_handlers()`，也不跑 bootstrap
   （迁移 / 建管理员 / 静态），换 B 要把这两步显式补上。

## 7. 首启验收（跑一遍再宣布上线）

第 1–5 条都在本机（Windows + 同一份服务器档 + 一次性的 `LQDP_SERVER_BASE_DIR`）实跑过，
期望值就是当时读到的结果；在 Linux 上应当一致，若不一致就是部署问题而不是文档问题。
第 6 条只能真机验（下面单独说）。

```
BASE=http://127.0.0.1:8000      # 服务器本机直连；经 nginx 的地址见 §9.2
PW='<管理员口令>'                # 环境文件里那行用完就删了（§3.1），所以这里手填或从密钥管理器取

# 1) SPA 同源可达（未构建前端产物时这里会 404）
curl -s -o /dev/null -w '%{http_code} %{size_download}\n' $BASE/          # 期望 200，约 1.7KB 的 index.html

# 2) 前端路由不 404（同源 catch-all）
curl -s -o /dev/null -w '%{http_code}\n' $BASE/pages/analysis             # 期望 200

# 3) Host 头校验生效：打一个没登记过的 Host 必须被拒
curl -s -o /dev/null -w '%{http_code}\n' -H 'Host: evil.example.com' $BASE/api/v1/system/paths/   # 期望 400
#    （忘记设 DJANGO_ALLOWED_HOSTS 的表现不是 400，是根本不启动，见 §1 那张表）

# 4) 首启管理员可用，且返回的是 `token` 字段（不是 simplejwt 默认的 `access`）
curl -s -X POST $BASE/api/v1/auth/login/ -H 'Content-Type: application/json' \
  -d "{\"username\":\"admin\",\"password\":\"$PW\"}"                       # 期望含 "role":"administrator"

# 5) 管理员能读存储路径
TOK=$(curl -s -X POST $BASE/api/v1/auth/login/ -H 'Content-Type: application/json' \
  -d "{\"username\":\"admin\",\"password\":\"$PW\"}" \
  | .venv/bin/python -c 'import sys,json;print(json.load(sys.stdin)["token"])')
curl -s -w '\nHTTP %{http_code}\n' $BASE/api/v1/system/paths/ \
  -H "Authorization: Bearer $TOK"                                          # 期望 200，data_dir == LQDP_SERVER_BASE_DIR
#    未认证同一请求应 401；user 角色应 403。闸门是 `FEATURE_PERMISSIONS['system_config']
#    = ['administrator']`（apps/common/views.py 的 SystemPathsView.required_feature），
#    只问「是不是管理员」，所以普通用户与当初那个第三种角色同样被拦 —— 2026-10-23 那次实跑的
#    对照用的是当时还在的 viewer（现已由迁移 0012 归并进 user），形状不变：同一个 token
#    读 /api/v1/auth/profile/ 返回 200，所以 403 确实出自权限闸门。建探针账号：
#    curl -s -X POST $BASE/api/v1/auth/users/ -H "Authorization: Bearer $TOK" \
#      -H 'Content-Type: application/json' \
#      -d '{"username":"probe_user","password":"<够长的口令>","role":"user"}'          # 期望 201

# 6) 优雅停止：SIGTERM 会先关 DB 连接（WAL checkpoint）再退出
systemctl stop lqdp && journalctl -u lqdp -n 20 --no-pager
```

第 6 条的期望：进程秒级退出、端口释放，日志里出现 `Shutting down (signal SIGTERM)`
（由 `apps/common/shutdown.py` 的 `_cleanup()` 打）。**这一条本机复现不了** ——
Windows 上没有真正的 SIGTERM 投递，所以它是「按源码应有」而不是「实测得到」，
真机第一次 `systemctl stop` 时请确认；确认不到就回头看是不是 `TimeoutStopSec` 到点被 SIGKILL 了。

再加两条只能在真机上做的：**导出一次批量图表并打开 PNG 看中文有没有变方块**（§1.2），
以及 **在客户端 Electron 里把后端地址填成这台服务器**跑一遍登录（D1 的那条通路）。

## 8. 升级发布（已有服务器）

本节只覆盖「已在跑方案 A 的服务器，从旧版本换到新版本」；首次安装见 `deploy/README.md` 与 §3。
发版提交只应从已并入 `master` 的提交出（收口门禁见 `docs/reference/testing-gates.md`），
不要在服务器上直接检出一个功能分支。

### 8.1 固定顺序

```
备份库 → 更新源码 → 装依赖（有变更才需要）→ 构建前端 → 重启 → 验收
```

其中只有 **构建前端 → 重启** 不能交换，原因见 §8.2；其余步骤被打乱的代价见 §8.5。

```bash
# 0) 载入部署环境；下面所有 manage.py / backup_db 都依赖这些变量
set -a; . /etc/lqdp/server.env; set +a
cd /srv/lqdp-src

# 1) 先备份（§4）。服务器档会固定多一条「未携带 secret.key」警告，那是预期输出
.venv/bin/python manage.py backup_db --dest /srv/lqdp-backup

# 2) 更新源码。git 与 rsync 二选一；前端产物不在 git 里，两种方式都要走第 4 步
git fetch --all --tags
git checkout master
git pull --ff-only
# 或者：从开发机 rsync 源码树到 /srv/lqdp-src（保留服务器上的 .venv）

# 3) Python 依赖。requirements/ 没变时这条是空操作
.venv/bin/pip install -r requirements/base.txt

# 4) 构建前端。frontend/dist/ 被 .gitignore 排除，git pull 不会带来它
cd frontend
npm ci
npm run build
cd ..

# 5) 重启。standalone.py 在起服务前自动跑 migrate --run-syncdb（standalone.py:97）
sudo systemctl restart lqdp
journalctl -u lqdp -f
```

几点约束：

- **依赖只装 `requirements/base.txt`**。`production.txt` 只多一条 gunicorn，那是方案 B 的东西，
  方案 A 不装（§6）。
- **`npm ci` 需要 Node ≥ 22.12 / npm ≥ 10**（`frontend/package.json` 的 `engines`）。
- **服务器没有 Node 时**，在 Windows 开发机执行 `cd frontend && npm run build`，再把
  `frontend/dist/` 同步到 `/srv/lqdp-src/frontend/dist/`。服务器走 http 同源，普通构建即可；
  `VITE_ELECTRON=true` 是给 Electron 的 `file://` 用的，不需要。
- **`/srv/lqdp-src` 应保持工作树干净**，`git pull` 才不会被本地改动挡住；`frontend/dist/`
  被忽略，不会挡路。
- **`deploy/` 下的单元或环境文件模板有变更时**（`git diff --stat <旧版本>..HEAD -- deploy/`
  可查），按 `deploy/README.md` 重新 install 模板并 `systemctl daemon-reload`。
  `/etc/lqdp/server.env` 本身不要覆盖——`SECRET_KEY` / `SFTP_CONFIG_KEY` 只在那里（§4）。

### 8.2 为什么必须「先构建、再重启」

`DEBUG=False` 下有两处缓存会把旧产物钉在进程里：

1. Django 的缓存模板加载器把 SPA 的 `index.html` 常驻内存（§3）；
2. WhiteNoise 在 `WHITENOISE_AUTOREFRESH=False` 下于启动时建静态索引
   （`config/settings/server.py:140-141`），新 chunk 文件同样要重启后才会被看见。

只换磁盘文件、不重启的典型症状是**整页空白且没有任何报错**：进程仍在发旧 HTML，而旧 HTML
引用的 chunk 名已被新构建替换（2026-10-14 实测，见 §3）。

### 8.3 升级后验收

复用 §7 的判据，最小集：

```bash
BASE=http://127.0.0.1:8000

systemctl is-active lqdp                                               # active
journalctl -u lqdp -n 50 --no-pager | grep -E '\[bootstrap\]|\[server\]'  # 迁移完成 + 已监听
curl -s -o /dev/null -w '%{http_code} %{size_download}\n' $BASE/       # 200，约 1.7KB 的 index.html
curl -s -o /dev/null -w '%{http_code}\n' $BASE/analysis                # 200（仅证明 SPA 外壳）
# ⚠ SPA 兜底对任意未知路径都回 200 + index.html ⇒ 上一条不能证明前端路由存在；
#   路由可用性必须在浏览器里看渲染结果，或与 frontend/src/router/index.ts 对照。
# 再登录一次，确认账号与 JWT 正常（§7 第 4 条）
```

§3 说的 `RuntimeWarning: Accessing the database during app initialization` 每次启动都会出现，
不是升级失败。本次改动若涉及导出/字体，补做 §1.2 的中文字体自证；若涉及权限，补做 §7 的
user 403 对照。

### 8.4 回滚

```bash
set -a; . /etc/lqdp/server.env; set +a
cd /srv/lqdp-src

git checkout <上一个发布提交或 tag>
.venv/bin/pip install -r requirements/base.txt      # 依赖可能变
cd frontend && npm ci && npm run build && cd ..    # 必须重建，chunk 名要对得上
sudo systemctl restart lqdp
```

这次发布如果跑了不可逆的迁移，只退代码不够：按 §4 的恢复流程停服务，用升级前那份
`backup_db` 覆盖 `db.sqlite3`，再起服务。备份放在升级前，就是为了这条。

### 8.5 不成立的做法

- **不要热替换、不要指望零停机。** `systemctl restart` 会断掉在途请求；LAN 20 人档接受
  秒级中断（§5/§6）。
- **不要在还有作业在跑时升级。** 重启会把所有 `running`/`pending` 作业判成 `error`
  （`apps/jobs/apps.py:44-50`），分别提示「进程重启，作业中断，请重试」与「进程重启，排队作业未执行，请重试」。
  要么等它们跑完，要么接受用户重试。
- **不要把 service 复制成多份或加 worker。** 理由同 §3：SQLite 写并发 + 两处进程内状态。
- **不要用旧库覆盖服务器库来「升级」。** schema 变更由启动时的 migrate 完成；手工替换库
  只会丢服务器数据。
- **不要在升级时重建管理员或跑 `seed_users`。** 见 §2。
- **不要只备份库就宣布稳了。** 服务器档没有 `secret.key` 文件，`SECRET_KEY` /
  `SFTP_CONFIG_KEY` 的备份责任在部署配置那一侧（§4）。

### 8.6 版本号

服务器形态没有安装包命名消费端，版本号只影响 UI 徽章与「关于」对话框。要让它随发布变化，
在**构建前端之前**改 `frontend/package.json` 的 `version`（单一事实源，见
`docs/reference/version-management.md`）；根目录 `package.json` 的 `version` 固定 `0.0.0`，
不要动。

## 9. 1.0 RC 目标拓扑（2026-11-28 定）

**进程模型不变（方案 A），对外增加 nginx TLS。** 目标机全新安装按本节执行；§1–§6 的
环境变量、字体与备份判断仍然适用。

### 9.1 安装顺序

```bash
# 1) 代码与虚拟环境（略，见 §3）+ 环境文件：服务器档必须显式给首启口令，不给就拒启（§2）
install -d -o root -g lqdp -m 750 /etc/lqdp
install -o root -g lqdp -m 640 deploy/server.env.example /etc/lqdp/server.env
$EDITOR /etc/lqdp/server.env     # 填 SECRET_KEY / SFTP_CONFIG_KEY / LQDP_BOOTSTRAP_ADMIN_PASSWORD
grep -n CHANGE_ME /etc/lqdp/server.env         # 必须无输出

# 2) 后端只绑回环
install -m 644 deploy/lqdp.service /etc/systemd/system/lqdp.service
systemctl daemon-reload
systemctl enable --now lqdp

# 3) nginx 与证书：模板默认读 /etc/nginx/ssl，现场没有正式证书就先生成自签
apt install nginx                     # 或发行版等价命令；全新机器不装，下面的 nginx -t 会 command not found
nginx -v                              # 确认已装及其版本
systemctl enable --now nginx          # RHEL 系全新机不 enable，下面 systemctl reload 处会失败
install -d -m 750 /etc/nginx/ssl
openssl req -x509 -newkey rsa:2048 -nodes -days 3650 -subj "/CN=LQ-DataPrase" \
  -addext "subjectAltName=DNS:lqdp.example.internal,IP:<LAN_IP>,IP:127.0.0.1" \
  -keyout /etc/nginx/ssl/lqdp.key -out /etc/nginx/ssl/lqdp.crt
chmod 600 /etc/nginx/ssl/lqdp.key
openssl x509 -in /etc/nginx/ssl/lqdp.crt -noout -ext subjectAltName   # 核对 SAN
install -m 644 deploy/nginx-lqdp.conf.example /etc/nginx/conf.d/lqdp.conf
$EDITOR /etc/nginx/conf.d/lqdp.conf            # 改 server_name 时同步改 server.env 的 DJANGO_ALLOWED_HOSTS
nginx -t && systemctl reload nginx

# 4) 防火墙只放 80/443；8000 不对外
ufw allow 80/tcp
ufw allow 443/tcp
ufw deny 8000/tcp
```

客户端必须能解析 `lqdp.example.internal`（hosts 或内网 DNS）；解析不到就把 `server_name` 与
`DJANGO_ALLOWED_HOSTS` 一起改成实际使用的名字/IP。改 `server_name` 后必须重签证书（SAN 要含新名字）；
§9.2 的 `--cacert` 校验会因主机名不匹配失败。自签证书首次访问浏览器会拦一次，确认继续即可
（现场换正式证书时只改模板里 `ssl_certificate{,_key}` 两行）。

### 9.2 验收（全部在服务器本机执行）

⚠ 2026-11-28 目标机预验发现当前生产实例仍是 v0.9.0 的 `tasks.dev_spa` + 手工
`manage.py runserver`（`DJANGO_DEBUG=True`、`DJANGO_ALLOWED_HOSTS=*`），不是 §9.1 拓扑；
不要拿它跑本表签字，必须先按 §9.1 安装或按 §9.4 切换档位。预验结论见 §9.6。

```bash
systemctl is-active lqdp nginx
curl -fsS http://127.0.0.1:8000/api/v1/health/
# --resolve 把 SNI 与 Host 一起钉到本机（只看 Host 会落到别人的 vhost）；
# --cacert 直接信任 §9.1 生成的那张自签证书 —— 换正式证书后去掉它走系统 CA。
CACERT=/etc/nginx/ssl/lqdp.crt
curl -fsS --resolve lqdp.example.internal:443:127.0.0.1 --cacert $CACERT \
  https://lqdp.example.internal/api/v1/health/
curl -fsS --resolve lqdp.example.internal:443:127.0.0.1 --cacert $CACERT \
  -o /dev/null -w '%{http_code}\n' https://lqdp.example.internal/analysis
journalctl -u lqdp -n 100 --no-pager | grep -E 'Traceback|ERROR' || true
```

**SPA 深链**：`/analysis` 返回 200 只证明外壳；必须在浏览器里看到分析页渲染（见 2026-11-23 教训）。

### 9.3 崩溃自愈与优雅停机

```bash
systemctl kill -s SIGKILL lqdp
sleep 6
systemctl is-active lqdp                     # 应为 active（Restart=always）
systemctl kill -s SIGTERM lqdp
sleep 3
journalctl -u lqdp -n 50 --no-pager          # 应看到优雅关闭，不是 traceback
```

### 9.4 升级与回滚

1. 备份：`systemctl start lqdp-backup.service`（OPS-6 起即 `backup_all`，库+media 同代；已停用旧 media timer 的机器无需再 start `lqdp-backup-media.service`），确认 `journalctl` 有 `[backup_all] 同代备份完成` 行。
2. 停服：`systemctl stop lqdp`。
3. 代码：`git fetch && git merge --ff-only origin/master`（或部署包解压）；载入环境后查迁移：
   `set -a; . /etc/lqdp/server.env; set +a`，`cd /srv/lqdp-src && .venv/bin/python manage.py migrate --check`
   （不载环境文件时 `manage.py` 默认走 `config.settings.development`，查的是开发档的库）。
4. 前端：把 `frontend/dist` 同步到 `/srv/lqdp-src/frontend/dist`（服务器无 Node 时）。
5. 起服：`systemctl start lqdp`，按 §9.2 验收。
6. 回滚：`git checkout <上一 RC SHA>` + 恢复上一份 `frontend/dist` + 重启；库按 §4 的 `backup_db` 快照回退（停服后替换）。

### 9.5 责任人与告警

- 发布/回滚、备份恢复、SFTP 密钥、磁盘水位四类责任人写进交付值班表。
- 告警命令与水位线见 `docs/reference/observability-1.0.md`。

### 9.6 目标机实机预验（2026-11-28，非正式验收）

在用户提供的部署服务器上，用隔离副本跑过一轮 RC1（`v1.0.0-rc.1`，`a8d95570`）；
线上实例未重启、未写入。环境：Ubuntu 26.04.1、12 vCPU、14.9 GiB、NVMe 937 GiB、
Python 3.13.17 / Django 6.0.9。结论只作上线前风险清单，**不替代 §9.1/§9.2 的 D3 验收，
也不替代 D4/D5 签认**。

**D3：10 通过 / 4 部分。** 服务、健康、登录/版本徽标、上传（20,438,765 B → ready，
2,618 行 × 1,700 列）、分析（histogram/wafer/correlation 200，console 0 error）、SPA 深链、
SIGKILL 自愈、SIGTERM 重启、`migrate --check`、v0.9.0→RC1 升级与快照回滚均实测通过。
部分项：TLS 用临时自签 nginx（非正式证书链）；中文只在 matplotlib 字体层验证（未走导出作业）；
SIGTERM 未打印优雅关闭 INFO 行（进程无 traceback、WAL 已关闭）；`backup_db`/`backup_media`
命令通过，但目标机未安装备份 timer。

**D4：隔离副本通过。** 副本含 single/batch/job 三类媒体；`backup_db` 532 KB、
`backup_media` 454 MB（源 1.2 GB）→ 移走 DB/WAL/media 后恢复，三类路径可读，单/批次分析 200，
作业产物下载 98,116,939 B。正向迁移 0006→0010 成功；反向 `migrate datafiles 0008` 虽返回成功，
但删除 7 个批次组合、57 条文件归属变 NULL，**语义不可逆** ⇒ 回滚只走 DB 快照。
`backup_db` 的 env 密钥警告是预期输出，`SECRET_KEY`/`SFTP_CONFIG_KEY` 必须与库快照分开归档。

**D5：未通过。** 目标机隔离 e2e_slot、20 用户/6 轮/warmup 1（客户端经 Tailscale，不是局域网）：
mixed browse 首页 P95 3,041 ms（门限 1,500 ms），settings 写入 27/120 失败
（`database is locked`，整体请求约 4.5%）；heavy job 提交稳态 P95 1,080 ms（n=2）通过、作业总时长 12.75 s；
heavy upload 275 MB 73.1 s；heavy export 提交 1.36 s。RSS 峰值 3.07 GB ≤4 GB、
磁盘可用 96% ≥20%、重活劣化 ≤1.38× 均通过。`database is locked` 是服务端事实，与客户端网络无关；
browse P95 还含 Tailscale 链路，正式 D5 需局域网客户端复测。**在该问题解决并复测前，D5 不能签认，
GA 不应放行。**

上线前必须处理的现状差距：

1. 当前生产实例是 v0.9.0、`tasks.dev_spa` + 手工 `manage.py runserver`，`DJANGO_DEBUG=True`、
   `DJANGO_ALLOWED_HOSTS=*`，不是 §9.1 的 systemd/`lqdp.service`，也没有备份 timer；
   不能把现有实例直接当作 D3 已验收。正式 D3 必须按 §9.1 全新安装或按 §9.4 切换到 server 档，再跑 §9.2。
2. 现有 `.env` 的 `SFTP_CONFIG_KEY` 为空（见 §5.2）；server 档会拒启，切换前必须先补 key/re-key。
3. 20 并发写入（尤其账号设置 PUT）会触发 SQLite `database is locked`；这是 D5 的硬失败项，
   先处理写竞争/降低并发写，再按 §9.2/§9.6 口径复测。

预验的隔离与还原：所有隔离 unit、临时 nginx、数据副本与 token 均已删除；线上 PID、DB 哈希、
media 数量/大小、nginx 配置哈希均与验证前一致，未发生线上重启或写入。
