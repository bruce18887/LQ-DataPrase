/**
 * T2：共享内核 `scripts/vue-source-scan.mjs` 的自测。
 *
 * 为什么要有这一份：内核是 Task 10 全站零字形闸要直接吃的东西（计划 Task 10 Step 1 把它
 * 列为「纯函数内核：walk + 读文件 + 按 SFC 区块剥注释」）。内核自己的判据若没有对照样本，
 * 任何人把剥离规则写宽一点（例如又用一个正则通吃 `//`），五份闸会**一起静默绿**——
 * 这正是 Task 10 Step 1 要求「先构造一个必红的样本，再对全仓下断言」的原因。
 *
 * 本批（Task 6 修复轮）落的是 Finding 1：`uiCodeOf` 以前用一个
 * `(^\s*|[^:])\/\/[^\n]` 通吃全文件，模板文本里真出现 `//`（URL、`宽//高`）就把整行豁免，
 * 同行字形静默漏网。现在按区块选注释语法，下面的样本就是这个洞的正反两面。
 *
 * 跑：`cd frontend && npx vitest run test/unit/vueSourceScan.spec.ts`
 */
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { BAD_GLYPH, uiCodeOf } from '../../../scripts/vue-source-scan.mjs'

/** 该文本经内核剥离后是否仍含假字形（= 全站闸会报这一处） */
const glyphLeaks = (text: string) => BAD_GLYPH.test(uiCodeOf(text))

describe('按 SFC 区块选注释语法（Finding 1）', () => {
  it('模板文本里的 `//` 不是注释：同行字形必须仍被抓到', () => {
    // 旧规则（一个正则通吃）在这一条上把整行豁免 → `▲` 静默漏网。
    expect(glyphLeaks('<template>\n  <span>宽//高 ▲</span>\n</template>\n')).toBe(true)
  })

  it('模板文本里的 URL 不再连坐豁免整行', () => {
    expect(glyphLeaks('<template>\n  <a href="https://a">▲</a>\n</template>\n')).toBe(true)
  })

  it('模板里的 HTML 注释仍被剥掉（`<!-- -->` 才是模板的注释语法）', () => {
    expect(glyphLeaks('<template>\n  <!-- ▲ 装饰说明 -->\n  <span>x</span>\n</template>\n')).toBe(false)
    expect(
      glyphLeaks('<template>\n  <!-- 多行\n     ▲\n  -->\n  <span>x</span>\n</template>\n'),
    ).toBe(false)
  })

  it('模板注释里的 `<template #label>` 不吞掉根区块：模板正文 `//` 后的字形仍被抓（N-1 静默漏）', () => {
    // 真实形状：`pages/dashboard/DashboardPage.vue:4` / `pages/settings/SettingsPage.vue:4`
    // 的页签说明把 `<template #label>` 写在模板 HTML 注释里。深度配平若数到这个开标签，
    // 深度永远回不到 0，根 template 整块被丢弃、退回脚本语法，`宽//高` 那一行就被当注释豁免。
    const sfc =
      '<template>\n' +
      '  <div>\n' +
      '    <!-- 页签图标走 `<template #label>`，label 装不下组件 -->\n' +
      '    <span>宽//高 ▲</span>\n' +
      '  </div>\n' +
      '</template>\n'
    expect(glyphLeaks(sfc)).toBe(true)
  })

  it('模板里合法的 `<!-- ▲ -->` 不被误报（N-1 假阳，同一个注释触发根区块被丢的形态）', () => {
    // 上一类文件一旦退回脚本语法，模板里的 `<!-- -->` 就不再是注释 → 合法装饰注释报红。
    const sfc =
      '<template>\n' +
      '  <div>\n' +
      '    <!-- 页签图标走 `<template #label>` -->\n' +
      '    <!-- 装饰说明 ▲ 不算图标位 -->\n' +
      '    <span>x</span>\n' +
      '  </div>\n' +
      '</template>\n'
    expect(glyphLeaks(sfc)).toBe(false)
  })

  it('区块之外的前导 `<!-- … -->` 也要剥掉（N-2：ChartDock 的 8 行头注释）', () => {
    // `pages/analysis/components/ChartDock.vue:1-8` 在 `<template>` 之前有整块 HTML 注释，
    // 正文含 `⠿` / `⤢`。区块之间只剥脚本注释（`//`、`/* */`）会把它当正文报两处违规。
    const sfc =
      '<!-- 拖拽手柄 ⠿ · 最大化 ⤢ -->\n' +
      '<!-- 跨行注释\n     第二行也有 ⤢ -->\n' +
      '<script setup>\nconst a = 1\n</script>\n' +
      '<template>\n  <b />\n</template>\n'
    expect(glyphLeaks(sfc)).toBe(false)
  })

  it('脚本区的行注释与块注释都剥掉', () => {
    const sfc =
      '<template>\n  <b />\n</template>\n' +
      '<script setup>\n// ── 分节线 ── ▲\nconst a = 1 /* ▲ 块注释 */\n</script>\n'
    expect(glyphLeaks(sfc)).toBe(false)
  })

  it('脚本区保留「冒号后的 `//`」豁免（别把它简化成裸 `//`，`https://` 会吃掉整行）', () => {
    expect(glyphLeaks('<template>\n  <b />\n</template>\n<script>\nconst u = "https://a" ▲\n</script>\n')).toBe(true)
  })

  it('`<style>` 区整块不参与扫描（现状口径：CSS 不是本闸的 UI 出口）', () => {
    expect(glyphLeaks('<template>\n  <b />\n</template>\n<style scoped>\n.x{content:"▲"}\n</style>\n')).toBe(false)
  })

  it('一个区块洞穿不了别的区块：模板的字形照抓，脚本注释照剥', () => {
    const sfc =
      '<template>\n  <i>▶</i>\n</template>\n<script setup>\n// ▲ 这里的字形不该算\n</script>\n'
    const code = uiCodeOf(sfc)
    expect(code.includes('▶')).toBe(true)
    expect(code.includes('▲')).toBe(false)
  })

  it('剥离保行：输出与源码行数一致（Task 10 报违规要报得出真实行号）', () => {
    const src =
      '<template>\n  <!-- ▲\n  两行注释 -->\n  <b />\n</template>\n<style>\n/* ▲ */\n</style>\n'
    expect(uiCodeOf(src).split('\n').length).toBe(src.split('\n').length)
  })

  it('非 SFC（e2e spec / .ts）按脚本语法处理', () => {
    expect(glyphLeaks('// ▲ 注释里的字形\nconst a = 1\n')).toBe(false)
    expect(glyphLeaks('const a = 1 /* ▲ */\n')).toBe(false)
    expect(glyphLeaks('const a = "▲"\n')).toBe(true)
  })

  it('缩进的嵌套 `<template v-if>` 不被当成区块边界', () => {
    const sfc =
      '<template>\n  <template v-if="x">\n    <b>▲</b>\n  </template>\n</template>\n'
    expect(glyphLeaks(sfc)).toBe(true)
  })
})

/**
 * 数字字符引用先解码、再判字形（Task 12b）。
 *
 * **漏法**：`pages/analysis/AnalysisPage.vue:19/24/29/34` 的四个页签把图标写成
 * `label="&#128202; 单文件分析"`。`&#128202;` 是**纯 ASCII 文本**，按码位匹配的
 * `BAD_GLYPH` 一个字节都命中不到 —— 全站闸、六份本域闸、内核自测当时**全绿**，
 * 而产品里渲染的是真的 📊。Vue 的模板解析器会把这些引用解成码位再去渲染
 * （实测 `@vue/compiler-dom`：`&#128202;`、`&#x1F4CA;`、甚至连分号都不带的
 * `&#128202` 都解），所以扫描器必须先做同一件事。
 *
 * **为什么探针必须成对**：只有「解出假字形要报」这一半，把解码器删掉照样绿不了；
 * 但只有「良性实体不报」这一半，把解码器写成「凡 `&#` 就报」也绿——两条一起才钉住
 * 「解的是码位，报的是字形」。lessons 2026-12-01 规则②：判据每加一条款都要有探针。
 *
 * 命名实体（`&amp;` / `&lt;` / `&times;`）**不解**：别名表固定且不含图标码位
 * （`&times;` 是 `×` U+00D7，本就不在禁则里）。数字引用才是「任意码位」的入口。
 */
describe('数字字符引用（`&#N;` / `&#xN;`）先解码再判字形（Task 12b）', () => {
  it('十进制引用解出的假字形必须被判到', () => {
    // 真实漏法原文：`AnalysisPage.vue:19` 的 `label="&#128202; 单文件分析"`
    expect(glyphLeaks('<template>\n  <span>&#128202; 单文件分析</span>\n</template>\n')).toBe(true)
  })

  it('十六进制引用解出的假字形必须被判到', () => {
    expect(glyphLeaks('<template>\n  <span>&#x1F4CA; 单文件分析</span>\n</template>\n')).toBe(true)
  })

  it('不带分号的引用同样解（Vue 解析器就解 `&#128202`，别留同族第二个洞）', () => {
    // 实测 `@vue/compiler-dom`：`&#128202`（无分号）渲染出来仍是 📊。
    // 只认带分号的写法等于把漏法改成「少打一个分号就能穿过闸」。
    expect(glyphLeaks('<template>\n  <span>&#128202 单文件分析</span>\n</template>\n')).toBe(true)
    expect(glyphLeaks('<template>\n  <span>&#x1F4CA</span>\n</template>\n')).toBe(true)
  })

  it('零宽变体选择符（U+FE0F）藏在引用里也要判到', () => {
    // 变体选择符本体在禁则里（`BAD_GLYPH_PROBES` 最后一支），引用写法不能成为旁路。
    expect(glyphLeaks('<template>\n  <span>&#xFE0F;</span>\n</template>\n')).toBe(true)
  })

  it('良性实体不解出假字形：`&amp;` 与 `&#65;`（A）都不报', () => {
    // 解码器不能写成「凡 `&#` 就报」——那会把 `&#39;`（`'` 的转义）一类正常转义判红。
    expect(glyphLeaks('<template>\n  <span>A &amp; B &#65; C</span>\n</template>\n')).toBe(false)
    expect(glyphLeaks('const ESC = { "\'": "&#39;" }\n')).toBe(false)
  })

  it('注释里的引用随注释一起剥掉（模板与脚本各一条语法）', () => {
    expect(
      glyphLeaks('<template>\n  <!-- &#128202; 说明 -->\n  <b />\n</template>\n'),
    ).toBe(false)
    expect(
      glyphLeaks('<template>\n  <b />\n</template>\n<script setup>\n// &#128202; 注释里的旧图标\nconst a = 1\n</script>\n'),
    ).toBe(false)
  })

  it('控制字符引用不解：行数不变，报违规的行号仍真实', () => {
    // `&#10;` 解出来是换行：解了就把「输出与源码逐行对齐」这条性质破掉（报违规会指错行）。
    const src = '<template>\n  <b>&#10;x</b>\n</template>\n'
    expect(uiCodeOf(src).split('\n').length).toBe(src.split('\n').length)
  })
})

/**
 * `sfcRegionKinds` 单独成组：全站闸（`noEmojiGate.spec.ts`）吃它断言「每个 `.vue` 都产出了
 * template 区」。下面两支一起说明这条断言为什么必须有——缩进的根 `<template>` 不是
 * 「少扫一块」，而是整份文件退回脚本注释语法，`//` 同行的字形静默漏网（fail-open）。
 */
describe('sfcRegionKinds：没产出 template 区的文件要能被全站闸指名道姓', () => {
  it('顶格根级区块按源码顺序列出', async () => {
    const { sfcRegionKinds } = await kernel()
    expect(
      sfcRegionKinds('<script setup>\nconst a = 1\n</script>\n<template>\n  <b />\n</template>\n'),
    ).toEqual(['script', 'template'])
    expect(sfcRegionKinds('<template>\n  <b />\n</template>\n')).toEqual(['template'])
  })

  it('缩进的根 `<template>` 产出空区块表，同行字形静默漏（全站闸拦的就是这种文件）', async () => {
    const { sfcRegionKinds } = await kernel()
    const indented = '  <template>\n    <span>宽//高 ▲</span>\n  </template>\n'
    expect(
      sfcRegionKinds(indented),
      '该形状若已被内核支持，请更新本样本；全站闸「每个 .vue 都产出 template 区」的断言仍要保留',
    ).toEqual([])
    // 真正要防的不是「少一个区块」，而是下面这条：`<!-- -->` 之外的整份文本按脚本语法剥，
    // `宽//高 ▲` 的 `//` 及其后面被当行注释删掉，▲ 永远不会被报出来。
    expect(glyphLeaks(indented), 'fail-open 形态变了：缩进模板里的 ▲ 不再被静默漏，可移除本断言').toBe(false)
  })
})

/**
 * Task 10 Step 0 ②③④ 收进来的内核原语。
 *
 * 同样用动态 import：内核还没有这些导出时，本组每条断言各自红，而不是整份 spec
 * 因静态 import 报错连累上面那组区块判据读不到结果（与下面 `walkSources` 同一先例）。
 */
type Kernel = {
  uiCodeOf: (text: string) => string
  buttonBlocks: (code: string) => { attrs: string; body: string }[]
  attrOf: (tagText: string, name: string) => string | null
  hasBareAttr: (attrs: string, name: string) => boolean
  isTextCircle: (attrs: string) => boolean
  textCircleButtons: (code: string) => { attrs: string; body: string }[]
  siteOf: (code: string, tid: string, kind: string) => { attrs: string; body: string } | undefined
  hSiteWindow: (code: string, marker: string, opts?: { before?: number; after?: number }) => string
  BAD_GLYPH: RegExp
  BAD_GLYPH_PROBES: string[]
  sfcRegionKinds: (text: string) => string[]
}
const kernel = async () =>
  (await import('../../../scripts/vue-source-scan.mjs')) as unknown as Kernel

describe('`<el-button-group>` 不是 `<el-button>`（Task 8 修过、Task 10 补自测）', () => {
  it('组标签不被读成一颗按钮，组内首颗的属性区与内层都拿得到', async () => {
    // 旧写法 `<el-button\\b` 的 `\\b` 在 `-` 前面同样成立（`n` 是词字符、`-` 不是），
    // 于是整组被当成一颗按钮、非贪婪到组内第一颗的 `</el-button>` 就收尾 ——
    // 首颗按钮被整块吞掉（`siteOf` 返回 undefined，看着像「没做」）。Task 8 实测
    // `AdminFiles.vue:83–86` 的「查询」就是这么消失的，当时只有间接覆盖。
    const sfc =
      '<template>\n' +
      '  <el-button-group>\n' +
      '    <el-button data-testid="q">查询</el-button>\n' +
      '    <el-button data-testid="r">刷新</el-button>\n' +
      '  </el-button-group>\n' +
      '</template>\n'
    const { buttonBlocks, attrOf, uiCodeOf } = await kernel()
    const blocks = buttonBlocks(uiCodeOf(sfc))
    expect(blocks.map((b) => attrOf(b.attrs, 'data-testid'))).toEqual(['q', 'r'])
    expect(blocks.map((b) => b.body.trim())).toEqual(['查询', '刷新'])
  })

  it('单颗 `<el-button>` 与 `<el-button-group>` 混排时各归各位', async () => {
    const sfc =
      '<template>\n' +
      '  <el-button data-testid="solo">a</el-button>\n' +
      '  <el-button-group><el-button data-testid="g1">b</el-button></el-button-group>\n' +
      '</template>\n'
    const { buttonBlocks, attrOf, uiCodeOf } = await kernel()
    expect(buttonBlocks(uiCodeOf(sfc)).map((b) => attrOf(b.attrs, 'data-testid'))).toEqual([
      'solo',
      'g1',
    ])
  })
})

describe('siteOf / hSiteWindow / text circle（Task 10 Step 0 ② 收进来的三个原语）', () => {
  it('siteOf 按 data-testid 取站点，el 与 native 两种宿主各走各的块', async () => {
    // `selectorIconGate.spec.ts:189` 与 `cardActionIconGate.spec.ts:52` 曾逐字抄了两遍。
    const { siteOf, uiCodeOf } = await kernel()
    const code = uiCodeOf(
      '<template>\n' +
        '  <el-button text circle data-testid="el-one" aria-label="一"><el-icon><X /></el-icon></el-button>\n' +
        '  <button class="text-action" data-testid="native-one" aria-label="二"><el-icon><Y /></el-icon></button>\n' +
        '</template>\n',
    )
    expect(siteOf(code, 'el-one', 'el')?.body).toContain('<el-icon>')
    expect(siteOf(code, 'native-one', 'native')?.attrs).toContain('text-action')
    // 类型错配就是 undefined（`kind` 决定读哪一族块，别让 el 站点被 native 分支取到）
    expect(siteOf(code, 'el-one', 'native')).toBeUndefined()
    expect(siteOf(code, 'no-such-tid', 'native')).toBeUndefined()
  })

  it('hSiteWindow 以标记为中心取窗口，标记不在时返回空串', async () => {
    // `h()` 出来的渲染点没有模板标签，`iconForm` 恒不命中，只能按「标记附近」取块。
    // 先例：`selectorIconGate.spec.ts` 的 twisty（`SearchResultsTable.vue:298`）。
    const { hSiteWindow } = await kernel()
    const code = 'const a = 1\nh(ElIcon, null, () => h(CaretRight))\nconst cls = { class: \'srt-twisty\' }\n'
    const win = hSiteWindow(code, "'srt-twisty'")
    expect(win).toContain('h(CaretRight)')
    expect(win).toContain("'srt-twisty'")
    expect(hSiteWindow(code, "'no-such-marker'")).toBe('')
    // 标记在最前面时不得因负下标丢掉开头（slice 的负值会从尾部数）
    expect(hSiteWindow("'m'\nh(X)", "'m'")).toContain('h(X)')
  })

  it('isTextCircle 只认裸属性 text + circle 的合体，near-miss 一律不认', async () => {
    const { isTextCircle } = await kernel()
    expect(isTextCircle(' text circle size="small"')).toBe(true)
    expect(isTextCircle(' size="small" circle text')).toBe(true)
    expect(isTextCircle(' text')).toBe(false)
    expect(isTextCircle(' circle')).toBe(false)
    expect(isTextCircle(' class="text-circle"')).toBe(false)
    expect(isTextCircle(' :text="true" circle')).toBe(false)
    expect(isTextCircle(' plain')).toBe(false)
  })

  it('textCircleButtons 只列 text circle 的 el-button（全站 aria-label 闸的站点来源）', async () => {
    const { textCircleButtons, uiCodeOf } = await kernel()
    const code = uiCodeOf(
      '<template>\n' +
        '  <el-button text circle aria-label="a"><el-icon><X /></el-icon></el-button>\n' +
        '  <el-button text aria-label="b"><el-icon><Y /></el-icon> 文字</el-button>\n' +
        '  <el-button text circle aria-label="c"><el-icon><Z /></el-icon></el-button>\n' +
        '</template>\n',
    )
    const sites = textCircleButtons(code)
    expect(sites.length).toBe(2)
    expect(sites.map((b) => b.body.includes('<X />'))).toEqual([true, false])
  })
})

describe('BAD_GLYPH 的正向 breadth 清单（Task 10 Step 0 ③，从 dataIconGate:198 收进来）', () => {
  it('清单本身是非空且逐支单码位（收窄成空数组就等于拔掉六份闸的牙）', async () => {
    const { BAD_GLYPH_PROBES } = await kernel()
    expect(Array.isArray(BAD_GLYPH_PROBES)).toBe(true)
    expect(BAD_GLYPH_PROBES.length).toBeGreaterThanOrEqual(14)
    for (const p of BAD_GLYPH_PROBES) {
      expect([...p].length, `${JSON.stringify(p)} 应是单个码位（别写带 VS16 的组合序列）`).toBe(1)
    }
  })

  /**
   * 逐支探针表：每行 = `BAD_GLYPH` 里一条 range 子句的代表字 + 它钉的是哪一段。
   *
   * **它是 `BAD_GLYPH_PROBES` 的逐条展开，两者必须集合相等**（本组末尾有一条断言钉住）。
   * 删掉一行探针、或内核收窄 range 却忘了同步清单，都会在那里指名道姓地红，
   * 而不是「13 支探针跑绿」——lessons 2026-12-01 规则②：7 支探针挡 11 条禁则时，
   * 删掉的那 4 条永远静默。
   */
  const PROBE_ROWS = [
    ['📊', 'U+1F4CA', 'emoji 块（U+1F000–1FAFF）'],
    ['●', 'U+25CF', '几何块上半段（只写 ▲▼ 会漏）'],
    ['◆', 'U+25C6', '几何块上半段'],
    ['▶', 'U+25B6', '装饰三角'],
    ['▾', 'U+25BE', '几何块下半段的近形三角'],
    ['⣿', 'U+28BF', '布莱尔点字（豆腐风险最高）'],
    ['⤢', 'U+2922', 'Supplemental Arrows-A'],
    ['⚠', 'U+26A0', '杂项符号（裸码位，不带 VS16）'],
    ['─', 'U+2500', '箱线块（本仓 736 处分节线全在注释里，剥完剩 0）'],
    ['⏱', 'U+23F1', '杂项技术块（计划 Step 1 点名「旧正则拦不住」的那个字形）'],
    ['✓', 'U+2713', '装饰符号块（`iconComponents` 旧清单成员）'],
    ['⭐', 'U+2B50', '杂项箭头与符号块（设计师最可能粘贴的「收藏/推荐」星标）'],
    ['ℹ', 'U+2139', '字母式符号的**单列码点**（不在任何段里，`iconComponents` 旧清单成员）'],
    ['\uFE0F', 'U+FE0F', '变体选择符本体'],
  ]

  it.each(PROBE_ROWS)('BAD_GLYPH 必须抓住 %s（%s，%s）', async (glyph, code, why) => {
    const { BAD_GLYPH, BAD_GLYPH_PROBES } = await kernel()
    expect(BAD_GLYPH.test(glyph), `${glyph} ${code} 未被判成假字形（${why}）`).toBe(true)
    expect(BAD_GLYPH_PROBES, `${code} 不在正向清单里`).toContain(glyph)
  })

  it('探针表与 BAD_GLYPH_PROBES 是同一集合（删一行不靠人眼发现）', async () => {
    const { BAD_GLYPH_PROBES } = await kernel()
    const tableGlyphs = PROBE_ROWS.map(([glyph]) => glyph)
    // 排序数组而不是 Set：重复行也要被看见；失红时两侧长度与排序结果直接指出漂移在哪一端。
    expect(
      [...tableGlyphs].sort(),
      `探针表 ${tableGlyphs.length} 支 ≠ 内核清单 ${BAD_GLYPH_PROBES.length} 支 —— ` +
        '逐支探针与禁则集必须一一对应（lessons 2026-12-01 规则②）',
    ).toEqual([...BAD_GLYPH_PROBES].sort())
  })

  it('刻意不在禁则里的三段：× 数学乘号 / › 面包屑 / → 说明文字', async () => {
    // 三处都是**产品正文**，不是图标位，由主控逐一裁定：
    // - `×` U+00D7：实测 15 处「行数 × 列数」，只有两处是 UI 且 Task 1 已换成 `Close`
    // - `›` U+203A：`Topbar.vue:15` 的面包屑分隔符（Task 1 ruling）
    // - `→` U+2192：`GageSummary.vue:9` 的「S1→Site 1 … S8→Site 8」（Task 4 实测推翻「一并禁」）
    const { BAD_GLYPH } = await kernel()
    for (const [ch, why] of [
      ['\u00D7', '数学乘号'],
      ['\u203A', '面包屑分隔符'],
      ['\u2192', '说明文字里的箭头'],
    ] as const) {
      expect(BAD_GLYPH.test(ch), `${ch}（${why}）不该进禁则集`).toBe(false)
    }
    // 但装饰性三角仍在 U+25A0–U+25FF 里被禁：豁免没有给它们开口子
    expect(BAD_GLYPH.test('\u25C0'), '◀ 装饰箭头必须留在禁则内').toBe(true)
    expect(BAD_GLYPH.test('\u25B6'), '▶ 装饰箭头必须留在禁则内').toBe(true)
  })
})

describe('walkSources / readSource（Task 10 Step 1 的内核交付项）', () => {
  let root = ''
  // 动态 import：内核还没有这两个导出时，本 describe 的每条断言各自红，
  // 而不是整份 spec 因静态 import 报错连累上面那组区块判据读不到结果。
  const kernel = async () => (await import('../../../scripts/vue-source-scan.mjs')) as unknown as {
    walkSources: (dir: string, opts?: { extensions?: string[] }) => string[]
    readSource: (file: string) => string
  }

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'vscan-'))
    mkdirSync(join(root, 'nested'), { recursive: true })
    mkdirSync(join(root, 'node_modules'), { recursive: true })
    writeFileSync(join(root, 'B.vue'), '<template><b /></template>\n')
    writeFileSync(join(root, 'A.vue'), '<template><a /></template>\n')
    writeFileSync(join(root, 'note.md'), '# 不扫\n')
    writeFileSync(join(root, 'nested', 'C.vue'), '<template><c /></template>\n')
    writeFileSync(join(root, 'node_modules', 'Skip.vue'), '<template><x /></template>\n')
  })

  afterAll(() => {
    if (root) rmSync(root, { recursive: true, force: true })
  })

  it('递归但跳过依赖目录，默认只收 .vue，返回排序后的相对路径', async () => {
    const { walkSources } = await kernel()
    expect(walkSources(root)).toEqual(['A.vue', 'B.vue', join('nested', 'C.vue').split(sep).join('/')])
  })

  it('extensions 决定收哪些后缀（.ts 适用面由调用方开）', async () => {
    const { walkSources } = await kernel()
    writeFileSync(join(root, 'model.ts'), 'export const a = 1\n')
    expect(walkSources(root, { extensions: ['.vue', '.ts'] })).toContain('model.ts')
    expect(walkSources(root)).not.toContain('model.ts')
  })

  it('readSource 读出 UTF-8 正文', async () => {
    const { readSource } = await kernel()
    expect(readSource(join(root, 'A.vue'))).toContain('<a />')
  })

  it('对真实仓库：walk 得到本仓 .vue 清单且逐个读得出 template 区', async () => {
    const { readSource, walkSources } = await kernel()
    const srcRoot = fileURLToPath(new URL('../../src', import.meta.url))
    const files = walkSources(srcRoot)
    expect(files.length).toBeGreaterThan(100)
    expect(files.some((f: string) => f.endsWith('components/common/Card.vue'))).toBe(true)
    for (const rel of files.slice(0, 5)) {
      expect(readSource(join(srcRoot, rel))).toContain('<template>')
    }
  })
})

/**
 * 命名实体（`&check;` 一族）先解码、再判字形（Task 13）。
 *
 * **漏法**：`&check;` / `&star;` / `&cross;` 是纯 ASCII，按码位匹配的 `BAD_GLYPH`
 * 一个字节都碰不到它，而 Vue 的模板解析器会先解再渲染 —— 与 Task 12b 的数字引用
 * （`&#128202;`）是同一个洞的两种写法。HTML5 命名实体共 2231 个（WHATWG `entities.json`），
 * 整表 vendoring 不划算，内核只收「解码后码位落进禁则段」的 265 个
 * （`NAMED_GLYPH_ENTITIES`）。边界是诚实的：**表内的名字按字形判，表外的名字本闸看不见**。
 *
 * 实测基线（`entities@7` + `@vue/compiler-dom` 双向核对，2026-12-02）：
 * `&check;` → ✓、`&check` 无分号 → 字面量、`&heavycheckmark;` / `&scissors;` / `&ballotx;` /
 * `&crossmark;` / `&star2;` / `&diamonds;` / `&ballotbox;` / `&heavyx;` / `&sparkles;`
 * **不在 HTML5 表里**，Vue 原样渲染 —— 映射它们只会把字面量文本判红，故不收。
 */
type EntityKernel = Kernel & { NAMED_GLYPH_ENTITIES: Map<string, string> }

describe('命名实体（`&check;` 一族）先解码再判字形（Task 13）', () => {
  const entityKernel = async () =>
    (await import('../../../scripts/vue-source-scan.mjs')) as unknown as EntityKernel

  /** 一条命名引用放进最小模板，看全站闸会不会报 */
  const refLeaks = (name: string) => glyphLeaks(`<template>\n  <span>&${name};</span>\n</template>\n`)

  it('`&check;` 与 `&star;` 解出的字形必须被判到', () => {
    expect(refLeaks('check'), '&check; 渲染的是 ✓ U+2713').toBe(true)
    expect(refLeaks('star'), '&star; 渲染的是 ☆ U+2606').toBe(true)
  })

  it('数字引用不因合并解码器回归（Task 12b 的两种写法）', () => {
    expect(glyphLeaks('<template>\n  <span>&#128202;</span>\n</template>\n')).toBe(true)
    expect(glyphLeaks('<template>\n  <span>&#x1F4CA;</span>\n</template>\n')).toBe(true)
  })

  it('映射表逐条：每个名字都真的解成禁则段里的字形，且在模板里确实被报（没有空转条目）', async () => {
    const { NAMED_GLYPH_ENTITIES, BAD_GLYPH } = await entityKernel()
    const offenders: string[] = []
    for (const [name, glyph] of NAMED_GLYPH_ENTITIES) {
      if (!BAD_GLYPH.test(glyph)) offenders.push(`&${name}; → ${JSON.stringify(glyph)} 不在禁则里`)
      else if (!refLeaks(name)) offenders.push(`&${name}; 在模板里没被报`)
    }
    expect(offenders, '表里的条目必须既落进禁则段、又能被解码器解出来').toEqual([])
  })

  it('表的规模与任务书点名的真实名字都在（收窄成空表等于拔牙）', async () => {
    const { NAMED_GLYPH_ENTITIES } = await entityKernel()
    expect(
      NAMED_GLYPH_ENTITIES.size,
      'WHATWG 表里落进禁则段的命名实体是 265 个（2026-12-02 实测）；再收窄要说明为什么',
    ).toBeGreaterThanOrEqual(265)
    for (const name of [
      'check', 'checkmark', 'cross', 'star', 'starf', 'bigstar',
      'hearts', 'clubs', 'spades', 'loz',
      'square', 'blacksquare', 'blacktriangleright', 'blacktriangleleft',
      'blacktriangle', 'blacktriangledown',
      'phone', 'female', 'male', 'sung',
    ]) {
      expect(NAMED_GLYPH_ENTITIES.has(name), `&${name}; 不在映射表里`).toBe(true)
    }
  })

  it('排版实体不进表、也不报：`&amp;` `&nbsp;` `&times;`', async () => {
    const { NAMED_GLYPH_ENTITIES } = await entityKernel()
    for (const name of [
      'amp', 'lt', 'gt', 'quot', 'apos', 'nbsp', 'hellip', 'mdash', 'ndash', 'times', 'laquo', 'raquo',
    ]) {
      expect(NAMED_GLYPH_ENTITIES.has(name), `&${name}; 是排版实体，不该进字形表`).toBe(false)
    }
    // `&times;` 是 × U+00D7 —— 禁则段刻意不含它（「行数 × 列数」的数学用法）
    expect(
      glyphLeaks('<template>\n  <span>A &amp; B&nbsp;C &times; D &hellip; E</span>\n</template>\n'),
    ).toBe(false)
  })

  it('HTML5 表里没有的名字不解：任务书举例的 9 个名字都是字面量', () => {
    for (const name of [
      'crossmark', 'star2', 'diamonds', 'ballotx', 'ballotbox',
      'heavycheckmark', 'heavyx', 'sparkles', 'scissors',
    ]) {
      expect(refLeaks(name), `&${name}; 不在 WHATWG 表里，Vue 渲染字面量，不许解`).toBe(false)
    }
  })

  it('注释里的命名实体随注释一起剥掉（模板 / 脚本两种语法）', () => {
    expect(glyphLeaks('<template>\n  <!-- &check; 说明 -->\n  <b />\n</template>\n')).toBe(false)
    expect(
      glyphLeaks('<template>\n  <b />\n</template>\n<script setup>\n// &star; 注释\nconst a = 1\n</script>\n'),
    ).toBe(false)
  })

  it('解出来的 `&` 不二次解码（`&amp;#128202;` / `&#38;check;` 按字面量渲染）', () => {
    // 实测 @vue/compiler-dom：两者分别渲染成 `&#128202;` / `&check;` 字面量。
    // 两遍分别解（先数字再命名、或反过来）会把它们错读成 📊 / ✓ —— 那是假阳。
    expect(glyphLeaks('<template>\n  <span>&amp;#128202;</span>\n</template>\n')).toBe(false)
    expect(glyphLeaks('<template>\n  <span>&#38;check;</span>\n</template>\n')).toBe(false)
  })

  it('没分号 / 大小写不符的不解（Vue 渲染字面量，解了就是假阳）', () => {
    expect(glyphLeaks('<template>\n  <span>&check 单文件分析</span>\n</template>\n')).toBe(false)
    expect(glyphLeaks('<template>\n  <span>&Check;</span>\n</template>\n')).toBe(false)
  })
})
