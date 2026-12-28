import { describe, expect, it, vi } from 'vitest'
import { createHostCallSeam } from '../dev-integration-calls.js'

function seamOver (callInternal: (...call: unknown[]) => Promise<unknown>): ReturnType<typeof createHostCallSeam> {
  return createHostCallSeam({
    router: { callInternal, partiesOf: () => undefined } as never,
    providers: { add: () => {}, remove: () => {}, order: () => {} } as never,
    tracker: { list: () => [] } as never,
    channels: () => undefined
  })
}

describe('a routed call of a test build', () => {
  it('is made as the browser, and asks for the proof when the request says so, as the wallet\'s reads do', async () => {
    const callInternal = vi.fn(async (..._call: unknown[]) => ({ value: '0x1', proven: false }))
    const answer = await seamOver(callInternal).routed({ code: 'SEPOLIA_NET_0_1_READONLY', fn: 'getBalance', args: ['0xa1'], proof: 'with' })
    expect(answer).toMatchObject({ ok: true, value: { value: '0x1', proven: false } })
    expect(callInternal).toHaveBeenCalledWith('internal:browser', 'SEPOLIA_NET_0_1_READONLY', 'getBalance', ['0xa1'], expect.objectContaining({ proof: 'with' }))
  })

  it('asks for no proof unless the request says so, so the answer is the plain value', async () => {
    const callInternal = vi.fn(async (..._call: unknown[]) => '0x1')
    const answer = await seamOver(callInternal).routed({ code: 'ETH_NET_0_1_READONLY', fn: 'chainId', args: [] })
    expect(answer).toMatchObject({ ok: true, value: '0x1' })
    expect(callInternal.mock.calls[0]?.[4]).not.toHaveProperty('proof')
  })

  it('tells the code a refusal ended with, as a page that asked would be told', async () => {
    const callInternal = vi.fn(async (..._call: unknown[]) => { throw Object.assign(new Error('no provider can answer this call now'), { code: 'unavailable' }) })
    expect(await seamOver(callInternal).routed({ code: 'HOODI_NET_0_1_READONLY', fn: 'chainId', args: [] })).toMatchObject({ ok: false, code: 'unavailable', message: 'no provider can answer this call now' })
  })
})
