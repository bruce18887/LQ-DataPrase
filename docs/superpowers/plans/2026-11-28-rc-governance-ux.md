# 批次 B：1.0 范围治理与 UX 收口（REL-01 / UX-01 / SEC-02）

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把“1.0 到底包含什么”固化成台账，统一版本号、介绍书与发布说明，修掉错误态与开发中入口，并写入 SFTP 目标安全边界；最后在干净树上创建 `v1.0.0-rc.1` tag。

**Architecture:** 先建立 `docs/reference/release-1.0-scope.md` 作为范围单一事实源，并用 T2 测试钉住“介绍书不得再有 dev 功能卡、每个指南章节都被台账覆盖”。随后升版本、改介绍书、修两处 UX，再写安全边界文档，最后统一跑介绍书门禁并打 tag。

**Tech Stack:** VitePress（`docs/intro`）、Vue 3 + TS、Vitest、Playwright、Django 版本守卫测试。

**Spec:** `docs/reference/release-readiness-1.0.md`（REL-01 §4.4、UX-01 §4.12、SEC-02 §4.13）

**上级计划:** `docs/superpowers/plans/2026-11-28-release-readiness-1.0.md`

**前置:** 批次 A 全部提交且四槽全量池 `gate.hard=[]`。

## 本批 Global Constraints

- 版本只改 `frontend/package.json` + `package-lock.json` + `pyproject.toml`；根 `package.json` 不动。
- 介绍书是版本交付物：改完必须 `npm run intro:build` + `node scripts/intro/check.mjs` 通过；除 `11-versions.md` 外不得硬编码当前版本号。
- 前端改动维护 dark + light；本批只改分析页错误态与顶栏结构，样式沿用既有 token。
- 本批不 push、不推 tag；tag 只建本地 annotated tag。
- 每完成一个 Task 立即提交；`git status --porcelain` 必须干净后才能打 tag。

---

## Task B1：建立 1.0 范围台账，并用 T2 钉住“无 dev 功能卡”

**Files:**
- Create: `docs/reference/release-1.0-scope.md`
- Create: `frontend/test/unit/releaseScope.spec.ts`

**Interfaces:**
- Consumes: `FEATURES` / `COVERAGE`（`docs/intro/.vitepress/theme/features`、`coverage.ts`）
- Produces: 一份按产品域列出路由 / API / 测试 / 状态的 1.0 台账；T2 判据：
  - `FEATURES` 中不存在 `dev === true`；
  - `COVERAGE` 的每个指南章节路径都出现在台账正文里。

- [ ] **Step 1：写台账**

Create `docs/reference/release-1.0-scope.md`:

```markdown
# LQ-DataPrase 1.0 发布范围台账

- 目标版本：`1.0.0-rc.1`
- RC tag：`v1.0.0-rc.1`；**tag 指向的提交即 RC SHA**，用 `git rev-parse v1.0.0-rc.1^{commit}` 读取，不在本文复述（避免自引用漂移）
- 依据：`docs/reference/release-readiness-1.0.md`
- 决策：2026-11-28 负责人确认“已实现但原标注开发中的能力全部纳入 1.0”；批次 Excel 实现真实导出；普通用户允许连接任意 SFTP 主机（见 `docs/reference/security-boundary-1.0.md`）。

## 1. 产品域清单

| 域 | 前端路由 | 后端 API 前缀 | 主要测试 | 1.0 状态 |
|---|---|---|---|---|
| 登录 / 连接 | `/login`、`/connect` | `/api/v1/auth/` | `apps/accounts/tests*`、`frontend/e2e/auth/` | 纳入 |
| 仪表板 | `/dashboard` | `/api/v1/dashboard/`、`/batch-report/` | `apps/dashboard/tests*`、`apps/batch_report/tests*`、`frontend/e2e/dashboard/`、`frontend/e2e/batch/` | 纳入（含批次 Excel 真实导出） |
| 数据管理 | `/data` | `/api/v1/files/`、`/batch-dirs/`、`/combinations/` | `apps/datafiles/tests*`、`frontend/e2e/data/` | 纳入（7 个页签） |
| 分析 | `/analysis` | `/api/v1/analysis/`、`/statistics/` | `apps/analysis/tests*`、`test/backend/test_duplicate_coordinates.py`、`frontend/e2e/analysis/` | 纳入（4 个 tab，CP 重测统一 die 口径） |
| SFTP | `/sftp`、`/sftp/search` | `/api/v1/sftp/` | `apps/sftp/tests*`、`test/backend/test_sftp_*`、`frontend/e2e/sftp/` | 纳入（目录下载路径围栏） |
| 权重 | `/weight` | `/api/v1/weight/` | `apps/weight/tests*`、`frontend/e2e/weight/` | 纳入 |
| 设置 | `/settings` | `/api/v1/user-settings/`、`/system/` | `apps/accounts/tests*`、`apps/common/tests*`、`frontend/e2e/settings/` | 纳入 |
| 管理 | `/admin/*` | `/api/v1/auth/users/`、`/admin/files/`、`/audit/` | `apps/accounts/tests*`、`frontend/e2e/admin/` | 纳入 |
| 后台作业 / 导出 | 无独立路由（页面内 chip/dialog） | `/api/v1/jobs/` | `apps/jobs/tests*`、`frontend/e2e/exports/` | 纳入（队列上限与超时语义见运维批次） |
| 产品介绍书 | `/intro/` | Django intro 挂载 | `scripts/intro/check.mjs`、`frontend/e2e/theme/intro-*.spec.ts` | 纳入 |

## 2. 介绍书章节覆盖

以下章节路径必须与 `docs/intro/.vitepress/theme/coverage.ts` 的 `COVERAGE` 键一致：

- `guide/01-overview`
- `guide/02-quickstart`
- `guide/03-dashboard`
- `guide/04-data`
- `guide/05-analysis`
- `guide/06-sftp`
- `guide/07-weight`
- `guide/08-settings`
- `guide/09-admin`

## 3. 明确纳入的“原开发中”能力

- 文件软隐藏与隐藏状态筛选
- 组合管理（普通 / 批次、存量归组、系统标签、未关联补挂）
- CP 同坐标重测去重（晶圆 / 散点 / 矩阵 / 仪表板统一 die 口径）
- 登录“记住我 30 天”与用户名记忆
- 查看数据三行表头（Valid N · Fail N，Fail 取 `total_fail_count`）
- 分析排除规则、SITE 仅此项 Fail、Only Fail 双口径
- 晶圆图增强（文件信息条、缩放 Bin 标注、悬停首末 Fail、多片 Summary Excel）
- 批次良率 Excel 真实导出
- 版本铃铛更新速览、管理员跨用户只读文件页、审计统计带

## 4. 1.0 明确不做

- 普通用户 SFTP 目标 allowlist / DNS 重绑定防护（安全姿态为允许任意主机，见安全边界文档）
- 代码签名与自动更新（内网手动分发，产物提供 SHA-256）
- 手机 / 平板形态（最小视口见介绍书 FAQ）
- gunicorn/多进程服务器方案（1.0 采用单进程 systemd + nginx TLS）

## 5. 已知限制

- Linux 服务器单进程；过载时靠准入信号量返回 503，不横向扩容。
- SFTP 取回文件不自动回收；磁盘水位与保留期按运维手册执行。
- 作业超时只停止等待，不保证取消已在运行的 worker（语义见批次 C）。
```

- [ ] **Step 2：写 T2 判据**

Create `frontend/test/unit/releaseScope.spec.ts`:

```ts
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { FEATURES } from '../../../docs/intro/.vitepress/theme/features'
import { COVERAGE } from '../../../docs/intro/.vitepress/theme/coverage'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const SCOPE = path.resolve(HERE, '../../../docs/reference/release-1.0-scope.md')

describe('1.0 范围台账', () => {
  const text = readFileSync(SCOPE, 'utf-8')

  it('介绍书不再有 dev 功能卡（原开发中能力全部纳入 1.0）', () => {
    const devIds = Object.values(FEATURES).flat()
      .filter((f) => f.dev === true)
      .map((f) => f.id)
    expect(devIds, `还有 dev 功能卡：${devIds.join(', ')}`).toEqual([])
  })

  it('COVERAGE 的每个指南章节都被台账覆盖', () => {
    const missing = Object.keys(COVERAGE).filter((p) => !text.includes(p))
    expect(missing, `台账漏了章节：${missing.join(', ')}`).toEqual([])
  })
})
```

- [ ] **Step 3：跑测试确认当前失败**

Run:
```bash
cd frontend && npx vitest run test/unit/releaseScope.spec.ts
```
Expected: 第一类 FAIL（`dashboard.batch.excel.dev` 仍是 `dev: true`）；章节覆盖应已 PASS。

- [ ] **Step 4：先不提交红灯**

B1 的台账与判据留在工作树，等 B2 把 `dashboard.batch.excel.dev` 转绿后一起提交。
不要单独提交一个红测试（本地不 push，但保持历史可 bisect）。

Task B2 会把红灯转绿；批次出口必须在绿灯状态。

---

## Task B2：升版本到 1.0.0-rc.1 并统一发布状态

**Files:**
- Modify: `frontend/package.json`、`frontend/package-lock.json`、`pyproject.toml`
- Modify: `docs/intro/.vitepress/theme/features/dashboard.ts`
- Modify: `docs/intro/guide/11-versions.md`、`docs/intro/guide/03-dashboard.md`
- Modify: `frontend/src/components/layout/ReleaseNotesPopover.vue`
- Test: `test/backend/test_version_single_source.py`（既有，不改判据）

**Interfaces:**
- Produces: 三处版本源一致为 `1.0.0-rc.1`；介绍书摘要/时间线与功能卡同口径；更新铃铛展示 1.0 内容。

- [ ] **Step 1：升三处版本**

Run:
```bash
cd frontend && npm version 1.0.0-rc.1 --no-git-tag-version
cd .. && grep -n '"version"' frontend/package.json frontend/package-lock.json | head -5
```
Expected: `package.json` 与 `package-lock.json` 顶部两处均为 `1.0.0-rc.1`。

把 `pyproject.toml` 第 18 行改为：

```toml
version = "1.0.0-rc.1"
```

Run:
```bash
python manage.py test test.backend.test_version_single_source --verbosity=1
```
Expected: `Ran 2 / OK`。

- [ ] **Step 2：更新批次 Excel 功能卡为已发布**

`docs/intro/.vitepress/theme/features/dashboard.ts` 第 177 行整行替换为：

```ts
  { id: 'dashboard.batch.excel', t: '导出 Excel', d: '按批次内真实文件逐个生成阶段良率 xlsx；请求体使用文件 ID，下载文件名与批次范围由后端模板渲染，失败时显示后端原因。', how: '加载批次报表后点「导出 Excel」，等待浏览器下载；大批次受系统设置里的「导出超时」约束。', since: '1.0.0-rc.1' },
```

- [ ] **Step 3：重写版本历程章**

`docs/intro/guide/11-versions.md` 整体替换为：

```markdown
<DocHeader
  kicker="附录 / 11"
  title="版本历程"
  summary="从项目启动到 1.0.0-rc.1，记录每个里程碑的产品能力；当前网页端能力已全部并入本册。"
  :meta="['当前 1.0.0-rc.1', 'RC 收口', '无开发中入口']"
  accent="#7c3aed"
/>

<ChapterNav :items="[
  { label: '版本时间线', id: '版本时间线' },
  { label: '1.0 RC 更新详解', id: 'RC-更新详解' },
]" />

当前版本为网页端 `1.0.0-rc.1`（与顶栏徽标同源）。以下里程碑摘自仓库提交记录；NEW 表示“相对旧版介绍书补齐的当前网页端能力”，不是新版本号。

## 版本时间线 {#版本时间线}

| 日期 | 版本 | 里程碑 |
| --- | --- | --- |
| 2026-05-31 | 启动 | 首次提交：ATE 量产数据分析平台骨架（Django + Vue + Electron 三层装配） |
| 2026-08-10 | v0.4.0 | 新增 ZIP 批量上传等功能 |
| 2026-08-14 | v0.5.0 | 多批修复与体验优化 |
| 2026-08-25 | v0.6.0 | 存储布局 v2 全量迁移、文件相关性分析落地 |
| 2026-09-17 | v0.7.0 | Excel 加载项（VBA）：数据解析与标记，把分布表送进工程师的 Excel |
| 2026-10-16 | v0.8.0 | 架构评审 P0 落地：健康探针、优雅关闭、登录限流、依赖锁定；测试分层与门禁体系成型 |
| 2026-11-23 | v0.9.0 | 3D Site 对比柱阵、直方图框选子集面板、测试项归类批量导出与 PPT 进度、作业排队/超时与过载准入、KDE 内存降级提示、管理员跨用户只读文件页；下拉虚拟化，介绍书迁 VitePress |
| 2026-11-28 | **1.0.0-rc.1 · 当前** | RC 收口：文件软隐藏、组合管理、分析排除规则与 Only Fail 双口径、CP 坐标去重统一 die 口径、晶圆图增强、记住我、版本铃铛、审计统计、批次良率 Excel 真实导出 |

## 1.0 RC 更新详解 {#RC-更新详解}

1.0 是桌面端局域网发布候选版：在 v0.9.0 的功能闭环上完成发布治理与正确性收口。

- **数据组织：** 文件软隐藏；组合管理支持普通组合 / 批次组合、主从工作区、存量归组、系统标签与未关联批次补挂。
- **分析口径：** 排除规则、SITE「仅此项 Fail」、Only Fail 双口径；CP 同坐标重测在晶圆、散点、矩阵与仪表板统一取最新一次。
- **晶圆与相关性：** 晶圆图补齐文件信息条、缩放 Bin 标注、悬停首末 Fail、多片 Summary Excel。
- **导出：** 测试项归类批量导出、PPT 逐参数进度；批次良率 HTML 与 Excel 均交付真实文件。
- **账号与通知：** 登录支持「记住我（30 天内免登录）」与欢迎通知；顶栏铃铛提供版本更新速览；审计补齐近 7 天统计带与快捷区间。
- **安全与稳定：** SFTP 目录下载增加本地路径围栏；作业队列增加全局/单用户上限；测试池退化阈值接入退出码。

<div class="intro-note">介绍书编制日期 <b>2026-11-28</b>；维护触发与流程见仓库 CLAUDE.md「产品介绍书定期维护」条与设计规格。</div>
```

- [ ] **Step 4：同步仪表板章节与更新铃铛**

`docs/intro/guide/03-dashboard.md` 第 53 行的句子替换为：

```markdown
6. **导出前确认范围。** HTML 只传批次名，由后端重新生成整批静态报告，不受页面阶段筛选或 Bin 单阶段选择影响；批次 Excel 使用当前批次的真实文件 ID 逐个生成阶段良率，文件名与批次范围由后端模板渲染。
```

`frontend/src/components/layout/ReleaseNotesPopover.vue`：

```ts
const updates = [
  '文件软隐藏与组合管理',
  '分析排除规则与 Only Fail 双口径',
  'CP 重试坐标去重统一 die 口径',
  '晶圆图信息条与悬停首末 Fail',
  '批次良率 Excel 真实导出',
  '作业队列上限与池门禁收紧',
]
```

并把 `<p>2026-11-23 发布</p>` 改为 `<p>2026-11-28 发布</p>`。

- [ ] **Step 5：跑版本守卫与介绍书门禁**

Run:
```bash
cd frontend && npx vitest run test/unit/releaseScope.spec.ts test/unit/introCoverage.spec.ts test/unit/introCheck.spec.ts
npm run intro:build
cd .. && node scripts/intro/check.mjs
python manage.py test test.backend.test_version_single_source --verbosity=1
```
Expected: vitest 全绿；`INTRO-CHECK PASS · 版本 v1.0.0-rc.1 同源`；版本守卫 `OK`。

- [ ] **Step 6：提交**

```bash
git add docs/reference/release-1.0-scope.md frontend/test/unit/releaseScope.spec.ts frontend/package.json frontend/package-lock.json pyproject.toml docs/intro/.vitepress/theme/features/dashboard.ts docs/intro/guide/11-versions.md docs/intro/guide/03-dashboard.md frontend/src/components/layout/ReleaseNotesPopover.vue
git commit -m "chore(release): bump to 1.0.0-rc.1 and align release notes"
```

---

## Task B3：UX-01——分析页文件列表错误态与重试

**Files:**
- Modify: `frontend/src/pages/analysis/AnalysisPage.vue`
- Test: `frontend/e2e/analysis/analysis-files-error.spec.ts`（新建）

**Interfaces:**
- Produces: `data-testid="analysis-files-error"`（错误横幅）、`data-testid="analysis-files-retry"`（重试按钮）
- Consumes: `formatError(err, fallback)`（`frontend/src/utils/error.ts`）

- [ ] **Step 1：改页面**

`AnalysisPage.vue` 模板开头改为：

```vue
<template>
  <div>
    <el-alert
      v-if="filesError"
      data-testid="analysis-files-error"
      type="error"
      :closable="false"
      show-icon
      :title="filesError"
    >
      <el-button data-testid="analysis-files-retry" size="small" @click="loadFiles">重试</el-button>
    </el-alert>

    <el-empty v-else-if="files.length === 0" description="请先在数据管理页面上传数据文件" />
```

（保留其后的 `<el-tabs v-else ...>` 与全部内容不变。）

脚本部分：

```ts
import { ref, onActivated, watch } from 'vue'
import { datafilesApi } from '../../api/datafiles'
import { formatError } from '../../utils/error'
import { useAnalysisStore } from '../../stores/analysis'
```

在 `const files = ref<any[]>([])` 后加：

```ts
const filesError = ref('')
```

把 `loadFiles` 改为：

```ts
async function loadFiles() {
  try {
    // 下拉只需要标量列：走轻量 options 端点（不算 stage/data_date、不 join owner），
    // 避免 page_size=9999 的全量列表序列化开销。include_error 保持旧下拉的可见范围。
    const { data } = await datafilesApi.getOptions({ include_error: 1 })
    files.value = Array.isArray(data) ? data : data.results || []
    filesError.value = ''
  } catch (e) {
    // 全局拦截器会弹一次 toast；这里保留页面内错误态与重试入口，
    // 让用户能区分「没有数据」和「请求失败」。
    filesError.value = formatError(e, '文件列表加载失败，请重试')
  }
}
```

- [ ] **Step 2：写 T3 用例**

Create `frontend/e2e/analysis/analysis-files-error.spec.ts`:

```ts
import { test, expect } from '@playwright/test'
import { gotoApp } from '../helpers/nav'

test.describe('分析页文件列表错误态', { tag: ['@p1', '@analysis'] }, () => {
  test('@p1 请求失败显示错误与重试，重试成功后错误态消失', async ({ page }) => {
    let fail = true
    await page.route('**/api/v1/files/options/**', (route) => {
      if (!fail) return route.continue()
      return route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({
          code: 'internal_error',
          message: '服务器内部错误',
        }),
      })
    })

    await gotoApp(page, '/analysis')

    const alert = page.getByTestId('analysis-files-error')
    await expect(alert).toBeVisible()
    await expect(alert).toContainText('服务器内部错误')

    fail = false
    await page.getByTestId('analysis-files-retry').click()
    await expect(alert).toHaveCount(0)
  })
})
```

- [ ] **Step 3：跑定向浏览器用例**

先确认端口空闲：
```bash
netstat -ano | grep LISTENING | grep -E ':(21051|22051)\b' || true
```
Run:
```bash
cd frontend && E2E_PORT=21051 E2E_FRONTEND_PORT=22051 E2E_SKIP_BUILD=1 npx playwright test e2e/analysis/analysis-files-error.spec.ts --project=P1 --workers=1
```
Expected: `2 passed`（含 auth.setup）或本用例通过；无 console 未捕获错误。

- [ ] **Step 4：提交**

```bash
git add frontend/src/pages/analysis/AnalysisPage.vue frontend/e2e/analysis/analysis-files-error.spec.ts
git commit -m "fix(analysis): show a retryable error when the file list request fails"
```

---

## Task B4：UX-01——移除顶栏禁用搜索入口

**Files:**
- Modify: `frontend/src/components/layout/Topbar.vue`
- Test: `frontend/test/unit/roleLabelHygiene.spec.ts`（反向探针换变量）
- Test: `frontend/test/unit/elementPlusUsage.spec.ts`（既有，跑回归）

**Interfaces:**
- Produces: 顶栏不再渲染 `.search-box` 与 `el-input`；`roleLabelHygiene` 的反向探针改用仍存在的 `dropdownVisible`。

- [ ] **Step 1：删模板块**

删除 `Topbar.vue` 模板中：

```vue
      <!-- 搜索框（开发中） -->
      <div class="search-box">
        <el-input
          v-model="searchQuery"
          placeholder="搜索（开发中）"
          :prefix-icon="Search"
          size="small"
          disabled
          autocomplete="off"
          aria-label="搜索功能（开发中）"
        />
      </div>
```

- [ ] **Step 2：删 import 与状态**

把：

```ts
import { Search, User, ArrowDown, Setting, SwitchButton, Reading } from '@element-plus/icons-vue'
```

改为：

```ts
import { User, ArrowDown, Setting, SwitchButton, Reading } from '@element-plus/icons-vue'
```

删除：

```ts
const searchQuery = ref('')
```

- [ ] **Step 3：修反向探针**

`frontend/test/unit/roleLabelHygiene.spec.ts` 第 113 行：

```ts
    const renamed = topbar.replace(/\bsearchQuery\b/g, 'keywordBox')
```

改为：

```ts
    const renamed = topbar.replace(/\bdropdownVisible\b/g, 'menuVisible')
```

- [ ] **Step 4：跑 T2 回归 + 构建**

Run:
```bash
cd frontend && npx vitest run test/unit/roleLabelHygiene.spec.ts test/unit/elementPlusUsage.spec.ts test/unit/roleLabelHygiene.spec.ts
npm run build
```
Expected: vitest 全绿；`npm run build` 通过（`vue-tsc -b` 无 TS2339/TS2304）。

- [ ] **Step 5：提交**

```bash
git add frontend/src/components/layout/Topbar.vue frontend/test/unit/roleLabelHygiene.spec.ts
git commit -m "refactor(layout): remove the disabled search placeholder from the topbar"
```

---

## Task B5：UX-01——Only Fail 文案、最小视口与顶栏说明收口

**Files:**
- Modify: `docs/intro/.vitepress/theme/features/data.ts`
- Modify: `docs/intro/guide/04-data.md`
- Modify: `docs/intro/guide/01-overview.md`

**Interfaces:**
- 文案口径：查看数据三行表头第三行是 `Valid N · Fail N`，`Fail` 取 `total_fail_count`（含同时多项失败）；仪表板 12 列的 `Total Fail` / `Only Fail` 不变。

- [ ] **Step 1：改功能卡**

`docs/intro/.vitepress/theme/features/data.ts` 第 50 行：

```ts
  { id: 'data.view.headers', t: '三行表头与 Valid / Fail', d: '工具栏可开启表头统计；开启后每列显示参数名、单位与规格范围、Valid N · Fail N 三行内容，计数按整个文件固定。', how: '在查看数据工具栏打开「表头统计」；关闭后回到紧凑表头。', since: '0.9.0' },
```

第 57 行：

```ts
  { id: 'data.view.dev.three-row-header', t: '表头统计开关', d: '「表头统计」控制三行表头的显示；Valid 为该列有效读数，Fail 为该测试项失败的芯片数（含同时多项失败）。', how: '需要首屏排查无效值和失败分布时开启；它只改变表头，不改变表格数据。', since: '0.9.0' },
```

- [ ] **Step 2：改指南**

`docs/intro/guide/04-data.md` 第 80 行：

```markdown
4. 在工具栏开启「表头统计」，每列显示参数名、单位与规格范围、`Valid N · Fail N` 三行内容；关闭后回到紧凑表头。
```

第 86 行：

```markdown
- **表头计数：** Valid N 是到达该测试项且读数有限的芯片数；Fail N 是该测试项失败的芯片数（含同时多项失败）。两者都按整个文件固定计算，不随表格 Pass/Fail、Site 或列筛选变化。
```

- [ ] **Step 3：改产品概览的顶栏说明与最小视口**

`docs/intro/guide/01-overview.md` 第 38 行改为：

```markdown
4. 点右侧账号打开「个人资料 / 设置 / 退出登录」。
```

在「全局顶栏」的「边界与状态」列表末尾追加：

```markdown
- 1.0 是桌面端发布候选：应用最小支持视口为 1280×720；低于该宽度不承诺完整布局，手机 / 平板形态不在 1.0 支持范围。介绍书文档站自身的 420px 响应式只服务于文档阅读，不代表应用支持手机。
```

- [ ] **Step 4：跑介绍书门禁**

Run:
```bash
cd frontend && npx vitest run test/unit/introCoverage.spec.ts test/unit/releaseScope.spec.ts
npm run intro:build
cd .. && node scripts/intro/check.mjs
```
Expected: 全绿；`INTRO-CHECK PASS`。

- [ ] **Step 5：提交**

```bash
git add docs/intro/.vitepress/theme/features/data.ts docs/intro/guide/04-data.md docs/intro/guide/01-overview.md
git commit -m "docs(intro): align view header counts and state the 1.0 viewport"
```

---

## Task B6：SEC-02——写入 1.0 安全边界

**Files:**
- Create: `docs/reference/security-boundary-1.0.md`
- Modify: `docs/reference/release-1.0-scope.md`（在“已知限制”引用本文）

**Interfaces:**
- 结论：普通用户允许连接任意 SFTP host/port；这是明确接受的安全姿态，不是编码缺陷。

- [ ] **Step 1：写安全边界文档**

Create `docs/reference/security-boundary-1.0.md`:

```markdown
# LQ-DataPrase 1.0 安全边界

- 适用版本：`1.0.0-rc.1` 及后续 1.0.x
- 决策日期：2026-11-28
- 依据：`docs/reference/release-readiness-1.0.md` SEC-01 / SEC-02

## 1. SFTP 目标边界（明确接受）

**普通用户可以通过应用连接任意 host/port 的 SFTP 服务器。** 这是 1.0 有意接受的产品姿态：

- 适用场景：工程师需要在不同产线/实验室 SFTP 之间切换，管理员维护目标清单不现实。
- 既有保护：连接前做 TOFU 主机密钥校验；已记录公钥不匹配时拒绝认证，凭据不外泄。
- 残余风险：登录用户可把服务器当作跳板探测内网可达的 SFTP/SSH 服务。
- 运维缓解：服务器出站访问由网络 ACL/防火墙限制到业务需要的网段；SFTP 连接与失败在服务端日志留痕，由管理员定期审计。
- 若未来收紧：再引入管理员 allowlist、DNS 解析后地址校验与重绑定/重定向测试；届时必须同时更新本文与 `release-1.0-scope.md`。

## 2. 本地落盘边界

- SFTP 目录下载的每个远端条目都经过 `is_safe_rel_name` 与 `safe_local_file_path` 两道围栏：拒绝 `..`、绝对路径、盘符、正/反斜杠与 NUL；最终 `realpath` 必须位于本次批次目录内。
- 远端目录递归深度上限 32；超限停止并留 warning，不静默无限递归。

## 3. 认证与传输

- 登录使用 JWT（access 30 分钟、refresh 轮换并黑名单旧 token）；登录限流由 `LQDP_LOGIN_THROTTLE_RATE` 控制。
- 服务器形态使用 `DJANGO_ALLOWED_HOSTS` 具体主机名；禁止 `*`（除非显式 `LQDP_ALLOW_WILDCARD_HOSTS=1`）。
- 1.0 推荐拓扑为 nginx TLS 反代到 `127.0.0.1:8000`；证书与私钥责任见服务器 runbook。
- 桌面档 Electron 只连本机或用户显式配置的远端地址；不内置公网服务。

## 4. 数据与备份

- 数据库、`secret.key`、`system_config.json` 由 `backup_db` 备份；`backup_media` 备份 `MEDIA_ROOT`（排除 `temp/`）。
- 浏览器上传与作业产物不可从源服务器重取，必须纳入备份；SFTP 取回文件理论上可重取，但 1.0 不做来源区分，统一备份。
- 备份目录必须是本地盘，不指网络盘（SQLite WAL 依赖共享内存映射）。

## 5. 明确不在 1.0 范围

- 代码签名与自动更新：内网手动分发，产物提供 SHA-256 校验与人工回退步骤。
- 手机/平板形态；最小视口 1280×720。
- 多进程/多机横向扩容；单进程过载由准入信号量返回 503。
```

- [ ] **Step 2：在范围台账引用本文**

`docs/reference/release-1.0-scope.md` 的「5. 已知限制」最后追加：

```markdown
- 安全边界（SFTP 任意主机、落盘围栏、TLS、备份）见 `docs/reference/security-boundary-1.0.md`。
```

- [ ] **Step 3：提交**

```bash
git add docs/reference/security-boundary-1.0.md docs/reference/release-1.0-scope.md
git commit -m "docs(security): record the accepted 1.0 security boundary"
```

---

## Task B7：批次出口——全量门禁与 RC tag

- [ ] **Step 1：跑批次门禁**

Run:
```bash
python manage.py test test.backend.test_version_single_source --verbosity=1
cd frontend && npx vitest run
npm run lint:e2e
npm run build
npm run intro:build
cd .. && node scripts/intro/check.mjs
node scripts/prepush-history-check.mjs
```
Expected: 后端 `OK`；vitest 全绿；lint/build 通过；`INTRO-CHECK PASS · 版本 v1.0.0-rc.1 同源`；末行 `RESULT: PASS`。

- [ ] **Step 2：确认干净树**

Run:
```bash
git status --porcelain
```
Expected: 无输出。若有 `tasks/` 以外的新文件，先归位或删除；不得带脏树打 tag。

- [ ] **Step 3：创建本地 annotated tag（不 push）**

Run:
```bash
git status --porcelain
git tag -a v1.0.0-rc.1 -m "LQ-DataPrase 1.0.0-rc.1"
git tag --list
git rev-parse v1.0.0-rc.1^{commit}
```
Expected: `git status` 无输出；tag 出现在列表；SHA 等于当前 HEAD。把 SHA 抄进 `tasks/release-1.0/rc.1/tag.txt`（本机证据，不入库），D1 用它核对固定 SHA。

- [ ] **Step 4：批次出口**

- [ ] `git tag --list` 含 `v1.0.0-rc.1`
- [ ] `git status --porcelain` 为空
- [ ] 介绍书、版本守卫、vitest、lint、build 全绿
- [ ] 本批未 push、未改 git config

批次 B 全绿后，进入 `docs/superpowers/plans/2026-11-28-rc-ops-hardening.md`。
