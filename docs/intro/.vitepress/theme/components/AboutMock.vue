<script setup lang="ts">
import { ref } from 'vue'
import MockFrame from './MockFrame.vue'
import { toast } from '../useUi'

const open = ref(true)
const shell = ref<'Electron' | '浏览器'>('Electron')
const platform = ref('Windows')
const version = '1.0.0-rc.1'
const commit = 'v' + version
const buildDate = '2026-11-28'
function close() {
  open.value = false
  toast('关于对话框已关闭（演示）')
}
function reopen() { open.value = true }
</script>

<template>
  <MockFrame title="关于 LQ-DataPrase">
    <div v-if="open" class="about-dialog">
      <div class="about-head"><span class="logo">LQ</span><div><b>LQ-DataPrase</b><small>ATE 量产数据分析平台</small></div></div>
      <div class="demo-control"><span class="m-label">运行环境演示</span><select v-model="shell" class="m-select"><option>Electron</option><option>浏览器</option></select><select v-model="platform" class="m-select"><option>Windows</option><option>macOS</option><option>Linux</option></select></div>
      <dl>
        <div><dt>版本</dt><dd>v{{ version }}</dd></div>
        <div><dt>构建</dt><dd>{{ commit }} · {{ buildDate }}</dd></div>
        <div><dt>运行环境</dt><dd>{{ shell }} · {{ platform }}</dd></div>
      </dl>
      <div class="people"><b>项目人员（介绍书致谢，不属于应用对话框字段）</b><span>开发者：zhuliqun</span><span>捐赠者：hezhoujie、duanzhiwei</span></div>
      <div class="m-toolbar" style="justify-content:flex-end"><button class="m-btn" @click="close">关闭</button></div>
    </div>
    <div v-else class="closed"><span class="tag ok">已关闭</span><p>真实应用关闭后回到原页面，不清除登录或当前工作。</p><button class="m-btn" @click="reopen">重新打开</button></div>
    <div class="m-foot">版本、构建提交与日期来自同一构建注入源；环境由 Electron 桥接或浏览器 User Agent 判断。</div>
  </MockFrame>
</template>

<style scoped>
.about-dialog { max-width: 430px; margin: 0 auto; padding: 18px; border: 1px solid var(--vp-c-border); border-radius: 10px; background: var(--vp-c-bg); }
.about-head { display: flex; align-items: center; gap: 10px; }
.logo { display: grid; place-items: center; width: 34px; height: 34px; border-radius: 8px; background: var(--vp-c-brand-soft); color: var(--vp-c-brand-1); font-weight: 800; }
.about-head div { display: grid; gap: 3px; }
.about-head small { color: var(--vp-c-text-2); }
.demo-control { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 14px 0; }
dl { display: grid; gap: 9px; margin: 0; font-size: 12px; }
dl div { display: flex; justify-content: space-between; gap: 16px; }
dt { color: var(--vp-c-text-2); }
dd { margin: 0; font-variant-numeric: tabular-nums; text-align: right; }
.people { display: grid; gap: 5px; margin-top: 16px; padding-top: 12px; border-top: 1px solid var(--vp-c-border); color: var(--vp-c-text-2); font-size: 12px; }
.closed { max-width: 430px; margin: 0 auto; text-align: center; color: var(--vp-c-text-2); font-size: 12px; }
</style>
