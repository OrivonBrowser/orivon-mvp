import { hex } from '@scure/base'
import { describe, expect, it } from 'vitest'
import type { IntegrationCallContext, IntegrationImplementation } from '../../../../contracts/index.js'
import { readDeclaredLegs } from '../../../../payments/declared-legs.js'
import { readQuotedLeg } from '../../../../payments/facilitator-wire.js'
import { validInvoice } from '../../../../payments/tests/invoice-builder.js'
import { OFFICIAL_MODULES } from '../../../../standards/official/index.js'
import { createStandardRegistry } from '../../../../standards/registry.js'
import type { SubmarinePair, SubmarineRequest, SubmarineSwap } from '../client.js'
import { BTC_READ_CODE, BOLTZ_CODE, FACILITATOR_CODE, SWAP_DECLARATION } from '../declaration.js'
import { readKeep } from '../keep.js'
import { BITCOIN, createSwapRow, LIGHTNING, QUOTE_LIFETIME_MS, serviceFee, SWAP_TIMEOUT_MAX_BLOCKS, SWAP_TIMEOUT_MIN_BLOCKS } from '../swap-row.js'
import type { SwapRowOptions } from '../swap-row.js'
import { claim, mine, node, TXID } from './lock-rig.js'
import { honestSwap, keyOf } from './swap-builder.js'

const NOW = 1_800_000_000_000
const TIP = 900_000
const HASH = new Uint8Array(32).fill(0x42)
const AMOUNT = 100_000n
/** 0.1 % of the amount, and the miner fee of the pair. */
const FEE = 562n
const PAIR: SubmarinePair = { hash: 'ab'.repeat(32), minimalSats: 1_000, maximalSats: 25_000_000, feeMilliPercent: 100, minerFeeSats: 462 }
const REFUND = hex.encode(keyOf(11))

/** An error carrying the code the browser gives a node's refusal or silence. */
const nodeError = (code: string): Error => Object.assign(new Error(code), { code })
class Refused extends Error {}

interface Options extends SwapRowOptions {
  readonly pair?: SubmarinePair
  readonly pairs?: () => Promise<SubmarinePair>
  /** Changes the swap the honest service made before it is returned. */
  readonly tamper?: (swap: SubmarineSwap) => SubmarineSwap
  readonly create?: (request: SubmarineRequest) => Promise<SubmarineSwap>
  readonly tip?: number
  readonly expectedAmount?: number
  readonly blocks?: number
}

function rig (options: Options = {}) {
  const calls: Array<{ code: string, fn: string, args: unknown[] }> = []
  const answers: Record<string, Record<string, (...args: unknown[]) => Promise<unknown>>> = {
    [BOLTZ_CODE]: {
      pairs: options.pairs ?? (async () => options.pair ?? PAIR),
      createSubmarine: options.create === undefined
        ? async (request) => {
          const swap = honestSwap({ paymentHash: HASH, refundPublicKey: hex.decode((request as SubmarineRequest).refundPublicKey), timeoutBlockHeight: (options.tip ?? TIP) + (options.blocks ?? 144), expectedAmount: options.expectedAmount ?? Number(AMOUNT + FEE), network: options.network ?? 'mainnet' })
          return options.tamper === undefined ? swap : options.tamper(swap)
        }
        : async (request) => await (options.create as NonNullable<Options['create']>)(request as SubmarineRequest),
      swapStatus: async () => null
    },
    [BTC_READ_CODE]: { getBlockHeight: async () => options.tip ?? TIP }
  }
  const use = async (code: string): Promise<unknown> => Object.fromEntries(Object.entries(answers[code] ?? {}).map(([fn, run]) => [fn, async (...args: unknown[]) => { calls.push({ code, fn, args }); return await run(...args) }]))
  const context = { use, signal: new AbortController().signal } as unknown as IntegrationCallContext
  const row: IntegrationImplementation = createSwapRow({ refusal: (words) => new Refused(words) }, { now: () => NOW, ...(options.network === undefined ? {} : { network: options.network }) })
  const call = async (fn: string, ...args: unknown[]): Promise<any> => await (row[fn] as NonNullable<IntegrationImplementation[string]>)(context, ...args)
  return { row, call, calls, answers, context }
}

const invoice = (over: { amountSats?: number, expirySeconds?: number, hrp?: string, timestamp?: number } = {}): string => validInvoice({ hash: HASH, amountSats: 100_000, expirySeconds: 86_400, timestamp: NOW / 1000, ...over })
const REQUEST = { from: BITCOIN, to: LIGHTNING, amount: String(AMOUNT) }
const legOf = (over: Record<string, unknown> = {}): Record<string, unknown> => ({ from: BITCOIN, to: LIGHTNING, mechanism: 'lightning', input: String(AMOUNT + FEE), output: String(AMOUNT), fee: { asset: BITCOIN, amount: String(FEE) }, ...over })
const prepare = async (r: ReturnType<typeof rig>, destination = invoice(), leg = legOf(), refundKey: string | undefined = REFUND): Promise<any> => await r.call('prepare', leg, { destination, ...(refundKey === undefined ? {} : { refundKey }) })
const asked = (r: ReturnType<typeof rig>, fn: string): number => r.calls.filter((call) => call.fn === fn).length
const refused = async (promise: Promise<unknown>): Promise<string> => await promise.then(() => 'resolved', (error: unknown) => error instanceof Refused ? error.message : `other: ${String(error)}`)

const registry = createStandardRegistry(OFFICIAL_MODULES)
const declared = (fn: string, value: unknown): boolean => registry.checkResult(FACILITATOR_CODE, fn, value).ok

describe('the fee Boltz takes', () => {
  it('rounds the percentage up to a whole satoshi, as the service does', () => {
    expect([serviceFee(100_000n, 100), serviceFee(1_000n, 100), serviceFee(1_001n, 100), serviceFee(1n, 100), serviceFee(100_000n, 0), serviceFee(10_000_000n, 25)]).toEqual([100n, 1n, 2n, 1n, 0n, 2_500n])
  })
})

describe('a quote', () => {
  it('prices the pair from its fees and limits, as a deposit that needs a key, in the shape the facilitator code declares', async () => {
    const answer = await rig().call('quote', REQUEST)
    expect(declared('quote', answer)).toBe(true)
    expect(answer.legs).toEqual([{
      from: BITCOIN, to: LIGHTNING, mechanism: 'lightning', input: String(AMOUNT + FEE), output: String(AMOUNT), fee: { asset: BITCOIN, amount: String(FEE) },
      expiresAt: NOW + QUOTE_LIFETIME_MS, duration: { expected: 1800, worst: SWAP_TIMEOUT_MAX_BLOCKS * 600 }, custody: 'time-locked', timelockBlocks: SWAP_TIMEOUT_MAX_BLOCKS, whoCanStop: ['provider'],
      ifItFails: expect.stringContaining('refund') as unknown, contracts: [], steps: 1, shape: 'deposit', key: true
    }])
  })

  it('is one the browser takes: within the bounds it holds every installed facilitator\'s leg to', async () => {
    const [leg] = (await rig().call('quote', REQUEST)).legs
    const request = { from: { code: 'BTC_0_1', asset: 'BTC' }, to: { code: 'LN_0_1', asset: 'BTC' }, amount: AMOUNT }
    const declaredLegs = readDeclaredLegs(SWAP_DECLARATION.legs)
    if (!declaredLegs.ok) throw new Error('the declaration cannot be read')
    expect(readQuotedLeg(leg, request, declaredLegs.legs, { id: 'row', origin: 'https://boltz.orivon.eth', mechanisms: ['lightning'] }, NOW)).toMatchObject({ ok: true })
  })

  it('stands for five minutes, so that an Account that takes minutes to sign can still pay', () => {
    expect(QUOTE_LIFETIME_MS).toBe(300_000)
  })

  it('serves Bitcoin to Lightning and nothing else, and asks nothing for the rest', async () => {
    const r = rig()
    for (const request of [{ ...REQUEST, from: LIGHTNING, to: BITCOIN }, { ...REQUEST, to: { standard: 'ETH_0_1', asset: 'ETH' } }, { ...REQUEST, to: { standard: 'LN_0_1', asset: 'USDC' } }, { ...REQUEST, amount: '0' }, { from: BITCOIN, to: LIGHTNING, spend: '1000' }]) expect((await r.call('quote', request)).legs).toEqual([])
    expect(r.calls).toEqual([])
  })

  it('quotes nothing outside the limits of the pair, which it reads each time', async () => {
    const r = rig()
    for (const [amount, legs] of [['999', 0], ['1000', 1], ['25000000', 1], ['25000001', 0]] as const) expect((await r.call('quote', { ...REQUEST, amount })).legs).toHaveLength(legs)
    expect(asked(r, 'pairs')).toBe(4)
  })

  it('tells the service nothing of who pays or is paid: no swap is made and nothing but the pairs is read', async () => {
    const r = rig()
    await r.call('quote', REQUEST)
    await r.call('quote', REQUEST)
    expect(r.calls.map((call) => [call.fn, call.args])).toEqual([['pairs', []], ['pairs', []]])
  })

  it('refuses when the service refuses, and fails when it cannot be asked', async () => {
    expect(await refused(rig({ pairs: async () => { throw nodeError('invalid') } }).call('quote', REQUEST))).toContain('refused')
    expect(await refused(rig({ pairs: async () => { throw nodeError('unavailable') } }).call('quote', REQUEST))).toContain('other:')
  })
})

const INVOICES: Array<[string, () => string, RegExp]> = [
  ['one that is not an invoice', () => 'lnbc1notaninvoice', /cannot be paid/],
  ['one for another network', () => invoice({ hrp: 'lntb1000000n' }), /network/],
  ['a Regtest one on Mainnet', () => invoice({ hrp: 'lnbcrt1000000n' }), /network/],
  ['one with no amount', () => validInvoice({ hash: HASH, expirySeconds: 86_400, timestamp: NOW / 1000 }), /amount/],
  ['one for a part of a satoshi', () => invoice({ hrp: 'lnbc1000005n' }), /satoshis/],
  ['one for another amount than the leg', () => invoice({ amountSats: 99_999 }), /amount/],
  ['one that lapses before the lockup would confirm', () => invoice({ expirySeconds: 1_800 }), /lapses/],
  ['one that has lapsed', () => invoice({ expirySeconds: 60, timestamp: NOW / 1000 - 3_600 }), /lapses/]
]

describe('an invoice that is refused before the service is asked anything', () => {
  it.each(INVOICES)('is refused at the check of the payee, and at prepare: %s', async (_name, make, words) => {
    const r = rig()
    expect((await r.call('check', legOf(), make())).refused).toMatch(words)
    expect(await refused(prepare(r, make()))).toMatch(words)
    expect(r.calls).toEqual([])
  })

  it('passes a fresh invoice with the default expiry of an hour, telling no service', async () => {
    const r = rig()
    expect(await r.call('check', legOf(), invoice({ expirySeconds: 3_600 }))).toEqual({})
    expect(r.calls).toEqual([])
  })

  it('refuses a leg that is not one of its own, and a leg with no key made for it', async () => {
    const r = rig()
    expect(await refused(prepare(r, invoice(), legOf({ from: LIGHTNING, to: BITCOIN })))).toContain('not a leg')
    expect((await r.call('check', legOf({ from: LIGHTNING }), invoice())).refused).toContain('not a leg')
    for (const key of [undefined, '', 'ab'.repeat(33)]) expect(await refused(r.call('prepare', legOf(), { destination: invoice(), refundKey: key }))).toContain('no key')
    expect(r.calls).toEqual([])
  })
})

describe('preparing the swap after the person has paid', () => {
  it('asks for the swap with the key of the leg and the pair hash it priced from, and answers the deposit to the verified address with its note', async () => {
    const r = rig()
    const text = invoice()
    const answer = await prepare(r, text)
    expect(declared('prepare', answer)).toBe(true)
    expect(r.calls.find((call) => call.fn === 'createSubmarine')?.args).toEqual([{ invoice: text, refundPublicKey: REFUND, pairHash: PAIR.hash }])
    const lock = readKeep(answer.keep)
    expect(lock).toMatchObject({ net: 'mainnet', id: 'Ab12Cd34Ef', refund: REFUND, height: TIP + 144, lock: Number(AMOUNT + FEE), sats: Number(AMOUNT), hash: hex.encode(HASH) })
    expect(answer).toMatchObject({ input: String(AMOUNT + FEE), output: String(AMOUNT), target: lock?.address, steps: [{ kind: 'deposit', to: lock?.address, amount: String(AMOUNT + FEE) }] })
    expect(answer.target.startsWith('bc1p')).toBe(true)
    expect(answer.keep).not.toContain(text)
  })

  it('asks in lowercase whatever case the invoice was handed over in', async () => {
    const r = rig()
    await prepare(r, invoice().toUpperCase())
    expect((r.calls.find((call) => call.fn === 'createSubmarine')?.args[0] as SubmarineRequest).invoice).toBe(invoice())
  })

  it('never sends the deposit later than thirty minutes before the invoice lapses, or than the blocks left allow', async () => {
    expect((await prepare(rig({ blocks: 1008 }), invoice({ expirySeconds: 7_200 }))).steps[0].sendBy).toBe(NOW + (7_200 - 1_800) * 1000)
    expect((await prepare(rig({ blocks: SWAP_TIMEOUT_MIN_BLOCKS }))).steps[0].sendBy).toBe(NOW + (SWAP_TIMEOUT_MIN_BLOCKS - 36) * 300_000)
  })

  it('gives a lockup below the quote back as it is, and reports the price', async () => {
    const answer = await prepare(rig({ expectedAmount: Number(AMOUNT + FEE) - 40 }))
    expect(answer).toMatchObject({ input: String(AMOUNT + FEE - 40n), fee: { asset: BITCOIN, amount: String(FEE - 40n) } })
  })

  it('makes no swap when the fees changed since the quote, and makes it on the re-quoted leg', async () => {
    const dearer = { ...PAIR, feeMilliPercent: 200 }
    const r = rig({ pair: dearer, expectedAmount: 100_000 + 200 + 462 })
    const changed = await prepare(r)
    expect(declared('prepare', changed)).toBe(true)
    expect(changed).toEqual({ input: '100662', output: String(AMOUNT), fee: { asset: BITCOIN, amount: '662' }, target: '', steps: [] })
    expect(asked(r, 'createSubmarine')).toBe(0)
    const again = await prepare(r, invoice(), legOf({ input: '100662', fee: { asset: BITCOIN, amount: '662' } }))
    expect(again.input).toBe('100662')
    expect(asked(r, 'createSubmarine')).toBe(1)
  })

  it('reads the Regtest network from a Regtest invoice when made for it, and gives a Regtest address and note', async () => {
    const answer = await prepare(rig({ network: 'regtest' }), invoice({ hrp: 'lnbcrt1000000n' }))
    expect(answer.target.startsWith('bcrt1p')).toBe(true)
    expect(readKeep(answer.keep)?.net).toBe('regtest')
  })

  it('refuses an amount the pair no longer takes without asking for a swap', async () => {
    const r = rig({ pair: { ...PAIR, minimalSats: 200_000 } })
    expect(await refused(prepare(r))).toContain('outside what Boltz takes')
    expect(asked(r, 'createSubmarine')).toBe(0)
  })
})

describe('a swap the service made that is not the one asked for', () => {
  const other = honestSwap({ paymentHash: new Uint8Array(32).fill(1), refundPublicKey: keyOf(99), timeoutBlockHeight: TIP + 144, expectedAmount: 100_562 })
  const tampers: Array<[string, (swap: SubmarineSwap) => SubmarineSwap]> = [
    ['another claim key', (swap) => ({ ...swap, claimPublicKey: hex.encode(keyOf(4)) })],
    ['another address', (swap) => ({ ...swap, address: other.address })],
    ['a payment link for another amount', (swap) => ({ ...swap, bip21: swap.bip21.replace(/amount=[0-9.]+/, 'amount=0.5') })],
    ['a refund height that is not the one in the refund script', (swap) => ({ ...swap, timeoutBlockHeight: swap.timeoutBlockHeight + 1 })],
    ['a claim script for another payment hash', (swap) => ({ ...swap, swapTree: { ...swap.swapTree, claimLeaf: other.swapTree.claimLeaf } })]
  ]
  it.each(tampers)('refuses %s and keeps nothing', async (_name, tamper) => {
    expect(await refused(prepare(rig({ tamper })))).toContain('not the one asked for')
  })

  it('refuses a lockup larger than the invoice and every fee it was shown, and one less than the invoice', async () => {
    expect(await refused(prepare(rig({ expectedAmount: Number(AMOUNT + FEE) + 1 })))).toContain('more than the invoice')
    expect(await refused(prepare(rig({ expectedAmount: Number(AMOUNT) - 1 })))).not.toBe('resolved')
  })

  it('takes a lockup as low as the invoice and as high as the fees allow', async () => {
    expect((await prepare(rig({ expectedAmount: Number(AMOUNT) }))).input).toBe(String(AMOUNT))
    expect((await prepare(rig({ expectedAmount: Number(AMOUNT + FEE) }))).input).toBe(String(AMOUNT + FEE))
  })

  it('refuses a refund height outside the window the invoice can be paid in and the coins come back in', async () => {
    expect(await refused(prepare(rig({ blocks: SWAP_TIMEOUT_MIN_BLOCKS - 1 })))).toContain('outside the window')
    expect(await refused(prepare(rig({ blocks: SWAP_TIMEOUT_MAX_BLOCKS + 1 })))).toContain('outside the window')
    for (const blocks of [SWAP_TIMEOUT_MIN_BLOCKS, 1008, SWAP_TIMEOUT_MAX_BLOCKS]) expect((await prepare(rig({ blocks }))).output).toBe(String(AMOUNT))
  })

  it('answers a refusal of the service as one, and a service that is down as a failure that is no refusal', async () => {
    expect(await refused(prepare(rig({ create: async () => { throw nodeError('invalid') } })))).toContain('refused')
    expect(await refused(prepare(rig({ create: async () => { throw nodeError('timeout') } })))).toContain('other:')
  })
})

describe('following and taking back through the facilitator code', () => {
  function followRig () {
    const r = rig()
    const n = node()
    mine(n)
    r.answers[BTC_READ_CODE] = {
      getBlockHeight: async () => n.tip,
      getUTXOs: async () => n.utxos,
      getAddressHistory: async () => n.listed.map((txid) => ({ txid, sats: n.deposits.includes(txid) ? 1 : -1, height: n.unmined.includes(txid) ? null : 899_990 })),
      getTransaction: async (txid) => n.raws.has(txid as string) ? { raw: n.raws.get(txid as string), height: null, confirmations: n.confirmations.get(txid as string) ?? 0 } : null
    }
    return { ...r, n }
  }
  const keep = async (): Promise<string> => (await import('./swap-builder.js')).keepOf()

  it('answers where the lock stands, the step at the height and the refund as a PSBT that ends as returned', async () => {
    const r = followRig()
    const text = await keep()
    const waiting = await r.call('status', TXID, text)
    expect(declared('status', waiting)).toBe(true)
    r.n.tip = 900_144
    expect((await r.call('status', TXID, text)).state).toBe('step')
    const next = await r.call('next', TXID, text, { address: 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4', feeRate: 12 })
    expect(next).toMatchObject({ kind: 'spend', standard: 'BTC_0_1', ends: 'returned' })
    expect(declared('next', next)).toBe(true)
    claim(r.n)
    expect((await r.call('status', TXID, text)).state).toBe('sent')
  })

  it('fails to answer, and never ends the leg, for a note it cannot read', async () => {
    const r = followRig()
    for (const fn of ['status', 'next']) expect(await refused(r.call(fn, TXID, '{"v":2}', { address: 'x', feeRate: 1 }))).toContain('other:')
    expect(r.calls).toEqual([])
  })
})
