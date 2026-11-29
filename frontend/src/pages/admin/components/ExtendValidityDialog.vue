<script setup lang="ts">
/**
 * 「延期」弹窗（spec 2026-11-28 §3.5）。
 *
 * 预设 +3/+6/+12 个日历月与自定义日期；提交 `PUT /auth/users/<id>/ {valid_until: ISO}`。
 * 顺延基准是**当前到期日**而不是此刻：新建账号约 90 天，再 +3 个日历月应变成约 180 天；
 * 若按「现在 +3 月」算，延期后仍然只剩约 90 天，按钮等于没作用。已过期账号
 * （到期日早于此刻）则从此刻起算，否则在旧日期上再顺延还可能落在过去。
 *
 * 日期计算用原生 Date（本仓不用 dayjs，spec 明写）：`setMonth(+N)` 按日历月顺延。
 * 自定义日期按**当天 23:59:59**（本地时间）解释——「有效期至 3 月 5 日」应当覆盖一整天，
 * 否则选当天就永远是过去时间。过去时间在前端就地拦下，文案与后端 400 同源
 * （apps/accounts/serializers.py 的 ValidUntilValidationMixin）。
 */
import { computed, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import api from '../../../api'

interface ExtendValidityTarget {
  id: number
  username: string
  valid_until: string | null
}

const props = defineProps<{
  modelValue: boolean
  user: ExtendValidityTarget | null
}>()

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  saved: []
}>()

type Choice = '3' | '6' | '12' | 'custom'

const choice = ref<Choice>('3')
const customDate = ref('')
const saving = ref(false)

const PRESETS: { value: Choice; label: string }[] = [
  { value: '3', label: '+3 个月' },
  { value: '6', label: '+6 个月' },
  { value: '12', label: '+12 个月' },
  { value: 'custom', label: '自定义日期' },
]

const visible = computed({
  get: () => props.modelValue,
  set: (value: boolean) => emit('update:modelValue', value),
})

watch(
  () => props.modelValue,
  (open) => {
    if (!open) return
    choice.value = '3'
    customDate.value = ''
  },
)

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

function toDateText(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** 顺延基准：未过期 ⇒ 当前到期日；已过期/无到期日 ⇒ 此刻。 */
function baseDate(): Date {
  const now = new Date()
  const until = props.user?.valid_until
  if (!until) return now
  const expiry = new Date(until)
  if (Number.isNaN(expiry.getTime())) return now
  return expiry.getTime() > now.getTime() ? expiry : now
}

function addMonths(base: Date, months: number): Date {
  const d = new Date(base)
  d.setMonth(d.getMonth() + months)
  return d
}

/** 提交前的最终到期时刻；自定义日期解释为当天结束。 */
function targetDate(): Date | null {
  if (choice.value === 'custom') {
    if (!customDate.value) return null
    const d = new Date(`${customDate.value}T23:59:59`)
    return Number.isNaN(d.getTime()) ? null : d
  }
  return addMonths(baseDate(), Number(choice.value))
}

const preview = computed(() => {
  const target = targetDate()
  if (!target) return '请选择日期'
  return `延至 ${toDateText(target)}`
})

async function submit() {
  const target = targetDate()
  if (!target) {
    ElMessage.warning('请先选择有效日期')
    return
  }
  if (target.getTime() <= Date.now()) {
    ElMessage.warning('有效期必须晚于当前时间')
    return
  }
  if (!props.user) return
  saving.value = true
  try {
    await api.put(`/auth/users/${props.user.id}/`, { valid_until: target.toISOString() })
    ElMessage.success('有效期已更新')
    emit('saved')
    visible.value = false
  } catch {
    // 401/400/网络错误由 axios 拦截器统一 toast；弹窗保留输入便于修正
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <el-dialog
    v-model="visible"
    title="延期有效期"
    width="460px"
    :close-on-click-modal="false"
    append-to-body
    class="extend-validity-dialog"
  >
    <div class="extend-body">
      <p class="extend-hint">
        账号 <strong>{{ user?.username }}</strong> 当前有效期：
        {{ user?.valid_until ? toDateText(new Date(user.valid_until)) : '不限（无到期日）' }}
      </p>
      <p class="extend-tip">
        预设月份从当前到期日顺延；已过期账号从此刻起算。自定义日期覆盖到当天 23:59。
      </p>

      <el-radio-group v-model="choice" class="extend-choices">
        <el-radio-button
          v-for="preset in PRESETS"
          :key="preset.value"
          :value="preset.value"
        >
          {{ preset.label }}
        </el-radio-button>
      </el-radio-group>

      <div v-if="choice === 'custom'" class="extend-custom">
        <span data-testid="extend-custom-date">
          <el-date-picker
            v-model="customDate"
            type="date"
            placeholder="选择新的到期日"
            value-format="YYYY-MM-DD"
          />
        </span>
      </div>

      <p class="extend-preview" data-testid="extend-preview">{{ preview }}</p>
    </div>

    <template #footer>
      <el-button @click="visible = false">取消</el-button>
      <el-button type="primary" :loading="saving" @click="submit">确认延期</el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.extend-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.extend-hint {
  margin: 0;
  color: var(--text);
}

.extend-tip {
  margin: 0;
  color: var(--text-2);
  font-size: var(--p-fs-dense);
  line-height: 1.6;
}

.extend-choices {
  flex-wrap: wrap;
}

.extend-custom {
  display: flex;
  align-items: center;
}

.extend-preview {
  margin: 0;
  color: var(--text-2);
  font-size: var(--p-fs-dense);
}

/* 与 UserFormDialog 同款：teleport 到 body 后页面 scoped 规则够不到，这里按原值接手。 */
:deep(.el-input__wrapper) {
  background-color: var(--bg);
  border-radius: 8px;
  box-shadow: 0 0 0 1px var(--border-2) inset;
}

:deep(.el-button) {
  border-radius: 8px;
}
</style>
