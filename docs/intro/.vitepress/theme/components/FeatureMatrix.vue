<script setup lang="ts">
import { COVERAGE } from '../coverage'
import { FEATURES, FEATURE_GROUP_LABELS } from '../features'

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
  'guide/14-personal': '14 个人中心',
}

const sections = Object.entries(COVERAGE).map(([path, keys]) => ({
  path,
  title: chapterTitles[path] || path,
  groups: keys.map((key) => ({
    key,
    label: FEATURE_GROUP_LABELS[key] || key,
    features: (FEATURES[key] || []).filter((feature) => feature.dev !== true),
  })),
}))
</script>

<template>
  <div class="feature-matrix">
    <div class="intro-note">本表由介绍书功能清单自动生成，只列当前网页端能力；点击功能名会跳到对应功能组并展开完整能力清单。</div>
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
                  <span v-if="feature.since" class="tag ok matrix-new">NEW</span>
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

.matrix-new {
  margin-left: 6px;
  font-size: 9px;
}

.matrix-table a {
  color: var(--vp-c-brand-1);
  text-decoration: none;
}

.matrix-table a:hover {
  text-decoration: underline;
}
</style>
