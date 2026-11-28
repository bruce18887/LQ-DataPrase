<script setup lang="ts">
import { computed, ref } from 'vue'
import MockFrame from './MockFrame.vue'
import { toast } from '../useUi'

type Scenario = 'success' | 'missing' | 'unknown_user' | 'password' | 'disabled' | 'locked' | 'network' | 'timeout' | 'server' | 'unknown'
const user = ref('')
const pass = ref('')
const visible = ref(false)
const loading = ref(false)
const scenario = ref<Scenario>('password')
const remaining = ref(4)
const result = ref<{ category: string; message: string; hint?: string } | null>(null)

const messages: Record<Scenario, { category: string; message: string; hint?: string }> = {
  success: { category: '登录成功', message: '演示登录成功，真实应用将进入仪表板。' },
  missing: { category: '缺少凭据', message: '请填写用户名和密码', hint: '对应 API code：missing_credentials' },
  unknown_user: { category: '用户名不存在', message: '用户名不存在，请确认后重试', hint: '对应 API code：user_not_found' },
  password: { category: '密码错误', message: '密码错误，请重试', hint: '对应 API code：invalid_credentials' },
  disabled: { category: '账号禁用', message: '账号已被禁用，请联系管理员', hint: '对应 API code：account_disabled' },
  locked: { category: '账号锁定', message: '登录失败次数过多，账号已被锁定', hint: '请在 15 分钟后重试' },
  network: { category: '网络错误', message: '无法连接服务器，请确认网络正常', hint: '请求没有收到服务器响应' },
  timeout: { category: '请求超时', message: '服务器响应超时，请检查网络后重试', hint: '对应 Axios code：ECONNABORTED' },
  server: { category: '服务器异常', message: '服务器异常，请稍后重试', hint: '服务器返回 5xx 或非结构化响应' },
  unknown: { category: '未知错误', message: '登录失败，请稍后重试', hint: '未识别的响应或异常' },
}
const isWarning = computed(() => ['network', 'timeout', 'server'].includes(scenario.value))

function go() {
  if (loading.value) return
  let current = scenario.value
  if (!user.value.trim() || !pass.value) current = 'missing'
  if (current === 'password') {
    remaining.value = Math.max(0, remaining.value - 1)
    if (remaining.value === 0) current = 'locked'
  }
  if (current === 'success') remaining.value = 4
  loading.value = true
  result.value = null
  window.setTimeout(() => {
    loading.value = false
    const info = messages[current]
    result.value = current === 'password'
      ? { ...info, hint: `（还剩 ${remaining.value} 次尝试机会）` }
      : info
    if (current === 'success') toast('登录成功（演示）· 顶栏随后显示账号与角色')
    else toast(result.value.message, isWarning.value ? 'warn' : 'err')
  }, 280)
}
</script>

<template>
  <MockFrame title="登录页">
    <div class="login-demo">
      <div class="demo-control">
        <span class="m-label">演示结果</span>
        <select v-model="scenario" class="m-select" aria-label="选择登录错误分类">
          <option value="success">登录成功</option>
          <option value="missing">缺少凭据</option>
          <option value="unknown_user">用户名不存在</option>
          <option value="password">密码错误 / 剩余次数</option>
          <option value="disabled">账号已被禁用</option>
          <option value="locked">账号已锁定</option>
          <option value="network">网络不通</option>
          <option value="timeout">请求超时</option>
          <option value="server">服务器异常</option>
          <option value="unknown">未知错误</option>
        </select>
      </div>
      <div class="setrow"><span class="sl"><b>用户名</b><span>管理员创建的账号</span></span><input v-model="user" class="m-input" autocomplete="username" placeholder="请输入用户名" style="flex:1"></div>
      <div class="setrow"><span class="sl"><b>密码</b><span>默认隐藏，可切换显隐</span></span>
        <input v-model="pass" :type="visible ? 'text' : 'password'" class="m-input" autocomplete="current-password" placeholder="请输入密码" style="flex:1">
        <button class="m-btn" type="button" :aria-label="visible ? '隐藏密码' : '显示密码'" @click="visible = !visible">{{ visible ? '隐藏' : '显示' }}</button>
      </div>
      <div class="m-toolbar"><span class="m-label">已发布版本 登录表单没有「记住我」。</span><span class="grow"></span><button class="m-btn pri" :disabled="loading" @click="go">{{ loading ? '登录中…' : '登 录' }}</button></div>
      <div v-if="result" class="login-result" :class="isWarning ? 'warn' : 'err'" role="status">
        <b>{{ result.category }}</b><span>{{ result.message }}</span><span v-if="result.hint" class="hint">{{ result.hint }}</span>
      </div>
      <div class="m-foot">连续 5 次密码失败会锁定 15 分钟；成功、失败、禁用与锁定都会写入操作审计。本复刻不发送真实登录请求。</div>
    </div>
  </MockFrame>
</template>

<style scoped>
.login-demo { max-width: 560px; margin: 0 auto; }
.demo-control { display: flex; align-items: center; gap: 10px; margin-bottom: 12px; }
.login-result { display: grid; gap: 4px; margin-top: 12px; padding: 12px; border: 1px solid currentColor; border-radius: 8px; font-size: 12px; }
.login-result.err { color: var(--intro-err); }
.login-result.warn { color: var(--intro-warn); }
.login-result .hint { opacity: .85; }
</style>
