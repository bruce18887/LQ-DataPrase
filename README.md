# LQ-DataPrase

LQ-DataPrase 是一款面向半导体 ATE（自动测试设备）量产数据的桌面端分析平台，支持 CP/FT 测试数据的上传、解析、可视化与报表导出。项目采用 **Vue 3 + Django** 前后端分离架构，并提供 **Electron** 桌面安装包，可在 Windows 环境下一键部署使用。

应用内置可离线阅读的[产品介绍书](docs/intro/index.md)，覆盖仪表板、数据、分析、SFTP、权重、设置与管理等页面；顶栏的版本铃铛可查看当前版本更新速览。

---

## 技术栈

| 层级 | 技术 |
|------|------|
| 前端 | Vue 3.5 + TypeScript + Vite 8 + Element Plus 2 + ECharts 6 / echarts-gl + ag-Grid + Pinia |
| 后端 | Django 6.0 + Django REST Framework + SimpleJWT |
| 数据库 | SQLite（桌面版与服务器版均为 SQLite，无外部数据库依赖） |
| 缓存 | Redis（**可选**，仅 SFTP 会话缓存使用；不可用时自动回落进程内 LocMemCache） |
| 桌面打包 | Electron 33 + electron-builder + PyInstaller |
| 文档 | VitePress（产品介绍书） |
| 测试 | Vitest（前端单元测试）+ Playwright（E2E 测试） |

> 后端**不依赖 Celery、RabbitMQ 等外部任务队列或 broker**。Excel / PPT 等导出作业由
> `apps/jobs` 的持久化作业队列管理，批量的图表渲染与 SFTP 搜索走
> `ProcessPoolExecutor` / `ThreadPoolExecutor`，因此无需额外服务也能运行。
> Redis 仅作为可选的 SFTP 会话缓存。详见 [后端架构文档](apps/CLAUDE.md)。

---

## 主要功能

- **数据文件管理**：上传 `.csv` / `.std` 等 ATE 原始数据文件，支持 CTA8290D、CTA8280F、ETS88、STS8200 等格式自动识别与解析；提供标签、导入选项、组合数据与批量文件管理。
- **Dashboard 仪表板**：展示良率（Yield）、分 Bin 分布、Site 良率、Cpk 概览、失效项排行与批次阶段汇总等关键指标。
- **数据分析**：直方图、箱线图、QQ 图、晶圆图（Wafer Map）、参数趋势、相关性分析、Pareto 分析、多 Lot / 多文件对比、3D Site 对比柱阵等；支持框选子集、按规格限快速筛选 Fail 项、晶圆悬停查看首末 Fail 测试项。
- **批次报表**：按 Lot/Wafer/Batch 聚合生成统计报表。
- **Buyoff / Gage R&R**：支持 Buyoff 表单与量具重复性&再现性分析。
- **SFTP 浏览器**：连接远程 SFTP 服务器浏览、搜索并下载测试数据。
- **权重分析**：提供权重图与权重参数分析。
- **数据导出**：一键导出 Excel、PPT、CSV 等格式分析报表，支持测试项归类批量导出、PPT 进度展示和作业排队 / 超时管理。
- **系统管理**：用户与角色管理、操作审计、管理员跨用户只读文件清单与存储用量统计。
- **交互与主题**：支持浅色 / 深色两套主题、图表复制为 PNG、右键复制名称，以及顶栏版本更新速览。

---

## 项目结构

```
LQ-DataPrase/
├── apps/                    # Django 后端应用
│   ├── accounts/            # 用户认证、权限、个人设置
│   ├── datafiles/           # 文件上传、解析、管理
│   ├── analysis/            # 数据分析核心（统计计算、视图接口）
│   ├── dashboard/           # 仪表板数据接口
│   ├── batch_report/        # 批次报表
│   ├── buyoff/              # Buyoff 管理
│   ├── gage/                # Gage R&R 分析
│   ├── export/              # Excel/PPT/CSV 导出
│   ├── jobs/                # 持久化导出作业、排队与超时管理
│   ├── sftp/                # SFTP 配置与浏览
│   ├── weight/              # 权重分析
│   └── common/              # 跨领域工具（统一异常、存储路径、备份、健康检查、优雅关闭）
├── config/                  # Django 配置（settings/urls/wsgi/asgi）
├── frontend/                # Vue 3 前端工程
│   ├── src/
│   │   ├── api/             # Axios API 封装
│   │   ├── pages/           # 页面组件
│   │   ├── components/      # 通用组件
│   │   ├── stores/          # Pinia 状态管理
│   │   ├── router/          # Vue Router
│   │   └── styles/          # 主题与全局样式
│   └── e2e/                 # Playwright E2E 测试
├── electron/                # Electron 主进程/预加载脚本
├── docs/
│   ├── intro/               # VitePress 产品介绍书（应用内可打开）
│   ├── reference/           # 测试门禁、版本管理、部署等参考文档
│   └── tasks/               # 计划、任务记录与教训台账
├── scripts/                 # 构建、测试池、数据清理与维护脚本
├── requirements/            # Python 依赖
├── test/                    # 后端测试与调试脚本
├── manage.py                # Django 管理入口
├── standalone.py            # PyInstaller 独立启动入口
├── package.json             # 根构建脚本（dist:win / pyinstaller / clean）
├── electron-builder.yml     # Electron 打包配置
└── build.bat                # Windows 一键打包脚本
```

---

## 快速开始

### 环境要求

- Python 3.12+（下限由 Django 6.0 自身决定：它的 wheel 元数据写 `Requires-Python: >=3.12`；
  开发与打包实测环境为 **3.13**，见 `.python-version`。`pyproject.toml` 与本行由
  `test/backend/test_python_floor_metadata.py` 钉成同一份口径）
- Node.js 22.12+（实测 v24）
- Redis 7+（**可选**，仅当需要跨进程共享 SFTP 会话缓存时；不装也能跑，会自动回落进程内缓存）

依赖全部按 `==` 锁定在 `requirements/base.txt`（本项目以 PyInstaller 二进制分发，
浮动版本会让「三个月后构建出的安装包」与「测试过的安装包」不是同一个东西）。
升级依赖请改 pin → 跑 `python manage.py test` 与 `npm run test:e2e:affected` → 确认
`npm run dist:win` 仍能构建，**不要重新引入版本区间**。

### 1. 克隆仓库

```bash
git clone https://github.com/bruce18887/LQ-DataPrase.git
cd LQ-DataPrase
```

### 2. 后端启动

```bash
# 创建并激活虚拟环境
python -m venv .venv
.venv\Scripts\activate        # Windows
# source .venv/bin/activate   # macOS/Linux

# 安装依赖（运行时）
pip install -r requirements/base.txt

# 若要打桌面安装包，再补打包工具链
# pip install -r requirements/build.txt

# 初始化数据库与测试数据
copy .env.example .env
python manage.py migrate
python manage.py seed_users        # 创建测试用户
python manage.py seed_test_data    # 生成示例数据

# 启动开发服务器
python manage.py runserver
```

默认后端地址：`http://localhost:8000`

### 3. 前端启动

在项目根目录安装根构建依赖，再启动前端：

```bash
npm ci
npm ci --prefix frontend
npm run dev --prefix frontend
```

默认前端地址：`http://localhost:3000`

### 单独启动后端（浏览器直接访问，不用 Electron）

后端一个进程就能把网页发出去，不需要 Vite、不需要 Electron 壳：

```bash
cd frontend && npm run build          # 产出 frontend/dist，standalone 档从这里发 SPA
cd ..
.venv\Scripts\python.exe standalone.py --host 127.0.0.1 --port 8124
```

然后浏览器开 `http://127.0.0.1:8124/`，客户端路由（`/dashboard` 等）由 Django 的 SPA 兜底接住。
停：Ctrl+C（`apps/common/shutdown.py` 同时挂了 SIGINT 与 SIGTERM，会走清理并关库）。

两个入口档的区别容易踩：

- `manage.py runserver` 走 `config.settings.development`，那份 settings **没注册** `frontend_dist`，
  根路径会 500 `TemplateDoesNotExist: index.html`。只有 `standalone.py` 读 `frontend/dist` 并挂上
  SPA 兜底（`config/urls.py` 末尾那条 catch-all 的注释写明了这事）。
  要改代码看效果就另开 `npm run dev`（Vite :3000），那时页面归 Vite，后端只出 `/api`。
- `LQDP_BASE_DIR` 只是**锚点**（`secret.key` 落在那），`data_dir` 由锚点下的 `system_config.json` 决定，
  没配则用内建默认 `~\LQ-DataPrase`（`apps/common/system_config.py` 的 `apply_system_config`）。
  仓库根那份 `system_config.json` 指的也是这里，所以**开发态与打包态共用同一个 `db.sqlite3`** ——
  别把两个后端同开。`electron-builder.yml` 顶部注释里的 `%APPDATA%/lq-dataprase` 只有 Electron 的
  profile 文件，库不在那儿。

### 自定义端口

`E2E_PORT`（后端）与 `E2E_FRONTEND_PORT`（前端）是四个读者共用的同一对变量：`frontend/vite.config.ts`
的监听口与 `/api` 代理目标、`electron/backend.ts` 找后端的路、`electron/main.ts` 加载 Vite 的路。
这个同源关系由 `frontend/test/unit/portWiring.spec.ts` 钉住，改名字或退回写死常量都会红。

```bash
E2E_PORT=8124 npm run dev --prefix frontend      # 页面 :3000，但 /api 打到 8124
E2E_PORT=8124 npm run electron:dev --prefix frontend   # Electron 连 8124 的后端
```

注意 `electron:dev` 里的 `wait-on http://localhost:3000` 是写死的：**换前端口**时它会一直等下去。
那种情况下先自己起 Vite（`E2E_FRONTEND_PORT=5273 npm run dev`），再
`cd frontend && ELECTRON_DEV=true E2E_PORT=8124 E2E_FRONTEND_PORT=5273 npx electron .`。
`ELECTRON_DEV=true` 是必须的，不加会走打包分支去找 `resources/LQ-DataPrase.exe` 然后 ENOENT。

开发账号（由 `seed_users` 生成）：

| 角色 | 用户名 | 密码 |
|------|--------|------|
| 管理员 | admin | admin123 |
| 普通用户 | user | user123 |

---

## 版本与产品文档

应用版本号的单一事实源是 `frontend/package.json` 的 `version` 字段，UI 徽标、版本更新弹窗和安装包命名均从它读取。发版时同步更新 `frontend/package-lock.json`，完整规范见[版本管理](docs/reference/version-management.md)。

- [产品介绍书](docs/intro/index.md)：应用顶栏书本按钮可打开；本地预览运行 `npm run intro:dev --prefix frontend`，构建运行 `npm run intro:build --prefix frontend`。
- [版本历程](docs/intro/guide/11-versions.md)：已发布版本里程碑、当前版本更新详解与下一版开发中能力。
- [功能覆盖矩阵](docs/intro/guide/13-feature-matrix.md)：按页面、子页签与功能卡汇总已发布功能。

> README 描述当前代码分支的能力；某项能力是否已进入发布版本，以[版本历程](docs/intro/guide/11-versions.md)和介绍书中的发布状态为准。

---

## 打包与发布

### Windows 桌面安装包

先安装 Python 依赖与 Node.js 依赖，然后在项目根目录执行推荐入口：

```bash
pip install -r requirements/base.txt -r requirements/build.txt
npm ci
npm ci --prefix frontend
npm run dist:win
```

输出产物位于 `out/` 目录：

- `LQ-DataPrase-<version>-Setup.exe`：安装程序
- `LQ-DataPrase-<version>-win.zip`：便携版压缩包

也可以运行 `build.bat`。它会先停止正在运行的 LQ-DataPrase / Electron / Python 进程并清理旧构建目录，再调用同一条 `npm run dist:win` 流水线；构建前请保存并关闭正在使用的应用实例。

### 手动构建流程

`npm run dist:win` 等价于下面这条完整流水线，已包含 NSIS 模板修补、图标生成与 Electron 构建标记：

```bash
# 1. 修补 NSIS 模板并生成图标
node scripts/patch-nsis-template.js
node scripts/gen-icon.ico.js

# 2. 构建前端（VITE_ELECTRON=true 供 Electron 产物使用）
npx cross-env VITE_ELECTRON=true npm run build --prefix frontend

# 3. 编译 Electron TypeScript
npm run electron:build:ts --prefix frontend

# 4. PyInstaller 打包后端
npm run pyinstaller

# 5. Electron Builder 打包桌面应用
scripts\electron-builder.cmd --win
```

### 打包架构说明

LQ-DataPrase 的桌面包是 **Electron 壳 + PyInstaller 后端** 的组合：

| 层级 | 技术 | 说明 |
|------|------|------|
| 前端 UI | Vue 3 SPA | 由 Vite 构建为静态资源 |
| 桌面宿主 | Electron 33 | 负责窗口、菜单、生命周期 |
| 业务后端 | Django 6.0 | 由 PyInstaller 打包为独立可执行文件 |
| 进程通信 | HTTP | Electron 启动后端并本地 HTTP 轮询 |

构建流程的输入输出：

```
frontend/          ──build──>  frontend/dist/          ──┐
electron/          ──tsc───>  frontend/electron-dist/  ├──> electron-builder ──> out/*.exe / out/*.zip
Django + apps/     ──PyInstaller──>  dist/LQ-DataPrase/ ──┘
```

关键配置文件：

- `lq_dataprase.spec` — PyInstaller 配置，声明隐藏导入、数据文件、前端产物等。
- `electron-builder.yml` — Electron 安装包配置，定义产物、NSIS 安装选项、资源拷贝规则。
- `standalone.py` — 独立运行入口，负责启动 Django、自动迁移、创建默认管理员、收集静态文件。

安装后的目录结构：

```
<安装目录>/
├─ resources/app.asar       ← Vue 前端 + Electron 主进程（asar 已启用）
└─ resources/
     ├─ LQ-DataPrase.exe      ← PyInstaller 打包的后端
     └─ _internal/             ← Python 运行依赖
```

### 存储路径（Storage Layout v2，2026-08-21 起）

所有运行期文件按用户维度收敛，不再散落于项目目录 / 系统临时目录：

```
%USERPROFILE%\LQ-DataPrase\              ← 数据目录（数据库 + 上传数据，内置默认）
└─ media\data\<用户名>\<single|batch>\   ← 上传/下载的数据文件
%TEMP%\LQ-DataPrase-Temp\                ← 临时目录（导出中间文件、图表缓存，内置默认）
```

- 数据目录与临时目录均为**内置默认值**：无需配置即生效；管理员可在 设置 → 存储路径 中修改，修改后重启生效（数据库与上传数据会自动迁移）。
- `system_config.json` 与 `secret.key` 固定在锚点目录（打包版 = `%APPDATA%\lq-dataprase\`，开发版 = 项目根），不随数据目录迁移——密钥迁移风险大于目录整洁收益。
- 打包版通过 `LQDP_BASE_DIR` 环境变量在 Electron 启动 Python 后端时传入锚点目录；`DataFile.file_path` 以相对 `media/` 的路径存储，数据目录整体迁移时无需重写数据库记录。

开发模式下，Electron 不会自己启动后端，而是检测并复用本机那个 Django 开发服务器，保证浏览器与 Electron 使用同一个 SQLite 数据库。复用哪个口由 `E2E_PORT` 决定，**不设就是 8000**（见上文「自定义端口」）。

### 后端调试窗口

打包后的 Electron 应用默认隐藏后端控制台。如需显示，可使用命令行参数：

```bash
LQ-DataPrase.exe --backend-console
```

或设置环境变量 `LQDP_BACKEND_CONSOLE=1` 后重新打包。

---

## 测试

「这次改动该跑哪一档」的判据只有一份：
[docs/reference/testing-gates.md](docs/reference/testing-gates.md)（§1 该跑哪一档、§2 三层判据、§5 各入口速查）。
本节只列常用入口，不复述判据表。

### 后端测试

```bash
python manage.py test
# 或指定应用
python manage.py test apps.analysis
```

### 前端静态检查与单元测试

```bash
cd frontend
npm run test:unit         # Vitest 纯函数 / 仓库约束测试
npm run lint:e2e          # Playwright 测试代码类型检查
npm run build             # vue-tsc 类型检查 + Vite 生产构建
```

### 前端 E2E 测试

```bash
cd frontend
npm run test:e2e:affected  # 默认档：每批 commit 前，按本次改动选例
npm run test:e2e:p0        # 冒烟测试
npm run test:e2e:ui        # UI 调试模式
```

全量或并行测试统一从项目根目录走池入口：

```bash
node scripts/e2e_pool.mjs --slots=4
```

`frontend/package.json` 里其余 e2e 脚本不要按名字猜档位：`npm run test:e2e`（裸 `playwright test`）
已被那份文档 §5 明令**不要用**，全量与并行一律走池入口。

---

## 配置说明

复制 `.env.example` 为 `.env`，根据环境修改以下关键项：

| 变量 | 说明 | 默认值 |
|------|------|--------|
| `SECRET_KEY` | Django 安全密钥 | 开发默认（生产必须修改） |
| `DJANGO_DEBUG` | 调试模式 | `True` |
| `DJANGO_ALLOWED_HOSTS` | 允许访问的域名 | 开发档 `*`；桌面档 `localhost,127.0.0.1,[::1]`；服务器档**必填**且拒绝 `*` |
| `REDIS_URL` | Redis 连接地址（可选，仅 SFTP 会话缓存） | `redis://localhost:6379/0`；桌面/服务器档置空以强制回落进程内缓存 |
| `SFTP_CONFIG_KEY` | SFTP 密码加密密钥 | 开发留空 |
| `SFTP_SESSION_REDIS_URL` | SFTP 会话缓存专用 Redis 地址 | 未设置时使用 `REDIS_URL` |
| `SFTP_SESSION_TTL` | SFTP 会话缓存有效期（秒） | `3600` |
| `LQDP_LOGIN_THROTTLE_RATE` | 登录端点 IP 级限流速率 | `20/min`（开发与 e2e 档放宽为 `200/min`） |
| `LQDP_SHUTDOWN_TOKEN` | 优雅关闭一次性令牌 | 未设置时关闭端点不挂载 |
| `LQDP_BASE_DIR` | 密钥与系统配置锚点目录 | 开发版为项目根；打包版由 Electron 注入 |
| `E2E_PORT` | 本地开发 / 测试后端端口 | `8000` |
| `E2E_FRONTEND_PORT` | 本地开发 / 测试前端端口 | `3000` |

生产环境务必将 `DJANGO_DEBUG=False` 并设置真实的 `SECRET_KEY` 与 `SFTP_CONFIG_KEY`。
数据库固定为 SQLite，**没有** `DATABASE_URL` 这类外部数据库配置。

---

## API 文档

启动后端后，访问 Swagger UI：

```
http://localhost:8000/api/schema/swagger/
```

所有业务接口统一挂载在 `/api/v1/` 路径下。

---

## 支持的 ATE 数据格式

| 格式 | 说明 |
|------|------|
| CTA8290D | 长川科技 ATE 数据 |
| CTA8280F | 长川科技 ATE 数据 |
| ETS88 | 泰瑞达 ATE 数据 |
| STS8200 | 宏测 ATE 数据 |

新增格式只需在 `apps/datafiles/parsers/` 下继承 `BaseATEParser` 实现 `can_parse()` 与 `parse()` 方法。

---

## 相关文档

- [前端架构文档](frontend/CLAUDE.md)
- [后端架构文档](apps/CLAUDE.md)
- [产品介绍书](docs/intro/index.md)
- [版本历程](docs/intro/guide/11-versions.md)
- [功能覆盖矩阵](docs/intro/guide/13-feature-matrix.md)
- [版本管理规范](docs/reference/version-management.md)
- [测试分层与门禁节奏](docs/reference/testing-gates.md)
- [服务器部署说明](docs/reference/server-deployment.md)
- [ATE 量产测试关键指标](docs/reference/ATE_量产测试关键指标.md)
- [ATE 指标实现指南](docs/reference/ATE_指标实现指南.md)

---

## License

MIT，详见 [pyproject.toml](pyproject.toml)。
