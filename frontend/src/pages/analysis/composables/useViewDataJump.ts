/**
 * 分析页右键「查看数据」的接线层（spec 2026-11-28 §6.2）。
 *
 * 两条来源：
 *  - 序列图矩形选区（`kind: 'serials'`）：序列号已知，直接取第一颗，不发请求；
 *  - 直方图值域选区（`kind: 'value_range'`）：复用子集面板同一份请求体
 *    （`buildSubsetRequest`：当前排除规则与筛选口径全带上）调 `/analysis/histogram/`
 *    并带 `selection`，**优先**读响应顶层的 `selection_chips`（+ `selection_site_col`：
 *    点级身份，见 `apps/analysis/services/data_services/subset_selection.py`）；
 *    chips 缺失/无效时回退 `selection_serials`（旧响应 / 无 Site 列文件）。
 *
 * 无法定位到芯片（值域内无序列列、固化成 serials 超上限、400 empty_selection /
 * empty_exclusions / invalid_selection）一律以 null 表达，由调用方给出提示后
 * **不跳转**——不能拿一个半截深链把用户带到一个定位不到列的页面。
 */
import { useRouter, type RouteLocationRaw } from 'vue-router'
import { ElMessage } from 'element-plus'
import api from '../../../api'
import { useSingleTabStore } from '../../../stores/analysisTabs'
import { buildSubsetRequest, type ChartSelection } from './selectionGeometry'
import { buildViewDataLocation, firstChip, firstSerial } from './viewDataJumpGeometry'

export interface ViewDataJumpCtx {
  fileId: number
  param: string
  selection: ChartSelection
  /** 与主图同口径的 histogram 请求体（含 exclusions；见 `buildSubsetRequest`） */
  requestBody: Record<string, unknown>
}

/** 选区 → `/data` 深链；定位不到芯片时返回 null（不跳转、不抛错）。 */
export async function jumpFromSelection(ctx: ViewDataJumpCtx): Promise<RouteLocationRaw | null> {
  if (ctx.selection.kind === 'serials') {
    const serial = firstSerial(ctx.selection.serials)
    return serial === null ? null : buildViewDataLocation({
      fileId: ctx.fileId,
      param: ctx.param,
      serial,
      serialCol: ctx.selection.serial_col,
    })
  }
  if (ctx.selection.kind === 'chips') {
    const chip = firstChip(ctx.selection.chips)
    return chip === null ? null : buildViewDataLocation({
      fileId: ctx.fileId,
      param: ctx.param,
      serial: chip.serial,
      serialCol: ctx.selection.serial_col,
      site: chip.site,
      siteCol: ctx.selection.site_col,
    })
  }
  try {
    // 请求体里 selection 已由 buildSubsetRequest 写入；这里再显式覆盖一次，
    // 保证调用方传的是「当前选区」而不是某份过期快照（契约以本函数入参为准）。
    // include_kde 恒 false：这次调用只读顶层 chips/serials，KDE 曲线是纯开销。
    const resp = await api.post('/analysis/histogram/', {
      ...ctx.requestBody,
      params: [ctx.param],
      selection: ctx.selection,
      include_kde: false,
    }, { silent: true })
    // ① chips（点级）：同 serial 跨 Site 时必须带 site 落到**那一颗**芯片的行上；
    //    空数组 / 非数组 / 全部不可定位（NaN 等）一律视为无 chips，走下面的兼容回退。
    const chips = resp.data?.selection_chips
    if (Array.isArray(chips) && chips.length > 0) {
      const chip = firstChip(chips)
      if (chip !== null) {
        return buildViewDataLocation({
          fileId: ctx.fileId,
          param: ctx.param,
          serial: chip.serial,
          serialCol: resp.data?.selection_serial_col,
          site: chip.site,
          siteCol: resp.data?.selection_site_col,
        })
      }
    }
    // ② serials（兼容旧响应 / 无 Site 列文件）：只按序列号定位
    const serials = resp.data?.selection_serials
    const serial = Array.isArray(serials) ? firstSerial(serials) : null
    if (serial === null) return null
    return buildViewDataLocation({
      fileId: ctx.fileId,
      param: ctx.param,
      serial,
      serialCol: resp.data?.selection_serial_col,
    })
  } catch {
    // 400 empty_selection / empty_exclusions：选区里没有可定位的行（空态不是 bug）；
    // 其余失败（网络/500）同样只让这一次跳转落空，不把图表页推进错误态。
    return null
  }
}

/**
 * 父组件用的接线：从单文件 store 取当前文件/参数与筛选口径，拼出子集同款请求体，
 * 成功后 `router.push`。图表组件只 emit 选区，路由动作统一在这里发生。
 */
export function useViewDataJump() {
  const router = useRouter()
  const store = useSingleTabStore()

  async function jump(selection: ChartSelection) {
    const fileId = store.fileId
    const param = store.selectedParam
    if (!fileId || !param) {
      ElMessage.info('无法定位：缺少文件或参数')
      return
    }
    const requestBody = buildSubsetRequest({
      fileId,
      ignoreNoLimit: store.ignoreNoLimit,
      ignoreNoTestValue: store.ignoreNoTestValue,
      dataOnlyBin1: store.dataOnlyBin1,
      onlyFailTestItem: store.onlyFailTestItem,
      onlyLowCpk: store.onlyLowCpk,
      cpkFiltered: store.onlyLowCpk && store.outlierHandling !== 'off',
      iqrMultiplier: store.iqrMultiplier,
      chartConfig: store.chartConfig,
      // 与子集面板同口径：当前排除规则一并下发（store 是规则唯一所有者）
      exclusions: store.exclusionRules,
    }, param, selection)
    const target = await jumpFromSelection({ fileId, param, selection, requestBody })
    if (!target) {
      ElMessage.info('该选区无法定位到芯片')
      return
    }
    await router.push(target)
  }

  return { jump }
}
