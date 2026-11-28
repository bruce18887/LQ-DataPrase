<script setup lang="ts">
import { computed, ref } from 'vue'
import MockFrame from './MockFrame.vue'
import { toast } from '../useUi'

const props = defineProps<{ firstRun?: boolean }>()
type Mode = 'local' | 'remote'
const saved = ref<{ mode: Mode; url: string }>({ mode: 'local', url: '' })
const mode = ref<Mode>('local')
const serverUrl = ref('')
const error = ref('')
const saving = ref(false)
const browserMode = ref(false)
const unreachable = ref(false)
const restarted = ref(false)

const canSave = computed(() => !browserMode.value && !saving.value)
function loadSaved() {
  mode.value = saved.value.mode
  serverUrl.value = saved.value.url
  error.value = ''
  unreachable.value = false
  restarted.value = false
}
function validateUrl(raw: string): string | null {
  const value = raw.trim()
  if (!value) return '请填写服务器地址，例如 http://10.0.0.9:8000'
  let parsed: URL
  try { parsed = new URL(value) } catch { return '地址格式无法解析：需要带 http:// 或 https:// 前缀' }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '只支持 http/https 地址'
  if (!parsed.hostname) return '地址里缺少主机名'
  if (parsed.username || parsed.password) return '地址中不能包含用户名或密码'
  return null
}
function normalizeUrl(raw: string) {
  const parsed = new URL(raw.trim())
  const path = parsed.pathname.replace(/\/+$/, '')
  const port = parsed.port ? `:${parsed.port}` : ''
  return `${parsed.protocol}//${parsed.hostname}${port}${path}`
}
function save() {
  error.value = ''
  restarted.value = false
  if (browserMode.value) {
    error.value = '浏览器形态无法切换连接方式，请直接访问服务器地址。'
    return
  }
  if (mode.value === 'remote') {
    const invalid = validateUrl(serverUrl.value)
    if (invalid) { error.value = invalid; return }
  }
  saving.value = true
  window.setTimeout(() => {
    saving.value = false
    saved.value = { mode: mode.value, url: mode.value === 'remote' ? normalizeUrl(serverUrl.value) : '' }
    restarted.value = true
    toast(props.firstRun ? '已按所选方式保存，正在启动（演示）' : '已保存，正在重启以切换后端（演示）')
  }, 260)
}
</script>

<template>
  <MockFrame title="选择这台机器的连接方式">
    <div class="connect-demo">
      <div class="demo-control">
        <span class="tag info">{{ props.firstRun ? '首次运行 · 决定以后连哪个后端' : '当前连接设置' }}</span>
        <span class="grow"></span>
        <label class="m-label"><input v-model="browserMode" type="checkbox"> 模拟浏览器形态</label>
      </div>
      <div v-if="unreachable" class="intro-note warn">
        <b>上次配置的服务器连不上</b>
        <p>地址 {{ saved.url }} 无响应。可以先重试，或改回「本机模式」马上开始工作。</p>
        <button class="m-btn" @click="unreachable = false">重试</button>
      </div>
      <div class="mode-grid">
        <label class="mode-card" :class="{ on: mode === 'local' }"><input v-model="mode" type="radio" value="local"><span><b>本机模式</b><small>在这台电脑上内嵌运行分析后端，数据与算力留在本机。</small></span></label>
        <label class="mode-card" :class="{ on: mode === 'remote' }"><input v-model="mode" type="radio" value="remote"><span><b>连接服务器</b><small>界面仍在这个窗口，数据与算力在局域网服务器。</small></span></label>
      </div>
      <div v-if="mode === 'remote'" class="url-row">
        <input v-model="serverUrl" class="m-input" placeholder="http://10.0.0.9:8000" aria-label="服务器地址" @keyup.enter="save">
        <button v-if="saved.mode === 'remote' && saved.url" class="m-btn" @click="unreachable = !unreachable">{{ unreachable ? '收起不可达演示' : '模拟服务器不可达' }}</button>
      </div>
      <p v-if="error" class="form-error" role="alert">{{ error }}</p>
      <p v-else-if="mode === 'remote'" class="hint">填完整地址（含 http:// 或 https:// 与端口）。填错不会弄坏配置，连不上时会回到本页。</p>
      <div class="intro-note warn"><b>两边历史不互通：</b>本机与服务器各自保存分析历史、批报告和数据；正反切换都不会迁移或合并。</div>
      <div v-if="browserMode" class="m-foot">浏览器没有 Electron 桥接：请直接访问服务器地址，需要本机内嵌模式时运行桌面客户端。</div>
      <div v-if="restarted" class="intro-note ok">已保存（演示）。真实应用此时会重启，再按新后端进入登录页。</div>
      <div class="m-toolbar">
        <button class="m-btn pri" :disabled="!canSave" @click="save">{{ saving ? '保存中…' : props.firstRun ? '开始使用' : '保存并重启' }}</button>
        <button v-if="!props.firstRun" class="m-btn" :disabled="saving" @click="loadSaved">放弃修改</button>
        <span class="m-label">{{ props.firstRun ? '首次选择不会先创建本机数据库' : '保存后必须重启，不能热切换' }}</span>
      </div>
      <div class="m-foot">主进程是地址校验的唯一判据；本复刻只演示交互，不写连接配置、不重启真实应用。</div>
    </div>
  </MockFrame>
</template>

<style scoped>
.connect-demo { max-width: 650px; margin: 0 auto; }
.demo-control { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-bottom: 12px; }
.mode-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; margin: 12px 0; }
.mode-card { display: flex; align-items: flex-start; gap: 10px; padding: 14px; border: 1px solid var(--vp-c-border); border-radius: 10px; background: var(--vp-c-bg-soft); }
.mode-card.on { border-color: var(--vp-c-brand-1); }
.mode-card span { display: grid; gap: 5px; }
.mode-card small { color: var(--vp-c-text-2); line-height: 1.5; }
.url-row { display: flex; flex-wrap: wrap; gap: 8px; margin: 10px 0; }
.url-row .m-input { flex: 1; min-width: 240px; }
.form-error { color: var(--intro-err); font-size: 12px; }
.hint { color: var(--vp-c-text-2); font-size: 12px; line-height: 1.6; }
.intro-note p { margin: 6px 0; }
@media (max-width: 620px) { .mode-grid { grid-template-columns: 1fr; } }
</style>
