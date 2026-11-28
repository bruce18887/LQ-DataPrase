<template>
  <el-dialog
    :model-value="visible"
    title="导入批次"
    width="420px"
    :close-on-click-modal="false"
    @update:model-value="emit('update:visible', $event)"
    @closed="reset"
  >
    <el-alert
      :title="`将导入 ${selectedCount} 个文件；批次组合会自动创建。`"
      type="info"
      :closable="false"
      style="margin-bottom: 14px"
    />
    <el-input
      v-model="batchNo"
      maxlength="40"
      placeholder="批次号（可选）"
      data-testid="batch-import-batch-no"
    />
    <template #footer>
      <el-button @click="emit('update:visible', false)">取消</el-button>
      <el-button type="primary" data-testid="batch-import-submit" @click="submit">
        开始导入
      </el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { ref } from 'vue'

defineProps<{
  visible: boolean
  selectedCount: number
}>()

const emit = defineEmits<{
  'update:visible': [value: boolean]
  submit: [payload: { batchNo?: string }]
}>()

const batchNo = ref('')

function reset() {
  batchNo.value = ''
}

function submit() {
  const value = batchNo.value.trim()
  emit('submit', value ? { batchNo: value } : {})
  emit('update:visible', false)
}
</script>
