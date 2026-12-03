<template>
  <el-card shadow="hover" :body-style="{ padding: '8px' }" data-site-stats>
    <div class="table-header">
      <span><el-icon aria-hidden="true"><Position /></el-icon> Site统计</span>
      <ChartSettingsPopover
        title="SITE 统计设置"
        popper-class="dp-site-stats-popper"
        testid="site-stats-settings"
        :width="260"
        :disabled="!!siteStatsError"
      >
        <el-checkbox
          :model-value="siteOnlyItemFail"
          :disabled="dataOnlyBin1"
          @change="emit('update:siteOnlyItemFail', $event)"
        >仅此项 Fail</el-checkbox>
        <div class="site-settings-help">勾选后追加「仅此项 Fail」的 Site 统计；原表不变</div>
        <div v-if="dataOnlyBin1" class="site-settings-hint">Bin1 已移除失败芯片</div>
      </ChartSettingsPopover>
    </div>
    <el-table
      v-if="siteStats.length"
      :data="siteStats"
      size="small"
      :border="true"
      class="dp-table-dense"
      scrollbar-always-on
      :row-class-name="siteRowClass"
      :header-cell-style="{ background: 'var(--bg-3)', fontSize: 'var(--p-fs-micro)', padding: '3px 4px' }"
      :cell-style="{ fontSize: 'var(--p-fs-micro)', padding: '3px 4px' }"
      table-layout="auto"
    >
      <el-table-column prop="Site" label="Site" align="center" min-width="65" />
      <el-table-column prop="Yield" label="Yield" align="center" min-width="75" />
      <el-table-column prop="FailCount" label="Fail" align="center" min-width="55" />
      <el-table-column prop="ExceedMin" label="&lt;Min" align="center" min-width="60" />
      <el-table-column prop="ExceedMax" label="&gt;Max" align="center" min-width="60" />
    </el-table>
    <el-empty
      v-else-if="!siteStatsError"
      description="暂无数据"
      :image-size="40"
    />
    <div v-else class="error-msg">
      {{ siteStatsError }}
    </div>

    <!-- 2026-11-27：勾选「仅此项 Fail」时**追加**第二张表；原表口径与高度不变 -->
    <template v-if="siteOnlyItemFail && !siteStatsError">
      <div class="site-only-title" data-site-stats-only-title>Site统计（仅此项 Fail）</div>
      <el-table
        v-if="siteStatsOnlyItemFail?.length"
        :data="siteStatsOnlyItemFail"
        size="small"
        :border="true"
        class="dp-table-dense"
        scrollbar-always-on
        :row-class-name="siteRowClass"
        :header-cell-style="{ background: 'var(--bg-3)', fontSize: 'var(--p-fs-micro)', padding: '3px 4px' }"
        :cell-style="{ fontSize: 'var(--p-fs-micro)', padding: '3px 4px' }"
        table-layout="auto"
        data-site-stats-only
      >
        <el-table-column prop="Site" label="Site" align="center" min-width="65" />
        <el-table-column prop="Yield" label="Yield" align="center" min-width="75" />
        <el-table-column prop="FailCount" label="Fail" align="center" min-width="55" />
        <el-table-column prop="ExceedMin" label="&lt;Min" align="center" min-width="60" />
        <el-table-column prop="ExceedMax" label="&gt;Max" align="center" min-width="60" />
      </el-table>
      <el-empty
        v-else
        description="当前口径下无芯片"
        :image-size="40"
      />
    </template>
  </el-card>
</template>

<script setup lang="ts">
import ChartSettingsPopover from './ChartSettingsPopover.vue'
// 站点统计语义 = `Position`（与 dashboard 的 Site 良率同形：一站一形）。
// 这张表是左栏常驻的 `useSiteStats(histResult)` 统计表，**不是** 3D 图的配套表；
// 3D 那支自制 `Site3D` 挂在 ChartDock 的「3D柱状图」标题上（follow-up 评审修正）。
import { Position } from '@element-plus/icons-vue'

interface SiteStatRow {
  Site: string | number
  Yield: string | number
  FailCount: string | number
  ExceedMin: string | number
  ExceedMax: string | number
  /** 数字字段（后端下发，供行样式等逻辑使用；展示用字符串在上面） */
  FailCountNum?: number
}

interface Props {
  siteStats: SiteStatRow[]
  siteStatsError: string
  /** 开关打开时后端追加的第二份数组；关闭/无 Site 列时为 null */
  siteStatsOnlyItemFail?: SiteStatRow[] | null
  /** 「仅此项 Fail」口径（store 字段，经 v-model 写回） */
  siteOnlyItemFail?: boolean
  /** Bin1 过滤与「仅此项 Fail」互斥：开关禁用并提示（后端按现有 Bin1 口径算） */
  dataOnlyBin1?: boolean
}

withDefaults(defineProps<Props>(), {
  siteStatsOnlyItemFail: null,
  siteOnlyItemFail: false,
  dataOnlyBin1: false,
})

const emit = defineEmits<{ 'update:siteOnlyItemFail': [value: boolean] }>()

function siteRowClass({ row }: { row: SiteStatRow }) {
  return (row.FailCountNum ?? 0) > 0 ? 'site-fail-row' : ''
}
</script>

<style scoped>
.table-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-weight: 600;
  font-size: var(--p-fs-dense);
  color: var(--text);
  margin-bottom: 6px;
}

/* 弹层内文案：teleport 不改 vnode 的 scoped 属性，类选择器仍能命中 */
.site-settings-help,
.site-settings-hint {
  font-size: var(--p-fs-micro);
  color: var(--text-2);
  margin-top: 6px;
}

.site-settings-hint {
  color: var(--warn);
}

/* 第二张表的标题：与卡头区分层级，两主题只走语义 token */
.site-only-title {
  margin-top: 10px;
  margin-bottom: 4px;
  font-size: var(--p-fs-micro);
  font-weight: 700;
  color: var(--text-2);
}

.error-msg {
  padding: 12px;
  color: var(--error-2);
  font-size: var(--p-fs-micro);
  text-align: center;
}

/* 有 Fail 的行高亮：深红底 + 白字（两主题取 token），hover 同色。
   - 选择器带上两张表都已有的 .dp-table-dense：night 全局
     `:root[data-theme="night"] .el-table__body tr:hover > td.el-table__cell`
     （element-plus-theme.css:570）是 (0,5,2) 且带 !important；本组件 hover 规则
     靠 .dp-table-dense 提到 (0,6,2) 并带 !important，非 hover 版 (0,5,2) 也高于全局
     非 hover 项，因此稳定压过全局，不依赖路由 chunk CSS 与入口 index.css 的注入先后。
   - 旧规则失效的机制是**缺 !important**，与注入顺序无关：旧规则
     `:deep(.el-table tr.site-fail-row > td.el-table__cell)` 编译后是 (0,4,2) 的普通
     声明，night 全局 hover 是 (0,5,2) 且带 !important——特异性和重要性两项都输，
     无论谁后注入都会被全局 hover 底色盖掉。用户报的「鼠标放上去就消失」就是这条
     普通声明被 !important 全局 hover 压过的形态，不是顺序被打破。
   - 行背景过渡由下方**整表 td** 规则关闭（只关 fail 行不够，见那条注释）。
   第二张表（data-site-stats-only）共用本规则，不另写。 */
:deep(.el-table.dp-table-dense tr.site-fail-row > td.el-table__cell),
:deep(.el-table.dp-table-dense tr.site-fail-row:hover > td.el-table__cell) {
  background-color: var(--fail-row-bg) !important;
  color: var(--fail-row-fg) !important;
  font-weight: 700;
}

/* 整表 td 关闭背景过渡：EP 对 1–99 行的表格会加 .el-table--enable-row-transition
   （element-plus table.mjs:30），给 td 0.25s 背景过渡。只关 fail 行的过渡不够——
   行从 fail 变非 fail 时类被移除，td 又拿回 0.25s，旧深红会渐变残留成淡红
   （2026-12-03 用户截图）。两张表共用 .dp-table-dense，一起关。 */
:deep(.el-table.dp-table-dense .el-table__body td.el-table__cell) {
  transition: none !important;
}
</style>
