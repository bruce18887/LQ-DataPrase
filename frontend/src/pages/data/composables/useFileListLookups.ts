/**
 * 文件列表表头筛选的「候选面」三件套：产品 / 格式 / 全部标签。
 *
 * 为什么在单独的组合式函数里：`FileListTab.vue` 贴着 600 行硬约束（机械 owner 是
 * `scripts/line-limit.mjs`），B4 的「编辑信息保存后刷新」要在那里接线，先把这三个
 * loader 整块外移、再接功能（`.claude/CLAUDE.md` 的口径：先外移再接线，不把「刚好 600」
 * 当豁免）。
 *
 * **触发时机不在这里**：何时拉（首进 / 页签激活 / 写操作后失效）仍由宿主决定——
 * 那套口径与 `e2e/data/file-list-activation.spec.ts` 的「六类请求各一次」一一对应，
 * 搬进来就会把可判据的行为藏进组合式函数。
 *
 * 失败语义与 `FileListTab` 的 `loadFiles` 一致：**裸 catch + 重置成空数组**。
 * 这与 `loadUsage` 刻意「失败也不置空」相反，原因在那边写全了（拦截器已 toast，
 * chip 消失等于同一故障两条互相矛盾的信号）；这三个只是候选面，清空即可，
 * 用户下次筛选仍会重新触发。
 */
import { ref } from 'vue'
import { datafilesApi } from '../../../api/datafiles'

export function useFileListLookups() {
  const productCodes = ref<string[]>([])
  const formatTypes = ref<string[]>([])
  const allTags = ref<string[]>([])

  async function loadProductCodes() {
    try {
      const { data } = await datafilesApi.getProductCodes()
      productCodes.value = data.product_codes ?? []
    } catch {
      productCodes.value = []
    }
  }

  async function loadFormatTypes() {
    try {
      const { data } = await datafilesApi.getFormatTypes()
      formatTypes.value = data.format_types ?? []
    } catch {
      formatTypes.value = []
    }
  }

  async function loadAllTags() {
    try {
      const { data } = await datafilesApi.listTags()
      allTags.value = Array.isArray(data?.tags) ? data.tags : []
    } catch {
      allTags.value = []
    }
  }

  return {
    productCodes,
    formatTypes,
    allTags,
    loadProductCodes,
    loadFormatTypes,
    loadAllTags,
  }
}
