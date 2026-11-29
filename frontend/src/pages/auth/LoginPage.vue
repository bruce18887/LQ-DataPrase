<template>
  <GridBackground>
    <div class="login-container">
      <div class="login-card">
        <!-- Logo 区域 -->
        <div class="logo-section">
          <AppLogo :size="64" class="logo-icon" data-test="app-logo" />
        </div>

        <!-- 品牌标题 -->
        <h1 class="login-title">LQ-DataPrase</h1>
        <p class="login-subtitle">ATE 数据分析平台</p>

        <!-- 会话结束原因：idle / expired / password_changed（spec 2026-11-28 §3.7-3.8） -->
        <p
          v-if="reasonNotice"
          class="login-notice"
          :class="`login-notice--${reasonNotice.kind}`"
          data-testid="login-notice"
          role="status"
        >
          {{ reasonNotice.text }}
        </p>

        <!-- 登录表单 -->
        <el-form ref="formRef" :model="form" :rules="rules" label-width="80px" @submit.prevent="handleLogin">
          <el-form-item prop="username" label="用户名" required>
            <el-input
              v-model="form.username"
              placeholder="请输入用户名"
              size="large"
              name="username"
              autocomplete="username"
              class="login-input"
            />
          </el-form-item>
          <el-form-item prop="password" label="密码" required>
            <el-input
              v-model="form.password"
              type="password"
              placeholder="请输入密码"
              size="large"
              name="password"
              autocomplete="current-password"
              show-password
              class="login-input"
            />
          </el-form-item>
          <el-form-item>
            <el-checkbox
              v-model="remember"
              data-testid="login-remember"
              class="remember-checkbox"
            >
              记住我（30 天内免登录）
            </el-checkbox>
          </el-form-item>
          <el-form-item>
            <el-button
              type="primary"
              size="large"
              :loading="loading"
              native-type="submit"
              class="login-button"
            >
              <span v-if="!loading">登 录</span>
              <span v-else>登录中…</span>
            </el-button>
          </el-form-item>
        </el-form>

        <!-- 错误提示 -->
        <transition name="fade">
          <p
            v-if="error"
            class="error-msg"
            :class="`error-msg--${errorCategory}`"
            aria-live="polite"
          >
            {{ error }}
            <span
              v-if="errorHint"
              class="error-hint"
              data-testid="login-error-hint"
            >{{ errorHint }}</span>
          </p>
        </transition>
      </div>
    </div>
  </GridBackground>
</template>

<script setup lang="ts">
import { ref, reactive, computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElNotification, type FormInstance } from 'element-plus'
import { useAuthStore } from '../../stores/auth'
import AppLogo from '../../components/common/AppLogo.vue'
import GridBackground from '../../components/common/GridBackground.vue'
import { parseLoginError, type LoginFailureCategory } from '../../api/auth'
import { greetingFor } from '../../utils/greeting'
import { readIdleLimit } from '../../utils/idle'
import { safeGetItem, safeRemoveItem, safeSetItem } from '../../utils/safeStorage'

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()

/**
 * 空闲上限换算成「分钟」写进提示：默认 60 分钟（`utils/idle.ts` 的 `IDLE_LIMIT_MS`），
 * e2e 经覆盖键 `lqdpr_idle_limit_ms` 把它缩到秒级时不再谎报 60 分钟。
 * 向上取整并兜底 1 分钟：不足一分钟的闸说「超过 0 分钟」只会让人困惑。
 */
function idleLimitMinutes(): number {
  return Math.max(1, Math.ceil(readIdleLimit() / 60_000))
}

/**
 * `?reason=` 三种会话结束原因 → 中文提示。
 * 不清 query 是刻意的：刷新后同一句提示再出现一次，比「提示一闪而过、用户没看到」
 * 更安全（这条提示解释的是「你为什么被踢出来」）。
 */
const reasonNotice = computed<{ text: string; kind: 'info' | 'warn' } | null>(() => {
  switch (route.query.reason) {
    case 'idle':
      return { text: `登录已超过 ${idleLimitMinutes()} 分钟未操作，请重新登录`, kind: 'info' }
    case 'expired':
      return { text: '账号已过期，请联系管理员延长有效期', kind: 'warn' }
    case 'password_changed':
      return { text: '密码已修改，请使用新密码重新登录', kind: 'info' }
    default:
      return null
  }
})

const formRef = ref<FormInstance>()
// 不再预填真实凭据：渲染层打进安装包后可被反编译读出，等于把管理员
// 口令随产品分发（后端 bootstrap 仍会建 admin）。开发态如需免输入，在
// frontend/.env.development.local 里写 VITE_DEV_LOGIN_USER / VITE_DEV_LOGIN_PASS；
// import.meta.env.DEV 分支在生产构建中被 tree-shake 掉，不会泄露。
// e2e 不受影响：helpers/auth.ts 的 uiLogin 用 fill() 覆盖式输入。
const REMEMBERED_USERNAME_KEY = 'remembered_username'
const rememberedUsername = safeGetItem(REMEMBERED_USERNAME_KEY)
const form = reactive({
  username:
    rememberedUsername ??
    (import.meta.env.DEV ? (import.meta.env.VITE_DEV_LOGIN_USER ?? '') : ''),
  password: import.meta.env.DEV ? (import.meta.env.VITE_DEV_LOGIN_PASS ?? '') : '',
})
// 「记住我」：勾选状态由上次是否记住用户名推得（不单独持久化，避免两份状态漂移）。
const remember = ref(rememberedUsername !== null)
const rules = {
  username: [{ required: true, message: '请输入用户名', trigger: 'blur' }],
  password: [{ required: true, message: '请输入密码', trigger: 'blur' }],
}
const loading = ref(false)
const error = ref('')
const errorCategory = ref<LoginFailureCategory>('unknown')
const errorHint = ref('')

const remainingAttempts = ref<number | null>(null)
const retryAfterMinutes = ref<number | null>(null)

async function handleLogin() {
  const valid = await formRef.value?.validate().catch(() => false)
  if (!valid) return

  loading.value = true
  error.value = ''
  errorHint.value = ''
  errorCategory.value = 'unknown'
  remainingAttempts.value = null
  retryAfterMinutes.value = null
  try {
    await auth.login(form.username, form.password, remember.value)
    if (remember.value) {
      safeSetItem(REMEMBERED_USERNAME_KEY, form.username)
    } else {
      safeRemoveItem(REMEMBERED_USERNAME_KEY)
    }
    // 首登/超期账号：直接进强制改密页，不先闪一下 dashboard（那里每个请求都会 403）。
    if (auth.user?.password_change_required) {
      await router.replace({ name: 'ForcePasswordChange' })
      return
    }
    const name = auth.user?.display_name || auth.user?.username || form.username
    const greeting = greetingFor(new Date())
    ElNotification({
      title: `${greeting.salutation}，${name}`,
      message: greeting.message,
      type: 'success',
      duration: 5000,
      offset: 64,
      showClose: true,
      customClass: 'dp-welcome-notification',
    })
    router.push('/dashboard')
  } catch (e: unknown) {
    const info = parseLoginError(e)
    error.value = info.message
    errorCategory.value = info.category
    // Secondary hint: countdown info that the user actually needs.
    if (info.category === 'invalid_credentials' && info.remaining_attempts != null) {
      errorHint.value = `（还剩 ${info.remaining_attempts} 次尝试机会）`
      remainingAttempts.value = info.remaining_attempts
    } else if (info.category === 'account_locked' && info.retry_after_minutes != null) {
      errorHint.value = `（请在 ${info.retry_after_minutes} 分钟后重试）`
      retryAfterMinutes.value = info.retry_after_minutes
    } else if (info.category === 'account_disabled') {
      errorHint.value = '（请联系系统管理员重新启用账号）'
    }
  } finally {
    loading.value = false
  }
}
</script>

<style scoped>
/* 登录容器 */
.login-container {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 100vh;
  padding: 20px;
}

/* 登录卡片（指南 §10.4：--card 底 + --border + 圆角 12 + --shadow-lg，旧霓虹发光已移除） */
.login-card {
  width: 100%;
  max-width: 400px;
  padding: 48px 40px;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 12px;
  box-shadow: var(--shadow-lg);
  position: relative;
  z-index: 1;
}

@media (prefers-reduced-motion: reduce) {
  .logo-icon {
    animation: none;
  }
}

/* Logo 区域 */
.logo-section {
  display: flex;
  justify-content: center;
  margin-bottom: 24px;
}

.logo-icon {
  color: var(--brand);
}

/* 品牌标题（渐变文字裁切，基调 A） */
.login-title {
  text-align: center;
  font-size: var(--p-fs-hero);
  font-weight: 800;
  background: var(--grad-brand);
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
  margin: 0 0 8px;
  letter-spacing: 2px;
}

.login-subtitle {
  text-align: center;
  color: var(--text-2);
  margin: 0 0 40px;
  font-size: var(--p-fs-base);
  letter-spacing: 1px;
}

/* 会话结束原因（idle / expired / password_changed）：只在带 ?reason= 时出现 */
.login-notice {
  margin: -16px 0 24px;
  padding: 10px 12px;
  border-radius: 8px;
  font-size: var(--p-fs-small);
  line-height: 1.6;
  text-align: center;
}

.login-notice--info {
  color: var(--info);
  background: color-mix(in srgb, var(--info) 10%, transparent);
  border: 1px solid color-mix(in srgb, var(--info) 30%, transparent);
}

.login-notice--warn {
  color: var(--warn);
  background: color-mix(in srgb, var(--warn) 10%, transparent);
  border: 1px solid color-mix(in srgb, var(--warn) 30%, transparent);
}

/* 表单样式覆盖 */
:deep(.el-form-item) {
  margin-bottom: 24px;
  align-items: center;
}

:deep(.el-form-item__label) {
  display: flex;
  align-items: center;
  height: 40px;
  line-height: 1.2;
  color: var(--text);
}

:deep(.el-form-item__error) {
  color: var(--error);
  font-size: var(--p-fs-dense);
}

:deep(.remember-checkbox .el-checkbox__label) {
  color: var(--text-2);
}

/* 输入框（指南 §10.3：--bg 底 + --border-2 + 品牌焦点环） */
:deep(.login-input .el-input__wrapper) {
  background-color: var(--bg);
  border: 1px solid var(--border-2);
  border-radius: 8px;
  box-shadow: none;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}

:deep(.login-input .el-input__wrapper:hover) {
  border-color: var(--brand);
}

:deep(.login-input .el-input__wrapper.is-focus) {
  border-color: var(--brand);
  box-shadow: 0 0 0 3px var(--focus-ring);
}

:deep(.login-input .el-input__inner) {
  color: var(--text);
  font-size: var(--p-fs-base);
}

:deep(.login-input .el-input__inner::placeholder) {
  color: var(--text-3);
}

/* 主按钮（指南 §10.2：品牌渐变 + X 抬升悬停） */
:deep(.login-button) {
  width: 100%;
  height: 44px;
  background: var(--grad-brand);
  border: none;
  border-radius: 8px;
  color: var(--on-brand);
  font-size: var(--p-fs-base);
  font-weight: 600;
  letter-spacing: 2px;
  box-shadow: var(--shadow-sm);
  transition: box-shadow 0.12s ease, transform 0.12s ease;
}

:deep(.login-button:hover) {
  transform: translateY(-1px);
  box-shadow: var(--shadow-md);
}

:deep(.login-button:active) {
  transform: translateY(0);
}

:deep(.login-button.is-loading) {
  opacity: 0.8;
}

/* 加载动画 */
:deep(.login-button .el-icon.is-loading) {
  animation: rotating 2s linear infinite;
}

@keyframes rotating {
  0% {
    transform: rotate(0deg);
  }
  100% {
    transform: rotate(360deg);
  }
}

/* 错误提示 */
.error-msg {
  color: var(--error);
  text-align: center;
  margin-top: 16px;
  font-size: var(--p-fs-small);
  padding: 12px;
  background: color-mix(in srgb, var(--error) 10%, transparent);
  border: 1px solid color-mix(in srgb, var(--error) 30%, transparent);
  border-radius: 8px;
  line-height: 1.6;
}

@media (prefers-reduced-motion: no-preference) {
  .error-msg {
    animation: shake 0.5s ease;
  }
}

.error-hint {
  display: block;
  margin-top: 4px;
  font-size: var(--p-fs-dense);
  opacity: 0.85;
}
/* Network / timeout: amber, not red */
.error-msg--timeout,
.error-msg--network_error {
  color: var(--warn);
  background: color-mix(in srgb, var(--warn) 8%, transparent);
  border-color: color-mix(in srgb, var(--warn) 30%, transparent);
}
/* Disabled / locked */
.error-msg--account_disabled,
.error-msg--account_locked,
.error-msg--account_expired {
  color: var(--error-2);
  background: color-mix(in srgb, var(--error) 8%, transparent);
  border-color: color-mix(in srgb, var(--error) 40%, transparent);
}
/* Server error */
.error-msg--server_error {
  color: var(--warn);
  background: color-mix(in srgb, var(--warn) 8%, transparent);
  border-color: color-mix(in srgb, var(--warn) 30%, transparent);
}

@keyframes shake {
  0%, 100% { transform: translateX(0); }
  25% { transform: translateX(-10px); }
  75% { transform: translateX(10px); }
}

/* 淡入淡出过渡 */
.fade-enter-active, .fade-leave-active {
  transition: opacity 0.3s ease;
}

.fade-enter-from, .fade-leave-to {
  opacity: 0;
}

/* 响应式设计 */
@media (max-width: 480px) {
  .login-card {
    padding: 32px 24px;
  }

  .login-title {
    font-size: var(--p-fs-display);
  }
}
</style>

<!-- 通知 teleport 到 body，scoped 样式命中不了；只用语义 token，两套主题自动成立。 -->
<style>
.dp-welcome-notification {
  background: var(--card);
  border: 1px solid var(--border);
  border-left: 3px solid var(--brand);
  border-radius: 10px;
  box-shadow: var(--shadow-lg);
}

.dp-welcome-notification .el-notification__title {
  color: var(--text);
  font-weight: 700;
}

.dp-welcome-notification .el-notification__content {
  color: var(--text-2);
  line-height: 1.6;
}

.dp-welcome-notification .el-notification__icon {
  color: var(--brand);
}
</style>
