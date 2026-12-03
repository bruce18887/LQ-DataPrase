<template>
  <el-dialog
    :model-value="visible"
    title="导出晶圆图 Excel"
    width="520px"
    append-to-body
    @update:model-value="emit('update:visible', $event)"
  >
    <div class="export-dialog-hint">
      可多选；只导出含 X/Y 坐标的文件，其余文件自动跳过。
      产物为一本 Summary 汇总（每片一行）+ 每片一张网格页（格内写 BIN 号并着色）。
    </div>
    <el-select-v2
      v-model="exportFileIds"
      :options="exportFileOptions"
      multiple
      filterable
      collapse-tags
      collapse-tags-tooltip
      placeholder="选择要导出的晶圆文件"
      style="width: 100%"
      data-wafer-export-files
    />
    <el-checkbox
      v-if="showMerge"
      v-model="exportMerge"
      :disabled="exportFileIds.length < 2"
      class="export-merge"
      data-testid="wafer-export-merge"
    >
      合并为一片
    </el-checkbox>
    <div class="export-dialog-count">已选 {{ exportFileIds.length }} 片</div>
    <div v-if="exporting" class="export-inline" data-wafer-export-progress>
      {{ phase === 'pending' && queuePosition > 0
        ? `排队中 · 前面 ${queuePosition} 个`
        : `导出中 ${progress}%` }}
    </div>
    <template #footer>
      <el-button :disabled="exporting" @click="emit('update:visible', false)">取消</el-button>
      <el-button type="primary" :loading="exporting"
        :disabled="!exportFileIds.length" @click="runExport">
        开始导出
      </el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
/**
 * 晶圆图导出对话框（单图与多图共用）。
 *
 * 从 WaferMapPanel.vue 外移（2026-12-03，600 行闸）：模板/状态/作业提交原样搬入，
 * 单图的「导出 Excel」按钮只负责把 `visible` 置 true，导出进度也随对话框走
 * （作业进行中对话框保持打开，工具条在遮罩后看不到进度）。
 *
 * `showMerge`：多图模式传 true 才出现「合并为一片」；只有选中 >1 片时它的勾选
 * 才真正进 payload（单片合并无意义，且后端 merged 要求 ≥2 个文件）。
 */
import { computed, ref, watch } from 'vue'

import type { DataFile } from '../../../types'
import { fileDisplayName } from '../../../utils/fileName'
import { useJobExport } from '../../../composables/useJobExport'
import { buildWaferExportParams, resolveExportMerge } from '../composables/waferMulti'

const props = withDefaults(defineProps<{
  visible: boolean
  files: DataFile[]
  defaultIds: number[]
  showMerge?: boolean
}>(), {
  showMerge: false,
})

const emit = defineEmits<{ 'update:visible': [boolean] }>()

const exportFileIds = ref<number[]>([...props.defaultIds])
const exportMerge = ref(false)
const exportFileOptions = computed(() =>
  props.files.map((f) => ({ value: f.id, label: fileDisplayName(f) })))

const {
  exporting,
  progress,
  phase,
  queuePosition,
  run: runExportJob,
} = useJobExport()

// 每次打开都回到「默认勾选 = 入口带来的文件」与不合并：上一次的勾选不该泄漏到下一次
watch(() => props.visible, (visible) => {
  if (!visible) return
  exportFileIds.value = [...props.defaultIds]
  exportMerge.value = false
}, { immediate: true })

// 选中数降到 <2 时把勾选也退掉：复选框随之禁用，避免「勾着但实际不合并」的错觉
watch(exportFileIds, (ids) => {
  if (ids.length < 2) exportMerge.value = false
})

async function runExport() {
  const ids = exportFileIds.value
  if (!ids.length) return
  const merge = resolveExportMerge(props.showMerge, exportMerge.value, ids.length)
  const res = await runExportJob('export_wafer_maps', buildWaferExportParams(ids, merge))
  if (res.ok) emit('update:visible', false)
}
</script>

<style scoped>
.export-merge {
  margin-top: 10px;
}
.export-inline {
  font-size: var(--p-fs-micro);
  color: var(--text-2);
  font-family: var(--font-mono);
  white-space: nowrap;
  margin-top: 8px;
}
.export-dialog-hint {
  font-size: var(--p-fs-dense);
  color: var(--text-2);
  line-height: 1.6;
  margin-bottom: 10px;
}
.export-dialog-count {
  margin-top: 8px;
  font-size: var(--p-fs-micro);
  color: var(--text-2);
  text-align: right;
}
</style>
