<template>
  <!-- 活动历史：props `userId` 为 null/缺省 = 本人（/personal/activity/），
       否则走管理员跨用户只读接口（/personal/admin/users/<id>/activity/）。 -->
  <section class="activity-timeline" data-testid="activity-timeline">
    <header class="activity-timeline__head">
      <h3 class="activity-timeline__title">活动历史</h3>
      <el-select
        v-model="action"
        class="activity-timeline__filter"
        data-testid="activity-filter"
        @change="load"
      >
        <el-option label="全部动作" value="" />
        <el-option
          v-for="(label, code) in ACTION_LABELS"
          :key="code"
          :label="label"
          :value="code"
        />
      </el-select>
    </header>

    <div v-loading="loading" class="activity-timeline__body">
      <template v-if="groups.length">
        <section
          v-for="group in groups"
          :key="group.day"
          class="activity-day"
          data-testid="activity-day"
        >
          <h4 class="activity-day__head">{{ group.day }}</h4>
          <ul class="activity-day__rows">
            <li
              v-for="row in group.rows"
              :key="row.id"
              class="activity-row"
              data-testid="activity-row"
            >
              <span class="activity-row__action">{{ actionLabel(row.action) }}</span>
              <span class="activity-row__sep" aria-hidden="true">·</span>
              <span class="activity-row__subject" :title="row.subject_name">
                {{ row.subject_name || '—' }}
              </span>
            </li>
          </ul>
        </section>
        <!-- 后端 1000 行上限：截断是唯一信号，不说出来的话用户会以为这就是全部历史 -->
        <p v-if="truncated" class="activity-timeline__hint">仅显示最近 1000 条记录</p>
      </template>
      <Empty
        v-else-if="!loading"
        :description="errored ? '活动历史加载失败，请稍后重试' : '暂无活动记录'"
      />
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onActivated, onMounted, ref, watch } from 'vue'

import {
  getAdminUserActivity,
  getMyActivity,
  type ActivityPage,
  type ActivityQuery,
  type ActivityRow,
} from '../../../api/personal'
import Empty from '../../../components/common/Empty.vue'
import { ACTION_LABELS } from '../constants'
import { actionLabel } from '../labels'
import { groupActivityByDay } from '../personal-utils'

/** 回看天数：后端默认 30、钳 1–30；页面不提供天数控件，先按后端默认口径取。 */
const ACTIVITY_DAYS = 30

const props = withDefaults(defineProps<{ userId?: number | null }>(), {
  userId: null,
})

const action = ref('')
const rows = ref<ActivityRow[]>([])
const truncated = ref(false)
const loading = ref(false)
const errored = ref(false)

const groups = computed(() => groupActivityByDay(rows.value))

/** 请求序号：切用户/切筛选时只认最后一次响应，先发的那条晚回来不许写进新视图。 */
let seq = 0

async function load() {
  const token = ++seq
  loading.value = true
  errored.value = false
  try {
    const params: ActivityQuery = {}
    if (action.value) params.action = action.value
    params.days = ACTIVITY_DAYS
    let page: ActivityPage
    if (props.userId === null) {
      page = await getMyActivity(params)
    } else {
      page = await getAdminUserActivity(props.userId, params)
    }
    if (token !== seq) return
    rows.value = page.results
    truncated.value = page.truncated
  } catch {
    if (token !== seq) return
    errored.value = true
    rows.value = []
    truncated.value = false
  } finally {
    if (token === seq) loading.value = false
  }
}

watch(() => props.userId, load)
onMounted(load)

// keep-alive：首次挂载已经 load 过，只给「再次激活」补刷新（做完分析回个人中心要看见当天新行）。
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
.activity-timeline {
  display: flex;
  flex-direction: column;
  gap: var(--p-space-3);
  padding: var(--p-space-4);
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 12px;
  box-shadow: var(--shadow-sm);
}

.activity-timeline__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--p-space-3);
}

.activity-timeline__title {
  margin: 0;
  color: var(--text);
  font-size: var(--p-fs-lead);
  font-weight: 600;
}

.activity-timeline__filter {
  width: 160px;
}

.activity-timeline__body {
  min-height: 120px;
}

.activity-day + .activity-day {
  margin-top: var(--p-space-4);
}

.activity-day__head {
  margin: 0 0 var(--p-space-2);
  color: var(--text-2);
  font-size: var(--p-fs-dense);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  letter-spacing: 0.3px;
}

.activity-day__rows {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: var(--p-space-1);
}

.activity-row {
  display: flex;
  align-items: baseline;
  gap: var(--p-space-2);
  padding: var(--p-space-2) var(--p-space-3);
  border-bottom: 1px solid var(--border);
  color: var(--text);
  font-size: var(--p-fs-small);
}

.activity-row:last-child {
  border-bottom: none;
}

.activity-row__action {
  flex-shrink: 0;
  color: var(--text-2);
}

.activity-row__sep {
  flex-shrink: 0;
  color: var(--text-3);
}

.activity-row__subject {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--font-mono);
}

.activity-timeline__hint {
  margin: var(--p-space-2) 0 0;
  color: var(--text-2);
  font-size: var(--p-fs-dense);
}
</style>
