<template>
  <GridBackground>
    <div class="force-container" data-testid="force-password-page">
      <div class="force-card">
        <div class="logo-section">
          <AppLogo :size="56" class="logo-icon" data-test="app-logo" />
        </div>

        <h1 class="force-title">请修改密码</h1>
        <p class="force-subtitle">{{ reasonText }}</p>

        <p v-if="accountLabel" class="force-account">
          当前账号：<span class="force-account-name">{{ accountLabel }}</span>
        </p>

        <el-form
          ref="formRef"
          :model="form"
          :rules="rules"
          label-position="top"
          class="force-form"
          @submit.prevent="handleSubmit"
        >
          <el-form-item label="当前密码" prop="oldPassword">
            <el-input
              v-model="form.oldPassword"
              type="password"
              size="large"
              name="old-password"
              autocomplete="current-password"
              show-password
              data-testid="force-old-password"
            />
          </el-form-item>
          <el-form-item label="新密码" prop="newPassword">
            <el-input
              v-model="form.newPassword"
              type="password"
              size="large"
              name="new-password"
              autocomplete="new-password"
              show-password
              data-testid="force-new-password"
            />
          </el-form-item>
          <el-form-item label="确认新密码" prop="confirmPassword">
            <el-input
              v-model="form.confirmPassword"
              type="password"
              size="large"
              name="confirm-password"
              autocomplete="new-password"
              show-password
              data-testid="force-confirm-password"
            />
          </el-form-item>

          <el-button
            type="primary"
            size="large"
            native-type="submit"
            class="force-submit"
            :loading="submitting"
            data-testid="force-submit"
          >
            {{ submitting ? '提交中…' : '修改密码并重新登录' }}
          </el-button>
        </el-form>

        <p
          v-if="error"
          class="force-error"
          aria-live="polite"
          data-testid="force-error"
        >{{ error }}</p>

        <p class="force-hint">
          修改成功后当前会话会被登出，请使用新密码重新登录。
        </p>

        <div class="force-footer">
          <button
            type="button"
            class="force-logout"
            data-testid="force-logout"
            @click="handleLogout"
          >退出登录</button>
        </div>
      </div>
    </div>
  </GridBackground>
</template>

<script setup lang="ts">
/**
 * 强制改密页（spec 2026-11-28 §3.8）。
 *
 * 判定权在路由守卫与 axios 拦截器：后端 gate 对除
 * change-password/profile/refresh/logout/avatar 外的一切请求回 403
 * `password_change_required`，所以这一页只有三个字段 + 一次 POST 可用，
 * 没有任何业务请求可发。
 *
 * 成功后**主动清会话**再回登录页：后端会吊销 refresh token（views.py
 * ChangePasswordView），旧 access 虽然还在 TTL 内，但留在 localStorage 里
 * 只会让下一次请求摸到一个已被登出的账号。
 */
import { computed, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage, type FormInstance, type FormRules } from 'element-plus'

import AppLogo from '../../components/common/AppLogo.vue'
import GridBackground from '../../components/common/GridBackground.vue'
import { authApi } from '../../api/auth'
import { useAuthStore } from '../../stores/auth'
import { formatError } from '../../utils/error'

const router = useRouter()
const auth = useAuthStore()

const formRef = ref<FormInstance>()
const submitting = ref(false)
const error = ref('')

const form = reactive({
  oldPassword: '',
  newPassword: '',
  confirmPassword: '',
})

const rules: FormRules = {
  oldPassword: [{ required: true, message: '请输入当前密码', trigger: 'blur' }],
  newPassword: [
    { required: true, message: '请输入新密码', trigger: 'blur' },
    // 与后端 PasswordChangeSerializer 的 min_length=8 对齐；口令强度（相似度/常见口令）
    // 仍在后端判，前端只挡「明显填不动」的那一档。
    { min: 8, message: '密码至少 8 位', trigger: 'blur' },
  ],
  confirmPassword: [
    { required: true, message: '请再次输入新密码', trigger: 'blur' },
    {
      validator: (_rule, value: string, callback) => {
        if (value !== form.newPassword) callback(new Error('两次输入的新密码不一致'))
        else callback()
      },
      trigger: 'blur',
    },
  ],
}

const reasonText = computed(() => {
  const reason = auth.user?.password_change_reason
  // 后端 `password_change_reason` 只下发码（apps/accounts/lifecycle.py 的
  // `password_gate_reason` 返回 first_login / expired），天数在服务端
  // `settings.ACCOUNT_PASSWORD_MAX_AGE_DAYS = 180`（config/settings/base.py:206），
  // 前端不复制这个常量，用「约 6 个月」表达；改后端阈值时这句话不会变成硬编码谎言。
  if (reason === 'expired') return '密码已超过约 6 个月未更新，请设置新密码后才能继续使用系统。'
  if (reason === 'first_login') return '首次登录必须修改初始密码后才能继续使用系统。'
  return '当前账号需要修改密码后才能继续使用系统。'
})

const accountLabel = computed(() => auth.user?.display_name || auth.user?.username || '')

async function handleSubmit() {
  const valid = await formRef.value?.validate().catch(() => false)
  if (!valid) return

  submitting.value = true
  error.value = ''
  try {
    await authApi.changePassword(
      {
        old_password: form.oldPassword,
        new_password: form.newPassword,
        confirm_password: form.confirmPassword,
      },
      // silent：失败文案写在本页的内联提示里（下面 catch），不让拦截器再弹一条。
      { silent: true },
    )
    ElMessage.success('密码已修改，请使用新密码重新登录')
    auth.clearSession()
    await router.replace({ name: 'Login', query: { reason: 'password_changed' } })
  } catch (e: unknown) {
    error.value = formatError(e, '修改密码失败，请稍后重试')
  } finally {
    submitting.value = false
  }
}

/**
 * 强制页的退路：不想现在改密（或口令不是自己设的）也要能离开。
 *
 * 这一页除了 change-password / profile / logout 之外没有可用端点，所以「退出」
 * 只能走 `auth.logout()`（清内存态 + localStorage，并顺手吊销 refresh token），
 * 然后 **replace** 回登录页 —— 用 push 会把只剩一具空壳的强制页留在历史里，
 * 浏览器后退又落回一个既不能改密也不能干活的页面。
 */
function handleLogout() {
  auth.logout()
  router.replace({ name: 'Login' })
}
</script>

<style scoped>
.force-container {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 100vh;
  padding: 20px;
}

.force-card {
  width: 100%;
  max-width: 440px;
  padding: 40px 36px;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 12px;
  box-shadow: var(--shadow-lg);
  position: relative;
  z-index: 1;
}

.logo-section {
  display: flex;
  justify-content: center;
  margin-bottom: 16px;
}

.logo-icon {
  color: var(--brand);
}

.force-title {
  margin: 0 0 8px;
  text-align: center;
  font-size: var(--p-fs-hero);
  font-weight: 800;
  color: var(--text);
}

.force-subtitle {
  margin: 0 0 12px;
  text-align: center;
  font-size: var(--p-fs-base);
  line-height: 1.6;
  color: var(--warn);
}

.force-account {
  margin: 0 0 20px;
  text-align: center;
  font-size: var(--p-fs-small);
  color: var(--text-2);
}

.force-account-name {
  color: var(--text);
  font-weight: 600;
}

.force-form :deep(.el-form-item__label) {
  color: var(--text-2);
  padding-bottom: 4px;
}

.force-form :deep(.el-input__wrapper) {
  background-color: var(--bg);
  border: 1px solid var(--border-2);
  border-radius: 8px;
  box-shadow: none;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}

.force-form :deep(.el-input__wrapper:hover) {
  border-color: var(--brand);
}

.force-form :deep(.el-input__wrapper.is-focus) {
  border-color: var(--brand);
  box-shadow: 0 0 0 3px var(--focus-ring);
}

.force-form :deep(.el-input__inner) {
  color: var(--text);
  font-size: var(--p-fs-base);
}

.force-submit {
  width: 100%;
  height: 44px;
  margin-top: 4px;
  background: var(--grad-brand);
  border: none;
  border-radius: 8px;
  color: var(--on-brand);
  font-size: var(--p-fs-base);
  font-weight: 600;
  letter-spacing: 1px;
}

.force-error {
  margin: 16px 0 0;
  padding: 10px 12px;
  font-size: var(--p-fs-small);
  line-height: 1.6;
  text-align: center;
  color: var(--error);
  background: color-mix(in srgb, var(--error) 10%, transparent);
  border: 1px solid color-mix(in srgb, var(--error) 30%, transparent);
  border-radius: 8px;
}

.force-hint {
  margin: 16px 0 0;
  text-align: center;
  font-size: var(--p-fs-dense);
  color: var(--text-3);
}

.force-footer {
  margin-top: 14px;
  padding-top: 14px;
  border-top: 1px solid var(--border-2);
  text-align: center;
}

/* 次要动作用次要色：埋在一张以改密为主的卡片底部，不进主视线。两套主题都只
   靠语义 token（`--text-3` / `--brand` / `--focus-ring`），没有写死的色值。 */
.force-logout {
  padding: 4px 10px;
  font-size: var(--p-fs-small);
  color: var(--text-3);
  background: none;
  border: 1px solid transparent;
  border-radius: 6px;
  cursor: pointer;
  transition: color 0.15s ease, border-color 0.15s ease;
}

.force-logout:hover {
  color: var(--brand);
  border-color: var(--border-2);
}

.force-logout:focus-visible {
  color: var(--brand);
  border-color: var(--brand);
  outline: 2px solid var(--focus-ring);
  outline-offset: 2px;
}
</style>
