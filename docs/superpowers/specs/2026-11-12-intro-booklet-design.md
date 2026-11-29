# LQ-DataPrase 产品介绍书（docs/intro/）设计规格

- 日期：2026-11-12（v3 收口）；2026-11-28 增补 v5 网页端实拍优先改版
- 状态：已实施并实测；维护规则见 `.claude/CLAUDE.md`「产品介绍书定期维护」条
- 交付物：`docs/intro/` VitePress 工程 + `docs/intro/public/assets/`（当前网页端合成数据截图）
- 防漂移检查：`node scripts/intro/check.mjs`

## 1. 背景与目标

面向半导体量产测试（CP/FT）工程师与评审者，用一份可离线分发的交互式介绍书展示平台全部功能「怎么用」。
原始需求四条：真实图片、点击动画/交互、目录、版本号。后续两轮反馈追加：

- v2 反馈：① 每章只介绍一个功能 → 改为全子功能巡礼；② 截图变形 → 修根因并让表格/表单页脱离截图；③ 部分页面可不用截图 → 可操作 HTML 复刻。
- v3 反馈：① 最大化右侧留白 → 宽屏流式居中；② 正式项目顶栏加入口（新标签页打开）；③ 快速上手加入服务器形态访问网址 `https://125.69.67.169:18124`。

## 2. 形态与分发（VitePress 工程，三 serving 形态 + 本地 dev）

单一事实源 = `docs/intro/`（VitePress 工程）。**v4 起由单文件 HTML 迁移为 VitePress**：
markdown 章节（`index.md` + `guide/01…12`）写散文，`.vitepress/theme/data.ts` 集中文案数据/热点/种子，
`.vitepress/theme/components/` 23 个 Vue 组件承载复刻界面与交互演示，`custom.css` 承载视觉语言。
维护只碰小文件；构建产物 `.vitepress/dist` 由 `frontend/vite.config.ts` 的 `introBooklet()` 插件
在 app build 时自动构建并拷入 `frontend/dist/intro`。

| 形态 | 路径 | 机制 |
| --- | --- | --- |
| 本地 live 编辑 | `http://localhost:18235/intro/` | `npm run intro:dev`（frontend scripts，VitePress dev） |
| dev / preview | `/intro/` | vite 中间件 serving `.vitepress/dist`（含穿越防护）；preview  serving `dist/intro` |
| Electron 打包 | 后端 origin `/intro/` | 顶栏按钮在 file:// 下改经 `window.__backendUrl__` 打开（ES module 无法 file:// 加载）；Django intro 挂载 serving `frontend_dist/intro` |
| 服务器单端口 | `/intro/` | `config/urls.py` 的 `intro` 挂载（`_serve_frontend_file('intro')`），前缀让出 SPA catch-all |

**已放弃**：双击 file:// 离线打开（VitePress 产物为 ES module，file:// 下被 CORS 拦）——用户 2026-11-12 拍板接受该 trade-off。
离线分发改为「随应用 serving」：桌面档经内嵌后端、服务器档经 Django，均无需外网。

顶栏入口：`frontend/src/components/layout/Topbar.vue` 的 `[data-testid=open-intro]` 书本图标按钮，
`window.open(new URL('intro/', (window.__backendUrl__ || location.origin) + '/'), '_blank', 'noopener')`。
浏览器形态 = 新标签页；Electron 形态 = 新窗口（无主进程改动）。

## 3. 内容模型

- 13 章：封面 / 概览 / 快速上手 / 仪表板 / 数据管理七页签 / 数据分析五视角 / SFTP / 权重 / 设置 / 用户与审计 / FAQ / 版本历程 / 术语表。
- **功能组摘要**（25 个 `.feat .fc`）：每个功能组一张摘要卡，显示全局编号、能力总数、三个高频入口和新增数量；完整 538 条能力记录（537 项当前能力 + 1 项开发中）放在原生 `details` 中，默认折叠但保留 DOM 锚点，矩阵链接会自动展开并定位。
- **网页端实拍**（29 张）：登录、仪表板、数据管理七页签、分析五视角、SFTP 浏览/搜索、权重图表/明细、设置六页、双主题、用户/审计/跨用户文件。`img` 必须 `width/height` 属性 + CSS `height:auto` 锁纵横比；存储路径不截图，避免本机路径泄露。
- **旧复刻组件**：不再作为真实界面证据；章节只保留四个明确标注的机制演示。旧 Mock 源码暂留但不参与章节内容。
- **热点标注**：编号圆点 + 气泡 + 图下清单；坐标为百分比，随图等比缩放。Hotspot 通过 `featureIds` 关联功能目录，`since` 驱动 NEW 徽标。每张图至少一个标注，所有新增能力至少有一处标注。
- **交互演示**（4 个）：IQR 裁剪直方图、晶圆图四着色/环带、相关性矩阵点格出散点、权重声明粘贴即解析；均标注“合成数据 · 机制演示，不是应用实拍”。
- 附录：FAQ 12 条、版本时间线（git 核实）、术语 20 条。

## 4. 视觉系统

- 双主题：`html[data-theme]` + CSS 变量（light 蓝 / night 琥珀，与应用同源语义）；`localStorage('intro-theme')` 记忆。
- 章节色相 `--chap`（概览蓝 / 数据青 / 分析紫 / SFTP 青 / 权重品红 / 设置琥珀 / 管理红）驱动章号徽标、功能卡侧条、tab 下划线。
- 环境层：多 hue 光晕 + feTurbulence 细颗粒；自定义滚动条；封面分级入场；滚动显现；阅读进度条。
- 宽屏：主区 `margin-left:max(sidebar, (100vw+sidebar-1760)/2)`、`max-width:1760`；正文限宽 1000px，图表/表格/复刻随宽屏放大。
- 响应式断点 1080 / 860：抽屉目录、rail 横排、表格容器内部横向滚动（文档级零溢出）。

## 5. 数据与口径红线

- 全部截图与复刻数据为合成演示数据（DEMO_* 文件、合成账号）；**不得**出现真实料号、私有样例文件名、外迁兄弟工程名、凭据字面量（check.mjs 红线扫描）。
- 文案口径以源码为唯一事实源：页签清单（DataManagement.vue / AnalysisPage.vue）、对比规则 A/B/C 与双侧容差（FileCorrelationControls.vue）、CPK 默认阈值（accounts 迁移）、Gage/Buyoff 最少文件数、设置生效方式（SettingsPage 各 Form）、「无导出中心页面」（jobPolling.ts 注释）。
- 版本号单一事实源 `frontend/package.json`；书面两处（顶栏徽标、封面芯片）由 check.mjs 钉同源。

## 6. 验证矩阵

- T1：`test/backend/test_static_assets.py::IntroBookletServingTests`（真实 URLconf：整页 200 且含 `id="cover"`、不含 `<div id="app">`；bare/斜杠/ png / 穿越 404 / catch-all 对照组）。跑法：`manage.py test test.backend.test_static_assets --settings=config.settings.standalone`。
- 构建门禁：`npm run build`（vue-tsc -b + vite build，顺带产出 dist/intro）。
- 防漂移：`scripts/intro/check.mjs` 增加截图使用闭环、PNG 实际尺寸、热点坐标与 `featureIds` 新功能关联；T2 用临时最小工程压力测试这些规则。
- 浏览器实测清单：四形态可达；29 图加载且渲染比==原始比；NEW 圆点/气泡/清单一致；功能组 details 与矩阵锚点可展开定位；目录 H2/H3 字号字重可区分；1440 / 1024 / 420 三档零横向溢出；控制台零报错。
- 截图采集不使用默认 Playwright `globalSetup`：它会读取 `Data/SampleData`。介绍书验证走独立 VitePress dev + 无种子临时 Playwright 配置。
- 批次门禁：urls / Topbar / vite.config 命中全局清单 → 全量档（lint:e2e + vitest + 后端全量 + e2e 池）；判绿取日志 `RESULT:` 行。

## 7. 维护流程（定期维护触发与步骤）

**触发时机**：① 每次版本发布（版本号两处＋时间线新增节点）；② 任何改动 UI 页签/列名/按钮/判定口径的批次收口时；③ 新增主功能页或子页签；④ 每季度一次全量走读（对照应用逐章点验）。

**步骤**：
1. 改内容：散文改 `guide/*.md`；文案数据/热点/种子改 `.vitepress/theme/data.ts`；交互改对应组件；视觉改 `custom.css`。新增截图走 §8 配方并放 `public/assets/`。
2. 同步版本：顶栏徽标与导航版本由 `config.mts` 从 `frontend/package.json` 自动注入（无需手改）；仅 `guide/11-versions.md` 时间线需追加节点。
3. `npm run intro:build`（或 app `npm run build` 自动链）→ `node scripts/intro/check.mjs` 必须 PASS。
4. 门禁：按 `docs/reference/testing-gates.md` 选档；涉及 serving 三文件（urls/vite.config/Topbar）走全量档。
5. 浏览器走读改动章节（桌面 + 420px，`npm run intro:dev` 或 preview），控制台零报错后提交。

**截图复现配方**（合成数据演示环境，scratch 脚本在 `tasks/intro-demo/`，gitignored；角色如下，丢失时按此重建）：
- `make_demo_data.py`：从 `test/fixtures/gage` 生成 DEMO_FT_LOTA–D / DEMO_CP_WAFER01 等合成 CSV，不读取 `Data/`；
- `patch_paths.py`：清洗 TestFile、Program、Tester_Name、Device_Name 与旧夹具派生名；`seed_via_api.py` 经本地 API 播种账号与文件；
- `sftp_server.py`：演示 SFTP（18222，合成目录树与 ShadowReg2 语料）；
- 起服务：使用全新 `tasks/intro-demo/slot-capture-*`，后端 `LQDP_E2E_SLOT_DIR=<全新 slot> DJANGO_SETTINGS_MODULE=config.settings.e2e_slot PYTHONUTF8=1 .venv/Scripts/python.exe manage.py runserver 127.0.0.1:18231 --noreload`；前端 `E2E_PORT=18231 E2E_FRONTEND_PORT=18232 npm run build && npm run preview`；
- 截图：独立 Playwright context，视口统一 **2000×1127**，从真实 DOM `boundingBox` 生成百分比热点；不运行默认 Playwright `globalSetup`（它会读取 `Data/SampleData`）；**严禁**真实数据、凭据或私有路径入镜。
- 演进选项（未实施）：把上述配方脚本提升入库 `scripts/intro/`；内容数据化（JSON content block + 渲染器）降低编辑成本；不建议组件化进主应用（破坏离线单文件分发且增 bundle）。

## 8. 已知限制

- 文案与功能目录仍靠维护流程人工对照源码；check.mjs 钉结构、红线、版本、截图尺寸与标注关联，不证明 PNG 像素内没有私有信息，发布前仍需逐图人工检查。
- 热点坐标由截图采集脚本从真实 DOM boundingBox 生成；换图或改版式必须重新采集坐标，不能沿用旧百分比。
- Electron 形态入口为新窗口而非标签页（壳无 tab 概念）；服务器形态自签证书需用户信任一次。
- 双击 file:// 离线打开已放弃（v4 trade-off）；离线阅读依赖应用 serving 形态。
- 多一道构建步骤：改内容后需 `intro:build`（app build 会自动链）；live 编辑用 `intro:dev`。

## 9. 验收记录

- v1（2026-11-12 上午）：18 截图 + 64 热点 + 目录/版本/双主题/直方图演示；桌面 + 420px 实测、控制台零报错。
- v2（同日下午）：修变形根因；10 张表格类截图换 15 复刻；78 功能卡；4 演示；2.1MB；三档宽度实测；修 `.tag` 窄屏竖排。
- v3（同日傍晚）：宽屏流式（2545 实测左右 259/259 对称）；顶栏入口四形态实测（preview 登录→新标签直达）；快速上手网址；T1 五例；check.mjs PASS。提交 ab1490a / 7a0faba。
- v4（同日夜）：迁移 VitePress（14 md + data.ts + 23 组件）；放弃 file:// 双击、Electron 改经后端 origin；T1 判别符改 VPContent+书名+资源前缀；check.mjs 重写为工程结构判据；门禁复跑（后端原命令全量 OK、e2e 池 MEASURED unexpected 0）。