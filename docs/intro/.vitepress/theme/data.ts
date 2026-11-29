/* 介绍书内容数据：文案/热点/种子集中在此，markdown 只写散文，组件只写交互。
   维护时改这里 + 对应 md，不碰组件逻辑。口径事实源见 spec §5。 */
import { mulberry32, normalGen } from './useUi'

export interface Hotspot { x: number; y: number; t: string; d: string }
export interface Shot { src: string; w: number; h: number; cap: string; hs: Hotspot[] }
export const SHOTS: Record<string, Shot> = {
  dash: {
    src: '/assets/02-dashboard.png', w: 2000, h: 1127, cap: '图 3-1 · 仪表板 · 单文件分析（DEMO_FT_LOTD.csv）',
    hs: [
      { x: 28, y: 19, t: '文件选择器', d: '切换任意已上传文件，整页即时重算；右侧显示本次更新时间。' },
      { x: 50, y: 25, t: 'KPI 总览带', d: '总记录 100 / Pass 87 / Fail 13 / Yield 87.00% / UPH 2,039.8 / 测试时长 2.9min，一眼读完这批的基本面。' },
      { x: 28, y: 31.5, t: '告警带', d: '自动汇总「3 项告警 · 1 项需关注」：良率低于目标、CPK 不足、Site 间差异等；展开明细可逐条定位。' },
      { x: 37, y: 52, t: 'Bin 构成', d: 'Pareto 降序排列，色即语义：Pass bin 绿、Fail bin 红。示例中 Bin1 占 87%，其余三个失效 bin 各占 4–5%。' },
      { x: 77, y: 52, t: 'Site 良率', d: '柱状 + 折线双表达；右上角直接标出最高 Site1·96%、最低 Site3·76% 与差值 20%，不用自己比。' },
      { x: 40, y: 88, t: 'Bin × Site 交叉表', d: '表格 / 热力图两种页签：精确读数与一眼定位问题 Site 各取所需。' },
    ],
  },
  analysis: {
    src: '/assets/07-analysis.png', w: 2000, h: 1127, cap: '图 5-1 · 单文件分析 · RCONT_01（CPK 0.7945，D 级）',
    hs: [
      { x: 21, y: 10.2, t: '五个分析 tab', d: '单文件分析 / 晶圆图 / 多文件分析 / 相关性对比 / SPC；07-analysis.png 是旧版四页签截图，当前版本已新增 SPC，3D 仍是单文件图表坞视角。各页签独立保存文件与分析上下文，筛选互不串改。' },
      { x: 77.5, y: 16.3, t: '参数选择器', d: '搜索或 ↑↓ 切换参数；「上一个 / 下一个」按钮顺序巡检全部测试项。' },
      { x: 75, y: 20.7, t: '图表坞开关', d: '直方图 / 序列分布 / QQ 图 / 箱线图 / 3D 柱状图可同屏共存；拖 ⠿ 手柄拼格、改宽改高，双击复原。' },
      { x: 25.5, y: 26.7, t: '异常值处理', d: '裁剪范围（IQR）或不处理；敏感度严格 1.5×IQR / 宽松 3.0×IQR。右侧五个过滤：忽略无 Limit / 无测试值 / 仅 Bin1 / 仅 Fail / 仅低 CPK。' },
      { x: 60, y: 32, t: '统计带', d: 'N 100 · Mean 2.1966 · STD 0.7567 · CPK 0.7945（D 级 不足）· 3σ / 6σ 区间，随裁剪口径即时重算。' },
      { x: 28, y: 38.5, t: '范围类型', d: 'RDL（文件 RowDataLimit）/ DR / CL（自定义上下限）/ S3 / S4 / S6；叠层 Limit / 3σ / 4σ / 6σ / KDE / 正态自由组合。' },
      { x: 30, y: 63, t: '范围对比表', d: 'RowDataLimit / Data Range / CustomLimit / 3σ / 4σ / 6σ 六种范围的 Low / High / Gap 对照，判断限值宽窄一眼可见。' },
      { x: 71.5, y: 52, t: '直方图 + 框选', d: '按 Site 着色柱 + All Site 背景柱 + KDE + LSL/USL 红虚线；按住左键拖框选子集，右键「新建子集直方图 / 排除选中数据 / 清除选择」。' },
    ],
  },
  wafer: {
    src: '/assets/09-wafer.png', w: 2000, h: 1127, cap: '图 5-2 · 晶圆图 · DEMO_CP_WAFER01.csv（边缘环失效集中）',
    hs: [
      { x: 23, y: 22.8, t: '着色模式', d: '判定结果 / Site / Bin / 参数值四种着色：看失效、看机台差异、看 bin 分布、看数值梯度。' },
      { x: 38.5, y: 22.8, t: '边界圆 + Notch', d: '叠加晶圆轮廓与 notch 方位，失效图案可以和物理片对上方向。' },
      { x: 47.5, y: 22.8, t: '分区模式', d: '中心 / 中间 / 边缘三环分区，配合左侧分区良率表做环带下钻。' },
      { x: 27.5, y: 35, t: '分区良率表', d: '示例：中心区 100.0%、中间区 91.1%、边缘区 72.4%——边缘环明显偏低。' },
      { x: 67, y: 55, t: 'Wafer Map', d: '一格一 die，绿 Pass 红 Fail；示例 317 die / 263 Pass / 54 Fail / 良率 83.0%。工具栏提供下载与缩放复原。' },
      { x: 60, y: 92.5, t: '径向梯度洞察', d: '自动结论：「三环带良率 72.4% ~ 100.0%，极差 27.6 个百分点 → 存在径向梯度，可按环带下钻」。' },
    ],
  },
  site3d: { src: '/assets/08-site3d.png', w: 2000, h: 1127, cap: '图 5-3 · 3D Site 对比 · Site × bin 柱阵', hs: [] },
  multifile: { src: '/assets/10-multifile.png', w: 2000, h: 1127, cap: '图 5-4 · 多文件分析 · 四批叠加（直方图 + 箱线图）', hs: [] },
  corr: { src: '/assets/11-correlation.png', w: 2000, h: 1127, cap: '图 5-5 · 相关性对比 · 参数矩阵', hs: [] },
  spc: { src: '/assets/30-spc.png', w: 2000, h: 1127, cap: '图 5-6 · SPC · Cp/Cpk 趋势与 I-MR', hs: [] },
  weight: {
    src: '/assets/14-weight.png', w: 2560, h: 1202, cap: '图 7-1 · 权重画图 · weight_demo.txt（6 测试项 · 24 系列 · Code 0–15）',
    hs: [
      { x: 20, y: 10.5, t: '权重文件', d: '本地 .csv / .txt / .h / .c 声明式格式，≤200 万字符；「仅本页使用，不写入数据库」——看完即走，不污染数据管理。' },
      { x: 27, y: 20, t: '测试项 chips', d: '示例 6 项全选（VREF_TRIM / IBIAS_TRIM / OSC_CAL / DAC_GAIN / ADC_OFF / PLL_LOCK），可全选 / 清空。' },
      { x: 22, y: 24, t: '组内曲线线型', d: '按系列序号指定实线 / 虚线 / 点线；均值线为灰色细虚线；同名声明自动编号。' },
      { x: 86, y: 11.3, t: '显示均值 / 图例', d: '开关只关图表显示；明细表与导出的 xlsx 仍含全部曲线，口径不丢。' },
      { x: 95.3, y: 11.3, t: '导出 Excel', d: '全部曲线 + 均值导出 xlsx，供离线归档与二次计算。' },
      { x: 19, y: 30.2, t: '图表 / 数值明细双页签', d: '逐 Code 数值表与图对照读；每测试项一张独立缩放曲线。' },
    ],
  },
  night: {
    src: '/assets/18-night.png', w: 2560, h: 1202, cap: '图 8-1 · 夜间模式 · 仪表板',
    hs: [
      { x: 84.8, y: 2.9, t: '主题切换按钮', d: '顶栏一键切换；选择跟随账号保存，下次启动仍是你的主题。' },
      { x: 50, y: 23.5, t: '夜间 KPI 带', d: '同一布局换夜间调色板：深色底 + 琥珀强调，Pass/Fail 语义色保持可辨。' },
      { x: 77, y: 48, t: '夜间图表', d: 'ECharts 主题与 CSS 变量同源同步，柱色 / 网格 / 文字对比度均按夜间重新调校。' },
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