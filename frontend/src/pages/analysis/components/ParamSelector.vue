<template>
  <div class="param-selector" :class="{ 'param-selector--inline': inline }">
    <div class="selector-label">选择参数 (↑↓ 切换)</div>
    <el-select-v2
      :model-value="selectedParam"
      :options="options"
      placeholder="输入搜索或选择参数..."
      filterable
      clearable
      size="small"
      :style="inline ? 'width: 260px' : 'width: 100%'"
      :filter-method="filterMethod"
      :popper-class="popperClass"
      @change="onParamChange"
      @visible-change="onVisibleChange"
      @contextmenu="onCopySelected"
    >
      <!-- 高亮片段**在这里**算，不是在 computed 里：`el-select-v2` 的 #default 是逐条
           渲染器，虚拟窗口每帧只渲染十来行（2026-11-13 实测 1723 项的文件上 DOM 里 11 行，
           输入 '1' 命中 585 项时 highlightSegments 只被调用 33 次）。旧写法在 listView 里
           给每个匹配项预建 segments 数组，那是性能批 d1146dd 治掉的东西（原注释：1,702 项
           的文件上每次击键建 1,702 份），全量渲染后放回来就是原样回退。 -->
      <template #default="{ item }">
        <div
          class="param-option"
          @contextmenu="copyOptionName($event, String(item.label), '参数名')"
        >
          <span class="param-name">
            <!-- 分段算的是 **label**：EP 自己的兜底渲染的也是 `getLabel(item)`
                 （`select-v2/src/select-dropdown.mjs:110`）。今天 label===String(value)，
                 换成 item.value 看不出差别，但后面三个下拉一旦 label≠value（序列号要有
                 「SN-3」这类展示名），照抄的这段就会高亮一个屏幕上根本不存在的文本。 -->
            <span
              v-for="(seg, i) in segmentsFor(String(item.label))"
              :key="i"
              :class="{ 'param-name__hit': seg.mark }"
            >{{ seg.text }}</span>
          </span>
        </div>
      </template>
      <template #footer>
        <!-- 封顶取消了，但列表规模仍然要说：用户需要知道自己在看的不是残缺列表。
             两支措辞（2026-11-13 批1 Task 9 与另三个下拉统一）：`total` 是**过滤后**的
             命中数，搜索态再写「共」就是拿 585 冒充全集规模（1,723 项的文件上搜 '1'）。
             无关键词那支保留「共 N 项」——单选控件没有「全选匹配」这个动作，
             报全集规模对用户有用，另三个 multiple 下拉的「按 Enter 全选」在这里没有对应物。 -->
        <div v-if="hasKeyword" class="param-count-hint">匹配 {{ total }} 项</div>
        <div v-else class="param-count-hint">共 {{ total }} 项</div>
      </template>
    </el-select-v2>
    <div class="nav-buttons">
      <!-- 2026-11-30 Task 7：`◀ 上一个` / `下一个 ▶` 里的 `◀`/`▶` 是字体字形（U+25C0/U+25B6），
           换成 ArrowLeft/ArrowRight 后不再依赖字体（无 Segoe UI Symbol 的机器上不再是豆腐）。
           文案进 aria-label + tooltip；两颗都带 `:disabled`，禁用态由 ActionTip 兜住。 -->
      <ActionTip label="上一个" :disabled="params.length === 0">
        <el-button
          text circle size="small" aria-label="上一个" data-testid="param-action-prev"
          :disabled="params.length === 0" @click="onPrev"
        ><el-icon><ArrowLeft /></el-icon></el-button>
      </ActionTip>
      <ActionTip label="下一个" :disabled="params.length === 0">
        <el-button
          text circle size="small" aria-label="下一个" data-testid="param-action-next"
          :disabled="params.length === 0" @click="onNext"
        ><el-icon><ArrowRight /></el-icon></el-button>
      </ActionTip>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { ElMessage } from 'element-plus'
import { ArrowLeft, ArrowRight } from '@element-plus/icons-vue'

import ActionTip from '../../../components/common/ActionTip.vue'
import { buildSelectView, highlightSegments } from '../../../utils/selectOptions'
import { copyOptionName } from '../../../utils/clipboard'

const props = withDefaults(defineProps<{
  params: string[]
  selectedParam: string
  /** teleport 到 body 的下拉面板**实例级** class：ParamSelector 在单文件 tab
   * （非 lazy 常驻）与多文件 tab 各挂一个，同名 popper 会让隐藏 pane 的面板
   * 参与全局可见性查询——reference 零尺寸导致 popper 逐帧重定位、
   * `.first()` 误点另一个 tab 的选项（lessons 2026-09-05）。
   * ⚠ 迁 v2 后它只挂在外层 `.el-popper` 上（v1 还会把同一个 class 复制一份到内层
   * `.el-select-dropdown`，`select-v2/src/select-dropdown.mjs:155` 没有那一项），
   * 所以定位必须落在 `.el-popper.<这里>` —— 那也正是 `helpers/params.ts` 的写法。 */
  popperClass?: string
  /** inline：横向单行（label + select + 上下一个），用于单文件 tab 顶部冻结行；
      默认纵向堆叠（多文件 tab 的 top-bar 布局不变） */
  inline?: boolean
}>(), { popperClass: 'dp-param-popper-single', inline: false })

const emit = defineEmits<{
  'update:selectedParam': [value: string]
}>()

const filterText = ref('')

/** 视图 = 过滤 → 前缀优先排序 → {value,label} 映射；无截断（见 utils 的注释） */
const view = computed(() => buildSelectView(props.params, filterText.value))
const options = computed(() => view.value.options)
const total = computed(() => view.value.total)

/** footer 措辞的分支判据：与 `buildSelectView` 内部同一条归一化（trim 后非空才算有关键词）。
 *  纯空格 = 「没输入」，那一支 `total` 就是全量，只能落在「共 N 项」。 */
const hasKeyword = computed(() => filterText.value.trim() !== '')

/** 由 #default 逐条渲染器调用 ⇒ 只对虚拟窗口内的项计算 */
function segmentsFor(name: string) {
  return highlightSegments(name, filterText.value)
}

/**
 * `el-select-v2` 的 filter-method 在 2.14.0 里**不过滤**，只是回调
 * （`select-v2/src/useSelect.mjs:114-132`）。这里只记关键词，过滤由上面的 `view` 承担。
 */
function filterMethod(query: string) {
  filterText.value = query
}

/** 下拉框关闭时清空过滤 */
function onVisibleChange(visible: boolean) {
  if (!visible) filterText.value = ''
}

function onParamChange(val: string) {
  emit('update:selectedParam', val)
}

/** 右键已选中的输入框：复制完整参数名。 */
function onCopySelected(event: MouseEvent) {
  if (props.selectedParam) void copyOptionName(event, props.selectedParam, '参数名')
}

/** ◀上一个/下一个▶：推进逻辑只有这一份（父组件曾经还有一份同逻辑副本，
 *  与这里的 emit 叠成「点一次跳两项」，2026-10-17 删掉）。
 *
 *  2026-12-02 边界语义（需求 3）：到边不再静默回绕到另一头，改为 info 提示
 *  「已经是第一个/最后一个测试项了哦」—— 回绕让人以为「还有下一项」，在
 *  1,700 项的列表上等于把「到头了」这条信息删掉。索引口径不变：idx === -1
 *  （当前参数不在列表里，例如切文件后还没选中）仍保留旧语义 next→首项、
 *  prev→末项，那是「没选中」而不是「到边」，不该弹提示。
 *  `grouping: true`：连点到边时复用同一条 message（只加角标），不堆成一片。 */
function onPrev() {
  const idx = props.params.indexOf(props.selectedParam)
  if (props.params.length === 0) return
  if (idx === 0) {
    ElMessage({ type: 'info', message: '已经是第一个测试项了哦', grouping: true })
    return
  }
  emit('update:selectedParam', idx > 0 ? props.params[idx - 1] : props.params[props.params.length - 1])
}

function onNext() {
  const idx = props.params.indexOf(props.selectedParam)
  if (props.params.length === 0) return
  if (idx === props.params.length - 1) {
    ElMessage({ type: 'info', message: '已经是最后一个测试项了哦', grouping: true })
    return
  }
  emit('update:selectedParam', props.params[idx + 1])
}
</script>

<style scoped>
.param-selector {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.selector-label {
  font-size: var(--p-fs-micro);
  color: var(--text-2);
  font-weight: 500;
}

/* 两颗从「◀ 上一个 / 下一个 ▶」的宽按钮收成 24px 圆钮（Task 7）：原先 flex:1 + padding
   让它们撑满整行，圆钮会被拉成椭圆 —— 尺寸交回 EP 的 circle 口径，这里只留定距与居中。
   注意 flex:1 已不该落在按钮上：承接层才是 flex 项（按钮在 span 里面）。 */
.nav-buttons {
  display: flex;
  justify-content: center;
  gap: 8px;
}

/* ActionTip 的 :where() 全局规则会给「承接层 + 承接层」补 12px；本行自己用 gap 定距 */
.nav-buttons :deep(.action-tip + .action-tip) {
  margin-left: 0;
}

/* 24px 圆钮原本没有任何边界，不悬停时看不出可点范围。给方边框把点击区域画出来：
   颜色与底色全走 token，light/night 各一套；悬停才染品牌色，避免静态下多出两种强调。 */
.nav-buttons :deep(.el-button.is-circle) {
  border: 1px solid var(--border-2);
  border-radius: 4px;
  background: var(--bg-2);
}
.nav-buttons :deep(.el-button.is-circle:hover:not(.is-disabled)) {
  border-color: var(--brand);
  color: var(--brand);
}

/* inline：单行不换行、按钮自适应宽度（不撑满） */
.param-selector--inline {
  flex-direction: row;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.param-selector--inline .selector-label {
  white-space: nowrap;
}
.param-selector--inline .nav-buttons {
  flex: none;
}

.param-option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
}

.param-name {
  font-size: var(--p-fs-small);
  color: var(--text);
}

.param-name__hit {
  color: var(--brand);
  font-weight: 600;
  background-color: color-mix(in srgb, var(--brand) 15%, transparent);
  padding: 0 2px;
  border-radius: 2px;
}

/* 全量计数提示（footer 槽）：两主题都走 token，不写死颜色 */
.param-count-hint {
  font-size: var(--p-fs-micro);
  color: var(--text-2);
  text-align: center;
}
</style>
