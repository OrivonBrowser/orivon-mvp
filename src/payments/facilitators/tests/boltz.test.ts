import { hex } from '@scure/base'
import { describe, expect, it, vi } from 'vitest'
import { BoltzError } from '../../clients/boltz.js'
import type { BoltzClient, SubmarinePair, SubmarineRequest, SubmarineSwap } from '../../clients/boltz.js'
import { checkQuotedLeg } from '../../check-quote.js'
import { composeRoutes } from '../../compose.js'
import { changesOnPrepare, FeeUnreadable } from '../../facilitator.js'
import { MAX_BTC_FEE_RATE } from '../../fees.js'
import type { Facilitator } from '../../facilitator.js'
import { validInvoice } from '../../lightning/tests/invoice-builder.js'
import type { Leg, LegRequest } from '../../types.js'
import { BITCOIN, BoltzRefusal, LIGHTNING, QUOTE_LIFETIME_MS, SWAP_TIMEOUT_MAX_BLOCKS, SWAP_TIMEOUT_MIN_BLOCKS, createBoltzFacilitator, serviceFee } from '../boltz.js'
import type { BoltzNetwork, BoltzSwapRecord } from '../boltz.js'
import { BOLTZ_KEY, honestSwap, keyOf } from './swap-builder.js'

const NOW = 1_800_000_000_000
const TIP = 900_000
const HASH = new Uint8Array(32).fill(0x42)
const AMOUNT = 100_000n
/** 0.1 % of the amount, and the miner fee of the pair. */
const FEE = 562n
const PAIR: SubmarinePair = { hash: 'ab'.repeat(32), minimalSats: 1_000, maximalSats: 25_000_000, feeMilliPercent: 100, minerFeeSats: 462 }
const REQUEST: LegRequest = { from: BITCOIN, to: LIGHTNING, amount: AMOUNT }
const LIMITS = { maxQuoteLifetimeMs: 300_000 }

interface Options {
  readonly network?: BoltzNetwork
  readonly pair?: SubmarinePair
  readonly pairs?: BoltzClient['pairs']
  /** Changes the swap the honest service made before it is returned. */
  readonly tamper?: (swap: SubmarineSwap, request: SubmarineRequest) => SubmarineSwap
  readonly create?: BoltzClient['createSubmarine']
  readonly tip?: number
  readonly expectedAmount?: number
  readonly blocks?: number
  readonly save?: (record: BoltzSwapRecord) => Promise<void>
  /** The Account the key source names for the key it reserves. */
  readonly account?: string
  /** The rate the lockup is built at; left out, the facilitator is given no rate to read. */
  readonly rate?: number | null
}

function rig (options: Options = {}) {
  const network = options.network ?? 'mainnet'
  const service = {
    pairs: vi.fn(options.pairs ?? (async () => options.pair ?? PAIR)),
    createSubmarine: vi.fn(options.create ?? (async (request: SubmarineRequest) => {
      const swap = honestSwap({
        paymentHash: HASH,
        refundPublicKey: hex.decode(request.refundPublicKey),
        timeoutBlockHeight: (options.tip ?? TIP) + (options.blocks ?? 144),
        expectedAmount: options.expectedAmount ?? Number(AMOUNT + FEE),
        network
      })
      return options.tamper === undefined ? swap : options.tamper(swap, request)
    })),
    swapStatus: vi.fn(async () => null)
  } satisfies BoltzClient
  let index = 0
  const reserve = vi.fn(async () => {
    index += 1
    return { index, publicKey: keyOf(10 + index), ...(options.account === undefined ? {} : { account: options.account }) }
  })
  const saved: BoltzSwapRecord[] = []
  const save = vi.fn(options.save ?? (async (record: BoltzSwapRecord) => { saved.push(record) }))
  const facilitator: Facilitator = createBoltzFacilitator({
    service,
    network,
    now: () => NOW,
    tipHeight: async () => options.tip ?? TIP,
    refundKeys: { reserve },
    swaps: { save },
    ...(options.rate === undefined ? {} : { bitcoinFeeRate: async () => options.rate ?? null })
  })
  return { facilitator, service, reserve, save, saved }
}

const invoice = (over: { amountSats?: number, expirySeconds?: number, hrp?: string, timestamp?: number } = {}): string => validInvoice({ hash: HASH, amountSats: 100_000, expirySeconds: 86_400, timestamp: NOW / 1000, ...over })

async function legOf (facilitator: Facilitator): Promise<Leg> {
  const quotes = await facilitator.quote(REQUEST)
  const checked = checkQuotedLeg(quotes[0], REQUEST, facilitator, NOW, LIMITS)
  if ('drop' in checked) throw new Error(`the quote was dropped: ${checked.drop}`)
  return checked.leg
}

const refusal = async (promise: Promise<unknown>): Promise<string> => await promise.then(() => 'resolved', (error: unknown) => error instanceof BoltzRefusal ? error.reason : `other: ${String(error)}`)

describe('the fee Boltz takes', () => {
  it('rounds the percentage up to a whole satoshi, as the service does', () => {
    expect(serviceFee(100_000n, 100)).toBe(100n)
    expect(serviceFee(1_000n, 100)).toBe(1n)
    expect(serviceFee(1_001n, 100)).toBe(2n)
    expect(serviceFee(1n, 100)).toBe(1n)
    expect(serviceFee(100_000n, 0)).toBe(0n)
    expect(serviceFee(10_000_000n, 25)).toBe(2_500n)
  })
})

describe('the network fee of the lockup', () => {
  // The lockup pays the swap address, a Taproot output of 43 virtual bytes, from one input of 68, in a frame of 11: at 10 satoshis per byte, 1,220.
  const LOCKUP_FEE = 1_220n
  const ask = { unit: { symbol: 'BTC', decimals: 8 }, accepts: [{ asset: LIGHTNING, amount: '0.001' }] }
  const supported = [{ asset: BITCOIN, decimals: 8 }, { asset: LIGHTNING, decimals: 8 }]
  const plan = async (facilitator: Facilitator, balance: bigint) => await composeRoutes({ ask, holdings: [{ asset: BITCOIN, balance }], quoters: [facilitator], supported, now: NOW })

  it('is stated beside the input when the facilitator reads the rate, rounded up, and not otherwise', async () => {
    expect((await rig({ rate: 10.2 }).facilitator.quote(REQUEST))[0]?.network).toEqual({ kind: 'bitcoin', rate: 11 })
    expect(Object.keys((await rig().facilitator.quote(REQUEST))[0] ?? {})).not.toContain('network')
  })

  it('quotes nothing at a rate a payment is not built under, or while the rate cannot be read', async () => {
    for (const rate of [MAX_BTC_FEE_RATE + 1, 0, Number.NaN, null]) await expect(rig({ rate }).facilitator.quote(REQUEST), String(rate)).rejects.toBeInstanceOf(FeeUnreadable)
  })

  it('is offered at the input and the fee of the lockup, and not a satoshi under it', async () => {
    const { facilitator } = rig({ rate: 10 })
    const input = AMOUNT + FEE
    expect((await plan(facilitator, input + LOCKUP_FEE)).routes).toHaveLength(1)
    const short = await plan(facilitator, input + LOCKUP_FEE - 1n)
    expect(short.routes).toEqual([])
    expect(short.feeShort).toEqual([{ asset: BITCOIN, feeAsset: BITCOIN }])
  })
})

describe('a quote', () => {
  it('prices the pair from its fees and limits and passes the browser\'s own check of a quoted leg', async () => {
    const { facilitator } = rig()
    const quotes = await facilitator.quote(REQUEST)
    expect(quotes).toEqual([{
      from: BITCOIN,
      to: LIGHTNING,
      mechanism: 'lightning',
      input: AMOUNT + FEE,
      output: AMOUNT,
      fee: { asset: BITCOIN, amount: FEE },
      expiresAt: NOW + QUOTE_LIFETIME_MS,
      duration: { expected: 1800, worst: SWAP_TIMEOUT_MAX_BLOCKS * 600 },
      custody: 'time-locked',
      timelockBlocks: SWAP_TIMEOUT_MAX_BLOCKS,
      whoCanStop: ['provider'],
      ifItFails: expect.stringContaining('refund') as unknown
    }])
    const leg = await legOf(facilitator)
    expect(leg).toMatchObject({ facilitator: 'builtin:boltz-swap', provider: 'https://api.boltz.exchange', inputs: { custody: 'time-locked', timelockBlocks: SWAP_TIMEOUT_MAX_BLOCKS, whoCanStop: ['provider'] } })
    expect(leg.target).toBeUndefined()
  })

  it('serves Bitcoin to Lightning and nothing else', async () => {
    const { facilitator, service } = rig()
    expect(facilitator.serves?.(BITCOIN, LIGHTNING)).toBe(true)
    expect(facilitator.serves?.(LIGHTNING, BITCOIN)).toBe(false)
    expect(facilitator.serves?.(BITCOIN, { code: 'ETH_0_1', asset: 'ETH' })).toBe(false)
    expect(await facilitator.quote({ from: LIGHTNING, to: BITCOIN, amount: AMOUNT })).toEqual([])
    expect(await facilitator.quote({ from: BITCOIN, to: { code: 'LN_0_1', asset: 'USDC' }, amount: AMOUNT })).toEqual([])
    expect(await facilitator.quote({ ...REQUEST, amount: 0n })).toEqual([])
    expect(service.pairs).not.toHaveBeenCalled()
  })

  it('quotes nothing outside the limits of the pair and reads them from the service each time', async () => {
    const { facilitator, service } = rig()
    expect(await facilitator.quote({ ...REQUEST, amount: 999n })).toEqual([])
    expect(await facilitator.quote({ ...REQUEST, amount: 1_000n })).toHaveLength(1)
    expect(await facilitator.quote({ ...REQUEST, amount: 25_000_000n })).toHaveLength(1)
    expect(await facilitator.quote({ ...REQUEST, amount: 25_000_001n })).toEqual([])
    expect(service.pairs).toHaveBeenCalledTimes(4)
  })

  it('tells the service nothing of who pays or is paid: two renders of the sheet and a Cancel create no swap and spend no refund key', async () => {
    const { facilitator, service, reserve, save } = rig()
    await facilitator.quote(REQUEST)
    await facilitator.quote(REQUEST)
    expect(service.pairs).toHaveBeenCalledTimes(2)
    expect(service.createSubmarine).not.toHaveBeenCalled()
    expect(service.swapStatus).not.toHaveBeenCalled()
    expect(reserve).not.toHaveBeenCalled()
    expect(save).not.toHaveBeenCalled()
    for (const [call] of service.pairs.mock.calls) expect(call === undefined || Object.keys(call).every((key) => key === 'signal' || key === 'deadlineAt')).toBe(true)
  })

  it('answers a service that cannot answer as a refusal for the planner to drop, not as a quote', async () => {
    const down = rig({ pairs: async () => { throw new BoltzError('unavailable', 'down') } })
    expect(await refusal(down.facilitator.quote(REQUEST))).toBe('service')
  })

  it('passes on the abort of the person as it was, not as a refusal', async () => {
    const reason = new Error('the person left')
    const asker = new AbortController()
    const { facilitator } = rig({ pairs: async (call) => await new Promise((_resolve, reject) => { call?.signal?.addEventListener('abort', () => { reject(call.signal?.reason) }) }) })
    const pending = facilitator.quote(REQUEST, asker.signal)
    asker.abort(reason)
    await expect(pending).rejects.toBe(reason)
  })
})

describe('preparing the swap after the person has paid', () => {
  it('reads the invoice, asks for the swap with a fresh refund key and the pair hash it priced from, and gives the verified address', async () => {
    const { facilitator, service, reserve, saved } = rig()
    const leg = await legOf(facilitator)
    const text = invoice()
    const prepared = await facilitator.prepare(leg, { destination: text })
    expect(reserve).toHaveBeenCalledTimes(1)
    expect(service.createSubmarine).toHaveBeenCalledTimes(1)
    const request = service.createSubmarine.mock.calls[0]?.[0]
    expect(request).toEqual({ invoice: text, refundPublicKey: hex.encode(keyOf(11)), pairHash: PAIR.hash })
    expect(prepared).toEqual({ input: AMOUNT + FEE, output: AMOUNT, fee: { asset: BITCOIN, amount: FEE }, target: saved[0]?.address })
    expect(prepared.target.startsWith('bc1p')).toBe(true)
    expect(changesOnPrepare(leg, prepared)).toEqual([])
  })

  it('keeps the Account the refund key is of with the swap, and none when the key source names none', async () => {
    const named = rig({ account: 'Savings' })
    await named.facilitator.prepare(await legOf(named.facilitator), { destination: invoice() })
    expect(named.saved[0]).toMatchObject({ account: 'Savings' })
    const unnamed = rig()
    await unnamed.facilitator.prepare(await legOf(unnamed.facilitator), { destination: invoice() })
    expect(unnamed.saved[0]).not.toHaveProperty('account')
  })

  it('keeps no address for the refund to pay: that is chosen when the refund falls due, so a swap that never refunds takes none', async () => {
    const { facilitator, saved } = rig()
    await facilitator.prepare(await legOf(facilitator), { destination: invoice() })
    expect(saved[0]).not.toHaveProperty('refundAddress')
    expect(saved[0]).not.toHaveProperty('refundAddressPath')
  })

  it('asks the service in lowercase whatever case the invoice was handed over in', async () => {
    const { facilitator, service } = rig()
    await facilitator.prepare(await legOf(facilitator), { destination: invoice().toUpperCase() })
    expect(service.createSubmarine.mock.calls[0]?.[0].invoice).toBe(invoice())
  })

  it('keeps everything the refund is built from before it returns, so nothing is locked that cannot be taken back', async () => {
    const { facilitator, saved } = rig()
    const text = invoice()
    await facilitator.prepare(await legOf(facilitator), { destination: text })
    expect(saved).toHaveLength(1)
    const record = saved[0]
    expect(record).toMatchObject({
      id: 'Ab12Cd34Ef',
      network: 'mainnet',
      createdAt: NOW,
      invoice: text,
      paymentHash: hex.encode(HASH),
      invoiceSats: 100_000,
      refundIndex: 1,
      refundPublicKey: hex.encode(keyOf(11)),
      claimPublicKey: hex.encode(BOLTZ_KEY),
      timeoutBlockHeight: TIP + 144,
      expectedAmount: Number(AMOUNT + FEE)
    })
    for (const field of ['address', 'internalKey', 'merkleRoot', 'outputKey', 'claimLeaf', 'refundLeaf'] as const) expect(record?.[field], field).toMatch(/^[0-9a-z]+$/)
    expect(record?.internalKey).toHaveLength(64)
    expect(record?.merkleRoot).toHaveLength(64)
  })

  it('does not return a target when the swap could not be kept', async () => {
    const { facilitator } = rig({ save: async () => { throw new Error('disk full') } })
    await expect(facilitator.prepare(await legOf(facilitator), { destination: invoice() })).rejects.toThrow('disk full')
  })

  it('uses a refund key of its own for every swap', async () => {
    const { facilitator, reserve, saved } = rig()
    const leg = await legOf(facilitator)
    await facilitator.prepare(leg, { destination: invoice() })
    await facilitator.prepare(leg, { destination: invoice() })
    expect(reserve).toHaveBeenCalledTimes(2)
    expect(saved.map((record) => record.refundIndex)).toEqual([1, 2])
    expect(new Set(saved.map((record) => record.refundPublicKey)).size).toBe(2)
  })

  it('gives a lockup below the quote back as it is and reports the change', async () => {
    const { facilitator } = rig({ expectedAmount: Number(AMOUNT + FEE) - 40 })
    const leg = await legOf(rig().facilitator)
    const prepared = await facilitator.prepare(leg, { destination: invoice() })
    expect(prepared.input).toBe(AMOUNT + FEE - 40n)
    expect(changesOnPrepare(leg, prepared)).toEqual(['input', 'fee'])
  })

  it('makes no swap and spends no key when the fees changed since the quote, and makes it on the re-quoted leg', async () => {
    const dearer = { ...PAIR, feeMilliPercent: 200 }
    const { facilitator, service, reserve, save } = rig({ pair: dearer, expectedAmount: 100_000 + 200 + 462 })
    const leg = await legOf(rig().facilitator)
    const prepared = await facilitator.prepare(leg, { destination: invoice() })
    expect(prepared).toEqual({ input: 100_662n, output: AMOUNT, fee: { asset: BITCOIN, amount: 662n }, target: '' })
    expect(changesOnPrepare(leg, prepared)).toEqual(['input', 'fee'])
    expect(service.createSubmarine).not.toHaveBeenCalled()
    expect(reserve).not.toHaveBeenCalled()
    expect(save).not.toHaveBeenCalled()
    const again = await facilitator.prepare({ ...leg, input: prepared.input, fee: prepared.fee }, { destination: invoice() })
    expect(again.input).toBe(100_662n)
    expect(again.target.startsWith('bc1p')).toBe(true)
    expect(service.createSubmarine).toHaveBeenCalledTimes(1)
    expect(reserve).toHaveBeenCalledTimes(1)
    expect(await refusal(rig({ pair: dearer, expectedAmount: 100_000 + 200 + 462 + 1 }).facilitator.prepare({ ...leg, input: 100_662n, fee: { asset: BITCOIN, amount: 662n } }, { destination: invoice() }))).toBe('bounds')
  })

  it('reads the Regtest network from a Regtest invoice and gives a Regtest address', async () => {
    const { facilitator, saved } = rig({ network: 'regtest' })
    const prepared = await facilitator.prepare(await legOf(facilitator), { destination: invoice({ hrp: 'lnbcrt1000000n' }) })
    expect(prepared.target.startsWith('bcrt1p')).toBe(true)
    expect(saved[0]?.network).toBe('regtest')
  })
})

describe('an invoice that is refused before the service is asked anything', () => {
  const cases: Array<[string, () => string, string]> = [
    ['one that is not an invoice', () => 'lnbc1notaninvoice', 'invoice'],
    ['one for another network', () => invoice({ hrp: 'lntb1000000n' }), 'network'],
    ['a Regtest one on Mainnet', () => invoice({ hrp: 'lnbcrt1000000n' }), 'network'],
    ['one with no amount', () => validInvoice({ hash: HASH, expirySeconds: 86_400, timestamp: NOW / 1000 }), 'amount'],
    ['one for a part of a satoshi', () => invoice({ hrp: 'lnbc1000005n' }), 'amount'],
    ['one for another amount than the leg', () => invoice({ amountSats: 99_999 }), 'amount'],
    ['one that lapses before the lockup would confirm', () => invoice({ expirySeconds: 1_800 }), 'expiry'],
    ['one that has lapsed', () => invoice({ expirySeconds: 60, timestamp: NOW / 1000 - 3_600 }), 'expiry']
  ]
  for (const [name, make, reason] of cases) {
    it(`refuses ${name}`, async () => {
      const { facilitator, service, reserve, save } = rig()
      const leg = await legOf(facilitator)
      expect(await refusal(facilitator.prepare(leg, { destination: make() }))).toBe(reason)
      expect(service.createSubmarine).not.toHaveBeenCalled()
      expect(reserve).not.toHaveBeenCalled()
      expect(save).not.toHaveBeenCalled()
    })
  }

  it('accepts a fresh invoice with the default expiry of an hour', async () => {
    const { facilitator } = rig()
    const prepared = await facilitator.prepare(await legOf(facilitator), { destination: invoice({ expirySeconds: 3_600 }) })
    expect(prepared.target.startsWith('bc1p')).toBe(true)
  })

  it('refuses a leg that is not one of its own', async () => {
    const { facilitator, service } = rig()
    const leg = await legOf(facilitator)
    const before = service.pairs.mock.calls.length
    expect(await refusal(facilitator.prepare({ ...leg, from: LIGHTNING, to: BITCOIN }, { destination: invoice() }))).toBe('leg')
    expect(service.pairs).toHaveBeenCalledTimes(before)
  })

  it('refuses an amount the pair no longer takes without reserving a key', async () => {
    const { facilitator, reserve, service } = rig({ pair: { ...PAIR, minimalSats: 200_000 } })
    const leg = await legOf(rig().facilitator)
    expect(await refusal(facilitator.prepare(leg, { destination: invoice() }))).toBe('limits')
    expect(reserve).not.toHaveBeenCalled()
    expect(service.createSubmarine).not.toHaveBeenCalled()
  })

  it('refuses when the service cannot be asked for the pair', async () => {
    const { facilitator, reserve } = rig({ pairs: async () => { throw new BoltzError('unavailable', 'down') } })
    const leg = await legOf(rig().facilitator)
    expect(await refusal(facilitator.prepare(leg, { destination: invoice() }))).toBe('service')
    expect(reserve).not.toHaveBeenCalled()
  })
})

describe('a swap the service made that is not the one asked for', () => {
  const tampers: Array<[string, (swap: SubmarineSwap) => SubmarineSwap, string]> = [
    ['another claim key', (swap) => ({ ...swap, claimPublicKey: hex.encode(keyOf(4)) }), 'swap'],
    ['another address', (swap) => ({ ...swap, address: honestSwap({ paymentHash: HASH, refundPublicKey: keyOf(99), timeoutBlockHeight: TIP + 144, expectedAmount: 100_562 }).address }), 'swap'],
    ['a payment link for another amount', (swap) => ({ ...swap, bip21: swap.bip21.replace(/amount=[0-9.]+/, 'amount=0.5') }), 'swap'],
    ['a refund height that is not the one in the refund script', (swap) => ({ ...swap, timeoutBlockHeight: swap.timeoutBlockHeight + 1 }), 'swap'],
    ['a claim script for another payment hash', (swap) => ({ ...swap, swapTree: { ...swap.swapTree, claimLeaf: { version: 192, output: honestSwap({ paymentHash: new Uint8Array(32).fill(1), refundPublicKey: keyOf(11), timeoutBlockHeight: TIP + 144, expectedAmount: 100_562 }).swapTree.claimLeaf.output } } }), 'swap']
  ]
  for (const [name, tamper, reason] of tampers) {
    it(`refuses ${name} and keeps nothing`, async () => {
      const { facilitator, saved } = rig({ tamper })
      const leg = await legOf(facilitator)
      expect(await refusal(facilitator.prepare(leg, { destination: invoice() }))).toBe(reason)
      expect(saved).toEqual([])
    })
  }

  it('refuses a lockup larger than the invoice and every fee it was shown', async () => {
    const { facilitator, saved } = rig({ expectedAmount: Number(AMOUNT + FEE) + 1 })
    const leg = await legOf(facilitator)
    expect(await refusal(facilitator.prepare(leg, { destination: invoice() }))).toBe('bounds')
    expect(saved).toEqual([])
  })

  it('refuses a lockup that is less than the invoice', async () => {
    const { facilitator } = rig({ expectedAmount: Number(AMOUNT) - 1 })
    expect(await refusal(facilitator.prepare(await legOf(facilitator), { destination: invoice() }))).toBe('bounds')
  })

  it('takes a lockup as low as the invoice and as high as the fees allow', async () => {
    expect((await rig({ expectedAmount: Number(AMOUNT) }).facilitator.prepare(await legOf(rig().facilitator), { destination: invoice() })).input).toBe(AMOUNT)
    expect((await rig({ expectedAmount: Number(AMOUNT + FEE) }).facilitator.prepare(await legOf(rig().facilitator), { destination: invoice() })).input).toBe(AMOUNT + FEE)
  })

  it('refuses a refund height too near the tip to be a window the invoice can be paid in, or too far for the coins to be back in a day or two', async () => {
    const near = rig({ blocks: SWAP_TIMEOUT_MIN_BLOCKS - 1 })
    const far = rig({ blocks: SWAP_TIMEOUT_MAX_BLOCKS + 1 })
    const leg = await legOf(near.facilitator)
    expect(await refusal(near.facilitator.prepare(leg, { destination: invoice() }))).toBe('bounds')
    expect(await refusal(far.facilitator.prepare(leg, { destination: invoice() }))).toBe('bounds')
    expect(near.saved).toEqual([])
    expect(far.saved).toEqual([])
    expect((await rig({ blocks: SWAP_TIMEOUT_MIN_BLOCKS }).facilitator.prepare(leg, { destination: invoice() })).output).toBe(AMOUNT)
    expect((await rig({ blocks: SWAP_TIMEOUT_MAX_BLOCKS }).facilitator.prepare(leg, { destination: invoice() })).output).toBe(AMOUNT)
    expect((await rig({ blocks: 1008 }).facilitator.prepare(leg, { destination: invoice() })).output).toBe(AMOUNT)
  })

  it('answers a refusal of the service as one, and a service that is down as one that may have been reached', async () => {
    const refused = rig({ create: async () => { throw new BoltzError('invalid', 'no') } })
    const leg = await legOf(refused.facilitator)
    expect(await refusal(refused.facilitator.prepare(leg, { destination: invoice() }))).toBe('service')
    expect(refused.reserve).toHaveBeenCalledTimes(1)
    const down = rig({ create: async () => { throw new BoltzError('unavailable', 'down') } })
    expect(await refusal(down.facilitator.prepare(await legOf(down.facilitator), { destination: invoice() }))).toBe('service')
    expect(down.reserve).toHaveBeenCalledTimes(1)
    expect(down.saved).toEqual([])
  })
})
