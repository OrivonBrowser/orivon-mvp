import { afterEach, describe, expect, it, vi } from 'vitest'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import type { UseCall } from '../../../broker/use-contracts.js'
import { createStandardRouter } from '../../standards/standard-router.js'
import type { CodeProvider, ProviderContext, ServedParties } from '../../standards/standard-router.js'
import { createNetReads, READ_WINDOW_MS, READS_PER_SITE, WALLET_PRINCIPAL } from '../net-reads.js'
import type { NetReads } from '../net-reads.js'

const SITE = 'https://shop.example'
const OTHER = 'https://other.example'

/** A router whose ETH_0_1 provider hands its context to `use`, and whose network providers record what they are asked. */
function harness (clock: { now: number } = { now: 1_000_000 }, routedApp: (origin: string) => boolean = () => false) {
  const asked: Array<{ code: string, fn: string }> = []
  const served: Array<ServedParties | undefined> = []
  const holder: { router: ReturnType<typeof createStandardRouter> | undefined } = { router: undefined }
  const network = (code: string, answer: (fn: string) => unknown): CodeProvider => ({ id: `net-${code}`, name: code, where: 'test', codes: [code], call: async (moduleCode, fn, _args, context) => { asked.push({ code: moduleCode, fn }); served.push(holder.router?.partiesOf(context)); return answer(fn) } })
  const eth = network('ETH_NET_0_1', (fn) => (fn === 'chainId' ? 1 : fn === 'sendRawTransaction' ? `0x${'ab'.repeat(32)}` : null))
  const btc = network('BTC_NET_0_1', (fn) => {
    if (fn === 'getTransaction') return { raw: new Uint8Array([1, 2, 3]), height: null, confirmations: 0 }
    if (fn === 'estimateFees') return { fastest: 9, fast: 6, normal: 4, economy: 1 }
    if (fn === 'getUTXOs') return [{ txid: 'a'.repeat(64), index: 0, sats: 1000, height: 5 }]
    if (fn === 'broadcastTransaction') return 'b'.repeat(64)
    return null
  })
  let work: (context: ProviderContext) => Promise<unknown> = async () => null
  const wallet: CodeProvider = { id: 'wallet', name: 'wallet', where: 'test', codes: ['ETH_0_1'], call: async (_code, _fn, _args, context) => await work(context) }
  const providers = [wallet, eth, btc]
  const router = createStandardRouter({
    registry: createStandardRegistry(OFFICIAL_MODULES).asView(),
    providers: { providersFor: (code) => providers.filter((provider) => provider.codes.includes(code)), coreFor: () => [] },
    now: () => clock.now
  })
  holder.router = router
  const reads: NetReads = createNetReads({ callInternal: (...call) => router.callInternal(...call), now: () => clock.now, routedApp })
  const inside = async <T>(run: (context: ProviderContext) => Promise<T>, signal: AbortSignal = new AbortController().signal): Promise<T> => {
    let result: T | undefined
    work = async (context) => { result = await run(context); return [] }
    const call: UseCall = { caller: SITE, depth: 1, deadlineAt: clock.now + 60_000, code: 'ETH_0_1', fn: 'getAddresses', args: [] }
    await router.forBroker.call(call, signal)
    return result as T
  }
  return { asked, served, reads, router, inside, clock }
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
    await expect(inside(async (context) => await reads.eth(context, { caller: SITE })('chainId', []))).resolves.toBe(1)
    await expect(inside(async (context) => await reads.transaction(context, { caller: SITE })('00'.repeat(32)))).resolves.toEqual(new Uint8Array([1, 2, 3]))
    expect(asked).toEqual([{ code: 'ETH_NET_0_1', fn: 'chainId' }, { code: 'BTC_NET_0_1', fn: 'getTransaction' }])
    expect(WALLET_PRINCIPAL).toBe('internal:wallet')
  })

  it('are made inside the chain of the site an integration serves: the root of the chain is the site\'s, not the integration\'s', async () => {
    const { reads, inside, served } = harness()
    const integration = 'integration:https://middle.example#middle'
    await inside(async (context) => await reads.eth(context, { caller: integration, root: SITE, onBehalfOf: SITE, sender: 7 })('chainId', []))
    await inside(async (context) => await reads.transaction(context, { caller: integration, root: SITE, onBehalfOf: SITE, sender: 7 })('00'.repeat(32)))
    expect(served).toHaveLength(2)
    for (const parties of served) expect(parties).toMatchObject({ caller: WALLET_PRINCIPAL, root: SITE, onBehalfOf: SITE, sender: 7 })
  })

  it('cannot reach a function that moves coins: the router refuses it before any provider is asked', async () => {
    const { reads, inside, asked, router } = harness()
    expect(await inside(async (context) => await codeOf(reads.eth(context, { caller: SITE })('sendRawTransaction', ['0x00'])))).toBe('invalid')
    expect(await inside(async (context) => await codeOf(router.callInternal(WALLET_PRINCIPAL, 'BTC_NET_0_1_READONLY', 'broadcastTransaction', ['00'], { parent: context })))).toBe('invalid')
    expect(await inside(async (context) => await codeOf(router.callInternal(WALLET_PRINCIPAL, 'ETH_NET_0_1_READONLY', 'sendRawTransaction', ['0x00'], { parent: context })))).toBe('invalid')
    expect(asked).toEqual([])
  })

  it('are counted for each site, so one site cannot spend another\'s reads', async () => {
    const { reads, inside, clock } = harness()
    const many = async (site: string, count: number): Promise<string[]> => await inside(async (context) => {
      const codes: string[] = []
      // The router's own bucket now meters these reads too; the clock moves so that only the wallet's per-site cap is reached.
      for (let at = 0; at < count; at += 1) {
        if (at % 32 === 31) clock.now += 4_000
        codes.push(await codeOf(reads.eth(context, { caller: site })('chainId', [])))
      }
      return codes
    })
    const first = await many(SITE, READS_PER_SITE + 3)
    expect(first.filter((code) => code === 'resolved')).toHaveLength(READS_PER_SITE)
    expect(first.slice(READS_PER_SITE)).toEqual(['limit', 'limit', 'limit'])
    expect(await many(OTHER, 2)).toEqual(['resolved', 'resolved'])
    clock.now += READ_WINDOW_MS
    expect(await many(SITE, 1)).toEqual(['resolved'])
  })

  it('count the funding-transaction read of a payment for the caller it serves alone, as the Bitcoin Crypto\'s own reads are counted for the Crypto and the site', async () => {
    const { reads, inside, clock } = harness()
    const many = async (site: string, count: number): Promise<string[]> => await inside(async (context) => {
      const codes: string[] = []
      for (let at = 0; at < count; at += 1) {
        if (at % 32 === 31) clock.now += 4_000
        codes.push(await codeOf(reads.transaction(context, { caller: site })('00'.repeat(32))))
      }
      return codes
    })
    const first = await many(SITE, READS_PER_SITE + 2)
    expect(first.filter((code) => code === 'resolved')).toHaveLength(READS_PER_SITE)
    expect(first.slice(READS_PER_SITE)).toEqual(['limit', 'limit'])
    expect(await many(OTHER, 2)).toEqual(['resolved', 'resolved'])
  })

  it('are not made for a call nobody waits for', async () => {
    const { reads, inside, asked } = harness()
    expect(await inside(async (context) => {
      const stopped = new AbortController()
      stopped.abort()
      return await codeOf(reads.eth({ ...context, signal: stopped.signal }, { caller: SITE })('chainId', []))
    })).toBe('closed')
    expect(asked).toEqual([])
  })

  it('give the fees and the coins of an address for a payment the wallet builds, and cannot reach the broadcast', async () => {
    const { reads, inside, asked } = harness()
    await expect(inside(async (context) => await reads.btc(context, { caller: SITE })('estimateFees', []))).resolves.toEqual({ fastest: 9, fast: 6, normal: 4, economy: 1 })
    await expect(inside(async (context) => await reads.btc(context, { caller: SITE })('getUTXOs', ['bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4']))).resolves.toEqual([{ txid: 'a'.repeat(64), index: 0, sats: 1000, height: 5 }])
    expect(await inside(async (context) => await codeOf(reads.btc(context, { caller: SITE })('broadcastTransaction', [new Uint8Array([2, 0, 0, 0])])))).toBe('invalid')
    expect(asked).toEqual([{ code: 'BTC_NET_0_1', fn: 'estimateFees' }, { code: 'BTC_NET_0_1', fn: 'getUTXOs' }])
  })

  it('send a signed transaction through the full Bitcoin code as the wallet\'s own caller, counted against the site it serves', async () => {
    const { reads, inside, asked, served } = harness()
    await expect(inside(async (context) => await reads.broadcast(context, { caller: SITE, sender: 7 })(new Uint8Array([2, 0, 0, 0])))).resolves.toBe('b'.repeat(64))
    expect(asked).toEqual([{ code: 'BTC_NET_0_1', fn: 'broadcastTransaction' }])
    expect(served[0]).toMatchObject({ caller: WALLET_PRINCIPAL, onBehalfOf: SITE, sender: 7 })
    const { reads: capped, inside: within, clock } = harness()
    const sent = await within(async (context) => {
      const codes: string[] = []
      for (let at = 0; at < READS_PER_SITE + 1; at += 1) {
        if (at % 32 === 31) clock.now += 4_000
        codes.push(await codeOf(capped.broadcast(context, { caller: SITE })(new Uint8Array([2]))))
      }
      return codes
    })
    expect(sent.at(-1)).toBe('limit')
  })

  it('give a funding transaction as bytes', async () => {
    const { reads, inside } = harness()
    expect(await inside(async (context) => await reads.transaction(context, { caller: SITE })('zz'))).toEqual(new Uint8Array([1, 2, 3]))
  })

  it('are made on behalf of the site and the tab that asked, so the nodes route them as that site', async () => {
    const { reads, inside, served } = harness()
    await inside(async (context) => await reads.eth(context, { caller: SITE, sender: 7 })('chainId', []))
    expect(served).toHaveLength(1)
    expect(served[0]).toMatchObject({ caller: WALLET_PRINCIPAL, onBehalfOf: SITE, sender: 7 })
  })

  it('are refused, with no provider asked, for an app the person routed through a tunnel', async () => {
    const { reads, inside, asked } = harness(undefined, (origin) => origin === SITE)
    expect(await inside(async (context) => await codeOf(reads.eth(context, { caller: SITE })('chainId', [])))).toBe('unavailable')
    expect(await inside(async (context) => await codeOf(reads.transaction(context, { caller: SITE })('zz')))).toBe('unavailable')
    expect(await inside(async (context) => await codeOf(reads.eth(context, { caller: 'internal:wallet', onBehalfOf: SITE })('chainId', [])))).toBe('unavailable')
    expect(asked).toEqual([])
  })
})

describe('the reads and the send of a series the person confirmed', () => {
  it('are made after the call that asked has ended, as the wallet\'s own caller on the site\'s behalf and tab, the send through the full code', async () => {
    const { reads, asked, served } = harness()
    const net = reads.series({ caller: SITE, sender: 7 })
    const signal = new AbortController().signal
    await expect(net.read('chainId', [], signal)).resolves.toBe(1)
    await expect(net.send(new Uint8Array([2, 0]), signal)).resolves.toBe(`0x${'ab'.repeat(32)}`)
    expect(asked).toEqual([{ code: 'ETH_NET_0_1', fn: 'chainId' }, { code: 'ETH_NET_0_1', fn: 'sendRawTransaction' }])
    expect(served[0]).toMatchObject({ caller: WALLET_PRINCIPAL, onBehalfOf: SITE, sender: 7 })
    expect(served[1]).toMatchObject({ caller: WALLET_PRINCIPAL, onBehalfOf: SITE, sender: 7 })
  })

  it('read through the read-only code, so a read cannot send', async () => {
    const { reads, asked } = harness()
    const net = reads.series({ caller: SITE })
    const signal = new AbortController().signal
    expect(await codeOf(net.read('sendRawTransaction', [new Uint8Array([2])], signal))).toBe('invalid')
    expect(asked).toEqual([])
  })

  it('are not counted in the site\'s reads of a call, which stay as many as they were', async () => {
    const { reads, inside, clock } = harness()
    const net = reads.series({ caller: SITE })
    const signal = new AbortController().signal
    for (let at = 0; at < READS_PER_SITE * 2; at += 1) {
      if (at % 32 === 31) clock.now += 4_000
      await net.read('chainId', [], signal)
    }
    const counted = await inside(async (context) => {
      const codes: string[] = []
      for (let at = 0; at < READS_PER_SITE + 1; at += 1) {
        if (at % 32 === 31) clock.now += 4_000
        codes.push(await codeOf(reads.eth(context, { caller: SITE })('chainId', [])))
      }
      return codes
    })
    expect(counted.filter((code) => code === 'resolved')).toHaveLength(READS_PER_SITE)
  })

  it('are refused with no provider asked for an app routed through a tunnel, and for an answer nobody waits for', async () => {
    const { reads, asked } = harness(undefined, (origin) => origin === SITE)
    expect(await codeOf(reads.series({ caller: SITE }).read('chainId', [], new AbortController().signal))).toBe('unavailable')
    const open = harness()
    const stopped = new AbortController()
    stopped.abort()
    expect(await codeOf(open.reads.series({ caller: SITE }).send(new Uint8Array([2]), stopped.signal))).toBe('closed')
    expect(asked).toEqual([])
    expect(open.asked).toEqual([])
  })
})

describe('a read that ends unavailable', () => {
  afterEach(() => { vi.restoreAllMocks() })
  const never = new AbortController().signal
  const readsOver = (callInternal: (...call: unknown[]) => Promise<unknown>, routedApp: (origin: string) => boolean = () => false): NetReads => createNetReads({ callInternal: callInternal as never, now: () => 1_000_000, routedApp })

  it('says which read it was, for the report, in fixed words that name the code and the function and no site', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const reads = readsOver(async () => { throw Object.assign(new Error('nothing answers'), { code: 'unavailable' }) })
    expect(await codeOf(reads.series({ caller: SITE }).read('chainId', [], never))).toBe('unavailable')
    expect(warn.mock.calls.map((call) => String(call[0]))).toEqual(['[wallet] a read of ETH_NET_0_1_READONLY.chainId ended unavailable'])
  })

  it('says nothing of a read that ended any other way, and answers as before', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const reads = readsOver(async () => { throw Object.assign(new Error('late'), { code: 'timeout' }) })
    expect(await codeOf(reads.series({ caller: SITE }).read('chainId', [], never))).toBe('timeout')
    expect(warn).not.toHaveBeenCalled()
  })

  it('says a read refused for an app routed through a tunnel, and a send answered with no hash', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await codeOf(readsOver(async () => 1, () => true).series({ caller: SITE }).read('chainId', [], never))).toBe('unavailable')
    expect(await codeOf(readsOver(async () => null).series({ caller: SITE }).send(new Uint8Array([1]), never))).toBe('unavailable')
    expect(warn.mock.calls.map((call) => String(call[0]))).toEqual([
      '[wallet] a read of the nodes was refused for an app the person routed through a tunnel',
      '[wallet] a send of ETH_NET_0_1 was answered with no hash'
    ])
  })
})
