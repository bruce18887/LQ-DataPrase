import { describe, expect, it } from 'vitest'

import { ERROR_CODE_MAP, formatError, parseBlobError } from '../../src/utils/error'

describe('ERROR_CODE_MAP', () => {
  it('键为 snake_case 机器码，值为非空中文提示', () => {
    for (const [code, text] of Object.entries(ERROR_CODE_MAP)) {
      expect(code).toMatch(/^[a-z][a-z0-9_]*$/)
      expect(text.length).toBeGreaterThan(0)
      expect(/[一-龥]/.test(text)).toBe(true)
    }
  })

  it('后端在用的高频守卫码都有映射（漏加会让界面裸显英文码）', () => {
    for (const code of ['no_valid_params', 'no_site_column', 'no_data', 'no_serial_column', 'out_of_memory']) {
      expect(ERROR_CODE_MAP[code]).toBeTruthy()
    }
  })

  it('准入与限流码有映射（503 server_busy / 429 throttled）', () => {
    // 文案与后端信封同源：apps/common/exceptions.py 的 CODE_TABLE
    expect(ERROR_CODE_MAP.server_busy).toBe('服务器繁忙，请稍后重试')
    expect(ERROR_CODE_MAP.throttled).toBe('请求过于频繁，请稍后再试')
  })

  it('全排除空态码有中文映射', () => {
    expect(ERROR_CODE_MAP.empty_exclusions).toBe('排除后没有剩余数据，请调整或清除排除规则')
  })

  it('作业配额码有中文映射（与 apps/jobs/views.py::_active_job_limit_error 同义）', () => {
    // 后端原文带具体上限数字（`…已达上限（{per_user}）…`），映射表拿不到该数，
    // 只保「已达上限 + 稍后重试」这层语义。裸显机器码才算回归。
    expect(ERROR_CODE_MAP.job_quota_exceeded).toBe(
      '当前账号排队/运行中的作业已达上限，请等待完成后再提交',
    )
  })

  it('存储配额码有中文映射（与 apps/personal/quota.py 同源）', () => {
    // 413 信封的 used / quota 两个具体数字在响应体里，映射表只给出处置建议。
    expect(ERROR_CODE_MAP.storage_quota_exceeded).toBe(
      '存储空间已用尽，请联系管理员调整配额或清理数据',
    )
  })
})

describe('formatError', () => {
  const resp = (data: unknown) => ({ response: { data } })

  it('非对象错误回退 fallback', () => {
    expect(formatError(null)).toBe('请求失败')
    expect(formatError('boom')).toBe('请求失败')
    expect(formatError('boom', '自定义')).toBe('自定义')
  })

  it('无 response 视为连接层错误而不是「请求失败」', () => {
    expect(formatError({ message: 'Network Error' })).toBe('无法连接服务器，请检查网络')
  })

  it('提取优先级 message > detail > code', () => {
    expect(formatError(resp({ message: '甲', detail: '乙', code: 'no_data' }))).toBe('甲')
    expect(formatError(resp({ detail: '乙', code: 'no_data' }))).toBe('乙')
    expect(formatError(resp({ code: 'no_data' }))).toBe('没有数据')
  })

  it('未知码原样返回；遗留 error 键不再参与取值（后端已统一为 code）', () => {
    expect(formatError(resp({ code: 'brand_new_code' }))).toBe('brand_new_code')
    expect(
      formatError({ message: '上游挂了', response: { data: { error: 'no_data' } } }),
    ).toBe('上游挂了')
  })

  it('字段校验形态取第一条并带上字段名', () => {
    expect(formatError(resp({ filename: ['该字段不能为空。'] }))).toBe('filename: 该字段不能为空。')
  })

  it('data 为空对象时退回 err.message', () => {
    expect(formatError({ message: '上游挂了', response: { data: {} } })).toBe('上游挂了')
  })
})

describe('formatError：arraybuffer 错误体（作业提交的 responseType）', () => {
  // 作业提交/下载走 responseType:'arraybuffer'（api/jobs.ts），失败时 axios 把后端
  // 那份 {code,message,detail} 原样留成 ArrayBuffer。不解包的话同步逻辑读不到任何键，
  // 用户只看到英文 `Request failed with status code 429` —— 这条分支就是在钉这个洞。
  const abResp = (body: string, message?: string) => ({
    message,
    response: { data: new TextEncoder().encode(body).buffer },
  })
  const QUOTA = '当前账号排队/运行中的作业已达上限，请等待完成后再提交'

  it('解开 JSON 后取后端 message（429 配额拒绝不再裸显英文）', () => {
    expect(
      formatError(
        abResp(
          JSON.stringify({ code: 'job_quota_exceeded', message: QUOTA, detail: null }),
          'Request failed with status code 429',
        ),
      ),
    ).toBe(QUOTA)
  })

  it('只有 code 时查 ERROR_CODE_MAP（与 JSON 响应同一条回退链）', () => {
    expect(
      formatError(abResp(JSON.stringify({ code: 'server_busy' }), 'Request failed with status code 503')),
    ).toBe(ERROR_CODE_MAP.server_busy)
  })

  it('不是 JSON（如 <html>502</html>）时退回 err.message / fallback，不抛', () => {
    expect(formatError(abResp('<html>502</html>', 'Request failed with status code 502'))).toBe(
      'Request failed with status code 502',
    )
    expect(formatError(abResp('<html>502</html>'), '自定义')).toBe('自定义')
  })
})

describe('parseBlobError', () => {
  const blobResp = (body: string) => ({
    response: { data: new Blob([body], { type: 'application/json' }) },
  })

  it('blob 包着的 JSON 错误体能解出文案', async () => {
    expect(await parseBlobError(blobResp(JSON.stringify({ message: '磁盘满' })))).toBe('磁盘满')
    expect(
      await parseBlobError(blobResp(JSON.stringify({ code: 'no_valid_files' }))),
    ).toBe('没有有效文件')
  })

  it('非 blob / 非 JSON / 无文案一律 null，交回 formatError 兜底', async () => {
    expect(await parseBlobError({ response: { data: 'text' } })).toBeNull()
    expect(await parseBlobError(blobResp('<html>502</html>'))).toBeNull()
    expect(await parseBlobError(blobResp(JSON.stringify({ detail: '' })))).toBeNull()
    expect(await parseBlobError(undefined)).toBeNull()
  })
})
