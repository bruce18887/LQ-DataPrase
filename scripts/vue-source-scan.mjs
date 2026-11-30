/**
 * Vue 源码静态扫描的共享判据。
 *
 * **来历**：计划 `docs/superpowers/plans/2026-11-30-ui-iconization.md` 的 Task 4/5 把同一批
 * helper 在 `settingsIconGate` / `dashboardIconGate` / `dataIconGate` 里各抄了一份，
 * 且字形禁则 range 互不一致（`settingsIconGate` 只有 `U+25B0–U+25BF`，看不见 `● ◆`）。
 * Task 6 起新闸一律从这里取，**不再产生第五份拷贝**；Task 10 负责把四份旧闸迁过来。
 *
 * 实现以 `dataIconGate.spec.ts` 为基准（它是四份里判据最严的一份），逐条保持等价语义。
 *
 * 用法与先例同 `scripts/line-limit.mjs`：`frontend/test/unit/*.spec.ts` 用相对路径 import，
 * 判据是纯函数，IO（读文件）留在闸那一侧。
 */

/**
 * 只留「可能是 UI 出口」的正文：剥 HTML 注释、`<style>` 区、CSS 注释、行注释。
 *
 * 为什么必须剥：`components/common/Card.vue:28` 的 `📊` 活在 JSDoc 里、各文件的
 * `// ── 分节线 ──` 落在 U+2500 段、`ParamSelector.vue:75` 的 `⚠` 是注释——
 * 它们都不是渲染出口，不剥离就是满屏误报（计划「实测补充」表最后一行）。
 *
 * `(^\s*|[^:])\/\/` 那条排除了 `https://` 这类冒号后紧跟的双斜杠，别把它简化成 `//`。
 */
export function uiCodeOf(text) {
  return text
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<style[\s\S]*?<\/style>/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^\s*|[^:])\/\/[^\n]*/g, '$1')
}

/**
 * 假字形（该换成真 SVG 组件的位图/几何字符）匹配器。
 *
 * 口径：**裸码位 range，绝不写带 VS16 的组合序列**——写 `⚠️` 会放过裸 `⚠`。
 * 段集取三份旧闸的并集，即 Task 10 的裁定（`c78b0eaf`）：
 * - `U+1F000–1FAFF` emoji（📊📥🔍…）
 * - `U+2300–23FF` 杂项技术（⏱ ⏩…）
 * - `U+25A0–U+25FF` **几何图形整块**（▲▼●◆■□◀▶…）——只写半段会放掉 `● ◆`
 * - `U+2600–U+26FF` 杂项符号（⚠ ☑ ⛔…，`⛔` 在 U+26D4）
 * - `U+2700–U+27BF` 装饰符号（✓ ✂…）
 * - `U+2800–U+28FF` 布莱尔点字（`⠿` 拖拽握柄，豆腐风险全站最高）
 * - `U+2900–U+297F` Supplemental Arrows-A（`⤢ ⤡`，Task 9 目标）
 * - `U+2B00–U+2BFF` 杂项箭头与符号
 * - `U+2139` `ℹ`、`U+FE0F` 变体选择符（单列，因为不在上面任何段里）
 *
 * **刻意不含 `U+2190–U+21FF`（杂项箭头）**：`GageSummary.vue:9` 的正文
 * 「每个槽位对应其工位编号（S1→Site 1 …）」是 Global Constraint 3 不许动的说明文字，
 * 不是图标位；把它算进禁则只有「改文案」或「开豁免」两种收场。主控已裁定把它从禁则拿掉。
 * `─`（U+2500–257F 箱线块）作为排版分隔线由 `uiCodeOf` 的注释剥离处理——
 * 注意它同时也在本正则的 `U+25A0` 段**之外**，所以正文里的 `─` 不会被拦，
 * 这是刻意的（分节线是排版，Task 10 若要禁，得先证明它不是正文）。
 */
export const BAD_GLYPH =
  /[\u{1F000}-\u{1FAFF}\u{2300}-\u{23FF}\u{25A0}-\u{25FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{2800}-\u{28FF}\u{2900}-\u{297F}\u{2B00}-\u{2BFF}\u{2139}\u{FE0F}]/u

/** 图标名必须是 PascalCase 标识符：这两个函数把它拼进 RegExp，别放过任意字符串进来。 */
function assertIconName(icon) {
  if (!/^[A-Z][A-Za-z0-9]*$/.test(icon)) {
    throw new TypeError(`图标名必须是 PascalCase 标识符，收到 ${JSON.stringify(icon)}`)
  }
  return icon
}

/**
 * 模板里的图标位两种合规写法：字面 `<X />`，或**带冒号且直接把图标名写死**的
 * `<component … :is="X" …>`。
 *
 * 刻意不放过：
 * - 冒号-less 的 `<component is="x">`（那是原生元素名，不是组件引用）
 * - 间接引用 `:is="tab.icon"`——它会让「按站点配对」整族同时绿灯：
 *    `dataIconGate` 那批 5 处 Histogram 一旦都走 `tab.icon`，把图标挪到别的页签照样绿。
 *
 * 间接写法不是不能要，是**必须由调用点自己配对**（`DataManagement.vue` 的
 * `icon: List` 数组项 + 渲染点单独钉），不能拿它当「这一站有图标」的证据。
 */
export function iconForm(icon) {
  const name = assertIconName(icon)
  return new RegExp(`<${name}\\s*/>|<component\\b[^>]*:is="\\s*${name}\\s*"`)
}

/**
 * `h()` 渲染函数里的图标位（`dataIconGate` 的 `iconForm` 覆盖不到这里，因为模板不存在）。
 *
 * 先例：`pages/dashboard/components/UphCard.vue:116` 的
 * `h(ElIcon, { class: … }, () => h(QuestionFilled))`。
 *
 * 判据钉的是 `h(X)` 这个**调用形态**——图标组件对象真被交给渲染函数才算数：
 * 只 import 不用它 → 红；退回 `h('span', …, '▶')` 装字符串 → 红。
 * 它不校验 X 外面包的是不是 ElIcon，那是各闸自己按站点补的事（见 selectorIconGate）。
 */
export function hIconForm(icon) {
  const name = assertIconName(icon)
  return new RegExp(`h\\(\\s*${name}\\s*\\)`)
}

/** 剥标签、折叠空白 = 该片段实际朗读出来的文案（图标标签会被剥掉） */
export function visibleText(fragment) {
  return fragment.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
}

/**
 * 取某文件里所有 `class="…*cls…*"` 的 `<tag>` 块内层（默认 div，可给 span/section）。
 * 非贪婪到**第一个**同名闭合标签，所以站点块内不得再嵌同名标签——拿不到块即判红，
 * 站点被整块删掉不会被读成「没命中所以跳过」。
 */
export function blocksOf(code, cls, tag = 'div') {
  const re = new RegExp(
    `<${tag}\\s[^>]*class="[^"]*${cls}[^"]*"[^>]*>([\\s\\S]*?)</${tag}>`,
    'g',
  )
  return [...code.matchAll(re)].map((m) => m[1])
}

/** 按「块内正文含 label」取那一块；取不到返回 undefined */
export function blockByLabel(code, cls, label, tag = 'div') {
  return blocksOf(code, cls, tag).find((b) => visibleText(b).includes(label))
}

/**
 * `<el-button>` 块，成对返回**开标签属性区**与内层。
 * 比 `dataIconGate.buttonBlocks`（只给内层）多给 attrs：四要素判据要看 `text/circle/
 * size/aria-label/data-testid`，它们全在开标签上，从内层取不到。
 */
export function buttonBlocks(code) {
  return [...code.matchAll(/<el-button\b([^>]*)>([\s\S]*?)<\/el-button>/g)].map((m) => ({
    attrs: m[1],
    body: m[2],
  }))
}

/** 原生 `<button>` 块（`WeightFilterChips` 那两颗不走 el-button，别为了套范式改 DOM 语义） */
export function nativeButtonBlocks(code) {
  return [...code.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)].map((m) => ({
    attrs: m[1],
    body: m[2],
  }))
}

/** 某文件从 EP 具名 import 的名字清单；没有该语句返回 null（空判据的反面教材） */
export function epNamedImports(code) {
  const all = [
    ...code.matchAll(/import\s*\{([^}]*)\}\s*from\s*'@element-plus\/icons-vue'/g),
  ]
  if (!all.length) return null
  return all.flatMap((m) =>
    m[1].split(',').map((s) => s.trim()).filter(Boolean),
  )
}

/**
 * 取一个标签文本里某属性的**源码原文**（含引号内的插值表达式，不做求值）。
 * 前缀 `[:@]?` 让它同时吃 `aria-label="x"`、`:aria-label="expr"`、`@click="fn()"`。
 * 返回 null 表示没有该属性——判「aria-label 与 tooltip 同文案」要比两段原文是否相同，
 * 不能只判「都有」，也不能把中文文案钉进闸（改一个字就红在无关的理由上）。
 */
export function attrOf(tagText, name) {
  const m = new RegExp(`(?:^|\\s)[:@]?${name}="([^"]*)"`).exec(tagText)
  return m ? m[1] : null
}

/**
 * 包住 `data-testid="tid"` 那颗控件的 `<el-tooltip>` 块（属性区 + 内层）。
 * 取不到返回 undefined——「图标按钮没有 tooltip」正是要拦的形态之一。
 *
 * 非贪婪到第一个 `</el-tooltip>`：本仓图标按钮不存在 tooltip 套 tooltip，
 * 真出现嵌套时这里会拿错块，届时按站点改，别现在猜。
 */
export function tooltipWrapping(code, tid) {
  const marker = `data-testid="${tid}"`
  for (const m of code.matchAll(/<el-tooltip\b([^>]*)>([\s\S]*?)<\/el-tooltip>/g)) {
    if (m[2].includes(marker)) return { attrs: m[1], body: m[2] }
  }
  return undefined
}

/** 拼 RegExp 前转义字面量：闸不该赌调用方写的 label 里不含 `(` */
export function reEscape(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
