<template>
  <div class="user-row-actions">
    <el-tooltip :content="labels.detail" placement="top">
      <el-button
        text
        circle
        size="small"
        :aria-label="labels.detail"
        data-testid="user-action-detail"
        @click="emit('detail')"
      ><el-icon><View /></el-icon></el-button>
    </el-tooltip>
    <el-tooltip :content="labels.edit" placement="top">
      <el-button
        text
        circle
        size="small"
        :aria-label="labels.edit"
        data-testid="user-action-edit"
        @click="emit('edit')"
      ><el-icon><Edit /></el-icon></el-button>
    </el-tooltip>
    <!-- 禁用/启用共一颗：图标按当前状态翻（停用 ⇒ CircleClose，启用 ⇒ CircleCheck），
         可访问名同步翻（禁用/启用）。不能停用自己时置灰，原因走原生 title ——
         禁用的 el-button 不派发鼠标事件，EP tooltip 不会弹。 -->
    <el-tooltip :content="toggleLabel" placement="top">
      <el-button
        text
        circle
        size="small"
        :aria-label="toggleLabel"
        data-testid="user-action-toggle"
        :disabled="isSelf"
        :title="isSelf ? labels.selfGuard : undefined"
        @click="emit('toggle')"
      ><el-icon><CircleClose v-if="user.is_active" /><CircleCheck v-else /></el-icon></el-button>
    </el-tooltip>
    <el-tooltip :content="labels.reset" placement="top">
      <el-button
        text
        circle
        size="small"
        :aria-label="labels.reset"
        data-testid="user-action-reset"
        @click="emit('reset')"
      ><el-icon><Key /></el-icon></el-button>
    </el-tooltip>
    <!-- 「解锁」只在锁定行出现（与改造前的 v-if 同义）：未锁定时按它只会吃一发
         无意义请求，而锁定态本来就从 lockout_until 一眼可见。 -->
    <el-tooltip v-if="locked" :content="labels.unlock" placement="top">
      <el-button
        text
        circle
        size="small"
        :aria-label="labels.unlock"
        data-testid="user-action-unlock"
        @click="emit('unlock')"
      ><el-icon><Unlock /></el-icon></el-button>
    </el-tooltip>
    <el-tooltip :content="labels.extend" placement="top">
      <el-button
        text
        circle
        size="small"
        :aria-label="labels.extend"
        data-testid="user-action-extend"
        :disabled="user.role === 'administrator'"
        :title="user.role === 'administrator' ? labels.adminExtend : undefined"
        @click="emit('extend')"
      ><el-icon><Calendar /></el-icon></el-button>
    </el-tooltip>
    <el-tooltip :content="labels.delete" placement="top">
      <el-button
        text
        circle
        size="small"
        type="danger"
        :aria-label="labels.delete"
        data-testid="user-action-delete"
        :disabled="isSelf"
        :title="isSelf ? labels.selfGuard : undefined"
        @click="emit('delete')"
      ><el-icon><Delete /></el-icon></el-button>
    </el-tooltip>
  </div>
</template>

<script setup lang="ts">
/**
 * 用户管理「操作」列的纯图标按钮组（2026-11-29 Task 10）。
 *
 * 为什么要抽成组件：`UserManagement.vue` 改造前 421 行（600 行硬约束，机械 owner 是
 * `scripts/line-limit.mjs`），一排按钮各带 tooltip 的模板塞回表格里会同时顶高行数
 * 与单文件职责。本组件只负责图标、可读名、disabled 与发事件；确认弹窗、接口调用
 * 仍留在父页。
 *
 * 定位契约：`data-testid="user-action-{detail|edit|toggle|reset|unlock|extend|delete}"`。
 * 文字按钮改成图标后 `getByText('编辑')` 一类的旧选择器全部失效；其余六颗的定位属性由
 * 既有 `e2e/admin/*.spec.ts` 钉住，`detail` 目前只有行布局用例覆盖「渲染出盒子」，
 * 交互由 T12 的详情抽屉用例接手钉住。
 * `aria-label` 与 tooltip 同词（同一份 `labels` 常量喂两处，不会漂），
 * 供读屏与 tooltip 用例共用。
 *
 * 颜色只用 EP 语义：`text` + `circle` 让按钮走 `--el-button-text-color`，删除那颗加
 * `type="danger"` 走 `--el-color-danger`。此处**不写任何颜色字面量**，两套主题都由
 * EP 主题文件接管。
 */
import { computed } from 'vue'
import {
  Calendar, CircleCheck, CircleClose, Delete, Edit, Key, Unlock, View,
} from '@element-plus/icons-vue'

const props = defineProps<{
  /** 该行用户（只取本组件要判的字段，父页的完整 User 结构体有更多字段） */
  user: {
    role: string
    is_active: boolean
    lockout_until: string | null
  }
  /** 是否当前登录账号自己（不能停用/删除自己，后端 _guard_lockout 是权威守卫） */
  isSelf: boolean
}>()

const emit = defineEmits<{
  detail: []
  edit: []
  extend: []
  reset: []
  unlock: []
  toggle: []
  delete: []
}>()

/** tooltip 与 aria-label 的唯一来源：两处引用同一个常量，改文案不会只改一半。 */
const labels = {
  detail: '查看个人数据',
  edit: '编辑',
  extend: '延期',
  reset: '重置密码',
  unlock: '解锁',
  disable: '禁用',
  enable: '启用',
  delete: '删除',
  selfGuard: '不能禁用或删除自己的账号',
  adminExtend: '管理员账号不受有效期限制',
} as const

const toggleLabel = computed(() => (props.user.is_active ? labels.disable : labels.enable))

/**
 * 锁定判据与父页 `isLocked` 是同一条（`lockout_until` 未过期）：
 * 本组件只用它决定「解锁」图标出不出，父页仍按自己那份算 KPI 与状态列 ——
 * 改口径时两处一起改（父页那份在 UserManagement.vue 的 isLocked）。
 */
const locked = computed(() => {
  if (!props.user.lockout_until) return false
  return new Date(props.user.lockout_until) > new Date()
})
</script>

<style scoped>
.user-row-actions {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 2px;
}

/* EP 给相邻按钮 12px 的左外边距：7 颗 24px 圆钮 + 6 份 12px = 240px，
   加上单元格左右内距 24px 就会把 220px 的列顶出折行 —— 间距统一交给上面的 gap。 */
.user-row-actions :deep(.el-button + .el-button) {
  margin-left: 0;
}

/* 父页那条 :deep(.el-button){border-radius:8px}（adminUserFormWiring.spec.ts 还钉着
   它必须存在）会把圆形按钮变成 8px 圆角方块：本组件的选择器多一个类，优先级更高，
   把 50% 扳回来。 */
.user-row-actions :deep(.el-button.is-circle) {
  border-radius: 50%;
}
</style>
