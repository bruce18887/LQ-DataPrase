import {
  existsSync, mkdtempSync, readFileSync, rmSync,
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createFileLogger } from '../../../electron/log-file'

const dirs: string[] = []
function tmpDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'lqdp-log-'))
  dirs.push(dir)
  return dir
}

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true })
})

describe('Electron 主进程日志轮转', () => {
  it('超过上限时轮转并只保留 keep 份', () => {
    const dir = tmpDir()
    const log = createFileLogger({ logDir: dir, maxBytes: 32, keep: 2 })

    for (let i = 0; i < 10; i++) {
      log('INFO', [`line-${i}-` + 'x'.repeat(20)])
    }

    expect(existsSync(path.join(dir, 'main.log'))).toBe(true)
    expect(existsSync(path.join(dir, 'main.log.1'))).toBe(true)
    expect(existsSync(path.join(dir, 'main.log.2'))).toBe(true)
    expect(existsSync(path.join(dir, 'main.log.3'))).toBe(false)
    expect(readFileSync(path.join(dir, 'main.log'), 'utf-8')).toContain('line-9')
  })

  it('目录不存在时自己创建，日志永不抛错', () => {
    const dir = path.join(tmpDir(), 'nested', 'logs')
    const log = createFileLogger({ logDir: () => dir, maxBytes: 1024, keep: 1 })
    log('ERROR', [new Error('boom')])
    expect(readFileSync(path.join(dir, 'main.log'), 'utf-8')).toContain('boom')
  })
})
