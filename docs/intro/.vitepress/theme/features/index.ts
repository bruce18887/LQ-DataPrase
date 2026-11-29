import type { Feat } from './types'
import { dashBatch, dashSingle } from './dashboard'
import { batchData, buyoff, compare, exportTool, fileList, gage, viewData } from './data'
import { analysisSingle, corr, multifile, site3d, spc, wafer } from './analysis'
import { sftpBrowse, sftpSearch, weight } from './sftp-weight'
import { about, account, admin, adminFiles, connect, login, settings, topbar } from './settings-admin'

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
}
