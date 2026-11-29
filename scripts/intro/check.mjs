#!/usr/bin/env node
/**
 * intro-check — 产品介绍书（docs/intro/，VitePress 工程）维护期防漂移检查。
 *
 * 用法：node scripts/intro/check.mjs
 * 判据（任一失败 exit 1）：
 *   1. public/assets 与 data.ts 的 SHOTS 引用闭环（无缺失、无孤儿、无未使用截图）；
 *   2. 每张截图有编号标注、坐标合法、PNG 实际尺寸与声明一致；
 *   3. 新功能 ID 与截图标注 featureIds 双向闭环；
 *   4. 版本同源：config.mts 从 frontend/package.json 读版本；除版本历程章外不得硬编码当前版本号；
 *   5. config.mts sidebar/nav 的每个 link 都有对应 md 文件；
 *   6. theme/components 目录与 theme/index.ts 注册闭环；
 *   7. 红线扫描：真实料号 / 外迁兄弟工程名 / 演示凭据字面量 / 私有样例名不得出现；
 *   8. 快速上手保留服务器形态访问网址。
 * 维护流程与触发时机见 docs/superpowers/specs/2026-11-12-intro-booklet-design.md 与 CLAUDE.md。
 */
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const ts = require('../../frontend/node_modules/typescript')

const ROOT = process.env.INTRO_CHECK_ROOT
  ? path.resolve(process.env.INTRO_CHECK_ROOT)
  : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const INTRO = path.join(ROOT, 'docs', 'intro')
const fails = []
const ok = (cond, msg) => { if (!cond) fails.push(msg) }
const read = (p) => fs.readFileSync(p, 'utf8')
const walk = (dir, exts) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const full = path.join(dir, e.name)
  if (e.isDirectory()) return e.name === 'node_modules' || e.name === 'dist' || e.name === 'cache' ? [] : walk(full, exts)
  return exts.includes(path.extname(e.name)) ? [full] : []
})

function parseTypeScript(file, text = read(file)) {
  return ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
}
function property(object, name) {
  return object?.properties?.find((item) => ts.isPropertyAssignment(item) && item.name.getText() === name)?.initializer
}
function stringValue(node) {
  return node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) ? node.text : null
}
function numberValue(node) {
  return node && ts.isNumericLiteral(node) ? Number(node.text) : null
}
function variableInitializer(source, name) {
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement)) continue
    const declaration = statement.declarationList.declarations.find((item) => item.name.getText() === name)
    if (declaration) return declaration.initializer
  }
  return null
}

// 1. assets 闭环
const dataFile = path.join(INTRO, '.vitepress', 'theme', 'data.ts')
const shotsInitializer = variableInitializer(parseTypeScript(dataFile), 'SHOTS')
const shots = []
const shotKeys = new Set()
if (!shotsInitializer || !ts.isObjectLiteralExpression(shotsInitializer)) {
  fails.push('data.ts 缺少可解析的 SHOTS 对象')
} else {
  for (const entry of shotsInitializer.properties) {
    if (!ts.isPropertyAssignment(entry) || !ts.isObjectLiteralExpression(entry.initializer)) {
      fails.push('SHOTS 含无效条目')
      continue
    }
    const key = entry.name.getText()
    if (shotKeys.has(key)) fails.push(`截图 key 重复：${key}`)
    shotKeys.add(key)
    const object = entry.initializer
    const src = stringValue(property(object, 'src'))
    const w = numberValue(property(object, 'w'))
    const h = numberValue(property(object, 'h'))
    const hs = property(object, 'hs')
    const hotspots = []
    if (!hs || !ts.isArrayLiteralExpression(hs)) {
      fails.push(`截图 ${key} 缺少 hs 数组`)
    } else {
      for (const node of hs.elements) {
        if (!ts.isObjectLiteralExpression(node)) {
          fails.push(`截图 ${key} 含无效标注`)
          continue
        }
        const idsNode = property(node, 'featureIds')
        const featureIds = idsNode && ts.isArrayLiteralExpression(idsNode)
          ? idsNode.elements.map(stringValue)
          : []
        if (featureIds.some((id) => id === null)) fails.push(`截图 ${key} 的 featureIds 含非字符串`)
        hotspots.push({
          x: numberValue(property(node, 'x')),
          y: numberValue(property(node, 'y')),
          featureIds: featureIds.filter((id) => id !== null),
        })
      }
    }
    shots.push({ key, src, w, h, hotspots })
  }
}
const refs = shots.map((shot) => shot.src).filter((src) => src?.startsWith('/assets/')).map((src) => src.slice('/assets/'.length))
const onDisk = fs.readdirSync(path.join(INTRO, 'public', 'assets'))
refs.forEach((r) => ok(onDisk.includes(r), `引用了不存在的截图 public/assets/${r}`))
onDisk.forEach((f) => ok(refs.includes(f), `孤儿截图未被引用 public/assets/${f}`))

const markdown = walk(INTRO, ['.md']).map(read)
const usedShots = new Set(markdown.flatMap((text) => [...text.matchAll(/<ShotFigure\s+[^>]*\bk\s*=\s*(["'])(.*?)\1[^>]*>/g)].map((match) => match[2])))
for (const shot of shots) {
  ok(usedShots.has(shot.key), `截图 ${shot.key} 未被任何章节使用`)
  ok(shot.hotspots.length > 0, `截图 ${shot.key} 缺少编号圆点标注`)
  for (const hotspot of shot.hotspots) {
    ok(Number.isFinite(hotspot.x) && Number.isFinite(hotspot.y), `截图 ${shot.key} 的标注坐标不是有限数字`)
    ok(hotspot.x >= 0 && hotspot.x <= 100 && hotspot.y >= 0 && hotspot.y <= 100, `截图 ${shot.key} 的标注坐标越界`)
  }
  ok(Number.isInteger(shot.w) && shot.w > 0 && Number.isInteger(shot.h) && shot.h > 0, `截图 ${shot.key} 的声明尺寸无效`)
  const assetName = shot.src?.replace(/^\/assets\//, '')
  if (!assetName || !onDisk.includes(assetName)) continue
  const png = fs.readFileSync(path.join(INTRO, 'public', 'assets', assetName))
  if (png.length < 24 || png.toString('hex', 0, 8) !== '89504e470d0a1a0a' || png.toString('ascii', 12, 16) !== 'IHDR') {
    fails.push(`截图 public/assets/${assetName} 不是有效 PNG`)
    continue
  }
  const actualW = png.readUInt32BE(16)
  const actualH = png.readUInt32BE(20)
  ok(actualW === shot.w && actualH === shot.h, `截图 ${shot.key} 尺寸不符：声明 ${shot.w}×${shot.h}，实际 ${actualW}×${actualH}`)
}

const featureFiles = walk(path.join(INTRO, '.vitepress', 'theme', 'features'), ['.ts'])
const allFeatureIds = new Set()
const newFeatureIds = []
for (const file of featureFiles) {
  const source = parseTypeScript(file)
  const visit = (node) => {
    if (ts.isObjectLiteralExpression(node)) {
      const id = stringValue(property(node, 'id'))
      const since = stringValue(property(node, 'since'))
      if (id) allFeatureIds.add(id)
      if (id && since) newFeatureIds.push(id)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
}
const linkedFeatureIds = new Set(shots.flatMap((shot) => shot.hotspots.flatMap((hotspot) => hotspot.featureIds)))
for (const id of linkedFeatureIds) ok(allFeatureIds.has(id), `截图标注引用了不存在的功能 ID ${id}`)
for (const id of newFeatureIds) ok(linkedFeatureIds.has(id), `新功能 ${id} 没有截图标注`)

// 2. 版本同源
const cfg = read(path.join(INTRO, '.vitepress', 'config.mts'))
ok(/readFileSync\(.*package\.json/.test(cfg), 'config.mts 未从 frontend/package.json 读版本')
const pkg = JSON.parse(read(path.join(ROOT, 'frontend', 'package.json')))
const hard = walk(INTRO, ['.md', '.ts', '.mts', '.vue'])
  .filter((f) => !f.endsWith('11-versions.md'))
  .filter((f) => read(f).includes('v' + pkg.version))
ok(hard.length === 0, `当前版本号硬编码于：${hard.map((f) => path.relative(INTRO, f)).join(', ')}（应走 config 注入）`)

// 3. 导航链接闭环
const links = [...cfg.matchAll(/\blink:\s*(["'])(.*?)\1/g)].map((m) => m[2])
links.forEach((l) => {
  const rel = l === '/' ? 'index.md' : l.replace(/^\//, '') + '.md'
  ok(fs.existsSync(path.join(INTRO, rel)), `导航 link ${l} 无对应文件 ${rel}`)
})

// 4. 组件注册闭环
const compDir = path.join(INTRO, '.vitepress', 'theme', 'components')
const comps = fs.readdirSync(compDir).filter((f) => f.endsWith('.vue')).map((f) => f.replace(/\.vue$/, ''))
const theme = read(path.join(INTRO, '.vitepress', 'theme', 'index.ts'))
comps.forEach((c) => ok(theme.includes(`components/${c}.vue`) || theme.includes(`/${c}'`) || new RegExp(`\\b${c}\\b`).test(theme), `组件 ${c} 未在 theme/index.ts 注册`))

// 5. 红线扫描
const forbidden = [
  [/BPC\d{4,}|AFA\d{6,}|CP0\d{3}\.\d+/i, '真实料号'],
  [/ExcelAddin|LightVBA|SFTP Searcher/i, '外迁兄弟工程名'],
  [/admin123|user123|Demo12345|demo123/, '演示凭据字面量'],
  [/Trim_Weight|Site2\.csv/i, '私有样例文件名'],
]
const sources = walk(INTRO, ['.md', '.ts', '.mts', '.vue'])
for (const [re, label] of forbidden) {
  const hit = sources.filter((f) => re.test(read(f)))
  ok(hit.length === 0, `红线命中（${label}）：${hit.map((f) => path.relative(INTRO, f)).join(', ')}`)
}

// 6. 服务器形态入口
ok(read(path.join(INTRO, 'guide', '02-quickstart.md')).includes('https://125.69.67.169:18124'), '快速上手缺服务器形态访问网址')

if (fails.length) {
  console.error(`INTRO-CHECK FAIL (${fails.length})`)
  fails.forEach((f) => console.error(' - ' + f))
  process.exit(1)
}
const hotspotCount = shots.reduce((total, shot) => total + shot.hotspots.length, 0)
console.log(`INTRO-CHECK PASS · 截图 ${refs.length} · 热点 ${hotspotCount} · 导航 ${links.length} · 组件 ${comps.length} · 源文件 ${sources.length} · 版本 v${pkg.version} 同源`)