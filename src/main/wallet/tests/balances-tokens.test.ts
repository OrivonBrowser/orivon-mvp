import { describe, expect, it } from 'vitest'
import { bytesToHex, decodeFunctionData, encodeFunctionResult, hexToBytes, parseAbi } from 'viem'
import { MAX_ADDRESSES, emptyTriageState } from '../../../wallet/address-groups.js'
import { MULTICALL3 } from '../../../wallet/eth/eth-token-calls.js'
import { pinnedTokensOf } from '../../../wallet/eth/tokens.js'
import { BUCKET_CAPACITY } from '../../standards/standard-router.js'
import { createWalletBalances } from '../balances.js'
import type { BalanceDeps, BalanceQuery, CryptoCode, NodeRef } from '../balances.js'

const LIGHT_CLIENT = 'builtin-ethereum'
const THIRD = 'third-party-node'
const PAYING_SITE = 'https://shop.eth'
const multicall = parseAbi(['function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[] returnData)'])

const addressOf = (code: CryptoCode, index: number): string => code === 'ETH_0_1' ? `0x${index.toString(16).padStart(40, '0')}` : `bc1q${String(index)}`
const indexOfAddress = (address: string): number => Number.parseInt(address.slice(2), 16)
const hex = (value: number): string => `0x${value.toString(16)}`

/** The answer of an honest Multicall3: each owner holds `scale` times its index plus one. */
function answerFor (data: Uint8Array, scale: number): { data: Uint8Array, revert: null, offchainLookup: null } {
  const decoded = decodeFunctionData({ abi: multicall, data: bytesToHex(data) })
  const calls = decoded.args[0] as readonly { callData: string }[]
  const result = calls.map((call) => ({ success: true, returnData: `0x${((indexOfAddress(`0x${call.callData.slice(-40)}`) + 1) * scale).toString(16).padStart(64, '0')}` as const }))
  return { data: hexToBytes(encodeFunctionResult({ abi: multicall, functionName: 'aggregate3', result })), revert: null, offchainLookup: null }
}

interface Options {
  readonly nodes?: readonly NodeRef[]
  /** Answers a `call` to Multicall3 made through the router; throws to fail. */
  readonly call?: (data: Uint8Array, provider: string | undefined, calls: number) => unknown
  readonly proven?: boolean
}

function harness (options: Options = {}) {
  const clock = { now: 1_000_000 }
  const routed: Array<{ principal: string, code: string, fn: string, provider?: string, onBehalfOf?: string }> = []
  const proven: Array<{ fn: string, args: readonly unknown[], network?: string, caller: string, onBehalfOf?: string }> = []
  const derived: Array<[CryptoCode, number]> = []
  const buckets = new Map<string, number>()
  const nodes = options.nodes ?? [{ id: THIRD, name: 'Their node' }]
  const deps: BalanceDeps = {
    // The light client alone answers a test network's code, as the one row that provides it does.
    nodesFor: (code) => code === 'ETH_NET_0_1' ? nodes : code === 'BTC_NET_0_1' ? [] : nodes.filter((node) => node.id === LIGHT_CLIENT),
    callInternal: (async (principal: string, code: string, fn: string, args: readonly unknown[], callOptions: { provider?: string, onBehalfOf?: string }) => {
      // The router's meter: an internal call that serves a site draws on a bucket of its own per principal, site and module code.
      if (callOptions.onBehalfOf !== undefined) {
        const key = `${principal}\n${callOptions.onBehalfOf}\n${code.replace(/_READONLY$/, '')}`
        const used = (buckets.get(key) ?? 0) + 1
        buckets.set(key, used)
        if (used > BUCKET_CAPACITY) throw Object.assign(new Error('limit'), { code: 'limit' })
      }
      routed.push({ principal, code, fn, ...(callOptions.provider === undefined ? {} : { provider: callOptions.provider }), ...(callOptions.onBehalfOf === undefined ? {} : { onBehalfOf: callOptions.onBehalfOf }) })
      if (fn === 'price') return { price: '3000', at: 1, sources: 1 }
      if (fn === 'getBalance') return hex(indexOfAddress(args[0] as string) + 1)
      if (fn === 'call') {
        const transaction = args[0] as { to: string, data: Uint8Array }
        expect(transaction.to).toBe(MULTICALL3)
        const calls = routed.filter((entry) => entry.fn === 'call').length
        return options.call !== undefined ? options.call(transaction.data, callOptions.provider, calls) : answerFor(transaction.data, 10)
      }
      throw new Error(`unexpected ${fn}`)
    }) as BalanceDeps['callInternal'],
    // Every Ethereum read is a proven read of the node it names: the light client says it proved the answer, any other node says nothing of it.
    provenRead: async (fn, args, readOptions) => {
      if (readOptions.provider !== LIGHT_CLIENT) {
        const value = await (deps.callInternal as unknown as (...call: unknown[]) => Promise<unknown>)(readOptions.caller, 'ETH_NET_0_1_READONLY', fn, args, { provider: readOptions.provider, ...(readOptions.onBehalfOf === undefined ? {} : { onBehalfOf: readOptions.onBehalfOf }) })
        return { value, proven: false }
      }
      proven.push({ fn, args, caller: readOptions.caller, ...(readOptions.onBehalfOf === undefined ? {} : { onBehalfOf: readOptions.onBehalfOf }), ...(readOptions.network === undefined ? {} : { network: readOptions.network }) })
      if (fn === 'getBalance') return { value: hex(indexOfAddress(args[0] as string) + 1), proven: true }
      const transaction = args[0] as { data: Uint8Array }
      return { value: answerFor(transaction.data, 10), proven: options.proven ?? true }
    },
    levelOf: () => null,
    now: () => clock.now
  }
  const balances = createWalletBalances(deps)
  const query = (overrides: Partial<BalanceQuery> = {}): BalanceQuery => ({
    principal: 'internal:payments',
    onBehalfOf: PAYING_SITE,
    accountKey: 'builtin:orivon-mnemonic\nmain',
    network: 'mainnet',
    tokens: true,
    triage: emptyTriageState(),
    derive: async (code, index) => { derived.push([code, index]); return addressOf(code, index) },
    ...overrides
  })
  return { balances, routed, proven, derived, clock, query }
}

const SUM = (count: number, scale: number): bigint => BigInt((count * (count + 1) / 2) * scale)

describe('reading the pinned tokens with the balances', () => {
  it('asks each pinned token of mainnet once, for every main address, in one batched call', async () => {
    const h = harness()
    await h.balances.read(h.query())
    const calls = h.routed.filter((entry) => entry.fn === 'call')
    expect(calls).toHaveLength(pinnedTokensOf(1).length)
    const tokens = h.balances.peekTokens({ accountKey: h.query().accountKey, network: 'mainnet' })
    expect(Object.keys(tokens)).toEqual(['USDC', 'USDT', 'DAI', 'WETH'])
    for (const balance of Object.values(tokens)) expect(balance).toEqual({ state: 'ready', units: SUM(MAX_ADDRESSES, 10), badge: { kind: 'node', name: 'Their node', level: null } })
  })

  it('never answers limit for a cold payment read over twenty addresses and every pinned token', async () => {
    const h = harness()
    await expect(h.balances.read(h.query())).resolves.toBeDefined()
    const metered = h.routed.filter((entry) => entry.onBehalfOf === PAYING_SITE && entry.code.startsWith('ETH_NET_0_1'))
    expect(metered.length).toBeGreaterThan(MAX_ADDRESSES)
    expect(metered.length).toBeLessThan(BUCKET_CAPACITY)
    const tokens = h.balances.peekTokens({ accountKey: h.query().accountKey, network: 'mainnet' })
    expect(Object.values(tokens).every((balance) => balance.state === 'ready')).toBe(true)
  })

  it('makes one burst for a popover read and a payment read within the cache time', async () => {
    const h = harness()
    await h.balances.read(h.query({ principal: 'internal:wallet', onBehalfOf: undefined as unknown as string, tokens: false }))
    const afterPopover = h.routed.length
    expect(afterPopover).toBeGreaterThanOrEqual(MAX_ADDRESSES)
    h.clock.now += 5_000
    await h.balances.read(h.query())
    const added = h.routed.slice(afterPopover)
    expect(added.filter((entry) => entry.fn === 'getBalance')).toHaveLength(0)
    expect(added.filter((entry) => entry.fn === 'call')).toHaveLength(pinnedTokensOf(1).length)
    h.clock.now += 5_000
    const before = h.routed.length
    await h.balances.read(h.query())
    await h.balances.read(h.query({ principal: 'internal:wallet', tokens: false }))
    expect(h.routed).toHaveLength(before)
  })

  it('waits for a read in flight instead of repeating its addresses, and lets a plain read join the wide one', async () => {
    const h = harness()
    const plain = h.balances.read(h.query({ tokens: false, principal: 'internal:wallet' }))
    const wide = h.balances.read(h.query())
    const joined = h.balances.read(h.query({ tokens: false, principal: 'internal:wallet' }))
    await Promise.all([plain, wide, joined])
    expect(h.derived.filter(([code]) => code === 'ETH_0_1')).toHaveLength(MAX_ADDRESSES)
    expect(h.routed.filter((entry) => entry.fn === 'getBalance')).toHaveLength(MAX_ADDRESSES)
  })

  it('reads as the payments principal, naming the paying site, and calls a proven answer verified', async () => {
    const h = harness({ nodes: [{ id: LIGHT_CLIENT, name: 'Orivon light client' }] })
    await h.balances.read(h.query())
    expect(h.proven.length).toBeGreaterThan(0)
    expect(h.proven.every((call) => call.caller === 'internal:payments' && call.onBehalfOf === PAYING_SITE)).toBe(true)
    const tokens = h.balances.peekTokens({ accountKey: h.query().accountKey, network: 'mainnet' })
    expect(tokens['USDC']).toMatchObject({ state: 'ready', badge: { kind: 'verified' } })
  })

  it('does not call a token verified when the light client did not prove the answer', async () => {
    const h = harness({ nodes: [{ id: LIGHT_CLIENT, name: 'Orivon light client' }], proven: false })
    await h.balances.read(h.query())
    expect(h.balances.peekTokens({ accountKey: h.query().accountKey, network: 'mainnet' })['USDC']).toMatchObject({ state: 'ready', badge: { kind: 'node' } })
  })

  it('reads USDC alone on Sepolia through the built-in client, and nothing on Hoodi', async () => {
    const h = harness({ nodes: [{ id: LIGHT_CLIENT, name: 'Orivon light client' }, { id: THIRD, name: 'Their node' }] })
    await h.balances.read(h.query({ network: 'sepolia' }))
    const asked = h.proven.filter((call) => call.fn === 'call')
    expect(asked).toHaveLength(1)
    expect(asked[0]?.network).toBe('sepolia')
    expect(Object.keys(h.balances.peekTokens({ accountKey: h.query().accountKey, network: 'sepolia' }))).toEqual(['USDC'])
    const hoodi = harness()
    await hoodi.balances.read(hoodi.query({ network: 'hoodi' }))
    expect(hoodi.routed.filter((entry) => entry.fn === 'call')).toHaveLength(0)
    expect(hoodi.balances.peekTokens({ accountKey: hoodi.query().accountKey, network: 'hoodi' })).toEqual({})
  })

  it('walks to the next node when one cannot answer a token, and labels the node that did', async () => {
    const h = harness({
      nodes: [{ id: 'first', name: 'First' }, { id: THIRD, name: 'Their node' }],
      call: (data, provider) => {
        if (provider === 'first') throw new Error('down')
        return answerFor(data, 1)
      }
    })
    await h.balances.read(h.query())
    expect(h.balances.peekTokens({ accountKey: h.query().accountKey, network: 'mainnet' })['DAI']).toMatchObject({ state: 'ready', units: SUM(MAX_ADDRESSES, 1), badge: { kind: 'node', name: 'Their node' } })
  })

  it('reads a token as none when the answer is not a batch of balances, and does not show a partial one', async () => {
    const h = harness({ call: () => ({ data: Uint8Array.of(1, 2, 3), revert: null, offchainLookup: null }) })
    await h.balances.read(h.query())
    expect(Object.values(h.balances.peekTokens({ accountKey: h.query().accountKey, network: 'mainnet' })).every((balance) => balance.state === 'none')).toBe(true)
  })

  it('reads nothing of a token when the popover asks, and shows pending before any read', async () => {
    const h = harness()
    expect(h.balances.peekTokens({ accountKey: h.query().accountKey, network: 'mainnet' })['USDC']).toEqual({ state: 'pending' })
    await h.balances.read(h.query({ principal: 'internal:wallet', tokens: false }))
    expect(h.routed.filter((entry) => entry.fn === 'call')).toHaveLength(0)
  })

  it('asks again after the cache time has passed', async () => {
    const h = harness()
    await h.balances.read(h.query())
    h.clock.now += 31_000
    await h.balances.read(h.query())
    expect(h.routed.filter((entry) => entry.fn === 'call')).toHaveLength(2 * pinnedTokensOf(1).length)
  })
})
