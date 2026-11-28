<script setup lang="ts">
import { computed, ref } from 'vue'
import MockFrame from './MockFrame.vue'
import { toast } from '../useUi'

const pages = [
  { title: 'SFTP 搜索', parent: 'SFTP 浏览器', parentTo: '/sftp', desc: '范围 → 过滤 → 命中' },
  { title: '用户管理', parent: '系统管理', parentTo: '', desc: '账号、角色与锁定状态' },
  { title: '系统设置', parent: '', parentTo: '', desc: '图表、表格、阈值与连接' },
]
const pageIndex = ref(0)
const theme = ref<'浅色' | '夜间'>('浅色')
const menuOpen = ref(false)
const version = '1.0.0-rc.1'
const current = computed(() => pages[pageIndex.value])

function command(action: string) {
  menuOpen.value = false
  const text: Record<string, string> = {
    profile: '打开个人资料对话框（演示）',
    settings: '前往系统设置（演示）',
    logout: '退出登录并回到登录页（演示）',
  }
  toast(text[action] || action)
}
</script>

<template>
  <MockFrame title="全局顶栏">
    <div class="demo-control"><span class="m-label">切换页面身份</span><select v-model.number="pageIndex" class="m-select"><option v-for="(p, i) in pages" :key="p.title" :value="i">{{ p.title }}</option></select></div>
    <div class="topbar-demo">
      <div class="identity">
        <span class="identity-badge" aria-hidden="true">页</span>
        <div><b>{{ current.title }}</b><small v-if="current.parent || current.desc"><span v-if="current.parent">{{ current.parent }}</span><span v-if="current.parent && current.desc"> › </span><span>{{ current.desc }}</span></small></div>
      </div>
      <div class="tools">
        <input class="search" value="搜索（开发中）" disabled aria-label="全局搜索（开发中，已禁用）">
        <button class="icon-btn intro" title="产品介绍书（新标签页打开）" aria-label="打开产品介绍书" @click="toast('在新标签页打开介绍书（演示）')">书</button>
        <button class="icon-btn" :title="theme === '浅色' ? '切换到夜晚模式' : '切换到浅色模式'" @click="theme = theme === '浅色' ? '夜间' : '浅色'">{{ theme === '浅色' ? '月' : '日' }}</button>
        <button class="version" title="点击查看版本信息" @click="toast(`打开关于对话框 · v${version}（演示）`)">v{{ version }}</button>
        <button class="icon-btn" :title="`通知（v${version} 无通知中心）`" aria-label="通知" @click="toast('铃铛当前仅作入口展示，没有通知处理流程')">铃</button>
        <div class="account-wrap">
          <button class="account" aria-haspopup="true" :aria-expanded="menuOpen" @click="menuOpen = !menuOpen"><span class="avatar">U</span><span><b>演示用户</b><small>用户</small></span><span>⌄</span></button>
          <div v-if="menuOpen" class="account-menu">
            <button @click="command('profile')">个人资料</button>
            <button @click="command('settings')">设置</button>
            <button @click="command('logout')">退出登录</button>
          </div>
        </div>
      </div>
    </div>
    <div class="state-row"><span class="tag info">当前主题：{{ theme }}</span><span class="m-label">页面名/面包屑来自 route.meta；「系统管理」不是路由，因此不可点击。</span></div>
    <div class="m-foot">搜索框禁用；介绍书新标签页打开；版本徽标打开关于；铃铛计数为 0；账号菜单提供资料、设置与退出。本复刻不改变介绍书主题。</div>
  </MockFrame>
</template>

<style scoped>
.demo-control { display: flex; align-items: center; gap: 10px; margin-bottom: 12px; }
.topbar-demo { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 10px 12px; border: 1px solid var(--vp-c-border); border-radius: 10px; background: var(--vp-c-bg-soft); }
.identity { display: flex; align-items: center; gap: 9px; min-width: 0; }
.identity-badge { display: grid; place-items: center; width: 30px; height: 30px; border: 1px solid var(--vp-c-brand-1); border-radius: 7px; color: var(--vp-c-brand-1); }
.identity div { display: grid; gap: 2px; }
.identity small { color: var(--vp-c-text-2); font-size: 11px; }
.tools { display: flex; align-items: center; gap: 7px; }
.search { width: 150px; padding: 6px 8px; border: 1px solid var(--vp-c-border); border-radius: 6px; background: var(--vp-c-bg); color: var(--vp-c-text-3); font-size: 11px; }
.icon-btn, .version, .account { border: 1px solid var(--vp-c-border); border-radius: 7px; background: var(--vp-c-bg); color: var(--vp-c-text-1); cursor: pointer; }
.icon-btn { width: 29px; height: 29px; }
.icon-btn.intro { color: var(--vp-c-text-1); font-weight: 700; }
.version { padding: 5px 8px; font-size: 11px; }
.account-wrap { position: relative; }
.account { display: flex; align-items: center; gap: 7px; padding: 4px 7px; text-align: left; }
.account > span:nth-child(2) { display: grid; }
.account small { color: var(--vp-c-text-2); font-size: 10px; }
.avatar { display: grid; place-items: center; width: 25px; height: 25px; border-radius: 50%; background: var(--vp-c-brand-1); color: var(--vp-c-bg); }
.account-menu { position: absolute; z-index: 3; top: calc(100% + 5px); right: 0; min-width: 120px; padding: 5px; border: 1px solid var(--vp-c-border); border-radius: 8px; background: var(--vp-c-bg); box-shadow: 0 8px 20px rgb(0 0 0 / 12%); }
.account-menu button { display: block; width: 100%; padding: 7px 9px; border: 0; border-radius: 5px; background: transparent; color: inherit; text-align: left; cursor: pointer; }
.account-menu button:hover { background: var(--vp-c-bg-soft); }
.state-row { display: flex; flex-wrap: wrap; align-items: center; gap: 9px; margin-top: 10px; }
@media (max-width: 760px) { .topbar-demo { align-items: flex-start; flex-direction: column; } .tools { flex-wrap: wrap; } .search { width: 130px; } }
</style>
