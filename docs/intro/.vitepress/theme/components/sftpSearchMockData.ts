export type SearchMode = 'name' | 'content' | 'column'
export type SearchMatching = 'sub' | 'word' | 'fuzzy'
export type SearchDepth = 'self' | 'children' | 'all' | 'custom'
export type RunStatus = 'running' | 'done' | 'partial' | 'cancelled' | 'error'

export interface SearchSpec {
  roots: string[]
  mode: SearchMode
  term: string
  columnName: string
  namePattern: string
  depth: SearchDepth
  maxDepth: number
  prunes: string[]
  timeFrom: string
  timeTo: string
  dataOnly: boolean
  matching: SearchMatching
  caseSensitive: boolean
  onePerFolder: boolean
  workers: number
  timeout: number | null
  maxEntries: number | null
  maxCandidates: number | null
  maxMatches: number | null
  allowGrep: boolean
  stopAfterListing: boolean
  firstHit: boolean
  matchesPerFile: number | null
  columnRows: number
}

export interface Candidate {
  path: string
  name: string
  size: number
  mtime: number
}
export interface Match extends Candidate {
  line?: number
  snippet?: string
  hits?: { line: number; snippet: string }[]
  test_file?: string
  start_time?: string
  pts_modify_time?: string
  columns?: { column_name: string; values: string[] }[]
}
export type ResultRow = Candidate | Match

export interface MockRun {
  id: number
  spec: SearchSpec
  status: RunStatus
  stage: 'listing' | 'scanning' | 'done'
  done: number
  total: number | null
  candidates: Candidate[]
  candidateCount: number
  matches: Match[]
  matchCount: number
  engine: 'client' | 'grep' | null
  engineReason: string
  incomplete: boolean
  elapsed: number
}

interface CorpusItem extends Candidate {
  lines: string[]
  hidden?: boolean
  sum?: boolean
  log?: boolean
}

export const DEFAULT_SPEC: SearchSpec = {
  roots: ['/home/datalogs'], mode: 'content', term: 'ShadowReg2', columnName: '*BV*2*',
  namePattern: '', depth: 'all', maxDepth: 2, prunes: [], timeFrom: '', timeTo: '',
  dataOnly: true, matching: 'sub', caseSensitive: false, onePerFolder: false,
  workers: 4, timeout: null, maxEntries: null, maxCandidates: null, maxMatches: null,
  allowGrep: true, stopAfterListing: false, firstHit: true, matchesPerFile: null, columnRows: 10,
}

export const cloneSpec = (s: SearchSpec): SearchSpec => JSON.parse(JSON.stringify(s)) as SearchSpec

const stamp = (day: number, hour = 8) => new Date(2026, 10, day, hour, 30).getTime() / 1000
const lines = (values: string[], extra: string[] = []) => [
  'TestFile,StartTime,PtsModifyTime,BV12,BV24,ShadowReg2',
  `FT_RT1,2026-11-12T08:30:00,2026-11-12T09:00:00,${values.join(',')}`,
  ...extra,
]

/** 纯合成语料：同时覆盖 CSV、Sum、日志、隐藏文件、多列、有列无值和多次命中。 */
export const CORPUS: CorpusItem[] = [
  { path: '/home/datalogs/2026Q4/LOTC/FT_RT1_A.csv', name: 'FT_RT1_A.csv', size: 184320, mtime: stamp(12), lines: lines(['0.125', '0.126', 'ShadowReg2 pass', 'ShadowReg2 offset'], ['FastGrep service hit']) },
  { path: '/home/datalogs/2026Q4/LOTC/FT_RT1_B.csv', name: 'FT_RT1_B.csv', size: 176128, mtime: stamp(13), lines: lines(['0.121', '0.127', 'ShadowReg20 pass']) },
  { path: '/home/datalogs/2026Q4/LOTC/FT_RT2_A.csv', name: 'FT_RT2_A.csv', size: 192512, mtime: stamp(14), lines: lines(['0.130', '0.131', 'ShadowReg2 fail', 'retry ok', 'ShadowReg2 fail']) },
  { path: '/home/datalogs/2026Q4/LOTC/BP_RT2.csv', name: 'BP_RT2.csv', size: 163840, mtime: stamp(15), lines: lines(['0.140', '0.141', 'baseline ok']) },
  { path: '/home/datalogs/2026Q4/LOTC/Sum_FT_RT1.csv', name: 'Sum_FT_RT1.csv', size: 4096, mtime: stamp(12), sum: true, lines: lines(['', '', 'ShadowReg2 summary']) },
  { path: '/home/datalogs/2026Q4/LOTC/tester_01.log', name: 'tester_01.log', size: 8192, mtime: stamp(16), log: true, lines: ['start', 'ShadowReg2 log entry'] },
  { path: '/home/datalogs/2026Q4/LOTC/.hidden.csv', name: '.hidden.csv', size: 1024, mtime: stamp(12), hidden: true, lines: lines(['0.1', '0.2', 'ShadowReg2 hidden']) },
  { path: '/home/datalogs/2026Q4/LOTC/FT_RT3.csv', name: 'FT_RT3.csv', size: 151552, mtime: stamp(17), lines: ['TestFile,StartTime,PtsModifyTime,BV12,BV24,Other', 'FT_RT3,2026-11-17T08:30:00,2026-11-17T09:00:00,,,ok'] },
  { path: '/home/datalogs/2026Q4/LOTB/RT_101_FT.csv', name: 'RT_101_FT.csv', size: 204800, mtime: stamp(18), lines: lines(['0.201', '0.202', 'ShadowReg2 pass']) },
  { path: '/home/datalogs/2026Q4/LOTB/RT_102_FT.csv', name: 'RT_102_FT.csv', size: 209920, mtime: stamp(19), lines: lines(['0.205', '0.206', 'ShadowReg2 pass']) },
  { path: '/home/datalogs/archive/old.csv', name: 'old.csv', size: 131072, mtime: stamp(2), lines: lines(['0.3', '0.4', 'ShadowReg2 archived']) },
]

export function fnmatch(pattern: string, value: string, insensitive = false): boolean {
  const p = insensitive ? pattern.toLowerCase() : pattern
  const v = insensitive ? value.toLowerCase() : value
  let re = '^'
  let i = 0
  while (i < p.length) {
    const c = p[i]
    if (c === '*') re += '.*'
    else if (c === '?') re += '.'
    else if (c === '[') {
      const end = p.indexOf(']', i + 1)
      if (end > i + 1) {
        let cls = p.slice(i + 1, end)
        if (cls.startsWith('!')) cls = '^' + cls.slice(1)
        re += '[' + cls.replace(/\\/g, '\\\\') + ']'; i = end
      } else re += '\\['
    } else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&')
    i++
  }
  try { return new RegExp(re + '$').test(v) } catch { return false }
}

function contentMatches(text: string, spec: SearchSpec): boolean {
  const hay = spec.caseSensitive ? text : text.toLowerCase()
  const needle = spec.caseSensitive ? spec.term : spec.term.toLowerCase()
  if (!needle) return true
  if (spec.matching === 'sub') return hay.includes(needle)
  if (spec.matching === 'word') return new RegExp('(?:^|[^A-Za-z0-9_])' + needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:$|[^A-Za-z0-9_])', spec.caseSensitive ? '' : 'i').test(text)
  return new RegExp([...needle].map(c => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*'), spec.caseSensitive ? '' : 'i').test(text)
}

function inScope(item: CorpusItem, spec: SearchSpec): boolean {
  if (item.hidden) return false
  const root = spec.roots.find(r => item.path.startsWith(r.replace(/\/+$/, '') + '/'))
  if (!root) return false
  const dirs = item.path.split('/').slice(1, -1)
  const levels = dirs.length - root.split('/').filter(Boolean).length
  if (spec.depth === 'self' && levels > 0) return false
  if (spec.depth === 'children' && levels > 1) return false
  if (spec.depth === 'custom' && levels > spec.maxDepth) return false
  const relDirs = dirs.slice(root.split('/').filter(Boolean).length)
  if (relDirs.some(d => spec.prunes.some(p => fnmatch(p, d)))) return false
  if (spec.namePattern && !fnmatch(spec.namePattern, item.name)) return false
  if (spec.dataOnly && (!item.name.toLowerCase().endsWith('.csv') || item.sum || item.log)) return false
  const from = spec.timeFrom ? new Date(spec.timeFrom).getTime() / 1000 : -Infinity
  const to = spec.timeTo ? new Date(spec.timeTo).getTime() / 1000 : Infinity
  return item.mtime >= from && item.mtime <= to
}

function metadata(item: CorpusItem): Match {
  const cols = (item.lines[0] || '').split(',')
  const vals = (item.lines[1] || '').split(',')
  const get = (name: string) => vals[cols.indexOf(name)] ?? ''
  return { ...item, test_file: get('TestFile'), start_time: get('StartTime'), pts_modify_time: get('PtsModifyTime') }
}

export function scan(spec: SearchSpec): { candidates: Candidate[]; matches: Match[]; incomplete: boolean; engine: 'client' | 'grep'; reason: string } {
  const entryCap = spec.maxEntries ?? 200000
  const candidateCap = spec.maxCandidates ?? 5000
  const hitCap = spec.maxMatches ?? 2000
  const scoped = CORPUS.filter(item => inScope(item, spec))
  let incomplete = scoped.length > entryCap
  const candidates = scoped.slice(0, entryCap)
  incomplete ||= candidates.length > candidateCap
  const pool = candidates.slice(0, candidateCap)
  if (spec.stopAfterListing) return { candidates: pool, matches: [], incomplete, engine: 'client', reason: '仅列候选' }
  const found: Match[] = []
  for (const item of pool) {
    if (spec.mode === 'name') continue
    if (spec.mode === 'content') {
      const hits: { line: number; snippet: string }[] = []
      item.lines.slice(1).forEach((line, i) => { if (contentMatches(line, spec)) hits.push({ line: i + 2, snippet: line }) })
      const limited = hits.slice(0, spec.firstHit ? 1 : spec.matchesPerFile ?? 1)
      if (limited.length) found.push({ ...metadata(item), ...limited[0], hits })
    } else {
      const headers = (item.lines[0] || '').split(',').map(v => v.trim())
      const columns = headers.filter(h => fnmatch(spec.columnName, h)).map(name => ({
        column_name: name,
        values: item.lines.slice(1).map(line => line.split(',')[headers.indexOf(name)]?.trim() ?? '').filter(Boolean).slice(0, spec.columnRows),
      }))
      if (columns.length) found.push({ ...metadata(item), columns })
    }
  }
  let matches = spec.onePerFolder ? found.filter((row, i) => found.findIndex(x => x.path.split('/').slice(0, -1).join('/') === row.path.split('/').slice(0, -1).join('/')) === i) : found
  incomplete ||= matches.length > hitCap
  matches = matches.slice(0, hitCap)
  const grepReady = spec.mode === 'content' && spec.allowGrep && !/[^\x00-\x7F]/.test(spec.term)
    && spec.term === 'FastGrep' && !spec.timeFrom && !spec.timeTo && !spec.namePattern
  const engine = grepReady ? 'grep' : 'client'
  const reason = engine === 'grep' ? '服务端 grep 可用' : spec.mode === 'content' && spec.allowGrep
    ? (/[^\x00-\x7F]/.test(spec.term) ? '关键词含非 ASCII 字符，自动回落客户端扫描' : 'Channel closed.，自动回落客户端扫描')
    : spec.mode === 'content' ? '未允许服务端加速' : '目录列举引擎'
  return { candidates: engine === 'grep' ? [] : pool, matches, incomplete, engine, reason }
}

export function resultRows(run: MockRun): ResultRow[] {
  if (run.spec.mode === 'name' || run.spec.stopAfterListing || !run.matches.length) return run.candidates
  return run.matches
}

export function csvFor(rows: ResultRow[], mode: SearchMode): string {
  const quote = (v: unknown) => {
    const s = v == null ? '' : String(v)
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  const columns: Record<SearchMode, [string, string][]> = {
    name: [['name', '名称'], ['path', '完整路径'], ['size', '字节'], ['mtime', '修改时间(epoch秒)']],
    content: [['name', '名称'], ['path', '完整路径'], ['size', '字节'], ['mtime', '修改时间(epoch秒)'], ['line', '命中行'], ['snippet', '命中内容'], ['test_file', 'TestFile'], ['start_time', 'StartTime'], ['pts_modify_time', 'PtsModifyTime']],
    column: [['name', '名称'], ['path', '完整路径'], ['column_name', '列名'], ['values', '值'], ['test_file', 'TestFile'], ['start_time', 'StartTime']],
  }
  const value = (r: ResultRow, key: string) => {
    if (key === 'column_name' || key === 'values') {
      const cols = (r as Match).columns ?? []
      return key === 'column_name' ? cols.map(c => c.column_name).join(' | ')
        : cols.map(c => `${cols.length > 1 ? c.column_name + '=' : ''}${c.values.length ? c.values.join(' | ') : 'no data'}`).join('; ')
    }
    return (r as unknown as Record<string, unknown>)[key]
  }
  return '\uFEFF' + [columns[mode].map(([, label]) => quote(label)).join(','), ...rows.map(r => columns[mode].map(([key]) => quote(value(r, key))).join(','))].join('\r\n')
}
