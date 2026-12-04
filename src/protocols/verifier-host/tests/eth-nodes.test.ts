import { describe, expect, it } from 'vitest'
import { HELIOS } from '../../resolution/records.js'
import type { Eip1193Provider } from '../../resolution/eth-net-selection.js'
import { createEthNodes } from '../eth-nodes.js'
import type { EthProviderEntry, FromHost } from '../protocol.js'

const helios: Eip1193Provider = { request: async () => 'helios' }
const node = (handle: string, name = 'dRPC'): EthProviderEntry => ({ kind: 'node', handle, name })
const order = (nodes: ReturnType<typeof createEthNodes>, light?: Eip1193Provider): string[] => nodes.selection(light)({ host: 'bisq.eth' }).map((entry) => entry.id)

describe('the Ethereum nodes the host asks, in the person\'s order', () => {
  it('is the light client alone until main says otherwise', () => {
    const nodes = createEthNodes(undefined, () => {})
    expect(order(nodes, helios)).toEqual(['helios'])
    expect(nodes.hasNodes()).toBe(false)
    expect(nodes.heliosFirst()).toBe(true)
  })

  it('holds the order main gave at start, and follows a change of it at once', () => {
    const nodes = createEthNodes([node('n1'), { kind: 'helios' }], () => {})
    expect(order(nodes, helios)).toEqual(['n1', 'helios'])
    expect(nodes.hasNodes()).toBe(true)
    expect(nodes.heliosFirst()).toBe(false)
    nodes.set([{ kind: 'helios' }, node('n1')])
    expect(order(nodes, helios)).toEqual(['helios', 'n1'])
    expect(nodes.heliosFirst()).toBe(true)
    nodes.set([{ kind: 'helios' }])
    expect(nodes.hasNodes()).toBe(false)
  })

  it('makes the light client the in-process entry and a node an entry that is unproven and follows offchain lookups itself', () => {
    const entries = createEthNodes([node('n1'), { kind: 'helios' }], () => {}).selection(helios)({ host: 'bisq.eth' })
    expect(entries[0]).toMatchObject({ id: 'n1', name: 'dRPC', proven: false, followsOffchain: 'each-record' })
    expect(entries[1]).toMatchObject({ id: 'helios', name: HELIOS.provider, proven: true })
    expect(entries[1]?.provider).toBe(helios)
    expect(entries[1]).not.toHaveProperty('followsOffchain')
  })

  it('makes the light client an entry that follows offchain lookups itself when it is handed the request that fetches them, and never otherwise', () => {
    const entries = createEthNodes([node('n1'), { kind: 'helios' }], () => {}).selection(helios, async () => '0x')({ host: 'bisq.eth' })
    expect(entries[0]).toMatchObject({ id: 'n1', followsOffchain: 'each-record' })
    expect(entries[1]).toMatchObject({ id: 'helios', proven: true, followsOffchain: 'whole-call' })
    expect(entries[1]?.provider).not.toBe(helios)
  })

  it('leaves the light client out of the order where it does not run', () => {
    const nodes = createEthNodes([node('n1'), { kind: 'helios' }], () => {})
    expect(order(nodes)).toEqual(['n1'])
  })

  it('asks a node on behalf of the load of the name being resolved', async () => {
    const posted: FromHost[] = []
    const nodes = createEthNodes([node('n1')], (message) => { posted.push(message) })
    const [entry] = nodes.selection(undefined)({ host: 'bisq.eth' })
    entry?.provider.request({ method: 'eth_getBlockByNumber', params: ['latest', false] }).catch(() => {})
    expect(posted).toMatchObject([{ type: 'code-call', provider: 'n1', onBehalfOf: 'load of bisq.eth', fn: 'getBlock' }])
  })

  it('takes of what main sends only well-formed nodes, each once, and no more than a list may hold', () => {
    const nodes = createEthNodes(undefined, () => {})
    const bad: unknown[] = [
      null, 'x', { kind: 'other' }, { kind: 'node', handle: 'UPPER', name: 'x' }, { kind: 'node', handle: '', name: 'x' }, { kind: 'node', handle: 'a'.repeat(33), name: 'x' },
      { kind: 'node', handle: 'ok', name: '' }, { kind: 'node', handle: 'ok2', name: 'n'.repeat(65) }, { kind: 'node', handle: 'ok3', name: 7 }
    ]
    nodes.set([...bad, node('a'), node('a', 'again'), { kind: 'helios' }, { kind: 'helios' }] as EthProviderEntry[])
    expect(order(nodes, helios)).toEqual(['a', 'helios'])
    nodes.set(Array.from({ length: 40 }, (_, index) => node(`n${String(index)}`)))
    expect(order(nodes, helios)).toHaveLength(16)
  })

  it('passes main\'s replies on to the asker of the calls', async () => {
    const posted: FromHost[] = []
    const nodes = createEthNodes([node('n1')], (message) => { posted.push(message) })
    const pending = nodes.asker.ask({ fn: 'getBlock', args: ['latest'], provider: 'n1', onBehalfOf: 'load of bisq.eth', deadlineMs: 1000 })
    const call = posted[0] as Extract<FromHost, { type: 'code-call' }>
    nodes.asker.reply({ type: 'code-reply', id: call.id, ok: true, value: { number: 1 } })
    await expect(pending).resolves.toEqual({ number: 1 })
  })

  it('keeps the state main gives a node, so its failure is worded by it, and drops a state it does not know', async () => {
    const nodes = createEthNodes([{ kind: 'node', handle: 'a', name: 'A', state: 'syncing' }, { kind: 'node', handle: 'b', name: 'B', state: 'broken' as never }], (message) => {
      if (message.type === 'code-call') queueMicrotask(() => { nodes.asker.reply({ type: 'code-reply', id: message.id, ok: false, code: 'unavailable' }) })
    })
    const [a, b] = nodes.selection(undefined)({ host: 'x.eth' })
    await expect(a?.provider.request({ method: 'eth_getBlockByNumber', params: ['latest'] })).rejects.toMatchObject({ failure: 'not-synced', message: 'your Ethereum node, A, is still syncing' })
    await expect(b?.provider.request({ method: 'eth_getBlockByNumber', params: ['latest'] })).rejects.toMatchObject({ failure: 'unavailable' })
  })
})
