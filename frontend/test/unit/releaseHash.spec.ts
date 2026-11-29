import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  collectArtifactNames, formatSums, sha256File,
} from '../../../scripts/hash-release-artifacts.mjs'

const dirs: string[] = []
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true })
})

describe('发布产物哈希', () => {
  it('只挑安装包/便携包并按名排序', () => {
    const names = [
      'LQ-DataPrase-1.0.0-rc.1-win.zip',
      'builder-debug.yml',
      'LQ-DataPrase-1.0.0-rc.1-Setup.exe',
      'LQ-DataPrase-1.0.0-rc.1-Setup.exe.blockmap',
    ]
    expect(collectArtifactNames(names)).toEqual([
      'LQ-DataPrase-1.0.0-rc.1-Setup.exe',
      'LQ-DataPrase-1.0.0-rc.1-win.zip',
    ])
  })

  it('SHA256SUMS 每行两个空格分隔，末尾换行', () => {
    expect(formatSums([['a.exe', 'abc'], ['b.zip', 'def']]))
      .toBe('abc  a.exe\ndef  b.zip\n')
  })

  it('sha256File 与已知值一致', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'lqdp-hash-'))
    dirs.push(dir)
    const file = path.join(dir, 'abc.txt')
    writeFileSync(file, 'abc')
    expect(sha256File(file))
      .toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  })
})
