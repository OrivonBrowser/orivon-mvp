import { describe, expect, it } from 'vitest'
import type { IntegrationCallContext, IntegrationImplementation } from '../../../contracts/index.js'
import { readDeclaredLegs } from '../../../payments/declared-legs.js'
import { readSteps } from '../../../payments/facilitator-steps.js'
import { PINNED_TOKENS } from '../../../wallet/eth/tokens.js'
import { createOfficialRegistry } from '../../../standards/official/index.js'
import { ETHEREUM_CODE, SWAP_LEGS } from '../integration/declaration.js'
import { MAINNET } from '../integration/contracts.js'
import { createSwapRow, QUOTE_LIFETIME_MS, TOKEN_QUOTE_LIFETIME_MS } from '../integration/swap-row.js'
import { node, single } from './uniswap-node.js'
import type { Asked, Pools } from './uniswap-node.js'

const NOW = 1_800_000_000_000
const PAYEE = '0x2222222222222222222222222222222222222222'
const ONE_THIRD = 5n * 10n ** 17n
const registry = createOfficialRegistry()
const token = (symbol: string): string => PINNED_TOKENS.find((entry) => entry.chainId === 1 && entry.symbol === symbol)?.contract ?? ''
const asset = (name: string): { standard: string, asset: string } => ({ standard: 'ETH_0_1', asset: name })
const request = (from: string, to = 'USDC', amount = '1500000000') => ({ from: asset(from), to: asset(to), amount })
const prices: Pools = (key) => key === single(token('WETH'), token('USDC'), 500) || key === single(token('DAI'), token('USDC'), 500) ? ONE_THIRD : undefined

interface World { pools: Pools, chainId: number, proven: boolean, handle: boolean }

function rig (over: Partial<World> = {}) {
  const world: World = { pools: prices, chainId: 1, proven: true, handle: true, ...over }
  const asked: Asked[] = []
  const used: unknown[] = []
  const context = {
    use: async (code: string, options: unknown) => {
      used.push([code, options])
      if (!world.handle) return null
      return {
        chainId: async () => ({ value: world.chainId, proven: world.proven }),
        call: async ({ to, data }: { to: string, data: Uint8Array }) => ({ value: { data: await node((key) => world.pools(key), asked)(to, data) }, proven: world.proven })
      }
    }
  } as unknown as IntegrationCallContext
  const row: IntegrationImplementation = createSwapRow({ refusal: (reason: string) => Object.assign(new Error(reason), { code: 'invalid' }) } as never, () => NOW)
  const call = async (fn: string, ...args: unknown[]): Promise<any> => {
    const answer = await (row[fn] as (...given: unknown[]) => Promise<unknown>)(context, ...args)
    expect(registry.checkResult('FACILITATOR_0_2', fn, answer), fn).toMatchObject({ ok: true })
    return answer
  }
  return { world, asked, used, call }
}

const quoted = async (r: ReturnType<typeof rig>, from = 'ETH') => (await r.call('quote', request(from))).legs[0]

describe('a quote', () => {
  it('prices every route in one read of the person\'s node, asked with proof only, and states the leg with the gas of each signature', async () => {
    const r = rig()
    const leg = await quoted(r)
    expect(r.used).toEqual([[ETHEREUM_CODE, { proof: 'only' }]])
    expect(r.asked).toHaveLength(1)
    expect(leg).toMatchObject({ mechanism: 'swap', input: '502500000000000000', output: '1500000000', target: MAINNET.router, custody: 'none', whoCanStop: ['nobody'], contracts: [MAINNET.router], steps: 1, gas: [700_000], expiresAt: NOW + QUOTE_LIFETIME_MS, fee: { asset: asset('ETH'), amount: '0' } })
    const tokens = await quoted(r, 'DAI')
    expect(tokens).toMatchObject({ steps: 3, gas: [150_000, 150_000, 700_000], expiresAt: NOW + TOKEN_QUOTE_LIFETIME_MS })
    expect(tokens.contracts).toContain(token('DAI'))
  })

  it('names the router it sends to, and for a token the token itself and Permit2, and no other contract', async () => {
    const r = rig()
    expect((await quoted(r)).contracts).toEqual([MAINNET.router])
    expect((await quoted(r, 'DAI')).contracts).toEqual([MAINNET.router, token('DAI'), '0x000000000022D473030F116dDEE9F6B43aC78BA3'])
  })

  it('declares only routes the browser can offer', () => {
    expect(readDeclaredLegs(SWAP_LEGS).ok).toBe(true)
    expect(SWAP_LEGS).toHaveLength(7)
  })

  it.each([
    ['no pool prices the amount', { pools: () => undefined }],
    ['the answer is not proven', { proven: false }],
    ['the nodes serve another chain', { chainId: 11_155_111 }],
    ['no node answers', { handle: false }]
  ])('offers nothing when %s', async (_name, over) => {
    expect(await rig(over).call('quote', request('ETH'))).toEqual({ legs: [] })
  })

  it('offers nothing for a pair it does not swap, an amount of nothing, or a quote asked by what is spent', async () => {
    const r = rig()
    expect(await r.call('quote', request('USDC'))).toEqual({ legs: [] })
    expect(await r.call('quote', request('ETH', 'USDC', '0'))).toEqual({ legs: [] })
    expect(await r.call('quote', { from: asset('ETH'), to: asset('USDC'), spend: '1' })).toEqual({ legs: [] })
    expect(r.asked).toHaveLength(0)
  })

  it('puts nothing of the person in the read', async () => {
    const r = rig()
    await quoted(r)
    expect(JSON.stringify(r.asked)).not.toContain(PAYEE.slice(2))
  })
})

describe('checking a later leg\'s payee', () => {
  it('says why one could not give the funds back, and reads nothing to do so', async () => {
    const r = rig()
    const leg = await quoted(r)
    const before = r.asked.length
    expect(await r.call('check', leg, PAYEE)).toEqual({})
    expect((await r.call('check', leg, token('USDC'))).refused).toMatch(/token contract/)
    expect((await r.call('check', { ...leg, mechanism: 'transfer' }, PAYEE)).refused).toMatch(/not a leg/)
    expect(r.asked).toHaveLength(before)
  })
})

describe('preparing a leg', () => {
  it('keeps the numbers the person confirmed and writes steps the browser accepts for Ether', async () => {
    const r = rig()
    const leg = await quoted(r)
    const prepared = await r.call('prepare', leg, { destination: PAYEE })
    expect(prepared).toMatchObject({ input: leg.input, output: leg.output, fee: leg.fee, target: MAINNET.router })
    expect(prepared.steps).toHaveLength(1)
    expect(prepared.steps[0]).toMatchObject({ kind: 'sign', standard: 'ETH_0_1', request: { chainId: 1, to: MAINNET.router, value: leg.input } })
    expect(readSteps(prepared.steps, { from: { code: 'ETH_0_1', asset: 'ETH' }, input: BigInt(leg.input), contracts: leg.contracts, signs: leg.steps, until: Number.MAX_SAFE_INTEGER })).toMatchObject({ ok: true })
  })

  it('writes the two approvals and the router call for a token, none above what was confirmed and none without a limit', async () => {
    const r = rig()
    const leg = await quoted(r, 'DAI')
    const { steps } = await r.call('prepare', leg, { destination: PAYEE })
    expect(steps.map((step: any) => step.request.value)).toEqual(['0', '0', '0'])
    expect(steps.map((step: any) => step.request.to)).toEqual([token('DAI'), '0x000000000022D473030F116dDEE9F6B43aC78BA3', MAINNET.router])
    for (const step of steps) expect(step.request.data).not.toContain('f'.repeat(40))
  })

  it('wraps no more than the fresh price with its margin when the price fell, and no more than the confirmed limit', async () => {
    const r = rig()
    const leg = await quoted(r)
    r.world.pools = (key) => key === single(token('WETH'), token('USDC'), 500) ? ONE_THIRD / 2n : undefined
    const { steps } = await r.call('prepare', leg, { destination: PAYEE })
    expect(steps[0].request.value).toBe('251250000000000000')
    r.world.pools = (key) => key === single(token('WETH'), token('USDC'), 500) ? BigInt(leg.input) : undefined
    expect((await r.call('prepare', leg, { destination: PAYEE })).steps[0].request.value).toBe(leg.input)
  })

  it('refuses when the price has moved past the limit that was confirmed, and is unavailable when nothing is priced', async () => {
    const r = rig()
    const leg = await quoted(r)
    r.world.pools = (key) => key === single(token('WETH'), token('USDC'), 500) ? BigInt(leg.input) + 1n : undefined
    await expect(r.call('prepare', leg, { destination: PAYEE })).rejects.toMatchObject({ code: 'unavailable', message: expect.stringContaining('moved past the limit') })
    r.world.pools = () => undefined
    await expect(r.call('prepare', leg, { destination: PAYEE })).rejects.toMatchObject({ code: 'unavailable' })
  })

  it('refuses a payee that could not give the funds back, a quote that has ended and a leg it did not quote', async () => {
    const r = rig()
    const leg = await quoted(r)
    await expect(r.call('prepare', leg, { destination: token('USDC') })).rejects.toMatchObject({ code: 'invalid' })
    await expect(r.call('prepare', { ...leg, expiresAt: NOW }, { destination: PAYEE })).rejects.toMatchObject({ code: 'unavailable', message: expect.stringContaining('has ended') })
    for (const other of [{ ...leg, mechanism: 'transfer' }, { ...leg, target: PAYEE }, { ...leg, target: undefined }, { ...leg, to: asset('WETH') }, { ...leg, input: '0' }]) {
      await expect(r.call('prepare', other, { destination: PAYEE })).rejects.toMatchObject({ code: 'invalid' })
    }
  })
})

describe('after the deposit', () => {
  it('has nothing to say and no later step', async () => {
    const r = rig()
    expect(await r.call('status', `0x${'ab'.repeat(32)}`)).toEqual({ state: 'waiting' })
    await expect(r.call('next', `0x${'ab'.repeat(32)}`, '', { address: 'bc1q', feeRate: 1 })).rejects.toMatchObject({ code: 'invalid' })
  })
})
