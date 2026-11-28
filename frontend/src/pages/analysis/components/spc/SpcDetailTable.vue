<template>
  <div class="spc-detail">
    <section class="spc-detail-section">
      <div class="spc-detail-section__head">
        <h3>能力趋势明细</h3>
        <span>固定分桶 · 完整结果</span>
      </div>
      <el-table
        :data="capabilityRows"
        size="small"
        class="dp-table-dense"
        data-testid="spc-capability-detail"
        max-height="360"
        border
        scrollbar-always-on
        table-layout="auto"
        empty-text="暂无能力趋势明细"
        :header-cell-style="{ background: 'var(--bg-3)', fontSize: 'var(--p-fs-micro)', padding: '3px 4px' }"
        :cell-style="{ fontSize: 'var(--p-fs-micro)', padding: '3px 4px' }"
      >
        <el-table-column prop="bucket_number" label="桶号" width="70" align="center" />
        <el-table-column prop="row_range" label="行范围" width="110" />
        <el-table-column prop="serial_range" label="Serial 范围" min-width="150" />
        <el-table-column prop="total_n" label="总数" width="80" align="right" />
        <el-table-column prop="valid_n" label="有效数" width="80" align="right" />
        <el-table-column prop="mean" label="Mean" width="110" align="right" />
        <el-table-column prop="std" label="STD" width="110" align="right" />
        <el-table-column prop="cp" label="Cp" width="100" align="right" />
        <el-table-column prop="cpk" label="Cpk" width="100" align="right" />
        <el-table-column prop="level" label="等级" width="90" align="center" />
        <el-table-column prop="tail" label="尾组" width="80" align="center" />
      </el-table>
    </section>

    <section class="spc-detail-section">
      <div class="spc-detail-section__head">
        <h3>I-MR 越限明细</h3>
        <span>完整 violations · 不受图表降采样影响</span>
      </div>
      <el-table
        :data="imrRows"
        size="small"
        class="dp-table-dense"
        data-testid="spc-imr-detail"
        max-height="360"
        border
        scrollbar-always-on
        table-layout="auto"
        empty-text="暂无越限记录"
        :header-cell-style="{ background: 'var(--bg-3)', fontSize: 'var(--p-fs-micro)', padding: '3px 4px' }"
        :cell-style="{ fontSize: 'var(--p-fs-micro)', padding: '3px 4px' }"
      >
        <el-table-column prop="kind" label="类型" width="90" align="center" />
        <el-table-column prop="row_number" label="行号" width="100" align="right" />
        <el-table-column prop="serial" label="Serial" min-width="140" />
        <el-table-column prop="value" label="数值" width="140" align="right" />
        <el-table-column prop="reason" label="越限方向" min-width="160" />
      </el-table>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { SpcCapabilityResponse, SpcImrResponse } from '../../../../types'
import { capabilityDetailRows, imrDetailRows } from './spcPresentation'

const props = defineProps<{
  capability: SpcCapabilityResponse | null
  imr: SpcImrResponse | null
}>()

const capabilityRows = computed(() => capabilityDetailRows(props.capability))
const imrRows = computed(() => imrDetailRows(props.imr))
</script>
