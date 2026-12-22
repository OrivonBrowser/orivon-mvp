// The functions of the facilitator code over one swap of Boltz: Bitcoin locked on chain pays a Lightning invoice. A quote reads Boltz's fees and limits and so tells it
// nothing of who pays or is paid. `prepare` is asked only after the person has paid: it reads the invoice itself, asks Boltz for a swap with the key made for the leg,
// rebuilds the swap's scripts and address from its own inputs, and answers the deposit only when what Boltz made is exactly that. What the leg keeps is enough to
// follow the lock and take it back (`keep.ts`, `follow.ts`).
import { hex } from '@scure/base'
import type { IntegrationCallContext, IntegrationImplementation, OrivonIntegrationHost } from '../../../contracts/index.js'
import { Bolt11Error, decodeBolt11 } from '../../../payments/bolt11.js'
import type { Bolt11Invoice } from '../../../payments/bolt11.js'
import { BOLTZ_CODE, BTC_READ_CODE } from './declaration.js'
import type { SubmarinePair, SubmarineSwap } from './client.js'
import { follow, refundOf } from './follow.js'
import type { ChainReads, FollowDeps } from './follow.js'
import { readKeep, writeKeep } from './keep.js'
import type { Lock, LockNetwork } from './keep.js'
import { SwapRefused, verifySwap } from './lock-tree.js'

export const BITCOIN = { standard: 'BTC_0_1', asset: 'BTC' } as const
export const LIGHTNING = { standard: 'LN_0_1', asset: 'BTC' } as const

/** How long a quoted fee is shown as current: an Account may take minutes to be asked and to sign. */
export const QUOTE_LIFETIME_MS = 300_000
/** The time the lockup is expected to take to confirm (three blocks, *provisional*): an invoice that lapses before this has passed would be paid after it died. */
export const LOCKUP_CONFIRMATION_SECONDS = 1800
/** The blocks between the chain's tip and the height the coins can be refunded from. A window, not Boltz's promise: *provisional*; the upper end is the sample configuration's 1008-block Taproot swap timeout plus a day, and the live service's range would settle it. */
export const SWAP_TIMEOUT_MIN_BLOCKS = 72
export const SWAP_TIMEOUT_MAX_BLOCKS = 1152
/** The blocks that must remain before the refund height for coins to be locked: three to confirm, and the rest for the service to pay. *Provisional*. */
export const LOCKUP_MIN_BLOCKS = 36
/** How long a block is taken to need when the last moment to send a deposit is told as a time: half the usual ten minutes, so the time errs early. *Provisional*. */
const SHORT_BLOCK_MS = 300_000
const SECONDS_PER_BLOCK = 600
const MSAT_PER_SAT = 1000n

export interface SwapRowOptions {
  readonly network?: LockNetwork
  readonly now?: () => number
}

const record = (value: unknown): Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {}
const INVOICE_NETWORK = { mainnet: 'bitcoin', regtest: 'regtest' } as const

/** The service's fee on `sats`, rounded up to a whole satoshi, as the service rounds it. */
export function serviceFee (sats: bigint, feeMilliPercent: number): bigint {
  return (sats * BigInt(feeMilliPercent) + 99_999n) / 100_000n
}

const feeOf = (sats: bigint, pair: SubmarinePair): bigint => serviceFee(sats, pair.feeMilliPercent) + BigInt(pair.minerFeeSats)

const sameAsset = (value: unknown, asset: { readonly standard: string, readonly asset: string }): boolean => record(value)['standard'] === asset.standard && record(value)['asset'] === asset.asset
const isPair = (from: unknown, to: unknown): boolean => sameAsset(from, BITCOIN) && sameAsset(to, LIGHTNING)
const units = (value: unknown): bigint | undefined => typeof value === 'string' && /^\d{1,40}$/.test(value) ? BigInt(value) : undefined

export function createSwapRow (host: Pick<OrivonIntegrationHost, 'refusal'>, options: SwapRowOptions = {}): IntegrationImplementation {
  const network = options.network ?? 'mainnet'
  const now = options.now ?? Date.now
  const skips: FollowDeps['skips'] = new Map()
  const refuse = (words: string): never => { throw host.refusal(words) }

  /** One function of a code the integration uses, asked for this call. A node's refusal is the facilitator's refusal; any other failure is thrown as it came. */
  async function ask (context: IntegrationCallContext, code: string, fn: string, ...args: unknown[]): Promise<unknown> {
    const handle = await context.use(code) as unknown as Readonly<Record<string, ((...args: unknown[]) => Promise<unknown>) | undefined>> | null
    const call = handle?.[fn]
    if (call === undefined) throw Object.assign(new Error('no node answers this'), { code: 'unavailable' })
    try {
      return await call(...args)
    } catch (error) {
      if (record(error)['code'] === 'invalid') return refuse('the swap service refused the request')
      throw error
    }
  }

  const pairsOf = async (context: IntegrationCallContext): Promise<SubmarinePair> => await ask(context, BOLTZ_CODE, 'pairs') as SubmarinePair

  const chainOf = (context: IntegrationCallContext): ChainReads => {
    const read = async (fn: string, ...args: unknown[]): Promise<unknown> => await ask(context, BTC_READ_CODE, fn, ...args)
    return {
      tip: async () => await read('getBlockHeight') as number,
      unspent: async (address) => await read('getUTXOs', address) as Awaited<ReturnType<ChainReads['unspent']>>,
      history: async (address) => await read('getAddressHistory', address) as Awaited<ReturnType<ChainReads['history']>>,
      transaction: async (txid) => await read('getTransaction', txid) as Awaited<ReturnType<ChainReads['transaction']>>
    }
  }

  const followDeps = (context: IntegrationCallContext): FollowDeps => ({
    chain: chainOf(context),
    swapStatus: async (id) => {
      const answer = await ask(context, BOLTZ_CODE, 'swapStatus', id)
      return answer === null ? null : record(answer)['status'] as string
    },
    now,
    skips
  })

  /** The invoice of a leg, or the words of why it is not one this swap pays. It sends nothing. */
  function invoiceOf (destination: unknown, output: bigint): { readonly invoice: Bolt11Invoice } | { readonly refused: string } {
    let invoice: Bolt11Invoice
    try {
      invoice = decodeBolt11(typeof destination === 'string' ? destination : '')
    } catch (error) {
      if (error instanceof Bolt11Error) return { refused: `the invoice cannot be paid: ${error.reason}` }
      throw error
    }
    if (invoice.network !== INVOICE_NETWORK[network]) return { refused: 'the invoice is for another network' }
    if (invoice.amountMsat === null || invoice.amountMsat <= 0n) return { refused: 'the invoice names no amount' }
    if (invoice.amountMsat % MSAT_PER_SAT !== 0n) return { refused: 'the invoice is not a whole number of satoshis' }
    if (invoice.amountMsat / MSAT_PER_SAT !== output) return { refused: 'the invoice is not for the amount of the leg' }
    if (now() + LOCKUP_CONFIRMATION_SECONDS * 1000 >= invoice.expiresAt * 1000) return { refused: 'the invoice lapses before the coins would be locked' }
    return { invoice }
  }

  const keptOf = (keep: unknown): Lock => {
    const lock = readKeep(keep)
    // A note this version cannot read is a failure to answer and never an end: the lock it stands for may hold coins.
    if (lock === null) throw new Error('the kept swap cannot be read')
    return lock
  }

  return {
    quote: async (context, request) => {
      const { from, to, amount } = record(request)
      const wanted = units(amount)
      if (!isPair(from, to) || wanted === undefined || wanted <= 0n) return { legs: [] }
      const pair = await pairsOf(context)
      if (wanted < BigInt(pair.minimalSats) || wanted > BigInt(pair.maximalSats)) return { legs: [] }
      const fee = feeOf(wanted, pair)
      return {
        legs: [{
          from: { ...BITCOIN },
          to: { ...LIGHTNING },
          mechanism: 'lightning',
          input: String(wanted + fee),
          output: String(wanted),
          fee: { asset: { ...BITCOIN }, amount: String(fee) },
          expiresAt: now() + QUOTE_LIFETIME_MS,
          duration: { expected: LOCKUP_CONFIRMATION_SECONDS, worst: SWAP_TIMEOUT_MAX_BLOCKS * SECONDS_PER_BLOCK },
          custody: 'time-locked',
          timelockBlocks: SWAP_TIMEOUT_MAX_BLOCKS,
          whoCanStop: ['provider'],
          ifItFails: `refund after the swap's timeout block, at most ${String(SWAP_TIMEOUT_MAX_BLOCKS)} blocks (about ${String(Math.round((SWAP_TIMEOUT_MAX_BLOCKS * SECONDS_PER_BLOCK) / 3600))} hours) after it is made`,
          contracts: [],
          steps: 1,
          shape: 'deposit',
          key: true
        }]
      }
    },

    check: async (_context, leg, destination) => {
      const output = units(record(leg)['output'])
      if (output === undefined || !isPair(record(leg)['from'], record(leg)['to'])) return { refused: 'not a leg of this swap' }
      const read = invoiceOf(destination, output)
      return 'refused' in read ? { refused: read.refused } : {}
    },

    prepare: async (context, leg, details) => {
      const { from, to, input, output } = record(leg)
      const { destination, refundKey } = record(details)
      const wanted = units(output)
      const quoted = units(input)
      if (!isPair(from, to) || wanted === undefined || quoted === undefined) return refuse('not a leg of this swap')
      if (typeof refundKey !== 'string' || !/^0[23][0-9a-f]{64}$/.test(refundKey)) return refuse('no key was made for this leg')
      const read = invoiceOf(destination, wanted)
      if ('refused' in read) return refuse(read.refused)
      const invoice = read.invoice

      const pair = await pairsOf(context)
      if (wanted < BigInt(pair.minimalSats) || wanted > BigInt(pair.maximalSats)) return refuse('the amount is outside what Boltz takes')
      const ceiling = wanted + feeOf(wanted, pair)
      // A price that changed makes no swap: the changed amounts go back, and the person confirms them before anything is asked.
      if (ceiling !== quoted) return { input: String(ceiling), output: String(wanted), fee: { asset: { ...BITCOIN }, amount: String(ceiling - wanted) }, target: '', steps: [] }
      const tip = await chainOf(context).tip()

      const text = (destination as string).toLowerCase()
      const swap = await ask(context, BOLTZ_CODE, 'createSubmarine', { invoice: text, refundPublicKey: refundKey, pairHash: pair.hash }) as SubmarineSwap
      let verified
      try {
        verified = verifySwap(swap, { paymentHash: invoice.paymentHash, refundPublicKey: hex.decode(refundKey), network })
      } catch (error) {
        if (error instanceof SwapRefused) return refuse(`the swap is not the one asked for: ${error.reason}`)
        throw error
      }
      if (BigInt(swap.expectedAmount) < wanted || BigInt(swap.expectedAmount) > ceiling) return refuse('the lockup is for more than the invoice and the fees asked')
      const blocks = swap.timeoutBlockHeight - tip
      if (blocks < SWAP_TIMEOUT_MIN_BLOCKS || blocks > SWAP_TIMEOUT_MAX_BLOCKS) return refuse('the refund height is outside the window')

      const keep = writeKeep({ net: network, id: swap.id, hash: hex.encode(invoice.paymentHash), claim: swap.claimPublicKey, refund: refundKey, height: swap.timeoutBlockHeight, lock: swap.expectedAmount, sats: Number(wanted), address: verified.address })
      // What cannot be read back would leave coins with no way out, so nothing is answered for it.
      if (readKeep(keep) === null) return refuse('the swap cannot be kept')
      const lapses = invoice.expiresAt * 1000 - LOCKUP_CONFIRMATION_SECONDS * 1000
      const nearHeight = now() + (blocks - LOCKUP_MIN_BLOCKS) * SHORT_BLOCK_MS
      return {
        input: String(swap.expectedAmount),
        output: String(wanted),
        fee: { asset: { ...BITCOIN }, amount: String(BigInt(swap.expectedAmount) - wanted) },
        target: verified.address,
        steps: [{ kind: 'deposit', to: verified.address, amount: String(swap.expectedAmount), sendBy: Math.min(lapses, nearHeight) }],
        keep
      }
    },

    status: async (context, transaction, keep) => await follow(followDeps(context), keptOf(keep), transaction as string),

    next: async (context, transaction, keep, request) => {
      const { address, feeRate } = record(request)
      const psbt = await refundOf(chainOf(context), keptOf(keep), transaction as string, address as string, feeRate as number)
      return { kind: 'spend', standard: 'BTC_0_1', psbt, ends: 'returned' }
    }
  }
}
