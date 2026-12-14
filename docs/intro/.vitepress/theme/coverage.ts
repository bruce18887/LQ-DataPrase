import { FEATURES } from './features'

export const COVERAGE: Record<string, string[]> = {
  'guide/01-overview': ['topbar', 'about'],
  'guide/02-quickstart': ['login', 'connect'],
  'guide/03-dashboard': ['dashSingle', 'dashBatch'],
  'guide/04-data': ['fileList', 'batchData', 'viewData', 'exportTool', 'compare', 'gage', 'buyoff'],
  'guide/05-analysis': ['analysisSingle', 'wafer', 'site3d', 'multifile', 'corr', 'spc'],
  'guide/06-sftp': ['sftpBrowse', 'sftpSearch'],
  'guide/07-weight': ['weight'],
  'guide/08-settings': ['settings'],
  'guide/09-admin': ['account', 'admin', 'adminFiles'],
  'guide/14-personal': ['personal'],
}

export function releasedFeatureIds(path: string): string[] {
  return (COVERAGE[path] || [])
    .flatMap((key) => FEATURES[key] || [])
    .filter((feature) => feature.dev !== true)
    .map((feature) => feature.id)
}

export function allFeatureIds(): string[] {
  return Object.values(FEATURES).flat().map((feature) => feature.id)
}
