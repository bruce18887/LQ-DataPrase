import { useEChartsTheme } from '../../../utils/echarts-theme'
import { downloadBlob, extractFilenameFromContentDisposition } from '../../../utils/download'
import { buildWorkspaceForm, weightApi } from '../../../api/weight'
import { useWeightStore } from '../../../stores/weight'
import {
  MAX_TEXT_BYTES, MAX_XLSX_BYTES, describeExportError, describeWeightError,
  extractErrorPayload,
} from './weightErrorText'
import { buildReportHtml, REPORT_TOOL_VERSION } from '../reportBuilder'
import { renderReportSvgs } from '../reportSsr'

export function useWeightWorkspace() {
  const store = useWeightStore()
  const { colors } = useEChartsTheme()
  let timer: ReturnType<typeof setTimeout> | null = null

  function baseExtras() {
    return { options: { exclude_outliers: store.excludeOutliers } }
  }

  async function reparseNow() {
    if (!store.sources.length) { store.clear(); return }
    store.busy = true
    store.errorText = ''
    try {
      const form = buildWorkspaceForm(store.sources, baseExtras())
      const r = await weightApi.workspaceParse(form)
      store.setDoc(r.data)
    } catch (e) {
      store.errorText = describeWeightError(e)
    } finally {
      store.busy = false
    }
  }

  function scheduleReparse() {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => { timer = null; void reparseNow() }, 300)
  }

  function filterOversize(files: File[]): { ok: File[]; note: string } {
    const ok: File[] = []
    const notes: string[] = []
    for (const f of files) {
      const limit = f.name.toLowerCase().endsWith('.xlsx') ? MAX_XLSX_BYTES : MAX_TEXT_BYTES
      if (f.size > limit) {
        notes.push(`${f.name} 超出大小上限（${Math.round(limit / 1024 / 1024)}MB）`)
        continue
      }
      ok.push(f)
    }
    return { ok, note: notes.join('；') }
  }

  async function addFiles(files: File[]) {
    const { ok: accepted, note } = filterOversize(files)
    if (!accepted.length) { if (note) store.errorText = note; return }
    store.addSources(accepted)
    await reparseNow()
    // 混合拖入时 reparseNow 会清 errorText：解析没有新错误则保留超限提示（评审补丁）
    if (note && !store.errorText) store.errorText = note
  }

  async function removeSource(id: string) {
    store.removeSource(id)
    if (store.sources.length) await reparseNow()
  }

  function setSourceGroup(id: string, group: 1 | 2) {
    store.setSourceGroup(id, group)
    scheduleReparse()
  }

  async function toggleOutliers() {
    store.excludeOutliers = !store.excludeOutliers
    await reparseNow()
  }

  async function saveBlob(r: any, fallback: string) {
    const name = extractFilenameFromContentDisposition(r.headers?.['content-disposition']) ?? fallback
    downloadBlob(r.data as Blob, name)
  }

  async function exportXlsx() {
    if (!store.doc) return
    store.busy = true
    try {
      const form = buildWorkspaceForm(store.sources, {
        ...baseExtras(),
        group_names: store.groupNames,
        visible_items: store.visible,
        visible_batches: store.visibleBatches,
        show_mean: store.showMean,
        palette: colors.value.seriesColors,
        mean_color: colors.value.textColor,
      })
      await saveBlob(await weightApi.exportXlsx(form), 'weight-plot.xlsx')
    } catch (e) {
      store.errorText = await describeExportError(e)
    } finally {
      store.busy = false
    }
  }

  async function exportTrimTable(
    allowMissing = false, scope: 'all' | 1 | 2 = 'all',
  ): Promise<'ok' | 'missing' | 'error'> {
    store.busy = true
    try {
      const form = buildWorkspaceForm(store.sources, {
        ...baseExtras(), group_names: store.groupNames, scope, allow_missing: allowMissing,
      })
      await saveBlob(await weightApi.exportTrimTable(form), 'trim-table.txt')
      return 'ok'
    } catch (e) {
      const payload = await extractErrorPayload(e)
      if (payload?.code === 'weight_missing_values' && !allowMissing) return 'missing'
      store.errorText = await describeExportError(e)
      return 'error'
    } finally {
      store.busy = false
    }
  }

  async function exportCsv(kind: 'compare' | 'datalog_weight') {
    if (!store.doc) return
    store.busy = true
    try {
      const form = buildWorkspaceForm(store.sources, { ...baseExtras(), group_names: store.groupNames, kind })
      await saveBlob(await weightApi.exportCsv(form), `${kind}.csv`)
    } catch (e) {
      store.errorText = await describeExportError(e)
    } finally {
      store.busy = false
    }
  }

  async function exportReport(title: string): Promise<boolean> {
    if (!store.doc) return false
    store.busy = true
    try {
      const svgs = renderReportSvgs(store.doc, store.visible, store.groupNames, {
        colors: colors.value.seriesColors,
        meanColor: colors.value.textColor,
        textColor: colors.value.textColor,
        axisLineColor: colors.value.axisLineColor,
        splitLineColor: colors.value.splitLineColor,
        labelColor: colors.value.titleColor,
      })
      const html = buildReportHtml({
        title,
        doc: store.doc,
        groupNames: store.groupNames,
        visibleItems: store.visible,
        svgs,
        generatedAt: new Date().toISOString(),
        toolVersion: REPORT_TOOL_VERSION,
      })
      const form = buildWorkspaceForm(store.sources, { ...baseExtras(), title })
      form.append('report', new Blob([html], { type: 'text/html' }), 'report.html')
      await saveBlob(await weightApi.exportReport(form), 'weight-report.html')
      return true
    } catch (e) {
      store.errorText = await describeExportError(e)
      return false
    } finally {
      store.busy = false
    }
  }

  return {
    store, reparseNow, scheduleReparse, addFiles, removeSource, setSourceGroup,
    toggleOutliers, exportXlsx, exportTrimTable, exportCsv, exportReport,
  }
}
