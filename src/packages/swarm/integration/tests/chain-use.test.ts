import { describe, expect, it, vi } from 'vitest'
import { createNodeChain } from '../chain-use.js'

describe('the node\'s chain over the package\'s own call', () => {
  it('answers a read of the chain by asking the chain\'s code, and nothing the node was not allowed to ask', async () => {
    const call = vi.fn(async () => 45_000_000)
    const chain = createNodeChain(call)
    expect(await chain.answer('blockNumber', [], new AbortController().signal)).toEqual({ ok: true, value: 45_000_000 })
    expect(call).toHaveBeenCalledWith('GNOSIS_NET_0_1', 'blockNumber', [], expect.any(AbortSignal))
    expect(await chain.answer('anythingElse', [], new AbortController().signal)).toEqual({ ok: false, failure: 'invalid' })
    expect(call).toHaveBeenCalledTimes(1)
    expect(chain.counts()['blockNumber']).toEqual({ ok: 1 })
    expect(chain.counts()['other']).toEqual({ invalid: 1 })
  })

  it('reads a failed call as its code, and any other failure as unavailable', async () => {
    const chain = createNodeChain(async () => { throw Object.assign(new Error('late'), { code: 'timeout' }) })
    expect(await chain.answer('blockNumber', [], new AbortController().signal)).toEqual({ ok: false, failure: 'timeout' })
    const odd = createNodeChain(async () => { throw new Error('no code') })
    expect(await odd.answer('blockNumber', [], new AbortController().signal)).toEqual({ ok: false, failure: 'unavailable' })
  })

  it('sends no transaction while no purchase has opened the gate, and never reaches the chain with it', async () => {
    const call = vi.fn(async () => '0xhash')
    const chain = createNodeChain(call)
    expect(await chain.answer('sendRawTransaction', ['0x02f8'], new AbortController().signal)).toEqual({ ok: false, failure: 'denied' })
    expect(call).not.toHaveBeenCalled()
    expect(Object.values(chain.gate.counts().refused).reduce((sum, count) => sum + count, 0)).toBe(1)
    expect(chain.gate.counts().allowed).toBe(0)
  })
})
