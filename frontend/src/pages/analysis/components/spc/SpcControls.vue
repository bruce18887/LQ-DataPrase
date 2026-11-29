<template>
  <div class="spc-controls" data-testid="spc-controls">
    <AnalysisFilePicker
      class="spc-controls__file"
      :model-value="fileId"
      :files="files"
      scope="spc"
      block
      :loading="loading"
      @update:model-value="emit('update:fileId', $event as number | null)"
    />

    <ParamSelector
      class="spc-controls__param"
      inline
      :params="params"
      :selected-param="selectedParam"
      popper-class="dp-param-popper-spc"
      @update:selected-param="emit('update:selectedParam', $event)"
    />

    <div class="spc-control-field">
      <label class="spc-control-label">分桶大小</label>
      <el-input-number
        class="spc-bucket-input"
        :model-value="bucketSize"
        :min="20"
        :max="1000"
        :step="10"
        data-testid="spc-bucket-size"
        @update:model-value="emit('update:bucketSize', Number($event ?? 100))"
      />
    </div>

    <el-checkbox
      class="spc-control-check"
      :model-value="bin1Only"
      @update:model-value="emit('update:bin1Only', Boolean($event))"
    >
      仅用 Pass 数据 (Bin1)
    </el-checkbox>

    <ExclusionRulesPanel
      :rules="exclusionRules"
      :current-param="selectedParam"
      :param-limits="paramLimits"
      :excluded-count="excludedCount"
      @update:rules="emit('update:exclusionRules', $event)"
    />
  </div>
</template>

<script setup lang="ts">
import type { DataFile } from '../../../../types'
import type { ExclusionRule } from '../../exclusionRules'
import AnalysisFilePicker from '../AnalysisFilePicker.vue'
import ParamSelector from '../ParamSelector.vue'
import ExclusionRulesPanel from '../ExclusionRulesPanel.vue'

defineProps<{
  files: DataFile[]
  fileId: number | null
  params: string[]
  selectedParam: string
  bucketSize: number
  bin1Only: boolean
  exclusionRules: ExclusionRule[]
  paramLimits: { min: number | null; max: number | null } | null
  excludedCount: number
  loading: boolean
}>()

const emit = defineEmits<{
  'update:fileId': [value: number | null]
  'update:selectedParam': [value: string]
  'update:bucketSize': [value: number]
  'update:bin1Only': [value: boolean]
  'update:exclusionRules': [value: ExclusionRule[]]
}>()
</script>
