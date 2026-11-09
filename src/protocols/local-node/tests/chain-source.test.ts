import { describe, expect, it } from 'vitest'
import { MAX_CHAIN_ARG_BYTES, MAX_CHAIN_DATA_BYTES } from '../chain-limits.js'
import { createParentChain } from '../chain-source.js'
import type { ParentChannel } from '../route-source.js'
import type { FromNode, ToNode } from '../protocol.js'

function channel (): { link: ParentChannel, posted: FromNode[], send: (message: ToNode) => void } {
  const posted: FromNode[] = []
  const listeners: Array<(message: ToNode) => void> = []
  return { link: { post: (message) => { posted.push(message) }, listen: (listener) => { listeners.push(listener) } }, posted, send: (message) => { for (const listener of listeners) listener(message) } }
}

const live = (): AbortSignal => new AbortController().signal

describe('the process\'s way to the chain', () => {
  it('posts the call with an id of its own and answers with what main replied under that id', async () => {
    const { link, posted, send } = channel()
    const ask = createParentChain(link)
    const first = ask('blockNumber', [], live())
    const second = ask('getBalance', ['0xab'], live())
    expect(posted).toEqual([{ type: 'chain-call', id: 1, fn: 'blockNumber', args: [] }, { type: 'chain-call', id: 2, fn: 'getBalance', args: ['0xab'] }])
    send({ type: 'chain-reply', id: 2, ok: true, value: '0x1' })
    send({ type: 'chain-reply', id: 1, ok: false, failure: 'unavailable' })
    expect(await second).toEqual({ ok: true, value: '0x1' })
    expect(await first).toEqual({ ok: false, failure: 'unavailable' })
  })

  it('reads a failure main spells in a way it does not know as unavailable', async () => {
    const { link, send } = channel()
    const answer = createParentChain(link)('chainId', [], live())
    send({ type: 'chain-reply', id: 1, ok: false, failure: 'melted' as 'unavailable' })
    expect(await answer).toEqual({ ok: false, failure: 'unavailable' })
  })

  it('answers closed at once to a call whose answer is no longer wanted, and drops the reply that comes later', async () => {
    const { link, posted, send } = channel()
    const ask = createParentChain(link)
    const controller = new AbortController()
    const answer = ask('blockNumber', [], controller.signal)
    controller.abort()
    expect(await answer).toEqual({ ok: false, failure: 'closed' })
    send({ type: 'chain-reply', id: 1, ok: true, value: 5 })
    const next = ask('blockNumber', [], live())
    send({ type: 'chain-reply', id: 2, ok: true, value: 6 })
    expect(await next).toEqual({ ok: true, value: 6 })
    expect(posted).toHaveLength(2)
  })

  it('posts nothing for a call whose arguments are over the bound, and answers it invalid at once, so main never has to hold it', async () => {
    const { link, posted, send } = channel()
    const ask = createParentChain(link)
    for (const args of [[new Uint8Array(MAX_CHAIN_ARG_BYTES + 1)], ['x'.repeat(MAX_CHAIN_ARG_BYTES + 1)], [{ data: new Uint8Array(MAX_CHAIN_ARG_BYTES) }], [new Uint8Array(100_000), new Uint8Array(100_000)]]) {
      expect(await ask('call', args, live())).toEqual({ ok: false, failure: 'invalid' })
    }
    expect(posted).toEqual([])
    const fine = ask('call', [{ data: new Uint8Array(MAX_CHAIN_DATA_BYTES) }], live())
    expect(posted).toHaveLength(1)
    send({ type: 'chain-reply', id: 1, ok: true, value: '0x' })
    expect(await fine).toEqual({ ok: true, value: '0x' })
  })

  it('posts nothing for a call that is already not wanted', async () => {
    const { link, posted } = channel()
    const gone = AbortSignal.abort()
    expect(await createParentChain(link)('blockNumber', [], gone)).toEqual({ ok: false, failure: 'closed' })
    expect(posted).toEqual([])
  })

  it('ignores a reply that names no call, and every other message', async () => {
    const { link, send } = channel()
    const answer = createParentChain(link)('blockNumber', [], live())
    send({ type: 'chain-reply', id: 99, ok: true, value: 1 })
    send({ type: 'route-reset' })
    send({ type: 'route', id: 1, refusal: 'no' })
    send({ type: 'chain-reply', id: 1, ok: true, value: 7 })
    expect(await answer).toEqual({ ok: true, value: 7 })
  })
})
