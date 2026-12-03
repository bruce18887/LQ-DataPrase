<template>
  <el-dialog
    :model-value="visible"
    title="编辑文件信息"
    width="520px"
    :close-on-click-modal="false"
    @update:model-value="emit('update:visible', $event)"
  >
    <el-alert
      title="文件名仅改显示名，不改磁盘文件名；留空表示自动/待修复。手动填写优先，数据修复只填空。"
      type="info"
      :closable="false"
      class="file-info-alert"
    />
    <el-form label-width="72px" @submit.prevent>
      <el-form-item label="显示名">
        <el-input
          v-model="displayName"
          :placeholder="displayNamePlaceholder"
          maxlength="255"
          data-testid="file-info-display-name"
        />
      </el-form-item>
      <el-form-item label="产品">
        <el-input
          v-model="productCode"
          :placeholder="productPlaceholder"
          maxlength="32"
          data-testid="file-info-product"
        />
      </el-form-item>
      <el-form-item label="阶段">
        <!-- 输入框里是**覆盖值**本身，不是派生出的有效阶段：留空才回退自动识别值，
             回退结果只出现在 placeholder（见下方 stagePlaceholder）。 -->
        <el-input
          v-model="stage"
          :placeholder="stagePlaceholder"
          maxlength="16"
          data-testid="file-info-stage"
        />
      </el-form-item>
    </el-form>
    <template #footer>
      <el-button @click="emit('update:visible', false)">取消</el-button>
      <el-button
        type="primary"
        :loading="saving"
        data-testid="file-info-save"
        @click="submit"
      >保存</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
/**
 * 文件信息编辑弹窗（B4）：显示名 / 产品 / 阶段覆盖三个手动列。
 *
 * 口径（与后端 `DataFileSerializer` 的 `validate_*` 对齐）：
 * - 三个字段都「留空 = 交还自动口径」，空串原样发出才算清除（载荷构造见
 *   `../composables/fileInfo.ts`，T2 钉着空串与去空白/大写的契约）；
 * - 显示名只改展示，绝不改磁盘文件名 —— 顶部 alert 对用户明说这一条；
 * - 失败不在这里造第二条提示：axios 拦截器已经 toast 过一次，重复弹等于同一个
 *   故障两次出声。这里只保留弹窗（用户改动不丢）并复位 `saving`。
 *
 * 主题：全部走 EP 组件与语义 token，无十六进制颜色，dark/light 自动跟随。
 */
import { computed, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { datafilesApi } from '../../../api/datafiles'
import { buildFileInfoPayload } from '../composables/fileInfo'

const props = defineProps<{
  visible: boolean
  /** 当前编辑的行（关闭时宿主可能仍是上一次的值，故每次打开时重新初始化） */
  file: any
}>()

const emit = defineEmits<{
  'update:visible': [value: boolean]
  saved: []
}>()

const displayName = ref('')
const productCode = ref('')
const stage = ref('')
const saving = ref(false)

const displayNamePlaceholder = computed(
  () => `留空使用原名：${props.file?.filename ?? ''}`,
)
const productPlaceholder = computed(
  () => `当前：${props.file?.product_code || '未识别'}`,
)
const stagePlaceholder = computed(
  () => `自动识别：${props.file?.stage || '无'}`,
)

function resetFromFile() {
  displayName.value = props.file?.display_name || ''
  productCode.value = props.file?.product_code || ''
  stage.value = props.file?.stage_override || ''
}

watch(() => props.visible, (open) => {
  if (open) resetFromFile()
})

async function submit() {
  if (!props.file || saving.value) return
  saving.value = true
  try {
    await datafilesApi.updateFileInfo(
      props.file.id,
      buildFileInfoPayload({
        displayName: displayName.value,
        productCode: productCode.value,
        stage: stage.value,
      }),
    )
    ElMessage.success('文件信息已更新')
    emit('saved')
    emit('update:visible', false)
  } catch {
    // 拦截器已弹错误 toast；这里什么都不做 —— 弹窗留着让用户改完重试。
  } finally {
    saving.value = false
  }
}
</script>

<style scoped>
.file-info-alert {
  margin-bottom: 14px;
}
</style>
