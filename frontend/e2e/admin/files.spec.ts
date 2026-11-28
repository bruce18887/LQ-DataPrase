import { test, expect, type APIRequestContext } from '@playwright/test'
import { loginAs } from '../helpers/auth'
import { sidebarLink } from '../helpers/nav'

/**
 * 管理员跨用户只读文件页（/admin/files）。
 *
 * 只在这里留「接线证明」：契约本身（``?owner_id=`` 只放开 list、普通用户 403、
 * ``/admin/files/users/`` 的形状与 usage 三段）由 T1 的
 * ``test/backend/test_admin_files_api.py`` 逐条钉着。testing-gates §2 的冲突裁决
 * 要求同一判据 T1/T3 都能表达时 T1 写全组合、浏览器只留一条走得通的路 —— 所以
 * 本文件证的是三件浏览器外不可判的事：
 *  ① 侧栏「全部文件」→ 选用户 → 那一行确实来自 ``/files/?owner_id=<选中的 id>``；
 *  ② 这一页没有查看/下载/删除/编辑按钮（只读承诺的界面侧）；
 *  ③ 普通用户既看不到入口，直达 ``/admin/files`` 也被守卫送回 /dashboard。
 *
 * 清空注入的 storageState、用 loginAs 实时登录：requiresAdmin 守卫与侧栏过滤读的
 * 都是 Pinia 里的 user/isAdmin，硬刷新一次就拿不到了（同 admin.spec.ts 文件头）。
 */
test.describe('全部文件 / 管理员跨用户只读', { tag: ['@admin'] }, () => {
  test.use({ storageState: { cookies: [], origins: [] } })

  /**
   * 以种子账号 user 身份上传一个只属于它的临时 CSV，返回 id 与 token（清理用）。
   *
   * 为什么必须造一行真数据：种子的 11 份 SampleData 全归 admin，直接选 admin 也是
   * 「有行」——但那样「把 owner_id 写成当前登录人」这种错实现照样全绿，而本页的全部
   * 意义就是跨用户。合成 CSV 只为拿到一行文件名唯一的记录（解析成 Unknown 也没关系：
   * ``/files/`` 的清单不按 status 过滤），不上传大夹具。
   */
  async function uploadAsUser(ctx: APIRequestContext, fileName: string) {
    const login = await ctx.post('/api/v1/auth/login/', {
      data: { username: 'user', password: 'user123' },
      failOnStatusCode: false,
    })
    expect(login.ok(), `user 登录失败：${await login.text()}`).toBe(true)
    const { token } = (await login.json()) as { token: string }
    const resp = await ctx.post('/api/v1/upload/', {
      headers: { Authorization: `Bearer ${token}` },
      multipart: {
        files: {
          name: fileName,
          mimeType: 'text/csv',
          buffer: Buffer.from('TestFile,Result\nPAR0001,1\n'),
        },
      },
      failOnStatusCode: false,
    })
    expect(resp.status(), await resp.text()).toBe(201)
    const created = (await resp.json()) as Array<{ id: number }>
    return { id: created[0].id, token }
  }

  test('@p1 管理员：从侧栏选用户后列出其文件，页面没有查看/下载/删除/编辑按钮', async ({
    page,
    browser,
  }) => {
    const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] } })
    const fileName = `e2e_adminfiles_${Date.now()}.csv`
    let uploaded: { id: number; token: string } | null = null
    try {
      uploaded = await uploadAsUser(ctx.request, fileName)
      await loginAs(page, 'admin')

      // 用户清单由页面挂载时自己发；waitForResponse 必须先于触发动作注册（lessons R2）。
      const [usersResp] = await Promise.all([
        page.waitForResponse(
          (r) => r.url().includes('/admin/files/users/') && r.request().method() === 'GET',
          { timeout: 20_000 },
        ),
        sidebarLink(page, '全部文件').click(),
      ])
      expect(usersResp.status(), await usersResp.text()).toBe(200)
      await expect(page).toHaveURL(/\/admin\/files/)
      const usersBody = (await usersResp.json()) as {
        results: Array<{ id: number; username: string }>
      }
      const target = usersBody.results.find((u) => u.username === 'user')
      expect(target, '用户清单里没有种子账号 user').toBeTruthy()

      // 未选用户 ≠ 该用户没文件：两种空态必须有区别，否则管理员读不出「还没选」。
      const table = page.getByTestId('admin-files-table')
      await expect(table.getByText('请先选择一个用户')).toBeVisible()

      // filterable 下拉点外层 .el-select：非 filterable 时里面的 input 被排出文档流，
      // hit-test 命不中（audit.spec.ts 文件头同款实测）。
      await page.locator('[data-testid="admin-files-user"] .el-select').click()
      const popper = page.locator('.el-popper[aria-hidden="false"] .el-select-dropdown')
      await expect(popper, '同时有两个开着的下拉 ⇒ 这一眼挑不出是谁').toHaveCount(1)
      const [listResp, statsResp] = await Promise.all([
        page.waitForResponse(
          (r) =>
            r.url().includes('/api/v1/files/') &&
            r.request().method() === 'GET' &&
            r.url().includes('owner_id='),
          { timeout: 20_000 },
        ),
        // 统计与列表是同一动作触发的两条请求，必须在点击前一起挂上（lessons R2）。
        page.waitForResponse(
          (r) => r.url().includes('/api/v1/admin/files/stats/') && r.request().method() === 'GET',
          { timeout: 20_000 },
        ),
        popper
          .locator('.el-select-dropdown__item')
          .filter({ hasText: 'user（普通用户）' })
          .click(),
      ])
      expect(listResp.status(), await listResp.text()).toBe(200)
      expect(
        decodeURIComponent(listResp.request().url()),
        '选中的用户没进 owner_id（写死当前登录人时这里会红）',
      ).toContain(`owner_id=${target!.id}`)
      // 统计请求必须带同一个 owner_id：这里 admin 登录、选 user，两者 id 不同，
      // 「拿当前登录人顶替选中人」在这一条会红；另一条用例是 admin 选 admin，同 id，放得过。
      expect(statsResp.status(), await statsResp.text()).toBe(200)
      expect(
        decodeURIComponent(statsResp.request().url()),
        'stats 没带选中用户的 owner_id（写死当前登录人时这里会红）',
      ).toContain(`owner_id=${target!.id}`)
      // 第四格「文件数」必须绑到这次 stats 响应的 file_count：统计带四格里前三格是三颗体积
      // KPI（由下面那组断言钉着），第四格接错键或恒渲染 '—'，此前没有任何断言看得见。
      // `statsResp.text()` 在上面读状态码时已消费过 body，Playwright 的 APIResponse 会缓存
      // 这一份 buffer，所以这里 json() 读的是同一份响应体，不是第二次请求。
      const statsBody = (await statsResp.json()) as { file_count: number }
      const fileCountCell = page
        .getByTestId('admin-files-summary')
        .locator('.admin-files-summary__item')
        .filter({ hasText: '文件数' })
        .locator('.admin-files-summary__value')
      await expect(fileCountCell, '文件数那格没绑到 stats.file_count（或退回了 —）').toHaveText(
        String(statsBody.file_count),
      )

      const rows = table.locator('tbody tr')
      await expect(rows.filter({ hasText: fileName }).first()).toBeVisible({ timeout: 15_000 })

      // 三颗 KPI 的标签与「确实是一个数」：`/^\d/` 不匹配 '--'。
      // 旧写法 /^(\d|--)/ 把 '--' 也当合法 ⇒ 三颗全空也能绿，等于没断。
      // 种子账号 'user' 的用户名可安全解析，usage 必为对象；本用例刚给它传过 CSV，
      // data 段非 0，jobs 段可能是 '0 B'，但三颗都没有理由退回 '--'。
      const kpis = page.getByTestId('admin-files-kpis')
      for (const label of ['数据体积', '作业产物体积', '总占用']) {
        await expect(kpis).toContainText(label)
      }
      for (const testid of [
        'admin-files-data-bytes',
        'admin-files-jobs-bytes',
        'admin-files-total-bytes',
      ]) {
        await expect(
          page.locator(`[data-testid="${testid}"]`),
          `${testid} 退回了 '--'：usage 没绑到选中用户，或后端给了 null`,
        ).toHaveText(/^\d/)
      }

      // 只读承诺：整页无写操作/详情入口，行内也没有 action 列。
      for (const name of ['查看', '下载', '删除', '编辑']) {
        await expect(
          page.getByRole('button', { name, exact: true }),
          `页面上出现了「${name}」按钮`,
        ).toHaveCount(0)
      }
      await expect(rows.first().locator('button')).toHaveCount(0)
    } finally {
      if (uploaded) {
        await ctx.request.delete(`/api/v1/files/${uploaded.id}/`, {
          headers: { Authorization: `Bearer ${uploaded.token}` },
          failOnStatusCode: false,
        })
      }
      await ctx.close()
    }
  })

  test('@p1 全部用户占用表：列出账号，点行即选中该用户', async ({ page }) => {
    await loginAs(page, 'admin')
    const [usersResp] = await Promise.all([
      page.waitForResponse(
        (r) => r.url().includes('/admin/files/users/') && r.request().method() === 'GET',
        { timeout: 20_000 },
      ),
      sidebarLink(page, '全部文件').click(),
    ])
    const usersBody = (await usersResp.json()) as {
      results: Array<{ id: number; username: string }>
    }
    const target = usersBody.results.find((u) => u.username === 'user')
    expect(target, '用户清单里没有种子账号 user').toBeTruthy()

    const usageTable = page.getByTestId('admin-usage-table')
    await expect(usageTable).toBeVisible()
    const row = usageTable.locator('tbody tr').filter({ hasText: /^user/ }).first()
    await expect(row).toBeVisible()
    await expect(row).toContainText('普通用户')

    const [listResp] = await Promise.all([
      page.waitForResponse(
        (r) => r.url().includes('/api/v1/files/')
          && r.request().method() === 'GET'
          && r.url().includes('owner_id='),
        { timeout: 20_000 },
      ),
      row.click(),
    ])
    expect(decodeURIComponent(listResp.request().url())).toContain(`owner_id=${target!.id}`)
    await expect(page.locator('[data-testid="admin-files-user"] .el-select')).toContainText('user')
  })

  /**
   * 统计带随用户选择更新：未选用户时只有一句引导，选中后才去 `/admin/files/stats/` 取
   * 文件数与格式分布。这里证的是「格式芯片确实由统计响应喂出来」（选 admin 后出现），
   * 而「非零键才画、按量降序」的纯逻辑由 T2 的 `test/unit/adminFileStats.spec.ts` 钉着 ——
   * 按 testing-gates §2 的冲突裁决，浏览器只留这一条接线证明，不逐格式点。
   *
   * 为什么断 `CTA8290D` 而不只断容器可见：容器可见只能说明「有芯片」，芯片内容被写死或
   * 接错字段时照样绿。`CTA8290D` 是种子数据里必然存在的格式（`seed_test_data.py` 解析不出
   * 时还回落到它），与既有 e2e 按 `SEEDED_FILES.CTA8290D_FT` 定位种子文件同源。
   */
  test('@p1 选中用户后统计带出现格式分布', async ({ page }) => {
    await loginAs(page, 'admin')
    await page.goto('/admin/files')
    const summary = page.getByTestId('admin-files-summary')
    await expect(summary).toBeVisible()
    // 未选用户的引导句逐字钉住（设计 §5.1），并禁掉「上方/下方」这类随布局漂移的方向词：
    // 统计带挪到工具条之上后，「先在上方选」就自相矛盾了。
    await expect(summary).toContainText('先选择一个用户，查看其占用与文件')
    await expect(summary).not.toContainText('上方')
    // 三页共同骨架是「统计带 → 工具条 → 内容卡」：只断两块都在分不出谁在上，
    // 用几何位置钉住次序，避免下次改动把它翻回「工具条在上」。
    const summaryBox = await summary.boundingBox()
    const toolbarBox = await page.locator('.admin-page-toolbar').boundingBox()
    expect(summaryBox!.y).toBeLessThan(toolbarBox!.y)
    await page.getByTestId('admin-files-user').locator('.el-select').click()
    await page.locator('.el-select-dropdown__item').filter({ hasText: 'admin' }).first().click()
    await expect(page.getByTestId('admin-files-format-stats')).toBeVisible()
    await expect(page.getByTestId('admin-files-format-stats')).toContainText('CTA8290D')
  })

  test('@p1 普通用户：侧栏无「全部文件」，直达被守卫送回仪表板', async ({ page }) => {
    await loginAs(page, 'user')
    // 侧栏按 v-if 过滤 ⇒ 链接不在 DOM 里，toBeHidden 对「不存在」成立（admin.spec.ts 同形）。
    await expect(sidebarLink(page, '全部文件')).toBeHidden()

    await page.goto('/admin/files')
    // 断守卫跑完后的最终 URL：守卫里还有一次 fetchProfile 往返（admin.spec.ts 文件头）。
    await expect(page).toHaveURL(/\/dashboard/, { timeout: 15_000 })
    await expect(page.locator('.main-layout')).toBeVisible()
  })
})
