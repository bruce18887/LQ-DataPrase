import type { Feat } from './types'
import { dashBatch, dashSingle } from './dashboard'
import { batchData, buyoff, compare, exportTool, fileList, gage, viewData } from './data'
import { analysisSingle, corr, multifile, site3d, spc, wafer } from './analysis'
import { personal } from './personal'
import { sftpBrowse, sftpSearch, weight } from './sftp-weight'
import { about, account, admin, adminFiles, connect, login, settings, topbar } from './settings-admin'

export const FEATURE_GROUP_LABELS: Record<string, string> = {
  dashSingle: '单文件仪表板',
  dashBatch: '批次良率',
  fileList: '文件列表',
  batchData: '组合管理',
  viewData: '查看数据',
  exportTool: '导出工具',
  compare: '文件对比',
  gage: 'Gage Summary',
  buyoff: 'Buyoff Form',
  sftpBrowse: 'SFTP 浏览与下载',
  weight: '权重画图',
  analysisSingle: '单文件分析',
  wafer: '晶圆图',
  site3d: '3D Site 柱阵',
  multifile: '多文件分析',
  corr: '相关性对比',
  spc: 'SPC 分析',
  admin: '用户管理与操作审计',
  adminFiles: '跨用户只读文件',
  sftpSearch: 'SFTP 高级搜索',
  account: '个人资料与自助改密',
  connect: '首次连接',
  settings: '系统设置',
  login: '登录',
  topbar: '顶栏全局入口',
  about: '关于对话框',
  personal: '个人中心',
}

export const FEATURES: Record<string, Feat[]> = {
  dashSingle,
  dashBatch,
  fileList,
  batchData,
  viewData,
  exportTool,
  compare,
  gage,
  buyoff,
  sftpBrowse,
  weight,
  analysisSingle,
  wafer,
  site3d,
  multifile,
  corr,
  spc,
  admin,
  adminFiles,
  sftpSearch,
  account,
  connect,
  settings,
  login,
  topbar,
  about,
  personal,
}
