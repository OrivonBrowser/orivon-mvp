// What makes a swap done, or refunded: the destination chain showing it, never the node's word. Every reason a payout the node names shows nothing is here.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ATTEMPT_MS } from '../../../../payments/bounded-fetch.js'
import { decodeAddress } from '../../../coin-lib/btc/btc-address.js'
import { dataScriptOf } from '../../../coin-lib/btc/btc-build.js'
import { depositLog, transferFailedLog, transferOutLog } from '../calls.js'
import type { DepositEvent, TransferOut } from '../calls.js'
import type { Keep, KeptPayout } from '../keep.js'
import { writeKeep } from '../keep.js'
import type { ChainLog, ChainReceipt, ChainTransaction, SwapReads } from '../node-reads.js'
import { followSwap, ROUTER_REFUSED_WORDS } from '../payout.js'
import type { DepositStatus, OutTx } from '../thornode.js'
import { outTx, swapRig } from './swap-rig.js'
import { BTC_DESTINATION, BTC_VAULT, ETH_DESTINATION, ETH_VAULT, OWN_BTC, ROUTER, USDC } from './thorchain-support.js'

const STRANGER = '0x3333333333333333333333333333333333333333'
const OTHER_CONTRACT = '0x5555555555555555555555555555555555555555'
const OWN_ETH = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'
const OUT_ID = 'ab'.repeat(32)
const DEPOSIT = '12'.repeat(32)
const MEMO_ID = DEPOSIT.toUpperCase()
const MIN = 1_000_000n
const scriptOf = (address: string): Uint8Array => decodeAddress(address)?.script ?? new Uint8Array()
const parentOf = (at: number): string => `e${at.toString(16).padStart(3, '0')}`.repeat(16)

const ETHER: KeptPayout = { chain: 'ETH', kind: 'ether', to: ETH_DESTINATION, asset: 'ETH.ETH', min: MIN.toString() }
const DOLLARS: KeptPayout = { ...ETHER, kind: 'token', asset: 'ETH.USDC', token: USDC }
const BITCOIN: KeptPayout = { chain: 'BTC', kind: 'bitcoin', to: BTC_DESTINATION, asset: 'BTC.BTC', min: MIN.toString() }
const fromBitcoin = (payout: KeptPayout): Keep => ({ source: 'BTC', payout })
const fromEther: Keep = { source: 'ETH', payout: BITCOIN, deposit: { vault: ETH_VAULT, asset: null, amount: '5', router: ROUTER } }
const TOOK: DepositEvent = { vault: ETH_VAULT, asset: null, amount: 5n, memo: '=:BTC.BTC' }

const statusOf = (outTxs: OutTx[]): DepositStatus => ({ inboundObserved: true, inboundFinalised: true, swapPending: false, swapFinalised: true, outboundSigned: true, plannedOutTxs: [], outTxs })
const log = (address: string, made: { readonly topics: readonly string[], readonly data: Uint8Array }, over: Partial<ChainLog> = {}): ChainLog => ({ address, ...made, ...over })
const payout = (over: Partial<TransferOut> = {}): TransferOut => ({ vault: ETH_VAULT, to: ETH_DESTINATION, asset: null, amount: MIN, memo: `OUT:${MEMO_ID}`, ...over })
const receiptOf = (logs: ChainLog[], over: Partial<ChainReceipt> = {}): ChainReceipt => ({ transactionHash: `0x${OUT_ID}`, status: 1, logs, ...over })
const bitcoinOut = (over: { to?: string, amount?: bigint, memos?: string[], txid?: string, confirmations?: number } = {}): ChainTransaction => ({
  txid: over.txid ?? OUT_ID,
  confirmations: over.confirmations ?? 1,
  inputs: [],
  outputs: [{ script: scriptOf(over.to ?? BTC_DESTINATION), amount: over.amount ?? MIN }, ...(over.memos ?? [`OUT:${MEMO_ID}`]).map((memo) => ({ script: dataScriptOf(new TextEncoder().encode(memo)), amount: 0n }))]
})

/** The chains as the nodes show them, and a leg whose deposit is in a block: Bitcoin spent from `coins` coins of the person's address, or an Ethereum deposit the router took. */
function world (outs: OutTx[], coins = 1) {
  const never = async (): Promise<never> => { throw new Error('not asked here') }
  const receipts = new Map<string, ChainReceipt | 'unproved'>([[`0x${DEPOSIT}`, { transactionHash: `0x${DEPOSIT}`, status: 1, logs: [log(ROUTER, depositLog(TOOK))] }]])
  const bitcoin = new Map<string, ChainTransaction>([[DEPOSIT, { txid: DEPOSIT, confirmations: 3, inputs: Array.from({ length: coins }, (_, at) => ({ txid: parentOf(at), index: 0 })), outputs: [{ script: scriptOf(BTC_VAULT), amount: 9n }] }]])
  for (let at = 0; at < coins; at += 1) bitcoin.set(parentOf(at), { txid: parentOf(at), confirmations: 9, inputs: [], outputs: [{ script: scriptOf(OWN_BTC), amount: 10n }] })
  const asked = { bitcoin: [] as string[], status: [] as string[] }
  const reads: SwapReads = {
    quote: never, vaults: never, chainId: never, code: never,
    depositStatus: async (hash) => { asked.status.push(hash); return statusOf(outs) },
    receipt: async (id) => { const found = receipts.get(id) ?? null; if (found === 'unproved') throw new Error('no node proved it'); return found },
    sender: async (id) => id === `0x${DEPOSIT}` ? OWN_ETH : null,
    bitcoinTransaction: async (id) => { asked.bitcoin.push(id); return bitcoin.get(id) ?? null }
  }
  return { receipts, bitcoin, asked, reads, follow: async (keep: Keep) => await followSwap(reads, keep, keep.source === 'BTC' ? DEPOSIT : `0x${DEPOSIT}`) }
}

describe('a swap paid out on Ethereum', () => {
  it('is done when the router\'s receipt shows the payout to the destination tied to this deposit, at least the least confirmed', async () => {
    const w = world([outTx('ETH', OUT_ID)])
    // THORChain pays out what it swapped, which can be more than the least confirmed: what the next leg may spend is what arrived.
    w.receipts.set(`0x${OUT_ID}`, receiptOf([log(ROUTER, transferOutLog(payout({ amount: MIN + 7n })))]))
    expect(await w.follow(fromBitcoin(ETHER))).toEqual({ state: 'sent', transaction: `0x${OUT_ID}`, delivered: (MIN + 7n).toString() })
    expect(w.asked.status).toEqual([DEPOSIT])
  })

  it.each<[string, ChainReceipt | 'unproved' | null]>([
    ['nothing is on the chain', null],
    ['it is to another payee', receiptOf([log(ROUTER, transferOutLog(payout({ to: STRANGER })))])],
    ['it carries another deposit\'s memo', receiptOf([log(ROUTER, transferOutLog(payout({ memo: `OUT:${'F'.repeat(64)}` })))])],
    ['it carries the refund memo', receiptOf([log(ROUTER, transferOutLog(payout({ memo: `REFUND:${MEMO_ID}` })))])],
    ['it is short', receiptOf([log(ROUTER, transferOutLog(payout({ amount: MIN - 1n })))])],
    ['it is of another asset', receiptOf([log(ROUTER, transferOutLog(payout({ asset: USDC })))])],
    ['another contract wrote it', receiptOf([log(OTHER_CONTRACT, transferOutLog(payout()))])],
    ['a reorganisation removed it', receiptOf([log(ROUTER, transferOutLog(payout()), { removed: true })])],
    ['its transaction was reverted', receiptOf([log(ROUTER, transferOutLog(payout()))], { status: 0 })],
    ['the receipt is of another transaction', receiptOf([log(ROUTER, transferOutLog(payout()))], { transactionHash: `0x${'cd'.repeat(32)}` })],
    ['the router took it back to the vault', receiptOf([log(ROUTER, transferOutLog(payout())), log(ROUTER, transferFailedLog(payout()))])],
    ['no node proved the receipt', 'unproved']
  ])('is not done on a node\'s word: %s', async (_why, receipt) => {
    const w = world([outTx('ETH', OUT_ID)])
    if (receipt !== null) w.receipts.set(`0x${OUT_ID}`, receipt)
    expect(await w.follow(fromBitcoin(ETHER))).toEqual({ state: 'waiting' })
  })

  it('is not done on a receipt the node says it did not prove', async () => {
    const r = swapRig()
    r.chains.status = statusOf([outTx('ETH', OUT_ID)])
    r.chains.receipts.set(`0x${OUT_ID}`, receiptOf([log(ROUTER, transferOutLog(payout()))]))
    r.chains.proven = false
    expect(await r.call('status', DEPOSIT, writeKeep(fromBitcoin(ETHER)))).toEqual({ state: 'waiting' })
    r.chains.proven = true
    expect(await r.call('status', DEPOSIT, writeKeep(fromBitcoin(ETHER)))).toMatchObject({ state: 'sent' })
  })

  it('is still done when the bounce the router wrote was another payee\'s, or came from another contract', async () => {
    for (const bounce of [log(ROUTER, transferFailedLog(payout({ to: STRANGER }))), log(OTHER_CONTRACT, transferFailedLog(payout()))]) {
      const w = world([outTx('ETH', OUT_ID)])
      w.receipts.set(`0x${OUT_ID}`, receiptOf([log(ROUTER, transferOutLog(payout())), bounce]))
      expect((await w.follow(fromBitcoin(ETHER))).state).toBe('sent')
    }
  })

  it('must be in the pinned token when the swap pays out a token', async () => {
    const w = world([outTx('ETH', OUT_ID)])
    for (const [asset, state] of [[null, 'waiting'], [OTHER_CONTRACT, 'waiting'], [USDC, 'sent']] as const) {
      w.receipts.set(`0x${OUT_ID}`, receiptOf([log(ROUTER, transferOutLog(payout({ asset })))]))
      expect((await w.follow(fromBitcoin(DOLLARS))).state).toBe(state)
    }
  })

  it('waits while the node knows nothing of the deposit, and when it names an id that is not one, or another chain\'s', async () => {
    const unknown = world([])
    expect(await followSwap({ ...unknown.reads, depositStatus: async () => null }, fromBitcoin(ETHER), DEPOSIT)).toEqual({ state: 'waiting' })
    expect(await unknown.follow(fromBitcoin(ETHER))).toEqual({ state: 'waiting' })
    expect(await world([outTx('ETH', 'not-an-id-at-all-but-long-enough-xx'), outTx('LTC', OUT_ID)]).follow(fromBitcoin(ETHER))).toEqual({ state: 'waiting' })
  })

  it('came back when Bitcoin shows a refund to the address the deposit was paid from', async () => {
    const w = world([outTx('BTC', OUT_ID, 'refund')])
    w.bitcoin.set(OUT_ID, bitcoinOut({ to: OWN_BTC, amount: 8n, memos: [`REFUND:${MEMO_ID}`] }))
    expect(await w.follow(fromBitcoin(ETHER))).toEqual({ state: 'returned', transaction: OUT_ID })
  })

  it.each<[string, ChainTransaction]>([
    ['to another address', bitcoinOut({ to: BTC_DESTINATION, memos: [`REFUND:${MEMO_ID}`] })],
    ['of another deposit', bitcoinOut({ to: OWN_BTC, memos: [`REFUND:${'F'.repeat(64)}`] })],
    ['with no memo', bitcoinOut({ to: OWN_BTC, memos: [] })],
    ['in no block', bitcoinOut({ to: OWN_BTC, memos: [`REFUND:${MEMO_ID}`], confirmations: 0 })]
  ])('did not come back by a refund %s', async (_which, refund) => {
    const w = world([outTx('BTC', OUT_ID, 'refund')])
    w.bitcoin.set(OUT_ID, refund)
    expect(await w.follow(fromBitcoin(ETHER))).toEqual({ state: 'waiting' })
  })
})

describe('the coins a Bitcoin deposit spent', () => {
  it('are not read while a payout is found, whichever the node names first', async () => {
    const refund = '34'.repeat(32)
    for (const outs of [[outTx('ETH', OUT_ID)], [outTx('BTC', refund, 'refund'), outTx('ETH', OUT_ID)]]) {
      const w = world(outs, 40)
      w.receipts.set(`0x${OUT_ID}`, receiptOf([log(ROUTER, transferOutLog(payout()))]))
      w.bitcoin.set(refund, bitcoinOut({ txid: refund, to: OWN_BTC, memos: [`REFUND:${MEMO_ID}`] }))
      expect((await w.follow(fromBitcoin(ETHER))).state).toBe('sent')
      expect(w.asked.bitcoin.filter((id) => id !== refund)).toEqual([])
    }
  })

  it('are read no further than the first a refund goes back to', async () => {
    const w = world([outTx('BTC', OUT_ID, 'refund')], 40)
    w.bitcoin.set(OUT_ID, bitcoinOut({ to: OWN_BTC, memos: [`REFUND:${MEMO_ID}`] }))
    expect((await w.follow(fromBitcoin(ETHER))).state).toBe('returned')
    expect(w.asked.bitcoin).toEqual([OUT_ID, DEPOSIT, parentOf(0)])
  })
})

describe('a swap paid out on Bitcoin', () => {
  it('is done when a confirmed transaction pays the destination at least the least confirmed, with the memo that ties it to this deposit', async () => {
    const w = world([outTx('BTC', OUT_ID)])
    w.bitcoin.set(OUT_ID, bitcoinOut({ amount: MIN + 11n }))
    expect(await w.follow(fromEther)).toEqual({ state: 'sent', transaction: OUT_ID, delivered: (MIN + 11n).toString() })
  })

  it.each<[string, ChainTransaction]>([
    ['another payee', bitcoinOut({ to: OWN_BTC })],
    ['another deposit\'s memo', bitcoinOut({ memos: [`OUT:${'F'.repeat(64)}`] })],
    ['a short amount', bitcoinOut({ amount: MIN - 1n })],
    ['no memo', bitcoinOut({ memos: [] })],
    ['two memos', bitcoinOut({ memos: [`OUT:${MEMO_ID}`, `OUT:${MEMO_ID}`] })],
    ['no confirmation', bitcoinOut({ confirmations: 0 })],
    ['the id of another transaction', bitcoinOut({ txid: 'cd'.repeat(32) })]
  ])('is not done on a node\'s word: %s', async (_why, made) => {
    const w = world([outTx('BTC', OUT_ID)])
    w.bitcoin.set(OUT_ID, made)
    expect(await w.follow(fromEther)).toEqual({ state: 'waiting' })
  })

  it.each([[4n, 'waiting'], [9n, 'returned']] as const)('takes a Bitcoin refund of %s of a deposit of 9 as %s', async (amount, state) => {
    const w = world([outTx('BTC', OUT_ID, 'refund')])
    w.bitcoin.set(OUT_ID, bitcoinOut({ to: OWN_BTC, amount, memos: [`REFUND:${MEMO_ID}`] }))
    const keep = fromBitcoin(ETHER)
    expect((await w.follow({ ...keep, sent: '10' })).state).toBe(state)
  })

  it('does not take a refund of dust from the router for the deposit coming back', async () => {
    const w = world([outTx('ETH', OUT_ID, 'refund')])
    w.receipts.set(`0x${OUT_ID}`, receiptOf([log(ROUTER, transferOutLog(payout({ to: OWN_ETH, amount: 1n, memo: `REFUND:${MEMO_ID}` })))]))
    expect((await w.follow(fromEther)).state).toBe('waiting')
  })

  it('came back when the router refunds the deposit to the address that sent it, and not when it pays someone else', async () => {
    for (const [to, state] of [[OWN_ETH, 'returned'], [STRANGER, 'waiting']] as const) {
      const w = world([outTx('ETH', OUT_ID, 'refund')])
      w.receipts.set(`0x${OUT_ID}`, receiptOf([log(ROUTER, transferOutLog(payout({ to, amount: 4n, memo: `REFUND:${MEMO_ID}` })))]))
      expect((await w.follow(fromEther)).state).toBe(state)
    }
  })
})

describe('an Ethereum deposit', () => {
  it.each<[string, ChainReceipt]>([
    ['the router wrote nothing', receiptOf([])],
    ['another contract wrote it', receiptOf([log(OTHER_CONTRACT, depositLog(TOOK))])],
    ['it is for another vault', receiptOf([log(ROUTER, depositLog({ ...TOOK, vault: STRANGER }))])],
    ['it is for another amount', receiptOf([log(ROUTER, depositLog({ ...TOOK, amount: 4n }))])],
    ['it is of another asset', receiptOf([log(ROUTER, depositLog({ ...TOOK, asset: USDC }))])],
    ['a reorganisation removed it', receiptOf([log(ROUTER, depositLog(TOOK), { removed: true })])],
    ['the transaction was reverted', receiptOf([log(ROUTER, depositLog(TOOK))], { status: 0 })]
  ])('was not taken when %s, whatever the node says it paid out', async (_why, receipt) => {
    const w = world([outTx('BTC', OUT_ID)])
    w.bitcoin.set(OUT_ID, bitcoinOut())
    w.receipts.set(`0x${DEPOSIT}`, receipt)
    expect(await w.follow(fromEther)).toEqual({ state: 'failed', words: ROUTER_REFUSED_WORDS })
  })

  it('is neither taken nor failed while no block has it or no node proved its receipt', async () => {
    const w = world([outTx('BTC', OUT_ID)])
    w.receipts.delete(`0x${DEPOSIT}`)
    expect(await w.follow(fromEther)).toEqual({ state: 'waiting' })
    w.receipts.set(`0x${DEPOSIT}`, 'unproved')
    await expect(w.follow(fromEther)).rejects.toThrow()
  })
})

describe('the time a look at a leg has', () => {
  it('is enough to ask a second operator when the first one hangs', () => {
    const module = JSON.parse(readFileSync(new URL('../../../../standards/official/facilitator-0-2.json', import.meta.url), 'utf8')) as { functions: { status: { deadlineMs: number } } }
    expect(module.functions.status.deadlineMs).toBeGreaterThan(2 * ATTEMPT_MS)
  })
})
