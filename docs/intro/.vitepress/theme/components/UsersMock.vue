<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import MockFrame from './MockFrame.vue'
import { UM_SEED } from '../data'
import { toast } from '../useUi'

interface DemoUser { u: string; disp: string; email: string; role: string; active: boolean; locked: boolean; cr: string; last: string; self: boolean }
const users = ref<DemoUser[]>(UM_SEED.map(u => ({ ...u, email: u.u === 'admin' ? 'admin@example.invalid' : `${u.u}@example.invalid` })))
const emit = defineEmits<{ audit: [ev: string, op: string, tg: string, d: string] }>()
const kpi = computed(() => [users.value.length, users.value.filter(u => u.active && !u.locked).length, users.value.filter(u => u.locked).length, users.value.filter(u => u.role === 'administrator').length])
const formVisible = ref(false)
const formMode = ref<'create' | 'edit'>('create')
const editing = ref<DemoUser | null>(null)
const formError = ref('')
const showPassword = ref(false)
const form = reactive({ username: '', password: '', display_name: '', email: '', role: 'user' })
const deleteTarget = ref<DemoUser | null>(null)
const resetTarget = ref<DemoUser | null>(null)
const resetPassword = ref('')
const resetError = ref('')

function audit(ev: string, tg: string, d: string) { emit('audit', ev, 'admin', tg, d) }
function hasOtherActiveAdmin(target: DemoUser) { return users.value.some(u => u !== target && u.role === 'administrator' && u.active) }
function guardAdminLoss(target: DemoUser, role: string, active: boolean) {
  if (target.role === 'administrator' && target.active && !(role === 'administrator' && active) && !hasOtherActiveAdmin(target)) {
    toast('系统必须保留至少一个启用的管理员', 'err')
    return false
  }
  return true
}
function openForm(user?: DemoUser) {
  editing.value = user || null
  formMode.value = user ? 'edit' : 'create'
  Object.assign(form, user ? { username: user.u, password: '', display_name: user.disp, email: user.email, role: user.role } : { username: '', password: '', display_name: '', email: '', role: 'user' })
  formError.value = ''
  showPassword.value = false
  formVisible.value = true
}
function submitForm() {
  formError.value = ''
  if (formMode.value === 'create') {
    const username = form.username.trim()
    if (!username) return formError.value = '请输入用户名'
    if (users.value.some(u => u.u === username)) return formError.value = '用户名已存在'
    if (form.password.length < 8) return formError.value = '密码至少 8 位'
    users.value.push({ u: username, disp: '', email: '', role: form.role, active: true, locked: false, cr: '2026-11-23 10:00', last: '—', self: false })
    audit('创建账号', username, `role=${form.role}`)
    toast('账号已创建（演示）')
  } else if (editing.value) {
    const email = form.email.trim()
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return formError.value = '邮箱格式不正确'
    if (!guardAdminLoss(editing.value, form.role, editing.value.active)) return
    editing.value.disp = form.display_name.trim()
    editing.value.email = email
    editing.value.role = form.role
    audit('更新账号', editing.value.u, `display_name=${editing.value.disp}，email=${editing.value.email || '—'}，role=${editing.value.role}`)
    toast('账号已更新（演示）')
  }
  formVisible.value = false
}
function toggle(user: DemoUser) {
  if (user.self) return toast('不能禁用或删除自己的账号', 'err')
  if (!guardAdminLoss(user, user.role, !user.active)) return
  user.active = !user.active
  audit('更新账号', user.u, `is_active=${user.active}`)
  toast(`${user.u} ${user.active ? '已启用' : '已禁用'}（演示）`, user.active ? '' : 'warn')
}
function unlock(user: DemoUser) {
  user.locked = false
  audit('账号解锁', user.u, 'login_attempts=0，lockout_until=null')
  toast(`${user.u} 已解锁（演示）· 禁用状态不随解锁改变`)
}
function openReset(user: DemoUser) { resetTarget.value = user; resetPassword.value = ''; resetError.value = '' }
function submitReset() {
  if (!resetTarget.value) return
  if (resetPassword.value.length < 8) return resetError.value = '密码至少 8 位'
  resetTarget.value.locked = false
  audit('管理员重置密码', resetTarget.value.u, 'lockout_cleared=true')
  toast(`已重置 ${resetTarget.value.u} 的密码（演示）· 请告知其登录后修改`)
  resetTarget.value = null
}
function askDelete(user: DemoUser) { if (!user.self) deleteTarget.value = user }
function confirmDelete() {
  const user = deleteTarget.value
  if (!user || user.self || !guardAdminLoss(user, user.role, false)) return
  users.value = users.value.filter(u => u !== user)
  audit('删除账号', user.u, '不可逆删除')
  toast(`已删除 ${user.u}（演示）· 真实应用没有撤销`, 'warn')
  deleteTarget.value = null
}
</script>

<template>
  <MockFrame title="用户管理">
    <div class="m-strip"><div class="sc"><div class="v">{{ kpi[0] }}</div><div class="l">总用户</div></div><div class="sc"><div class="v">{{ kpi[1] }}</div><div class="l">活跃</div></div><div class="sc"><div class="v">{{ kpi[2] }}</div><div class="l">锁定</div></div><div class="sc"><div class="v">{{ kpi[3] }}</div><div class="l">管理员</div></div></div>
    <div class="m-toolbar"><span class="m-label">角色仅 user / administrator；活跃 = 启用且未锁定。</span><span class="grow"></span><button class="m-btn pri" @click="openForm()">新增账号</button></div>
    <div class="m-table-wrap"><table class="m-table"><thead><tr><th>用户名</th><th>显示名</th><th>角色</th><th>状态</th><th>创建时间</th><th>最后登录</th><th>操作</th></tr></thead><tbody>
      <tr v-for="u in users" :key="u.u"><td><b>{{ u.u }}</b> <span v-if="u.self" class="tag info">当前</span></td><td>{{ u.disp || '—' }}</td><td><span class="tag" :class="u.role === 'administrator' ? 'warn' : 'mut'">{{ u.role === 'administrator' ? '管理员' : '用户' }}</span></td><td><span v-if="u.locked" class="tag err">locked</span><span v-else-if="u.active" class="tag ok">active</span><span v-else class="tag mut">disabled</span></td><td class="num">{{ u.cr }}</td><td class="num">{{ u.last }}</td><td class="ops"><button class="m-btn" @click="openForm(u)">编辑</button><button class="m-btn" :disabled="u.self" :title="u.self ? '不能禁用或删除自己的账号' : ''" @click="toggle(u)">{{ u.active ? '禁用' : '启用' }}</button><button class="m-btn" @click="openReset(u)">重置密码</button><button v-if="u.locked" class="m-btn" @click="unlock(u)">解锁</button><button class="m-btn danger" :disabled="u.self" :title="u.self ? '不能禁用或删除自己的账号' : ''" @click="askDelete(u)">删除</button></td></tr>
      <tr v-if="!users.length"><td colspan="7" class="empty">暂无用户</td></tr>
    </tbody></table></div>
    <div class="m-foot">真实列表自动跟随分页取全，最多 50 页；截断时警告统计可能偏小。删除确认后不可撤销；不能操作自己，也不能移除最后一个启用管理员。</div>

    <div v-if="formVisible" class="mock-modal" role="dialog" aria-modal="true" :aria-label="formMode === 'create' ? '新增账号' : '编辑账号'">
      <div class="modal-card"><b>{{ formMode === 'create' ? '新增账号' : '编辑账号' }}</b>
        <template v-if="formMode === 'create'"><label>用户名<input v-model="form.username" class="m-input" autocomplete="off"></label><label>密码<div class="password-row"><input v-model="form.password" :type="showPassword ? 'text' : 'password'" class="m-input" minlength="8" autocomplete="new-password"><button class="m-btn" @click="showPassword = !showPassword">{{ showPassword ? '隐藏' : '显示' }}</button></div></label></template>
        <template v-else><label>用户名<input :value="form.username" class="m-input" disabled></label><label>显示名<input v-model="form.display_name" class="m-input" maxlength="150"></label><label>邮箱<input v-model="form.email" class="m-input" placeholder="可留空" autocomplete="email"></label></template>
        <label>角色<select v-model="form.role" class="m-select"><option value="user">用户</option><option value="administrator">管理员</option></select></label>
        <p v-if="formError" class="form-error">{{ formError }}</p>
        <div class="m-toolbar"><button class="m-btn" @click="formVisible = false">取消</button><span class="grow"></span><button class="m-btn pri" @click="submitForm">{{ formMode === 'create' ? '创建' : '保存' }}</button></div>
      </div>
    </div>
    <div v-if="resetTarget" class="mock-modal" role="dialog" aria-modal="true" aria-label="重置密码"><div class="modal-card"><b>重置密码 · {{ resetTarget.u }}</b><label>新密码（至少 8 位）<input v-model="resetPassword" type="password" class="m-input" minlength="8" autocomplete="new-password"></label><p class="hint">重置会清除锁定状态并吊销该用户的刷新令牌；不会启用被禁用账号。</p><p v-if="resetError" class="form-error">{{ resetError }}</p><div class="m-toolbar"><button class="m-btn" @click="resetTarget = null">取消</button><span class="grow"></span><button class="m-btn pri" @click="submitReset">重置</button></div></div></div>
    <div v-if="deleteTarget" class="mock-modal" role="dialog" aria-modal="true" aria-label="确认删除账号"><div class="modal-card"><b>确认删除账号</b><p>确定删除用户 <strong>{{ deleteTarget.u }}</strong>？真实应用中不可逆，没有撤销。</p><div class="m-toolbar"><button class="m-btn" @click="deleteTarget = null">取消</button><span class="grow"></span><button class="m-btn danger" @click="confirmDelete">删除</button></div></div></div>
  </MockFrame>
</template>

<style scoped>
.ops { white-space: nowrap; }
.ops .m-btn { padding: 2px 6px; }
.empty { text-align: center; color: var(--vp-c-text-2); padding: 20px; }
.mock-modal { position: fixed; z-index: 30; inset: 0; display: grid; place-items: center; padding: 20px; background: rgb(0 0 0 / 38%); }
.modal-card { width: min(430px, 100%); display: grid; gap: 12px; padding: 18px; border: 1px solid var(--vp-c-border); border-radius: 10px; background: var(--vp-c-bg); box-shadow: 0 18px 50px rgb(0 0 0 / 24%); }
.modal-card label { display: grid; gap: 5px; color: var(--vp-c-text-2); font-size: 12px; }
.password-row { display: flex; gap: 7px; }
.password-row .m-input { flex: 1; }
.form-error { color: var(--intro-err); font-size: 12px; }
.hint { margin: 0; color: var(--vp-c-text-2); font-size: 12px; line-height: 1.6; }
</style>
