# LQ-DataPrase 1.0 可运维性手册

- 适用：`1.0.0-rc.1` 及后续 1.0.x
- 依据：`docs/reference/release-readiness-1.0.md` OPS-04

## 1. 日志

| 形态 | 位置 | 轮转 |
|---|---|---|
| Electron 主进程 | `%APPDATA%/lq-dataprase/logs/main.log` | 内置：5MB/份，保留 3 份轮转档（`main.log` + `main.log.1…3`），上限约 20MB |
| Electron 后端 stdout | `%APPDATA%/lq-dataprase/logs/backend.log` | **无轮转**：只靠磁盘水位告警 + 人工关注；自动轮转另开工单（本手册的轮转说明只覆盖 `main.log`） |
| Linux 后端 | journald（`journalctl -u lqdp`） | 由 `/etc/systemd/journald.conf` 的 `SystemMaxUse` 控制，建议 1G |
| nginx | `/var/log/nginx/` | 发行版 logrotate 默认 |

诊断入口：
```bash
journalctl -u lqdp --since "24 hours ago" --no-pager
journalctl -u lqdp-backup.service --since "7 days ago" --no-pager
journalctl -u lqdp-backup-media.service --since "7 days ago" --no-pager
journalctl -u lqdp-prune-jobs.service --since "7 days ago" --no-pager
```

## 2. 水位与告警

| 指标 | 告警线 | 检查命令 | 责任人 |
|---|---|---|---|
| 磁盘使用率 | ≥ 80% | `df -h /srv/lqdp` | 服务器管理员 |
| 备份产物年龄 | > 26 小时无新档 | `ls -lt /srv/lqdp-backup` | 服务器管理员 |
| `GET /api/v1/health/` | 非 200 | `curl -fsS http://127.0.0.1:8000/api/v1/health/` | 服务器管理员 |
| 准入拒绝 | `last_reason=queue` 连续出现（即 503 `server_busy` 口径） | `curl -fsS http://127.0.0.1:8000/api/v1/metrics/` | 应用负责人 |
| 作业超时 | 单日 > 3 条 | `journalctl -u lqdp \| grep 'timed out'` | 应用负责人 |
| SFTP 取回文件保留期 | 建议 30 天 | 管理员每月按批次清理；1.0 不自动删除 | 应用负责人 |

1.0 不内置告警通道：由服务器现有监控（Uptime Kuma / Zabbix / 机房巡检）消费上表命令；
告警接收人与发布/回滚/备份恢复/SFTP 密钥责任人写在同一张值班表里，随部署交付。
SFTP 取回文件的保留期是**人工策略**：1.0 不提供按来源自动清理的命令（`DataFile` 尚无
来源字段），管理员按批次删除或在磁盘水位 ≥80% 时优先清理最旧批次；这条限制写在
`release-1.0-scope.md` 的「已知限制」里。

## 3. 故障处置顺序

1. `systemctl status lqdp` 与 `journalctl -u lqdp -n 200`。
2. `curl -fsS http://127.0.0.1:8000/api/v1/health/`。
3. 磁盘水位、备份日志、`df -h`。
4. 崩溃自愈失败时：`systemctl restart lqdp`；仍失败按 `server-deployment.md` 回滚。
