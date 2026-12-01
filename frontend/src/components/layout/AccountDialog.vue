<template>
  <el-dialog
    v-model="visible"
    title="个人资料"
    width="520px"
    :close-on-click-modal="false"
    append-to-body
    class="account-dialog"
  >
    <div data-testid="account-dialog">
      <section class="account-section">
        <h3 class="account-section__title">基本信息</h3>
        <el-form
          ref="profileFormRef"
          :model="profileForm"
          :rules="profileRules"
          label-width="90px"
          @submit.prevent="saveProfile"
        >
          <el-form-item label="头像">
            <div class="account-avatar">
              <UserAvatar
                :src="auth.user?.avatar"
                :name="avatarName"
                :size="56"
                data-testid="account-avatar-preview"
              />
              <div class="account-avatar__actions">
                <!-- 2026-11-30 Task 7：两颗都**保留文字**（头像的增删是账号级一次性动作，
                     与页面级 CTA 同档），只加图标；可访问名继续来自正文，e2e 按正文/测试名取值不受影响。
                     2026-11-30 Task 12b（B4）：「移除头像」带 `:loading`，加载中让出前缀图标，
                     否则 EP 的转圈会与它并排（更换头像没有加载态，图标不动）。 -->
                <el-button
                  text
                  type="primary"
                  data-testid="account-avatar-change"
                  @click="pickAvatar"
                >
                  <el-icon><CameraFilled /></el-icon> 更换头像
                </el-button>
                <el-button
                  text
                  type="danger"
                  :disabled="!auth.user?.avatar"
                  :loading="removingAvatar"
                  data-testid="account-avatar-remove"
                  @click="removeAvatar"
                >
                  <el-icon v-if="!removingAvatar"><Delete /></el-icon> 移除头像
                </el-button>
              </div>
              <!-- 隐藏的 file input：按钮代点，Playwright 直接 setInputFiles -->
              <input
                ref="avatarInputRef"
                class="account-avatar__input"
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                data-testid="account-avatar-input"
                @change="onAvatarPicked"
              />
            </div>
          </el-form-item>
          <el-form-item label="用户名">
            <el-input :model-value="auth.user?.username ?? ''" disabled />
          </el-form-item>
          <el-form-item label="角色">
            <el-input :model-value="roleLabel(auth.user?.role)" disabled />
          </el-form-item>
          <el-form-item label="有效期">
            <span class="account-validity" data-testid="account-validity">
              {{ validityText }}
            </span>
          </el-form-item>
          <el-form-item label="显示名" prop="display_name">
            <el-input
              v-model="profileForm.display_name"
              maxlength="150"
              placeholder="显示在右上角的名称"
              data-testid="account-display-name"
            />
          </el-form-item>
          <el-form-item label="邮箱" prop="email">
            <el-input
              v-model="profileForm.email"
              placeholder="用于联系与识别账号"
              autocomplete="email"
              data-testid="account-email"
            />
          </el-form-item>
          <el-form-item>
            <el-button
              type="primary"
              native-type="submit"
              :loading="savingProfile"
              data-testid="account-save-profile"
            >
              保存资料
            </el-button>
          </el-form-item>
        </el-form>
      </section>

      <el-divider />

      <section class="account-section">
        <h3 class="account-section__title">修改密码</h3>
        <p class="account-hint">
          修改成功后当前登录会立即失效，需要使用新密码重新登录。
          管理员重置的临时密码也在这里修改。
        </p>
        <el-form
          ref="passwordFormRef"
          :model="passwordForm"
          :rules="passwordRules"
          label-width="90px"
          @submit.prevent="changePassword"
        >
          <el-form-item label="当前密码" prop="old_password">
            <el-input
              v-model="passwordForm.old_password"
              type="password"
              show-password
              autocomplete="current-password"
              data-testid="account-old-password"
            />
          </el-form-item>
          <el-form-item label="新密码" prop="new_password">
            <el-input
              v-model="passwordForm.new_password"
              type="password"
              show-password
              autocomplete="new-password"
              data-testid="account-new-password"
            />
          </el-form-item>
          <el-form-item label="确认新密码" prop="confirm_password">
            <el-input
              v-model="passwordForm.confirm_password"
              type="password"
              show-password
              autocomplete="new-password"
              data-testid="account-confirm-password"
            />
          </el-form-item>
          <el-form-item>
            <el-button
              type="warning"
              native-type="submit"
              :loading="changingPassword"
              data-testid="account-change-password"
            >
              修改密码
            </el-button>
          </el-form-item>
        </el-form>
      </section>
    </div>

    <AvatarCropDialog
      v-model:visible="cropVisible"
      :file="pickedAvatarFile"
      @uploaded="onAvatarUploaded"
    />
  </el-dialog>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage, type FormInstance, type FormRules } from 'element-plus'
import { CameraFilled, Delete } from '@element-plus/icons-vue'
import { authApi } from '../../api/auth'
import { useAuthStore } from '../../stores/auth'
import AvatarCropDialog from './AvatarCropDialog.vue'
import UserAvatar from './UserAvatar.vue'
// 角色标签的唯一语义来源是 utils/roleLabel（§7.3 兜底理由写在那份文件的注释里）；
// 这里只做委托，别在本文件再写一份 roleLabel。
import { roleLabel } from '../../utils/roleLabel'

const props = defineProps<{
  visible: boolean
}>()

const emit = defineEmits<{
  'update:visible': [value: boolean]
}>()

const auth = useAuthStore()
const router = useRouter()

const visible = computed({
  get: () => props.visible,
  set: (value) => emit('update:visible', value),
})

const profileFormRef = ref<FormInstance>()
const passwordFormRef = ref<FormInstance>()
const savingProfile = ref(false)
const changingPassword = ref(false)
const removingAvatar = ref(false)
const avatarInputRef = ref<HTMLInputElement>()
const cropVisible = ref(false)
const pickedAvatarFile = ref<File | null>(null)

/** 与服务端 `MAX_AVATAR_BYTES` 同值（apps/accounts/avatar.py）：本地先拦一次省一次往返。 */
const MAX_AVATAR_BYTES = 2 * 1024 * 1024

const avatarName = computed(
  () => auth.user?.display_name || auth.user?.username || '用户',
)

function pickAvatar() {
  avatarInputRef.value?.click()
}

function onAvatarPicked(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0] ?? null
  // 清空 value：否则连续选同一个文件不会再触发 change（1MB 的图裁坏了想重选一次）。
  input.value = ''
  if (!file) return
  if (!file.type.startsWith('image/')) {
    ElMessage.error('请选择图片文件')
    return
  }
  if (file.size > MAX_AVATAR_BYTES) {
    ElMessage.error('头像图片不能超过 2MB')
    return
  }
  pickedAvatarFile.value = file
  cropVisible.value = true
}

async function onAvatarUploaded() {
  pickedAvatarFile.value = null
  try {
    // 刷新 store：顶栏头像与弹窗预览都直接读 auth.user.avatar。
    await auth.fetchProfile()
    ElMessage.success('头像已更新')
  } catch {
    // fetchProfile 失败时已清会话（路由守卫会带回登录页），不再叠一条成功提示。
  }
}

async function removeAvatar() {
  if (!auth.user?.avatar) return
  removingAvatar.value = true
  try {
    await authApi.deleteAvatar()
    await auth.fetchProfile()
    ElMessage.success('头像已移除')
  } catch {
    // 错误 toast 由 axios 拦截器统一弹出
  } finally {
    removingAvatar.value = false
  }
}

/**
 * 自己的有效期（spec 2026-11-28 §3.5）：数据来自 GET /auth/profile/ 的
 * `valid_until` / `days_remaining`（UserSerializer 的派生字段）。
 * 「不限」是管理员与运维显式建的不限期账号的常态，不是缺失值。
 * 这里只展示、不判过期：到期拦截由认证门的 account_gate_reason 决定。
 */
function formatDateTime(iso: string): string {
  const d = new Date(iso)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

const validityText = computed(() => {
  const until = auth.user?.valid_until
  if (!until) return '不限'
  const days = auth.user?.days_remaining
  // 缺省（null/undefined）时只报日期：`?? 0` 会把「后端没给派生值」假报成
  // 「剩余 0 天」，让一个有效期还有大半年的账号看起来当天就锁死。
  if (days === null || days === undefined) {
    return `账号有效期至 ${formatDateTime(until)}`
  }
  return `账号有效期至 ${formatDateTime(until)}（剩余 ${days} 天）`
})

const profileForm = reactive({
  display_name: '',
  email: '',
})

const passwordForm = reactive({
  old_password: '',
  new_password: '',
  confirm_password: '',
})

const profileRules: FormRules = {
  email: [{ type: 'email', message: '邮箱格式不正确', trigger: 'blur' }],
}

function validateConfirm(
  _rule: unknown,
  value: string,
  callback: (error?: Error) => void,
) {
  if (value !== passwordForm.new_password) {
    callback(new Error('两次输入的新密码不一致'))
    return
  }
  callback()
}

const passwordRules: FormRules = {
  old_password: [
    { required: true, message: '请输入当前密码', trigger: 'blur' },
  ],
  new_password: [
    { required: true, message: '请输入新密码', trigger: 'blur' },
    { min: 8, message: '密码至少 8 位', trigger: 'blur' },
  ],
  confirm_password: [
    { required: true, message: '请再次输入新密码', trigger: 'blur' },
    { validator: validateConfirm, trigger: 'blur' },
  ],
}

function resetPasswordForm() {
  passwordForm.old_password = ''
  passwordForm.new_password = ''
  passwordForm.confirm_password = ''
  passwordFormRef.value?.clearValidate()
}

function initForms() {
  profileForm.display_name = auth.user?.display_name ?? ''
  profileForm.email = auth.user?.email ?? ''
  profileFormRef.value?.clearValidate()
  resetPasswordForm()
}

watch(visible, (open) => {
  if (open) initForms()
  else resetPasswordForm()
})

async function saveProfile() {
  const valid = await profileFormRef.value?.validate().catch(() => false)
  if (!valid) return

  savingProfile.value = true
  try {
    await authApi.updateProfile({
      display_name: profileForm.display_name.trim(),
      email: profileForm.email.trim(),
    })
    await auth.fetchProfile()
    ElMessage.success('资料已保存')
  } catch {
    // 错误 toast 由 axios 拦截器统一弹出
  } finally {
    savingProfile.value = false
  }
}

async function changePassword() {
  const valid = await passwordFormRef.value?.validate().catch(() => false)
  if (!valid) return

  changingPassword.value = true
  try {
    await authApi.changePassword({
      old_password: passwordForm.old_password,
      new_password: passwordForm.new_password,
      confirm_password: passwordForm.confirm_password,
    })
    ElMessage.success('密码已修改，请使用新密码重新登录')
    visible.value = false
    auth.clearSession()
    // 与强制改密页同一条落点：登录页据此渲染「密码已修改」提示
    // （LoginPage 的 `?reason=password_changed` 分支）。
    await router.push({ name: 'Login', query: { reason: 'password_changed' } })
  } catch {
    // 错误 toast 由 axios 拦截器统一弹出
  } finally {
    changingPassword.value = false
  }
}
</script>

<style scoped>
.account-section__title {
  margin: 0 0 16px;
  font-size: var(--p-fs-title);
  font-weight: 700;
  color: var(--text);
}

.account-hint {
  margin: -8px 0 16px;
  color: var(--text-2);
  font-size: var(--p-fs-dense);
  line-height: 1.6;
}

.account-validity {
  color: var(--text-2);
  line-height: 1.5;
}

.account-avatar {
  display: flex;
  align-items: center;
  gap: 12px;
}

.account-avatar__actions {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
}

/* 输入框永远不可见：交互入口是两个按钮，Playwright 用 setInputFiles 直接喂文件
   （隐藏 input 也支持），不依赖可点区域。 */
.account-avatar__input {
  display: none;
}

:deep(.el-divider) {
  border-color: var(--border-2);
}
</style>
