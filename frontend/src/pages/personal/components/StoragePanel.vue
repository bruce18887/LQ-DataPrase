<template>
  <!-- 存储与配额：本人看 `/files/usage/` + `/auth/settings/`，管理员看
       `getAdminUserSummary(userId)`（同一个组件被个人页与 T11 的管理员抽屉复用）。
       管理员模式下配额可改（`putAdminUserQuota`，null = 不限），保留期只读
       （保留期是用户自设项，后端也没有管理员改它的接口）。 -->
  <section v-loading="loading" class="storage-panel" data-testid="storage-panel">
    <header class="storage-panel__head">
      <h3 class="storage-panel__title">存储与配额</h3>
      <span v-if="loadError" class="storage-panel__hint">占用读取失败</span>
    </header>

    <div class="storage-panel__stats">
      <div class="storage-panel__stat">
        <span class="storage-panel__label">上传数据</span>
        <strong class="storage-panel__value" data-testid="storage-upload">
          {{ usageBytesText(usage?.bytes) }}
        </strong>
      </div>
      <div class="storage-panel__stat">
        <span class="storage-panel__label">作业产物</span>
        <strong class="storage-panel__value" data-testid="storage-jobs">
          {{ usageBytesText(usage?.jobs_bytes) }}
        </strong>
      </div>
      <div class="storage-panel__stat">
        <span class="storage-panel__label">合计</span>
        <strong class="storage-panel__value" data-testid="storage-total">
          {{ usageBytesText(usage?.total_bytes) }}
        </strong>
      </div>
    </div>

    <div class="storage-panel__quota">
      <p
        v-if="percent === null"
        class="storage-panel__hint"
        data-testid="storage-quota-unlimited"
      >
        未设上限
      </p>
      <template v-else>
        <div class="storage-panel__quota-line">
          <span>已用 {{ usageBytesText(usage?.total_bytes) }} / {{ usageBytesText(quotaBytes) }}</span>
          <span class="storage-panel__num" data-testid="storage-quota-percent">{{ percent }}%</span>
        </div>
        <el-progress
          :percentage="percent ?? 0"
          :status="progressStatus"
          :show-text="false"
          :stroke-width="8"
        />
        <p v-if="overQuota" class="storage-panel__hint storage-panel__hint--warn">
          已超出配额：新上传与新产物会被拒绝，请清理数据或联系管理员调整配额
        </p>
      </template>
    </div>

    <div class="storage-panel__section">
      <h4 class="storage-panel__subtitle">产物与活动保留期</h4>
      <p v-if="isAdminMode" class="storage-panel__hint" data-testid="storage-admin-retention">
        当前保留 {{ retentionDays }} 天（由用户自设）
      </p>
      <template v-else>
        <div class="storage-panel__editor">
          <el-slider
            v-model="retentionDays"
            class="storage-panel__slider"
            :min="1"
            :max="30"
            :marks="RETENTION_MARKS"
          />
          <el-input-number v-model="retentionDays" :min="1" :max="30" size="small" />
          <el-button
            type="primary"
            :loading="savingRetention"
            data-testid="storage-retention-save"
            @click="saveRetention"
          >
            保存保留期
          </el-button>
        </div>
        <p class="storage-panel__hint">1–30 天；活动行与产物文件按同一天数清理，默认 7 天。</p>
      </template>
    </div>

    <div v-if="isAdminMode" class="storage-panel__section">
      <h4 class="storage-panel__subtitle">共享存储配额</h4>
      <div class="storage-panel__editor">
        <el-switch v-model="unlimited" active-text="不限" data-testid="storage-quota-infinite" />
        <el-input-number
          v-model="quotaValue"
          :min="0"
          :precision="unit === 'GB' ? 2 : 0"
          :disabled="unlimited"
          size="small"
        />
        <el-select v-model="unit" :disabled="unlimited" size="small" class="storage-panel__unit">
          <el-option label="MB" value="MB" />
          <el-option label="GB" value="GB" />
        </el-select>
        <el-button
          type="primary"
          :loading="savingQuota"
          data-testid="storage-quota-save"
          @click="saveQuota"
        >
          保存配额
        </el-button>
      </div>
      <p class="storage-panel__hint">打开「不限」或留空 = 不设上限；超限后上传与产物都会被拒绝。</p>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onActivated, onMounted, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'

import { datafilesApi, type FileUsage } from '../../../api/datafiles'
import {
  getAdminUserSummary,
  putAdminUserQuota,
  type AdminUserSummary,
} from '../../../api/personal'
import { useUserSettingsStore } from '../../../stores/userSettings'
import { usageBytesText } from '../../../utils/diskUsage'
import { usagePercent } from '../personal-utils'

const props = withDefaults(
  defineProps<{ userId?: number | null; isAdmin?: boolean }>(),
  { userId: null, isAdmin: false },
)

const store = useUserSettingsStore()

/** 后端 `effective_retention_days` 的默认值（settings 取不到时的回退，同其他消费方口径）。 */
const DEFAULT_RETENTION = 7
const MiB = 1024 * 1024
const GiB = 1024 * MiB
const RETENTION_MARKS: Record<number, string> = { 7: '7', 30: '30' }

/** 只有「管理员 + 指定用户」才走跨用户摘要；个人页即便管理员本人也读自己的 usage。 */
const isAdminMode = computed(() => props.isAdmin === true && props.userId !== null)

const loading = ref(false)
const loadError = ref(false)
const usage = ref<FileUsage | null>(null)
const retentionDays = ref(DEFAULT_RETENTION)
const quotaBytes = ref<number | null>(null)
const savingRetention = ref(false)

const unlimited = ref(true)
const quotaValue = ref<number | undefined>(0)
const unit = ref<'MB' | 'GB'>('GB')
const savingQuota = ref(false)

const percent = computed(() =>
  usagePercent(usage.value?.total_bytes ?? 0, quotaBytes.value),
)
const progressStatus = computed<'exception' | 'warning' | undefined>(() => {
  const p = percent.value
  if (p === null) return undefined
  if (p >= 100) return 'exception'
  if (p >= 80) return 'warning'
  return undefined
})
const overQuota = computed(() => percent.value !== null && percent.value >= 100)

let seq = 0

async function load() {
  const token = ++seq
  loading.value = true
  loadError.value = false
  try {
    if (isAdminMode.value) {
      const summary: AdminUserSummary = await getAdminUserSummary(props.userId as number)
      if (token !== seq) return
      usage.value = summary.usage
      retentionDays.value = summary.artifact_retention_days
      quotaBytes.value = summary.storage_quota_bytes
      syncQuotaEditor(summary.storage_quota_bytes)
    } else {
      // ensure 幂等（守卫已取过时 0 请求）；失败不算抛错，raw=null 时下面走各自回退值。
      await store.ensure()
      const { data } = await datafilesApi.getFileUsage()
      if (token !== seq) return
      usage.value = data
      retentionDays.value = store.raw?.artifact_retention_days ?? DEFAULT_RETENTION
      // 部分态 raw 缺这一键时按「不限」回退（与已保存值不一致时保存后会立刻自洽）。
      quotaBytes.value = store.raw?.storage_quota_bytes ?? null
    }
  } catch {
    if (token !== seq) return
    loadError.value = true
    usage.value = null
  } finally {
    if (token === seq) loading.value = false
  }
}

/**
 * 配额编辑器与摘要对齐：整 GB / 整 MB 的存量值原样回显（不把 2 GB 显示成 2048 MB），
 * 非整单位的值落到 GB 两位小数 —— 保存时按单位换算回字节，量化误差只发生在
 * 「管理员本来就得重新挑一个数」的这一档，不会在整单位值上出现。
 */
function syncQuotaEditor(bytes: number | null) {
  if (bytes === null) {
    unlimited.value = true
    quotaValue.value = 0
    unit.value = 'GB'
    return
  }
  unlimited.value = false
  if (bytes >= GiB && bytes % GiB === 0) {
    unit.value = 'GB'
    quotaValue.value = bytes / GiB
  } else if (bytes >= MiB && bytes % MiB === 0) {
    unit.value = 'MB'
    quotaValue.value = bytes / MiB
  } else {
    unit.value = 'GB'
    quotaValue.value = Number((bytes / GiB).toFixed(2))
  }
}

async function saveRetention() {
  // el-input-number 清空时可能交回 undefined/null：先收成合法整数再 PUT，
  // 别把 NaN 序列化成 null 让后端回一条字段校验错误。
  const raw = Number(retentionDays.value)
  const days = Number.isFinite(raw)
    ? Math.min(30, Math.max(1, Math.trunc(raw)))
    : DEFAULT_RETENTION
  retentionDays.value = days
  savingRetention.value = true
  try {
    // 只 PUT 这一个键（后端 partial=True，增量合法）。
    await store.save({ artifact_retention_days: days })
    retentionDays.value = store.raw?.artifact_retention_days ?? days
    ElMessage.success('保留期已保存')
  } catch {
    // 失败 toast 由 axios 拦截器统一弹出（单声源，见 api/index.ts 的 toastError）。
  } finally {
    savingRetention.value = false
  }
}

async function saveQuota() {
  if (props.userId === null) return
  savingQuota.value = true
  try {
    const value = quotaValue.value
    const usable = typeof value === 'number' && Number.isFinite(value)
    // 「不限」或留空 = null；数字（含 0）按当前单位换算回字节。
    const bytes = unlimited.value || !usable
      ? null
      : Math.round(value * (unit.value === 'GB' ? GiB : MiB))
    await putAdminUserQuota(props.userId, bytes)
    ElMessage.success('配额已保存')
    await load() // 保存后回读摘要：界面显示服务端实际值，而不是本地的换算结果
  } catch {
    // 交回拦截器
  } finally {
    savingQuota.value = false
  }
}

watch(() => [props.userId, props.isAdmin], () => { load() })
onMounted(load)

// keep-alive：再次激活补刷新（上传/导出后占用会变）。
let firstActivation = true
onActivated(() => {
  if (firstActivation) {
    firstActivation = false
    return
  }
  load()
})
</script>

<style scoped>
.storage-panel {
  display: flex;
  flex-direction: column;
  gap: var(--p-space-3);
  padding: var(--p-space-4);
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 12px;
  box-shadow: var(--shadow-sm);
}

.storage-panel__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--p-space-3);
}

.storage-panel__title {
  margin: 0;
  color: var(--text);
  font-size: var(--p-fs-lead);
  font-weight: 600;
}

.storage-panel__stats {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--p-space-3);
}

.storage-panel__stat {
  display: grid;
  gap: var(--p-space-1);
  padding: var(--p-space-3);
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--bg-2);
}

.storage-panel__label {
  color: var(--text-2);
  font-size: var(--p-fs-dense);
}

.storage-panel__value {
  color: var(--text);
  font-size: var(--p-fs-lead);
  font-variant-numeric: tabular-nums;
}

.storage-panel__quota {
  display: grid;
  gap: var(--p-space-2);
  margin-top: var(--p-space-3);
}

.storage-panel__quota-line {
  display: flex;
  justify-content: space-between;
  gap: var(--p-space-3);
  color: var(--text-2);
  font-size: var(--p-fs-dense);
}

.storage-panel__num {
  font-variant-numeric: tabular-nums;
}

.storage-panel__section {
  display: grid;
  gap: var(--p-space-2);
  margin-top: var(--p-space-4);
  padding-top: var(--p-space-3);
  border-top: 1px solid var(--border);
}

.storage-panel__subtitle {
  margin: 0;
  color: var(--text);
  font-size: var(--p-fs-small);
  font-weight: 600;
}

.storage-panel__editor {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--p-space-3);
}

.storage-panel__slider {
  flex: 1;
  min-width: 140px;
}

.storage-panel__unit {
  width: 80px;
}

.storage-panel__hint {
  margin: 0;
  color: var(--text-2);
  font-size: var(--p-fs-dense);
}

.storage-panel__hint--warn {
  color: var(--warn);
}

@media (max-width: 640px) {
  .storage-panel__stats {
    grid-template-columns: 1fr;
  }
}
</style>
