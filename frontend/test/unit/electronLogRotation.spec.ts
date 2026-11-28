import {
  existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync,
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  createFileLogger, DEFAULT_KEEP, DEFAULT_MAX_BYTES,
} from '../../../electron/log-file'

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

  it('未超过上限时不轮转', () => {
    const dir = tmpDir()
    const log = createFileLogger({ logDir: dir, maxBytes: 1024, keep: 1 })

    log('INFO', ['short-line'])
    expect(existsSync(path.join(dir, 'main.log.1'))).toBe(false)

    // 第二次 append 时 main.log 已存在：若实现不看大小直接轮转，这里会滚出 .1。
    log('INFO', ['another-short-line'])
    expect(existsSync(path.join(dir, 'main.log.1'))).toBe(false)
    expect(readFileSync(path.join(dir, 'main.log'), 'utf-8')).toContain('another-short-line')
  })

  it('默认上限 5MB、保留 3 份轮转档', () => {
    expect(DEFAULT_MAX_BYTES).toBe(5 * 1024 * 1024)
    expect(DEFAULT_KEEP).toBe(3)
  })

  it('目录不存在时自己创建，Error 序列化带栈痕迹', () => {
    const dir = path.join(tmpDir(), 'nested', 'logs')
    const log = createFileLogger({ logDir: () => dir, maxBytes: 1024, keep: 1 })
    log('ERROR', [new Error('boom')])
    const text = readFileSync(path.join(dir, 'main.log'), 'utf-8')
    expect(text).toContain('boom')
    expect(text).toContain('\n    at ')
  })

  it('logDir 指向已存在文件时不抛错，也不写坏那个文件', () => {
    const notADir = path.join(tmpDir(), 'not-a-dir')
    writeFileSync(notADir, 'sentinel')
    const log = createFileLogger({ logDir: notADir, maxBytes: 1024, keep: 1 })

    expect(() => log('INFO', ['ignored'])).not.toThrow()
    expect(readFileSync(notADir, 'utf-8')).toBe('sentinel')
  })
})
