<template>
  <el-dialog
    :model-value="visible"
    title="组合文件"
    width="520px"
    :close-on-click-modal="false"
    @update:model-value="emit('update:visible', $event)"
    @closed="reset"
  >
    <el-alert
      :title="`共选中 ${selectedCount} 个文件`"
      type="info"
      :closable="false"
      style="margin-bottom: 14px"
    />
    <el-radio-group v-model="kind">
      <el-radio value="lab" data-testid="combine-kind-lab">普通组合（实验室数据）</el-radio>
      <el-radio value="batch" data-testid="combine-kind-batch">批次组合（工厂数据）</el-radio>
    </el-radio-group>

    <template v-if="kind === 'lab'">
      <el-select-v2
        v-model="labCombinationId"
        :options="labOptions"
        filterable
        clearable
        placeholder="选择已有普通组合"
        data-testid="combine-lab-combination"
        style="width: 100%; margin-top: 12px"
      />
      <el-input
        v-model="labNewName"
        maxlength="40"
        placeholder="或新建普通组合名（可选）"
        data-testid="combine-lab-new-name"
        style="margin-top: 10px"
      />
      <p class="combine-hint">普通组合不会移动文件。</p>
    </template>

    <template v-else>
      <el-radio-group v-model="batchMode" style="margin-top: 12px">
        <el-radio value="new">新建批次</el-radio>
        <el-radio value="existing" :disabled="batchOptions.length === 0">追加到已有批次</el-radio>
      </el-radio-group>
      <el-input
        v-if="batchMode === 'new'"
        v-model="newBatchName"
        placeholder="请输入新批次名称"
        data-testid="combine-new-name"
        style="margin-top: 10px"
      />
      <el-select-v2
        v-else
        v-model="existingBatchName"
        :options="batchSelectOptions"
        filterable
        placeholder="选择目标批次"
        data-testid="combine-existing-select"
        style="width: 100%; margin-top: 10px"
      />
      <p class="combine-hint">批次组合会把文件移动到批次目录，并进入批次报表。</p>
      <p v-if="batchMode === 'new' && selectedCount < 2" class="combine-warning">
        新建批次需勾选至少 2 个文件。
      </p>
      <!-- 批次号只属于批次语境：普通组合分支不提供该输入（2026-11-26 口径）。 -->
      <el-input
        v-model="batchNo"
        maxlength="40"
        placeholder="批次号（可选）"
        data-testid="combine-batch-no"
        style="margin-top: 12px"
      />
    </template>

    <template #footer>
      <el-button @click="emit('update:visible', false)">取消</el-button>
      <el-button type="primary" :disabled="!valid" data-testid="combine-submit" @click="submit">
        确定组合
      </el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import type { DataCombination } from '../../../types'

const props = defineProps<{
  visible: boolean
  selectedCount: number
  labCombinations: DataCombination[]
  batchOptions: string[]
}>()

const emit = defineEmits<{
  'update:visible': [value: boolean]
  submit: [payload:
    | { kind: 'lab'; combinationId: number | null; newName?: string }
    | { kind: 'batch'; batchName: string; batchNo?: string }]
}>()

const kind = ref<'lab' | 'batch'>('lab')
const labCombinationId = ref<number | null>(null)
const labNewName = ref('')
const batchMode = ref<'new' | 'existing'>('new')
const newBatchName = ref('')
const existingBatchName = ref('')
const batchNo = ref('')

const labOptions = computed(() => props.labCombinations.map((combo) => ({
  value: combo.id,
  label: combo.name,
})))
const batchSelectOptions = computed(() =>
  props.batchOptions.map((name) => ({ value: name, label: name })),
)
const valid = computed(() => {
  if (kind.value === 'lab') {
    return props.selectedCount > 0
      && (labCombinationId.value != null || labNewName.value.trim().length > 0)
  }
  if (batchMode.value === 'new') {
    return newBatchName.value.trim().length > 0 && props.selectedCount >= 2
  }
  return !!existingBatchName.value
})

function reset() {
  kind.value = 'lab'
  labCombinationId.value = null
  labNewName.value = ''
  batchMode.value = 'new'
  newBatchName.value = ''
  existingBatchName.value = ''
  batchNo.value = ''
}

function submit() {
  if (!valid.value) return
  const value = batchNo.value.trim()
  if (kind.value === 'lab') {
    emit('submit', {
      kind: 'lab',
      combinationId: labCombinationId.value,
      ...(labNewName.value.trim() ? { newName: labNewName.value.trim() } : {}),
    })
    return
  }
  emit('submit', {
    kind: 'batch',
    batchName: batchMode.value === 'new'
      ? newBatchName.value.trim()
      : existingBatchName.value,
    ...(value ? { batchNo: value } : {}),
  })
}
</script>

<style scoped>
.combine-hint,
.combine-warning {
  margin: 10px 0 0;
  font-size: var(--p-fs-dense);
  color: var(--text-2);
}

.combine-warning {
  color: var(--warn);
}
</style>
