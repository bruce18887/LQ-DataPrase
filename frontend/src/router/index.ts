import { createRouter, createWebHistory, createWebHashHistory } from 'vue-router'
import {
  Avatar, Connection, DataAnalysis, DataLine, Folder, Odometer, Search, Setting, TrendCharts, User,
} from '@element-plus/icons-vue'
import { useAuthStore } from '../stores/auth'
import { ensureChartRenderer } from '../utils/echarts-theme'
import { idleExpiredNow } from '../composables/useIdleLogout'

// Electron loads the SPA via file:// protocol, where HTML5 pushState routing
// does not work. Fall back to hash-based routing (#/dashboard) when the
// preload bridge is present.
const isElectron = typeof window !== 'undefined' && window.electronAPI !== undefined

const routes = [
  {
    path: '/login',
    name: 'Login',
    component: () => import('../pages/auth/LoginPage.vue'),
    meta: { requiresAuth: false, title: '登录' },
  },
  {
    // 首次运行/切换后端的选择页：只走 IPC，不碰 HTTP —— 此刻「连哪个后端」还没定，
    // 任何 API 请求都还没有正确的目标可发。
    path: '/connect',
    name: 'Connect',
    component: () => import('../pages/auth/ConnectPage.vue'),
    meta: { requiresAuth: false, title: '连接设置' },
  },
  {
    // 强制改密页刻意在 MainLayout 之外（spec 2026-11-28 §3.8）：未完成改密的
    // 会话只看得到这一页，侧栏/顶栏一个业务入口都不该出现在眼前。
    path: '/force-password-change',
    name: 'ForcePasswordChange',
    component: () => import('../pages/auth/ForcePasswordChangePage.vue'),
    meta: { requiresAuth: true, title: '修改密码' },
  },
  {
    path: '/',
    component: () => import('../layouts/MainLayout.vue'),
    meta: { requiresAuth: true },
    children: [
      { path: '', redirect: '/dashboard' },
      // 数据操作
      {
        path: 'dashboard',
        name: 'Dashboard',
        component: () => import('../pages/dashboard/DashboardPage.vue'),
        meta: { title: '仪表板', icon: Odometer, desc: '单文件与批次良率总览' },
      },
      {
        path: 'data',
        name: 'DataManagement',
        component: () => import('../pages/data/DataManagement.vue'),
        meta: { title: '数据管理', icon: Folder, desc: '上传、查看、导出你的测试数据文件' },
      },
      {
        path: 'analysis',
        name: 'Analysis',
        component: () => import('../pages/analysis/AnalysisPage.vue'),
        meta: { title: '数据分析', icon: TrendCharts, desc: '单文件 / 晶圆图 / 多文件 / 相关性对比' },
      },
      {
        path: 'spc',
        name: 'SpcAnalysis',
        component: () => import('../pages/spc/SpcPage.vue'),
        meta: { title: 'SPC 分析', icon: DataLine, desc: 'Cp/Cpk 能力趋势与 I-MR 控制图' },
      },
      {
        path: 'sftp',
        name: 'SftpBrowser',
        component: () => import('../pages/sftp/SftpBrowser.vue'),
        meta: { title: 'SFTP 浏览器', icon: Connection, desc: '浏览远端目录并下载测试数据' },
      },
      {
        // 搜索页与浏览器页同父级、同 `requiresAuth` 守卫（计划 Task 17 Step 3）；
        // 懒加载：不进 SFTP 的用户不该下载 AG Grid + 搜索组件那一份 chunk。
        path: 'sftp/search',
        name: 'SftpSearch',
        component: () => import('../pages/sftp/SftpSearchPage.vue'),
        meta: {
          title: 'SFTP 搜索',
          icon: Search,
          desc: '范围 → 过滤 → 命中；结果与运行状态跨页面驻留',
          parent: { label: 'SFTP 浏览器', to: '/sftp' },
        },
      },
      {
        path: 'weight',
        name: 'WeightPlot',
        component: () => import('../pages/weight/WeightPlotPage.vue'),
        meta: { title: '权重画图', icon: DataAnalysis, desc: '本地权重 CSV 的逐点曲线与同名均值' },
      },
      {
        path: 'batch',
        redirect: '/dashboard',
      },
      // 系统管理
      {
        path: 'admin/users',
        name: 'UserManagement',
        component: () => import('../pages/admin/UserManagement.vue'),
        meta: {
          title: '用户管理',
          requiresAdmin: true,
          icon: User,
          desc: '账号、角色与锁定状态',
          // 「系统管理」是侧栏分组名，不是路由 —— 旧面包屑把它链到不存在的 /admin，点了进 404
          parent: { label: '系统管理' },
        },
      },
      {
        path: 'admin/audit',
        name: 'AuditLog',
        component: () => import('../pages/admin/AuditLogPage.vue'),
        meta: {
          title: '操作审计',
          requiresAdmin: true,
          icon: Search,
          desc: '登录、锁定、改密与账号变更的留痕',
          // 同 admin/users：「系统管理」是侧栏分组名而不是路由，不给 to，否则面包屑链到不存在的 /admin
          parent: { label: '系统管理' },
        },
      },
      {
        path: 'admin/files',
        name: 'AdminFiles',
        component: () => import('../pages/admin/AdminFiles.vue'),
        meta: {
          title: '全部文件',
          requiresAdmin: true,
          icon: Folder,
          desc: '跨用户的只读文件清单与占用（不含下载/删除）',
          // 同 admin/users 与 admin/audit：「系统管理」是侧栏分组名而不是路由
          parent: { label: '系统管理' },
        },
      },
      {
        // 个人中心（spec 2026-12-08 §7）：所有登录用户可见，面板组件与管理员抽屉复用。
        // 放在「系统设置」之前 —— 侧栏按本文件 meta 的顺序出项，两边必须同序。
        path: 'me',
        name: 'PersonalCenter',
        component: () => import('../pages/personal/PersonalCenterPage.vue'),
        meta: {
          title: '个人中心',
          requiresAuth: true,
          icon: Avatar,
          desc: '资料、活动历史、产物下载与存储配额',
        },
      },
      {
        path: 'settings',
        name: 'Settings',
        component: () => import('../pages/settings/SettingsPage.vue'),
        meta: { title: '系统设置', icon: Setting, desc: '图表、表格、阈值与连接' },
      },
      // 404 页面
      {
        path: ':pathMatch(.*)*',
        name: 'NotFound',
        component: () => import('../pages/NotFoundPage.vue'),
        meta: { title: '页面未找到' },
      },
    ],
  },
]

const router = createRouter({
  history: isElectron ? createWebHashHistory() : createWebHistory(),
  routes,
})

// Save and restore scroll position for the .content-area container
const scrollPositions = new Map<string, number>()

router.afterEach((to, from) => {
  // Update document title
  const title = to.meta.title
  document.title = title ? `${title} - LQ-DataPrase` : 'LQ-DataPrase'

  // Move focus to main content on page navigation
  if (to.path !== from.path) {
    // Use nextTick-equivalent timing to ensure DOM is ready
    requestAnimationFrame(() => {
      const main = document.getElementById('main-content')
      if (main) main.focus({ preventScroll: true })
    })
  }

  // Restore scroll position after navigation
  const toKey = to.fullPath
  const savedTop = scrollPositions.get(toKey)
  if (savedTop !== undefined) {
    requestAnimationFrame(() => {
      const el = document.querySelector('.content-area')
      if (el) el.scrollTop = savedTop
    })
  } else if (to.path !== from.path) {
    // Reset scroll on new page navigation (not same-page param changes)
    const el = document.querySelector('.content-area')
    if (el) el.scrollTop = 0
  }
})

// Save scroll position before leaving a route
router.beforeEach((_to, from) => {
  const fromKey = from.fullPath
  const el = document.querySelector('.content-area')
  if (el) scrollPositions.set(fromKey, el.scrollTop)
  // Limit map size
  if (scrollPositions.size > 20) {
    const firstKey = scrollPositions.keys().next().value
    if (firstKey) scrollPositions.delete(firstKey)
  }
})

router.beforeEach(async (to, _from, next) => {
  const auth = useAuthStore()

  // 空闲判定的**启动判定**：必须排在 fetchProfile 之前 —— 下面任何请求都会
  // 经 axios 请求拦截器刷新活动时间，先拉 profile 就永远判不出「关掉 2 小时
  // 再打开」。非记住我会话超限 = 直接清会话回登录页（理由带在 query 上）。
  if (idleExpiredNow()) {
    auth.clearSession()
    next({ name: 'Login', query: { reason: 'idle' } })
    return
  }

  // After a hard refresh the token is rehydrated from localStorage but the
  // profile is not — re-fetch it once so the username/role (and admin menus)
  // render correctly instead of falling back to the "用户" placeholder.
  if (auth.isLoggedIn && !auth.user) {
    try {
      await auth.fetchProfile()
    } catch {
      // Session invalid — fetchProfile already cleared it; fall through to the
      // requiresAuth check below, which redirects to /login.
    }
  }
  const mustChangePassword = Boolean(auth.isLoggedIn && auth.user?.password_change_required)
  // 账号级 ECharts 渲染器必须在任何页面组件挂载前进模块缓存：图表初始化是同步的，
  // 错过这次就整页都用默认 'svg'（内部单飞，整页生命周期只发一次请求，失败静默回退）。
  // **强制改密会话跳过**：它走 /auth/settings/，会被后端 gate 403
  // password_change_required —— 这次请求除了把用户往强制页再推一次，没有别的用途。
  if (auth.isLoggedIn && !mustChangePassword) {
    await ensureChartRenderer()
  }
  if (mustChangePassword) {
    // 未完成改密：除强制页外一律弹回。反过来「已不需要还停在强制页」也弹回首页，
    // 否则改完密回退浏览历史会看到一个不该再出现的表单。
    if (to.name === 'ForcePasswordChange') next()
    else next({ name: 'ForcePasswordChange' })
    return
  }
  if (to.name === 'ForcePasswordChange') {
    next('/dashboard')
    return
  }
  if (to.meta.requiresAuth && !auth.isLoggedIn) {
    next('/login')
  } else if (to.path === '/login' && auth.isLoggedIn) {
    next('/dashboard')
  } else if (to.meta.requiresAdmin && !auth.isAdmin) {
    // 纵深防御：后端 UserManagementViewSet 已由 FeaturePermission
    // ('user_management') 拦住所有请求（普通用户 403），但没有这道守卫时
    // 普通用户在地址栏敲 #/admin/users 仍会看到完整的管理页骨架。
    next('/dashboard')
  } else {
    next()
  }
})

export default router
