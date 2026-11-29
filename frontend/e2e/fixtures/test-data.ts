import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

/** 项目根目录（frontend 的上一级） */
export const PROJECT_ROOT = path.resolve(__dirname, '..', '..', '..')

/**
 * 路径全部经 helpers/slot：有 slot 清单（编排器写的 slot.json）时用 slot 自己的目录，
 * 否则 auth/config/downloads 逐字等于本文件历史上的写法，而 **DATA_DIR = `<仓库根>/test/e2e-data`**
 * —— 串行跑的库、media、临时区都落在那儿，不再写仓库根 `media/`（导出名不变，调用方零改动）。
 *
 * E2E_SYSTEM_CONFIG_FILE 的内容仍是「data_dir 钉在项目根」，但它在 e2e_slot 档下完全惰性
 * （该档不调 apply_system_config）：留着是因为 /api/v1/system/paths/ 的 `configured` 读它，
 * 且万一有进程按 development 档解析，`target == original` 也不会触发那次存储目录重定向。
 * 那条重定向一旦指向别处就是 move 语义（搬走并删源），见
 * docs/superpowers/specs/2026-10-14-e2e-slot-pool-parallel-design.md §4.1。
 */
export {
  SYSTEM_CONFIG_FILE as E2E_SYSTEM_CONFIG_FILE,
  AUTH_DIR,
  ADMIN_STATE,
  USER_STATE,
  DOWNLOAD_DIR,
  DATA_DIR,
} from '../helpers/slot'

/** 样例数据根目录 */
export const SAMPLE_DATA_DIR = path.join(PROJECT_ROOT, 'Data', 'SampleData')

/**
 * 种子账号（来自 apps/accounts/management/commands/seed_users.py）。
 * 只有这两个：第三种角色 viewer 已由迁移 0012 归并掉（普通行归并进 user，
 * superuser 那种行归并进 administrator），choices 由 0013 删除，
 * 所以这里的键就是 `Role` 的全部取值 —— 加一个账号就得同时加种子命令里的条目。
 */
export const ACCOUNTS = {
  admin: { username: 'admin', password: 'admin123', role: 'administrator', displayName: '管理员' },
  user: { username: 'user', password: 'user123', role: 'user', displayName: '普通用户' },
} as const

export type Role = keyof typeof ACCOUNTS

/**
 * 预植入数据集的元信息（由 seed_test_data --clear 在 globalSetup 中执行）。
 * 测试用例直接用这些文件名定位列表中已存在的卡片，无需 UI 上传。
 */

/** 已预植入的文件总数 */
export const SEEDED_FILE_COUNT = 11

/** 预植入文件列表（按文件名识别） */
export const SEEDED_FILES = {
  // CTA8290D (FT)
  CTA8290D_FT: 'BPD60320_C01F40#AAA12603030006_FT1-FT1-1_R2603030042_20260305_204439.csv',
  // CTA8280F (FT) — 10000 行，适合分析抽样
  CTA8280F_FT: 'DA35_BPC50338_CL08D4.01#AEA3_414A07_2604140567_FT_20260420_164504.csv',
  // ETS88 (FT)
  ETS88_FT: 'BPD93204_FT1_ETS163550_12252024.csv',
  // STS8200 (CP) — 有 Wafer 坐标，唯一适合 Wafer Map 的文件
  STS8200_CP: 'BN281R3CYCAA_2604160006_TTTA803100.03_06_CP1_20260418161733.csv',
  // Buyoff — 同产品 3 个测试阶段
  BUYOFF_FT: 'BPD60320_FT.csv',
  BUYOFF_QA1: 'BPD60320_QA1.csv',
  BUYOFF_QA2: 'BPD60320_QA2.csv',
  // Gage — 4 个 Site
  GAGE_S1: 'gage_m_S1.csv',
  GAGE_S2: 'gage_m_S2.csv',
  GAGE_S3: 'gage_m_S3.csv',
  GAGE_S4: 'gage_m_S4.csv',
} as const

/**
 * 单 SITE 测试 fixture。
 *
 * - SINGLE_SITE_QA2: BPD60320_QA2.csv — Site_No 列里只出现 4 一个值
 *   （同一台机在 QA2 阶段只跑了 Site 4）。用于验证 §2 HistogramChart
 *   单站点时图例文本为「Site4」而非「数据分布」。
 * - SINGLE_SITE_S1: gage_m_S1.csv — 经典 Gage 数据，Site_No = 1。
 */
export const SINGLE_SITE_FILES = {
  SITE_4: SEEDED_FILES.BUYOFF_QA2,
  SITE_1: SEEDED_FILES.GAGE_S1,
} as const

/** 按测试场景推荐使用的文件 */
export const RECOMMENDED = {
  /** 分析页默认选择（CTA8280F 参数最多，适合抽样 5 个参数） */
  analysis: SEEDED_FILES.CTA8280F_FT,
  /** 分析页多文件趋势用（同产品 CTF8290D） */
  analysisMulti: [SEEDED_FILES.BUYOFF_FT, SEEDED_FILES.BUYOFF_QA1],
  /** Wafer Map 必需 CP 数据 */
  waferMap: SEEDED_FILES.STS8200_CP,
  /** Buyoff 用（同产品 3 阶段） */
  buyoff: [SEEDED_FILES.BUYOFF_FT, SEEDED_FILES.BUYOFF_QA1, SEEDED_FILES.BUYOFF_QA2],
  /** Gage 用（4 Site） */
  gage: [SEEDED_FILES.GAGE_S1, SEEDED_FILES.GAGE_S2, SEEDED_FILES.GAGE_S3, SEEDED_FILES.GAGE_S4],
} as const

/**
 * 原始磁盘文件路径（仅用于唯一命名上传测试的副本来源，不再用于批量上传）。
 * seed_test_data 已预先将 SampleData 所有 CSV 复制到 media/data/<username>/single/
 * 并注册为 DataFile（Storage Layout v2，2026-08-21 起不再使用 media/uploads/）。
 */
export const PRIMARY_SAMPLE_FILE = path.join(
  SAMPLE_DATA_DIR,
  'CTA8290D',
  'BPD60320_C01F40#AAA12603030006_FT1-FT1-1_R2603030042_20260305_204439.csv',
)

/** 图表测试抽样的参数个数（可用 PARAM_SAMPLE_COUNT 覆盖，默认 5） */
export const PARAM_SAMPLE_COUNT = Number(process.env.PARAM_SAMPLE_COUNT || 5)

/** 应用全部路由（用于冒烟） */
export const ROUTES = [
  { path: '/dashboard', title: '仪表板', menu: '仪表板' },
  { path: '/data', title: '数据管理', menu: '数据管理' },
  { path: '/analysis', title: '数据分析', menu: '数据分析' },
  { path: '/spc', title: 'SPC 分析', menu: 'SPC 分析' },
  { path: '/sftp', title: 'SFTP 浏览器', menu: 'SFTP 浏览器' },
  { path: '/weight', title: '权重画图', menu: '权重画图' },
  { path: '/settings', title: '系统设置', menu: '系统设置' },
] as const
