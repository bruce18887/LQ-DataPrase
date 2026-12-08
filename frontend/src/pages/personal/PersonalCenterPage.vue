<template>
  <!-- 个人中心（/me）：资料 / 活动 / 产物 / 存储四块。四个面板也被 T11 的管理员抽屉
       复用（传 userId + isAdmin），所以本页只做布局与「本人」参数的传递。 -->
  <div class="personal-center" data-testid="personal-center">
    <div class="personal-center__grid">
      <ProfileCard class="personal-center__profile" />
      <ActivityTimeline class="personal-center__activity" />
      <StoragePanel class="personal-center__storage" :is-admin="auth.isAdmin" />
      <ArtifactsTable class="personal-center__artifacts" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { useAuthStore } from '../../stores/auth'
import ActivityTimeline from './components/ActivityTimeline.vue'
import ArtifactsTable from './components/ArtifactsTable.vue'
import ProfileCard from './components/ProfileCard.vue'
import StoragePanel from './components/StoragePanel.vue'

const auth = useAuthStore()
</script>

<style scoped>
.personal-center__grid {
  display: grid;
  grid-template-columns: minmax(0, 1.6fr) minmax(0, 1fr);
  grid-template-areas:
    'profile profile'
    'activity storage'
    'artifacts artifacts';
  gap: var(--p-space-4);
  align-items: start;
}

.personal-center__profile {
  grid-area: profile;
}

.personal-center__activity {
  grid-area: activity;
}

.personal-center__storage {
  grid-area: storage;
}

.personal-center__artifacts {
  grid-area: artifacts;
}

@media (max-width: 1100px) {
  .personal-center__grid {
    grid-template-columns: minmax(0, 1fr);
    grid-template-areas:
      'profile'
      'activity'
      'storage'
      'artifacts';
  }
}
</style>
