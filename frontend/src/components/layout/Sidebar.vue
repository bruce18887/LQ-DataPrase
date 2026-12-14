<template>
  <aside class="sidebar" :class="{ collapsed: isCollapsed }">
    <!-- Logo 区域 -->
    <div class="logo-section">
      <div class="logo-icon">
        <AppLogo :size="28" data-test="app-logo" />
      </div>
      <transition name="fade">
        <h1 v-show="!isCollapsed" class="logo-text">
          <router-link to="/dashboard" class="logo-link">
            <span class="logo-title">LQ-DataPrase</span>
            <span class="logo-subtitle">ATE数据分析平台</span>
          </router-link>
        </h1>
      </transition>
    </div>

    <!-- 导航菜单 -->
    <nav class="nav-menu" aria-label="主导航">
      <template v-for="(item, index) in visibleMenuItems" :key="item.path">
        <!-- 分组分隔线 -->
        <div
          v-if="item.groupStart && index > 0"
          class="menu-divider"
          :class="{ 'divider-collapsed': isCollapsed }"
        >
          <div class="divider-line"></div>
          <transition name="fade">
            <span v-show="!isCollapsed" class="divider-label">{{ item.groupLabel }}</span>
          </transition>
        </div>

        <!-- 折叠态下 .menu-label 走 v-show（display:none 会移出无障碍树）、图标 aria-hidden，
             链接将没有可访问名 —— 故显式给 aria-label，两种状态都成立；title 补悬停提示。 -->
        <!-- v-if 替代原 class="hidden"：管理员菜单项对普通用户不渲染 DOM，
             修复 DevTools 可取消隐藏 + 屏幕阅读器可朗读的安全/可访问性问题 -->
        <router-link
          :to="item.path"
          class="menu-item"
          :class="{ active: isActive(item.path) }"
          :aria-current="isActive(item.path) ? 'page' : undefined"
          :aria-label="item.label"
          :title="isCollapsed ? item.label : undefined"
        >
          <div class="menu-item-content">
            <div class="menu-icon" aria-hidden="true">
              <component :is="item.icon" />
            </div>
            <transition name="fade">
              <span v-show="!isCollapsed" class="menu-label">{{ item.label }}</span>
            </transition>
          </div>
          <div v-if="isActive(item.path)" class="active-indicator" aria-hidden="true"></div>
        </router-link>
      </template>
    </nav>

    <!-- 折叠按钮 -->
    <button class="collapse-btn" @click="toggleCollapse" :aria-label="isCollapsed ? '展开侧边栏' : '折叠侧边栏'" :aria-expanded="!isCollapsed">
      <el-icon :size="18" aria-hidden="true">
        <DArrowLeft v-if="!isCollapsed" />
        <DArrowRight v-else />
      </el-icon>
    </button>
  </aside>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'
import { useRoute } from 'vue-router'
import { useAuthStore } from '../../stores/auth'
import { safeGetItem, safeSetItem } from '../../utils/safeStorage'
import {
  Avatar,
  Odometer,
  Folder,
  TrendCharts,
  DataLine,
  Setting,
  Connection,
  DataAnalysis,
  User,
  Search,
  DArrowLeft,
  DArrowRight,
} from '@element-plus/icons-vue'
import AppLogo from '../common/AppLogo.vue'

const route = useRoute()
const authStore = useAuthStore()

/** 与 lqdp-zoom-factor 同族：界面外壳偏好，跨会话保留，不参与数据上下文重置 */
const COLLAPSE_KEY = 'lqdp-sidebar-collapsed'

const isCollapsed = ref(safeGetItem(COLLAPSE_KEY) === '1')

const isAdmin = computed(() => authStore.user?.role === 'administrator')

const menuItems = [
  // 数据操作
  { path: '/dashboard', label: '仪表板', icon: Odometer, requiresAdmin: false, groupStart: true, groupLabel: '数据操作' },
  { path: '/data', label: '数据管理', icon: Folder, requiresAdmin: false },
  { path: '/analysis', label: '数据分析', icon: TrendCharts, requiresAdmin: false },
  { path: '/spc', label: 'SPC 分析', icon: DataLine, requiresAdmin: false },
  { path: '/sftp', label: 'SFTP 浏览器', icon: Connection, requiresAdmin: false },
  { path: '/weight', label: '权重画图', icon: DataAnalysis, requiresAdmin: false },
  // 系统管理
  { path: '/admin/users', label: '用户管理', icon: User, requiresAdmin: true, groupStart: true, groupLabel: '系统管理' },
  // 不带 groupStart/groupLabel：分组线由上面那条画，这里只是同一组里的第二项
  { path: '/admin/audit', label: '操作审计', icon: Search, requiresAdmin: true },
  { path: '/admin/files', label: '全部文件', icon: Folder, requiresAdmin: true },
  // 个人中心置于「系统设置」之前（spec 2026-12-08 §7）：普通用户也能到，所以不带
  // requiresAdmin；与 router/index.ts 的同名路由一一对应。
  { path: '/me', label: '个人中心', icon: Avatar, requiresAdmin: false },
  { path: '/settings', label: '系统设置', icon: Setting, requiresAdmin: false },
]

/**
 * 过滤后的可见菜单项：管理员专属项对普通用户不渲染 DOM。
 * 此前用 CSS class="hidden" 隐藏，导致：
 * 1. DevTools 可取消隐藏看到管理员链接
 * 2. 屏幕阅读器仍可能朗读隐藏元素
 * 3. “系统管理”分隔线在非管理员下成为浮动标签（下方无可见项）
 * 改用 v-if 后以上问题均修复。
 */
const visibleMenuItems = computed(() =>
  menuItems.filter(item => !item.requiresAdmin || isAdmin.value)
)

const isActive = (path: string) => {
  return route.path === path || route.path.startsWith(path + '/')
}

const toggleCollapse = () => {
  isCollapsed.value = !isCollapsed.value
  safeSetItem(COLLAPSE_KEY, isCollapsed.value ? '1' : '0')
}
</script>

<style scoped>
.sidebar {
  width: 240px;
  height: 100vh;
  height: 100dvh;
  background-color: var(--bg-2);
  display: flex;
  flex-direction: column;
  transition: width 0.3s cubic-bezier(0.4, 0, 0.2, 1);
  position: relative;
  z-index: 100;
  overflow: hidden;
  border-right: 1px solid var(--border-2);
}

.sidebar.collapsed {
  width: 64px;
}

/* Logo 区域 */
.logo-section {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 20px 16px;
  border-bottom: 1px solid var(--border-2);
  min-height: 76px;
}

.logo-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 40px;
  background: var(--brand);
  border-radius: 8px;
  color: var(--on-brand); /* light 解析为 #ffffff，与指南 §3.3 口径一致 */
  flex-shrink: 0;
}

/* night 的金黄底上白字只有约 1.9:1，改深墨（spec D6）；不走 --on-brand，见指南 §3.3 */
:root[data-theme="night"] .logo-icon {
  color: var(--p-slate-950);
}

.logo-link {
  text-decoration: none;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.logo-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  overflow: hidden;
  margin: 0;
}

.logo-title {
  font-size: var(--p-fs-title);
  font-weight: 700;
  color: var(--text);
  letter-spacing: -0.5px;
  white-space: nowrap;
}

.logo-subtitle {
  font-size: var(--p-fs-micro);
  color: var(--text-2);
  white-space: nowrap;
}

/* 导航菜单 */
.nav-menu {
  flex: 1;
  padding: 12px 8px;
  overflow-y: auto;
  overflow-x: hidden;
}

.nav-menu::-webkit-scrollbar {
  width: 4px;
}

.nav-menu::-webkit-scrollbar-thumb {
  background: var(--border-2);
  border-radius: 2px;
}

.menu-item {
  position: relative;
  margin-bottom: 4px;
  cursor: pointer;
  border-radius: 8px;
  transition: background-color 0.2s ease, color 0.2s ease;
  display: block;
  text-decoration: none;
  color: inherit;
}

/* 移除 .menu-item.hidden 规则：已改用 v-if 条件渲染，管理员菜单对普通用户
   不存在于 DOM，无需 CSS 隐藏。保留该规则无实际作用且产生死代码。 */

.menu-item:hover {
  background-color: var(--bg-3);
}

.menu-item:focus-visible {
  outline: 2px solid var(--brand);
  outline-offset: -2px;
}

.menu-item.active {
  background-color: rgba(37, 99, 235, 0.1);
}

.menu-item-content {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 12px;
  position: relative;
}

.menu-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  color: var(--text-2);
  transition: color 0.2s ease;
  flex-shrink: 0;
  font-size: var(--p-fs-title);
}

.menu-item:hover .menu-icon,
.menu-item.active .menu-icon {
  color: var(--brand);
}

.menu-label {
  font-size: var(--p-fs-base);
  color: var(--text);
  font-weight: 500;
  white-space: nowrap;
  transition: color 0.2s ease;
}

.menu-item.active .menu-label {
  color: var(--brand);
}

/* 激活指示器 */
.active-indicator {
  position: absolute;
  left: 0;
  top: 50%;
  transform: translateY(-50%);
  width: 3px;
  height: 20px;
  background: var(--brand);
  border-radius: 0 2px 2px 0;
  box-shadow: 0 0 8px rgba(37, 99, 235, 0.4), 0 0 16px rgba(37, 99, 235, 0.2);
}

/* 折叠按钮 */
.collapse-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  height: 48px;
  width: 100%;
  cursor: pointer;
  color: var(--text-2);
  transition: background-color 0.2s ease, color 0.2s ease;
  border: none;
  border-top: 1px solid var(--border-2);
  background: none;
  font: inherit;
}

.collapse-btn:hover {
  background-color: var(--bg-3);
  color: var(--brand);
}

.collapse-btn:focus-visible {
  outline: 2px solid var(--brand);
  outline-offset: -2px;
}

/* 过渡动画 */
.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.2s ease;
}

.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}

/* 分组分隔线 */
.menu-divider {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px 12px 6px;
  user-select: none;
}

.menu-divider.divider-collapsed {
  justify-content: center;
  padding: 12px 0 6px;
}

.divider-line {
  flex: 1;
  height: 1px;
  background: var(--border-2);
}

.divider-label {
  font-size: var(--p-fs-micro);
  font-weight: 600;
  color: var(--text-3);
  text-transform: uppercase;
  letter-spacing: 0.5px;
  white-space: nowrap;
  flex-shrink: 0;
}

.menu-divider.divider-collapsed .divider-line {
  width: 20px;
  flex: 0;
}

/* 折叠状态下的样式调整 */
.sidebar.collapsed .menu-item-content {
  justify-content: center;
  padding: 12px 0;
}

@media (prefers-reduced-motion: reduce) {
  .sidebar,
  .menu-item,
  .menu-item-content,
  .collapse-btn,
  .logo-section {
    transition: none;
  }
  .fade-enter-active,
  .fade-leave-active {
    transition: none;
  }
}

.sidebar.collapsed .active-indicator {
  left: 0;
  width: 3px;
}

/* 移动端：小屏自动折叠侧边栏 */
@media (max-width: 768px) {
  .sidebar { width: 64px; }
  .logo-section { justify-content: center; padding: 20px 8px; }
  .menu-item-content { justify-content: center; padding: 12px 0; }
  .collapse-btn { display: none; }
}
</style>
