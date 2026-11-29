import { describe, expect, it } from 'vitest'
import { UPLOAD_TIMEOUT_MS } from '../../src/utils/uploadLimits'

describe('upload timeout', () => {
  it('is at least 10 minutes so 150MB uploads survive', () => {
    expect(UPLOAD_TIMEOUT_MS).toBeGreaterThanOrEqual(10 * 60 * 1000)
  })
})
