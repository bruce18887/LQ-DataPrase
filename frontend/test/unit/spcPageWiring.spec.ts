import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

function source(path: string): string {
  return readFileSync(new URL(`../../src/${path}`, import.meta.url), 'utf8')
}

describe('SPC 独立页面接线', () => {
  it('路由把 /spc 注册在数据分析与 SFTP 之间', () => {
    const router = source('router/index.ts')
    expect(router).toContain("path: 'spc'")
    expect(router).toContain("name: 'SpcAnalysis'")
    expect(router).toContain("title: 'SPC 分析'")
    expect(router).toContain("import('../pages/spc/SpcPage.vue')")
    const analysisAt = router.indexOf("path: 'analysis'")
    const spcAt = router.indexOf("path: 'spc'")
    const sftpAt = router.indexOf("path: 'sftp'")
    expect(analysisAt).toBeGreaterThanOrEqual(0)
    expect(analysisAt).toBeLessThan(spcAt)
    expect(spcAt).toBeLessThan(sftpAt)
  })

  it('侧栏把 SPC 分析放在数据分析正下方', () => {
    const sidebar = source('components/layout/Sidebar.vue')
    const analysisAt = sidebar.indexOf("{ path: '/analysis'")
    const spcAt = sidebar.indexOf("{ path: '/spc'")
    const sftpAt = sidebar.indexOf("{ path: '/sftp'")
    expect(analysisAt).toBeGreaterThanOrEqual(0)
    expect(analysisAt).toBeLessThan(spcAt)
    expect(spcAt).toBeLessThan(sftpAt)
    expect(sidebar).toContain("label: 'SPC 分析'")
  })

  it('SpcPage 用页面容器包住开发中提示、错误/空态与 SPC 工作区', () => {
    const page = source('pages/spc/SpcPage.vue')
    expect(page).toContain('class="spc-page"')
    expect(page).toContain('data-testid="spc-page"')
    expect(page).toContain('data-testid="spc-dev-notice"')
    expect(page).toContain('SPC 分析开发中')
    expect(page).toContain('界面与指标口径仍在调整')
    expect(page).toContain('请勿用于正式放行判定')
    expect(page).toContain('datafilesApi.getOptions({ include_error: 1 })')
    expect(page).toContain('filesError')
    expect(page).toContain('请先在数据管理页面上传数据文件')
    expect(page).toContain('<SpcTab v-else :files="files" />')
    expect(page).toContain('onActivated')
  })
})
