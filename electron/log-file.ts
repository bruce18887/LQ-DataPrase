import fs from 'node:fs'
import path from 'node:path'

export const DEFAULT_MAX_BYTES = 5 * 1024 * 1024
export const DEFAULT_KEEP = 3

export interface FileLoggerOptions {
  logDir: string | (() => string)
  maxBytes?: number
  keep?: number
}

function formatLogMessage(level: string, args: unknown[]): string {
  const message = args
    .map((a) => {
      if (a instanceof Error) {
        return `${a.message}\n${a.stack ?? ''}`
      }
      if (typeof a === 'object' && a !== null) {
        try {
          return JSON.stringify(a)
        } catch {
          return String(a)
        }
      }
      return String(a)
    })
    .join(' ')
  return `[${new Date().toISOString()}] [${level}] ${message}\n`
}

/**
 * 超过 maxBytes 时把 main.log 滚到 .1，旧档顺移，最旧的一份删除。
 * 判定发生在 append 之前，所以磁盘上界 ≈ maxBytes + 单条日志（本次写完才可能超标）。
 */
function rotate(file: string, maxBytes: number, keep: number): void {
  let size = 0
  try {
    size = fs.statSync(file).size
  } catch {
    return
  }
  if (size < maxBytes) return
  try {
    fs.rmSync(`${file}.${keep}`, { force: true })
  } catch {
    // 最旧档删不掉也不能影响写日志
  }
  for (let i = keep - 1; i >= 1; i--) {
    try {
      fs.renameSync(`${file}.${i}`, `${file}.${i + 1}`)
    } catch {
      // 源档不存在，或目标档被占用（杀软/编辑器打开 → EPERM/EBUSY）：
      // 跳过这一代顺移，下次轮转再试。
    }
  }
  try {
    fs.renameSync(file, `${file}.1`)
  } catch {
    // 目标被占用（同上）或源已不在：被占用则本轮不轮转，继续写原文件，下次 append 再试。
    // 不要在 catch 里 console.warn——warn 被 main.ts 包装回本 logger，会自我递归。
  }
}

export function createFileLogger({
  logDir,
  maxBytes = DEFAULT_MAX_BYTES,
  keep = DEFAULT_KEEP,
}: FileLoggerOptions): (level: string, args: unknown[]) => void {
  let file = ''
  const resolveDir = () => (typeof logDir === 'function' ? logDir() : logDir)

  return (level: string, args: unknown[]) => {
    try {
      if (!file) {
        const dir = resolveDir()
        fs.mkdirSync(dir, { recursive: true })
        file = path.join(dir, 'main.log')
      }
      rotate(file, maxBytes, keep)
      fs.appendFileSync(file, formatLogMessage(level, args))
    } catch {
      // Logging must never crash the app.
    }
  }
}
