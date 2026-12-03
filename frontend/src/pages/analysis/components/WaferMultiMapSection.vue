<template>
  <div class="wafer-multi-section">
    <!-- 选择行：多选文件（显示名）+ 并排/合并 + 着色（无 param 档）+ 加载/导出 -->
    <div class="wafer-multi-controls">
      <el-select-v2
        v-model="fileIds"
        :options="fileOptions"
        :multiple-limit="WAFER_MULTI_MAX_FILES"
        multiple
        filterable
        collapse-tags
        collapse-tags-tooltip
        placeholder="选择晶圆文件（最多 9 片）"
        class="multi-file-select"
        data-wafer-multi-files
      />
      <el-radio-group v-model="mode" size="small" data-testid="wafer-multi-mode">
        <el-radio-button value="separate">并排</el-radio-button>
        <el-radio-button value="merged">合并</el-radio-button>
      </el-radio-group>
      <span class="ctl-label">着色</span>
      <el-radio-group v-model="colorBy" size="small" data-wafer-multi-color>
        <el-radio-button value="result">判定结果</el-radio-button>
        <el-radio-button value="site">Site</el-radio-button>
        <el-radio-button value="bin">Bin</el-radio-button>
      </el-radio-group>
      <el-button
        type="primary"
        data-testid="wafer-multi-load"
        :loading="loading"
        :disabled="!canLoad"
        @click="load"
      >
        加载
      </el-button>
      <el-button
        data-testid="wafer-multi-export"
        :disabled="!fileIds.length"
        @click="exportVisible = true"
      >
        导出 Excel
      </el-button>
      <span v-if="!canLoad" class="wafer-multi-hint">至少选择 2 个文件</span>
    </div>

    <el-alert
      v-if="displayError"
      :title="displayError"
      type="error"
      show-icon
      :closable="false"
      class="wafer-error-alert"
      style="margin-bottom: 12px"
    />

    <template v-if="result">
      <!-- 并排：每片一张，标题取文件列表的显示名；按请求时的着色渲染
           （不随未加载的新选择漂移）；合并只有一张，铺满整行 -->
      <div
        v-if="result.mode === 'separate'"
        class="wafer-multi-grid"
      >
        <WaferMiniMap
          v-for="(m, i) in result.maps"
          :key="m.file_id ?? i"
          :data="m"
          :title="waferMultiTitle(m, i, files)"
          :color-by="loadedColorBy"
        />
      </div>
      <!-- 合并：单张，标题写参与合并的文件数 -->
      <div v-else-if="result.maps.length" class="wafer-multi-grid is-merged">
        <WaferMiniMap
          :data="result.maps[0]"
          :title="mergedTitle"
          :color-by="loadedColorBy"
        />
      </div>
      <div v-if="result.skipped.length" class="wafer-multi-skipped">
        已跳过 {{ result.skipped.length }} 个无坐标文件
      </div>
    </template>

    <WaferExportDialog
      v-model:visible="exportVisible"
      :files="files"
      :default-ids="fileIds"
      show-merge
    />
  </div>
</template>

<script setup lang="ts">
/**
 * 晶圆图多图模式（并排 / 合并）。自包含：文件多选、请求、渲染、导出都在本组件内，
 * 面板只负责 `v-if` 切换与把当前单图文件作为默认选中传进来。
 *
 * 渲染只认「已加载结果」：并排/合并、着色这些控件是**请求参数**，改完要按「加载」
 * 才生效；地图按 `result.mode` 分支、按 `loadedColorBy` 着色，避免把旧响应用新
 * 着色重画（site 着色的 `color_group` 是后端按请求算的）。
 */
import { computed, ref, watch } from 'vue'

import type { DataFile } from '../../../types'
import { fileDisplayName } from '../../../utils/fileName'
import { useAsyncData } from '../../../composables/useAsyncData'
import { analysisApi } from '../../../api/analysis'
import {
  normalizeWaferMulti,
  waferMultiLimitError,
  waferMultiTitle,
  WAFER_MULTI_MAX_FILES,
  type WaferMultiResult,
} from '../composables/waferMulti'
import WaferMiniMap from './WaferMiniMap.vue'
import WaferExportDialog from './WaferExportDialog.vue'

const props = defineProps<{ files: DataFile[]; primaryId: number | null }>()

const fileIds = ref<number[]>(props.primaryId ? [props.primaryId] : [])
// 单图选中的文件是默认带进来的一片：用户还没选过（空）时跟着它走，选过就不覆盖
watch(() => props.primaryId, (id) => {
  if (id && !fileIds.value.length) fileIds.value = [id]
})

const mode = ref<'separate' | 'merged'>('separate')
const colorBy = ref('result')
const loadedColorBy = ref('result')
const exportVisible = ref(false)

const fileOptions = computed(() =>
  props.files.map((f) => ({ value: f.id, label: fileDisplayName(f) })))
const canLoad = computed(() => fileIds.value.length >= 2)

const { loading, data: result, error, run } = useAsyncData<WaferMultiResult>()

// 上限守卫（`multiple-limit` 之外的第二道）：超 9 片本地报错、不发请求，
// 别等后端 400 too_many_files 才发现；改选后清掉提示。
const limitError = ref('')
watch(fileIds, () => { limitError.value = '' })
const displayError = computed(() => error.value || limitError.value)

const mergedTitle = computed(() => `合并（${result.value?.files.length ?? 0} 个文件）`)

async function load() {
  if (!canLoad.value) return
  const limit = waferMultiLimitError(fileIds.value.length)
  if (limit) {
    limitError.value = limit
    return
  }
  const reqColorBy = colorBy.value
  // fetcher 收 signal 并交给 axios：快速连点/改选时 useAsyncData 会 abort 上一趟，
  // 服务端不再白算（只丢响应不中止的话，旧请求照样跑完抢占单进程后端）
  const res = await run(
    (signal) => analysisApi.postWaferMapMulti({
      file_ids: [...fileIds.value],
      merge: mode.value === 'merged',
      color_by: reqColorBy,
    }, { signal }),
    normalizeWaferMulti,
  )
  // 只有成功落地的那一趟才更新渲染着色（失败/过期保持上一次的图与配色）
  if (res) loadedColorBy.value = reqColorBy
}
</script>

<style scoped>
.wafer-multi-controls {
  display: flex;
  align-items: center;
  gap: 16px;
  flex-wrap: wrap;
  margin: 12px 0;
  padding: 8px 12px;
  background: var(--bg-3);
  border: 1px solid var(--border-2);
  border-radius: 6px;
}
.multi-file-select {
  flex: 0 0 360px;
  min-width: 240px;
}
.ctl-label {
  font-size: var(--p-fs-dense);
  color: var(--text-2);
  font-weight: 500;
  white-space: nowrap;
}
.wafer-multi-hint {
  font-size: var(--p-fs-dense);
  color: var(--text-2);
}
.wafer-multi-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(340px, 1fr));
  gap: 12px;
}
/* 合并只有一张：整行铺满，别留一排空列 */
.wafer-multi-grid.is-merged {
  grid-template-columns: 1fr;
}
.wafer-multi-skipped {
  margin-top: 8px;
  font-size: var(--p-fs-micro);
  color: var(--text-2);
}
</style>
