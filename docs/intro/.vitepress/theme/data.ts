/* 介绍书内容数据：文案/热点/种子集中在此，markdown 只写散文，组件只写交互。
   维护时改这里 + 对应 md，不碰组件逻辑。口径事实源见 spec §5。 */
import { mulberry32, normalGen } from './useUi'

export interface Hotspot { x: number; y: number; t: string; d: string; featureIds?: string[]; since?: string }
export interface Shot { src: string; w: number; h: number; cap: string; hs: Hotspot[] }
export const SHOTS: Record<string, Shot> = {
  login: {
    src: '/assets/01-login.png', w: 2000, h: 1127, cap: '图 1-1 · 登录页 · 记住我与密码显隐',
    hs: [
      { x: 50, y: 39.35, t: '产品登录入口', d: '网页端使用隔离环境公开测试账号登录。', featureIds: ['auth.login.fields-visibility'] },
      { x: 50.59, y: 60.38, t: '记住我', d: '勾选后保存用户名并延长会话有效期。', featureIds: ['auth.login.remember-me'], since: '0.9.0' },
      { x: 52, y: 65.88, t: '登录', d: '提交前校验必填项，失败时按错误类型提示。', featureIds: ['auth.login.validation-errors', 'auth.login.audit-session'] },
    ],
  },
  dash: {
    src: '/assets/02-dashboard.png', w: 2000, h: 1127, cap: '图 2-1 · 仪表板 · 单文件测试项总览与 Top 10 Only Fail（DEMO_FT_LOTD.csv）',
    hs: [
      { x: 90.85, y: 2.44, t: '版本更新铃铛', d: '顶栏铃铛展示当前版本更新速览与完整版本历程入口。', featureIds: ['global.topbar.version-bell', 'global.topbar.release-notes'], since: '0.9.0' },
      { x: 87.87, y: 2.44, t: '版本徽标', d: '显示当前网页端版本号，点击打开关于对话框。', featureIds: ['global.topbar.version-bell'] },
      { x: 94.3, y: 97.26, t: 'Total Fail / Only Fail', d: '测试项总览同时展示总失败与仅该项失败；榜单在总览表下方沿用同一口径。', featureIds: ['dashboard.single.only-fail-top10', 'dashboard.single.overview.record-count', 'dashboard.single.test.columns', 'dashboard.single.test.col-fail', 'dashboard.single.test.cap-hint'], since: '0.9.0' },
      { x: 17.41, y: 88.94, t: '测试项总览', d: '参数、统计、规格、CPK 与双失败口径集中在一张可排序表中。', featureIds: ['dashboard.single.test-overview', 'dashboard.single.test.columns'], since: '0.9.0' },
      { x: 22.4, y: 15.35, t: '单文件选择器', d: '切换文件后整页指标与图表同步重算。', featureIds: ['dashboard.single.file-select.control'] },
    ],
  },
  dashBatch: {
    src: '/assets/03-dashboard-batch.png', w: 2000, h: 1127, cap: '图 2-2 · 仪表板 · 批次良率（DEMO_2026Q4，4 份合成 FT 文件）',
    hs: [
      { x: 27.15, y: 15.35, t: '批次选择', d: '选择合成批次并加载阶段汇总、趋势与明细。', featureIds: ['dashboard.batch.batch-select'] },
      { x: 56, y: 24.51, t: '阶段汇总', d: '总览条、树形表与良率趋势同卡展示。', featureIds: ['dashboard.batch.summary.kpi'] },
      { x: 56, y: 89.49, t: '阶段明细表', d: '逐文件核对程序、Lot、时间、Handler 与测试数量。', featureIds: ['dashboard.batch.detail.section'] },
      { x: 87.1, y: 14.8, t: '导出 Excel', d: '按批次内真实文件逐个生成阶段良率 xlsx，文件名与批次范围由后端模板渲染。', featureIds: ['dashboard.batch.excel'], since: '1.0.0-rc.1' },
    ],
  },
  files: {
    src: '/assets/04-data-files.png', w: 2000, h: 1127, cap: '图 3-1 · 数据管理 · 文件列表与软隐藏状态',
    hs: [
      { x: 56, y: 13.58, t: '文件列表工具条', d: '搜索、组合筛选、隐藏状态与批量操作集中在此。', featureIds: ['data.files.columns'] },
      { x: 32.31, y: 37.84, t: '已隐藏', d: '软隐藏只移出分析候选，文件仍保留在列表并可恢复。', featureIds: ['data.files.soft-hide'], since: '0.9.0' },
      { x: 59.65, y: 13.58, t: '隐藏状态筛选', d: '可切换全部、未隐藏或已隐藏。', featureIds: ['data.files.soft-hide'], since: '0.9.0' },
      { x: 56, y: 28.26, t: '完整文件元数据', d: '展示产品、格式、阶段、程序、标签、日期与大小。', featureIds: ['data.files.columns'] },
    ],
  },
  combinations: {
    src: '/assets/05-data-combinations.png', w: 2000, h: 1127, cap: '图 3-2 · 数据管理 · 组合管理主从工作区（DEMO_LAB_01）',
    hs: [
      { x: 34.18, y: 35.94, t: '组合列表', d: '左侧主表切换当前组合范围。', featureIds: ['data.combinations.dev.master-detail', 'data.combinations.scope', 'data.combinations.dev.types', 'data.combinations.dev.import-group', 'data.combinations.dev.tags', 'data.combinations.dev.source'], since: '0.9.0' },
      { x: 56, y: 55.55, t: '组合文件明细', d: '右侧按来源分组展示当前组合文件。', featureIds: ['data.combinations.dev.master-detail'], since: '0.9.0' },
      { x: 86.46, y: 22.45, t: '新建普通组合', d: '普通组合不移动源文件。', featureIds: ['data.combinations.dev.crud'], since: '0.9.0' },
      { x: 93.46, y: 22.45, t: '存量归组', d: '把未分组单文件归入已有普通组合。', featureIds: ['data.combinations.dev.assign'], since: '0.9.0' },
    ],
  },
  view: {
    src: '/assets/06-data-view.png', w: 2000, h: 1127, cap: '图 3-3 · 数据管理 · 查看数据三行表头与表头统计',
    hs: [
      { x: 84.96, y: 24.8, t: '表头统计', d: '开启后扫描全表，在表头显示有效值与失败计数。', featureIds: ['data.view.dev.three-row-header'], since: '0.9.0' },
      { x: 55.05, y: 39, t: 'Valid / Fail 计数行', d: '当前网页端显示 Valid 与 Fail；Fail 含同时多项失败。', featureIds: ['data.view.dev.three-row-header', 'data.view.headers'], since: '0.9.0' },
      { x: 56, y: 73.78, t: '虚拟化数据网格', d: '支持固定列、排序、列筛选与按块加载。', featureIds: ['data.view.sort-filter'] },
    ],
  },
  export: {
    src: '/assets/07-data-export.png', w: 2000, h: 1127, cap: '图 3-4 · 数据管理 · 导出工具与参数归类',
    hs: [
      { x: 56, y: 20.63, t: '当前导出文件', d: '导出面板与当前文件保持一致。', featureIds: ['data.export.formats'] },
      { x: 56, y: 28.48, t: '参数选择', d: '搜索、全选或清空要导出的测试项。', featureIds: ['data.export.formats'] },
      { x: 56, y: 43.1, t: '参数归类', d: '按前缀、后缀或包含条件分组并预览归属。', featureIds: ['data.export.classify'] },
      { x: 56, y: 67.13, t: '导出动作', d: '支持 Sigma Limit 与 Excel/PPT 批量导出。', featureIds: ['data.export.formats'] },
    ],
  },
  compare: {
    src: '/assets/08-data-compare.png', w: 2000, h: 1127, cap: '图 3-5 · 数据管理 · 文件对比 Limit 结果',
    hs: [
      { x: 56, y: 22.05, t: '对比条件', d: '选择两份文件、误差阈值与 Limit Diff 规则。', featureIds: ['data.compare.threshold'] },
      { x: 56, y: 39.88, t: '公共序列摘要', d: '汇总公共序列与对比结果数量。', featureIds: ['data.compare.summary'] },
      { x: 56, y: 70.4, t: 'Limit 对比表', d: '逐参数展示双方 LSL / USL、双侧 Diff 与判定。', featureIds: ['data.compare.limit-columns'] },
      { x: 72.95, y: 25.35, t: '序列号选择', d: '默认取前 10 颗公共序列，可搜索调整。', featureIds: ['data.compare.serials'] },
    ],
  },
  gage: {
    src: '/assets/09-data-gage.png', w: 2000, h: 1127, cap: '图 3-6 · 数据管理 · Gage Summary Site 槽位分配',
    hs: [
      { x: 56, y: 32.54, t: 'Site 槽位分配', d: '为 S1–S8 分配文件并按工站生成统计对比。', featureIds: ['data.gage.slots'] },
      { x: 23.82, y: 61.09, t: '数据口径', d: '可选择仅 Bin1 与忽略无 Limit 测试项。', featureIds: ['data.gage.filters'] },
      { x: 91.52, y: 61.09, t: '生成报表', d: '至少分配两个文件后生成 Gage Summary。', featureIds: ['data.gage.generate-download'] },
    ],
  },
  buyoff: {
    src: '/assets/10-data-buyoff.png', w: 2000, h: 1127, cap: '图 3-7 · 数据管理 · Buyoff Form 角色分配与共同测试项',
    hs: [
      { x: 56, y: 28.19, t: 'FT / QA1 / QA2 角色', d: '为至少两个角色分配文件进行签核对比。', featureIds: ['data.buyoff.roles'] },
      { x: 24.35, y: 45.01, t: '共同测试项分析', d: '展示交集数量、部分共有与文件特有测试项。', featureIds: ['data.buyoff.analysis-details'] },
      { x: 87.75, y: 76.41, t: '分析与生成', d: '先分析共同项，再生成 Buyoff Form。', featureIds: ['data.buyoff.counts'] },
    ],
  },
  analysis: {
    src: '/assets/11-analysis.png', w: 2000, h: 1127, cap: '图 4-1 · 数据分析 · 单文件排除规则、SITE Only Fail 与图表坞',
    hs: [
      { x: 63.85, y: 39.52, t: '排除数据规则', d: '支持序列号、值域与限值 Fail 规则，仅影响当前分析。', featureIds: ['analysis.single.exclude-rules'], since: '0.9.0' },
      { x: 24.27, y: 83.58, t: 'SITE 仅此项 Fail', d: '在原 Site 表下追加仅该项失败的统计口径。', featureIds: ['analysis.single.site-only-fail'], since: '0.9.0' },
      { x: 66.57, y: 61.09, t: '图表坞', d: '直方图、序列、QQ、箱线图与 3D 图可拼格共存。', featureIds: ['analysis.single.dock', 'analysis.single.png-export'] },
      { x: 54.05, y: 13.13, t: '参数选择器', d: '搜索或顺序切换全部测试项。', featureIds: ['analysis.single.param-search'] },
    ],
  },
  wafer: {
    src: '/assets/12-wafer.png', w: 2000, h: 1127, cap: '图 4-2 · 晶圆图 · 文件信息、坐标去重、Bin 标注与首末 Fail 悬停',
    hs: [
      { x: 66.8, y: 24.47, t: '文件信息条', d: '显示文件名、测试日期、总时间、程序、Lot 与操作员。', featureIds: ['analysis.wafer.file-meta'], since: '0.9.0' },
      { x: 66.8, y: 77.97, t: '坐标去重', d: '同一 X/Y 重测只取最后一次，Total 与良率按 die 统计。', featureIds: ['analysis.wafer.duplicate-coordinates'], since: '0.9.0' },
      { x: 66.8, y: 51.51, t: '缩放 Bin 标注', d: '放大后 die 尺寸同步增加并在中央显示 Bin 号。', featureIds: ['analysis.wafer.zoom-bin-label'], since: '0.9.0' },
      { x: 73.4, y: 53.59, t: '首末 Fail 悬停', d: '悬停失效 die 显示首个与末个失败测试项及限值。', featureIds: ['analysis.wafer.hover-fail-items'], since: '0.9.0' },
      { x: 94.9, y: 18.28, t: 'Summary Excel', d: '多选晶圆导出 Summary 汇总与每片 X/Y 网格页。', featureIds: ['analysis.wafer.summary-export', 'analysis.wafer.excel-boundary'], since: '0.9.0' },
    ],
  },
  site3d: {
    src: '/assets/13-site3d.png', w: 2000, h: 1127, cap: '图 4-3 · 单文件分析图表坞 · 3D Site 对比柱阵',
    hs: [
      { x: 66.57, y: 79.55, t: '3D Site 柱阵', d: '真实 WebGL 展示 Site × Bin 三维分布。', featureIds: ['analysis.site3d.site-bin-bars'] },
      { x: 95.27, y: 8.25, t: '图表坞开关', d: '3D 图与 2D 图同屏共存，不是独立页签。', featureIds: ['analysis.single.dock'] },
      { x: 66.57, y: 44.06, t: '单文件图表坞', d: '可重排、缩放与最大化各图表。', featureIds: ['analysis.single.dock'] },
    ],
  },
  multifile: {
    src: '/assets/14-multifile.png', w: 2000, h: 1127, cap: '图 4-4 · 数据分析 · 多文件分布对比（DEMO_FT_LOTA / LOTB）',
    hs: [
      { x: 29.48, y: 13.13, t: '多文件选择', d: '至少选择两份文件并提取共有测试项。', featureIds: ['analysis.multifile.file-select'] },
      { x: 54.42, y: 23.27, t: '共有测试项', d: '显示参与对比的共同参数数量。', featureIds: ['analysis.multifile.common-params'] },
      { x: 66.57, y: 50.62, t: '叠加分布图', d: '每文件一组系列，统一规格限与 X 轴范围。', featureIds: ['analysis.multifile.overlay'] },
      { x: 24.27, y: 46.78, t: '各文件统计', d: '对照 Mean、STD、CPK、N、Yield 与 Min/Max。', featureIds: ['analysis.multifile.stats-columns'] },
    ],
  },
  corr: {
    src: '/assets/15-correlation.png', w: 2000, h: 1127, cap: '图 4-5 · 数据分析 · 相关性矩阵、散点与坐标去重',
    hs: [
      { x: 66.57, y: 21.78, t: '相关系数矩阵', d: '选择参数后计算 Pearson/Spearman/Kendall 矩阵。', featureIds: ['analysis.corr.matrix-chips'] },
      { x: 66.57, y: 70.54, t: '散点明细', d: '显示 r、p、n 与回归线，支持点矩阵格联动。', featureIds: ['analysis.corr.metrics'] },
      { x: 66.57, y: 93.86, t: '坐标去重', d: '散点与矩阵按最新一次重测计算，避免重复样本计数。', featureIds: ['analysis.corr.duplicate-coordinates'], since: '0.9.0' },
      { x: 24.27, y: 34.69, t: '矩阵参数选择', d: '默认限制 12 项，可搜索、全选或清空。', featureIds: ['analysis.corr.matrix-chips'] },
    ],
  },
  spc: {
    src: '/assets/30-spc.png', w: 2000, h: 1127, cap: '图 4-6 · SPC · Cp/Cpk 趋势与 I-MR',
    hs: [
      { x: 7.5, y: 23, t: 'SPC 分析页面', d: '侧栏独立页面，位于数据分析下方，状态与其它分析页签隔离。', featureIds: ['analysis.spc.scope'] },
      { x: 50, y: 12.5, t: '开发中提示', d: '页面整体标注「开发中」与 Beta，指标口径仍可能调整。', featureIds: ['analysis.spc.beta'] },
      { x: 30, y: 19, t: '文件、参数与分桶', d: '顶部工具栏选择单文件与测试项，设置 20–1000 行固定分桶、Bin1 与排除规则。', featureIds: ['analysis.spc.capability'] },
      { x: 65, y: 19, t: '筛选边界', d: '支持 Bin1 与排除规则；图表降采样不改变全量控制限。', featureIds: ['analysis.spc.filters'] },
      { x: 50, y: 26, t: '摘要条', d: '汇总规格限、分桶、Cpk 最低/中位、低阈值桶与 I/MR 越限数。', featureIds: ['analysis.spc.capability'] },
      { x: 55, y: 40, t: 'Cp/Cpk 能力趋势', d: '按原始行序分桶展示 Cp/Cpk，叠加 B 阈值线与低 Cpk 红点，尾组用竖线标记。', featureIds: ['analysis.spc.capability'] },
      { x: 55, y: 72, t: 'I-MR 控制图', d: '全量有效单值计算 I/MR 控制限，超 3σ 的点标红。', featureIds: ['analysis.spc.imr'] },
    ],
  },
  sftp: {
    src: '/assets/16-sftp-browser.png', w: 2000, h: 1127, cap: '图 5-1 · SFTP 浏览器 · 本地合成目录与文件',
    hs: [
      { x: 56, y: 12.51, t: '远端路径工具条', d: '显示当前目录、文件名过滤与传输操作。', featureIds: ['sftp.browse.navigation'] },
      { x: 56, y: 32.34, t: '目录文件表', d: '展示合成 CSV 目录、文件大小与修改时间。', featureIds: ['sftp.browse.filter-columns'] },
      { x: 96.24, y: 8.16, t: '连接状态', d: '仅连接 127.0.0.1:18222 的本地合成 SFTP。', featureIds: ['sftp.browse.connection-form'] },
      { x: 56, y: 46.05, t: '目录统计', d: '汇总当前目录数量、体积与加载状态。', featureIds: ['sftp.browse.paging-stats'] },
    ],
  },
  sftpSearch: {
    src: '/assets/17-sftp-search.png', w: 2000, h: 1127, cap: '图 5-2 · SFTP 高级搜索 · /datalogs 内容命中 ShadowReg2',
    hs: [
      { x: 43.23, y: 14.11, t: '搜索条件摘要', d: '目录 /datalogs、全部递归、内容含 ShadowReg2 与跳过备份。', featureIds: ['sftp.search.criteria-summary'] },
      { x: 15.85, y: 19.39, t: '搜索进度', d: '展示扫描阶段、候选数、命中数与本地引擎状态。', featureIds: ['sftp.search.progress'] },
      { x: 20.82, y: 28.17, t: '真实内容命中', d: '在合成 CSV 中命中 ShadowReg2，并显示候选与表格行数。', featureIds: ['sftp.search.result-rows'] },
      { x: 56, y: 95.3, t: '运行历史', d: '本会话运行可回看、再搜或清除已结束任务。', featureIds: ['sftp.search.history'] },
    ],
  },
  weight: {
    src: '/assets/18-weight.png', w: 2000, h: 1127, cap: '图 6-1 · 权重画图 · 曲线与均值（v1 界面实拍；v2 工作台差异见正文）',
    hs: [
      { x: 19.73, y: 8.78, t: '权重文件', d: '截图为 v1 单文件载入（数据只在本页使用，不写入数据库）；v2 工作台改为源列表，可混选 Trim Table / ATE datalog / 权重表并按组管理。', featureIds: ['weight.input.local-file', 'weight.input.mixed-groups'], since: '1.0.0-rc.3' },
      { x: 16.27, y: 17.21, t: '测试项 chips', d: '每个测试项生成一张独立缩放曲线卡；v2 增加组别显隐 chips、双组均值与卡内下钻。', featureIds: ['weight.chart.filters', 'weight.chart.three-states', 'weight.chart.drilldown'], since: '1.0.0-rc.3' },
      { x: 27.23, y: 43.61, t: '逐点曲线', d: '截图为 v1 单组 4 系列 + 均值线；v2 单组超过 4 系列或双组对比时默认只画均值线，可下钻叠加最多 4 条细线。', featureIds: ['weight.chart.three-states', 'weight.chart.drilldown'], since: '1.0.0-rc.3' },
      { x: 85.39, y: 9.65, t: '显示均值', d: '截图中的均值开关在 v2 仍控制单组画面与明细的均值显示，并影响 Excel 导出是否带均值行与均值线（单组 >4 系列或双组对比时恒带）；不改变统计口径。', featureIds: ['weight.chart.mean-legend'], since: '1.0.0-rc.3' },
    ],
  },
  weightDetails: {
    src: '/assets/19-weight-details.png', w: 2000, h: 1127, cap: '图 6-2 · 权重画图 · 数值明细（v1 界面实拍；v2 改为单测试项明细）',
    hs: [
      { x: 56, y: 55.99, t: '数值明细', d: '截图为 v1 界面：一次列出全部测试项的全部曲线；v2 改为一次显示一个测试项（从下拉切换），行 = 系列 + 均值行，双组时带组列与组筛选。', featureIds: ['weight.table.detail'], since: '1.0.0-rc.3' },
      { x: 56, y: 82.54, t: '口径说明', d: '缺测留空不补 0，隐藏系列不删除明细；v1 明细表不随 chips 删行，v2 明细行由当前测试项与「显示均值」共同决定。', featureIds: ['weight.table.detail'] },
    ],
  },
  settingsDisplay: {
    src: '/assets/20-settings-display.png', w: 2000, h: 1127, cap: '图 7-1 · 系统设置 · 显示设置',
    hs: [
      { x: 16.39, y: 8.25, t: '设置分组', d: '左侧按显示、表格、阈值、模板、SFTP 与连接分组。', featureIds: ['settings.navigation'] },
      { x: 59.39, y: 18.9, t: '当前设置面板', d: '展示当前分组的可配置项与说明。', featureIds: ['settings.display.renderer-dpi', 'settings.display.layout-memory'] },
      { x: 16.18, y: 35.31, t: '保存与恢复', d: '仅保存有改动的字段，恢复默认需再次保存。', featureIds: ['settings.common.dirty-save'] },
    ],
  },
  settingsTable: {
    src: '/assets/21-settings-table.png', w: 2000, h: 1127, cap: '图 7-2 · 系统设置 · 表格设置',
    hs: [
      { x: 16.39, y: 11.8, t: '设置分组', d: '左侧按显示、表格、阈值、模板、SFTP 与连接分组。', featureIds: ['settings.navigation'] },
      { x: 59.39, y: 90.17, t: '表格设置面板', d: '配置默认每页行数、文件名换行与默认隐藏列。', featureIds: ['settings.table.wrap-page-size', 'settings.table.hidden-columns'] },
      { x: 25.23, y: 14.11, t: '默认每页行数', d: '控制服务端单次取数行数，宽表建议 500 行以内。', featureIds: ['settings.table.wrap-page-size'] },
    ],
  },
  settingsCpk: {
    src: '/assets/22-settings-cpk.png', w: 2000, h: 1127, cap: '图 7-3 · 系统设置 · CPK 阈值',
    hs: [
      { x: 16.39, y: 15.35, t: '设置分组', d: '左侧按显示、表格、阈值、模板、SFTP 与连接分组。', featureIds: ['settings.navigation'] },
      { x: 59.39, y: 18.9, t: '当前设置面板', d: '展示当前分组的可配置项与说明。', featureIds: ['settings.cpk.thresholds'] },
      { x: 16.18, y: 35.31, t: '保存与恢复', d: '仅保存有改动的字段，恢复默认需再次保存。', featureIds: ['settings.common.dirty-save'] },
    ],
  },
  settingsTemplates: {
    src: '/assets/23-settings-templates.png', w: 2000, h: 1127, cap: '图 7-4 · 系统设置 · 导出模板（DEMO_* 合成预览）',
    hs: [
      { x: 16.39, y: 18.9, t: '设置分组', d: '左侧按显示、表格、阈值、模板、SFTP 与连接分组。', featureIds: ['settings.navigation'] },
      { x: 59.39, y: 58.21, t: '导出模板面板', d: '配置同步导出超时与各类导出文件名模板。', featureIds: ['settings.export.timeout', 'settings.export.templates'] },
      { x: 34.51, y: 42.24, t: '合成文件名预览', d: '预览仅使用 DEMO_* 模板，不展示真实料号。', featureIds: ['settings.export.templates'] },
    ],
  },
  settingsSftp: {
    src: '/assets/24-settings-sftp.png', w: 2000, h: 1127, cap: '图 7-5 · 系统设置 · SFTP 下载超时',
    hs: [
      { x: 16.39, y: 22.45, t: '设置分组', d: '左侧按显示、表格、阈值、模板、SFTP 与连接分组。', featureIds: ['settings.navigation'] },
      { x: 59.39, y: 18.9, t: '当前设置面板', d: '展示当前分组的可配置项与说明。', featureIds: ['settings.sftp.timeout'] },
      { x: 16.18, y: 35.31, t: '保存与恢复', d: '仅保存有改动的字段，恢复默认需再次保存。', featureIds: ['settings.common.dirty-save'] },
    ],
  },
  settingsConnection: {
    src: '/assets/25-settings-connection.png', w: 2000, h: 1127, cap: '图 7-6 · 系统设置 · 连接方式',
    hs: [
      { x: 16.39, y: 26, t: '设置分组', d: '左侧按显示、表格、阈值、模板、SFTP 与连接分组。', featureIds: ['settings.navigation'] },
      { x: 59.39, y: 18.9, t: '当前设置面板', d: '展示当前分组的可配置项与说明。', featureIds: ['settings.connection.readonly-jump'] },
      { x: 16.18, y: 35.31, t: '保存与恢复', d: '仅保存有改动的字段，恢复默认需再次保存。', featureIds: ['settings.common.dirty-save'] },
    ],
  },
  adminUsers: {
    src: '/assets/26-admin-users.png', w: 2000, h: 1127, cap: '图 8-1 · 系统管理 · 用户管理',
    hs: [
      { x: 56, y: 7.7, t: '用户统计', d: '汇总总用户、活跃、锁定与管理员数量。', featureIds: ['admin.users.kpis-columns'] },
      { x: 56, y: 24.98, t: '账号表', d: '展示 admin 与 demo_* 合成账号的角色和状态。', featureIds: ['admin.users.kpis-columns'] },
      { x: 95.95, y: 12.29, t: '新增账号', d: '打开新增用户表单并创建普通账号。', featureIds: ['admin.users.create-edit'] },
    ],
  },
  adminAudit: {
    src: '/assets/27-admin-audit.png', w: 2000, h: 1127, cap: '图 8-2 · 系统管理 · 操作审计（合成失败登录）',
    hs: [
      { x: 56, y: 9.72, t: '审计统计', d: '汇总近 7 天事件、失败登录、锁定与账号变更。', featureIds: ['admin.audit.stats-range'], since: '0.9.0' },
      { x: 56, y: 57.5, t: '审计记录', d: '显示时间、事件、操作者、目标账号、IP 与详情。', featureIds: ['admin.audit.events'] },
      { x: 56.15, y: 74.84, t: '合成审计目标', d: '失败登录目标仅使用 demo_* 账号。', featureIds: ['admin.audit.events'] },
      { x: 67.45, y: 31.9, t: '回环 IP', d: '隔离环境审计仅记录本机回环地址。', featureIds: ['admin.audit.events'] },
    ],
  },
  adminFiles: {
    src: '/assets/28-admin-files.png', w: 2000, h: 1127, cap: '图 8-3 · 系统管理 · 全部启用用户占用与格式统计',
    hs: [
      { x: 56, y: 30.39, t: '全部用户占用', d: '汇总全部启用用户的数据、作业产物与总占用。', featureIds: ['admin.files.user-initial', 'admin.files.all-user-usage'], since: '0.9.0' },
      { x: 56, y: 9.72, t: '占用统计带', d: '显示数据体积、作业产物体积、总占用与文件数。', featureIds: ['admin.files.usage'] },
      { x: 56, y: 13.58, t: '格式统计', d: '选择用户后可查看文件数与格式分布。', featureIds: ['admin.files.columns'] },
      { x: 56, y: 65, t: '跨用户只读文件', d: '管理员只读查看文件元数据，不提供下载或删除。', featureIds: ['admin.files.readonly'] },
    ],
  },
  night: {
    src: '/assets/29-night.png', w: 2000, h: 1127, cap: '图 9-1 · 仪表板 · 夜间模式（DEMO_FT_LOTD.csv）',
    hs: [
      { x: 84.78, y: 2.26, t: '主题切换', d: '一键切换浅色与夜间主题。', featureIds: ['global.topbar.theme'] },
      { x: 56, y: 19.95, t: '夜间总览带', d: '同一布局使用夜间语义色，Pass、Fail、Yield 与 UPH 保持可辨。', featureIds: ['dashboard.single.overview-strip', 'dashboard.single.overview.pass-fail'] },
      { x: 17.41, y: 88.94, t: '测试项总览', d: '夜间模式保留完整的参数统计、CPK 与失败口径。', featureIds: ['dashboard.single.test-overview', 'dashboard.single.test.columns'], since: '0.9.0' },
      { x: 94.3, y: 97.26, t: 'Total Fail / Only Fail', d: '夜间模式下 Total Fail 与 Only Fail 对照保持一致。', featureIds: ['dashboard.single.only-fail-top10', 'dashboard.single.test.col-fail'], since: '0.9.0' },
    ],
  },
}

/* ---------- 复刻种子数据（合成，红线见 check.mjs） ---------- */
export const FILES = [
  { id: 101, name: 'DEMO_FT_LOTA.csv', prod: 'DEMO_P1', stage: 'FT', fmt: 'CTA8290D', tag: 'LOT-A', size: '286.4 KB', rows: 100, cols: 271 },
  { id: 102, name: 'DEMO_FT_LOTB.csv', prod: 'DEMO_P1', stage: 'FT', fmt: 'CTA8290D', tag: 'LOT-B', size: '286.4 KB', rows: 100, cols: 271 },
  { id: 103, name: 'DEMO_FT_LOTC.csv', prod: 'DEMO_P1', stage: 'FT', fmt: 'CTA8290D', tag: 'LOT-C', size: '286.4 KB', rows: 100, cols: 271 },
  { id: 104, name: 'DEMO_FT_LOTD.csv', prod: 'DEMO_P1', stage: 'FT', fmt: 'CTA8290D', tag: 'LOT-D', size: '286.4 KB', rows: 100, cols: 271 },
  { id: 105, name: 'DEMO_CP_WAFER01.csv', prod: 'DEMO_P1', stage: 'CP', fmt: 'CTA8290D', tag: 'W01', size: '412.7 KB', rows: 317, cols: 198 },
]
export const BT_DATA = [
  { name: 'BATCH_FT_2026Q4_A（LOTA+LOTB）', phases: { FT: { files: [['DEMO_FT_LOTA.csv', 100, 91, 'CTA8290D', '2026-10-02'], ['DEMO_FT_LOTB.csv', 100, 89, 'CTA8290D', '2026-10-03']], rows: 200, pass: 180 }, QA1: { files: [['DEMO_FT_LOTA_QA1.csv', 40, 39, 'CTA8290D', '2026-10-04']], rows: 40, pass: 39 }, QA2: { files: [], rows: 0, pass: 0 } } },
  { name: 'BATCH_FT_2026Q4_B（LOTC+LOTD）', phases: { FT: { files: [['DEMO_FT_LOTC.csv', 100, 88, 'CTA8290D', '2026-10-08'], ['DEMO_FT_LOTD.csv', 100, 87, 'CTA8290D', '2026-10-09']], rows: 200, pass: 175 }, QA1: { files: [['DEMO_FT_LOTC_QA1.csv', 40, 40, 'CTA8290D', '2026-10-10']], rows: 40, pass: 40 }, QA2: { files: [['DEMO_FT_LOTD_QA2.csv', 40, 38, 'CTA8290D', '2026-10-11']], rows: 40, pass: 38 } } },
] as { name: string; phases: Record<string, { files: (string | number)[][]; rows: number; pass: number }> }[]
export const BA_BATCHES = [
  { name: 'BATCH_FT_2026Q4_A', open: true, files: [['DEMO_FT_LOTA.csv', '—', 100, 271, '286.4 KB'], ['DEMO_FT_LOTB.csv', 'SUB1', 100, 271, '286.4 KB']] },
  { name: 'BATCH_FT_2026Q4_B', open: false, files: [['DEMO_FT_LOTC.csv', '—', 100, 271, '286.4 KB'], ['DEMO_FT_LOTD.csv', 'SUB1', 100, 271, '286.4 KB']] },
] as { name: string; open: boolean; files: (string | number)[][] }[]
export const VD_COLS = [
  { key: 'serial', label: 'Serial', sticky: true, test: false, lo: 0, hi: 0 },
  { key: 'site', label: 'Site', sticky: true, test: false, lo: 0, hi: 0 },
  { key: 'bin', label: 'SW_Bin', sticky: false, test: true, lo: 1, hi: 1 },
  { key: 'rcont', label: 'RCONT_01', sticky: false, test: true, lo: 0, hi: 4 },
  { key: 'vref', label: 'VREF_TRIM', sticky: false, test: true, lo: 1.1, hi: 1.3 },
  { key: 'ibias', label: 'IBIAS_TRIM', sticky: false, test: true, lo: 9, hi: 12 },
  { key: 'osc', label: 'OSC_CAL', sticky: false, test: true, lo: 23, hi: 26 },
]
export function vdRows(fi: number) {
  const n = normalGen(mulberry32(777 + fi * 131))
  const rows: Record<string, number | string | boolean>[] = []
  for (let i = 1; i <= 12; i++) {
    const site = 'S' + (((i - 1) % 4) + 1)
    const rcont = 2.2 + 0.72 * n() + (site === 'S3' ? 0.5 : 0)
    const vref = 1.2 + 0.06 * n()
    const ibias = 10.5 + 0.8 * n()
    const osc = 24.5 + 0.8 * n()
    const fail = rcont < 0 || rcont > 4 || vref < 1.1 || vref > 1.3 || ibias < 9 || ibias > 12 || osc < 23 || osc > 26
    rows.push({ serial: i, site, bin: fail ? 4 : 1, rcont, vref, ibias, osc, fail })
  }
  return rows
}
export const EX_PARAMS = ['RCONT_01', 'VREF_TRIM', 'IBIAS_TRIM', 'OSC_CAL', 'DAC_GAIN', 'ADC_OFF', 'PLL_LOCK', 'IDDQ', 'VDD_CORE', 'TEMP_SENS', 'SHADOW_REG2', 'FREQ_MAX']
export const FC_FILES = ['DEMO_FT_LOTD.csv', 'DEMO_FT_LOTC.csv', 'DEMO_FT_LOTB.csv', 'DEMO_BENCH_REF.csv']
export const FC_BASE = [
  ['RCONT_01', 0, 4, 0, 4, 'ohm'],
  ['VREF_TRIM', 1.1, 1.3, 1.1, 1.32, 'V'],
  ['IBIAS_TRIM', 9, 12, 9.2, 12, 'uA'],
  ['OSC_CAL', 23, 26, 23, 25.4, 'MHz'],
  ['DAC_GAIN', 0.9, 1.1, 0.9, 1.1, 'x'],
  ['ADC_OFF', -2, 2, -2, 2, 'mV'],
] as (string | number)[][]
export const GG_FILES = ['DEMO_FT_LOTA.csv', 'DEMO_FT_LOTB.csv', 'DEMO_FT_LOTC.csv', 'DEMO_FT_LOTD.csv']
export const AU_EVENTS = ['登录成功', '登录失败', '账号锁定', '账号解锁', '自助修改密码', '管理员重置密码', '创建账号', '更新账号', '删除账号', '存储路径变更']
export const AU_SEED = [
  { t: '2026-11-12 10:44:32', ev: '登录成功', op: 'admin', tg: 'admin', ip: '127.0.0.1', d: '—' },
  { t: '2026-11-12 10:43:58', ev: '登录失败', op: '—', tg: 'demo_zhang', ip: '127.0.0.1', d: 'reason=bad_password，remaining_attempts=4' },
  { t: '2026-11-12 10:43:41', ev: '登录失败', op: '—', tg: 'demo_zhang', ip: '127.0.0.1', d: 'reason=bad_password，remaining_attempts=3' },
  { t: '2026-11-12 10:40:12', ev: '账号锁定', op: 'system', tg: 'demo_li', ip: '127.0.0.1', d: '连续失败达到上限' },
  { t: '2026-11-12 10:31:07', ev: '创建账号', op: 'admin', tg: 'demo_li', ip: '127.0.0.1', d: 'role=user' },
  { t: '2026-11-12 10:30:52', ev: '创建账号', op: 'admin', tg: 'demo_zhang', ip: '127.0.0.1', d: 'role=user' },
  { t: '2026-11-12 10:29:16', ev: '更新账号', op: 'admin', tg: 'user', ip: '127.0.0.1', d: 'display_name: 普通用户' },
  { t: '2026-11-11 18:02:44', ev: '存储路径变更', op: 'admin', tg: '—', ip: '127.0.0.1', d: 'data: D:/old → ~/LQ-DataPrase/data（重启后迁移）' },
  { t: '2026-11-11 17:55:03', ev: '管理员重置密码', op: 'admin', tg: 'user', ip: '127.0.0.1', d: '—' },
  { t: '2026-11-11 09:12:40', ev: '登录成功', op: 'user', tg: 'user', ip: '127.0.0.1', d: '—' },
  { t: '2026-11-10 15:26:19', ev: '自助修改密码', op: 'demo_zhang', tg: 'demo_zhang', ip: '127.0.0.1', d: '—' },
  { t: '2026-11-10 08:00:02', ev: '登录成功', op: 'admin', tg: 'admin', ip: '127.0.0.1', d: '—' },
]
export const UM_SEED = [
  { u: 'admin', disp: '管理员', role: 'administrator', active: true, locked: false, cr: '2026-11-12 10:07', last: '2026-11-12 10:44', self: true },
  { u: 'user', disp: '普通用户', role: 'user', active: true, locked: false, cr: '2026-11-12 10:07', last: '2026-11-11 09:12', self: false },
  { u: 'demo_zhang', disp: '张三', role: 'user', active: true, locked: false, cr: '2026-11-12 10:30', last: '2026-11-10 15:26', self: false },
  { u: 'demo_li', disp: '李四', role: 'user', active: false, locked: true, cr: '2026-11-12 10:31', last: '—', self: false },
]
export const SF_NODES: Record<string, { dirs?: string[]; files?: string[][] }> = {
  home: { dirs: ['datalogs', 'logs'] },
  'home/logs': { files: [['tester_02.log', '44.1 KB', 'log']] },
  'home/datalogs': { dirs: ['2026Q4'] },
  'home/datalogs/2026Q4': { dirs: ['LOTA', 'LOTB', 'LOTC'] },
  'home/datalogs/2026Q4/LOTA': { files: [['DEMO_FT_LOTA.csv', '286.4 KB', 'csv'], ['Sum_LOTA.csv', '12.0 KB', 'csv']] },
  'home/datalogs/2026Q4/LOTB': { files: [['DEMO_FT_LOTB.csv', '286.4 KB', 'csv']] },
  'home/datalogs/2026Q4/LOTC': { files: [['DEMO_FT_LOTC.csv', '286.4 KB', 'csv'], ['Sum_LOTC.csv', '12.0 KB', 'csv'], ['tester_01.log', '44.1 KB', 'log']] },
}
export const SF_CORPUS = [
  { path: 'home/datalogs/2026Q4/LOTC/DEMO_FT_LOTC.csv', sum: false, log: false, lines: ['Part_No,Site,SW_Bin,RCONT_01,SHADOW_REG2,VREF_TRIM', '1,S1,1,2.1966,ShadowReg2=0x3F,1.204', '2,S3,4,4.1022,ShadowReg2=0x41,1.291'] },
  { path: 'home/datalogs/2026Q4/LOTC/tester_01.log', sum: false, log: true, lines: ['[12:01:22] ShadowReg2 write ok addr=0x3F', '[12:02:01] ShadowReg2 readback mismatch retry=1'] },
  { path: 'home/datalogs/2026Q4/LOTA/DEMO_FT_LOTA.csv', sum: false, log: false, lines: ['Part_No,Site,SW_Bin,RCONT_01,SHADOW_REG2', '1,S1,1,2.0114,ShadowReg2=0x3E', '2,S2,1,2.2210,ShadowReg2=0x3F'] },
  { path: 'home/datalogs/2026Q4/LOTC/Sum_LOTC.csv', sum: true, log: false, lines: ['Summary,Yield,87.00', 'ShadowReg2,mean,0x3F'] },
  { path: 'home/logs/tester_02.log', sum: false, log: true, lines: ['[09:14] ShadowReg2 calibration drift +2LSB'] },
  { path: 'home/datalogs/2026Q4/LOTB/DEMO_FT_LOTB.csv', sum: false, log: false, lines: ['Part_No,Site,SW_Bin,VREF_TRIM,IBIAS_TRIM', '1,S1,1,1.2011,10.42'] },
]
export const CORR_P = ['RCONT', 'VREF', 'IBIAS', 'OSC', 'DAC', 'ADC', 'PLL', 'IDDQ']
export const CORR_M = (() => {
  const rng = mulberry32(88)
  const m: number[][] = Array.from({ length: 8 }, (_, i) => Array.from({ length: 8 }, (_, j) => (i === j ? 1 : 0)))
  const set = (i: number, j: number, v: number) => { m[i][j] = v; m[j][i] = v }
  set(0, 7, 0.86); set(1, 2, 0.78); set(3, 4, -0.62); set(5, 6, 0.41); set(0, 1, 0.22); set(2, 7, 0.35); set(4, 5, -0.18); set(6, 7, 0.12)
  for (let a = 0; a < 8; a++) for (let b = a + 1; b < 8; b++) if (!m[a][b]) set(a, b, Math.round((rng() - 0.5) * 40) / 100)
  return m
})()
export const WF_DIES = (() => {
  const rng = mulberry32(42)
  const dies: { x: number; y: number; r: number; site: number; bin: number; val: number; fail: boolean }[] = []
  for (let y = 24; y <= 296; y += 14) for (let x = 24; x <= 296; x += 14) {
    const dx = x - 160, dy = y - 160, d = Math.sqrt(dx * dx + dy * dy)
    if (d > 138) continue
    const r = d / 138
    const fail = rng() < 0.02 + 0.38 * Math.pow(r, 3)
    dies.push({ x, y, r, site: 1 + ((dx > 0 ? 1 : 0) + (dy > 0 ? 2 : 0)), bin: fail ? 2 + ((x + y) % 3) : 1, val: 2.2 + 0.9 * r + (rng() - 0.5) * 0.5, fail })
  }
  return dies
})()
export const WT_DEFAULT = `double VREF_TRIM[16] = {1.1909,1.1925,1.1948,1.1972,1.1995,1.2018,1.2040,1.2061,1.2080,1.2097,1.2110,1.2120,1.2126,1.2128,1.2127,1.2124};
double VREF_TRIM[16] = {1.1880,1.1901,1.1926,1.1952,1.1977,1.2001,1.2024,1.2046,1.2066,1.2084,1.2099,1.2110,1.2118,1.2122,1.2123,1.2121};
double IBIAS_TRIM[16] = {10.3045,10.3320,10.3610,10.3915,10.4230,10.4555,10.4890,10.5230,10.5575,10.5920,10.6265,10.6605,10.6940,10.7260,10.7560,10.7242};
double OSC_CAL[16] = {24.02,24.05,24.09,24.14,24.20,24.27,24.35,24.44,24.54,24.65,24.77,24.90,25.04,25.19,25.35,25.52};`
export const SERVER_URL = 'https://125.69.67.169:18124'