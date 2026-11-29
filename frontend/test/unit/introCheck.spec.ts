import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { afterEach, describe, expect, it } from 'vitest'

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
const script = path.join(rootDir, 'scripts/intro/check.mjs')
const tempDirs: string[] = []

function pngHeader(width: number, height: number) {
  const png = Buffer.alloc(24)
  Buffer.from('89504e470d0a1a0a', 'hex').copy(png)
  png.writeUInt32BE(13, 8)
  png.write('IHDR', 12)
  png.writeUInt32BE(width, 16)
  png.writeUInt32BE(height, 20)
  return png
}

function fixture() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'intro-check-'))
  tempDirs.push(root)
  const write = (relative: string, content: string | Buffer) => {
    const file = path.join(root, relative)
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, content)
  }
  write('frontend/package.json', JSON.stringify({ version: '0.9.0' }))
  write('docs/intro/.vitepress/config.mts', "const pkg = JSON.parse(readFileSync('package.json', 'utf8'))\nconst sidebar = [{ link: '/guide/02-quickstart' }]\n")
  write('docs/intro/.vitepress/theme/index.ts', '')
  write('docs/intro/.vitepress/theme/components/.keep', '')
  write('docs/intro/.vitepress/theme/data.ts', "export const SHOTS = { demo: { src: '/assets/shot.png', w: 200, h: 100, hs: [{ x: 50, y: 50, t: '入口', d: '说明', featureIds: ['feature.one'] }] } }\n")
  write('docs/intro/.vitepress/theme/features/demo.ts', "export const demo = [{ id: 'feature.one', t: '能力', d: '说明', how: '使用', since: '0.9.0' }]\n")
  write('docs/intro/public/assets/shot.png', pngHeader(200, 100))
  write('docs/intro/guide/02-quickstart.md', '<ShotFigure k="demo" />\nhttps://125.69.67.169:18124\n')
  return { root, write }
}

function run(root: string) {
  return spawnSync(process.execPath, [script], {
    env: { ...process.env, INTRO_CHECK_ROOT: root },
    encoding: 'utf8',
  })
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('介绍书维护检查', () => {
  it('完整引用、尺寸与新功能标注闭环时放行', () => {
    const { root } = fixture()
    const result = run(root)
    expect(result.status, result.stderr).toBe(0)
    expect(result.stdout).toContain('INTRO-CHECK PASS')
  })

  it('PNG 实际像素与声明尺寸不一致时拒绝', () => {
    const { root, write } = fixture()
    write('docs/intro/public/assets/shot.png', pngHeader(200, 101))
    const result = run(root)
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('尺寸不符')
  })

  it('截图没有进入任何章节时拒绝', () => {
    const { root, write } = fixture()
    write('docs/intro/guide/02-quickstart.md', 'https://125.69.67.169:18124\n')
    const result = run(root)
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('未被任何章节使用')
  })

  it('新功能没有对应截图标注时拒绝', () => {
    const { root, write } = fixture()
    write('docs/intro/.vitepress/theme/data.ts', "export const SHOTS = { demo: { src: '/assets/shot.png', w: 200, h: 100, hs: [{ x: 50, y: 50, t: '入口', d: '说明' }] } }\n")
    const result = run(root)
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('没有截图标注')
  })

  it('字段乱序且多行组件标签仍能正确解析', () => {
    const { root, write } = fixture()
    write('docs/intro/.vitepress/theme/data.ts', `export const SHOTS = {
  demo: {
    hs: [{ d: '说明', y: 50, featureIds: ['feature.one'], t: '入口', x: 50 }],
    h: 100,
    src: "/assets/shot.png",
    w: 200,
  },
}
`)
    write('docs/intro/guide/02-quickstart.md', `<ShotFigure
  k = 'demo'
/>
https://125.69.67.169:18124
`)
    const result = run(root)
    expect(result.status, result.stderr).toBe(0)
  })

  it('since 写在 id 前时也不能漏掉新功能标注检查', () => {
    const { root, write } = fixture()
    write('docs/intro/.vitepress/theme/features/demo.ts', "export const demo = [{ since: '0.9.0', id: 'feature.one', t: '能力', d: '说明', how: '使用' }]\n")
    write('docs/intro/.vitepress/theme/data.ts', "export const SHOTS = { demo: { src: '/assets/shot.png', w: 200, h: 100, hs: [{ x: 50, y: 50, t: '入口', d: '说明' }] } }\n")
    const result = run(root)
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('没有截图标注')
  })

  it('重复截图 key 被明确拒绝', () => {
    const { root, write } = fixture()
    write('docs/intro/.vitepress/theme/data.ts', "export const SHOTS = { demo: { src: '/assets/shot.png', w: 200, h: 100, hs: [{ x: 50, y: 50, t: '入口', d: '说明', featureIds: ['feature.one'] }] }, demo: { src: '/assets/shot.png', w: 200, h: 100, hs: [{ x: 50, y: 50, t: '入口', d: '说明', featureIds: ['feature.one'] }] } }\n")
    const result = run(root)
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('重复')
  })

  it('非有限坐标不会被正则静默忽略', () => {
    const { root, write } = fixture()
    write('docs/intro/.vitepress/theme/data.ts', "export const SHOTS = { demo: { src: '/assets/shot.png', w: 200, h: 100, hs: [{ x: Number.NaN, y: 50, t: '入口', d: '说明', featureIds: ['feature.one'] }] } }\n")
    const result = run(root)
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('坐标')
  })

  it('截图标注引用未知功能 ID 时拒绝', () => {
    const { root, write } = fixture()
    write('docs/intro/.vitepress/theme/data.ts', "export const SHOTS = { demo: { src: '/assets/shot.png', w: 200, h: 100, hs: [{ x: 50, y: 50, t: '入口', d: '说明', featureIds: ['feature.missing'] }] } }\n")
    const result = run(root)
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('不存在的功能 ID')
  })
})
