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
 * 判据是纯函数。IO 的分工按计划的 Task 10 Step 1 收口在这一版：**取文件清单的 walk 与
 * 读正文的 read 也在内核里**（`walkSources` / `readSource`），壳只负责「扫哪些根目录 + 断言」。
 * 理由与 `line-limit.mjs` 一致——IO 一旦各闸各写一份，就会有人漏掉某个目录、
 * 有人排序不同，全站闸的适用面从一次 grep 变成五份互不一致的清单。
 *
 * 内核自测在 `frontend/test/unit/vueSourceScan.spec.ts`（Task 10 的全站闸要直接吃这里，
 * 没有对照样本的话，任何人把剥离规则写宽一点就会让五份闸一起静默绿）。
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/** 剥掉的片段换成等量换行：输出与源码逐行对齐，Task 10 报违规才报得出真实行号。 */
const blankOut = (match) => match.replace(/[^\n]/g, '')

/**
 * 等长掩码：把 `<!-- … -->` 逐个字符换成空格（换行保留），**长度与原文逐字相同**，
 * 所以下标可以直接拿来切原文。只给「找区块边界」的深度配平用，不参与输出。
 */
const maskComments = (text) => text.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ' '))

/**
 * 根级 SFC 区块（`<template>` / `<script>` / `<style>`）的位置。
 *
 * 「根级」= 开标签顶格（行首无缩进），本仓 191 个 `.vue` 全是这个形状（prettier 出口）。
 * 缩进的 `<template v-if>` / `<template #footer>` 是模板**内部**的具名插槽与条件包裹，
 * 不是区块边界，所以闭合靠同标签的嵌套深度配平，而不是「遇第一个 `</template>` 就收」。
 * 未配平（写法异常）时整段不当区块，退回按脚本语法处理，宁可多扫也不静默漏。
 *
 * **深度配平必须在「注释已掩码」的副本上做**：真实文件把 `<template #label>` 写在模板
 * HTML 注释里（`DashboardPage.vue:4` / `SettingsPage.vue:4`），数到它深度就永远回不到 0，
 * 根 `<template>` 整块被丢弃、退回脚本语法 → 模板里 `宽//高 ▲` 静默漏、`<!-- ▲ -->` 误报。
 * `maskComments` 只换字符不删字符，掩码与原文等长，切原文时下标仍一一对应。
 */
function regionsOf(text) {
  const masked = maskComments(text)
  const found = []
  for (const tag of ['template', 'script', 'style']) {
    const open = new RegExp(`^<${tag}\\b[^>]*>`, 'gm')
    let m
    while ((m = open.exec(masked))) {
      const scan = new RegExp(`<(/?)${tag}\\b`, 'g')
      scan.lastIndex = m.index + m[0].length
      let depth = 1
      let s
      while ((s = scan.exec(masked))) {
        depth -= s[1] === '/' ? 1 : -1
        if (depth === 0) break
      }
      if (!s || depth !== 0) {
        open.lastIndex = m.index + m[0].length
        continue
      }
      const end = text.indexOf('>', s.index) + 1
      found.push({
        kind: tag,
        start: m.index,
        end,
        raw: text.slice(m.index, end),
        body: text.slice(m.index + m[0].length, s.index),
      })
      open.lastIndex = end
    }
  }
  return found.sort((a, b) => a.start - b.start)
}

/**
 * 该文本识别到的根级 SFC 区块种类（按源码顺序）。
 *
 * 全站闸靠它断言「每个 `.vue` 都真的产出了 template 区」：`regionsOf` 只认**顶格**的根级
 * 开标签，某份 `.vue` 的根 `<template>` 一旦缩进或未配平，整份文件退回脚本注释语法，
 * 模板正文里的 `//` 会把那一行整行豁免（`宽//高 ▲` 静默漏网）——扫描器在这一步是 fail-open 的，
 * 没有这条断言，这个洞无声无息。失红时调用方要点名没产出 template 区的文件。
 */
export function sfcRegionKinds(text) {
  return regionsOf(text).map((region) => region.kind)
}

/** 脚本语法的注释：`/* … *\/` 与 `//…`。 */
function stripScript(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, blankOut)
    .replace(/(^\s*|[^:])\/\/[^\n]*/g, '$1')
}

/** 模板语法的注释：只有 `<!-- … -->`。 */
function stripTemplate(text) {
  return text.replace(/<!--[\s\S]*?-->/g, blankOut)
}

/**
 * 区块之外（前导 / 尾部 / 整份非 SFC）的文本：两条语法都要剥。
 *
 * 为什么不是只剥脚本注释：SFC 的 `<template>` 之前常有一整块 HTML 注释说明来历
 * （`ChartDock.vue:1-8` 的正文就含 `⠿` / `⤢`），而 `.ts` / e2e spec 整份都走这条路径。
 * 顺序不能反：先剥 `<!-- -->`（HTML 注释里可以出现 `//`），再按脚本语法剥 `//` 与块注释。
 */
function stripBetween(text) {
  return stripScript(stripTemplate(text))
}

/**
 * 字符引用 → 它渲染出来的那个码位，**一遍扫完**数字引用与命名实体（Task 13 合并）。
 *
 * **为什么必须有这一步**（Task 12b 的漏法）：`pages/analysis/AnalysisPage.vue:19–34`
 * 的四个页签把图标写成 `label="&#128202; 单文件分析"`。`&#128202;` 是**纯 ASCII 文本**，
 * 按码位匹配的 `BAD_GLYPH` 一个字节都碰不到它 —— 全站闸 208 条当时全绿，产品里渲染的
 * 却是真的 📊。Vue 模板解析器会把这些引用解成码位再渲染（实测 `@vue/compiler-dom`：
 * `&#128202;`、`&#x1F4CA;`、连**不带分号**的 `&#128202` 都解），扫描器要先做同一件事。
 *
 * **数字引用为什么分号可选**：只认带分号的写法，等于把漏法降级成「少打一个分号就能穿过闸」。
 * 尾随的十六进制/十进制数字一律并进引用（`&#128202abc` 的 `abc` 不是数字，自然终止，
 * 与 Vue 实测一致）。**命名实体反过来必须带分号**：`&check`（无分号）Vue 渲染的是字面量，
 * 解它只会制造假阳；带分号的写法见 `NAMED_GLYPH_ENTITIES`。
 *
 * **为什么必须一遍扫完**：两遍分别解（先数字再命名、或反过来）会把「解出来的 `&`」当新引用
 * 再解一次。实测 `@vue/compiler-dom` 对 `&amp;#128202;` 渲染的是字面量 `&#128202;`、
 * 对 `&#38;check;` 渲染的是字面量 `&check;` —— 两遍解会把这两处错读成 📊 / ✓（假阳）。
 * `String.replace` 不重扫替换结果，单条正则天然满足这条语义。
 *
 * **刻意不解**：
 * - **控制字符**（`&#10;` 换行、`&#9;` 制表）：解了会改行数，`uiCodeOf` 的「输出与源码
 *   逐行对齐」当场失效（报违规会指错行）；它们本来也不是字形。
 * - **表外的命名实体**（`&amp;` / `&nbsp;` / `&times;` / `&hellip;` …）：解出来不在禁则段，
 *   解它们对判据零收益；`&times;` 是 `×` U+00D7，禁则段刻意不含它（「行数 × 列数」）。
 *
 * 越界码位（> U+10FFFF）与代理区（D800–DFFF）原样返回：它们解不出字形，
 * 改写成替换字符反而让「输出的正文」与源码失真。
 */
/**
 * 命名实体的 **curated 解码表**：只收解码后码位落进 `BAD_GLYPH` 禁则段的 HTML5 名字。
 *
 * **为什么必须解**（Task 13 的漏法）：`&check;` / `&star;` / `&cross;` 是纯 ASCII，
 * 扫描器按码位匹配时一个字节都碰不到它，而 Vue 的模板解析器会先解再渲染 ——
 * 产品里出现的是真的 ✓ ☆ ✗。与 Task 12b 的数字引用（`&#128202;`）是同一个洞的两种写法，
 * 只是入口从「任意码位」换成了「固定别名」。
 *
 * **为什么是 curated 而不是整表**：HTML5 命名实体共 **2231** 个（WHATWG `entities.json`，
 * 含 106 个无分号的 legacy 写法），整表 vendoring 进内核不划算；其中能落进禁则段的只有
 * **265** 个，其余 1966 个解出来是拉丁/希腊字母、数学运算符、排版符号，不在禁则里。
 * 本表逐条按「解码后码位 ∈ 禁则段」筛出（2026-12-02 用 `entities@7` 与
 * `@vue/compiler-dom` 双向核对过），按码位分块归组、块内按名字排序。
 * 无分号的 legacy 名字里**没有**任何一个落进禁则段（实测 0 个）。
 *
 * **边界（诚实声明）**：表内的名字按它的字形判；**表外的名字本闸看不见**。
 * 这不是疏忽，是口径：表外名字解出的码位不在禁则里，看不见也无害；将来 WHATWG 若新增
 * 落进禁则段的名字，要做的是更新这张表（判据在 `frontend/test/unit/vueSourceScan.spec.ts`
 * 的同名 describe：逐条探针 + 必须存在的名字清单 + 规模下限），而不是给人开豁免。
 *
 * 值的写法：单码位直接写字形；多码位（目前只有 `nrarrc` 的「⤳ + 组合斜线」）用转义。
 */
export const NAMED_GLYPH_ENTITIES = new Map([
  // U+2300–23FF 杂项技术（54 个名字）
  ['angzarr', '⍼'],
  ['barwed', '⌅'],
  ['Barwed', '⌆'],
  ['barwedge', '⌅'],
  ['bbrk', '⎵'],
  ['bbrktbrk', '⎶'],
  ['bnot', '⌐'],
  ['cylcty', '⌭'],
  ['dlcorn', '⌞'],
  ['dlcrop', '⌍'],
  ['doublebarwedge', '⌆'],
  ['drcorn', '⌟'],
  ['drcrop', '⌌'],
  ['elinters', '⏧'],
  ['frown', '⌢'],
  ['lceil', '⌈'],
  ['LeftCeiling', '⌈'],
  ['LeftFloor', '⌊'],
  ['lfloor', '⌊'],
  ['llcorner', '⌞'],
  ['lmoust', '⎰'],
  ['lmoustache', '⎰'],
  ['lrcorner', '⌟'],
  ['ovbar', '⌽'],
  ['OverBrace', '⏞'],
  ['OverBracket', '⎴'],
  ['OverParenthesis', '⏜'],
  ['profalar', '⌮'],
  ['profline', '⌒'],
  ['profsurf', '⌓'],
  ['rceil', '⌉'],
  ['rfloor', '⌋'],
  ['RightCeiling', '⌉'],
  ['RightFloor', '⌋'],
  ['rmoust', '⎱'],
  ['rmoustache', '⎱'],
  ['sfrown', '⌢'],
  ['smile', '⌣'],
  ['solbar', '⌿'],
  ['ssmile', '⌣'],
  ['target', '⌖'],
  ['tbrk', '⎴'],
  ['telrec', '⌕'],
  ['topbot', '⌶'],
  ['trpezium', '⏢'],
  ['ulcorn', '⌜'],
  ['ulcorner', '⌜'],
  ['ulcrop', '⌏'],
  ['UnderBrace', '⏟'],
  ['UnderBracket', '⎵'],
  ['UnderParenthesis', '⏝'],
  ['urcorn', '⌝'],
  ['urcorner', '⌝'],
  ['urcrop', '⌎'],

  // U+2500–257F 箱线/制表（41 个名字）
  ['boxdl', '┐'],
  ['boxdL', '╕'],
  ['boxDl', '╖'],
  ['boxDL', '╗'],
  ['boxdr', '┌'],
  ['boxdR', '╒'],
  ['boxDr', '╓'],
  ['boxDR', '╔'],
  ['boxh', '─'],
  ['boxH', '═'],
  ['boxhd', '┬'],
  ['boxhD', '╥'],
  ['boxHd', '╤'],
  ['boxHD', '╦'],
  ['boxhu', '┴'],
  ['boxhU', '╨'],
  ['boxHu', '╧'],
  ['boxHU', '╩'],
  ['boxul', '┘'],
  ['boxuL', '╛'],
  ['boxUl', '╜'],
  ['boxUL', '╝'],
  ['boxur', '└'],
  ['boxuR', '╘'],
  ['boxUr', '╙'],
  ['boxUR', '╚'],
  ['boxv', '│'],
  ['boxV', '║'],
  ['boxvh', '┼'],
  ['boxvH', '╪'],
  ['boxVh', '╫'],
  ['boxVH', '╬'],
  ['boxvl', '┤'],
  ['boxvL', '╡'],
  ['boxVl', '╢'],
  ['boxVL', '╣'],
  ['boxvr', '├'],
  ['boxvR', '╞'],
  ['boxVr', '╟'],
  ['boxVR', '╠'],
  ['HorizontalLine', '─'],

  // U+25A0–25FF 几何图形（42 个名字）
  ['bigcirc', '◯'],
  ['bigtriangledown', '▽'],
  ['bigtriangleup', '△'],
  ['blacksquare', '▪'],
  ['blacktriangle', '▴'],
  ['blacktriangledown', '▾'],
  ['blacktriangleleft', '◂'],
  ['blacktriangleright', '▸'],
  ['cir', '○'],
  ['dtri', '▿'],
  ['dtrif', '▾'],
  ['EmptySmallSquare', '◻'],
  ['EmptyVerySmallSquare', '▫'],
  ['FilledSmallSquare', '◼'],
  ['FilledVerySmallSquare', '▪'],
  ['fltns', '▱'],
  ['lltri', '◺'],
  ['loz', '◊'],
  ['lozenge', '◊'],
  ['ltri', '◃'],
  ['ltrif', '◂'],
  ['marker', '▮'],
  ['rect', '▭'],
  ['rtri', '▹'],
  ['rtrif', '▸'],
  ['squ', '□'],
  ['square', '□'],
  ['Square', '□'],
  ['squarf', '▪'],
  ['squf', '▪'],
  ['triangle', '▵'],
  ['triangledown', '▿'],
  ['triangleleft', '◃'],
  ['triangleright', '▹'],
  ['tridot', '◬'],
  ['ultri', '◸'],
  ['urtri', '◹'],
  ['utri', '▵'],
  ['utrif', '▴'],
  ['xcirc', '◯'],
  ['xdtri', '▽'],
  ['xutri', '△'],

  // U+2600–26FF 杂项符号（19 个名字）
  ['bigstar', '★'],
  ['clubs', '♣'],
  ['clubsuit', '♣'],
  ['diamondsuit', '♦'],
  ['diams', '♦'],
  ['female', '♀'],
  ['flat', '♭'],
  ['hearts', '♥'],
  ['heartsuit', '♥'],
  ['male', '♂'],
  ['natur', '♮'],
  ['natural', '♮'],
  ['phone', '☎'],
  ['sharp', '♯'],
  ['spades', '♠'],
  ['spadesuit', '♠'],
  ['star', '☆'],
  ['starf', '★'],
  ['sung', '♪'],

  // U+2700–27BF 装饰符号（9 个名字）
  ['check', '✓'],
  ['checkmark', '✓'],
  ['cross', '✗'],
  ['lbbrk', '❲'],
  ['malt', '✠'],
  ['maltese', '✠'],
  ['rbbrk', '❳'],
  ['sext', '✶'],
  ['VerticalSeparator', '❘'],

  // U+2900–297F Supplemental Arrows-A（100 个名字）
  ['bkarow', '⤍'],
  ['cudarrl', '⤸'],
  ['cudarrr', '⤵'],
  ['cularrp', '⤽'],
  ['curarrm', '⤼'],
  ['dbkarow', '⤏'],
  ['DDotrahd', '⤑'],
  ['dfisht', '⥿'],
  ['dHar', '⥥'],
  ['DownArrowBar', '⤓'],
  ['DownLeftRightVector', '⥐'],
  ['DownLeftTeeVector', '⥞'],
  ['DownLeftVectorBar', '⥖'],
  ['DownRightTeeVector', '⥟'],
  ['DownRightVectorBar', '⥗'],
  ['drbkarow', '⤐'],
  ['duhar', '⥯'],
  ['erarr', '⥱'],
  ['gtrarr', '⥸'],
  ['harrcir', '⥈'],
  ['hksearow', '⤥'],
  ['hkswarow', '⤦'],
  ['larrbfs', '⤟'],
  ['larrfs', '⤝'],
  ['larrpl', '⤹'],
  ['larrsim', '⥳'],
  ['latail', '⤙'],
  ['lAtail', '⤛'],
  ['lbarr', '⤌'],
  ['lBarr', '⤎'],
  ['ldca', '⤶'],
  ['ldrdhar', '⥧'],
  ['ldrushar', '⥋'],
  ['LeftDownTeeVector', '⥡'],
  ['LeftDownVectorBar', '⥙'],
  ['LeftRightVector', '⥎'],
  ['LeftTeeVector', '⥚'],
  ['LeftUpDownVector', '⥑'],
  ['LeftUpTeeVector', '⥠'],
  ['LeftUpVectorBar', '⥘'],
  ['LeftVectorBar', '⥒'],
  ['lfisht', '⥼'],
  ['lHar', '⥢'],
  ['lharul', '⥪'],
  ['llhard', '⥫'],
  ['lrhard', '⥭'],
  ['ltlarr', '⥶'],
  ['lurdshar', '⥊'],
  ['luruhar', '⥦'],
  ['Map', '⤅'],
  ['nearhk', '⤤'],
  ['nesear', '⤨'],
  ['nrarrc', '\u2933\u0338'],
  ['nvHarr', '⤄'],
  ['nvlArr', '⤂'],
  ['nvrArr', '⤃'],
  ['nwarhk', '⤣'],
  ['nwnear', '⤧'],
  ['rarrap', '⥵'],
  ['rarrbfs', '⤠'],
  ['rarrc', '⤳'],
  ['rarrfs', '⤞'],
  ['rarrpl', '⥅'],
  ['rarrsim', '⥴'],
  ['Rarrtl', '⤖'],
  ['ratail', '⤚'],
  ['rAtail', '⤜'],
  ['rbarr', '⤍'],
  ['rBarr', '⤏'],
  ['RBarr', '⤐'],
  ['rdca', '⤷'],
  ['rdldhar', '⥩'],
  ['ReverseUpEquilibrium', '⥯'],
  ['rfisht', '⥽'],
  ['rHar', '⥤'],
  ['rharul', '⥬'],
  ['RightDownTeeVector', '⥝'],
  ['RightDownVectorBar', '⥕'],
  ['RightTeeVector', '⥛'],
  ['RightUpDownVector', '⥏'],
  ['RightUpTeeVector', '⥜'],
  ['RightUpVectorBar', '⥔'],
  ['RightVectorBar', '⥓'],
  ['RoundImplies', '⥰'],
  ['ruluhar', '⥨'],
  ['searhk', '⤥'],
  ['seswar', '⤩'],
  ['simrarr', '⥲'],
  ['subrarr', '⥹'],
  ['suplarr', '⥻'],
  ['swarhk', '⤦'],
  ['swnwar', '⤪'],
  ['toea', '⤨'],
  ['tosa', '⤩'],
  ['Uarrocir', '⥉'],
  ['udhar', '⥮'],
  ['ufisht', '⥾'],
  ['uHar', '⥣'],
  ['UpArrowBar', '⤒'],
  ['UpEquilibrium', '⥮'],
])

/**
 * 一条正则同时吃数字引用与命名实体：替换结果不会被 `String.replace` 重扫，
 * 所以「解出来的 `&`」不会二次解码（`&amp;#128202;` / `&#38;check;` 与 Vue 一致，见上方口径）。
 * 数字引用分号可省（`&#128202abc` 的 `abc` 不是数字，自然终止）；命名实体必须带分号。
 */
const CHAR_REF = /&(?:#(?:[xX]([0-9a-fA-F]+)|(\d+));?|([A-Za-z][A-Za-z0-9]*);)/g
const decodeCharRefs = (text) =>
  text.replace(CHAR_REF, (match, hex, dec, name) => {
    if (name !== undefined) return NAMED_GLYPH_ENTITIES.get(name) ?? match
    const cp = hex ? parseInt(hex, 16) : Number(dec)
    if (!Number.isFinite(cp) || cp < 0x20 || cp > 0x10ffff) return match
    if (cp >= 0xd800 && cp <= 0xdfff) return match
    return String.fromCodePoint(cp)
  })

/**
 * 只留「可能是 UI 出口」的正文：**按 SFC 区块分别选注释语法**——
 * template 区只剥 `<!-- … -->`，script 区剥 `//` 与 `/* … *\/`，`<style>` 区整块抹平，
 * 区块之外的文本两条语法都剥（`stripBetween`，整份非 SFC 文件也走这条）。
 *
 * 为什么必须分区（Task 10 Step 3 原文的洞）：模板文本里的 `//` 是**正文**（`宽//高`、
 * URL、`a // b` 的字面量），一个通吃的行注释正则会把那一行整行豁免，同行字形静默漏网——
 * 全站零字形闸建在这个洞上就会假绿。反面也要守住：脚本区 `// ── 分节线 ──` 与
 * `ParamSelector.vue:75` 的 `⚠` 是注释、`components/common/Card.vue:28` 的 `📊` 活在 JSDoc 里，
 * 不剥就是满屏误报（计划「实测补充」表最后一行）。
 *
 * script 区那条 `(^\s*|[^:])\/\/` 排除了 `https://` 这类冒号后紧跟的双斜杠，别简化成裸 `//`。
 * `<style>` 是整块抹掉而不是只剥注释：CSS `content: '▲'` 确实会渲染，但它不在本闸口径里，
 * 要收它得先证明「装饰性 content」与「数据性 content」怎么分——那是 Task 10 的裁定，不是这里顺手扩的。
 */
export function uiCodeOf(text) {
  const parts = []
  let cursor = 0
  for (const region of regionsOf(text)) {
    parts.push(stripBetween(text.slice(cursor, region.start)))
    parts.push(
      region.kind === 'template'
        ? stripTemplate(region.body)
        : region.kind === 'style'
          ? blankOut(region.raw)
          : stripScript(region.body),
    )
    cursor = region.end
  }
  parts.push(stripBetween(text.slice(cursor)))
  // **解码放在剥注释之后**（而不是之前）：剥的是源码里的 `<!-- -->` / `//` 原文，
  // 引用写在真注释里就随注释一起消失（与「注释不是 UI 出口」同口径）；
  // 反过来先解再剥，`&#60;!-- … --&#62;` 这种「用引用写出注释符」的正文会被当成
  // 注释整段剥掉——浏览器渲染的是可见的 `<!-- … -->` 字面量，那是真的漏。
  // 也正因如此，`files 无实体时输出逐字节不变`：解码器不改任何非引用字符。
  return decodeCharRefs(parts.join(''))
}

/** walk 默认跳过的目录：依赖与产物，不是源码适用面。 */
const WALK_SKIP = new Set(['node_modules', 'dist', 'build', 'out', 'release', 'coverage', '.git'])

/**
 * 递归列出 `rootDir` 下指定后缀的源文件，返回**相对 rootDir 的 '/' 分隔路径**并排序。
 * 排序是判据的一部分：不排序的话同一份代码在两台机器上可能给出不同的第一条违规。
 */
export function walkSources(rootDir, { extensions = ['.vue'], skip = WALK_SKIP } = {}) {
  const out = []
  const walk = (dir, rel) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const relPath = rel ? `${rel}/${entry.name}` : entry.name
      if (entry.isDirectory()) {
        if (!skip.has(entry.name)) walk(join(dir, entry.name), relPath)
      } else if (extensions.some((ext) => entry.name.endsWith(ext))) {
        out.push(relPath)
      }
    }
  }
  walk(rootDir, '')
  return out.sort()
}

/** 读源文件正文（UTF-8）。闸侧只传路径，不做编码回退——读不出来就红，别静默给空串。 */
export function readSource(file) {
  return readFileSync(file, 'utf8')
}


/**
 * 假字形（该换成真 SVG 组件的位图/几何字符）匹配器。
 *
 * 口径：**裸码位 range，绝不写带 VS16 的组合序列**——写 `⚠️` 会放过裸 `⚠`。
 * 段集取四份旧闸的并集，即 Task 10 的裁定（`c78b0eaf` + Step 1）：
 * - `U+1F000–1FAFF` emoji（📊📥🔍…）
 * - `U+2300–23FF` 杂项技术（⏱ ⏩…）
 * - `U+2500–257F` **箱线/制表块**（`─ │ ├ └`）—— 计划 Step 1 点名要禁的一段。它能禁是因为
 *   `uiCodeOf` 的注释剥离做扎实了：本仓 `frontend/src` 下全部 `.vue` 的原始文本里有 **736** 处该段字符
 *   （全是 `── 分节线 ──` / 注释里的 ASCII 树），剥完注释与 `<style>` 后实测 **0** 处。
 *   反过来说，这一段的加入是「剥离规则真的在干活」的活证据——剥离一被写宽（回到
 *   「一个正则通吃 `//`」那种写法），这 736 处会变成 736 条误报，闸立刻红。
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
 */
export const BAD_GLYPH =
  /[\u{1F000}-\u{1FAFF}\u{2300}-\u{23FF}\u{2500}-\u{257F}\u{25A0}-\u{25FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{2800}-\u{28FF}\u{2900}-\u{297F}\u{2B00}-\u{2BFF}\u{2139}\u{FE0F}]/u

/**
 * `BAD_GLYPH` 的**正向样本**：每支都是上面某个 range 的代表字，必须被判成假字形。
 *
 * **来历**：Task 4 的 `dataIconGate.spec.ts:198` 有一条「匹配器本身有牙」的清单，但它住在
 * 一份本域闸里——谁把 `BAD_GLYPH` 的 range 收窄（比如只留 `▲▼` 放掉 `● ◆`），六份闸会
 * **一起静默绿**，那一份单独红也没人看。Task 10 Step 0 ③ 把它收进内核并配内核自测，
 * 于是「range 有没有牙」这件事只有一个事实来源。
 *
 * 为什么这 14 支：📊 打 emoji 块；● ◆ 打几何块**上半段**（只写 `▲▼` 会漏，Task 1 实测的漏法）；
 * ▶ 打装饰三角；▾ 打几何块**下半段的近形三角**（`▴▾` U+25B4/25BE，`▲▼` 是 U+25B2/25BC）；
 * ─ 打箱线/制表块（`── 分节线 ──`，见下面 BAD_GLYPH 的注释）；⣿ 打布莱尔块（豆腐风险全站
 * 最高）；⤢ 打 Supplemental Arrows-A；⚠ 打杂项符号的**裸码位**（写 `⚠️` 会放过裸 `⚠`）；
 * 最后一支是变体选择符**本体**（不在上面任何段里，单列）。
 *
 * fix round 1 补的四支（原清单对四段**一支都没有**，删掉那四段子句没有任何断言会红）：
 * - ⏱ U+23F1 打 `U+2300–23FF`——计划 Step 1 逐字点名的「旧正则 `[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]`
 *   拦不住」的那个字形，缺它等于把计划的核心论据悬空；
 * - ✓ U+2713 打 `U+2700–27BF`——`iconComponents` 旧清单的显式成员（`✓ ✂`）；
 * - ⭐ U+2B50 打 `U+2B00–2BFF`——这一段最可能被设计师直接粘贴的字符（星标/推荐角标），
 *   选它而不是 `⬆ ⬇`：箭头类的「方向」在图标库里有现成组件，星标没有；
 * - ℹ U+2139 打**单列码点** `U+2139`——`iconComponents` 旧清单的显式成员，且不在任何段里，
 *   子句被删时没有任何 range 邻接能替它兜底。
 *
 * 全部写成单码位字面量，不要写成 `\u{...}` 拼接：这样读的人一眼能认出是哪支字形。
 */
export const BAD_GLYPH_PROBES = ['📊', '⏱', '─', '●', '◆', '▶', '▾', '⚠', '✓', '⣿', '⤢', '⭐', 'ℹ', '\uFE0F']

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
  /**
   * `<el-button-group>` **不是** `<el-button>`：`\b` 在 `-` 前面同样成立（`n` 是词字符、
   * `-` 不是 ⇒ 有边界），于是整组会被读成一颗「按钮」，且非贪婪到组内第一颗的
   * `</el-button>` 就收尾 —— 组内**第一颗按钮被整块吞掉**，`siteOf` 返回 undefined。
   * Task 8 实测：`AdminFiles.vue:83–86` 的「查询」就是这么消失的（站点被静默漏检，
   * 判据红在「没有这个 testid」上，看着像没做，其实做了）。用「后面不许是词字符/连字符」
   * 把组标签排除；`nativeButtonBlocks` 的 `<button\b` 没有这个撞名，保持原样。
   */
  return [...code.matchAll(/<el-button(?![\w-])([^>]*)>([\s\S]*?)<\/el-button>/g)].map((m) => ({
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

/**
 * 按 `data-testid` 取该站点那颗按钮；取不到返回 undefined（站点被删就是红）。
 *
 * **来历**：`selectorIconGate.spec.ts:189` 与 `cardActionIconGate.spec.ts:52` 曾逐字抄了
 * 两遍（Task 10 Step 0 ② 的收口项）。`kind` 决定读哪一族块：`'native'` 读原生 `<button>`，
 * 其余读 `<el-button>`——两族共用同一套四要素判据，取块口径必须只有一处。
 */
export function siteOf(code, tid, kind) {
  const blocks = kind === 'native' ? nativeButtonBlocks(code) : buttonBlocks(code)
  return blocks.find((b) => attrOf(b.attrs, 'data-testid') === tid)
}

/**
 * `h()` 渲染点附近的定长窗口（标记前后各取一段）。
 *
 * 为什么不能复用 `iconForm`：`h()` 出来的图标位在 `<script>` 里，模板里既没有
 * `<CaretRight />` 也没有 `<component :is>`，两种模板写法恒不命中——拿 `iconForm` 判它
 * 等于一条恒假判据。所以按「标记附近」取块，再由调用方在窗口里判 `h(X)` 调用形态。
 *
 * 取窗口而不是正则：`class: 'srt-twisty'` 既可能在 `h(ElIcon` 之前也可能在其后
 * （属性顺序不是需求），硬钉顺序就是无谓的脆弱。标记不在时返回空串——那是
 * 「站点被搬走了」的信号，调用方据此判红，别静默给全文件。
 */
export function hSiteWindow(code, marker, { before = 220, after = 300 } = {}) {
  const i = code.indexOf(marker)
  return i < 0 ? '' : code.slice(Math.max(0, i - before), i + after)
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
 * 包住 `data-testid="tid"` 那颗控件的 `<tag>` 块（属性区 + 内层）。
 * 取不到返回 undefined——「图标按钮没有 tooltip / 承接层」正是要拦的形态之一。
 *
 * 非贪婪到第一个 `</tag>`：本仓图标按钮不存在 tooltip 套 tooltip，
 * 真出现嵌套时这里会拿错块，届时按站点改，别现在猜。
 */
export function blockWrapping(code, tid, tag) {
  if (!/^[A-Za-z][-\w]*$/.test(tag)) throw new TypeError(`标签名不合法，收到 ${JSON.stringify(tag)}`)
  const marker = `data-testid="${tid}"`
  const re = new RegExp(`<${tag}\\b([^>]*)>([\\s\\S]*?)</${tag}>`, 'g')
  for (const m of code.matchAll(re)) {
    if (m[2].includes(marker)) return { attrs: m[1], body: m[2] }
  }
  return undefined
}

/** 包住 `data-testid="tid"` 那颗控件的 `<el-tooltip>` 块。 */
export function tooltipWrapping(code, tid) {
  return blockWrapping(code, tid, 'el-tooltip')
}

/** 包住 `data-testid="tid"` 那颗控件的 `<ActionTip>` 承接层（禁用态 tooltip 兜底）。 */
export function actionTipWrapping(code, tid) {
  return blockWrapping(code, tid, 'ActionTip')
}

/**
 * 开标签属性区里是否有裸属性 / 裸类名（`text`、`circle` 这类无值标志位）。
 * 从 `selectorIconGate` 的两处重复判据收进来：四要素检查与「裸图标按钮」扫描
 * 用的是同一个口径，写两份就会一份改了另一份没改。
 */
export function hasBareAttr(attrs, name) {
  if (!/^[A-Za-z][-\w]*$/.test(name)) throw new TypeError(`属性名不合法，收到 ${JSON.stringify(name)}`)
  return new RegExp(`(?:^|\\s)${name}(?:\\s|"|$)`).test(attrs)
}

/**
 * `text circle` 这一对裸属性 = 行内图标按钮范式（Global Constraint 4 的行内操作列）。
 * 两个标志位都**无值**，所以只能按裸属性名判：`class="text-circle"`、`:text="…"` 都不算
 * （`hasBareAttr` 的前导 `(?:^|\s)` 已经挡住它们，这里只是把「两个都要」收成一处）。
 *
 * 为什么它值得一个具名函数：Task 10 Step 4 的全站 aria-label 闸要按这个范式列站点，
 * 而 `selectorIconGate.spec.ts:352` 的两处判据各写了一遍 `&&`——写两份就会一份改了另一份没改。
 */
export function isTextCircle(attrs) {
  return hasBareAttr(attrs, 'text') && hasBareAttr(attrs, 'circle')
}

/** 全文件里所有 `text circle` 的 `<el-button>` 块（全站追问「这些有没有可访问名」的站点来源） */
export function textCircleButtons(code) {
  return buttonBlocks(code).filter((b) => isTextCircle(b.attrs))
}


/** 拼 RegExp 前转义字面量：闸不该赌调用方写的 label 里不含 `(` */
export function reEscape(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}
