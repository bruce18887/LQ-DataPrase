<script setup lang="ts">
import { reactive, ref } from 'vue'
import MockFrame from './MockFrame.vue'
import { toast } from '../useUi'

const profile = reactive({ displayName: '演示用户', email: 'demo.user@example.invalid' })
const password = reactive({ oldPassword: '', newPassword: '', confirmPassword: '' })
const profileError = ref('')
const passwordError = ref('')
const savingProfile = ref(false)
const changingPassword = ref(false)
const showOld = ref(false)
const showNew = ref(false)
const showConfirm = ref(false)
const failProfile = ref(false)
const failPassword = ref(false)
const loggedOut = ref(false)

function saveProfile() {
  if (savingProfile.value) return
  profileError.value = ''
  if (profile.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(profile.email.trim())) {
    profileError.value = '邮箱格式不正确'
    return
  }
  savingProfile.value = true
  window.setTimeout(() => {
    savingProfile.value = false
    if (failProfile.value) { profileError.value = '资料保存失败，请稍后重试'; return }
    profile.displayName = profile.displayName.trim()
    profile.email = profile.email.trim()
    toast('资料已保存（演示）· 顶栏显示名同步更新')
  }, 260)
}
function changePassword() {
  if (changingPassword.value) return
  passwordError.value = ''
  if (!password.oldPassword) return passwordError.value = '请输入当前密码'
  if (password.oldPassword === 'wrong') return passwordError.value = '当前密码不正确'
  if (password.newPassword.length < 8) return passwordError.value = '新密码至少 8 位'
  if (password.newPassword !== password.confirmPassword) return passwordError.value = '两次输入的新密码不一致'
  changingPassword.value = true
  window.setTimeout(() => {
    changingPassword.value = false
    if (failPassword.value) { passwordError.value = '密码修改失败，请稍后重试'; return }
    password.oldPassword = ''
    password.newPassword = ''
    password.confirmPassword = ''
    loggedOut.value = true
    toast('密码已修改（演示）· 当前登录已失效，请重新登录', 'warn')
  }, 260)
}
function loginAgain() { loggedOut.value = false; toast('已回到登录态（演示）· 真实应用需输入新密码') }
</script>

<template>
  <MockFrame title="个人资料 · 账号自助服务">
    <div v-if="loggedOut" class="loggedout"><span class="tag warn">登录已失效</span><p>密码修改成功后，当前会话立即退出。真实应用会回到登录页，请使用新密码重新登录。</p><button class="m-btn pri" @click="loginAgain">模拟重新登录</button></div>
    <div v-else>
      <div class="demo-control"><span class="m-label">失败态演示</span><label class="m-label"><input v-model="failProfile" type="checkbox"> 下次保存资料失败</label><label class="m-label"><input v-model="failPassword" type="checkbox"> 下次改密失败</label></div>
      <div class="account-grid">
        <section><h4>基本信息</h4>
          <div class="setrow"><span class="sl"><b>用户名</b></span><input class="m-input" value="DEMO_USER" disabled style="flex:1"></div>
          <div class="setrow"><span class="sl"><b>角色</b></span><input class="m-input" value="用户（只读）" disabled style="flex:1"></div>
          <div class="setrow"><span class="sl"><b>显示名</b><span>显示在顶栏，最多 150 字</span></span><input v-model="profile.displayName" class="m-input" maxlength="150" style="flex:1"></div>
          <div class="setrow"><span class="sl"><b>邮箱</b><span>可留空；非空时校验格式</span></span><input v-model="profile.email" class="m-input" autocomplete="email" style="flex:1"></div>
          <p v-if="profileError" class="err">{{ profileError }}</p><button class="m-btn pri" :disabled="savingProfile" @click="saveProfile">{{ savingProfile ? '保存中…' : '保存资料' }}</button>
        </section>
        <section><h4>修改密码</h4><p class="hint">当前密码输入 wrong 可演示「当前密码不正确」。新密码至少 8 位；成功后当前登录立即失效。</p>
          <div class="setrow"><span class="sl"><b>当前密码</b></span><input v-model="password.oldPassword" :type="showOld ? 'text' : 'password'" class="m-input" autocomplete="current-password" style="flex:1"><button class="m-btn" @click="showOld = !showOld">{{ showOld ? '隐藏' : '显示' }}</button></div>
          <div class="setrow"><span class="sl"><b>新密码</b></span><input v-model="password.newPassword" :type="showNew ? 'text' : 'password'" class="m-input" autocomplete="new-password" style="flex:1"><button class="m-btn" @click="showNew = !showNew">{{ showNew ? '隐藏' : '显示' }}</button></div>
          <div class="setrow"><span class="sl"><b>确认新密码</b></span><input v-model="password.confirmPassword" :type="showConfirm ? 'text' : 'password'" class="m-input" autocomplete="new-password" style="flex:1"><button class="m-btn" @click="showConfirm = !showConfirm">{{ showConfirm ? '隐藏' : '显示' }}</button></div>
          <p v-if="passwordError" class="err">{{ passwordError }}</p><button class="m-btn" :disabled="changingPassword" @click="changePassword">{{ changingPassword ? '修改中…' : '修改密码' }}</button>
        </section>
      </div>
    </div>
    <div class="m-foot">显示名与邮箱提交前 trim；失败保留表单。所有数据均为 DEMO 合成内容，复刻不会保存密码或连接真实账号系统。</div>
  </MockFrame>
</template>

<style scoped>
.account-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 24px; }
.account-grid section { min-width: 0; }
h4 { margin: 0 0 8px; color: var(--vp-c-brand-1); font-size: 14px; }
.demo-control { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-bottom: 12px; }
.hint { margin: 0 0 8px; color: var(--vp-c-text-2); font-size: 12px; line-height: 1.6; }
.err { color: var(--intro-err); font-size: 12px; margin: 6px 0; }
.loggedout { max-width: 520px; margin: 8px auto; text-align: center; color: var(--vp-c-text-2); font-size: 13px; line-height: 1.7; }
.loggedout .m-btn { margin: 8px auto; }
@media (max-width: 760px) { .account-grid { grid-template-columns: 1fr; } }
</style>
