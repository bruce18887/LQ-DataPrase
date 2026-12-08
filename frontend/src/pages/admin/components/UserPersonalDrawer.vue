<template>
  <!-- 用户管理「详情」抽屉（2026-12-09 T11）：只做容器与身份，三块面板原样复用
       `pages/personal/components/` 下的 ActivityTimeline / ArtifactsTable / StoragePanel。
       面板内部各自 watch `userId` 并自取数据，本组件不重复请求。
       ProfileCard 刻意不复用（T10 裁决）：它读的是 auth.user，放进管理员抽屉会把
       管理员自己的资料显示成被查看用户的资料；身份信息由标题里的 username 承担。 -->
  <el-drawer
    v-model="visible"
    :title="title"
    size="900px"
    append-to-body
    destroy-on-close
    data-testid="user-personal-drawer"
    class="user-personal-drawer"
  >
    <!-- userId 为 null 时整块不渲染：三块面板对 null 的语义是「本人」，
         若把管理员自己的活动/产物画进别人的抽屉，就是一次身份错位。 -->
    <div v-if="userId !== null" class="user-personal-drawer__body">
      <el-tabs v-model="activeTab" class="user-personal-drawer__tabs">
        <!-- lazy：打开抽屉先只取活动页签的数据，另两页签首次激活时才挂载取数。 -->
        <el-tab-pane label="活动历史" name="activity" lazy>
          <ActivityTimeline :user-id="userId" />
        </el-tab-pane>
        <el-tab-pane label="作业产物" name="artifacts" lazy>
          <ArtifactsTable :user-id="userId" />
        </el-tab-pane>
        <el-tab-pane label="存储与配额" name="storage" lazy>
          <StoragePanel :user-id="userId" :is-admin="true" />
        </el-tab-pane>
      </el-tabs>
    </div>
  </el-drawer>
</template>

<script setup lang="ts">
/**
 * 管理员查看目标用户个人数据的抽屉。
 *
 * 与 `ExtendValidityDialog.vue` 同款 `v-model` 范式（`modelValue`→`update:modelValue`
 * 换成 `visible`→`update:visible`，父页用 `v-model:visible` 绑定）。
 *
 * `destroy-on-close`：抽屉每次打开都重建三块面板 ⇒ 面板 onMounted 必然重新取数，
 * 同一个人关掉再打开也不会看到上次的旧快照（面板只 watch userId，不感知 visible）。
 *
 * 数据口径全部留在面板与 api/personal.ts，本文件不写任何请求与配额换算。
 */
import { computed, ref, watch } from 'vue'

import ActivityTimeline from '../../personal/components/ActivityTimeline.vue'
import ArtifactsTable from '../../personal/components/ArtifactsTable.vue'
import StoragePanel from '../../personal/components/StoragePanel.vue'

const props = defineProps<{
  /** 抽屉显隐（`v-model:visible`） */
  visible: boolean
  /** 目标用户 id；null 时抽屉内不渲染面板（面板对 null 的语义是「本人」） */
  userId: number | null
  /** 目标用户名，只用于标题 */
  username: string
}>()

const emit = defineEmits<{
  'update:visible': [value: boolean]
}>()

const visible = computed({
  get: () => props.visible,
  set: (value: boolean) => emit('update:visible', value),
})

const activeTab = ref('activity')

const title = computed(() =>
  props.username ? `${props.username} 的个人数据` : '个人数据',
)

/** 每次打开都回默认页签：上一个人留在「存储与配额」的上下文不该延续到下一个。 */
watch(
  () => props.visible,
  (open) => {
    if (open) activeTab.value = 'activity'
  },
)
</script>

<style scoped>
.user-personal-drawer__body {
  padding: var(--p-space-4);
}

/* EP 的 .el-tabs__content 默认 overflow:hidden，会把面板卡片的 --shadow-sm 在四边裁掉；
   面板自身负责内部滚动，这里放开裁剪只影响阴影。颜色全部交给全局 .el-drawer 主题层。 */
.user-personal-drawer__tabs :deep(.el-tabs__content) {
  overflow: visible;
}
</style>
