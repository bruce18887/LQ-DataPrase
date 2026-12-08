/**
 * T2：`utils/ssePost.ts` 非 2xx 错误映射的判据（node 环境、mock 全局 `fetch`、不开浏览器）。
 *
 * 为什么需要这一层：`readableErrorText` 是两条 SSE 下载链与搜索流共用的唯一抛错出口，
 * 但它此前只有实现注释、没有回归断言（T10 报告「遗留与风险」第 1 条）。评审要求把
 * 四条口径钉死：
 * ① 只有机器码时查 `ERROR_CODE_MAP`（`storage_quota_exceeded` → 中文）；
 * ② `not_connected` 是控制流哨兵，必须原样抛出（`api/sftpSearch.ts::isNotConnectedMessage`
 *    按这段文本分支，翻译它会让「请先连接」引导静默消失）；
 * ③ `message` 优先级高于 `code`（后端给了人话就用后端那句）；
 * ④ 2xx 正常放行，事件照常交给 `onData`。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ERROR_CODE_MAP } from '../../src/utils/error'
import { postSse } from '../../src/utils/ssePost'

/** 非 2xx 响应替身：只提供 postSse 用到的 ok/status/json 三个成员。 */
function errorResponse(status: number, body: unknown): Response {
  return {
    ok: false,
    status,
    json: () => Promise.resolve(body),
  } as unknown as Response
}

/** 2xx 流式响应替身：一次读出给定文本，然后 done。 */
function streamResponse(text: string): Response {
  let sent = false
  return {
    ok: true,
    status: 200,
    body: {
      getReader: () => ({
        read: () => {
          if (sent) return Promise.resolve({ done: true, value: undefined })
          sent = true
          return Promise.resolve({ done: false, value: new TextEncoder().encode(text) })
        },
        cancel: () => Promise.resolve(),
      }),
    },
  } as unknown as Response
}

beforeEach(() => {
  // postSse 读 localStorage 的 access_token；node 环境没有它，不 stub 会出一条
  // safeStorage 的 dev 告警（输出不干净，也会掩盖真正的失败日志）。
  vi.stubGlobal('localStorage', { getItem: () => 'test-token' })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('postSse 非 2xx：错误体到可读文案', () => {
  it('只有机器码时查 ERROR_CODE_MAP：storage_quota_exceeded 抛中文而不是裸码', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(errorResponse(413, {
        code: 'storage_quota_exceeded',
        message: null,
        detail: null,
        used: 2048,
        quota: 1024,
      })),
    )

    const err = await postSse('/files/download/', {}, () => {}).catch((e: Error) => e)

    expect(err).toBeInstanceOf(Error)
    expect((err as Error).message).toBe(ERROR_CODE_MAP.storage_quota_exceeded)
    expect((err as Error).message).not.toBe('storage_quota_exceeded')
  })

  it('not_connected 哨兵原样抛出，不翻译（调用方按这段文本分支）', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(errorResponse(400, { code: 'not_connected' })),
    )

    const err = await postSse('/files/search/', {}, () => {}).catch((e: Error) => e)

    expect((err as Error).message).toBe('not_connected')
  })

  it('message 优先于 code：后端给了中文就用后端那句', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(errorResponse(413, {
        code: 'storage_quota_exceeded',
        message: '后端中文提示',
      })),
    )

    const err = await postSse('/files/download/', {}, () => {}).catch((e: Error) => e)

    expect((err as Error).message).toBe('后端中文提示')
  })
})

describe('postSse 2xx：正常放行', () => {
  it('不抛错，data 行照常 JSON.parse 后交给 onData', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(streamResponse('data: {"a":1}\n\n')))
    const onData = vi.fn()

    await expect(postSse('/files/download/', {}, onData)).resolves.toBeUndefined()

    expect(onData).toHaveBeenCalledTimes(1)
    expect(onData).toHaveBeenCalledWith({ a: 1 })
  })
})
