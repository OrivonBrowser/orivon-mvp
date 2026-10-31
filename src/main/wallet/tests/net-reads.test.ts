import { describe, expect, it } from 'vitest'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import type { UseCall } from '../../../broker/use-contracts.js'
import { createStandardRouter } from '../../standards/standard-router.js'
import type { CodeProvider, ProviderContext } from '../../standards/standard-router.js'
import { createNetReads, READ_WINDOW_MS, READS_PER_SITE, WALLET_PRINCIPAL } from '../net-reads.js'
import type { NetReads } from '../net-reads.js'

const SITE = 'https://shop.example'
const OTHER = 'https://other.example'

/** A router whose ETH_0_1 provider hands its context to `use`, and whose network providers record what they are asked. */
function harness (clock: { now: number } = { now: 1_000_000 }) {
  const asked: Array<{ code: string, fn: string }> = []
  const network = (code: string, answer: (fn: string) => unknown): CodeProvider => ({ id: `net-${code}`, name: code, where: 'test', codes: [code], call: async (moduleCode, fn) => { asked.push({ code: moduleCode, fn }); return answer(fn) } })
  const eth = network('ETH_NET_0_1', (fn) => (fn === 'chainId' ? 1 : null))
  const btc = network('BTC_NET_0_1', (fn) => (fn === 'getTransaction' ? { raw: new Uint8Array([1, 2, 3]), height: null, confirmations: 0 } : null))
  let work: (context: ProviderContext) => Promise<unknown> = async () => null
  const wallet: CodeProvider = { id: 'wallet', name: 'wallet', where: 'test', codes: ['ETH_0_1'], call: async (_code, _fn, _args, context) => await work(context) }
  const providers = [wallet, eth, btc]
  const router = createStandardRouter({
    registry: createStandardRegistry(OFFICIAL_MODULES).asView(),
    providers: { providersFor: (code) => providers.filter((provider) => provider.codes.includes(code)), coreFor: () => [] },
    now: () => clock.now
  })
  const reads: NetReads = createNetReads({ callInternal: (...call) => router.callInternal(...call), now: () => clock.now })
  const inside = async <T>(run: (context: ProviderContext) => Promise<T>, signal: AbortSignal = new AbortController().signal): Promise<T> => {
    let result: T | undefined
    work = async (context) => { result = await run(context); return [] }
    const call: UseCall = { caller: SITE, depth: 1, deadlineAt: clock.now + 60_000, code: 'ETH_0_1', fn: 'getAddresses', args: [] }
    await router.forBroker.call(call, signal)
    return result as T
  }
  return { asked, reads, router, inside, clock }
}

const codeOf = async (work: Promise<unknown>): Promise<string> => {
  try {
    await work
    return 'resolved'
  } catch (error) {
    return (error as { code?: string }).code ?? 'unknown'
  }
}

describe('the reads a Crypto makes while it prepares', () => {
  it('go to the read-only codes as the wallet\'s own caller, inside the call they serve', async () => {
    const { reads, inside, asked } = harness()
    await expect(inside(async (context) => await reads.eth(context, SITE)('chainId', []))).resolves.toBe(1)
    await expect(inside(async (context) => await reads.transaction(context, SITE)('00'.repeat(32)))).resolves.toEqual(new Uint8Array([1, 2, 3]))
    expect(asked).toEqual([{ code: 'ETH_NET_0_1', fn: 'chainId' }, { code: 'BTC_NET_0_1', fn: 'getTransaction' }])
    expect(WALLET_PRINCIPAL).toBe('internal:wallet')
  })

  it('cannot reach a function that moves coins: the router refuses it before any provider is asked', async () => {
    const { reads, inside, asked, router } = harness()
    expect(await inside(async (context) => await codeOf(reads.eth(context, SITE)('sendRawTransaction', ['0x00'])))).toBe('invalid')
    expect(await inside(async (context) => await codeOf(router.callInternal(WALLET_PRINCIPAL, 'BTC_NET_0_1_READONLY', 'broadcastTransaction', ['00'], { parent: context })))).toBe('invalid')
    expect(await inside(async (context) => await codeOf(router.callInternal(WALLET_PRINCIPAL, 'ETH_NET_0_1_READONLY', 'sendRawTransaction', ['0x00'], { parent: context })))).toBe('invalid')
    expect(asked).toEqual([])
  })

  it('are counted for each site, so one site cannot spend another\'s reads', async () => {
    const { reads, inside, clock } = harness()
    const many = async (site: string, count: number): Promise<string[]> => await inside(async (context) => {
      const codes: string[] = []
      for (let at = 0; at < count; at += 1) codes.push(await codeOf(reads.eth(context, site)('chainId', [])))
      return codes
    })
    const first = await many(SITE, READS_PER_SITE + 3)
    expect(first.filter((code) => code === 'resolved')).toHaveLength(READS_PER_SITE)
    expect(first.slice(READS_PER_SITE)).toEqual(['limit', 'limit', 'limit'])
    expect(await many(OTHER, 2)).toEqual(['resolved', 'resolved'])
    clock.now += READ_WINDOW_MS
    expect(await many(SITE, 1)).toEqual(['resolved'])
  })

  it('are not made for a call nobody waits for', async () => {
    const { reads, inside, asked } = harness()
    expect(await inside(async (context) => {
      const stopped = new AbortController()
      stopped.abort()
      return await codeOf(reads.eth({ ...context, signal: stopped.signal }, SITE)('chainId', []))
    })).toBe('closed')
    expect(asked).toEqual([])
  })

  it('give a funding transaction as bytes', async () => {
    const { reads, inside } = harness()
    expect(await inside(async (context) => await reads.transaction(context, SITE)('zz'))).toEqual(new Uint8Array([1, 2, 3]))
  })
})
