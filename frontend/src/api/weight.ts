import api from './index'
import { getExportTimeoutMs } from '../utils/exportTimeout'
import type { WeightWorkspaceDocDto } from '../pages/weight/weightWorkspaceTypes'

export interface WorkspaceSourceInput {
  id: string
  name: string
  group: 1 | 2
  file: File
}

export function buildWorkspaceForm(
  sources: WorkspaceSourceInput[],
  extra: Record<string, unknown> = {},
): FormData {
  const form = new FormData()
  const payload = {
    sources: sources.map((s) => ({ id: s.id, filename: s.name, group: s.group })),
    options: { exclude_outliers: false },
    ...extra,
  }
  form.append('payload', JSON.stringify(payload))
  for (const s of sources) form.append('files', s.file, s.name)
  return form
}

async function postBlob(url: string, form: FormData) {
  const timeout = await getExportTimeoutMs()
  return api.post(url, form, { responseType: 'blob', silent: true, timeout })
}

export const weightApi = {
  workspaceParse(form: FormData) {
    return api.post<WeightWorkspaceDocDto>('/weight/workspace/parse/', form)
  },
  exportXlsx(form: FormData) {
    return postBlob('/weight/workspace/export/xlsx/', form)
  },
  exportTrimTable(form: FormData) {
    return postBlob('/weight/workspace/export/trimtable/', form)
  },
  exportCsv(form: FormData) {
    return postBlob('/weight/workspace/export/csv/', form)
  },
  exportReport(form: FormData) {
    return postBlob('/weight/workspace/export/report/', form)
  },
}
