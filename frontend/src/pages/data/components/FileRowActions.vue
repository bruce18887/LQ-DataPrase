<template>
  <div class="file-row-actions">
    <el-tooltip content="查看数据" placement="top">
      <el-button
        text
        circle
        size="small"
        aria-label="查看数据"
        data-testid="file-action-view"
        @click.stop="emit('view')"
      ><el-icon><View /></el-icon></el-button>
    </el-tooltip>
    <!-- 只有 ready 且未被软隐藏的文件能进分析页候选面（`/files/options/` 恒 `is_hidden=False`、
        且 status 只取 ready/error）：隐藏行若放行，跳过去会被 useTabFileParams 的
        「已选文件不在列表里就回退记忆/最新」静默换成另一个文件 —— 用户点 A 却看到 B。 -->
    <!-- 禁用态的 hover 兜底走共享承接层 `ActionTip`（2026-11-30 Task 7 Step 0）：禁用的
         el-button 不派发鼠标事件，EP tooltip 不会弹，原生 `title` 是这里唯一还能解释
         「为什么点不了」的通道。这层原先在本文件里手抄成 `span.action-hover`，是 Task 6
         做出 `ActionTip` 之后全仓最后一份副本；手抄两份的代价是兜底条件会各写各的。
         外层 span 上的 data-testid 靠属性透传落在承接层根节点上（e2e 钉着它）。 -->
    <ActionTip
      label="分析"
      :disabled="!canAnalyze"
      data-testid="file-action-analyze-wrap"
    >
      <el-tooltip content="分析" placement="top">
        <el-button
          text
          circle
          size="small"
          aria-label="分析"
          data-testid="file-action-analyze"
          :disabled="!canAnalyze"
          @click.stop="emit('analyze')"
        ><el-icon><TrendCharts /></el-icon></el-button>
      </el-tooltip>
    </ActionTip>
    <!-- 隐藏态换 View 图标 + 「取消隐藏」：与改造前两颗文字按钮同义，只是收成一颗 -->
    <el-tooltip :content="hidden ? '取消隐藏' : '隐藏'" placement="top">
      <el-button
        text
        circle
        size="small"
        :aria-label="hidden ? '取消隐藏' : '隐藏'"
        data-testid="file-action-hide"
        @click.stop="emit('toggle-hidden')"
      ><el-icon><View v-if="hidden" /><Hide v-else /></el-icon></el-button>
    </el-tooltip>
    <el-tooltip content="删除" placement="top">
      <el-button
        text
        circle
        size="small"
        type="danger"
        aria-label="删除"
        data-testid="file-action-delete"
        @click.stop="emit('delete')"
      ><el-icon><Delete /></el-icon></el-button>
    </el-tooltip>
  </div>
</template>

<script setup lang="ts">
/**
 * 文件列表「操作」列的纯图标按钮组（2026-11-29 Task 9）。
 *
 * 为什么要抽成组件：`FileListTable.vue` 已 555 行（600 行硬约束，机械 owner 是
 * `scripts/line-limit.mjs`），四颗按钮各带 tooltip 的模板塞回表格里会同时顶高行数
 * 与单文件职责。本组件只做「图标 + 可读名 + 发事件」，不含任何业务（确认框、接口
 * 调用仍在 `FileListTab.vue`）。
 *
 * 定位契约：`data-testid="file-action-{view|analyze|hide|delete}"`。文字按钮改成图标后
 * `hasText: '查看'` 一类的旧选择器全部失效，`e2e/data/file-actions.spec.ts` 钉住这四个
 * 属性；`aria-label` 与 tooltip 文案同词，供读屏与 tooltip 用例共用。
 *
 * 颜色只用 EP 语义：`text` + `circle` 让按钮走 `--el-button-text-color`，删除那颗加
 * `type="danger"` 走 `--el-color-danger`（light `#b91c1c` / night `#f5576c`，两套主题的
 * EP 主题文件已各自定义），此处**不写任何十六进制颜色**。
 */
import { View, TrendCharts, Hide, Delete } from '@element-plus/icons-vue'
import ActionTip from '../../../components/common/ActionTip.vue'

defineProps<{
  /** 该行是否已软隐藏（决定第三颗按钮的图标、tooltip 与可读名） */
  hidden: boolean
  /** 该行能否进入分析页（父级算好：ready 且未隐藏） */
  canAnalyze: boolean
}>()

const emit = defineEmits<{
  view: []
  analyze: []
  'toggle-hidden': []
  delete: []
}>()
</script>

<style scoped>
.file-row-actions {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 2px;
}

/* EP 给相邻按钮 12px 的左外边距：4 颗 24px 圆钮 + 3 份 12px 会把 140px 的列撑出滚动条。
   Task 7 Step 0 之后分析钮外面多了一层 `<ActionTip>` 承接层（替代本文件原先手抄的
   span.action-hover），按钮不再是 DOM 兄弟 —— `.el-button + .el-button` 覆盖不到
   「上一颗按钮 → 承接层」那一对；而 `ActionTip.vue` 里那条 `:where()` 全局规则
   又把 12px 补了回来（它按「前一个兄弟是按钮或承接层」匹配）。所以相邻组合必须一起清零。 */
.file-row-actions :deep(.el-button + .el-button),
.file-row-actions :deep(.el-button + .action-tip),
.file-row-actions :deep(.action-tip + .action-tip) {
  margin-left: 0;
}
</style>
