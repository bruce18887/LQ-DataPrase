import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { test, expect, type Page } from '@playwright/test'
import { gotoApp } from '../helpers/nav'
import { selectAnalysisFile } from '../helpers/params'
import { SAMPLE_DATA_DIR, USER_STATE } from '../fixtures/test-data'
import { extractFilenameFromContentDisposition } from '../../src/utils/download'

/**
 * 个人中心（spec 2026-12-08 §7）：活动历史 / 产物下载 / 保留期。
 *
 * 账号隔离：DataFile 按 owner 隔离（seed_test_data 只种 admin），本 spec 用 user 账号
 * （storageState 即真实登录态），自建一份私有小 CSV 供分析，finally 删除；活动/产物
 * 行由产品端点自己写（分析请求与 weight 导出），不直接碰库。
 *
 * 残留命名：DataFile 用既有 `e2e_` 前缀（globalSetup 的 seed_test_data --refresh 会清
 * `e2e_*`）；产物行没有删除端点，导出源的 stem 带 `000_E2E_` 标记（会出现在 display_name
 * 里）便于识别，并由账号保留期（默认 7 天）的定时清理兜底。
 *
 * 产物来源的取舍（任务书允许的替代路径）：UI 作业导出（wafer/批量图表）要等作业池
 * 排队与写回，单条用例动辄 1–2 分钟；这里改走**同步导出产品端点** `POST /weight/workspace/export/xlsx/`
 * ——它和 UI 上的「权重画图 → 导出 Excel」同一条服务端通路（`apps/weight/views_workspace.py`
 * 内 `persist_artifact` 登记产物行），秒级返回且不跨作业状态。下载仍从个人中心
 * 产物表的「下载」按钮触发，覆盖的正是本任务要钉的读取/下载链路。
 */

// e2e 是 ESM：`__dirname` 不存在（weight-plot.spec 同形用 fileURLToPath）
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const SEED_CSV = path.join(SAMPLE_DATA_DIR, 'Buyoff', 'BPD60320_QA2.csv')
const WEIGHT_FIXTURE = path.join(
  __dirname, '..', '..', '..', 'test', 'fixtures', 'weight', 'trim_weight_ci.csv',
)

const RETENTION_DEFAULT = 7

test.use({ storageState: USER_STATE })

/** localStorage 里的 JWT（登录态由 auth.setup 真实登录落盘） */
async function apiToken(page: Page): Promise<string> {
  const token = await page.evaluate(() => localStorage.getItem('access_token'))
  if (!token) throw new Error('未取到 access_token：登录态没落到 localStorage')
  return token
}

async function uploadSeedFile(page: Page, name: string): Promise<number> {
  const token = await apiToken(page)
  const resp = await page.request.post('/api/v1/upload/', {
    headers: { Authorization: `Bearer ${token}` },
    multipart: { files: { name, mimeType: 'text/csv', buffer: fs.readFileSync(SEED_CSV) } },
  })
  expect(resp.status(), '私有种子文件上传应 201').toBe(201)
  const created = (await resp.json()) as Array<{ id: number }>
  return created[0].id
}

async function deleteFileQuiet(page: Page, id: number) {
  try {
    const token = await apiToken(page)
    await page.request.delete(`/api/v1/files/${id}/`, {
      headers: { Authorization: `Bearer ${token}` },
    })
  } catch {
    // 页面已关/网络断：残留由下一轮同名清理与 e2e 库重置兜底（本文件用时间戳唯一名）
  }
}

/** 活动列表里该文件名的行（后端只回「已记账」的行 ⇒ 可用于等记账落地） */
async function activityNames(page: Page): Promise<string[]> {
  const token = await apiToken(page)
  const resp = await page.request.get('/api/v1/personal/activity/?days=30', {
    headers: { Authorization: `Bearer ${token}` },
  })
  if (!resp.ok()) return []
  const body = (await resp.json()) as { results?: Array<{ subject_name: string }> }
  return (body.results ?? []).map((row) => row.subject_name)
}

/**
 * 走产品同步导出端点造一条产物（秒级、同一条 persist_artifact 通路）。
 * 返回 Content-Disposition 里的登记名 —— 产物表 display_name 与「下载」按钮同源用这个名字，
 * 因此调用方不必猜用户模板（模板是可配置的，settings 用例会改它）。
 */
async function createWeightArtifact(page: Page, stem: string): Promise<string> {
  const token = await apiToken(page)
  const resp = await page.request.post('/api/v1/weight/workspace/export/xlsx/', {
    headers: { Authorization: `Bearer ${token}` },
    // palette 必须是恰 8 项（后端 _str_list 的契约，缺键 = 400 param_required/palette）；
    // 值交给 builder 逐项回退，与「用户没配色」同一条降级通路
    multipart: {
      payload: JSON.stringify({
        sources: [{ id: 's1', filename: `${stem}.csv`, group: 1 }],
        options: { exclude_outliers: false },
        visible_items: null,
        visible_batches: null,
        show_mean: false,
        palette: Array(8).fill(''),
        mean_color: '',
      }),
      files: {
        name: `${stem}.csv`,
        mimeType: 'text/csv',
        buffer: fs.readFileSync(WEIGHT_FIXTURE),
      },
    },
  })
  if (resp.status() !== 200) {
    // 400 时把后端信封带进消息：weight 的错误码是稳定机器码，没有它只能看到「400」
    throw new Error(`权重导出应 200，实际 ${resp.status()}：${(await resp.text()).slice(0, 300)}`)
  }
  const name = extractFilenameFromContentDisposition(resp.headers()['content-disposition'])
  expect(name, '导出响应必须带可解析的文件名').not.toBeNull()
  expect(name!.toLowerCase()).toMatch(/\.xlsx$/)
  return name!
}

/** 服务端当前保留期（面板编辑器初始值是 7，设置取回前读它会把残留 10 误当成原值） */
async function currentRetention(page: Page): Promise<number> {
  const token = await apiToken(page)
  const resp = await page.request.get('/api/v1/auth/settings/', {
    headers: { Authorization: `Bearer ${token}` },
  })
  expect(resp.ok(), `账号设置读取失败：HTTP ${resp.status()}`).toBe(true)
  const body = (await resp.json()) as { artifact_retention_days?: number }
  return body.artifact_retention_days ?? RETENTION_DEFAULT
}

function retentionInput(page: Page) {
  return page.getByTestId('retention-days-input').locator('input')
}

/** 在个人中心面板上保存保留期：inbox 数字 → blur 提交 v-model → 点保存 → 等 PUT 200 + 提示 */
async function saveRetention(page: Page, days: number) {
  const input = retentionInput(page)
  await expect(input).toBeVisible({ timeout: 15_000 })
  await input.fill(String(days))
  await input.blur()
  await expect(input).toHaveValue(String(days))
  const putP = page.waitForResponse(
    (r) => r.url().includes('/auth/settings/') && r.request().method() === 'PUT',
    { timeout: 20_000 },
  )
  await page.getByTestId('retention-save').click()
  expect((await putP).status()).toBe(200)
  await expect(page.getByText('保留期已保存')).toBeVisible({ timeout: 15_000 })
}

/** 回个人中心（失败路径也可能停在别处；已在本页则不重导航） */
async function ensurePersonalCenter(page: Page) {
  const center = page.getByTestId('personal-center')
  if (!(await center.isVisible().catch(() => false))) {
    await gotoApp(page, '/me')
  }
  await expect(center).toBeVisible({ timeout: 15_000 })
}

/** 浏览器侧「今天」按后端 TIME_ZONE(Asia/Shanghai) 取，避免跨时区假红 */
async function todayInShanghai(page: Page): Promise<string> {
  return page.evaluate(() =>
    new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date()),
  )
}

test.describe('@p1 个人中心（活动/产物/保留期）', { tag: ['@p1', '@personal'] }, () => {
  test('分析活动落当日分组；导出产物可下载；保留期保存后刷新回读', async ({ page }) => {
    test.setTimeout(240_000)
    const stamp = Date.now()
    const fileName = `e2e_personal_${stamp}.csv`
    // 产物行没有删除端点：源 stem 带 000_E2E_ 标记，行由保留期清理兜底
    const artifactStem = `000_E2E_personal_weight_${stamp}`
    let uploadedId: number | null = null
    // 保留期原值：保存通路必须 finally 复位（与 settings 各用例同一条纪律）
    let originalRetention: number | null = null
    // 只有真动过保留期才在 finally 复位（失败点早于保留期步骤时不做多余 PUT）
    let retentionTouched = false
    let restoreError: unknown = null

    try {
      // 0) 先落到应用 origin（localStorage 只能同源读）并快照保留期原值：
      //    快照必须早于任何可能失败的主流程，finally 才总有可复位的真值。
      await gotoApp(page, '/dashboard')
      originalRetention = await currentRetention(page)
      expect(originalRetention).toBeGreaterThanOrEqual(1)

      // 1) 自建私有文件 → 分析页真正打开它（histogram 请求触发 analysis 活动留痕）。
      //    上传必须先于分析页挂载：文件下拉的数据是页面 onMounted 取的，后上传的文件
      //    在已挂载的选择器里根本不存在（等待点击只会超时，不是产品缺陷）。
      uploadedId = await uploadSeedFile(page, fileName)
      await gotoApp(page, '/analysis')
      await selectAnalysisFile(page, fileName)
      // 记账是 best-effort 的后台写：以「行已落库」为前置，再用 UI 断言（R2④ 不在 goto 后抢响应）
      await expect
        .poll(async () => (await activityNames(page)).includes(fileName), { timeout: 60_000 })
        .toBe(true)

      // 2) 个人中心：锚可见 + 当天分组 + 文件名行
      await gotoApp(page, '/me')
      await expect(page.getByTestId('personal-center')).toBeVisible({ timeout: 15_000 })
      const today = await todayInShanghai(page)
      const todayGroup = page
        .locator('[data-testid="activity-day"]')
        .filter({ has: page.locator('h4', { hasText: today }) })
      await expect(todayGroup.first(), `活动区应出现 ${today} 的分组`).toBeVisible({ timeout: 30_000 })
      await expect(
        todayGroup.first().getByTestId('activity-row').filter({ hasText: fileName }),
        '当天分组里应有该文件的分析活动行',
      ).toBeVisible({ timeout: 15_000 })

      // 3) 动作筛选「单文件分析」（analysis）后行仍在：先注册响应、再点选项（R2①）
      await page.getByTestId('activity-filter').click()
      const analysisOption = page
        .locator('.el-select-dropdown__item:visible')
        .filter({ hasText: '单文件分析' })
      const filterResp = page.waitForResponse(
        (r) => r.url().includes('/personal/activity/') && r.url().includes('action=analysis'),
        { timeout: 20_000 },
      )
      await analysisOption.first().click()
      expect((await filterResp).status()).toBe(200)
      await expect(
        page.getByTestId('activity-row').filter({ hasText: fileName }),
        '筛选单文件分析后该行仍应在（action 记录为 analysis）',
      ).toBeVisible({ timeout: 15_000 })

      // 4) 同步导出产品端点造产物 → 刷新后产物表出现该行、大小非空、可下载
      const artifactName = await createWeightArtifact(page, artifactStem)
      await page.reload()
      await expect(page.getByTestId('personal-center')).toBeVisible({ timeout: 15_000 })
      const rows = page.locator('[data-testid="artifacts-table-rows"] .el-table__row')
      const artifactRow = rows.filter({ hasText: artifactName }).first()
      await expect(artifactRow, '产物表应出现刚登记的导出产物').toBeVisible({ timeout: 30_000 })
      await expect(artifactRow.locator('td.el-table__cell').nth(1)).toContainText('权重画图导出')
      const sizeText = (await artifactRow.locator('td.el-table__cell').nth(3).innerText()).trim()
      expect(sizeText, '产物大小列不应是 --（登记 size_bytes 缺失）').not.toBe('--')
      expect(sizeText).toMatch(/\d/)
      const downloadP = page.waitForEvent('download', { timeout: 60_000 })
      await artifactRow.getByRole('button', { name: /下载/ }).click()
      const download = await downloadP
      expect(download.suggestedFilename()).toBe(artifactName)

      // 5) 保留期：面板回显服务端原值 → 填 10 → 保存 → 刷新回读 10。
      //    原值取自服务端而不是输入框：编辑器在 settings 取回前显示的是默认 7。
      await expect(retentionInput(page), '面板应在设置取回后回显服务端原值').toHaveValue(
        String(originalRetention), { timeout: 15_000 },
      )
      retentionTouched = true
      await saveRetention(page, 10)
      await page.reload()
      await expect(page.getByTestId('personal-center')).toBeVisible({ timeout: 15_000 })
      await expect(retentionInput(page), '刷新后应回读到刚保存的保留期').toHaveValue('10', {
        timeout: 15_000,
      })
    } finally {
      // 只有真动过保留期才复位。复位走 UI 同一条保存通路、写回开头快照的原值；
      // 不读输入框现值做判断 —— 面板在 settings 取回前显示默认 7，拿它比对会把
      // 「尚未加载」误判成「已是原值」而跳过复位。
      if (retentionTouched && originalRetention !== null) {
        try {
          const days = Math.min(30, Math.max(1, originalRetention))
          await ensurePersonalCenter(page)
          await saveRetention(page, days)
          await expect
            .poll(async () => Number(await retentionInput(page).inputValue()), { timeout: 15_000 })
            .toBe(days)
        } catch (err) {
          restoreError = err
          console.log(`[personal-center] 保留期复位失败（原值 ${originalRetention}）：${String(err)}`)
        }
      }
      if (uploadedId != null) await deleteFileQuiet(page, uploadedId)
    }

    expect(restoreError, '保留期复位失败会把账号设置留在 10 天：必须红，不许静默').toBeNull()
  })
})
