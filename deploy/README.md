# 服务器部署资产（方案 A：systemd + standalone）

这些文件是 `docs/reference/server-deployment.md` §3/§4/§9 的**可执行正文**：配置只维护在这里，
指南只写判断依据与验收步骤。目标机按 Linux、服务账号 `lqdp`、代码 `/srv/lqdp-src`、
数据 `/srv/lqdp` 写；路径不同就同时改模板与指南，不要只改一边。

| 文件 | 安装到 |
|---|---|
| `server.env.example` | `/etc/lqdp/server.env`（`root:lqdp`、`640`） |
| `lqdp.service` | `/etc/systemd/system/lqdp.service` |
| `nginx-lqdp.conf.example` | `/etc/nginx/conf.d/lqdp.conf` |
| `lqdp-backup.service` | `/etc/systemd/system/lqdp-backup.service` |
| `lqdp-backup.timer` | `/etc/systemd/system/lqdp-backup.timer` |
| `lqdp-backup-media.service` | `/etc/systemd/system/lqdp-backup-media.service` |
| `lqdp-backup-media.timer` | `/etc/systemd/system/lqdp-backup-media.timer` |
| `lqdp-prune-jobs.service` | `/etc/systemd/system/lqdp-prune-jobs.service` |
| `lqdp-prune-jobs.timer` | `/etc/systemd/system/lqdp-prune-jobs.timer` |
| `server-staging.env.example` | `/etc/lqdp/server-staging.env`（staging 可选） |
| `lqdp-staging.service.example` | `/etc/systemd/system/lqdp-staging.service`（staging 可选，8001） |

## 安装

```bash
cd /srv/lqdp-src
install -d -o lqdp -g lqdp -m 750 /srv/lqdp /srv/lqdp/.mpl
install -d -o lqdp -g lqdp -m 750 /srv/lqdp-backup
install -d -o root -g lqdp -m 750 /etc/lqdp

install -o root -g lqdp -m 640 deploy/server.env.example /etc/lqdp/server.env
$EDITOR /etc/lqdp/server.env
grep -n CHANGE_ME /etc/lqdp/server.env     # 必须无输出，否则说明还有占位值没填

systemd-analyze verify deploy/lqdp.service deploy/lqdp-backup.service deploy/lqdp-backup.timer \
  deploy/lqdp-backup-media.service deploy/lqdp-backup-media.timer \
  deploy/lqdp-prune-jobs.service deploy/lqdp-prune-jobs.timer
install -m 644 deploy/lqdp.service /etc/systemd/system/lqdp.service
install -m 644 deploy/lqdp-backup.service /etc/systemd/system/lqdp-backup.service
install -m 644 deploy/lqdp-backup.timer /etc/systemd/system/lqdp-backup.timer
install -m 644 deploy/lqdp-backup-media.service /etc/systemd/system/lqdp-backup-media.service
install -m 644 deploy/lqdp-backup-media.timer /etc/systemd/system/lqdp-backup-media.timer
install -m 644 deploy/lqdp-prune-jobs.service /etc/systemd/system/lqdp-prune-jobs.service
install -m 644 deploy/lqdp-prune-jobs.timer /etc/systemd/system/lqdp-prune-jobs.timer
systemctl daemon-reload
systemctl enable --now lqdp
install -m 644 deploy/nginx-lqdp.conf.example /etc/nginx/conf.d/lqdp.conf
# 证书先按指南 §9.1 生成到 /etc/nginx/ssl（模板默认路径），否则 nginx -t 会因缺证书失败
nginx -t && systemctl reload nginx
systemctl enable --now lqdp-backup.timer
systemctl enable --now lqdp-backup-media.timer
systemctl enable --now lqdp-prune-jobs.timer
systemctl start lqdp-backup.service        # 先手跑一次，别等第二天
systemctl start lqdp-backup-media.service
systemctl start lqdp-prune-jobs.service    # 首次手跑，确认 prune 的判据行
journalctl -u lqdp-backup.service --no-pager   # 看到 [backup] ok 才算数
journalctl -u lqdp-backup-media.service --no-pager
journalctl -u lqdp-prune-jobs.service --no-pager
systemctl list-timers lqdp-prune-jobs.timer
```

首次启动前必须设 `LQDP_BOOTSTRAP_ADMIN_PASSWORD`：服务器档不设它会直接拒绝启动
（1.0 拓扑后端只绑回环，互锁按档位判，不再靠 bind host）；建完管理员后从环境文件删掉该行并
`systemctl restart lqdp`。

前端产物必须位于 `/srv/lqdp-src/frontend/dist`（与 `manage.py` 同树）。
升级顺序固定为 `npm run build` → `systemctl restart lqdp`：只换磁盘文件会继续发旧 `index.html`，
新 chunk 名对不上，浏览器整页空白且没有报错。

## Staging 与切流

> `lqdp.service` 的 `ExecStart` 固定绑 `127.0.0.1:8000`，由 nginx TLS 反代；不要再改成
> `0.0.0.0`（那会把 API/admin/上传文件直接暴露到局域网）。D5 局域网性能未签认前，
> 只做 staging，不要停旧进程切流。

### 1. staging 数据副本

```bash
STAGING=/srv/lqdp-staging
install -d -o lqdp -g lqdp -m 750 "$STAGING" "$STAGING/.mpl"

# 用现有数据的 backup_db 快照，或停旧进程后再复制；WAL 下不要直接 cp db.sqlite3。
cp <db-snapshot> "$STAGING/db.sqlite3"
cp -a <old-data-root>/media "$STAGING/media"
chown -R lqdp:lqdp "$STAGING"
```

### 2. staging 环境文件

```bash
install -o root -g lqdp -m 640 deploy/server-staging.env.example /etc/lqdp/server-staging.env
$EDITOR /etc/lqdp/server-staging.env
grep -n CHANGE_ME /etc/lqdp/server-staging.env   # 必须无输出
```

`server-staging.env` 必须与生产使用同一组 `SECRET_KEY` / `SFTP_CONFIG_KEY`，否则复制过来的
库里的 JWT 与 SFTP 配置解不开。当前线上 `.env` 的 `SFTP_CONFIG_KEY=` 为空时，server 档会拒启：
保留旧 token 要写入与 dev 档同一 KDF 的派生值（`PBKDF2(SECRET_KEY, b'dataphrase.sftp.config', 390000)`），
否则在服务器上重新录入 SFTP；不要把空值当“未启用 SFTP”。

### 3. 启动 staging（8001）

```bash
systemd-analyze verify deploy/lqdp-staging.service.example
install -m 644 deploy/lqdp-staging.service.example /etc/systemd/system/lqdp-staging.service
systemctl daemon-reload
systemctl enable --now lqdp-staging
systemctl is-active lqdp-staging
curl -fsS http://127.0.0.1:8001/api/v1/health/
```

用浏览器经 SSH 隧道或临时 nginx vhost 验证：真实账号登录、顶栏 `v1.0.0-rc.1`、
文件列表非空、`/analysis` 深链渲染、上传/分析/备份命令。此阶段生产仍由旧进程服务。

### 4. 切流

D5 签认后才执行；窗口内先留旧代码、旧数据、旧 nginx 配置与 DB/media 快照：

```bash
# 1) 停旧进程（或旧 service），生成最终一致快照
# 2) 把最终快照复制到 /srv/lqdp，chown lqdp:lqdp
# 3) 安装并启动生产 unit
install -m 644 deploy/lqdp.service /etc/systemd/system/lqdp.service
systemctl daemon-reload
systemctl enable --now lqdp

# 4) nginx 的 proxy_pass 改到 127.0.0.1:8000，nginx -t && systemctl reload nginx
# 5) 按指南 §9.2 跑 14 项，再停 lqdp-staging
```

回滚：停 `lqdp`，恢复旧 nginx 配置与旧进程，按 `backup_db`/media 快照恢复旧数据；旧目录在观察期内不要删除。

## 不要做的事

- **不要把 `lqdp.service` 复制成多份或加 worker**。SQLite 写并发与两处进程内状态
  （解析缓存、SFTP 连接池）都只在单进程下成立，多 worker 换来的是 `database is locked`。
- **不要用 cron 跑 `backup_db`**。cron 拿不到 `EnvironmentFile`，命令会因缺
  `LQDP_SERVER_BASE_DIR` 直接拒跑；用 `lqdp-backup.timer`。
- **不要用 cron 跑 `prune_jobs` / `prune_personal`**。同样拿不到 `EnvironmentFile`，
  作业目录与产物根都需要 `LQDP_SERVER_BASE_DIR`；用 `lqdp-prune-jobs.timer`。
  T7 起保留期按用户生效：每用户 = `min(用户设置(默认 7 天，可设 1–30), --days)`，
  模板里的 `--days=30` 是**全局上限**（放宽自 2026-11-22 的 7 天口径）；
  改口径只改 `ExecStart` 的 `--days`，不要改命令本体。
- **不要用 cron 跑 `backup_media`**。cron 拿不到 `EnvironmentFile`，`MEDIA_ROOT`/`BASE_DIR` 会错；
  用 `lqdp-backup-media.timer`。
- **不要在环境文件的值后面写 `#` 注释**。systemd 不剥行内注释，`#` 之后的内容会成为值的一部分。
- **方案 B（gunicorn）的模板不在本目录**。启用前先完成指南 §6 的两件先决实验。

## 验收与恢复

首启六条验收、字体自检、SIGTERM 路径与恢复演练见指南 §1.2、§4、§7。
`media/` 由 `backup_media` 每日 03:50 备份到 `/srv/lqdp-backup`（保留 7 份）；作业产物与同步产物/活动历史由 `lqdp-prune-jobs.timer` 按用户保留期（`--days` 为全局上限）回收；SFTP 取回的数据文件仍不自动回收，1.0 口径是 **30 天人工清理**（不自动删除，磁盘水位 ≥80% 时优先清理最旧批次），详见指南 §5.6。
