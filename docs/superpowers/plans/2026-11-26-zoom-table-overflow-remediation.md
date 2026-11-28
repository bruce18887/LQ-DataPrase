# 100% / 125% 缩放布局修复 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 修复 1366×768 物理屏在 125% 缩放（等效 1093×614 CSS 视口）下宽表格遮挡右侧信息与管理操作的问题，同时保持 1920×1080 两档缩放现有布局不回归。

**Architecture:** 复用项目已在文件列表验证过的 Element Plus 方案：宽表格显式开启 `scrollbar-always-on`，用户管理操作列固定右侧并补不透明底色；仪表板总览与审计/全部文件只补可见横向滚动条，不改变列语义。数据管理页签改为单行横向滚动，避免 125% 窄屏自动折成两行。

**Tech Stack:** Vue 3、Element Plus 2.14、Playwright、Vitest、Chromium/Edge。

**Spec:** 2026-11-26 本次缩放审查结论；量化基线与验收口径见下文「审查基线」。本计划无独立 spec 文件。

## 审查基线

- 1920×1080 物理屏：100% = 1920×1080 CSS；125% = 1536×864 CSS、DPR 1.25。已覆盖主页面，无整页横向溢出、顶栏挤压或控制台错误。
- 1366×768 物理屏：100% = 1366×768 CSS；125% = 1093×614 CSS、DPR 1.25。
- 用户管理 125%：表格可视宽 803px、内容宽 1140px；340px 操作列只剩约 3px，操作按钮全部在可视区外，横向滚动条 `display:none`。
- 仪表板测试项总览：100% 小屏内容宽 1200px、可视宽 1028px；125% 小屏内容宽 1200px、可视宽 755px；滚动条默认隐藏。
- 操作审计 125%：内容宽 1028px、可视宽 763px；「详情摘要」列被裁，滚动条默认隐藏。
- 全部文件 125%：内容宽 850px、可视宽 803px；上传时间列边缘被裁，滚动条默认隐藏。
- 数据管理七页签在 125% 小屏折成两行，页签条高度由 44px 增至 59px。
- 文件列表已验证修复：表头常驻、固定操作列不透底、横向滚动条常显，作为本计划的参考实现 `frontend/src/pages/data/components/FileListTable.vue:9`。

## Global Constraints

- 只改本计划列出的文件；当前工作树有他人在制品，禁止整树 `git add`、禁止覆盖或还原他人改动。
- 每个任务先写失败测试并实跑确认红，再改最小实现；测试必须同时覆盖 light 与 night。
- 新样式只写在组件 scoped 样式中，不修改全局主题 token，不引入新依赖。
- 用户管理固定列必须断计算背景色 alpha = 1，正常行、悬停行、当前行都要覆盖，不能只断可见性。
- 所有几何断言使用元素实测宽高与 `getBoundingClientRect()`，不写“看起来不挤”一类不可执行判据。
- 单文件不超过 600 行；新测试放在 `frontend/e2e/` 对应模块目录。
- 每个任务单独提交，提交信息从本任务 `git diff --cached` 现场总结。
- 定向 Playwright 每次只跑一个模块档；全量池或预计超过 10 分钟的验证必须先询问用户。
- 不修改数据、账号设置或真实用户环境；浏览器测试使用既有 e2e 登录态与合成/只读操作。

---

### Task 1: 用户管理操作列固定且横向滚动条常显

**Files:**
- Modify: `frontend/src/pages/admin/UserManagement.vue:17-55`
- Modify: `frontend/src/pages/admin/UserManagement.vue:367-378`
- Create: `frontend/e2e/admin/user-table-layout.spec.ts`

**Interfaces:**
- Consumes: Element Plus `el-table` 的 `scrollbar-always-on` 与 `el-table-column fixed="right"`。
- Produces: 125% 小屏下用户管理操作列始终位于表格可视区右侧，横向滚动条始终可发现。

- [ ] **Step 1: Write the failing test**

```ts
import { test, expect } from '@playwright/test'
import { gotoApp } from '../helpers/nav'

const VIEWPORT_125 = { width: 1093, height: 614 }

function alphaOf(expr: string): number | null {
  const m = expr.trim().match(/^[a-z-]+\((.+)\)$/i)
  if (!m) return null
  const slash = m[1].split('/')
  let alpha: string | undefined
  if (slash.length === 2) alpha = slash[1].trim()
  else {
    const comma = m[1].split(',')
    if (comma.length === 4) alpha = comma[3].trim()
  }
  if (alpha === undefined) return 1
  const n = Number.parseFloat(alpha)
  if (Number.isNaN(n)) return null
  return alpha.endsWith('%') ? n / 100 : n
}

for (const theme of ['light', 'night'] as const) {
  test.describe(`用户管理表格布局 @p2 ${theme}`, () => {
    test.use({ viewport: VIEWPORT_125 })

    test.beforeEach(async ({ page }) => {
      await page.addInitScript((t) => localStorage.setItem('theme', t), theme)
    })

    test('125% 下操作列完整可见、滚动条常显且固定列不透底', async ({ page }) => {
      await gotoApp(page, '/admin/users')
      await expect(page.locator('.el-table__body tr').first()).toBeVisible()

      const wrap = page.locator('.el-table .el-scrollbar__wrap')
      const overflow = await wrap.evaluate((el) => el.scrollWidth - el.clientWidth)
      expect(overflow).toBeGreaterThan(200)

      const bar = page.locator('.el-table .el-scrollbar__bar.is-horizontal').first()
      await expect(bar).toHaveCSS('display', 'block')
      expect((await bar.boundingBox())?.width ?? 0).toBeGreaterThan(0)

      const edit = page.getByRole('button', { name: '编辑', exact: true }).first()
      const tableBox = await page.locator('.el-table').boundingBox()
      const editBox = await edit.boundingBox()
      expect(tableBox).not.toBeNull()
      expect(editBox).not.toBeNull()
      expect(editBox!.x).toBeGreaterThanOrEqual(tableBox!.x)
      expect(editBox!.x + editBox!.width).toBeLessThanOrEqual(tableBox!.x + tableBox!.width + 1)

      const fixedCell = page.locator('.el-table__body td.el-table-fixed-column--right').first()
      expect(alphaOf(await fixedCell.evaluate((el) => getComputedStyle(el).backgroundColor))).toBe(1)

      await page.locator('.el-table__body tr').first().hover()
      expect(alphaOf(await fixedCell.evaluate((el) => getComputedStyle(el).backgroundColor))).toBe(1)

      await edit.click()
      await expect(page.locator('.user-form-dialog')).toBeVisible()
    })
  })
}
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd frontend && npx playwright test e2e/admin/user-table-layout.spec.ts --project=P2 --workers=1`

Expected: FAIL；当前实现没有 `fixed="right"`，编辑按钮中心落在表格可视区外，且横向滚动条为 `display:none`。

- [ ] **Step 3: Implement the minimal fix**

在 `frontend/src/pages/admin/UserManagement.vue` 的 `<el-table>` 增加 `scrollbar-always-on`，操作列增加 `fixed="right"`：

```vue
<el-table :data="users" stripe scrollbar-always-on>
  ...
  <el-table-column label="操作" min-width="340" fixed="right">
```

在 scoped 样式中补固定列不透明底色，避免 night 的半透明 hover/current-row 透出下层文字：

```css
:deep(.el-table__header th.el-table-fixed-column--right) {
  background: var(--bg-3);
}

:deep(.el-table__body td.el-table-fixed-column--right) {
  background: var(--bg-2);
}

:deep(.el-table__body tr:hover > td.el-table-fixed-column--right),
:deep(.el-table__body tr.current-row > td.el-table-fixed-column--right) {
  background: var(--bg-3);
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd frontend && npx playwright test e2e/admin/user-table-layout.spec.ts --project=P2 --workers=1`

Expected: light/night 各 1 条通过；操作列按钮完整位于表格可视区，滚动条 `display:block`，固定列正常/悬停背景 alpha 均为 1。

- [ ] **Step 5: Commit**

```bash
git add frontend/src/pages/admin/UserManagement.vue frontend/e2e/admin/user-table-layout.spec.ts
git commit -m "fix(admin): keep user actions visible at 125 percent zoom"
```

---

### Task 2: 审计与全部文件表格显示横向滚动条

**Files:**
- Modify: `frontend/src/pages/admin/AuditLogPage.vue:65`
- Modify: `frontend/src/pages/admin/AdminFiles.vue:54`
- Create: `frontend/e2e/admin/admin-table-scrollbars.spec.ts`

**Interfaces:**
- Consumes: Element Plus `scrollbar-always-on`。
- Produces: 审计与全部文件表格在窄屏溢出时始终显示可发现的横向滚动条。

- [ ] **Step 1: Write the failing test**

```ts
import { test, expect } from '@playwright/test'
import { gotoApp } from '../helpers/nav'

const VIEWPORT_125 = { width: 1093, height: 614 }

for (const theme of ['light', 'night'] as const) {
  test.describe(`管理表格滚动条 @p2 ${theme}`, () => {
    test.use({ viewport: VIEWPORT_125 })

    test.beforeEach(async ({ page }) => {
      await page.addInitScript((t) => localStorage.setItem('theme', t), theme)
    })

    for (const route of ['/admin/audit', '/admin/files'] as const) {
      test(`${route} 横向溢出时滚动条常显`, async ({ page }) => {
        await gotoApp(page, route)
        const wrap = page.locator('.el-table .el-scrollbar__wrap').first()
        await expect(wrap).toBeVisible()

        const overflow = await wrap.evaluate((el) => el.scrollWidth - el.clientWidth)
        expect(overflow).toBeGreaterThan(0)

        const bar = page.locator('.el-table .el-scrollbar__bar.is-horizontal').first()
        await expect(bar).toHaveCSS('display', 'block')
        expect((await bar.boundingBox())?.width ?? 0).toBeGreaterThan(0)
      })
    }
  })
}
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd frontend && npx playwright test e2e/admin/admin-table-scrollbars.spec.ts --project=P2 --workers=1`

Expected: FAIL；两个页面在 125% 小屏均存在横向溢出，但滚动条为 `display:none`。

- [ ] **Step 3: Implement the minimal fix**

```vue
<!-- AuditLogPage.vue -->
<el-table v-loading="loading" :data="rows" class="audit-table" row-key="id" stripe scrollbar-always-on>
```

```vue
<!-- AdminFiles.vue -->
<el-table
  ...
  scrollbar-always-on
>
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd frontend && npx playwright test e2e/admin/admin-table-scrollbars.spec.ts --project=P2 --workers=1`

Expected: 4 条通过（2 页面 × 2 主题）。

- [ ] **Step 5: Commit**

```bash
git add frontend/src/pages/admin/AuditLogPage.vue frontend/src/pages/admin/AdminFiles.vue frontend/e2e/admin/admin-table-scrollbars.spec.ts
git commit -m "fix(admin): reveal horizontal table scrollbars at narrow widths"
```

---

### Task 3: 仪表板测试项总览显示横向滚动条

**Files:**
- Modify: `frontend/src/pages/dashboard/components/TestItemOverviewSection.vue:33-40`
- Create: `frontend/e2e/dashboard/overview-table-layout.spec.ts`

**Interfaces:**
- Consumes: Element Plus `scrollbar-always-on`。
- Produces: 仪表板测试项总览在 100%/125% 小屏溢出时可发现并滚动到 CPK、Fail 等右侧列。

- [ ] **Step 1: Write the failing test**

```ts
import { test, expect } from '@playwright/test'
import { gotoApp } from '../helpers/nav'

const viewports = [
  { name: '100-small', width: 1366, height: 768, deviceScaleFactor: 1 },
  { name: '125-small', width: 1093, height: 614, deviceScaleFactor: 1.25 },
] as const

for (const theme of ['light', 'night'] as const) {
  for (const vp of viewports) {
    test.describe(`测试项总览布局 @p2 ${theme} ${vp.name}`, () => {
      test.use({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: vp.deviceScaleFactor })

      test.beforeEach(async ({ page }) => {
        await page.addInitScript((t) => localStorage.setItem('theme', t), theme)
      })

      test('横向溢出时常显滚动条并可滚到 Fail 列', async ({ page }) => {
        await gotoApp(page, '/dashboard')
        const wrap = page.locator('.overview-table .el-scrollbar__wrap').first()
        await expect(page.locator('.overview-table .el-table__row').first()).toBeVisible()

        const overflow = await wrap.evaluate((el) => el.scrollWidth - el.clientWidth)
        expect(overflow).toBeGreaterThan(0)

        const bar = page.locator('.overview-table .el-scrollbar__bar.is-horizontal').first()
        await expect(bar).toHaveCSS('display', 'block')
        expect((await bar.boundingBox())?.width ?? 0).toBeGreaterThan(0)

        await wrap.evaluate((el) => { el.scrollLeft = el.scrollWidth })
        await page.waitForTimeout(100)
        await expect(page.locator('.overview-table th').filter({ hasText: /^Fail$/ })).toBeInViewport()
      })
    })
  }
}
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd frontend && npx playwright test e2e/dashboard/overview-table-layout.spec.ts --project=P2 --workers=1`

Expected: FAIL；100-small 与 125-small 均有横向溢出，但滚动条默认隐藏。

- [ ] **Step 3: Implement the minimal fix**

```vue
<el-table
  :data="pagedRows"
  size="small"
  max-height="480"
  class="panel-table overview-table"
  scrollbar-always-on
  @sort-change="handleSortChange"
  @row-click="goToAnalysis"
>
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd frontend && npx playwright test e2e/dashboard/overview-table-layout.spec.ts --project=P2 --workers=1`

Expected: 4 条通过（2 视口 × 2 主题）。

- [ ] **Step 5: Commit**

```bash
git add frontend/src/pages/dashboard/components/TestItemOverviewSection.vue frontend/e2e/dashboard/overview-table-layout.spec.ts
git commit -m "fix(dashboard): reveal overview table scrollbar at narrow widths"
```

---

### Task 4: 数据管理页签窄屏保持单行横向滚动

**Files:**
- Modify: `frontend/src/pages/data/DataManagement.vue:345-374`
- Create: `frontend/e2e/data/data-tabs-layout.spec.ts`

**Interfaces:**
- Consumes: CSS flex 单行布局与原生横向滚动。
- Produces: 125% 小屏下七个页签不再折行，末页签可通过横向滚动到达并点击。

- [ ] **Step 1: Write the failing test**

```ts
import { test, expect } from '@playwright/test'
import { gotoApp } from '../helpers/nav'

for (const theme of ['light', 'night'] as const) {
  test.describe(`数据管理页签布局 @p2 ${theme}`, () => {
    test.use({ viewport: { width: 1093, height: 614 } })

    test.beforeEach(async ({ page }) => {
      await page.addInitScript((t) => localStorage.setItem('theme', t), theme)
    })

    test('125% 下页签保持单行且末页签可达', async ({ page }) => {
      await gotoApp(page, '/data')
      const nav = page.locator('.tabs-nav')
      const tabs = nav.locator('.tab-btn')
      await expect(tabs).toHaveCount(7)

      const boxes = await tabs.evaluateAll((els) => els.map((el) => {
        const r = el.getBoundingClientRect()
        return { y: r.y, h: r.height }
      }))
      expect(Math.max(...boxes.map((b) => b.y)) - Math.min(...boxes.map((b) => b.y))).toBeLessThanOrEqual(1)
      expect(Math.max(...boxes.map((b) => b.h))).toBeLessThanOrEqual(48)

      const last = tabs.last()
      await last.scrollIntoViewIfNeeded()
      await last.click()
      await expect(last).toHaveAttribute('aria-selected', 'true')
      await expect(page.getByText('Buyoff Form 生成', { exact: false })).toBeVisible()
    })
  })
}
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd frontend && npx playwright test e2e/data/data-tabs-layout.spec.ts --project=P2 --workers=1`

Expected: FAIL；当前 125% 小屏页签折成两行，按钮 `y` 差约 15px、高度约 60px。

- [ ] **Step 3: Implement the minimal fix**

```css
.tabs-nav {
  display: flex;
  gap: 2px;
  overflow-x: auto;
  scrollbar-width: thin;
  scrollbar-color: var(--border-2) transparent;
}

.tab-btn {
  flex: 0 0 auto;
  white-space: nowrap;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd frontend && npx playwright test e2e/data/data-tabs-layout.spec.ts --project=P2 --workers=1`

Expected: light/night 各 1 条通过；七个页签同一行，末页签可滚动到达并激活。

- [ ] **Step 5: Commit**

```bash
git add frontend/src/pages/data/DataManagement.vue frontend/e2e/data/data-tabs-layout.spec.ts
git commit -m "fix(data): keep page tabs on one row at narrow widths"
```

---

### Task 5: 全量静态门禁、定向浏览器回归与结果记录

**Files:**
- Modify: `docs/tasks/todo.md`（在文件末尾追加本次任务条目，保留他人已有内容）

**Interfaces:**
- Consumes: Task 1–4 的最终代码与测试。
- Produces: 可复核的验证结论与任务台账；不改变产品行为。

- [ ] **Step 1: Run frontend static gates**

```bash
cd frontend
npm run test:unit
npm run lint:e2e
npm run build
```

Expected: 全部通过；`npm run build` 必须执行，不能用根目录空 `vue-tsc --noEmit` 代替。

- [ ] **Step 2: Run affected browser gate**

Run from the repository root:

```bash
node scripts/e2e_affected.mjs
```

Expected: 命中 `admin`、`dashboard`、`data` 模块档，末行 `RESULT: PASS`。若打印 `NO AFFECTED TESTS`，先检查新 spec 标签与路径，不得直接判绿。

- [ ] **Step 3: Re-run the four new layout specs**

每条命令单独执行，避免串行复用消失的 preview：

```bash
cd frontend && npx playwright test e2e/admin/user-table-layout.spec.ts --project=P2 --workers=1
cd frontend && npx playwright test e2e/admin/admin-table-scrollbars.spec.ts --project=P2 --workers=1
cd frontend && npx playwright test e2e/dashboard/overview-table-layout.spec.ts --project=P2 --workers=1
cd frontend && npx playwright test e2e/data/data-tabs-layout.spec.ts --project=P2 --workers=1
```

Expected: 12 条业务用例通过（User 2 + Admin scrollbars 4 + Dashboard 4 + Data tabs 2）；每个 P2 档另含 2 条 `auth.setup`，汇总数会把它们计入。

- [ ] **Step 4: Record the result in `docs/tasks/todo.md`**

追加一节，记录：四个 Task 的提交 SHA、12 条定向用例结果、`npm run test:unit` / `npm run lint:e2e` / `npm run build` / affected 门禁结果，以及 1920×1080 与 1366×768 两档缩放的最终截图核对结论。

- [ ] **Step 5: Commit**

```bash
git add docs/tasks/todo.md
git commit -m "docs(tasks): record zoom layout remediation gates"
```

## Self-Review

- Spec coverage: Task 1 覆盖用户管理 P1；Task 2 覆盖审计/全部文件 P2；Task 3 覆盖仪表板 P2；Task 4 覆盖页签折行 P3；Task 5 覆盖门禁与台账。
- Placeholder scan: 无 TODO/TBD；每个代码步骤均给出实际属性、样式或测试代码。
- Type consistency: 测试统一使用 `gotoApp`、`VIEWPORT_125`/`viewports`、`alphaOf` 与 Element Plus 固定列类名，和现有 `file-list-layout.spec.ts` 口径一致。
- Scope control: 不改列名、按钮文案、数据语义、全局 token 或介绍书；不触发全量浏览器门禁，除非 affected 判定升级或用户另行批准。
