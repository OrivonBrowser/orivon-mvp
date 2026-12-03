import { describe, expect, it } from 'vitest'
import { ResolutionError } from '../../resolution/records.js'
import type { NameResolver } from '../../resolution/providers.js'
import { reportingEthWait, whileAskingEthereum } from '../eth-wait.js'
import type { StepReport } from '../../resolution/progress.js'
import { createFixtureResolver } from '../fixture-resolver.js'
import type { FromHost } from '../protocol.js'

const CID = 'bafybeiczdb3ssfsyyhhgvxwrkkqndv45umiz6vov46l4hvxukyolejbcgi'

function posts (): { sent: FromHost[], post: (message: FromHost) => void } {
  const sent: FromHost[] = []
  return { sent, post: (message) => { sent.push(message) } }
}

const states = (sent: readonly FromHost[]): string[] => sent.map((m) => (m.type === 'code-wait' ? `${m.state} ${m.code} ${m.onBehalfOf}` : m.type))

describe('the wait on Ethereum a resolution reports', () => {
  it('reports a start and an end around the work, paired by one id', async () => {
    const { sent, post } = posts()
    await expect(whileAskingEthereum(post, 'bisq.eth', async () => 7)).resolves.toBe(7)
    expect(states(sent)).toEqual(['start ETH_NET_0_1_READONLY load of bisq.eth', 'end ETH_NET_0_1_READONLY load of bisq.eth'])
    expect(sent[0]).toMatchObject({ id: (sent[1] as { id: number }).id })
  })

  it('reports the end when the work fails', async () => {
    const { sent, post } = posts()
    await expect(whileAskingEthereum(post, 'bisq.eth', async () => { throw new Error('down') })).rejects.toThrow('down')
    expect(states(sent)).toEqual(['start ETH_NET_0_1_READONLY load of bisq.eth', 'end ETH_NET_0_1_READONLY load of bisq.eth'])
  })

  it('gives each wait its own id', async () => {
    const { sent, post } = posts()
    await whileAskingEthereum(post, 'a.eth', async () => 1)
    await whileAskingEthereum(post, 'b.eth', async () => 1)
    const ids = sent.map((m) => (m as { id: number }).id)
    expect(new Set(ids).size).toBe(2)
  })

  it('reports nothing while the predicate says another reports the wait, and reads the predicate at each resolution', async () => {
    const { sent, post } = posts()
    let reporting = false
    const inner: NameResolver = { id: 'ens', namespaces: ['.eth'], resolve: async () => [] }
    const resolver = reportingEthWait(inner, post, () => reporting)
    await resolver.resolve('a.eth')
    expect(sent).toEqual([])
    reporting = true
    await resolver.resolve('b.eth')
    expect(states(sent)).toEqual(['start ETH_NET_0_1_READONLY load of b.eth', 'end ETH_NET_0_1_READONLY load of b.eth'])
  })

  it('hands the resolver the report of its step, whether or not it reports the wait', async () => {
    const { post } = posts()
    const seen: (StepReport | undefined)[] = []
    const inner: NameResolver = { id: 'ens', namespaces: ['.eth'], resolve: async (_name, _signal, report) => { seen.push(report); return [] } }
    const report: StepReport = () => {}
    let reporting = true
    const resolver = reportingEthWait(inner, post, () => reporting)
    await resolver.resolve('a.eth', undefined, report)
    reporting = false
    await resolver.resolve('b.eth', undefined, report)
    expect(seen).toEqual([report, report])
  })

  it('wraps a resolver so each resolution is a wait, and keeps its answer and its failure', async () => {
    const { sent, post } = posts()
    const inner: NameResolver = { id: 'ens', namespaces: ['.eth'], resolve: async (name) => { if (name === 'no.eth') throw new ResolutionError('not-found', 'no'); return [] } }
    const resolver = reportingEthWait(inner, post)
    expect(resolver.id).toBe('ens')
    await expect(resolver.resolve('a.eth')).resolves.toEqual([])
    await expect(resolver.resolve('no.eth')).rejects.toMatchObject({ failure: 'not-found' })
    expect(states(sent)).toEqual([
      'start ETH_NET_0_1_READONLY load of a.eth', 'end ETH_NET_0_1_READONLY load of a.eth',
      'start ETH_NET_0_1_READONLY load of no.eth', 'end ETH_NET_0_1_READONLY load of no.eth'
    ])
  })
})

describe('a fixture name that carries delayMs', () => {
  it('waits that long with the wait on Ethereum reported meanwhile, and answers after', async () => {
    const { sent, post } = posts()
    const resolver = createFixtureResolver({ 'slow.eth': { contenthash: `ipfs://${CID}`, delayMs: '40' } }, '.eth', post)
    const pending = resolver.resolve('slow.eth')
    expect(states(sent)).toEqual(['start ETH_NET_0_1_READONLY load of slow.eth'])
    const started = Date.now()
    const records = await pending
    expect(Date.now() - started).toBeGreaterThanOrEqual(30)
    expect(records.map((r) => r.type)).toEqual(['contenthash'])
    expect(states(sent)).toEqual(['start ETH_NET_0_1_READONLY load of slow.eth', 'end ETH_NET_0_1_READONLY load of slow.eth'])
  })

  it('ends the wait when the load is cancelled', async () => {
    const { sent, post } = posts()
    const resolver = createFixtureResolver({ 'slow.eth': { contenthash: `ipfs://${CID}`, delayMs: '30000' } }, '.eth', post)
    const cancel = new AbortController()
    const pending = resolver.resolve('slow.eth', cancel.signal)
    cancel.abort(new Error('closed'))
    await expect(pending).rejects.toThrow('closed')
    expect(states(sent).at(-1)).toBe('end ETH_NET_0_1_READONLY load of slow.eth')
  })

  it('reports nothing for a fixture name without a delay', async () => {
    const { sent, post } = posts()
    await createFixtureResolver({ 'fast.eth': `ipfs://${CID}` }, '.eth', post).resolve('fast.eth')
    expect(sent).toEqual([])
  })

  it.each(['-1', '1.5', 'soon', '30001', '123456', ''])('refuses a delayMs of %j', (delayMs) => {
    expect(() => createFixtureResolver({ 'slow.eth': { contenthash: `ipfs://${CID}`, delayMs } })).toThrow(/delayMs/)
  })
})
