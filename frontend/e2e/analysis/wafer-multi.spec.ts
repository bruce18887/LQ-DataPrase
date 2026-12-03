import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test, expect, type Page } from '@playwright/test'

import { SAMPLE_DATA_DIR } from '../fixtures/test-data'
import { gotoApp } from '../helpers/nav'
import { filePicker } from '../helpers/params'
import { popperOf } from '../helpers/elplus'
import { uploadFile, expectUploadSuccess } from '../helpers/upload'

/**
 * 晶圆图多图模式（B5）在真实页面上的接线证明：
 * 多选 → 并排 N 张 → 切「合并」再加载 → 1 张 + 按坐标去重注记 → 导出勾「合并为一片」
 * 的作业载荷（`merge:true` + 2 个 file_ids）→ 该作业**收场为 done**。
 *
 * 最后那段「等收场」不是锦上添花：上传副本是本用例自己造的，`finally` 一删，还没跑完的
 * 作业就再也读不到那份 CSV（上一版只拦请求、不等作业，日志里留下一条
 * `job N failed … FileNotFoundError`）。收场后再清，才既清干净又不制造假红。
 *
 * 口径分工（testing-gates §2 冲突裁决）：合并的行序、去重读数、上限/参数着色 400 等
 * 数值与形状由 T1（`apps/analysis/tests_wafer_map_multi.py`）与 T2
 * （`test/unit/waferMulti.spec.ts`）承重；本用例只钉「页面 → 接口 → 渲染/载荷」这条线，
 * 不逐组合点按钮。
 *
 * 样例：盘上 `Data/SampleData/CP/BN281R4CYCAB_*.csv`（17159 行 / 15103 唯一坐标）——
 * 同一份内容复制成 `e2e_multi_<ts>.csv` 再上传，于是两个文件坐标网格完全相同：
 * 并排是 2 张图，合并后按坐标取最后一次 ⇒ note 必现。
 */

const CP_SUBSTR = 'BN281R4CYCAB'
const CP_DIR = path.join(SAMPLE_DATA_DIR, 'CP')

/** 盘上 CP 样例的绝对路径；找不到就抛（**不 skip**：种子库与用例读的是同一份 Data/） */
function cpSample(): string {
  const dir = CP_DIR
  const hit = fs.existsSync(dir)
    ? fs.readdirSync(dir).find((f) => f.toLowerCase().endsWith('.csv'))
    : undefined
  if (!hit) {
    throw new Error(`Data/SampleData/CP 样例缺失（${dir} 下无 csv），无法跑多图 e2e`)
  }
  return path.join(dir, hit)
}

/**
 * 删除本用例上传的那一行（按 rawName 精确匹配 id 后 DELETE）。
 *
 * 为什么带 Authorization：`page.request` 只共享 cookie，**不读 localStorage 里的 token**
 * （本套件 storageState 只导出 token，见 `fixtures/auth.setup.ts`）——不带就是 401，
 * 而 401 在这里会被当成「没查到行」静默跳过，等于没清。取法与
 * `data/file-info-edit.spec.ts` 的同名函数同源。
 *
 * 为什么必须清：文件列表按 `-created_at` 排序，新上传的行会顶到 files[0]，
 * 污染同 slot 其它按「最新文件」推进的用例（lessons R2③）。
 * 失败只告警：清理属 teardown，不该把已通过的用例弄红。
 */
async function deleteUploadedFileQuiet(page: Page, rawName: string) {
  try {
    const token = await page.evaluate(() => localStorage.getItem('access_token'))
    if (!token) return
    const headers = { Authorization: `Bearer ${token}` }
    const list = await page.request.get(
      `/api/v1/files/?search=${encodeURIComponent(rawName)}&page_size=999`,
      { headers, failOnStatusCode: false, timeout: 30_000 },
    )
    if (!list.ok()) return
    const body = (await list.json()) as { results?: Array<{ id: number; filename: string }> }
    const hit = (body.results ?? []).find((r) => r.filename === rawName)
    if (hit?.id) {
      await page.request.delete(`/api/v1/files/${hit.id}/`, {
        headers, failOnStatusCode: false, timeout: 30_000,
      })
    }
  } catch (e) {
    // eslint-disable-next-line no-console
    console.warn(`[cleanup] 删除上传行 ${rawName} 失败（残留测试数据）:`, e)
  }
}

/**
 * 等一条作业收场：轮询 `GET /api/v1/jobs/<id>/` 直到终态（done / error / cancelled）。
 *
 * 为什么非等不可：本用例的 `finally` 会删掉自己上传的那行文件，而合并导出作业在
 * `apps/jobs/executor.py` 的 runner 里**真的会读**那两份 CSV。删早了 runner 解析时就抛
 * `FileNotFoundError`（2026-12-03 上一轮实测：`job N failed … e2e_multi_<ts>.csv`），
 * 日志里留下一条与本用例无关的失败作业 —— 断言全绿也照样是测试自己制造的伤。
 *
 * 走 `page.request` 而不是页面内轮询：这里钉的是**作业行本身**的终态，不该混进
 * `useJobExport` 的 toast / 下载副作用；token 取法与 `deleteUploadedFileQuiet` 同源
 * （`page.request` 只共享 cookie，不读 localStorage）。
 */
async function waitJobSettled(page: Page, jobId: number):
  Promise<{ status?: string; error?: string; resultName?: string }> {
  const token = await page.evaluate(() => localStorage.getItem('access_token'))
  expect(token, '轮询作业需要 access_token（storageState 只导出 token）').toBeTruthy()
  const headers = { Authorization: `Bearer ${token}` }
  let last: { status?: string; error?: string; result_name?: string } = {}
  await expect
    .poll(
      async () => {
        const resp = await page.request.get(`/api/v1/jobs/${jobId}/`, {
          headers, failOnStatusCode: false, timeout: 30_000,
        })
        // 非 200 原样回成字符串：轮询不替作业行下结论（404/500 由调用方判红），
        // 但也不会被当成「还在跑」而空转到超时。
        if (!resp.ok()) return `http-${resp.status()}`
        last = (await resp.json()) as typeof last
        return String(last.status ?? 'unknown')
      },
      // 合并导出实测 5–10s；120s 覆盖慢机与前面的排队，超时即红（不静默放过）。
      { timeout: 120_000, intervals: [500, 1_000, 2_000, 4_000] },
    )
    // 终态即 `frontend/src/api/jobs.ts` 的 JobState 收场三态（同 `jobPolling.pollDecision`）
    .toMatch(/^(done|error|cancelled)$/)
  return { status: last.status, error: last.error, resultName: last.result_name }
}

test.describe('晶圆图多图模式', { tag: ['@p1', '@analysis'] }, () => {
  test('并排两张 / 合并一张 / 导出带 merge', async ({ page }) => {
    test.setTimeout(300_000)
    const ts = Date.now()
    const uploadName = `e2e_multi_${ts}.csv`
    const tmp = path.join(os.tmpdir(), uploadName)
    fs.copyFileSync(cpSample(), tmp)

    try {
      // 1) 数据页上传第二份 CP 副本（原名 e2e_multi_<ts>.csv；解析 17k 行，给足时间）
      await gotoApp(page, '/data')
      await page.locator('button').filter({ hasText: '上传文件' }).click()
      await uploadFile(page, tmp)
      await expectUploadSuccess(page, 120_000)

      // 2) 晶圆页选种子 CP（名称子串 BN281R4CYCAB）
      await gotoApp(page, '/analysis')
      await page.locator('.el-tabs__item').filter({ hasText: '晶圆图' }).click()
      const sel = filePicker(page, 'wafer')
      await expect(sel).toBeVisible({ timeout: 15_000 })
      await sel.click()
      await sel.locator('input').first().fill(CP_SUBSTR)
      // 选项按实例 popper 取：四个 tab 的文件面板都 teleport 到 body，全局 :visible
      // 在收起的 leave 过渡帧里会挑中别家（见 helpers/elplus.ts 的 popperOf 注释）
      const seedPopper = popperOf(page, 'dp-file-picker-wafer')
      const seedOpt = seedPopper
        .locator('.el-select-dropdown__item').filter({ hasText: CP_SUBSTR }).first()
      try {
        await expect(seedOpt).toBeVisible({ timeout: 15_000 })
      } catch {
        const shown = (await seedPopper.innerText().catch(() => ''))
          .replace(/\s+/g, ' ').slice(0, 400)
        throw new Error(
          `晶圆文件选择器里找不到 ${CP_SUBSTR}：盘上样例存在，说明播种没跑到` +
            `（globalSetup 的 seed_test_data --refresh 未入库这份 CP 文件）。` +
            `清空过滤后的下拉内容：「${shown}」`,
        )
      }
      await seedOpt.click()

      // 3) 开多图、补选上传副本、并排加载
      await page.getByTestId('wafer-multi-toggle').click()
      const multi = page.locator('[data-wafer-multi-files]')
      await expect(multi).toBeVisible({ timeout: 15_000 })
      await multi.click()
      await multi.locator('input').first().fill(uploadName)
      // 该多选控件没有实例级 popper-class（WaferMultiMapSection 的 el-select-v2），
      // 用选项文本收窄：只有本下拉里存在这个时间戳文件名
      const upOpt = page.locator('.el-select-dropdown:visible .el-select-dropdown__item')
        .filter({ hasText: uploadName }).first()
      await expect(upOpt).toBeVisible({ timeout: 15_000 })
      await upOpt.click()
      // multiple 模式选中后面板不自动收，而 select-v2 的 handleEsc 在过滤词非空时
      // **只清词不收面板**（useSelect.mjs 的 handleEsc）⇒ Escape 后还要走 click-outside，
      // 点已激活的 tab 是仓内既定的点外法（helpers/params.ts 的 closeFilePopper）。
      // 不收面板会在「加载」上留一层拦截，那会表现成点击超时而不是断言失败。
      await page.keyboard.press('Escape')
      await page.locator('.el-tabs__item.is-active').click()
      await expect(page.locator('.el-select-dropdown:visible')).toHaveCount(0, { timeout: 5_000 })
      await page.getByTestId('wafer-multi-load').click()
      await expect(page.getByTestId('wafer-mini-map')).toHaveCount(2, { timeout: 120_000 })

      // 4) 合并一张 + 去重注记（两片网格相同 ⇒ 合并时按坐标取最后一次，note 必现）
      await page.getByTestId('wafer-multi-mode').getByText('合并').click()
      await page.getByTestId('wafer-multi-load').click()
      await expect(page.getByTestId('wafer-mini-map')).toHaveCount(1, { timeout: 120_000 })
      await expect(page.locator('.wafer-mini-note').first())
        .toContainText('已按坐标去重', { timeout: 120_000 })

      // 5) 导出合并一片：等作业行**收场**再让 finally 删上传行（删早了 runner 读不到 CSV）
      await page.getByTestId('wafer-multi-export').click()
      const dialog = page.locator('.el-dialog:visible').filter({ hasText: '导出晶圆图 Excel' })
      await expect(dialog).toBeVisible()
      await dialog.getByTestId('wafer-export-merge').click()
      // 注册必须先于触发点击（lessons R2①）。谓词钉「提交作业」这一路 POST、**不钉状态码**：
      // 202 = 作业化（正常），200 = 进程池建不起来时后端的同步降级（`views._sync_fallback`，
      // 不建作业行）。写成 `status()===202` 会让降级环境白等 60s 超时，而不是走到下面的
      // 显式分支 —— 那是把「池坏了」误报成「多图导出坏了」。
      const submitP = page.waitForResponse(
        (r) => r.url().includes('/api/v1/jobs/') && r.request().method() === 'POST',
        { timeout: 60_000 },
      )
      await dialog.getByRole('button', { name: '开始导出' }).click()
      const submit = await submitP

      const job = submit.request().postDataJSON() as { merge?: boolean; file_ids?: number[] }
      expect(job.merge).toBe(true)
      expect(job.file_ids).toHaveLength(2)

      const submitStatus = submit.status()
      if (submitStatus === 202) {
        // 202 的 payload 与详情同形（`views._job_payload`），带 `id`
        const jobId = Number(((await submit.json()) as { id?: number }).id)
        expect(jobId, '202 的提交响应应带作业 id').toBeGreaterThan(0)
        const settled = await waitJobSettled(page, jobId)
        expect(settled.status, `合并导出作业应成功收场（error=${settled.error ?? '空'}）`)
          .toBe('done')
        // done 但产物名为空 = 作业空跑（`executor._write_back` 只在真出文件时填这一列）
        expect(settled.resultName, 'done 的作业应带产物文件名').toBeTruthy()
      } else {
        // 同步降级没有作业行可轮询（`jobPolling.classifySubmit` 只认 status 200 这一条判据）。
        // 不硬断 202、也不静默跳过：把降级如实报出来，并等这一发彻底跑完（响应返回时
        // 它已在请求线程里做完），再允许 finally 删上传行。
        expect(submitStatus, '提交导出只应是 202（作业化）或 200（同步降级）').toBe(200)
        // eslint-disable-next-line no-console
        console.warn(
          `[wafer-multi] 提交导出走了同步降级（status=${submitStatus}），无作业行可轮询；` +
            '改为等 1.5s 再清理上传行',
        )
        await page.waitForTimeout(1_500)
      }
    } finally {
      fs.rmSync(tmp, { force: true })
      await deleteUploadedFileQuiet(page, uploadName)
    }
  })
})
