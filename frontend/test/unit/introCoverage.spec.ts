import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { FEATURES } from '../../../docs/intro/.vitepress/theme/features'
import type { Feat } from '../../../docs/intro/.vitepress/theme/features/types'
import { SHOTS } from '../../../docs/intro/.vitepress/theme/data'
import { COVERAGE, allFeatureIds, releasedFeatureIds } from '../../../docs/intro/.vitepress/theme/coverage'

type VersionedFeature = Feat & { since?: string }
type LinkedHotspot = { featureIds?: string[]; x: number; y: number }

const implementedInCurrentWeb = [
  'dashboard.single.only-fail-top10',
  'analysis.single.exclude-rules',
  'analysis.single.site-only-fail',
  'analysis.wafer.file-meta',
  'analysis.wafer.zoom-bin-label',
  'analysis.wafer.summary-export',
  'analysis.wafer.duplicate-coordinates',
  'analysis.corr.duplicate-coordinates',
  'data.files.soft-hide',
  'data.combinations.dev.types',
  'data.combinations.dev.master-detail',
  'data.combinations.dev.crud',
  'data.combinations.dev.assign',
  'data.combinations.dev.import-group',
  'data.combinations.dev.tags',
  'data.combinations.dev.source',
  'data.view.dev.three-row-header',
]

const newlyDocumented = [
  'auth.login.remember-me',
  'global.topbar.release-notes',
  'admin.files.all-user-usage',
  'analysis.wafer.hover-fail-items',
]

describe('介绍书功能覆盖基础设施', () => {
  it('COVERAGE 引用的功能 key 都存在', () => {
    for (const [path, keys] of Object.entries(COVERAGE)) {
      const missing = keys.filter((key) => !(key in FEATURES))
      expect(missing, `${path} 引用了不存在的功能 key`).toEqual([])
    }
  })

  it('FEATURES 中每个功能 key 都至少被 COVERAGE 引用一次', () => {
    const covered = new Set(Object.values(COVERAGE).flat())
    const missing = Object.keys(FEATURES).filter((key) => !covered.has(key))
    expect(missing).toEqual([])
  })

  it('allFeatureIds 返回的功能 ID 无重复', () => {
    const ids = allFeatureIds()
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('dev 功能卡不会进入任何页面的 releasedFeatureIds', () => {
    const released = new Set(Object.keys(COVERAGE).flatMap((path) => releasedFeatureIds(path)))
    const leaked = Object.values(FEATURES)
      .flat()
      .filter((feature) => feature.dev === true)
      .map((feature) => feature.id)
      .filter((id) => released.has(id))
    expect(leaked).toEqual([])
  })

  it('网页端已实现的十七项能力不再标为开发中', () => {
    const features = Object.values(FEATURES).flat() as VersionedFeature[]
    const byId = new Map(features.map((feature) => [feature.id, feature]))
    const stale = implementedInCurrentWeb.filter((id) => {
      const feature = byId.get(id)
      return !feature || feature.dev === true || feature.since !== '0.9.0'
    })
    expect(stale).toEqual([])
  })

  it('记住我、版本铃铛、跨用户占用与晶圆悬停都有新功能条目', () => {
    const features = Object.values(FEATURES).flat() as VersionedFeature[]
    const byId = new Map(features.map((feature) => [feature.id, feature]))
    const missing = newlyDocumented.filter((id) => byId.get(id)?.since !== '0.9.0')
    expect(missing).toEqual([])
  })

  it('每个 v0.9.0 新功能都至少有一处网页端截图标注', () => {
    const newIds = (Object.values(FEATURES).flat() as VersionedFeature[])
      .filter((feature) => feature.since === '0.9.0')
      .map((feature) => feature.id)
    const hotspots = Object.values(SHOTS).flatMap((shot) => shot.hs) as LinkedHotspot[]
    const linked = new Set(hotspots.flatMap((hotspot) => hotspot.featureIds || []))
    const unmarked = newIds.filter((id) => !linked.has(id))
    expect(unmarked).toEqual([])
  })

  it('所有截图都有有效标注且标注坐标落在图片内', () => {
    for (const [key, shot] of Object.entries(SHOTS)) {
      expect(shot.hs.length, `${key} 缺少编号圆点标注`).toBeGreaterThan(0)
      for (const hotspot of shot.hs as LinkedHotspot[]) {
        expect(hotspot.x).toBeGreaterThanOrEqual(0)
        expect(hotspot.x).toBeLessThanOrEqual(100)
        expect(hotspot.y).toBeGreaterThanOrEqual(0)
        expect(hotspot.y).toBeLessThanOrEqual(100)
      }
    }
  })

  it('截图声明尺寸与 PNG 实际像素一致', () => {
    for (const shot of Object.values(SHOTS)) {
      const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')
      const png = readFileSync(path.resolve(root, 'docs/intro/public', shot.src.replace(/^\//, '')))
      expect(png.toString('hex', 0, 8)).toBe('89504e470d0a1a0a')
      expect(png.readUInt32BE(16)).toBe(shot.w)
      expect(png.readUInt32BE(20)).toBe(shot.h)
    }
  })
})
