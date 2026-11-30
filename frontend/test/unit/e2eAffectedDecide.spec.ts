/**
 * T2：e2e 快门禁的判定内核（`scripts/affected-rules.mjs`）。
 *
 * 为什么值得单独钉：这张表决定一次改动要不要开一轮 6–7 分钟的浏览器全量。
 * 2026-10-16 实测最近 25 个提交：**14 个（56%）被判成全量，且全部来自「未知路径 → 默认 GLOBAL」
 * 这条兜底**，其中 7 个是改 `.gitignore`、代理残留物、打包期图标工具、门禁自己的阈值文件——
 * 这些改动一行产品代码都没动，跑浏览器只是把没变的东西再测一遍。
 *
 * 所以本文件是**双向**的：
 * - 「假阳性必须降级」防的是白烧墙钟；
 * - 「真承重必须升级」防的是把兜底改松过头 —— 那会把漏测换成省时间，是净损失。
 *   默认方向必须是保守：未知路径仍然 GLOBAL。
 *
 * 2026-10-20 起还钉**编排内核**（`planStages` / `executePlan` / `gateVerdict`），
 * 2026-10-21 再补 `poolCmd` / `expandPoolFiles`：这类判据只能这样测——
 * 故障形状是「某一档根本没出现在日志里」或「门禁打印了 narrowed 命令、池自己却说跑了 75 个文件」，
 * 看退出码永远看不出来。
 *
 * 跑：npm run test:unit
 */
import { readFileSync, readdirSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import {
  GLOBAL,
  INTRO,
  MAX_MODULES_BEFORE_FULL,
  MODULES,
  P0_SPEC_FILES,
  RULES,
  backendLabels,
  decide,
  executePlan,
  expandPoolFiles,
  gateVerdict,
  matchRule,
  planStages,
  poolCmd,
} from '../../../scripts/affected-rules.mjs'

/**
 * 磁盘上「代码行里出现 @p0」的 spec 文件（相对 frontend/，已排序）。
 *
 * 只认代码行：整行注释里提一句 `@p0` 不算用例标签 —— 若把它算进来，这份文件会被塞进
 * `--project=P0` 而它没有 P0 用例，正好复现要修的那个空桶假红。
 */
function p0SpecFilesOnDisk(): string[] {
  const root = new URL('../../e2e/', import.meta.url)
  const found: string[] = []
  const walk = (dir: URL, base: string) => {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      const rel = base ? `${base}/${ent.name}` : ent.name
      if (ent.isDirectory()) walk(new URL(`${ent.name}/`, dir), rel)
      else if (ent.name.endsWith('.spec.ts')) {
        const code = readFileSync(new URL(ent.name, dir), 'utf8')
          .split('\n')
          .filter((l) => {
            const t = l.trim()
            return !(t.startsWith('//') || t.startsWith('*') || t.startsWith('/*'))
          })
          .join('\n')
        if (code.includes('@p0')) found.push(`e2e/${rel}`)
      }
    }
  }
  walk(root, '')
  return found.sort()
}

/** 判定结果的速记：既不升级全量、也没选中 e2e 模块（可能只落 vitest 或纯 note） */
function staysFast(files: string[]) {
  const d = decide(files)
  return { global: d.global, modules: [...d.modules].sort(), unit: d.unit, notes: d.notes, reasons: d.reasons }
}

describe('假阳性：不是被测对象的落盘物，不得升级全量', () => {
  it('.gitignore 在任意层级都只改忽略规则', () => {
    for (const f of ['.gitignore', 'frontend/.gitignore', 'electron/.gitignore']) {
      const r = staysFast([f])
      expect(r.global, `${f} 不该升级全量`).toBe(false)
      expect(r.modules).toEqual([])
      expect(r.notes.join(), `${f} 必须有可见提示`).toMatch(/gitignore/)
    }
  })

  it('部署/运维模板：产品运行时零依赖，不升级浏览器档', () => {
    const r = staysFast(['deploy/lqdp-prune-jobs.service', 'deploy/lqdp-prune-jobs.timer'])
    expect(r.global).toBe(false)
    expect(r.modules).toEqual([])
    expect(r.unit).toBe(false)
    expect(r.notes.join()).toMatch(/部署/)
  })

  it('代理与工具的落盘物、CI 配置各归各位', () => {
    const r = staysFast([
      '.lqdp_startup.lock',
      '.commandcode/settings.json',
      '.commandcode/taste/taste.md',
      '.superpowers/brainstorm/1050-1788356309/content/data-controls.html',
      '.workbuddy-ai/state.json',
      '.github/workflows/ci.yml',
    ])
    expect(r.global).toBe(false)
    expect(r.modules).toEqual([])
    expect(r.notes.join()).toMatch(/CI 配置由 CI 自己验/)
  })

  it('根级诊断截图不算资产；带目录前缀的真资产仍按原规则走', () => {
    expect(staysFast(['frontend/night-diag-fail.png']).global).toBe(false)
    expect(staysFast(['shot.png']).global).toBe(false)
    // 反向：带目录前缀的真资产不归这条放行，仍按未知路径 → GLOBAL
    expect(matchRule('frontend/public/favicon.svg')).toEqual([GLOBAL])
  })

  it('打包期图标工具：判据已在 iconLib.spec 里，不再开浏览器', () => {
    const r = staysFast(['scripts/icon-lib.cjs', 'scripts/icon-audit.cjs', 'scripts/icon-metrics.cjs'])
    expect(r.global).toBe(false)
    expect(r.unit).toBe(true)
    // 纯壳（生成 ico / 生成 png）连 vitest 都不需要，但必须出声
    const shell = staysFast(['scripts/gen-icon.ico.js', 'scripts/generate_icon.py'])
    expect(shell.global).toBe(false)
    expect(shell.notes.join()).toMatch(/打包期图标生成/)
  })

  it('门禁自己的阈值与分区判据：改它由 vitest 验收，不是由浏览器验收', () => {
    const r = staysFast([
      'frontend/e2e/helpers/nightly-gates.mjs',
      'frontend/e2e/helpers/nightly-gates.d.mts',
      'frontend/e2e/helpers/pool-core.mjs',
      'frontend/e2e/helpers/nightly-orchestration.mjs',
    ])
    expect(r.global).toBe(false)
    expect(r.unit).toBe(true)
    // 夜跑判级内核同理：跑整轮要 10+ 分钟，判级只需 vitest + 两个不写盘的复盘档
    expect(staysFast(['frontend/e2e/helpers/nightly-orchestration.mjs']).notes.join()).toMatch(/RESULT/)
    // pool-core 的端口抢占只有实跑才现形 ⇒ note 必须把这条喊出来，不能静默放行
    expect(staysFast(['frontend/e2e/helpers/pool-core.mjs']).notes.join()).toMatch(/dry-run/)
  })

  it('门禁编排器自身：产品没动时浏览器全量验不出它的对错，但必须自证 dry-run', () => {
    const r = staysFast([
      'scripts/e2e_affected.mjs',
      'scripts/e2e_pool.mjs',
      'scripts/e2e_nightly.mjs',
      'scripts/e2e_preview_supervised.mjs',
      'scripts/affected-rules.mjs',
    ])
    expect(r.global).toBe(false)
    expect(r.unit).toBe(true)
    // 判据层有单测、IO 壳只剩 dry-run —— note 必须同时说清这两件事
    expect(r.notes.join()).toMatch(/IO 壳无单测.*dry-run/)
  })

  it('600 行绊线内核走 unit 档，但这条放行不许顺带吞掉同目录里没人钉的脚本', () => {
    const r = staysFast(['scripts/line-limit.mjs'])
    expect(r.global).toBe(false)
    expect(r.unit).toBe(true)
    // note 必须点名钉住它的那条 spec，否则「放行了一条没人验的脚本」看不出来
    expect(r.notes.join()).toMatch(/lineLimit\.spec\.ts/)
    // 反向（承重方向）：同目录下一个新出现的、还没有单测的脚本仍按未知路径 → 全量。
    // 这条是整张表的安全边界（§3「未知路径一律全量，方向不许改」），不能因为我加了一条精确规则就松掉。
    expect(matchRule('scripts/brand-new-check.mjs')).toEqual([GLOBAL])
    // ⚠ 本表按**前缀**匹配（这条是探针跑出来的，不是推的）：`scripts/line-limit.mjs` 同样会吃掉
    // `…mjs.bak` 这类同前缀文件。与既有的 `scripts/icon-lib.cjs`、`scripts/e2e_` 两条同形，
    // 属本表既有语义，不在这里收紧 —— 但别把这条精确规则当成「只匹配那一个字节级路径」。
  })

  it('实测过的 25 提交里剩下的 6 个假阳性案例，逐个不再升级', () => {
    const cases = [
      ['.commandcode/settings.json', '.gitignore', '.lqdp_startup.lock', '.superpowers/brainstorm/a/b.html', 'frontend/.gitignore'],
      ['.gitignore', 'docs/tasks/lessons.md'],
      ['.github/workflows/ci.yml', 'docs/superpowers/specs/x.md'],
      ['frontend/test/unit/iconLib.spec.ts', 'scripts/icon-audit.cjs', 'scripts/icon-lib.cjs'],
      ['docs/tasks/todo.md', 'scripts/e2e_preview_supervised.mjs'],
      ['frontend/e2e/helpers/nightly-gates.d.mts', 'frontend/e2e/helpers/nightly-gates.mjs', 'frontend/test/unit/e2eNightlyGates.spec.ts'],
    ]
    for (const files of cases) expect(staysFast(files).global, files.join(',')).toBe(false)
  })
})

describe('T2 已钉住的纯 util：改它由 vitest 验收，不开浏览器', () => {
  // 与 .gitignore / 图标工具那族不同：这个文件**是**产品代码，只是判据全在
  // `test/unit/selectOptions.spec.ts`（毫秒级、不开浏览器），浏览器全量对它零判据价值。
  // 而 `frontend/src/utils/` 那条目录兜底会把它升级成 ~9min 全量池（2026-11-13 复审 I-3）。
  it('selectOptions 判出 unit 档：不升级全量、不进任何 e2e 模块', () => {
    expect(matchRule('frontend/src/utils/selectOptions.ts')).toEqual(['unit'])
    const r = staysFast(['frontend/src/utils/selectOptions.ts'])
    expect(r.global).toBe(false)
    expect(r.unit).toBe(true)
    expect(r.modules).toEqual([])
  })

  // 反向（承重方向）：这条放行是**精确到文件**的白名单，不是整目录。
  // 同目录里下一条还没有 T2 钉住的 util 必须仍是 GLOBAL —— §3「未知路径一律全量」
  // 那道安全边界不许因为本表多了一条精确规则就顺带松掉（对照 `format.ts` 那四条同形）。
  it('精确文件放行不外溢：同目录其它 util 仍升级全量', () => {
    for (const f of ['frontend/src/utils/brand-new.ts', 'frontend/src/utils/requestCache.ts']) {
      expect(matchRule(f), f).toEqual([GLOBAL])
      expect(staysFast([f]).global, f).toBe(true)
    }
    // 形状判据：utils 的**放行**条目（处置首元素为 `unit` 的那些）逐条必须精确到 .ts 文件。
    // 目录兜底 `frontend/src/utils/` 自己仍是 GLOBAL，两者并存才构成白名单语义 ——
    // 有人「顺手把放行收成整目录」时这条先红，而不是等某次改动把没被 T2 钉住的 util 静默降级。
    // ⚠ 判**首元素**而不是判整个数组：本表里合法写法还有 `['unit', 'none:理由']`（带 note 的
    // 放行，见 nightly-gates / pool-core / icon-audit 那几条），旧写法 `JSON.stringify(mods)
    // === '["unit"]'` 会**放过**「目录级 + note」这种形状 —— 正是本条要拦的那一种（复审 Minor）。
    // 行为探针（下面那句 .ts 结尾）仍兜得住误放行的目录条目。
    const utilsAllowed = RULES.filter(
      ([prefix, mods]) =>
        String(prefix).startsWith('frontend/src/utils/') &&
        Array.isArray(mods) &&
        mods[0] === 'unit',
    )
    expect(utilsAllowed.length, '放行条目应当是看得见的一串精确路径').toBeGreaterThanOrEqual(5)
    for (const [prefix] of utilsAllowed) expect(String(prefix)).toMatch(/\.ts$/)
  })
})

describe('真承重：兜底方向必须仍然是全量', () => {
  it('未被 T2 钉住的 e2e helper 一动等于全量（新 carve-out 没把它顺手放过）', () => {
    for (const f of ['frontend/e2e/helpers/auth.ts', 'frontend/e2e/helpers/colors.ts', 'frontend/e2e/fixtures/test-data.ts']) {
      expect(staysFast([f]).global, f).toBe(true)
    }
  })

  it('跑测试的配置与被测产品都算全局', () => {
    for (const f of ['frontend/playwright.config.ts', 'frontend/vite.config.ts', 'config/settings/base.py', 'manage.py', 'build.bat', 'frontend/src/stores/auth.ts']) {
      expect(staysFast([f]).global, f).toBe(true)
    }
  })

  it('migrations 与环境文件无条件全量（先于放行类目生效）', () => {
    expect(staysFast(['apps/sftp/migrations/0004_x.py']).global).toBe(true)
    expect(staysFast(['frontend/src/migrations/a.py']).global).toBe(true)
    expect(staysFast(['.env.prod']).global).toBe(true)
  })

  it('未知路径一律 GLOBAL —— 这条是整张表的安全边界，不许改成默认放行', () => {
    for (const f of ['random/foo.ts', 'worker/x.py', 'newdir/sub/y.vue']) {
      expect(staysFast([f]).global, f).toBe(true)
    }
  })

  // GATE-3 / 风险 G5：介绍书（docs/intro/，VitePress 工程）是**随版本交付的构建产物**
  // （vite.config.ts 的 introBooklet 把它拷进 dist/intro、config/urls.py 挂 /intro/），
  // 而 `matchRule` 里 `file.endsWith('.md')` 那句早退排在整张 RULES 表**之前**
  // ⇒ 章节 .md 一条规则都轮不到（连 `docs/` 那条都碰不上），改完介绍书零门禁。
  // 所以这条必须写在 `.md` 早退之前：放在 RULES 里等于再写一条死规则
  // （同一个故障形状 2026-10-16 在 `apps/<app>/tests*` 上已经栽过一次）。
  it('介绍书升级全量并带 intro 令牌；无关 .md 仍走早退（双向）', () => {
    expect(matchRule('docs/intro/guide/05-analysis.md')).toEqual([GLOBAL, INTRO])
    const d = decide(['docs/intro/guide/05-analysis.md'])
    expect(d.global).toBe(true)
    expect(d.intro).toBe(true)
    // `intro` 是 decide 自己认识的令牌：漏进模块集合就会拼出 `e2e:intro` 这种不存在的目录，
    // 池那边展开成空文件表 ⇒ 要么 POOL ABORTED 要么偷偷跑全量。
    expect([...d.modules]).toEqual([])
    // 非 .md 的介绍书资产（截图 / data.ts / Vue 组件）同样承重：早退只管 .md，RULES 又排在后面
    expect(decide(['docs/intro/public/assets/shot.png']).intro).toBe(true)
    expect(decide(['docs/intro/.vitepress/theme/data.ts']).intro).toBe(true)
    // 反向（不许把早退改成「docs/ 全量」）：普通文档改动仍由 .md 早退放行
    const doc = decide(['docs/tasks/lessons.md'])
    expect(doc.intro, 'intro 规则不得外溢到别的文档').toBe(false)
    expect(doc.global).toBe(false)
    // 前缀边界探针：`docs/intro-*.md` 不是介绍书目录
    expect(matchRule('docs/intro-readme.md')).toEqual([])
  })

  // GATE-3b / 风险 G5 的另一半：介绍书的**检查器自身**也在承重面上。
  // `scripts/intro/check.mjs` 判的就是 `docs/intro/` 那棵树，把里面任一判据放宽
  // （孤儿截图只查存在、feature ID 双向改成单向、红线清单删一项）只有拿真树跑一遍才现形；
  // 而它自己的 spec 用 mkdtemp 造一棵假树（`test/unit/introCheck.spec.ts`），替不了真树。
  // 形状与上面那条同：必须排在 `.md` 早退之前，否则 `scripts/intro/*.md` 又是一条死规则。
  it('介绍书检查器 scripts/intro/ 自身带 intro 令牌并排进 intro-check 档（双向）', () => {
    for (const f of ['scripts/intro/check.mjs', 'scripts/intro/README.md']) {
      expect(matchRule(f), f).toEqual([GLOBAL, INTRO])
      const d = decide([f])
      expect(d.intro, f).toBe(true)
      expect([...d.modules], `${f}：intro 不得掉进「其余即模块」那一路拼出 e2e:intro`).toEqual([])
      const stages = planStages({ decision: d, labels: backendLabels([f]) })
      expect(stages.map((s) => s.kind), f).toEqual(['lint', 'unit', 'intro', 'pool'])
    }
    // 反向：不外溢到 scripts/ 里其余脚本（它们各有自己的放行通路），也不吃前缀相似的文件名
    expect(decide(['scripts/icon-lib.cjs']).intro).toBe(false)
    expect(matchRule('scripts/intro-lib.cjs')).toEqual([GLOBAL])
  })

  it('模块数超过阈值即放弃选例（此前从没有测试压过这条分支）', () => {
    expect(MAX_MODULES_BEFORE_FULL).toBe(6)
    const within = ['admin', 'analysis', 'auth'].map((m) => `frontend/e2e/${m}/${m}.spec.ts`)
    expect(staysFast(within).global).toBe(false)
    const seven = ['admin', 'analysis', 'auth', 'batch', 'dashboard', 'data', 'settings']
      .map((m) => `frontend/e2e/${m}/${m}.spec.ts`)
    const r = staysFast(seven)
    expect(r.global).toBe(true)
    expect(r.reasons.join()).toMatch(/7 个模块 > 6 阈值/)
  })

  it('单模块改动走模块档，不升级', () => {
    const r = staysFast(['frontend/src/pages/sftp/SearchPage.vue', 'apps/sftp/views.py'])
    expect(r.global).toBe(false)
    expect(r.modules).toEqual(['sftp'])
  })
})

describe('后端标签与 e2e 选例正交', () => {
  it('apps/<app>/ 出标签，apps/*tests* 与 __init__ 不重复出', () => {
    expect(backendLabels(['apps/sftp/views/search.py', 'apps/sftp/tests_api.py'])).toEqual(['apps.sftp'])
    expect(backendLabels(['apps/__init__.py', 'apps/CLAUDE.md'])).toEqual([])
  })

  it('test/backend/ 出 test.backend，且不带任何 e2e 模块', () => {
    expect(backendLabels(['test/backend/test_sftp_pool.py'])).toEqual(['test.backend'])
    expect(staysFast(['test/backend/test_sftp_pool.py']).modules).toEqual([])
  })

  it('后端 app 的测试文件自身不牵动 e2e 选例', () => {
    const r = staysFast(['apps/analysis/tests_histogram.py'])
    expect(r.global).toBe(false)
    expect(r.modules).toEqual([])
  })

  // GATE-3 / 风险 G3：`config/`、`requirements/`、`manage.py`、`standalone.py` 这些路径
  // 在 RULES 里**早就**命中 GLOBAL（e2e 全量跑），但 backendLabels 一个标签都不给
  // ⇒ 计划里没有 backend 档，改了 settings / 依赖清单的那轮 Django 契约套件根本没跑。
  // 全量 e2e 顶多间接碰到 Django，替不了这一档跑的东西：`python manage.py test test.backend`
  // （例数取它自己末行打印的 `Ran N tests`，别在这里抄快照；T1 的 test.backend + apps/* 两层口径见 testing-gates §2）。
  it('config/settings 改动必须安排 backend 档', () => {
    const decision = decide(['config/settings/base.py'])
    const stages = planStages({ decision, labels: backendLabels(['config/settings/base.py']) })
    expect(stages.some((s) => s.kind === 'backend')).toBe(true)
  })

  it('后端入口 / 依赖清单 / 门禁侧 .py 都出 test.backend，且不外溢到同名非后端路径', () => {
    for (const f of [
      'config/settings/base.py',
      'manage.py',
      'standalone.py',
      'requirements/base.txt',
      'scripts/test_data_gc.py',
    ]) {
      expect(backendLabels([f]), f).toContain('test.backend')
    }
    // 反向：别把「永远跑后端」当成修法。文档、根外同名文件、scripts 下的非 .py 壳都不出标签。
    // ⚠ `scripts/generate_icon.py` 是唯一的例外代价（打包期工具，被 `scripts/.*\.py$` 顺带命中，
    // 宁多跑一档也不给门禁留洞，方向与 §3 兜底一致）。
    for (const f of ['docs/intro/guide/index.md', 'frontend/manage.py', 'scripts/icon-lib.cjs', 'worker/x.py']) {
      expect(backendLabels([f]), f).toEqual([])
    }
  })

  // GATE-3b / 风险 G3 的同一个洞还剩两个根文件：`pyproject.toml` 与 `.python-version`
  // 既不在 RULES 的全局清单也不在 BACKEND_PRECONDITION_RE 里 ⇒ 只改它们的提交判出 [lint, unit, pool]，
  // backend 档一行没有。而替它们说话的恰恰是 T1：`test.backend.test_version_single_source`
  // 拿它比对 `frontend/package.json`，`test.backend.test_python_floor_metadata` 拿它比已装 wheel 的
  // Requires-Python、并断言 `.python-version` 存在且 ≥ 声明值（CI 的 `python-version-file` 读的是后者）。
  // 复现：重放 `3fe96fae chore(release): 版本号更新至 0.9.0`（frontend/package*.json + pyproject.toml
  // + docs/intro/guide/11-versions.md）当时没有 backend 档 —— 与上面 config/settings 那条同形，只是换了路径。
  it('根级 pyproject.toml / .python-version 必须安排 backend 档（双向）', () => {
    for (const f of ['pyproject.toml', '.python-version']) {
      expect(backendLabels([f]), f).toContain('test.backend')
      const stages = planStages({ decision: decide([f]), labels: backendLabels([f]) })
      expect(stages.map((s) => s.kind), f).toEqual(['lint', 'unit', 'backend', 'pool'])
    }
    // 反向：这条是**根级限定**（与 `manage.py` 那条同形），子目录同名文件与同前缀的备份文件都不出标签。
    for (const f of ['frontend/pyproject.toml', 'docs/.python-version', 'pyproject.toml.bak', 'worker/x.py']) {
      expect(backendLabels([f]), f).toEqual([])
    }
  })
})

describe('编排内核：一档红不得吃掉后面的档', () => {
  /**
   * 假 runner：记下**实际被调用**的档名并返回预设退出码。
   * `seen` 是本文件唯一的承重项 —— 旧写法 `code ||= runPool('')` 的故障形状是
   * 「日志里根本没有 pool 那一档」，光看返回码永远测不出来。
   */
  function fakeRun(failsOn: string[] = []) {
    const seen: string[] = []
    const run = (s: { name: string }) => {
      seen.push(s.name)
      return failsOn.includes(s.name) ? 1 : 0
    }
    return { seen, run }
  }

  const plan = (files: string[], opts: { runBackend?: boolean; pytest?: boolean } = {}) =>
    planStages({ decision: decide(files), labels: backendLabels(files), pytest: true, ...opts })

  it('后端那档失败，T3 仍被排进计划并被执行（旧 ||= 短路的直接反证）', () => {
    const files = ['frontend/playwright.config.ts', 'apps/gage/gage_views.py']
    const stages = plan(files)
    expect(stages.map((s) => s.kind)).toEqual(['lint', 'unit', 'backend', 'pool'])
    const f = fakeRun(['backend'])
    const v = gateVerdict(executePlan(stages, f.run))
    expect(f.seen).toEqual(['lint:e2e', 'vitest', 'backend', 'e2e:全量'])
    expect(v).toEqual({ ok: false, failed: ['backend'], skipped: [] })
  })

  it('对照组：只改后端测试文件时计划里没有 pool 档（修法没把快档改成恒跑全量）', () => {
    const stages = plan(['test/backend/test_bin_grid_consistency.py'])
    expect(stages.map((s) => s.kind)).toEqual(['lint', 'unit', 'backend'])
    expect(gateVerdict(executePlan(stages, fakeRun().run)).ok).toBe(true)
  })

  it('兜底升级全量时只有一条 pool，不再叠 P0（同一批用例不得跑两遍）', () => {
    const pools = plan(['config/settings/base.py']).filter((s) => s.kind === 'pool')
    expect(pools).toHaveLength(1)
    expect(pools[0].name).toBe('e2e:全量')
    expect(pools[0].files).toBe('')
  })

  // GATE-3 / 风险 G5 的第二半：只把 docs/intro 升级成全量并不等于修好。
  // 浏览器全量验的是「这本书渲染得出来」，验不出 check.mjs 那八条源码闭环
  // （孤儿截图 / 失效 feature ID / 版本号硬编码 / 红线扫描）—— 那正是介绍书最容易漂的地方。
  it('docs/intro 改动必须安排 intro-check 档', () => {
    const decision = decide(['docs/intro/guide/05-analysis.md'])
    const stages = planStages({ decision })
    expect(stages.some((s) => s.kind === 'intro')).toBe(true)
  })

  // 一条新档要同时钉三件事，缺一条就正好是本批在修的假绿形状：
  // ① 它在计划里（排在池之前：便宜的档先出声，别让整轮池的红盖住秒级的文案漂移）
  // ② 它真的被 runner 调用过（IO 壳里漏了分支就会掉进「其余一律 runPool」的兜底 = 偷跑全量）
  // ③ 它的红进结论的 failed（不计红的档等于装饰）
  it('intro 档排在池之前、真的被执行、失败计进结论', () => {
    const stages = plan(['docs/intro/guide/05-analysis.md'])
    expect(stages.map((s) => s.kind)).toEqual(['lint', 'unit', 'intro', 'pool'])
    expect(stages.find((s) => s.kind === 'intro')?.name).toBe('intro-check')
    const f = fakeRun(['intro-check'])
    const v = gateVerdict(executePlan(stages, f.run))
    expect(f.seen).toEqual(['lint:e2e', 'vitest', 'intro-check', 'e2e:全量'])
    expect(v).toEqual({ ok: false, failed: ['intro-check'], skipped: [] })
  })

  it('对照组：没动介绍书时计划里没有 intro 档；同批动后端时两档各在其位、互不吃掉', () => {
    expect(plan(['apps/sftp/views/search.py']).map((s) => s.kind)).not.toContain('intro')
    const both = plan(['docs/intro/guide/05-analysis.md', 'test/backend/test_test_data_gc.py'])
    expect(both.map((s) => s.kind)).toEqual(['lint', 'unit', 'intro', 'backend', 'pool'])
    const f = fakeRun(['backend'])
    const v = gateVerdict(executePlan(both, f.run))
    expect(f.seen, '后端一红不得让 intro 档消失（旧 ||= 短路的那个形状）').toContain('intro-check')
    expect(v.failed).toEqual(['backend'])
  })

  it('附带 P0 只带真含 @p0 的文件：按模块目录塞会出「No tests found」的空桶判红', () => {
    // sftp 模块里一个 @p0 用例都没有 ⇒ 附带档应当是那 6 个文件本身，而不是 11 个模块目录
    const pools = plan(['frontend/src/pages/sftp/SearchPage.vue']).filter((s) => s.kind === 'pool')
    expect(pools.map((s) => s.name)).toEqual(['e2e:sftp', 'e2e:附带P0'])
    expect(pools[1].pw).toBe('--project=P0')
    expect((pools[1].files ?? '').split(' ')).toEqual(P0_SPEC_FILES)
    const dirs = pools.flatMap((s) => (s.files ?? '').split(' ').filter(Boolean))
    expect(new Set(dirs).size, dirs.join(',')).toBe(dirs.length)
  })

  it('改动模块自己带 @p0 时该文件只归模块档，P0 档不得重列；不在 MODULES 里的 smoke 仍要覆盖到', () => {
    // smoke 从来不是 MODULES 的成员 ⇒ 旧的「按模块目录塞」写法根本覆盖不到 e2e/smoke 的 P0 用例。
    // 改成按文件塞之后它必须在场，否则这份常量清单就退化成了 MODULES 的影子。
    expect(MODULES, 'smoke 不在模块目录清单里（本例的前提）').not.toContain('smoke')
    const pools = plan(['frontend/src/pages/dashboard/DashboardPage.vue']).filter((s) => s.kind === 'pool')
    expect(pools[0].files, '模块档按目录跑，含该目录的全部标签').toContain('e2e/dashboard')
    const p0 = (pools[1].files ?? '').split(' ')
    expect(p0).not.toContain('e2e/dashboard/dashboard.spec.ts')
    expect(p0).toContain('e2e/smoke/pages.spec.ts')
  })

  it('未覆盖部分里没有 @p0 用例 ⇒ 显式跳档；绝不把空 files 交给池（空=全量档，会白跑整轮）', () => {
    const stages = planStages({
      decision: decide(['frontend/src/pages/sftp/SearchPage.vue']),
      labels: [], pytest: true,
      p0Files: ['e2e/sftp/sftp.spec.ts'],
    })
    const p0 = stages.filter((s) => s.name === 'e2e:附带P0')
    expect(p0).toHaveLength(1)
    expect(p0[0].kind).toBe('skip')
    expect(p0[0].skipped).toContain('@p0')
    expect(p0[0].files, '跳档不能带 files，否则 executePlan 会把它当全量池启动').toBeUndefined()
  })

  it('扫描器自己先得当用：注释里的 @p0 不算，tag 数组与标题里的算', () => {
    expect(p0SpecFilesOnDisk().length, '磁盘扫描必须抓得到东西（否则这条判据在比一个空集合）')
      .toBeGreaterThan(0)
    const inComment = "// 这条原本按 @p0 跑\nconst a = 1\n"
    const inTag = "test.describe('x', { tag: ['@p0'] }, () => {})\n"
    expect(inComment.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n').includes('@p0'))
      .toBe(false)
    expect(inTag.includes('@p0')).toBe(true)
  })

  it('P0_SPEC_FILES 必须逐字等于磁盘上真带 @p0 的文件集合（改标签、新增 P0 用例时的哨兵）', () => {
    const disk = p0SpecFilesOnDisk()
    expect([...P0_SPEC_FILES].sort(), `常量与磁盘不符；磁盘上现在是 ${disk.join(', ')}`).toEqual(disk)
  })

  it('该跑的档跑不了 = 本轮没结论：无 pytest 判 FAIL（旧写法只 print 就退 0）', () => {
    const stages = plan(['test/backend/test_bin_grid_consistency.py'], { pytest: false })
    const f = fakeRun()
    const results = executePlan(stages, f.run)
    expect(f.seen).toEqual(['lint:e2e', 'vitest']) // 后端档没有可执行的命令，但不能记成通过
    expect(gateVerdict(results).ok).toBe(false)
    expect(gateVerdict(results).failed).toEqual(['backend'])
    expect(results.find((r) => r.name === 'backend')?.aborted).toMatch(/pytest/)
  })

  it('显式 --no-backend 可以退 0，但必须进结论表的「跳档」，不能与跑过且绿长成一样', () => {
    const stages = plan(['test/backend/test_bin_grid_consistency.py'], { runBackend: false })
    const f = fakeRun()
    expect(gateVerdict(executePlan(stages, f.run))).toEqual({
      ok: true,
      failed: [],
      skipped: ['backend(--no-backend)'],
    })
    expect(f.seen).toEqual(['lint:e2e', 'vitest'])
  })

  it('计划是改动集的纯函数：同一改动集重复求计划，结果逐字相同（退出码无处影响它）', () => {
    const files = ['apps/sftp/views/search.py', 'frontend/src/pages/sftp/SearchPage.vue']
    expect(JSON.stringify(plan(files))).toBe(JSON.stringify(plan(files)))
  })
})

describe('池的命令构造：打印与执行必须同源', () => {
  const POOL = 'node scripts/e2e_pool.mjs --slots=auto'

  it('模块档的文件表必须进**执行**命令（旧写法只拼进 printCmd ⇒ 模块档偷偷跑全量）', () => {
    const { cmd, printCmd } = poolCmd({ files: 'e2e/analysis' })
    expect(cmd).toBe(`${POOL} -- e2e/analysis`)
    expect(printCmd.startsWith(cmd), 'printCmd 只能是 cmd 加注解，不能多于 cmd').toBe(true)
    // 多目录档也一样整串带上（空格分隔不是分隔符）
    expect(poolCmd({ files: 'e2e/admin e2e/auth' }).cmd).toBe(`${POOL} -- e2e/admin e2e/auth`)
  })

  it('全量档不带 `--`：给池留一个空文件表会让后面的 Playwright 开关被当成文件名', () => {
    const { cmd } = poolCmd({ files: '' })
    expect(cmd).toBe(POOL)
    // 注意判 `' -- '`（带尾空格）：`--slots=auto` 里也含 `--`，判前缀会误红
    expect(cmd.includes(' -- ')).toBe(false)
  })

  it('Playwright 开关只走 printCmd 的注解（真值是 E2E_PW_ARGS 环境变量），不进命令行', () => {
    const { cmd, printCmd } = poolCmd({ files: 'e2e/sftp', pw: '--project=P0' })
    expect(cmd).toBe(`${POOL} -- e2e/sftp`)
    expect(cmd).not.toContain('--project=P0')
    expect(printCmd).toContain('--project=P0')
  })

  it('模块目录必须先摊成 spec 文件：给池目录时权重查不到，autoSlots 会退回 1 slot 串行', () => {
    const list = (d: string) => (d === 'e2e/analysis' ? ['e2e/analysis/a.spec.ts', 'e2e/analysis/b.spec.ts'] : [])
    expect(expandPoolFiles(['e2e/analysis'], list)).toEqual(['e2e/analysis/a.spec.ts', 'e2e/analysis/b.spec.ts'])
    // 已经是文件的原样通过，不重复展开
    expect(expandPoolFiles(['e2e/sftp/x.spec.ts'], list)).toEqual(['e2e/sftp/x.spec.ts'])
    // 读不到的目录与空串给空数组 —— 调用方据此拒绝执行，而不是留个空文件表去跑全量
    expect(expandPoolFiles(['e2e/nope', ''], list)).toEqual([])
  })

  it('展开出来的文件表整串进**执行**命令（两条判据接起来才闭环）', () => {
    const list = (d: string) => [`${d}/a.spec.ts`, `${d}/b.spec.ts`]
    const files = expandPoolFiles(['e2e/analysis', 'e2e/theme'], list).join(' ')
    expect(files.split(' ')).toHaveLength(4)
    expect(poolCmd({ files }).cmd).toBe(`${POOL} -- ${files}`)
  })
})

describe('判定表的形状', () => {
  it('GLOBAL 令牌只有 `GLOBAL` 一个字面量，防止拼出第二个哨兵', () => {
    expect(GLOBAL).toBe('GLOBAL')
    expect(matchRule('config/settings/production.py')).toEqual([GLOBAL])
  })
})
