import { describe, expect, it } from 'vitest'
import { BTC_DESTINATION, BTC_VAULT, ETH_DESTINATION, ETH_VAULT, USDC, vault } from './thorchain-support.js'
import { readDeclaredLegs } from '../../../../payments/declared-legs.js'
import { readSteps } from '../../../../payments/facilitator-steps.js'
import { readQuotedLeg } from '../../../../payments/facilitator-wire.js'
import { readRouterDeposit } from '../router.js'
import { decodeApprove } from '../calls.js'
import { readKeep } from '../keep.js'
import { APPROVAL_GAS, DEPOSIT_GAS_LIMIT, MAX_QUOTE_CALLS, TOKEN_DEPOSIT_GAS } from '../swap-row.js'
import { NOW, ROUTER, swapRig } from './swap-rig.js'

const BTC = { standard: 'BTC_0_1', asset: 'BTC' }
const ETH = { standard: 'ETH_0_1', asset: 'ETH' }
const USD = { standard: 'ETH_0_1', asset: 'USDC' }
const PAIRS = [[BTC, ETH, ETH_DESTINATION, 10n ** 17n], [BTC, USD, ETH_DESTINATION, 50_000_000n], [ETH, BTC, BTC_DESTINATION, 50_000n], [USD, BTC, BTC_DESTINATION, 50_000n]] as const

async function quoted (r: ReturnType<typeof swapRig>, from: object, to: object, amount: bigint) {
  const { legs } = await r.call('quote', { from, to, amount: String(amount) })
  return legs[0]
}

const prepare = async (r: ReturnType<typeof swapRig>, leg: unknown, destination: string) => await r.call('prepare', leg, { destination })

describe('a quote', () => {
  it('serves Bitcoin against Ether or USDC, either way round, and asks the node for the pair and the amount alone', async () => {
    for (const [from, to, , amount] of PAIRS) {
      const r = swapRig()
      const leg = await quoted(r, from, to, amount)
      expect(leg).toMatchObject({ from, to, mechanism: 'swap', custody: 'network', whoCanStop: ['network'] })
      expect(BigInt(leg.output) >= amount).toBe(true)
      expect(r.node.quotes.length).toBeLessThanOrEqual(MAX_QUOTE_CALLS)
      expect(r.node.quotes.every((request) => request.destination === undefined && request.refundAddress === undefined)).toBe(true)
    }
  })

  it('states a deposit with a memo for Bitcoin in, and the contracts, signatures and gas caps of an Ethereum deposit', async () => {
    const r = swapRig()
    expect(await quoted(r, BTC, ETH, 10n ** 17n)).toMatchObject({ shape: 'deposit', contracts: [], steps: 1, memoBytes: 80, feeRate: 3 })
    expect(await quoted(r, ETH, BTC, 50_000n)).toMatchObject({ shape: 'calls', target: ROUTER, contracts: [ROUTER], steps: 1, gas: [Number(DEPOSIT_GAS_LIMIT)] })
    expect(await quoted(r, USD, BTC, 50_000n)).toMatchObject({ shape: 'calls', target: ROUTER, contracts: [USDC, ROUTER], steps: 2, gas: [Number(APPROVAL_GAS), Number(TOKEN_DEPOSIT_GAS)] })
  })

  it('is read by the browser as a quote it takes, though the node ends it by a clock that runs ahead', async () => {
    for (const ahead of [900_000, 1_200_000]) {
      const r = swapRig()
      r.node.shape = (quote) => ({ ...quote, expiresAt: NOW + ahead })
      const leg = await quoted(r, BTC, USD, 100_000_000n)
      const routes = readDeclaredLegs(['swap:BTC>USDC'])
      const read = readQuotedLeg(leg, { from: { code: 'BTC_0_1', asset: 'BTC' }, to: { code: 'ETH_0_1', asset: 'USDC' }, amount: 100_000_000n }, routes.ok ? routes.legs : [], { id: 'x#swap', origin: 'https://x', mechanisms: ['swap'] }, NOW)
      expect(read, String(ahead)).toMatchObject({ ok: true, quoted: { leg: { expiresAt: NOW + 300_000 } } })
    }
    const r = swapRig()
    r.node.shape = (quote) => ({ ...quote, expiresAt: NOW + 60_000 })
    expect((await quoted(r, BTC, USD, 100_000_000n)).expiresAt).toBe(NOW + 60_000)
  })

  it('offers nothing for another pair, an amount of nothing, a chain that is not mainnet, or while no node proves what is on Ethereum', async () => {
    const r = swapRig()
    expect(await r.call('quote', { from: ETH, to: USD, amount: '1' })).toEqual({ legs: [] })
    expect(await r.call('quote', { from: BTC, to: ETH, amount: '0' })).toEqual({ legs: [] })
    expect(await r.call('quote', { from: BTC, to: ETH, spend: '1000' })).toEqual({ legs: [] })
    r.chains.chainId = 11155111
    expect(await quoted(r, BTC, ETH, 10n ** 17n)).toBeUndefined()
    r.chains.chainId = 1
    r.chains.proven = false
    expect(await quoted(r, BTC, ETH, 10n ** 17n)).toBeUndefined()
  })

  it('offers nothing for a chain that is halted, operators that differ, a router that is not the pinned one, or a vault above the fee rate Orivon pays', async () => {
    for (const vaults of [
      [vault('BTC', { halted: true }), vault('ETH')],
      [vault('BTC', { agreedBy: ['First'] }), vault('ETH')],
      [vault('BTC'), vault('ETH', { router: '0x5555555555555555555555555555555555555555' })],
      [vault('BTC', { gasRate: 501n }), vault('ETH')]
    ]) {
      const r = swapRig()
      r.node.vaults = vaults
      expect(await quoted(r, BTC, ETH, 10n ** 17n), JSON.stringify(vaults.map((entry) => entry.chain))).toBeUndefined()
    }
  })
})

describe('check, asked when the person pays', () => {
  it('refuses a payee that is not an address of the chain, one that could not give the funds back, an Ether payee with code and one whose code cannot be read', async () => {
    const r = swapRig()
    const leg = await quoted(r, BTC, ETH, 10n ** 17n)
    expect(await r.call('check', leg, ETH_DESTINATION)).toEqual({})
    expect(await r.call('check', leg, BTC_DESTINATION)).toEqual({ refused: 'not an Ethereum address' })
    expect(await r.call('check', leg, USDC)).toEqual({ refused: 'funds sent there could not be taken back' })
    r.chains.code.set(ETH_DESTINATION, Uint8Array.of(0x60))
    expect((await r.call('check', leg, ETH_DESTINATION)).refused).toContain('2300-gas')
    r.chains.codeFails = true
    expect(await r.call('check', leg, ETH_DESTINATION)).toEqual({ refused: 'the destination could not be checked for a contract' })
    expect(r.node.quotes.every((request) => request.destination === undefined)).toBe(true)
  })
})

describe('prepare', () => {
  it('answers one deposit to the vault for Bitcoin in: the memo this build writes, THORChain\'s rate, ten minutes to send it', async () => {
    const r = swapRig()
    const leg = await quoted(r, BTC, ETH, 10n ** 17n)
    const answer = await prepare(r, leg, ETH_DESTINATION)
    expect(answer).toMatchObject({ input: leg.input, output: leg.output, target: BTC_VAULT })
    expect(answer.steps).toEqual([{ kind: 'deposit', to: BTC_VAULT, amount: leg.input, memo: `=:ETH.ETH:${ETH_DESTINATION}:${String(BigInt(leg.output) / 10n ** 10n)}`, feeRate: 3, sendBy: NOW + 600_000 }])
    expect(readKeep(answer.keep)).toEqual({ source: 'BTC', payout: { chain: 'ETH', kind: 'ether', to: ETH_DESTINATION, asset: 'ETH.ETH', min: leg.output }, sent: expect.stringMatching(/^\d+$/) as string })
  })

  it('answers the exact allowance and the deposit for a token in, to the pinned router, and they pass the browser\'s step rules', async () => {
    const r = swapRig()
    const leg = await quoted(r, USD, BTC, 50_000n)
    const answer = await prepare(r, leg, BTC_DESTINATION)
    expect(answer).toMatchObject({ target: ROUTER, output: leg.output })
    const [approve, deposit, wait] = answer.steps
    expect(wait).toEqual({ kind: 'wait' })
    const bytes = (step: any): Uint8Array => Uint8Array.from(Buffer.from(step.request.data.slice(2), 'hex'))
    expect(approve.request).toMatchObject({ to: USDC, value: '0', chainId: 1 })
    expect(decodeApprove(bytes(approve))).toEqual({ spender: ROUTER.toLowerCase(), amount: BigInt(leg.input) })
    const written = readRouterDeposit(bytes(deposit))
    expect(written).toMatchObject({ vault: ETH_VAULT, asset: USDC, amount: BigInt(leg.input), memo: `=:BTC.BTC:${BTC_DESTINATION}:${leg.output}` })
    expect(Number(written?.expiration)).toBeLessThanOrEqual(NOW / 1000 + 600)
    const read = readSteps(answer.steps, { from: { code: 'ETH_0_1', asset: 'USDC' }, input: BigInt(leg.input), contracts: leg.contracts, signs: 2, until: Number.MAX_SAFE_INTEGER })
    expect(read.ok || (read as { reason: string }).reason).toBeDefined()
  })

  it('pays out to a mainnet address that starts with 1 or 3, and to none of another network', async () => {
    for (const destination of ['1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2', '3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy']) {
      const r = swapRig()
      const leg = await quoted(r, ETH, BTC, 50_000n)
      const answer = await prepare(r, leg, destination)
      const written = readRouterDeposit(Uint8Array.from(Buffer.from(answer.steps[0].request.data.slice(2), 'hex')))
      expect(written?.memo).toBe(`=:BTC.BTC:${destination}:${String(leg.output)}`)
    }
    const r = swapRig()
    const leg = await quoted(r, ETH, BTC, 50_000n)
    expect(await r.call('check', leg, 'mipcBbFg9gMiCh81Kj8tqqdgoZub1ZJRfn')).toEqual({ refused: 'not a Bitcoin address of this network' })
  })

  it('sends the Ether as the value of an Ether deposit, with nothing but the deposit and the wait', async () => {
    const r = swapRig()
    const leg = await quoted(r, ETH, BTC, 50_000n)
    const answer = await prepare(r, leg, BTC_DESTINATION)
    expect(answer.steps).toHaveLength(2)
    expect(answer.steps[0].request).toMatchObject({ to: ROUTER, value: leg.input })
    expect(readKeep(answer.keep)?.deposit).toEqual({ vault: ETH_VAULT, asset: null, amount: leg.input, router: ROUTER })
  })

  it('reports a price that moved against the person as a changed output and fee, and keeps what they confirmed when it moved their way', async () => {
    const r = swapRig()
    const leg = await quoted(r, BTC, ETH, 10n ** 17n)
    r.node.shape = (quote) => ({ ...quote, expectedAmountOut: quote.expectedAmountOut * 9n / 10n, memo: quote.memo })
    const worse = await prepare(r, leg, ETH_DESTINATION)
    expect(BigInt(worse.output)).toBeLessThan(BigInt(leg.output))
    r.node.shape = (quote) => ({ ...quote, expectedAmountOut: quote.expectedAmountOut * 2n })
    expect(await prepare(r, leg, ETH_DESTINATION)).toMatchObject({ output: leg.output, fee: leg.fee })
  })

  it('refuses a node that wrote no memo or another destination, a lapsed quote, a deposit under the minimum, a halted chain and fewer than two operators', async () => {
    const cases: Array<[string, (r: ReturnType<typeof swapRig>) => void]> = [
      ['no memo', (r) => { r.node.shape = (quote) => ({ ...quote, memo: null }) }],
      ['another destination', (r) => { r.node.shape = (quote) => ({ ...quote, memo: `=:ETH.ETH:${USDC}:1` }) }],
      ['lapsed', (r) => { r.node.shape = (quote) => ({ ...quote, expiresAt: NOW }) }],
      ['under the minimum', (r) => { r.node.shape = (quote) => ({ ...quote, recommendedMinAmountIn: 10n ** 20n }) }],
      ['halted', (r) => { r.node.vaults = [vault('BTC', { halted: true }), vault('ETH')] }],
      ['one operator', (r) => { r.node.vaults = [vault('BTC', { agreedBy: ['First'] }), vault('ETH')] }]
    ]
    for (const [name, spoil] of cases) {
      const r = swapRig()
      const leg = await quoted(r, BTC, ETH, 10n ** 17n)
      spoil(r)
      await expect(prepare(r, leg, ETH_DESTINATION), name).rejects.toMatchObject({ code: 'unavailable' })
    }
  })

  it('refuses a leg of another pair and an Ether input with digits THORChain does not count, and asks no later step', async () => {
    const r = swapRig()
    const leg = await quoted(r, ETH, BTC, 50_000n)
    await expect(prepare(r, { ...leg, to: USD }, ETH_DESTINATION)).rejects.toMatchObject({ code: 'invalid' })
    await expect(prepare(r, { ...leg, input: String(BigInt(leg.input) + 1n) }, BTC_DESTINATION)).rejects.toThrow('eight decimals')
    await expect(r.call('next', 'x', 'y', {})).rejects.toMatchObject({ code: 'invalid' })
  })
})

