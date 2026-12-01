<template>
  <el-popover
    trigger="click"
    placement="bottom-start"
    :width="380"
    popper-class="dp-exclusion-rules-popper"
  >
    <template #reference>
      <button
        type="button"
        class="exclusion-trigger"
        data-testid="exclusion-rules-trigger"
      >
        <el-icon aria-hidden="true"><Filter /></el-icon> 排除数据 ({{ rules.length }})
      </button>
    </template>
    <div class="exclusion-panel" data-exclusion-panel>
      <div class="exclusion-title">排除数据</div>
      <el-input
        v-model="serialText"
        type="textarea"
        :rows="2"
        data-exclusion-serials
        placeholder="序列号，逗号/空格/换行分隔"
      />
      <button
        type="button"
        class="exclusion-btn"
        data-testid="exclusion-add-serials"
        @click="addSerials"
      >
        排除序列号
      </button>
      <div class="exclusion-row">
        <span class="exclusion-param">{{ currentParam || '未选择测试项' }}</span>
        <el-input v-model="loText" size="small" data-exclusion-lo placeholder="下限" />
        <span>~</span>
        <el-input v-model="hiText" size="small" data-exclusion-hi placeholder="上限" />
        <button
          type="button"
          class="exclusion-btn"
          data-testid="exclusion-add-range"
          :disabled="!currentParam"
          @click="addRange"
        >
          排除范围
        </button>
      </div>
      <div class="exclusion-quick">
        <span class="exclusion-quick__label">快速选择 Fail</span>
        <button
          type="button"
          class="exclusion-btn"
          data-testid="exclusion-fail-below"
          :disabled="!canBelow"
          :title="canBelow ? `排除 ${currentParam} < Min 的芯片` : limitHint"
          @click="addLimitFail('below')"
        >
          排除 &lt; Min
        </button>
        <button
          type="button"
          class="exclusion-btn"
          data-testid="exclusion-fail-above"
          :disabled="!canAbove"
          :title="canAbove ? `排除 ${currentParam} > Max 的芯片` : limitHint"
          @click="addLimitFail('above')"
        >
          排除 &gt; Max
        </button>
        <button
          type="button"
          class="exclusion-btn"
          data-testid="exclusion-fail-any"
          :disabled="!canAny"
          :title="canAny ? `排除 ${currentParam} 全部 Fail 的芯片` : limitHint"
          @click="addLimitFail('any')"
        >
          排除全部 Fail
        </button>
      </div>
      <div v-if="limitHint" class="exclusion-hint">{{ limitHint }}</div>
      <div v-if="validationError" class="exclusion-error">{{ validationError }}</div>
      <div v-if="rules.length" class="exclusion-rules">
        <span
          v-for="(rule, i) in rules"
          :key="i"
          class="exclusion-chip"
          data-exclusion-rule
        >
          {{ exclusionLabel(rule) }}
          <button type="button" aria-label="删除排除规则" @click="remove(i)">
            <el-icon aria-hidden="true"><Close /></el-icon>
          </button>
        </span>
      </div>
      <div v-else class="exclusion-empty">暂无排除规则</div>
      <div class="exclusion-foot">当前规则已排除 {{ excludedCount }} 行</div>
      <div class="exclusion-help">
        仅影响当前文件分析计算；切测试项保留，切文件/换账号清空；不修改源文件。
      </div>
      <button
        v-if="rules.length"
        type="button"
        class="exclusion-clear"
        data-testid="exclusion-clear"
        @click="emit('update:rules', [])"
      >
        全部清除
      </button>
    </div>
  </el-popover>
</template>

<script setup lang="ts">
/**
 * 排除规则面板（popover + chip 列表），单文件分析页顶部的「排除数据」入口。
 *
 * 组件**不持有规则**：规则存在单文件 tab 的 store（`exclusionRules`），本组件
 * 只把 UI 动作翻成 `update:rules` 事件，与 `DataFilterSection` 的 v-model 家族一致
 * （lessons R5：状态单一所有者，不在子组件留快照）。
 *
 * 三类输入：
 *  - 序列号文本域：空白/中英文逗号分隔，`parseSerialInput` 去重保序；
 *  - 当前参数的值域：上下限任一留空 = 该侧无界，`createRangeRule` 负责校验；
 *  - chip 上的 × / 「全部清除」：按序号删或整体清空。
 *
 * 底部「已排除 N 行」来自后端 `excluded_row_count`（排除后、其它筛选前的行数差），
 * 前端不自己数——规则对行的映射只有后端（含序列列 dtype 归一）知道。
 */
import { computed, ref } from 'vue'
import { Close, Filter } from '@element-plus/icons-vue'
import {
  appendExclusionRule, createLimitFailRule, createRangeRule, exclusionLabel,
  parseSerialInput, removeExclusionAt,
  type ExclusionRule, type LimitFailSide, type ParamLimits,
} from '../exclusionRules'

const props = withDefaults(defineProps<{
  rules: ExclusionRule[]
  currentParam?: string
  excludedCount?: number
  /** 当前测试项的规格限（来自直方图响应）；null = 尚未加载 */
  paramLimits?: ParamLimits | null
}>(), { currentParam: '', excludedCount: 0, paramLimits: null })

const emit = defineEmits<{ 'update:rules': [rules: ExclusionRule[]] }>()
const serialText = ref('')
const loText = ref('')
const hiText = ref('')
const validationError = ref('')

const canBelow = computed(
  () => !!props.currentParam && props.paramLimits?.min != null,
)
const canAbove = computed(
  () => !!props.currentParam && props.paramLimits?.max != null,
)
const canAny = computed(() => canBelow.value || canAbove.value)
const limitHint = computed(() => {
  if (!props.currentParam) return '请先选择测试项'
  if (!props.paramLimits) return '限值加载中…'
  if (!canAny.value) return '该测试项没有有效 Min/Max'
  return ''
})

function addSerials() {
  const serials = parseSerialInput(serialText.value)
  if (!serials.length) { validationError.value = '请输入至少一个序列号'; return }
  validationError.value = ''
  emit('update:rules', appendExclusionRule(props.rules, { kind: 'serials', serials }))
  serialText.value = ''
}

function addRange() {
  const result = createRangeRule(props.currentParam, loText.value, hiText.value)
  if ('error' in result) { validationError.value = result.error; return }
  validationError.value = ''
  emit('update:rules', appendExclusionRule(props.rules, result.rule))
  loText.value = ''
  hiText.value = ''
}

function addLimitFail(side: LimitFailSide) {
  const result = createLimitFailRule(props.currentParam, side)
  if ('error' in result) { validationError.value = result.error; return }
  validationError.value = ''
  emit('update:rules', appendExclusionRule(props.rules, result.rule))
}

function remove(index: number) {
  emit('update:rules', removeExclusionAt(props.rules, index))
}
</script>

<style scoped>
/* 只用语义 token（--bg-2/--border-2/--text/--text-2/--error-2/--brand 在 light 与
   night 各有取值），不写夜间专用块：两套主题自动成立（lessons R7①）。 */
.exclusion-trigger {
  border: 1px solid var(--border-2); background: var(--bg-2); color: var(--text-2);
  border-radius: 4px; height: 24px; padding: 0 8px;
  font-size: var(--p-fs-dense); cursor: pointer;
}
.exclusion-trigger:hover { color: var(--brand); border-color: var(--brand); }
.exclusion-panel { display: flex; flex-direction: column; gap: 8px; }
.exclusion-title { font-weight: 600; color: var(--text); font-size: var(--p-fs-dense); }
.exclusion-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.exclusion-param { font-size: var(--p-fs-dense); color: var(--text-2); }
.exclusion-btn, .exclusion-clear {
  border: 1px solid var(--border-2); background: var(--bg-2); color: var(--text);
  border-radius: 4px; padding: 4px 8px; font-size: var(--p-fs-dense); cursor: pointer;
}
.exclusion-btn:disabled { opacity: .5; cursor: default; }
.exclusion-quick { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.exclusion-quick__label { font-size: var(--p-fs-micro); color: var(--text-2); }
.exclusion-hint { font-size: var(--p-fs-micro); color: var(--text-3); }
.exclusion-error { color: var(--error-2); font-size: var(--p-fs-micro); }
.exclusion-rules { display: flex; flex-wrap: wrap; gap: 6px; }
.exclusion-chip {
  display: inline-flex; align-items: center; gap: 4px; padding: 2px 6px;
  border-radius: 4px; background: color-mix(in srgb, var(--brand) 10%, transparent);
  color: var(--text); font-size: var(--p-fs-micro);
}
.exclusion-chip button { border: 0; background: transparent; color: var(--text-2); cursor: pointer; }
.exclusion-empty, .exclusion-foot, .exclusion-help { font-size: var(--p-fs-micro); color: var(--text-2); }
.exclusion-clear { align-self: flex-start; }
</style>
