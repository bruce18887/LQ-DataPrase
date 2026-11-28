<template>
  <el-dialog
    v-model="visible"
    title="关于 LQ-DataPrase"
    width="360px"
    align-center
    append-to-body
    class="app-about-dialog"
  >
    <div class="about-body">
      <div class="about-title">
        <AppLogo :size="28" class="about-logo" data-test="app-logo" />
        <span>LQ-DataPrase</span>
      </div>
      <div class="about-sub">ATE 量产数据分析平台</div>

      <dl class="about-meta">
        <div class="about-row">
          <dt>版本</dt>
          <dd>v{{ APP_VERSION }}</dd>
        </div>
        <div class="about-row">
          <dt>构建</dt>
          <dd>{{ BUILD_COMMIT }} · {{ BUILD_DATE }}</dd>
        </div>
        <div class="about-row">
          <dt>运行环境</dt>
          <dd>{{ isElectronEnv() ? 'Electron' : '浏览器' }} · {{ getPlatformLabel() }}</dd>
        </div>
      </dl>

      <section class="about-people" aria-labelledby="about-people-title">
        <h3 id="about-people-title" class="about-section-title">项目人员</h3>
        <dl class="about-meta">
          <div class="about-row">
            <dt>开发者</dt>
            <dd>zhuliqun</dd>
          </div>
          <div class="about-row">
            <dt>捐赠者</dt>
            <dd><span>hezhoujie</span><span class="about-name-sep">、</span><span>duanzhiwei</span></dd>
          </div>
        </dl>
      </section>
    </div>
    <template #footer>
      <el-button size="small" @click="close">关闭</el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { onMounted, onUnmounted } from 'vue'
import { useAboutDialog } from '../../composables/useAboutDialog'
import { APP_VERSION, BUILD_COMMIT, BUILD_DATE, getPlatformLabel, isElectronEnv } from '../../utils/version'
import AppLogo from './AppLogo.vue'

const { visible, close } = useAboutDialog()

// Electron 菜单 Help → About LQ-DataPrase 打开对话框
let unsubscribe: (() => void) | null = null

onMounted(() => {
  if (window.electronAPI?.onMenuAbout) {
    unsubscribe = window.electronAPI.onMenuAbout(() => {
      visible.value = true
    })
  }
})

onUnmounted(() => {
  unsubscribe?.()
})
</script>

<style scoped>
.about-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.about-title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: var(--p-fs-title);
  font-weight: 700;
  color: var(--text);
}

.about-logo {
  color: var(--brand);
}

.about-sub {
  font-size: var(--p-fs-dense);
  color: var(--text-2);
  margin-bottom: 4px;
}

.about-meta {
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.about-row {
  display: flex;
  justify-content: space-between;
  font-size: var(--p-fs-small);
}

.about-row dt {
  color: var(--text-2);
}

.about-row dd {
  margin: 0;
  color: var(--text);
  font-variant-numeric: tabular-nums;
  text-align: right;
  overflow-wrap: anywhere;
}

.about-people {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-top: 12px;
  border-top: 1px solid var(--border-2);
}

.about-section-title {
  margin: 0;
  font-size: var(--p-fs-small);
  font-weight: 600;
  color: var(--text);
}
</style>
