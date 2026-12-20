# LQ-DataPrase 1.0 发布范围台账

- 目标版本：`1.0.0-rc.3`
- RC tag：`v1.0.0-rc.3`；**tag 指向的提交即 RC SHA**，用 `git rev-parse v1.0.0-rc.3^{commit}` 读取，不在本文复述（避免自引用漂移）
- 依据：`docs/reference/release-readiness-1.0.md`
- 决策：2026-11-28 负责人确认“已实现但原标注开发中的能力全部纳入 1.0”；批次 Excel 实现真实导出；普通用户允许连接任意 SFTP 主机（见 `docs/reference/security-boundary-1.0.md`）。

## 1. 产品域清单

| 域 | 前端路由 | 后端 API 前缀 | 主要测试 | 1.0 状态 |
|---|---|---|---|---|
| 登录 / 连接 | `/login`、`/connect` | `/api/v1/auth/` | `apps/accounts/tests*`、`frontend/e2e/auth/` | 纳入 |
| 仪表板 | `/dashboard` | `/api/v1/dashboard/`、`/batch-report/` | `apps/dashboard/tests*`、`apps/batch_report/tests*`、`frontend/e2e/dashboard/`、`frontend/e2e/batch/` | 纳入（含批次 Excel 真实导出） |
| 数据管理 | `/data` | `/api/v1/files/`、`/batch-dirs/`、`/combinations/` | `apps/datafiles/tests*`、`frontend/e2e/data/` | 纳入（7 个页签） |
| 分析 | `/analysis` | `/api/v1/analysis/`、`/statistics/` | `apps/analysis/tests*`、`test/backend/test_duplicate_coordinates.py`、`frontend/e2e/analysis/` | 纳入（4 个 tab，CP 重测统一 die 口径） |
| SFTP | `/sftp`、`/sftp/search` | `/api/v1/sftp/` | `apps/sftp/tests*`、`test/backend/test_sftp_*`、`frontend/e2e/sftp/` | 纳入（目录下载路径围栏） |
| 权重 | `/weight` | `/api/v1/weight/` | `test/backend/test_weight_api.py`、`frontend/e2e/weight/` | 纳入 |
| 设置 | `/settings` | `/api/v1/auth/settings/`、`/system/` | `apps/accounts/tests*`、`apps/common/tests*`、`frontend/e2e/settings/` | 纳入 |
| 管理 | `/admin/*` | `/api/v1/auth/users/`、`/admin/files/`、`/api/v1/auth/audit-events/` | `apps/accounts/tests*`、`frontend/e2e/admin/` | 纳入 |
| 个人中心 | `/me` | `/api/v1/personal/` | `apps/personal/tests*`、`frontend/e2e/personal/` | 纳入（活动留痕 / 产物下载 / 共享配额 / 保留期） |
| 后台作业 / 导出 | 无独立路由（页面内 chip/dialog） | `/api/v1/jobs/` | `apps/jobs/tests*`、`frontend/e2e/exports/` | 纳入（队列上限与超时语义见运维批次） |
| 产品介绍书 | `/intro/` | Django intro 挂载 | `scripts/intro/check.mjs`、`frontend/e2e/theme/intro-*.spec.ts` | 纳入 |

逐 feature id 的清单由 `docs/intro` 的 FeatureMatrix（`features/*.ts`）自动生成；本台账按产品域映射路由/API/测试，发布状态由 `releaseScope.spec.ts` 的「无 dev 功能卡 + 全章节覆盖」钉住。

## 2. 介绍书章节覆盖

以下章节路径必须与 `docs/intro/.vitepress/theme/coverage.ts` 的 `COVERAGE` 键一致：

- `guide/01-overview`
- `guide/02-quickstart`
- `guide/03-dashboard`
- `guide/04-data`
- `guide/05-analysis`
- `guide/06-sftp`
- `guide/07-weight`
- `guide/08-settings`
- `guide/09-admin`
- `guide/14-personal`

## 3. 明确纳入的“原开发中”能力

- 文件软隐藏与隐藏状态筛选
- 组合管理（普通 / 批次、存量归组、系统标签、未关联补挂）
- CP 同坐标重测去重（晶圆 / 散点 / 矩阵 / 仪表板统一 die 口径）
- 登录“记住我 30 天”与用户名记忆
- 查看数据三行表头（Valid N · Fail N，Fail 取 `total_fail_count`）
- 分析排除规则、SITE 仅此项 Fail、Only Fail 双口径
- 晶圆图增强（文件信息条、缩放 Bin 标注、悬停首末 Fail、多片 Summary Excel）
- 批次良率 Excel 真实导出
- 版本铃铛更新速览、管理员跨用户只读文件页、审计统计带

## 4. 1.0 明确不做

- 普通用户 SFTP 目标 allowlist / DNS 重绑定防护（安全姿态为允许任意主机，见安全边界文档）
- 代码签名与自动更新（内网手动分发，产物提供 SHA-256）
- 手机 / 平板形态（最小视口见 01-overview）
- gunicorn/多进程服务器方案（1.0 采用单进程 systemd + nginx TLS）

## 5. 已知限制

- Linux 服务器单进程；过载时靠准入信号量返回 503，不横向扩容。
- SFTP 取回文件不自动回收；磁盘水位与保留期按运维手册执行。
- 作业超时只停止等待，不保证取消已在运行的 worker（语义见批次 C）。
- 并发 DELETE + 上传时 `import_or_refresh_file` 的读后写事务可能撞 SQLite `SQLITE_BUSY_SNAPSHOT`（upload 500）；e2e 已用测试等待规避，产品未修；Batch A 四槽池为唯一判定轮，再现则升 P0（详见 `docs/reference/release-readiness-1.0.md` §4.16）。
- 安全边界（SFTP 任意主机、落盘围栏、TLS、备份）见 `docs/reference/security-boundary-1.0.md`。
