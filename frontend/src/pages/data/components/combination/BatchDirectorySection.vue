<template>
  <div class="batch-directory-wrap">
    <section
      v-if="unassociated.length"
      class="unassociated-batches"
      data-testid="unassociated-batches"
    >
      <header class="unassociated-header">
        <strong>未关联批次组合</strong>
        <span>{{ unassociated.length }} 个批次</span>
      </header>
      <div
        v-for="dir in unassociated"
        :key="dir.name"
        class="unassociated-row"
      >
        <span class="unassociated-name">{{ dir.name }} · {{ dir.file_count }} 个文件</span>
        <el-button
          size="small"
          :loading="creating === dir.name"
          data-testid="batch-create-combination"
          @click="createCombination(dir)"
        >创建批次组合</el-button>
      </div>
    </section>

    <el-collapse class="batch-directory-section" data-testid="batch-directory-section">
      <el-collapse-item name="source-directories" title="来源批次目录（ZIP / SFTP）">
        <BatchDataTab
          :active-file-id="activeFileId"
          @file-selected="emit('file-selected', $event)"
          @import-success="onBatchChanged"
          @changed="onBatchChanged"
        />
      </el-collapse-item>
    </el-collapse>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { ElMessage } from 'element-plus'
import { combinationsApi } from '../../../../api/combinations'
import { datafilesApi, type BatchDirInfo } from '../../../../api/datafiles'
import type { DataCombination } from '../../../../types'
import BatchDataTab from '../BatchDataTab.vue'

defineProps<{
  activeFileId?: number
}>()

const emit = defineEmits<{
  'file-selected': [id: number]
  /**
   * 来源批次这边有一次落地生效的变化（导入 / 删目录 / 删批次 / 删子批次 / 移出 / 新建批次组合）。
   * 事件名从 `import-success` 换成 `changed`：F3 之后它不再只代表「导入成功」，而父级
   * （`CombinationDataTab`）要的是「该重拉一份组合快照了」这个语义。
   */
  'changed': []
  'combination-created': [combination: DataCombination]
}>()

const dirs = ref<BatchDirInfo[]>([])
const creating = ref('')

const unassociated = computed(() =>
  dirs.value.filter((dir) => dir.registered && dir.combination_id == null),
)

async function loadDirs() {
  try {
    const { data } = await datafilesApi.listBatchDirs()
    dirs.value = Array.isArray(data) ? data : []
  } catch {
    dirs.value = []
  }
}

/** 子组件那边写成功了：先把自己这份「未关联批次组合」名单重拉，再往父级冒泡 */
async function onBatchChanged() {
  await loadDirs()
  emit('changed')
}

async function createCombination(dir: BatchDirInfo) {
  if (creating.value) return
  creating.value = dir.name
  try {
    const { data } = await combinationsApi.create({
      kind: 'batch',
      batch_name: dir.name,
    })
    ElMessage.success(`已为批次「${dir.name}」创建批次组合`)
    emit('combination-created', data)
    await loadDirs()
    emit('changed')
  } catch {
    // 错误 toast 由 axios 拦截器统一处理
  } finally {
    creating.value = ''
  }
}

onMounted(loadDirs)

defineExpose({ loadDirs })
</script>

<style scoped>
.batch-directory-wrap {
  display: grid;
  gap: var(--p-space-3);
  margin-top: var(--p-space-5);
}

.unassociated-batches {
  padding: var(--p-space-3);
  border: 1px solid var(--border-2);
  border-radius: var(--p-radius-md);
  /* 比 --bg-2 更淡：与统计带/工作台卡的 --card 底衔接，不再抢视觉重量 */
  background: color-mix(in srgb, var(--bg-2) 60%, var(--card));
}

.unassociated-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--p-space-3);
  margin-bottom: var(--p-space-2);
  color: var(--text-2);
  font-size: var(--p-fs-dense);
}

.unassociated-header strong {
  color: var(--text);
  font-size: var(--p-fs-small);
  font-weight: var(--p-fw-semibold);
}

.unassociated-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--p-space-3);
  padding: var(--p-space-2) 0;
  border-top: 1px solid var(--border-2);
  font-size: var(--p-fs-dense);
}

.unassociated-name {
  min-width: 0;
  color: var(--text);
  overflow-wrap: anywhere;
}

.batch-directory-section {
  border: 1px solid var(--border-2);
  border-radius: var(--p-radius-md);
  background: color-mix(in srgb, var(--bg-2) 60%, var(--card));
}

/* 卡头字号已在本轮目标档位（--p-fs-small），这里只锁住不再回涨到 base。 */
.batch-directory-section :deep(.el-collapse-item__header) {
  min-height: var(--p-space-10);
  padding: 0 var(--p-space-3);
  color: var(--text);
  font-size: var(--p-fs-small);
  font-weight: var(--p-fw-semibold);
  border-bottom-color: var(--border-2);
}

.batch-directory-section :deep(.el-collapse-item__content) {
  padding: var(--p-space-3);
}

.batch-directory-section :deep(.el-collapse-item__wrap) {
  border-bottom-color: var(--border-2);
}
</style>
