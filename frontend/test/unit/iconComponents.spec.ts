/**
 * T2：图标基础设施与全站复用组件状态字形的静态绊线（计划 2026-11-30 Task 1）。
 *
 * 层选 T2 而不是 T1/jsdom：判据全是「源码里那个字形还在不在、那个出口开没开」，
 * 用 `fs` + 正则读文件就能钉死，不需要挂载组件（testing-gates §2；同族先例
 * `adminUserFormWiring.spec.ts` 的 `codeOf`、`lineLimit.spec.ts` 的扫描器）。
 * 形状断言之外的真实渲染由 e2e（收起/展开、关闭图表、删除排除规则）在 T3 兜。
 *
 * 为什么不只断「文件里没有那些字符」：`components/common/CpkBadge.vue:9-10` 的 JSDoc
 * 正拿 `A✓ / B● / C◆ / D▼` 解释双编码，`ChartDock.vue` 的文件头注释写着 `⠿` 与 `×`。
 * 那些是**说明**，不是 UI 出口（实测补充第 5 行原话）。整文件字符扫描会把它们一并判红，
 * 于是下一位要么删掉有用的注释、要么给闸开豁免——两条都是坏结果。所以这里先把注释剥掉
 * 再扫；`×` 另走「原文案片段」断言，因为 `SingleFileTable.vue:53` 的 `500 × 20` 是数学乘号，
 * 剥完注释仍在，属审计 §1 注② 明确排除的那 15 个误报源。
 *
 * 跑：`cd frontend && npx vitest run test/unit/iconComponents.spec.ts`
 */
import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (rel: string) => {
  const url = new URL(rel, import.meta.url)
  if (!existsSync(url)) throw new Error(`缺少文件 ${rel}`)
  return readFileSync(url, 'utf8')
}

/**
 * 剥掉「不参与渲染」的部分：`<!-- -->`、`/* *\/`（含 JSDoc）、行首 `//`、`<style>` 区。
 * `//` 只在行首或空白后才算注释——否则 `https://` 会被拦腰截断。
 */
function uiCodeOf(text: string): string {
  return text
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<style[\s\S]*?<\/style>/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^\s*|[^:])\/\/[^\n]*/g, '$1')
}

/**
 * Task 1 要清掉的状态字形（`×` 走片段断言，见文件头注）。
 *
 * 三个刻意的写法：
 * - `⚠`/`ℹ` 写**裸码位**（U+26A0 / U+2139），不写带 VS16 的 `⚠️`/`ℹ️`：带变体选择器的
 *   序列以裸码位开头，`toContain('⚠')` 两种写法一起命中；反过来只列带 VS16 的版本，
 *   模板里漏掉 VS16 的裸 `⚠` 就正好放过（`AlertBanner.vue:42` 的注释今天就写着裸 `⚠/ℹ`，
 *   全靠剥注释才没误报——注释区受保护，UI 出口必须红）。
 * - `▴`/`▾`（U+25B4/25BE）是 AlertBanner / QaValidationBar 的折叠指示，与
 *   `CollapsibleSection` 的 `CaretTop/CaretBottom` 同义：同一页两种折叠语言
 *   违反 Global Constraint 5，且它们是裸文本、没有任何 CSS 兜尺寸。
 * - 几何三角（`▲▼▴▾`）与 `●◆` 全列：它们都不在 `fonts.spec.ts:24` 声明的字体栈里，
 *   豆腐风险即换图标的原始动机（见 `TierMark.vue` 头注）。
 */
const FAKE_GLYPHS = ['⛔', '▲', '▼', '✓', '●', '◆', '⠿', '🔴', '⚠', 'ℹ', '✅', '▴', '▾']

const ICON_DIR = '../../src/components/icons/'
const ICON_FILES = ['Grip.vue', 'TierMark.vue', 'CpkGauge.vue', 'ExpandGlyph.vue', 'CollapseGlyph.vue']

describe('src/components/icons/ 自制图标（EP 无对等语义位）', () => {
  it.each(ICON_FILES)('%s 存在且遵守 24 栅格 stroke 规范', (file) => {
    const code = read(ICON_DIR + file)
    for (const attr of [
      'viewBox="0 0 24 24"',
      'fill="none"',
      'stroke="currentColor"',
      'stroke-width="2"',
      // 拐角与端点都走圆头：`stroke-width="2"` 的直角折头在 1em 下会出尖刺，
      // 和 weight 那套 `.weight-action svg` 的观感不同（Task 9 补上这两条，
      // 三个既有图标本来就符合，加进来是为了让新加的两支不许漏）。
      'stroke-linecap="round"',
      'stroke-linejoin="round"',
      'aria-hidden="true"',
    ]) {
      expect(code, `${file} 缺 ${attr}`).toContain(attr)
    }
    // 双主题硬约束：除了 currentColor 不许出现任何字面色值
    expect(code, `${file} 写死了颜色`).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
    expect(code, `${file} 不许用 rgb/hsl 字面量`).not.toMatch(/\brgba?\(|\bhsla?\(/)
  })

  it('尺寸走 1em 出口，不新写 px（锚 WeightActionButton.vue:31-34 的既有做法）', () => {
    for (const file of ICON_FILES) {
      expect(read(ICON_DIR + file), `${file} 不该出现 px 字号`).not.toMatch(/\d+px/)
    }
  })

  it('TierMark 一个 shape prop 收 5 种档位标记，不拆成 5 个文件', () => {
    const code = read(ICON_DIR + 'TierMark.vue')
    expect(code).toMatch(/defineProps/)
    // 光 `toContain("'check'")` 是橡皮图章：五个名字全都能在 `TierShape` 那一行 union 里
    // 命中，分支一个都不必存在。`check` 的分支是 `v-else`（模板里没有名字可比对），
    // 所以 union 与分支要**分别**钉，缺一边都红。
    for (const shape of ['circle', 'diamond', 'tri-up', 'tri-down']) {
      expect(code, `TierMark 缺 '${shape}' 的渲染分支`).toContain(`shape === '${shape}'`)
    }
    const union = code.match(/export type TierShape\s*=\s*([^\n]+)/)?.[1] ?? ''
    const members = union.match(/'[a-z-]+'/g) ?? []
    expect(
      members.length,
      `TierShape union 应恰好 5 个成员，实得 ${members.length}（${members.join(' ')}）`,
    ).toBe(5)
    expect(members, "TierShape union 缺 'check'").toContain("'check'")
    // 分支数与 union 对齐：4 条显式 + 1 条 v-else 兜底 = 5 档，少一条就有一档渲染成勾
    expect((code.match(/shape === '/g) || []).length, 'TierMark 的显式 shape 分支应恰好 4 条').toBe(
      4,
    )
    expect((code.match(/\bv-else\b(?!-if)/g) || []).length, 'TierMark 应恰好一条 v-else 兜底分支').toBe(
      1,
    )
    // Task 3 的 CPK 档位图例是在 render 函数里 h() 出来的：形状必须是 **prop**
    // （defineProps 声明的 shape），不能只靠插槽或 class，否则 `h(TierMark, { shape })` 挂不上。
    expect(code, 'TierMark 的 shape 必须是 defineProps 声明的 prop').toContain('defineProps<')
    expect(code, 'shape 的类型是导出的 TierShape union（消费方共用，不重抄）').toMatch(
      /\bshape\??\s*:\s*TierShape/,
    )
    expect(code, 'TierShape 必须 export，三处消费方共用同一个 union').toContain(
      'export type TierShape',
    )
  })

  it('Grip 画 2×3 共 6 颗圆点（布莱尔 ⠿ 的替身，点数即握柄识别度）', () => {
    const code = read(ICON_DIR + 'Grip.vue')
    expect((code.match(/<circle/g) || []).length, 'Grip 应该是 6 颗点').toBe(6)
  })

  /**
   * `⤢`/`⤡` 这对字形是 2026-09-06 定稿的「字形不动」：一支对角杆 + 两个直角折头，
   * 展开态朝右上 + 左下（U+2922 `⤢`），收拢态是它的镜像、朝左上 + 右下（U+2921 `⤡`）。
   *
   * 这里钉**几何方向**而不是钉 `d="…"` 字面量：字面量会把「调一下端点」变成假红，
   * 而方向反了（两支互换、或重画成四向箭头）是真正会误导用户的那种错——
   * 换完以后两种状态必须仍是同一只控制的两个姿态。
   */
  it('ExpandGlyph / CollapseGlyph 是同一支对角双箭头的两个姿态（互不互换）', () => {
    // 一支杆 + 两个折头 = 3 个绘制元素；只有 1 个杆，折头必须成对（双箭头而不是单向）
    const drawing = (code: string) => (code.match(/<(path|polyline|line)\b/g) || []).length
    const heads = (code: string) => (code.match(/<polyline\b/g) || []).length
    for (const file of ['ExpandGlyph.vue', 'CollapseGlyph.vue']) {
      const code = read(ICON_DIR + file)
      expect(drawing(code), `${file} 应该是 1 支杆 + 2 个折头`).toBe(3)
      expect(heads(code), `${file} 的折头应成对（对角双箭头，不是单向箭头）`).toBe(2)
    }

    // 杆的起止点：展开 = 左下 → 右上；收拢 = 左上 → 右下（同一条对角线的两个方向）
    const shaft = (file: string): [number, number, number, number] => {
      const m = read(ICON_DIR + file).match(/<path d="M\s*([\d.]+)[ ,]+([\d.]+)[ ,L]+([\d.]+)[ ,]+([\d.]+)"/)
      if (!m) throw new Error(`${file} 里没找到对角杆 <path d="M…">`)
      const [x1, y1, x2, y2] = m.slice(1, 5).map(Number)
      return [x1, y1, x2, y2]
    }
    const [ex1, ey1, ex2, ey2] = shaft('ExpandGlyph.vue')
    expect(ex1, 'ExpandGlyph 的杆应从左侧起笔').toBeLessThan(ex2)
    expect(ey1, 'ExpandGlyph 的杆应从下方起笔（右上向）').toBeGreaterThan(ey2)
    const [cx1, cy1, cx2, cy2] = shaft('CollapseGlyph.vue')
    expect(cx1, 'CollapseGlyph 的杆应从左侧起笔').toBeLessThan(cx2)
    expect(cy1, 'CollapseGlyph 是镜像：杆应从上方起笔（右下向）').toBeLessThan(cy2)

    // 只钉杆的方向抓不住「箭朝哪边」：把两个折头改成反向开口（箭尖朝杆中点）时，
    // 杆一个字都不用动，那支图标却从「最大化」翻成了「还原」的意思，上面的断言全绿。
    // 所以还要钉折头本身：① 折头的拐点必须落在杆端（箭尖长在杆上，不是飘在旁边）；
    // ② 拐点是整条折头离杆中点**最远**的那一点（箭尖在外、开口朝内 = 向外指）。
    const headPoints = (svg: string): [number, number][][] =>
      Array.from(svg.matchAll(/<polyline\s+points="([^"]+)"/g)).map((m) => {
        const n = m[1].match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? []
        expect(n.length, '折头应是三个坐标点（x y ×3）').toBe(6)
        return [
          [n[0], n[1]],
          [n[2], n[3]],
          [n[4], n[5]],
        ] as [number, number][]
      })
    const dist = (a: [number, number], b: [number, number]) =>
      Math.hypot(a[0] - b[0], a[1] - b[1])
    for (const file of ['ExpandGlyph.vue', 'CollapseGlyph.vue']) {
      const [sx1, sy1, sx2, sy2] = shaft(file)
      const ends: [number, number][] = [
        [sx1, sy1],
        [sx2, sy2],
      ]
      const mid: [number, number] = [(sx1 + sx2) / 2, (sy1 + sy2) / 2]
      const hs = headPoints(read(ICON_DIR + file))
      expect(hs.length, `${file} 的折头应成对`).toBe(2)
      const onEnds = new Set<number>()
      for (const [p0, corner, p2] of hs) {
        const at = ends.findIndex((e) => dist(e, corner) <= 0.75)
        expect(
          at,
          `${file} 有折头的拐点 (${corner}) 不在杆端 ${JSON.stringify(ends)} 上——` +
            '箭尖脱离了杆，或整体换了走向',
        ).not.toBe(-1)
        onEnds.add(at)
        for (const barb of [p0, p2]) {
          expect(
            dist(corner, mid),
            `${file} 的折头是反向开口（箭尖不比两翼更靠外）：` +
              '语义从「展开到四角」翻成了「向中心收拢」',
          ).toBeGreaterThan(dist(barb, mid))
        }
      }
      expect([...onEnds].sort(), `${file} 两端都应长出箭尖`).toEqual([0, 1])
    }
  })
})

describe('共享组件的假状态字形换成真 SVG', () => {
  /**
   * 整文件（剥注释后）扫描必须覆盖 Task 1 Files 里**每一个被点名的产品文件**：
   * 下面的 `fragments` 只钉「原文案那一串还在不在」，把 `收起 ▲` 换成裸 `▼` 就能绕过片段断言，
   * 但绕不过整文件扫描（`CollapsibleSection` / `SingleFileTable` / `ExclusionRulesPanel`
   * 原先只受片段断言保护，就是这个盲区）。
   */
  const targets = [
    '../../src/components/common/ErrorBanner.vue',
    '../../src/components/common/CollapsibleSection.vue',
    '../../src/components/common/CircularProgress.vue',
    '../../src/components/common/CpkBadge.vue',
    '../../src/components/common/YieldBadge.vue',
    '../../src/pages/dashboard/components/AlertBanner.vue',
    '../../src/pages/dashboard/components/batch/QaValidationBar.vue',
    '../../src/pages/data/components/SingleFileTable.vue',
    '../../src/pages/analysis/components/ExclusionRulesPanel.vue',
    '../../src/pages/analysis/components/ChartPanel.vue',
    '../../src/pages/analysis/components/ChartDock.vue',
  ]
  it.each(targets)('%s 剥掉注释后不再含假字形', (rel) => {
    const code = uiCodeOf(read(rel))
    for (const glyph of FAKE_GLYPHS) {
      expect(code, `${rel} 仍留着 ${glyph}`).not.toContain(glyph)
    }
  })

  const fragments: [string, string[]][] = [
    ['../../src/components/common/CollapsibleSection.vue', ['收起 ▲', '展开 ▼']],
    ['../../src/pages/data/components/SingleFileTable.vue', ["'✓ 当前'", '✓']],
    ['../../src/pages/analysis/components/ExclusionRulesPanel.vue', ['>×<']],
    ['../../src/pages/analysis/components/ChartPanel.vue', ['>⠿<', '>×<']],
    ['../../src/pages/analysis/components/ChartDock.vue', ['拖 ⠿']],
    // 两条横幅的折叠指示：原文案是 mustache 里的带引号字形
    ['../../src/pages/dashboard/components/AlertBanner.vue', ["'▴'", "'▾'"]],
    ['../../src/pages/dashboard/components/batch/QaValidationBar.vue', ["'▴'", "'▾'"]],
  ]
  it.each(fragments)('%s 的原文案片段已消失', (rel, olds) => {
    const code = uiCodeOf(read(rel))
    for (const old of olds) expect(code, `${rel} 仍在渲染「${old}」`).not.toContain(old)
  })

  /**
   * 折叠指示的**目标态**，不只是「旧字形没了」：与 `CollapsibleSection.vue:20-23`
   * 同一套写法（`el-icon` + `aria-hidden` + `CaretTop v-if / CaretBottom v-else`），
   * 否则同一张 dashboard 会出现两种折叠语言（Global Constraint 5）。
   * 「收起明细 / 展开明细」是 D 档文案，必须留在可见文本里（Global Constraint 3）——
   * 图标化只删装饰字形，不删标签。
   */
  const CARET =
    '<el-icon class="b-caret" aria-hidden="true"><CaretTop v-if="open" /><CaretBottom v-else /></el-icon>'
  it.each([
    '../../src/pages/dashboard/components/AlertBanner.vue',
    '../../src/pages/dashboard/components/batch/QaValidationBar.vue',
  ])('%s 的折叠 caret 走 CaretTop/CaretBottom 且保留明细文案', (rel) => {
    const code = uiCodeOf(read(rel))
    expect(code, `${rel} 的 caret 不是 CaretTop/CaretBottom 的 el-icon 写法`).toContain(CARET)
    expect(code, `${rel} 没 import CaretTop/CaretBottom`).toContain('@element-plus/icons-vue')
    expect(code, `${rel} 丢了「收起明细」文案（D 档不动）`).toContain("'收起明细'")
    expect(code, `${rel} 丢了「展开明细」文案（D 档不动）`).toContain("'展开明细'")
  })

  it('CpkBadge / YieldBadge 经 TierMark 出口画档位（三处共用出口的前两支）', () => {
    for (const rel of [
      '../../src/components/common/CpkBadge.vue',
      '../../src/components/common/YieldBadge.vue',
    ]) {
      const code = read(rel)
      expect(code, `${rel} 没走 <TierMark`).toContain('<TierMark')
      // 本仓没有配 `@` 别名（vite.config.ts / tsconfig 都查过），图标一律相对路径 import
      expect(code, `${rel} 没 import TierMark`).toContain('icons/TierMark.vue')
    }
  })

  it('被换掉的图标一律 currentColor 语义：EP 件按名 import，不全局注册', () => {
    const banner = read('../../src/pages/dashboard/components/AlertBanner.vue')
    for (const name of ['CircleCloseFilled', 'WarnTriangleFilled', 'InfoFilled']) {
      expect(banner, `AlertBanner 缺 ${name}`).toContain(name)
    }
    expect(banner).toContain('@element-plus/icons-vue')
    const qa = read('../../src/pages/dashboard/components/batch/QaValidationBar.vue')
    for (const name of ['CircleCheckFilled', 'WarnTriangleFilled']) {
      expect(qa, `QaValidationBar 缺 ${name}`).toContain(name)
    }
    const err = read('../../src/components/common/ErrorBanner.vue')
    expect(err).toContain('CircleCloseFilled')
    const prog = read('../../src/components/common/CircularProgress.vue')
    expect(prog, 'CircularProgress 完成态应换成 Check').toContain('Check')
    const single = read('../../src/pages/data/components/SingleFileTable.vue')
    expect(single, "SingleFileTable 应换成 CircleCheck 并保留「当前」").toContain('CircleCheck')
    expect(single).toContain('当前')
    const panel = read('../../src/pages/analysis/components/ChartPanel.vue')
    expect(panel, 'ChartPanel 握柄应换成 <Grip />').toContain('<Grip')
    expect(panel).toContain('components/icons/Grip.vue')
    expect(panel, 'ChartPanel 关闭钮应换成 Close').toContain('Close')
  })
})

describe('向后兼容与不越界', () => {
  it('CollapsibleSection 收起/展开按钮仍带 aria-label，aria-expanded 不动', () => {
    const code = read('../../src/components/common/CollapsibleSection.vue')
    const header = code.match(/<button[\s\S]*?>/)?.[0] ?? ''
    expect(header, 'cs-header 按钮丢了 aria-label').toContain('aria-label')
    expect(header).toContain('aria-expanded')
    // 文案移入 aria-label 与 title（tooltip），按名断言才不会随视觉删字而失效
    expect(header).toContain('title')
    expect(header, '收起/展开文案要进可访问名').toMatch(/open\s*\?\s*'收起'\s*:\s*'展开'/)
  })

  it('title 字符串 prop 仍是主口径（Task 3 之前的调用点一律照旧渲染）', () => {
    const code = read('../../src/components/common/CollapsibleSection.vue')
    expect(code, 'title 仍是必填字符串 prop，未改的调用点不能变哑').toMatch(
      /title:\s*string/,
    )
    expect(code, 'title 仍要落到 cs-title 的默认渲染').toContain('{{ title }}')
  })

  it('给 Task 3 开好 #title 出口（字符串属性装不下组件）', () => {
    const code = read('../../src/components/common/CollapsibleSection.vue')
    expect(code, '缺 #title 插槽出口').toMatch(/<slot\s+name=["']title["']/)
  })

  /**
   * Task 9：`⤢`/`⤡` 是 2026-09-06 定稿的「字形不动」，但 `⤢`(U+2922)/`⤡`(U+2921)
   * 不在 `e2e/global/fonts.spec.ts:24` 声明的字体栈里（没有 Segoe UI Symbol），
   * 今天能显示全靠字体回退——换台机器就是豆腐块。所以只换载体（文本 → 同形 SVG），
   * 不换形状、不换可访问名。
   *
   * 这条是 Task 1 留下的那条哨兵的**改写而不是删除**：它原来正向钉住
   * `{{ maximized ? '⤡' : '⤢' }}`，换 SVG 后必红；删掉它等于把「此处必须仍是这对字形、
   * 且两态仍是同形翻转」这条保真度一起丢掉——那正是本类改造最容易悄悄发生的退化。
   */
  const MAXIMIZE_SITES: { file: string; title: string; aria?: string }[] = [
    {
      file: '../../src/pages/analysis/components/ChartPanel.vue',
      title: ":title=\"maximized ? '还原' : '最大化'\"",
    },
    {
      file: '../../src/pages/analysis/components/spc/SpcChartFrame.vue',
      title: ":title=\"maximized ? '还原图表' : '最大化图表'\"",
      aria: ":aria-label=\"maximized ? '还原图表' : '最大化图表'\"",
    },
  ]
  it('最大化 / 还原按钮由同形 SVG 成对翻转（字形不动，只换载体）', () => {
    for (const site of MAXIMIZE_SITES) {
      const code = read(site.file)
      // 文本字形彻底退场：这两个码位落在零字形闸的 U+2900–U+297F 段里
      for (const glyph of ['⤢', '⤡']) {
        expect(code, `${site.file} 仍留着文本字形 ${glyph}`).not.toContain(glyph)
      }
      // 两态成对：maximized 为真出收拢态、为假出展开态（原三元的直译，别翻反）
      expect(code, `${site.file} 缺收拢态图标分支`).toContain('<CollapseGlyph v-if="maximized" />')
      expect(code, `${site.file} 缺展开态图标分支`).toContain('<ExpandGlyph v-else />')
      // 谁用谁 import（Global Constraint 8：不全局注册、不引第三方图标库）
      expect(code, `${site.file} 没 import ExpandGlyph`).toMatch(
        /import ExpandGlyph from '.*components\/icons\/ExpandGlyph\.vue'/,
      )
      expect(code, `${site.file} 没 import CollapseGlyph`).toMatch(
        /import CollapseGlyph from '.*components\/icons\/CollapseGlyph\.vue'/,
      )
      // 可访问名一字不动：`dock-resize.spec.ts:301/303/314/316` 按 `title` 取这颗按钮，
      // 正文换成 aria-hidden 的 SVG 后名字只剩 title / aria-label 兜——改词就是按名断言全红
      expect(code, `${site.file} 的可访问名被改写了`).toContain(site.title)
      if (site.aria) expect(code, `${site.file} 的 aria-label 被改写了`).toContain(site.aria)
    }
  })

  it('Topbar 的 › 是排版分隔符，不是图标', () => {
    expect(read('../../src/components/layout/Topbar.vue')).toContain('›')
  })
})
