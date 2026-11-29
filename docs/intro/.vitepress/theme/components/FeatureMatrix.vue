<script setup lang="ts">
import { COVERAGE } from '../coverage'
import { FEATURES } from '../features'

const chapterTitles: Record<string, string> = {
  'guide/01-overview': '01 产品概览与全局入口',
  'guide/02-quickstart': '02 快速上手',
  'guide/03-dashboard': '03 仪表板',
  'guide/04-data': '04 数据管理',
  'guide/05-analysis': '05 数据分析',
  'guide/06-sftp': '06 SFTP 浏览器与搜索',
  'guide/07-weight': '07 权重画图',
  'guide/08-settings': '08 系统设置与双主题',
  'guide/09-admin': '09 用户、文件与操作审计',
}

const keyLabels: Record<string, string> = {
  topbar: '顶栏全局入口',
  about: '关于对话框',
  login: '登录',
  connect: '首次连接',
  settings: '系统设置',
  dashSingle: '单文件分析',
  dashBatch: '批次良率',
  fileList: '文件列表',
  batchData: '组合管理',
  viewData: '查看数据',
  exportTool: '导出工具',
  compare: '文件对比',
  gage: 'Gage Summary',
  buyoff: 'Buyoff Form',
  analysisSingle: '单文件分析',
  wafer: '晶圆图',
  site3d: '3D Site 对比',
  multifile: '多文件分析',
  corr: '相关性对比',
  spc: 'SPC 分析',
  sftpBrowse: '浏览与下载',
  sftpSearch: '搜索',
  weight: '权重画图',
  account: '个人资料与自助改密',
  admin: '用户管理与操作审计',
  adminFiles: '跨用户文件',
}

const sections = Object.entries(COVERAGE).map(([path, keys]) => ({
  path,
  title: chapterTitles[path] || path,
  groups: keys.map((key) => ({
    key,
    label: keyLabels[key] || key,
    features: (FEATURES[key] || []).filter((feature) => feature.dev !== true),
  })),
}))
</script>

<template>
  <div class="feature-matrix">
    <div class="intro-note">本表由介绍书功能清单自动生成，只列已发布版本功能；点击功能名可跳到对应章节的功能卡。</div>
    <section v-for="section in sections" :key="section.path" class="matrix-section">
      <h2>{{ section.title }}</h2>
      <div v-for="group in section.groups" :key="group.key" class="matrix-group">
        <h3>{{ group.label }}</h3>
        <div class="m-table-wrap">
          <table class="m-table matrix-table">
            <thead>
              <tr><th>功能</th><th>说明</th><th>怎么用</th></tr>
            </thead>
            <tbody>
              <tr v-for="feature in group.features" :key="feature.id">
                <td>
                  <a
                    :data-matrix-feature-id="feature.id"
                    :href="`/intro/${section.path}#feature-${feature.id}`"
                  >{{ feature.t }}</a>
                </td>
                <td>{{ feature.d }}</td>
                <td>{{ feature.how }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.matrix-section {
  margin-top: 28px;
}

.matrix-section h2 {
  padding-bottom: 8px;
  border-bottom: 2px solid var(--vp-c-brand-1);
}

.matrix-group h3 {
  margin: 20px 0 8px;
  color: var(--vp-c-brand-1);
}

.matrix-table {
  min-width: 720px;
}

.matrix-table td:first-child {
  min-width: 190px;
  font-weight: 600;
}

.matrix-table a {
  color: var(--vp-c-brand-1);
  text-decoration: none;
}

.matrix-table a:hover {
  text-decoration: underline;
}
</style>
