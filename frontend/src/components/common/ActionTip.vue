<template>
  <span class="action-tip" :title="disabled ? label : undefined">
    <el-tooltip :content="label" :placement="placement">
      <slot />
    </el-tooltip>
  </span>
</template>

<script setup lang="ts">
/**
 * 图标按钮的「tooltip + 禁用态兜底」承接层。
 *
 * **为什么需要这一层**（`FileRowActions.vue:16–18` 实测记录，Task 6 评审 Finding 2）：
 * 浏览器不给禁用控件派发鼠标事件，`<el-tooltip>` 直接包 `<el-button disabled>` 时
 * mouseenter 根本不触发——图标化把「全选/清空」这些文案从正文搬进 tooltip 之后，
 * 禁用态就再没有任何通道解释「这颗淡灰的 ⊖ 是什么、为什么点不了」。
 * 解法是在外面接一层 `<span>`：禁用态把同一串文案落进原生 `title`（原生 title 走的是
 * 命中测试的祖先链，不受「禁用控件不派发事件」影响），启用态把 `title` 置空——
 * 否则原生 title 与 EP tooltip 会重影。**这就是 `disabled ? label : undefined`
 * 而不是恒给 `title` 的原因**，`e2e/data/file-actions.spec.ts:71` 与
 * `file-hidden.spec.ts:116,172` 分别钉住这一对。
 *
 * **为什么做成组件而不是每处抄 span**：Task 6 一批就是 11 处禁用态站点。十份手抄的
 * 内联兜底正是 `docs/tasks/lessons.md` 反复点名的漂移源（改一处漏九处，且兜底条件与
 * 按钮 `:disabled` 会各写各的）。调用点只需 `label` 与 `disabled` 两项，且 `label`
 * 同时喂 tooltip 与 title，杜绝「tooltip 改了 title 没改」。
 *
 * 用法（`label` 与按钮的 `aria-label` 同串、`disabled` 与按钮的 `:disabled` 同表达式，
 * 两条同值关系由 `test/unit/selectorIconGate.spec.ts` 钉着）：
 *
 * ```vue
 * <ActionTip label="清空" :disabled="selected.length === 0">
 *   <el-button text circle size="small" aria-label="清空" data-testid="matrix-action-clear"
 *              :disabled="selected.length === 0" @click="clearAll"><el-icon><Remove /></el-icon></el-button>
 * </ActionTip>
 * ```
 */
withDefaults(
  defineProps<{
    /** tooltip 文案；禁用态同时作为原生 `title` 兜底 */
    label: string
    /** 被包控件是否处于禁用态（与按钮的 `:disabled` 同表达式） */
    disabled?: boolean
    placement?: string
  }>(),
  { disabled: false, placement: 'top' },
)
</script>

<style scoped>
/* inline-flex：按钮保持原尺寸与基线对齐，不会因多一层块级盒而换行 */
.action-tip {
  display: inline-flex;
}
</style>

<style>
/**
 * EP 的相邻外边距是 `.el-button + .el-button{margin-left:12px}`——它按 **DOM 兄弟**
 * 匹配。本组件在按钮外罩了一层 span，同排按钮不再是兄弟，12px 会凭空消失
 * （实测 `.matrix-param-actions` 两颗之间原本 4px gap + 12px margin = 16px）。
 * 这条按「前一个兄弟也是按钮或承接层」把外边距补回来，让加层不改观感。
 * 刻意用 `:where()` 把选择器权重压到 0+1：各页要收更紧的间距时，
 * 页面自己的 `:deep(.action-tip + .action-tip)`（带 scope 属性，权重更高）照常优先。
 */
:where(.el-button, .action-tip) + .action-tip {
  margin-left: 12px;
}
</style>
