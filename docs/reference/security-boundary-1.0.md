# LQ-DataPrase 1.0 安全边界

- 适用版本：`1.0.0-rc.1` 及后续 1.0.x
- 决策日期：2026-11-28
- 依据：`docs/reference/release-readiness-1.0.md` SEC-01 / SEC-02

## 1. SFTP 目标边界（明确接受）

**普通用户可以通过应用连接任意 host/port 的 SFTP 服务器。** 这是 1.0 有意接受的产品姿态：

- 适用场景：工程师需要在不同产线/实验室 SFTP 之间切换，管理员维护目标清单不现实。
- 既有保护：连接前做 TOFU 主机密钥校验；已记录公钥不匹配时拒绝认证，凭据不外泄。
- 残余风险：登录用户可把服务器当作跳板探测内网可达的 SFTP/SSH 服务。
- 运维缓解：服务器出站访问由网络 ACL/防火墙限制到业务需要的网段；SFTP 连接与失败在服务端日志留痕，由管理员定期审计。
- 若未来收紧：再引入管理员 allowlist、DNS 解析后地址校验与重绑定/重定向测试；届时必须同时更新本文与 `release-1.0-scope.md`。

## 2. 本地落盘边界

- SFTP 目录下载的每个远端条目都经过 `is_safe_rel_name` 与 `safe_local_file_path` 两道围栏：拒绝 `..`、绝对路径、盘符、正/反斜杠与 NUL；最终 `realpath` 必须位于本次批次目录内。
- 远端目录递归深度上限 32；超限停止并留 warning，不静默无限递归。

## 3. 认证与传输

- 登录使用 JWT（access 30 分钟、refresh 轮换并黑名单旧 token）；登录限流由 `LQDP_LOGIN_THROTTLE_RATE` 控制。
- 服务器形态使用 `DJANGO_ALLOWED_HOSTS` 具体主机名；禁止 `*`（除非显式 `LQDP_ALLOW_WILDCARD_HOSTS=1`）。
- 1.0 推荐拓扑为 nginx TLS 反代到 `127.0.0.1:8000`；当前 TLS 终止步骤见 `docs/reference/deployment-tls-termination-runbook-2026-11-11.md`；1.0 的证书 / 私钥责任人与联系人随 OPS-01 服务器 runbook 交付。
- 桌面档 Electron 只连本机或用户显式配置的远端地址；不内置公网服务。

## 4. 数据与备份

- 数据库、`secret.key`、`system_config.json` 由 `backup_db` 备份；`MEDIA_ROOT` 由 `backup_media`（运维加固 OPS-02）单独打包。`backup_media` 已落地（`apps/common/management/commands/backup_media.py`，调度 `deploy/lqdp-backup-media.timer`，排除 `temp/`）；发布前验收 `manage.py backup_media --dry-run` 与一次真跑。
- 浏览器上传与作业产物不可从源服务器重取，必须纳入备份；SFTP 取回文件理论上可重取，但 1.0 不做来源区分，统一备份。
- 备份目录必须是本地盘，不指网络盘（SQLite WAL 依赖共享内存映射）。

## 5. 明确不在 1.0 范围

- 代码签名与自动更新：内网手动分发，产物提供 SHA-256 校验与人工回退步骤。
- 手机/平板形态；最小视口 1280×720。
- 多进程/多机横向扩容；单进程过载由准入信号量返回 503。
