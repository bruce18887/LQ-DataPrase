import { expect, test, type Page } from '@playwright/test'
import { deflateSync } from 'node:zlib'
import { ACCOUNTS } from '../fixtures/test-data'

/**
 * 头像上传 → 顶栏回显 → 双主题可见性（spec 2026-11-28 §3.6）。
 *
 * 用**内存 PNG**喂 `setInputFiles`，不新增二进制夹具：一张 512×256 的纯色图
 * 现场用 zlib 拼出来（PNG 只有 3 个 chunk，30 行足够），避免「夹具文件被谁
 * 压缩/替换后用例无声退化」——这类用例的失败必须指向头像功能本身。
 *
 * 共享 admin 账号**不得留头像**：开场与 finally 各清理一次（上一轮红掉的用例
 * 可能留下残影），否则下一轮「上传前顶栏无 img」的判据会假红。
 */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let index = 0; index < 256; index += 1) {
    let value = index
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
    }
    table[index] = value >>> 0
  }
  return table
})()

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff
  for (const byte of buffer) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([length, body, crc])
}

/** 纯色 RGB PNG（color type 2，8bit）——够真实（能被 Pillow 解码），又完全确定。 */
function solidPng(width: number, height: number, rgb: [number, number, number]): Buffer {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8 // bit depth
  header[9] = 2 // color type: truecolor
  const raw = Buffer.alloc((width * 3 + 1) * height)
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (width * 3 + 1)
    raw[rowStart] = 0 // filter: none
    for (let x = 0; x < width; x += 1) {
      const offset = rowStart + 1 + x * 3
      raw[offset] = rgb[0]
      raw[offset + 1] = rgb[1]
      raw[offset + 2] = rgb[2]
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

/** 用一次真实登录拿 token，把共享 admin 的头像清掉（幂等）。 */
async function clearAvatar(page: Page): Promise<void> {
  const login = await page.request.post('/api/v1/auth/login/', {
    data: { username: ACCOUNTS.admin.username, password: ACCOUNTS.admin.password },
    failOnStatusCode: false,
  })
  if (!login.ok()) return
  const { token } = await login.json()
  await page.request.delete('/api/v1/auth/avatar/', {
    headers: { Authorization: `Bearer ${token}` },
    failOnStatusCode: false,
  })
}

const topbarAvatarImage = (page: Page) => page.getByTestId('topbar-avatar').locator('img')

test.describe('头像', { tag: ['@auth'] }, () => {
  test('@p1 上传后顶栏显示且夜晚主题仍可见', async ({ page }) => {
    await page.goto('/dashboard')
    await expect(page.getByTestId('topbar-avatar')).toBeVisible({ timeout: 20_000 })

    await clearAvatar(page)
    await page.reload()
    await expect(page.getByTestId('topbar-avatar')).toBeVisible({ timeout: 20_000 })
    // 起点判据：没有头像时顶栏是首字母，不是 img —— 否则「上传后出现 img」是恒真断言。
    await expect(topbarAvatarImage(page)).toHaveCount(0)

    try {
      await page.locator('.user-menu').click()
      await page.getByText('个人资料', { exact: true }).click()
      await expect(page.getByTestId('account-dialog')).toBeVisible()

      await page.getByTestId('account-avatar-change').click()
      // R2①：waitForResponse 先注册，再触发会发请求的动作。
      const [upload] = await Promise.all([
        page.waitForResponse(
          (response) =>
            response.url().includes('/api/v1/auth/avatar/') &&
            response.request().method() === 'POST',
          { timeout: 20_000 },
        ),
        (async () => {
          await page.getByTestId('account-avatar-input').setInputFiles({
            name: 'avatar.png',
            mimeType: 'image/png',
            buffer: solidPng(512, 256, [32, 128, 96]),
          })
          const confirm = page.getByTestId('avatar-crop-confirm')
          await expect(confirm).toBeEnabled({ timeout: 15_000 })
          await confirm.click()
        })(),
      ])
      expect(
        upload.status(),
        `头像上传必须 200，实际 ${upload.status()}：${await upload.text()}`,
      ).toBe(200)
      const uploaded = await upload.json()
      expect(uploaded.avatar).toMatch(/^data:image\/jpeg;base64,/)

      // 弹窗内预览已刷新，关掉弹窗看顶栏（顶栏在遮罩后仍在 DOM 里，但用户看不到）。
      await expect(
        page.getByTestId('account-avatar-preview').locator('img'),
      ).toBeVisible({ timeout: 15_000 })
      await page.keyboard.press('Escape')
      await expect(page.getByTestId('account-dialog')).toBeHidden()

      const topbarImage = topbarAvatarImage(page)
      await expect(topbarImage).toBeVisible({ timeout: 15_000 })
      await expect(topbarImage).toHaveAttribute('src', /^data:image\/jpeg;base64,/)

      // 硬刷新后仍在：证明头像走的是 GET /auth/profile/，不是只留在内存里。
      await page.reload()
      await expect(topbarAvatarImage(page)).toBeVisible({ timeout: 20_000 })

      // 夜晚主题：圆形头像与首字母一样必须可见（两套主题各断言一次）。
      await page.locator('.theme-toggle').click()
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'night')
      await expect(topbarAvatarImage(page)).toBeVisible()
      const naturalWidth = await topbarAvatarImage(page).evaluate(
        (img: HTMLImageElement) => img.naturalWidth,
      )
      expect(naturalWidth, '夜晚主题下头像 data URL 解不出像素').toBe(256)

      await page.locator('.theme-toggle').click()
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
      await expect(topbarAvatarImage(page)).toBeVisible()
    } finally {
      // 共享 admin 不得留头像：无论上面哪一步红，收尾都清一次。
      await clearAvatar(page)
    }
  })
})
