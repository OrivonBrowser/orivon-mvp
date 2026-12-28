import { expect, it, vi } from 'vitest'
import type { ToIntegration } from '../../../integrations/host-protocol.js'
import { createRowFetches } from '../channel-row-fetch.js'

it('answers a read of a call that has already ended as closed, and still takes the failure of its fetch', async () => {
  const lost = vi.fn()
  process.on('unhandledRejection', lost)
  try {
    const sent: ToIntegration[] = []
    const endpoint = { name: 'Files', origin: 'https://files.example', fetch: async () => { throw new Error('no answer') } }
    const reads = createRowFetches({ send: (message) => { sent.push(message); return true }, callOf: () => ({ endpoint, ended: AbortSignal.abort(), deadlineAt: Infinity }), takeToken: () => true, strike: () => {}, closing: new AbortController().signal, now: Date.now })
    reads.handle({ type: 'row-fetch', id: 1, serving: 1, path: '/a' })
    await vi.waitFor(() => { expect(sent).toEqual([{ type: 'row-fetched', id: 1, ok: false, code: 'closed' }]) })
    await new Promise<void>((resolve) => { setImmediate(resolve) })
    expect(lost).not.toHaveBeenCalled()
  } finally {
    process.off('unhandledRejection', lost)
  }
})
