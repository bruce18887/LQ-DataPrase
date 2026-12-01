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
