#!/usr/bin/env node
/**
 * 发布产物 SHA-256 清单（REL-02）。
 *
 *   node scripts/hash-release-artifacts.mjs            # 读仓库 out/
 *   node scripts/hash-release-artifacts.mjs D:\dist    # 读指定目录
 *
 * 只认 electron-builder 的 artifactName：LQ-DataPrase-<version>-Setup.exe / -win.zip。
 * 输出 <outDir>/SHA256SUMS.txt，格式与 sha256sum 兼容（两个空格分隔）。
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ARTIFACT = /^LQ-DataPrase-.+-(Setup\.exe|win\.zip)$/

export function collectArtifactNames(names) {
  return names.filter((name) => ARTIFACT.test(name)).sort()
}

export function formatSums(entries) {
  return entries.map(([name, hash]) => `${hash}  ${name}`).join('\n') + '\n'
}

export function sha256File(file) {
  const digest = crypto.createHash('sha256')
  digest.update(fs.readFileSync(file))
  return digest.digest('hex')
}

const SELF = fileURLToPath(import.meta.url)
if (process.argv[1] && path.resolve(process.argv[1]) === SELF) {
  const root = path.resolve(path.dirname(SELF), '..')
  const outDir = process.argv[2] || path.join(root, 'out')
  const names = collectArtifactNames(fs.readdirSync(outDir))
  if (!names.length) {
    console.error(`[hash-release] 未找到安装包：${outDir}`)
    process.exit(1)
  }
  const entries = names.map((name) => [name, sha256File(path.join(outDir, name))])
  const text = formatSums(entries)
  fs.writeFileSync(path.join(outDir, 'SHA256SUMS.txt'), text, 'utf-8')
  console.log(text)
}
