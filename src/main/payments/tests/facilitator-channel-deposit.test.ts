import { describe, expect, it } from 'vitest'
import { fail } from '../../../broker/errors.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { checkQuotedLeg } from '../../../payments/check-quote.js'
import { BITCOIN_ASSET, ethereumAsset } from '../../../payments/assets.js'
import { changesOnPrepare, legAsPrepared, PayeeRefused } from '../../../payments/facilitator.js'
import type { Facilitator, LegKey } from '../../../payments/facilitator.js'
import type { Leg, LegRequest } from '../../../payments/types.js'
import { createChannelFacilitator, createChannelMemory, readNextStep } from '../facilitator-channel.js'
import { readAnswer } from '../executors/facilitator-payout.js'
import type { ChannelFacilitatorDeps } from '../facilitator-channel.js'
import { createChannelFacilitators } from '../channel-facilitators.js'
import { prepareLater } from '../prepare-later.js'
import { NO_RULES } from '../../../payments/rules.js'
import { pricesOver } from './prices.js'
import { heldOf, paymentOf, storedLeg } from './payments-fixture.js'
import { ROW } from '../executors/tests/channel-rig.js'

const NOW = 1_800_000_000_000
const INPUT = 100_000n
const OUTPUT = 25_000_000n
const ADDRESS = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'
const PAYEE = '0x7777777777777777777777777777777777777777'
const USDC = ethereumAsset('mainnet', 'USDC')
const request: LegRequest = { from: BITCOIN_ASSET, to: USDC, amount: OUTPUT }
const row: IntegrationEntry = { ...ROW, declaration: { id: 'testswap', name: 'Test Swap', type: 'payment', legs: ['swap:BTC>USDC', 'lightning:BTC>LN'] } }
/** What the Crypto of the coin says a deposit costs while its node's rate is `rate`. */
const at = (rate: number | null) => pricesOver({ bitcoinFeeRate: async () => rate })('https://shop.eth')
const KEY: LegKey = { index: 7, publicKey: '02'.padEnd(66, 'a') }

const quoted = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  from: { standard: 'BTC_0_1', asset: 'BTC' },
  to: { standard: 'ETH_0_1', asset: 'USDC' },
  mechanism: 'swap',
  input: INPUT.toString(),
  output: OUTPUT.toString(),
  fee: { asset: { standard: 'BTC_0_1', asset: 'BTC' }, amount: '500' },
  expiresAt: NOW + 60_000,
  duration: { expected: 600, worst: 7_200 },
  custody: 'network',
  whoCanStop: ['network'],
  ifItFails: 'The vault sends it back.',
  contracts: [],
  steps: 1,
  shape: 'deposit',
  memoBytes: 40,
  feeRate: 12,
  ...over
})

const deposit = (over: Record<string, unknown> = {}): Record<string, unknown> => ({ kind: 'deposit', to: ADDRESS, amount: INPUT.toString(), memo: '=:ETH.USDC:0xabc', ...over })
const prepared = (over: Record<string, unknown> = {}): Record<string, unknown> => ({ input: INPUT.toString(), output: OUTPUT.toString(), fee: { asset: { standard: 'BTC_0_1', asset: 'BTC' }, amount: '500' }, target: ADDRESS, steps: [deposit()], keep: 'v1 note', ...over })

function rig (over: Partial<ChannelFacilitatorDeps> = {}) {
  const world = {
    calls: [] as Array<{ fn: string, args: readonly unknown[] }>,
    strikes: [] as string[],
    quote: (): unknown => ({ legs: [quoted()] }),
    prepare: (): unknown => prepared(),
    check: (): unknown => ({})
  }
  const facilitator: Facilitator = createChannelFacilitator({
    entry: () => row,
    call: async (fn, args) => {
      world.calls.push({ fn, args })
      return fn === 'quote' ? world.quote() : fn === 'prepare' ? world.prepare() : world.check()
    },
    memory: createChannelMemory(() => NOW),
    now: () => NOW,
    strike: (reason) => { world.strikes.push(reason) },
    price: at(4),
    ...over
  })
  const leg = async (): Promise<Leg> => {
    const [first] = await facilitator.quote(request)
    const checked = checkQuotedLeg(first, request, facilitator, NOW, { maxQuoteLifetimeMs: 300_000 })
    if (!('leg' in checked)) throw new Error(`the quote was dropped: ${checked.drop}`)
    return checked.leg
  }
  return { world, facilitator, leg }
}

describe('a leg paid by a Bitcoin deposit', () => {
  it('is priced at the higher of the node\'s rate and the least the facilitator takes, with the memo\'s data output, and reads no Ether fee', async () => {
    // 200 virtual bytes for the payment and 51 for the output of a memo of 40 bytes.
    expect((await rig().facilitator.quote(request))[0]).toMatchObject({ network: { kind: 'coins', amount: 251n * 12n, feeRate: 12, memoBytes: 40 }, networkFee: { asset: BITCOIN_ASSET, amount: 251n * 12n } })
    expect((await rig({ price: at(20) }).facilitator.quote(request))[0]?.networkFee?.amount).toBe(251n * 20n)
  })

  it('is not offered while the Bitcoin node tells no rate', async () => {
    await expect(rig({ price: at(null) }).facilitator.quote(request)).rejects.toThrow()
  })

  it.each([
    ['names a contract', { contracts: ['0x5555555555555555555555555555555555555555'] }],
    ['names a target', { target: '0x5555555555555555555555555555555555555555' }],
    ['asks for two signatures', { steps: 2 }],
    ['states gas', { gas: [21_000] }],
    ['states a fee rate the browser does not pay', { feeRate: 501 }],
    ['states a memo longer than a data output', { memoBytes: 81 }],
    ['is a calls leg that takes Bitcoin in', { shape: 'calls' }]
  ])('is not offered when its quote %s', async (_name, over) => {
    const r = rig()
    r.world.quote = () => ({ legs: [quoted(over)] })
    expect(await r.facilitator.quote(request)).toEqual([])
  })

  it('is prepared into the deposit, the note to keep and the address as its target, told the destination and no paying address', async () => {
    const r = rig()
    const leg = await r.leg()
    await expect(r.facilitator.prepare(leg, { destination: PAYEE })).resolves.toMatchObject({ target: ADDRESS, deposit: { to: ADDRESS, memo: '=:ETH.USDC:0xabc', feeRate: 12 }, keep: 'v1 note' })
    expect(r.world.calls.at(-1)?.args[1]).toEqual({ destination: PAYEE })
    expect(r.world.calls.at(-1)?.args[0]).toMatchObject({ shape: 'deposit', memoBytes: 40, feeRate: 12, contracts: [], steps: 1 })
  })

  it.each([
    ['another amount', { steps: [deposit({ amount: '100001' })] }],
    ['a target that is not the address', { target: 'bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh' }],
    ['an Ethereum signature', { steps: [{ kind: 'sign', standard: 'ETH_0_1', request: {} }] }],
    ['a note with a line break', { keep: 'a\nb' }],
    ['a note that is too long', { keep: 'x'.repeat(2049) }]
  ])('is refused, and counted, when it is prepared with %s', async (_name, over) => {
    const r = rig()
    const leg = await r.leg()
    r.world.prepare = () => prepared(over)
    await expect(r.facilitator.prepare(leg, { destination: PAYEE })).rejects.toThrow()
    expect(r.world.strikes).toHaveLength(1)
  })
})

describe('what a prepared deposit costs the person when its facilitator asks a rate', () => {
  const fee = async (nodeRate: number, feeRate: number | undefined) => {
    const r = rig({ price: at(nodeRate) })
    r.world.quote = () => ({ legs: [quoted({ feeRate: undefined })] })
    r.world.prepare = () => prepared({ steps: [deposit(feeRate === undefined ? {} : { feeRate })] })
    const leg = await r.leg()
    return { leg, prepared: await r.facilitator.prepare(leg, { destination: PAYEE }) }
  }
  /** 200 virtual bytes for the payment and 51 for the output of a memo of the 40 bytes the quote allows. */
  const SIZE = 251n

  it('is the Crypto\'s figure at that rate, which the person is shown when it is above the one of the quote', async () => {
    const { leg, prepared: answer } = await fee(4, 30)
    expect(answer.networkFee).toEqual({ asset: BITCOIN_ASSET, amount: SIZE * 30n })
    expect(changesOnPrepare(leg, answer)).toEqual(['network'])
    expect(legAsPrepared(leg, answer)).toMatchObject({ network: { kind: 'coins', amount: SIZE * 30n, feeRate: 30 }, networkFee: answer.networkFee })
  })

  it('is said of no deposit that asks none, or no more than the network asks of itself', async () => {
    for (const feeRate of [undefined, 3, 4]) {
      const { leg, prepared: answer } = await fee(4, feeRate)
      expect(answer.networkFee, String(feeRate)).toBeUndefined()
      expect(changesOnPrepare(leg, answer), String(feeRate)).toEqual([])
    }
  })

  it('is not guessed: a deposit whose cost nobody can say is not prepared', async () => {
    const world = { rate: 4 as number | null }
    const r = rig({ price: pricesOver({ bitcoinFeeRate: async () => world.rate })('https://shop.eth') })
    const leg = await r.leg()
    world.rate = null
    await expect(r.facilitator.prepare(leg, { destination: PAYEE })).rejects.toThrow()
    expect(r.world.strikes).toEqual([])
  })
})

describe('a later leg paid by a deposit, whose sheet is long gone', () => {
  const signal = new AbortController().signal
  const later = async (r: ReturnType<typeof rig>, kept: Partial<Leg> = {}) => {
    const { contracts: _named, network: _network, ...stored } = await r.leg()
    const payment = paymentOf({ legs: [storedLeg({ state: 'done', held: heldOf({ phase: 'done', delivered: '200000' }) }), storedLeg({ leg: { ...stored, ...kept }, destination: PAYEE })] })
    return await prepareLater({ facilitatorFor: () => r.facilitator, rules: () => NO_RULES, ruleContext: (unit) => ({ unit, priceFee: () => 0n }), now: () => NOW }, payment, 1, signal)
  }

  it('goes on at a rate inside the margin the plan kept back, and is told its new cost', async () => {
    const r = rig()
    r.world.prepare = () => prepared({ steps: [deposit({ feeRate: 15 })] })
    expect(await later(r)).toMatchObject({ ok: true, prepared: { deposit: { feeRate: 15 } } })
  })

  it('is not signed at a rate past that margin, and is asked for again instead', async () => {
    const r = rig()
    r.world.prepare = () => prepared({ steps: [deposit({ feeRate: 500 })] })
    expect(await later(r)).toEqual({ ok: false, reason: 'quote-unavailable', retry: true })
    expect(r.world.strikes).toEqual([])
  })

  it('is prepared a second time at the new price when the page answers a price and nothing to sign', async () => {
    const r = rig()
    let asked = 0
    r.world.prepare = () => ++asked === 1 ? prepared({ input: '100500', fee: { asset: { standard: 'BTC_0_1', asset: 'BTC' }, amount: '1000' }, target: '', steps: [] }) : prepared({ input: '100500', fee: { asset: { standard: 'BTC_0_1', asset: 'BTC' }, amount: '1000' }, steps: [deposit({ amount: '100500' })] })
    const answer = await later(r)
    expect(answer).toMatchObject({ ok: true, leg: { input: 100_500n }, prepared: { input: 100_500n, deposit: { to: ADDRESS } } })
    expect(asked).toBe(2)
    expect(answer.ok && r.facilitator.holds?.(answer.leg, PAYEE)).toBe(true)
    r.world.prepare = () => prepared({ input: String(100_500 + ++asked), target: '', steps: [] })
    expect(await later(r)).toEqual({ ok: false, reason: 'quote-unavailable', retry: true })
  })
})

describe('a leg that needs a key of the person\'s', () => {
  it('is not offered when no key can be made', async () => {
    const r = rig()
    r.world.quote = () => ({ legs: [quoted({ key: true })] })
    expect(await r.facilitator.quote(request)).toEqual([])
  })

  it('has one made at prepare, hands the facilitator its public key only, and answers it with the leg', async () => {
    let made = 0
    const r = rig({ takeKey: async () => { made++; return KEY } })
    r.world.quote = () => ({ legs: [quoted({ key: true })] })
    const leg = await r.leg()
    expect(made).toBe(0)
    await expect(r.facilitator.prepare(leg, { destination: PAYEE })).resolves.toMatchObject({ key: KEY })
    expect(r.world.calls.at(-1)?.args[1]).toEqual({ destination: PAYEE, refundKey: KEY.publicKey })
    expect(JSON.stringify(r.world.calls)).not.toContain('"index"')
  })
})

describe('the check of a later leg\'s payee', () => {
  it('asks with the leg and the destination, and answers nothing when the facilitator refuses nothing', async () => {
    const r = rig()
    const leg = await r.leg()
    await expect(r.facilitator.checkDestination?.(leg, PAYEE)).resolves.toBeUndefined()
    expect(r.world.calls.at(-1)).toMatchObject({ fn: 'check', args: [{ shape: 'deposit' }, PAYEE] })
  })

  it('answers the facilitator\'s words without the address they were about', async () => {
    const r = rig()
    const leg = await r.leg()
    r.world.check = () => ({ refused: `${PAYEE.toUpperCase()} is a contract` })
    await expect(r.facilitator.checkDestination?.(leg, PAYEE)).resolves.toBe('the destination is a contract')
  })

  it('answers its words, which the log keeps, with no id, address or invoice in them, whole or in part', async () => {
    const r = rig()
    const leg = await r.leg()
    for (const traced of [`0x${'AB'.repeat(32)}`, 'cd'.repeat(32), PAYEE.slice(0, 30), ADDRESS, 'lnbc2500u1pvjluezpp5qqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqf', '1BoatSLRHtKNngkdXEeobR76b53LETtpyT']) {
      r.world.check = () => ({ refused: `order ${traced} cannot be paid` })
      const words = await r.facilitator.checkDestination?.(leg, PAYEE)
      expect(words, traced).toMatch(/^order \S.* cannot be paid$/)
      expect(words, traced).not.toContain(traced)
      expect(words, traced).toContain('(left out)')
    }
  })

  it('refuses when the call is refused, and throws when the facilitator does not answer', async () => {
    const r = rig()
    const leg = await r.leg()
    r.world.check = () => { throw fail('invalid', 'no') }
    await expect(r.facilitator.checkDestination?.(leg, PAYEE)).resolves.toBeDefined()
    r.world.check = () => { throw fail('timeout', 'slow') }
    await expect(r.facilitator.checkDestination?.(leg, PAYEE)).rejects.toThrow('slow')
  })

  it('tells a refusal of the payee at prepare from a service that did not answer', async () => {
    const r = rig()
    const leg = await r.leg()
    r.world.prepare = () => { throw fail('invalid', 'no') }
    await expect(r.facilitator.prepare(leg, { destination: PAYEE })).rejects.toBeInstanceOf(PayeeRefused)
    r.world.prepare = () => { throw fail('unavailable', 'down') }
    await expect(r.facilitator.prepare(leg, { destination: PAYEE })).rejects.not.toBeInstanceOf(PayeeRefused)
  })
})

describe('the status and the later step a facilitator answers', () => {
  const id = 'ab'.repeat(32)

  it('reads a return, a step that is due, an amount delivered and the proof of an invoice', () => {
    expect(readAnswer({ state: 'returned' })).toEqual({ state: 'returned' })
    expect(readAnswer({ state: 'step', words: 'Take your coins back' })).toEqual({ state: 'step', words: 'Take your coins back' })
    expect(readAnswer({ state: 'sent', proof: id.toUpperCase() })).toEqual({ state: 'sent', proof: id })
    expect(readAnswer({ state: 'sent', transaction: id, delivered: '12' })).toEqual({ state: 'sent', transaction: id, delivered: 12n })
    expect(readAnswer({ state: 'waiting', words: 'a\nb' })).toEqual({ state: 'waiting' })
  })

  it('reads a spend for the person to sign and nothing else', () => {
    const step = { kind: 'spend', standard: 'BTC_0_1', psbt: new Uint8Array([1]), ends: 'returned' }
    expect(readNextStep(step)).toEqual({ psbt: step.psbt, ends: 'returned' })
    for (const over of [{ kind: 'sign' }, { standard: 'ETH_0_1' }, { psbt: 'ab' }, { psbt: new Uint8Array(10_001) }, { ends: 'lost' }]) expect(readNextStep({ ...step, ...over })).toBeUndefined()
  })
})

describe('an installed facilitator and the light client', () => {
  const made = (provable: boolean, legs: string[]) => {
    const offering: IntegrationEntry = { ...ROW, declaration: { id: 'x', name: 'X', type: 'payment', legs } }
    return createChannelFacilitators({ entries: () => [offering], callInternal: () => undefined, strike: () => {}, now: () => NOW, receiptsProvable: () => provable }).create(offering, 'https://shop.eth')
  }

  it('offers a route that touches no asset of Ethereum while no receipt can be checked, and no other', () => {
    const facilitator = made(false, ['lightning:BTC>LN', 'swap:BTC>ETH'])
    expect(facilitator?.serves?.(BITCOIN_ASSET, { code: 'LN_0_1', asset: 'BTC' })).toBe(true)
    expect(facilitator?.serves?.(BITCOIN_ASSET, ethereumAsset('mainnet', 'ETH'))).toBe(false)
    expect(made(false, ['swap:BTC>ETH'])).toBeUndefined()
  })
})
