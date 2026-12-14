<DocHeader
  kicker="开始 / 01"
  title="产品概览"
  summary="它解决什么问题、由什么构成、数据放在哪里、本书怎么读。先建立全局认知，再进入各功能章节。"
  :meta="['9 个主功能页', '26 个子页签与视角', '离线可用']"
  accent="#2563eb"
/>

<ChapterNav :items="[
  { label: '全局顶栏', id: '全局顶栏' },
  { label: '关于对话框', id: '关于对话框' },
  { label: '项目人员', id: '项目人员' },
  { label: '技术架构', id: '技术架构' },
  { label: '功能地图', id: '功能地图' },
]" />

<div class="intro-note">版本口径：本册以当前网页端版本为准，版本号见应用顶栏徽标。NEW 标注表示“相对旧版介绍书补齐的当前网页端能力”，不是新版本号。</div>

LQ-DataPrase 面向半导体量产测试（CP / FT）场景：测试机每天产出大量 CSV datalog，工程师需要快速回答“这批良率多少、哪个 Site 拖后腿、哪个参数 CPK 不足、失效集中在晶圆哪个环带”。平台把这些问题的答案做成了开箱即用的页面，而不是让工程师自己写脚本。

| 9 | 26 | 0 |
| --- | --- | --- |
| 主功能页（仪表板 / 数据 / 分析 / SPC / SFTP / 权重 / 管理 / 个人中心 / 设置） | 子页签与视角（数据 7 + 分析 5 + 仪表板 2 + SFTP 2 + 设置 7 + 管理 3） | 外部依赖服务（内置后端 + 本地数据库，离线可用） |

## 全局顶栏

登录后的每个主页面顶部都显示全局顶栏。左侧确认当前页面身份，右侧集中介绍书、主题、版本更新与账号操作；它不属于某一个业务页签，切换页面时随路由更新。

<ShotFigure k="dash" />

<FeatureCards k="topbar" accent="#0891b2" />

### 操作要点

1. 先看左侧页名、图标与副行，确认自己所在页面；只有真实路由的上级面包屑才可点击。
2. 点书本在新标签页打开本介绍书；点太阳 / 月亮切换浅色或夜间主题。
3. 点版本徽标查看构建信息；点铃铛打开当前版本更新速览，再按需进入完整版本历程。
4. 点右侧账号打开「个人资料 / 设置 / 退出登录」。

### 边界与状态

- 页面名、图标、说明与面包屑来自路由元数据；「系统管理」是侧栏分组，不是可点击路由。
- 主题选择保存在本机 `localStorage`，图表与浮层跟随语义变量切换，不是页面反色。
- 介绍书在 HTTP 形态走同源 `/intro/`，Electron `file://` 形态经后端地址打开；浏览器可能拦截新标签页。
- 铃铛用于版本更新速览，不是作业通知中心；退出登录会清除会话并回到登录页。
- 1.0 是桌面端发布候选：应用最小支持视口为 1280×720；低于该宽度不承诺完整布局，手机 / 平板形态不在 1.0 支持范围。介绍书文档站自身的 420px 响应式只服务于文档阅读，不代表应用支持手机。

## 关于对话框

点顶栏版本徽标打开「关于 LQ-DataPrase」；Electron 的 Help → About 也打开同一对话框。用于确认版本、构建与运行环境，应用对话框本身不展示项目人员。

<FeatureCards k="about" accent="#0891b2" />

### 操作要点

1. 读版本号、构建提交与构建日期，向支持人员反馈时一并提供。
2. 确认运行外壳是 Electron 还是浏览器，以及操作系统平台。
3. 点「关闭」返回原页面；关闭不清除登录或当前工作。
4. 需要支持时，同时提供版本、构建提交、构建日期与运行外壳，避免只报产品名。

### 边界与状态

- 版本徽标与关于对话框使用同一构建注入源，本册口径与顶栏当前版本一致。
- Electron 优先读取桥接平台，浏览器按 User Agent 判断，平台标签不保证等同于服务端操作系统。
- 应用对话框只有版本、构建、运行环境和关闭按钮；人员致谢保留在下一节。

## 项目人员

| 角色 | 成员 |
| --- | --- |
| 开发者 | zhuliqun |
| 捐赠者 | hezhoujie、duanzhiwei |

感谢开发者与捐赠者对 LQ-DataPrase 的持续支持。

## 技术架构

<svg viewBox="0 0 860 330" role="img" aria-label="架构图：Electron 壳内含 Vue3 渲染进程与 Django 后端，本地 SQLite 存储，远端 SFTP 可选" style="width:100%;height:auto;background:var(--vp-c-bg-soft);border:1px solid var(--vp-c-border);border-radius:12px">
  <defs><marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0 10 5 0 10z" fill="var(--vp-c-text-2)"/></marker></defs>
  <rect x="10" y="10" width="560" height="310" rx="14" fill="var(--vp-c-bg)" stroke="var(--vp-c-border)" stroke-width="1.2"/>
  <text x="30" y="36" fill="var(--vp-c-brand-1)" font-size="13" font-weight="700">Electron 33 桌面壳（单实例锁 · 后端进程生命周期 · IPC 桥）</text>
  <rect x="30" y="52" width="240" height="150" rx="10" fill="var(--vp-c-brand-soft)" stroke="var(--vp-c-brand-1)" stroke-width="1.4"/>
  <text x="46" y="78" fill="var(--vp-c-brand-1)" font-size="13" font-weight="700">渲染进程 · Vue 3.5</text>
  <text x="46" y="100" fill="var(--vp-c-text-2)" font-size="11">Element Plus 2.14 · Pinia 3</text>
  <text x="46" y="120" fill="var(--vp-c-text-2)" font-size="11">ECharts 6.1（+gl 2.1 三维）</text>
  <text x="46" y="140" fill="var(--vp-c-text-2)" font-size="11">ag-Grid 35 大数据表格</text>
  <text x="46" y="160" fill="var(--vp-c-text-2)" font-size="11">Vite 8 构建 · 双主题 CSS 变量</text>
  <text x="46" y="184" fill="var(--vp-c-text-2)" font-size="11">仪表板 / 数据 / 分析 / SFTP / 权重 / 设置</text>
  <rect x="310" y="52" width="240" height="150" rx="10" fill="var(--vp-c-brand-soft)" stroke="var(--vp-c-brand-1)" stroke-width="1.4"/>
  <text x="326" y="78" fill="var(--vp-c-brand-1)" font-size="13" font-weight="700">内嵌后端 · Django 6.0.9 + DRF</text>
  <text x="326" y="100" fill="var(--vp-c-text-2)" font-size="11">/api/v1 REST · JWT 登录与限流</text>
  <text x="326" y="120" fill="var(--vp-c-text-2)" font-size="11">解析 / 统计 / 晶圆 / 相关性服务</text>
  <text x="326" y="140" fill="var(--vp-c-text-2)" font-size="11">导出作业队列（Excel / PPT）</text>
  <text x="326" y="160" fill="var(--vp-c-text-2)" font-size="11">SFTP 客户端与搜索引擎</text>
  <text x="326" y="184" fill="var(--vp-c-text-2)" font-size="11">PyInstaller 打包为单文件 exe</text>
  <path d="M270 120 H310" stroke="var(--vp-c-text-2)" stroke-width="1.4" fill="none" marker-end="url(#arr)"/>
  <text x="272" y="112" fill="var(--vp-c-text-2)" font-size="11">HTTP</text>
  <rect x="30" y="230" width="240" height="70" rx="10" fill="var(--vp-c-bg)" stroke="var(--vp-c-border)" stroke-width="1.2"/>
  <text x="46" y="258" fill="var(--vp-c-text-1)" font-size="13">SQLite 数据库</text>
  <text x="46" y="280" fill="var(--vp-c-text-2)" font-size="11">文件元数据 / 设置 / 审计</text>
  <rect x="310" y="230" width="240" height="70" rx="10" fill="var(--vp-c-bg)" stroke="var(--vp-c-border)" stroke-width="1.2"/>
  <text x="326" y="258" fill="var(--vp-c-text-1)" font-size="13">本地媒体目录</text>
  <text x="326" y="280" fill="var(--vp-c-text-2)" font-size="11">原始 CSV / 解析产物（路径可配置）</text>
  <path d="M430 202 V230" stroke="var(--vp-c-text-2)" stroke-width="1.4" fill="none" marker-end="url(#arr)"/>
  <path d="M150 202 V230" stroke="var(--vp-c-text-2)" stroke-width="1.4" fill="none" marker-end="url(#arr)"/>
  <rect x="620" y="52" width="230" height="100" rx="10" fill="var(--vp-c-bg)" stroke="var(--vp-c-border)" stroke-width="1.2"/>
  <text x="636" y="80" fill="var(--vp-c-text-1)" font-size="13">远端 SFTP 服务器（可选）</text>
  <text x="636" y="102" fill="var(--vp-c-text-2)" font-size="11">浏览 / 下载 / 解析入库</text>
  <text x="636" y="122" fill="var(--vp-c-text-2)" font-size="11">文件名 / 内容 / 列名搜索</text>
  <path d="M550 100 H620" stroke="var(--vp-c-text-2)" stroke-width="1.4" fill="none" stroke-dasharray="5 4" marker-end="url(#arr)"/>
  <rect x="620" y="180" width="230" height="70" rx="10" fill="var(--vp-c-bg)" stroke="var(--vp-c-border)" stroke-width="1.2"/>
  <text x="636" y="208" fill="var(--vp-c-text-1)" font-size="13">Excel 加载项（VBA）</text>
  <text x="636" y="230" fill="var(--vp-c-text-2)" font-size="11">历史能力：把分布表送进工程师的 Excel</text>
  <path d="M550 210 H620" stroke="var(--vp-c-text-2)" stroke-width="1.4" fill="none" stroke-dasharray="5 4" marker-end="url(#arr)"/>
</svg>

## 功能地图

见封面八张入口卡，或左侧目录逐章巡礼。每章先给一段页面职责，再用网页端实拍展示当前界面，以功能组摘要卡收纳完整能力清单，最后给出操作要点与边界。管理章覆盖个人资料、用户管理、操作审计与跨用户只读文件。

<div class="intro-note">本介绍书优先使用主要页面的<b>网页端实拍</b>，全部采用合成演示数据，不含真实量产信息。四个交互演示用于解释机制，均明确标注为合成数据，不作为应用界面证据；存储路径不截图，避免泄露本机路径。</div>
