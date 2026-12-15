import { describe, expect, it, vi } from 'vitest'
import type { Session } from 'electron'

vi.mock('../web-request-compose.js', () => ({ composeWebRequest: () => Promise.reject(new Error('the chain could not answer')) }))

const { webRequestOwnerFor } = await import('../web-request-owner.js')

describe('a request the chain of handlers could not answer', () => {
  it('is cancelled, never let through, whichever handler it was for', async () => {
    const onBeforeRequest = vi.fn()
    const session = { webRequest: { onBeforeRequest, onBeforeSendHeaders: vi.fn(), onHeadersReceived: vi.fn() } } as unknown as Session
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      webRequestOwnerFor(session).onBeforeRequest(0, { urls: ['<all_urls>'] }, () => true, (_details, current) => current)
      const listener = onBeforeRequest.mock.calls.at(-1)?.[1] as (details: { url: string }, callback: (result: object) => void) => void
      const callback = vi.fn()
      listener({ url: 'https://a.example/' }, callback)
      await new Promise((resolve) => { setImmediate(resolve) })
      expect(callback).toHaveBeenCalledTimes(1)
      expect(callback).toHaveBeenCalledWith({ cancel: true })
      expect(errorSpy).toHaveBeenCalled()
    } finally {
      errorSpy.mockRestore()
    }
  })
})
