/**
 * T2：个人中心标签表与后端词表的双向钉死（node 环境、零 DOM、不开浏览器）。
 *
 * 前端两份标签（`pages/personal/constants.ts`）是跨语言**第二副本**：唯一事实来源是
 * `apps/personal/models.py` 的 `ACTION_CHOICES`（七类动作）与 `Artifact.KINDS`
 * （十一类产物，含只占 choices、不登记产物的 `sftp_download`）。没有共享类型可用，
 * 只能刮源码保鲜，判据两条方向相反、缺一条就留一条安静假绿：
 *
 * ① 后端加码而标签表没跟上 ⇒ 页面上那个码原样漏成英文/裸码；
 * ② 标签表多贴一个后端不会产生的码 ⇒ 筛选器给出一个永远查不到东西的选项。
 *
 * 刮取器一律「找不到 / 形状不认识就抛」，绝不返回空集合：空集合会让等式两边同时变空、
 * 整条绊线恒绿（同 `audit.spec.ts` 的口径）。块首缩进与 CRLF 两种制式都认 —— 本机
 * 工作树 `.py` 是 CRLF、CI 检出是 LF，只认一种的那一侧在另一台机器上会恒绿。
 *
 * 形态严格是**有意为之**：models.py 里每项占一行 `('码', '中文'),`，出现别的行形
 * （注释挤进块里、改成单行写法）当场抛，不许静默少刮一个码。
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import { ACTION_LABELS, ARTIFACT_KIND_LABELS } from '../../src/pages/personal/constants'

const REPO_ROOT = new URL('../../../', import.meta.url)
const read = (rel: string) => readFileSync(new URL(rel, REPO_ROOT), 'utf8')

const MODELS_PY = 'apps/personal/models.py'

/**
 * `NAME = [\n    ('code', '中文'),\n]` → `[['code', '中文'], …]`（纯函数：入参是源码文本，好自证）。
 *
 * 块首允许任意缩进：`KINDS` 住在 `class Artifact` 里（4 空格），`ACTION_CHOICES` 是模块级
 * 常量（0 缩进）。块尾取**与块首同缩进**的那个 `]`，所以不会把后面的别的列表吞进来。
 * 行形不认识、块是空的、块首/块尾找不到，一律抛 —— 静默少刮一个码等于把绊线改松。
 */
function extractChoices(
  src: string,
  name: string,
  file = MODELS_PY,
): Array<[string, string]> {
  const head = new RegExp(`^([ \\t]*)${name} = \\[\\r?\\n`, 'm').exec(src)
  if (!head) throw new Error(`${file}: 找不到形如「${name} = [」开头换行的块首（含任意缩进）`)
  const indent = head[1]
  const start = head.index + head[0].length
  const tail = new RegExp(`^${indent}\\]\\r?$`, 'm').exec(src.slice(start))
  if (!tail) throw new Error(`${file}: 找不到 ${name} 的块尾「${indent}]」，刮取范围定不出来`)
  const body = src.slice(start, start + tail.index)
  const lines = body.split(/\r?\n/).filter((l) => l.trim() !== '')
  if (!lines.length) throw new Error(`${file}: ${name} 是空的，等式两边会同时变空集合`)
  return lines.map((line) => {
    const m = /^[ \t]*\('([a-z0-9_]+)', '([^']+)'\),?[ \t]*$/.exec(line)
    if (!m) {
      throw new Error(
        `${file}: ${name} 里出现不认识的行 ${JSON.stringify(line)}（每项必须是一行「('码', '中文')」）`,
      )
    }
    return [m[1], m[2]] as [string, string]
  })
}

/** 刮取都在用例**内部**调用，绝不在模块顶层跑：顶层抛错会让整个文件报成收集失败。
 *  形状变了要红的是**那一条**判据，名字里带着被钉的那句话。 */
const backendActions = () => extractChoices(read(MODELS_PY), 'ACTION_CHOICES')
const backendKinds = () => extractChoices(read(MODELS_PY), 'KINDS')

const codesOf = (pairs: Array<[string, string]>): string[] => pairs.map(([code]) => code)
const labelsOf = (pairs: Array<[string, string]>): Record<string, string> =>
  Object.fromEntries(pairs)

/** 双向判据拆成两条，各管一个方向 —— 合起来就是同集合，失败时能指名道姓报出多余的是哪一侧。 */
function expectSameCodeSet(
  front: Record<string, string>,
  backend: Array<[string, string]>,
  name: string,
): void {
  const codes = codesOf(backend)
  const extra = Object.keys(front).filter((code) => !codes.includes(code))
  const missing = codes.filter((code) => !Object.hasOwn(front, code))
  expect(
    extra,
    `${name} 写了后端不会产生的码 ${extra.join('/')}：后端删过码，改标签表，本测试不用动`,
  ).toEqual([])
  expect(
    missing,
    `后端加了 ${missing.join('/')} 而 ${name} 没跟上：models.py 加码必须同时补这里`,
  ).toEqual([])
}

describe('动作标签表与后端 ACTION_CHOICES 双向钉死', () => {
  it('后端七码前端一个不少、前端也不多贴：两侧键集合相等', () => {
    expectSameCodeSet(ACTION_LABELS, backendActions(), 'ACTION_LABELS')
  })

  it('每个码的中文逐字等于后端 choices（前端是第二副本，不许自行改写文案）', () => {
    const backend = labelsOf(backendActions())
    for (const [code, label] of Object.entries(backend)) {
      expect(ACTION_LABELS[code], `ACTION_LABELS['${code}']`).toBe(label)
    }
  })

  it('每个码的标签都是非空字符串（空标签渲染出来是一行没有动作名的历史）', () => {
    for (const [code, label] of Object.entries(ACTION_LABELS)) {
      expect(typeof label, `ACTION_LABELS['${code}'] 的类型`).toBe('string')
      expect(label.trim(), `ACTION_LABELS['${code}'] 是空标签`).not.toBe('')
    }
  })
})

describe('产物标签表与后端 Artifact.KINDS 双向钉死', () => {
  it('后端十一码前端一个不少、前端也不多贴：两侧键集合相等', () => {
    expectSameCodeSet(ARTIFACT_KIND_LABELS, backendKinds(), 'ARTIFACT_KIND_LABELS')
  })

  it('每个码的中文逐字等于后端 choices（含只占 choices 的 sftp_download）', () => {
    const backend = labelsOf(backendKinds())
    for (const [code, label] of Object.entries(backend)) {
      expect(ARTIFACT_KIND_LABELS[code], `ARTIFACT_KIND_LABELS['${code}']`).toBe(label)
    }
  })

  it('每个码的标签都是非空字符串（产物行按码取中文，缺标签只会露出裸码）', () => {
    for (const [code, label] of Object.entries(ARTIFACT_KIND_LABELS)) {
      expect(typeof label, `ARTIFACT_KIND_LABELS['${code}'] 的类型`).toBe('string')
      expect(label.trim(), `ARTIFACT_KIND_LABELS['${code}'] 是空标签`).not.toBe('')
    }
  })
})

describe('抽取器自证（否则上面的双向绊线是在比空集合）', () => {
  const block = (name: string, pairs: Array<[string, string]>, indent = ''): string =>
    `${indent}${name} = [\n${pairs.map(([c, l]) => `    ('${c}', '${l}'),`).join('\n')}\n${indent}]\n`

  it('真实 models.py 刮得出七 + 十一码（数量本身是判据：两边同时变空集合时靠它兜住）', () => {
    expect(backendActions()).toHaveLength(7)
    expect(backendKinds()).toHaveLength(11)
    // sftp_download 只占 choices、不登记产物：标签表仍必须给它中文，列表筛选器要能选。
    expect(codesOf(backendKinds())).toContain('sftp_download')
  })

  it('块首缩进与 CRLF 两种制式刮出来的码与中文一个不少', () => {
    const pairs: Array<[string, string]> = [
      ['view_data', '查看数据'],
      ['analysis', '单文件分析'],
    ]
    for (const src of [
      block('ACTION_CHOICES', pairs),
      block('ACTION_CHOICES', pairs, '    '),
      block('ACTION_CHOICES', pairs).replace(/\n/g, '\r\n'),
      block('KINDS', pairs, '\t').replace(/\n/g, '\r\n'),
    ]) {
      expect(extractChoices(src, src.includes('KINDS') ? 'KINDS' : 'ACTION_CHOICES')).toEqual(pairs)
    }
  })

  it('后端加一个码，抽取器必须看得见（绊线会红的前提是它看得见）', () => {
    const grown = [...codesOf(backendActions()), 'api_import']
    const src = block(
      'ACTION_CHOICES',
      grown.map((code) => [code, `标签-${code}`] as [string, string]),
    )
    const mutated = extractChoices(src, 'ACTION_CHOICES')
    expect(mutated).toHaveLength(grown.length)
    expect(codesOf(mutated).filter((code) => !Object.hasOwn(ACTION_LABELS, code))).toEqual([
      'api_import',
    ])
  })

  it('块里挤进注释、块是空的、块首/块尾不在，四种都当场抛而不是安静少刮', () => {
    expect(() =>
      extractChoices("ACTION_CHOICES = [\n    ('view_data', '查看数据'),\n    # 旧码\n]\n", 'ACTION_CHOICES'),
    ).toThrow(/不认识的行/)
    expect(() => extractChoices('ACTION_CHOICES = [\n]\n', 'ACTION_CHOICES')).toThrow(/是空的/)
    expect(() =>
      extractChoices("ACTION_CHOICES = ('view_data', '查看数据')\n", 'ACTION_CHOICES'),
    ).toThrow(/找不到/)
    expect(() => extractChoices("ACTION_CHOICES = [\n    ('view_data', '查看数据'),\n", 'ACTION_CHOICES'))
      .toThrow(/块尾/)
  })
})
