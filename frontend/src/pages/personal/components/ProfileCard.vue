<template>
  <!-- 资料卡：仅本人页 /me 使用。管理员抽屉不复用（主控裁决）：那里展示的是
       被查看用户的活动/产物/存储，本卡却只读当前登录者的 auth.user，
       复用会把「当前管理员自己的身份」显示成被查看用户的资料。
       这里只读 auth store，不做任何请求；头像/显示名/角色/有效期的口径
       与顶栏、AccountDialog 同源。 -->
  <section class="profile-card" data-testid="profile-card">
    <div class="profile-card__identity">
      <UserAvatar
        :src="auth.user?.avatar"
        :name="displayName"
        :size="64"
        data-testid="profile-avatar"
      />
      <div class="profile-card__meta">
        <h3 class="profile-card__name">{{ displayName }}</h3>
        <p class="profile-card__line">
          <span class="profile-card__username">{{ auth.user?.username ?? '—' }}</span>
          <el-tag size="small" type="info" effect="plain">{{ roleLabel(auth.user?.role) }}</el-tag>
        </p>
        <p class="profile-card__validity" data-testid="profile-validity">
          有效期：{{ validityText }}
        </p>
      </div>
    </div>
    <div class="profile-card__actions">
      <!-- AccountDialog 内既有「基本信息」也有「修改密码」两段，所以这里只放一颗入口：
           再开一颗「修改密码」会引出第二个弹窗与第二条改密通路，同一件事两处维护。 -->
      <el-button type="primary" data-testid="profile-edit" @click="editing = true">
        <el-icon><Edit /></el-icon><span>编辑资料</span>
      </el-button>
    </div>

    <AccountDialog v-model:visible="editing" />
  </section>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { Edit } from '@element-plus/icons-vue'

import AccountDialog from '../../../components/layout/AccountDialog.vue'
import UserAvatar from '../../../components/layout/UserAvatar.vue'
import { useAuthStore } from '../../../stores/auth'
import { roleLabel } from '../../../utils/roleLabel'

const auth = useAuthStore()
const editing = ref(false)

const displayName = computed(
  () => auth.user?.display_name || auth.user?.username || '用户',
)

/**
 * 有效期文案与 AccountDialog 的 validityText 同一口径（spec 2026-11-28 §3.5）：
 * `valid_until=null` 是「不限」（管理员/运维显式建的不限期账号，不是缺失值）；
 * `days_remaining` 缺省时只报日期 —— `?? 0` 会把「后端没给派生值」假报成当天锁死。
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
  if (days === null || days === undefined) return `账号有效期至 ${formatDateTime(until)}`
  return `账号有效期至 ${formatDateTime(until)}（剩余 ${days} 天）`
})
</script>

<style scoped>
.profile-card {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--p-space-4);
  /* 四张面板共用同一档卡片外壳（padding/底/边框/圆角/阴影），各组件自持一份 ——
     scoped 样式不能跨文件，共享 class 只在各自模板里成立反而不成立。 */
  padding: var(--p-space-4);
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 12px;
  box-shadow: var(--shadow-sm);
}

.profile-card__identity {
  display: flex;
  align-items: center;
  gap: var(--p-space-4);
  min-width: 0;
}

.profile-card__meta {
  display: grid;
  gap: var(--p-space-1);
  min-width: 0;
}

.profile-card__name {
  margin: 0;
  color: var(--text);
  font-size: var(--p-fs-headline);
  font-weight: 700;
  line-height: 1.3;
}

.profile-card__line {
  display: flex;
  align-items: center;
  gap: var(--p-space-2);
  margin: 0;
  color: var(--text-2);
  font-size: var(--p-fs-small);
}

.profile-card__username {
  font-family: var(--font-mono);
}

.profile-card__validity {
  margin: 0;
  color: var(--text-2);
  font-size: var(--p-fs-dense);
}

.profile-card__actions {
  display: flex;
  gap: var(--p-space-2);
}

@media (max-width: 720px) {
  .profile-card {
    align-items: flex-start;
  }
}
</style>
