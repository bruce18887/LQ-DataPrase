<template>
  <div class="spc-tab" data-testid="spc-tab">
    <div class="spc-toolbar dp-analysis-toolbar" data-testid="spc-toolbar">
      <div class="spc-toolbar__identity">
        <span class="spc-toolbar__title"><el-icon aria-hidden="true"><SpcChart /></el-icon> SPC 控制台</span>
        <el-tag type="warning" effect="plain" size="small" data-testid="spc-beta-badge">Beta</el-tag>
      </div>
      <SpcControls
        :files="files"
        :file-id="fileId"
        :params="params"
        :selected-param="selectedParam"
        :bucket-size="bucketSize"
        :bin1-only="bin1Only"
        :exclusion-rules="exclusionRules"
        :param-limits="paramLimits"
        :excluded-count="excludedCount"
        :loading="loading"
        @update:file-id="fileId = $event"
        @update:selected-param="selectedParam = $event"
        @update:bucket-size="bucketSize = $event"
        @update:bin1-only="bin1Only = $event"
        @update:exclusion-rules="exclusionRules = $event"
      />
    </div>

    <div class="spc-content" v-loading="loading" element-loading-text="正在分析数据...">
      <SpcSummaryStrip
        :capability="capability.data.value"
        :imr="imr.data.value"
      />

      <div v-if="!selectedParam" class="spc-state spc-state--neutral">请选择参数</div>
      <template v-else>
        <SpcChartFrame
          title="Cp/Cpk 能力趋势"
          :subtitle="capabilitySubtitle"
          test-id="spc-capability-frame"
        >
          <CapabilityTrendChart
            v-if="capability.data.value && !capabilityEmpty"
            :response="capability.data.value"
          />
          <div v-else-if="capabilityEmpty" class="spc-state spc-state--neutral">{{ capabilityEmpty }}</div>
          <ErrorBanner
            v-else-if="capability.error.value"
            :message="capability.error.value"
            title="能力趋势加载失败"
            @retry="reload"
          />
          <div v-else class="spc-state spc-state--neutral">
            {{ capability.loading.value ? '计算中…' : '暂无能力趋势数据' }}
          </div>
        </SpcChartFrame>

        <SpcChartFrame
          title="I-MR 控制图"
          :subtitle="imrSubtitle"
          test-id="spc-imr-frame"
          class="spc-chart-frame--imr"
        >
          <ImrChart
            v-if="imr.data.value && !imrEmpty"
            :response="imr.data.value"
          />
          <div v-else-if="imrEmpty" class="spc-state spc-state--neutral">{{ imrEmpty }}</div>
          <ErrorBanner
            v-else-if="imr.error.value"
            :message="imr.error.value"
            title="I-MR 数据加载失败"
            @retry="reload"
          />
          <div v-else class="spc-state spc-state--neutral">
            {{ imr.loading.value ? '计算中…' : '暂无 I-MR 数据' }}
          </div>
        </SpcChartFrame>

        <SpcDetailTable
          :capability="capability.data.value"
          :imr="imr.data.value"
        />
      </template>
    </div>
  </div>
</template>

<script lang="ts">
import type { SpcCapabilityResponse, SpcImrResponse } from '../../../../types'

export function capabilityNeutralMessage(
  errorCode: string | null | undefined,
  response: SpcCapabilityResponse | null,
): string | null {
  if (errorCode === 'no_valid_spec' || response?.meta.spec_valid === false) {
    return '当前参数缺少有效双边规格限'
  }
  if (errorCode === 'no_valid_values' || response?.summary.valid_values === 0) {
    return '当前参数没有有效数值'
  }
  return null
}

export function imrNeutralMessage(
  errorCode: string | null | undefined,
  response: SpcImrResponse | null,
): string | null {
  if (errorCode === 'insufficient_data' || response?.insufficient_data === true) {
    return '有效单值不足 20 个，无法计算控制限'
  }
  if (errorCode === 'no_valid_values') return '当前参数没有有效数值'
  return null
}

export function imrFrameSubtitle(response: SpcImrResponse | null): string {
  const base = '全量数据计算控制限 · 超出 3σ 的点标红'
  if (!response?.sampling.downsampled) return base
  return `${base} · 图表抽样 ${response.sampling.returned_points}/${response.sampling.total_points}`
}
</script>

<script setup lang="ts">
import { computed } from 'vue'
import type { DataFile } from '../../../../types'
import ErrorBanner from '../../../../components/common/ErrorBanner.vue'
import { useSpc } from '../../composables/useSpc'
import SpcControls from './SpcControls.vue'
import SpcChartFrame from './SpcChartFrame.vue'
import CapabilityTrendChart from './CapabilityTrendChart.vue'
import ImrChart from './ImrChart.vue'
import SpcDetailTable from './SpcDetailTable.vue'
import SpcSummaryStrip from './SpcSummaryStrip.vue'
// 自制：SPC 控制图语义（`DataLine` 已被侧栏占用）；本文件原先零图标位，这颗是新开
import SpcChart from '../../../../components/icons/SpcChart.vue'
import './spc.css'

const props = defineProps<{ files: DataFile[] }>()
const files = computed(() => props.files)
const capabilitySubtitle = '固定分桶 · 现行总体 σ 口径（ddof=0）· B 阈值预警'
const {
  fileId, params, selectedParam, loading,
  bucketSize, bin1Only, exclusionRules,
  capability, imr, reload, paramLimits, excludedCount,
} = useSpc(files)

const capabilityEmpty = computed(() => capabilityNeutralMessage(
  capability.errorCode.value,
  capability.data.value,
))
const imrEmpty = computed(() => imrNeutralMessage(
  imr.errorCode.value,
  imr.data.value,
))
const imrSubtitle = computed(() => imrFrameSubtitle(imr.data.value))
</script>
