import { readAnswer } from '../facilitator-payout.js'
import { describe, expect, it } from 'vitest'
import { ATTACKER, channelRig, CONTRACT, OUTPUT, paidFor, PAYOUT, paying, quoteFor, USDC, word } from './channel-rig.js'
import type { ChannelRig } from './channel-rig.js'
import { FeeNotCovered, LegError } from '../executor.js'
import { PAYEE } from './rig.js'

/** A public contract that pays this payee for other payers all day: the quote names it beside the facilitator's own. */
const BUSY = '0x7777777777777777777777777777777777777777'
const NOT_THE_DEPOSIT = `0x${'cd'.repeat(32)}`
const bytes = (hex: string): Uint8Array<ArrayBuffer> => Uint8Array.from(Buffer.from(hex.replace(/^0x/, ''), 'hex'))

interface Made { readonly receipt: ReturnType<typeof paying>, readonly input?: { readonly input: Uint8Array, readonly verified: boolean }, readonly inputOf?: string }
const withLog = (made: ReturnType<typeof paying>, log: ReturnType<typeof paidFor>): ReturnType<typeof paying> => ({ ...made, receipt: { ...made.receipt, logs: [...made.receipt.logs, log] } })

/** The leg the person confirmed, with the deposit sent and mined, and the facilitator now saying it paid in `PAYOUT`. */
async function waiting (r: ChannelRig, executor = r.executor()) {
  const state = await executor.start(await r.confirm(), r.signal)
  const mined = await executor.advance(state, r.signal)
  expect(mined.phase).toBe('confirming')
  r.world.status = () => ({ state: 'sent', transaction: PAYOUT })
  return { executor, state: mined }
}

describe('what the paying address holds at the turn of a leg', () => {
  it.each([['the token that goes in', 'tokenBalance'], ['the Ether of the fee', 'balance']] as const)('signs nothing while %s cannot be read, and never calls it short', async (_what, read) => {
    const r = channelRig()
    r.world.from = 'DAI'
    const leg = await r.confirm()
    r.eth.port[read] = async () => { throw new Error('the node did not answer') }
    const error: unknown = await r.executor().start(leg, r.signal).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(LegError)
    expect(error).not.toBeInstanceOf(FeeNotCovered)
    expect((error as LegError).kind).toBe('unavailable')
    expect(r.eth.world.signs).toBe(0)
  })
})

describe('a payout the facilitator names for a leg', () => {
  it('does not end the leg when it is another payer\'s transfer from a contract the quote also named, whichever block it is in', async () => {
    const r = channelRig()
    r.world.quote = () => [quoteFor('ETH', { contracts: [CONTRACT, BUSY] })]
    const { executor, state } = await waiting(r)
    expect(state.expected.senders).toContain(BUSY)
    for (const block of [100, 101]) {
      r.eth.world.receipts.set(PAYOUT, paying(PAYOUT, OUTPUT, block, PAYEE, USDC, BUSY))
      expect((await executor.advance(state, r.signal)).phase, `block ${String(block)}`).toBe('confirming')
    }
  })

  it('ends the leg when a log of a contract the quote named carries the person\'s deposit, in a topic or in the data', async () => {
    const r = channelRig()
    const { executor, state } = await waiting(r)
    r.eth.world.receipts.set(PAYOUT, paying(PAYOUT, OUTPUT, 101, PAYEE, USDC, CONTRACT, state.txid))
    expect(await executor.advance(state, r.signal)).toMatchObject({ phase: 'done', payout: `${PAYOUT}:0`, paidBy: PAYOUT })

    const again = channelRig()
    const second = await waiting(again)
    again.eth.world.receipts.set(PAYOUT, withLog(paying(PAYOUT, OUTPUT, 101), { address: CONTRACT, topics: [word('1')], data: bytes(`${'00'.repeat(32)}${second.state.txid.slice(2)}`) }))
    expect((await second.executor.advance(second.state, again.signal)).phase).toBe('done')
  })

  it('is never the transaction of another leg of the person\'s own, which a later leg of this run or a restored record holds', async () => {
    for (const restored of [false, true]) {
      const r = channelRig()
      const executor = r.executor()
      const { state } = await waiting(r, executor)
      const later = await executor.start(await r.confirm(), r.signal)
      const judging = restored ? r.executor() : executor
      if (restored) judging.adopt(later)
      r.world.status = () => ({ state: 'sent', transaction: later.txid })
      r.eth.world.receipts.set(later.txid, paying(later.txid, OUTPUT, 101, PAYEE, USDC, CONTRACT, state.txid))
      expect((await judging.advance(state, r.signal)).phase, restored ? 'restored' : 'this run').toBe('confirming')
    }
  })

  it('ends one leg with one Transfer, however close together two legs are judged', async () => {
    const r = channelRig()
    const { executor, state } = await waiting(r)
    r.eth.world.receipts.set(PAYOUT, paying(PAYOUT, OUTPUT, 101))
    r.eth.world.inputs.set(PAYOUT, { input: bytes(`a1b2c3d4${state.txid.slice(2)}`), verified: true })
    const both = await Promise.all([executor.advance(state, r.signal), executor.advance(state, r.signal)])
    expect(both.map((leg) => leg.phase).sort()).toEqual(['confirming', 'done'])
  })

  it('ends the leg when the payout\'s own input carries the person\'s deposit and the light client checked it', async () => {
    const r = channelRig()
    const { executor, state } = await waiting(r)
    r.eth.world.receipts.set(PAYOUT, paying(PAYOUT, OUTPUT, 101))
    r.eth.world.inputs.set(PAYOUT, { input: bytes(`a1b2c3d4${state.txid.slice(2)}`), verified: true })
    expect(await executor.advance(state, r.signal)).toMatchObject({ phase: 'done', delivered: OUTPUT.toString() })
  })

  it.each<[string, (deposit: string) => Made]>([
    ['carries no deposit at all', () => ({ receipt: paying(PAYOUT, OUTPUT, 101) })],
    ['carries the id of another transaction in a log of the quoted contract', () => ({ receipt: paying(PAYOUT, OUTPUT, 101, PAYEE, USDC, CONTRACT, NOT_THE_DEPOSIT) })],
    ['carries the person\'s deposit in a log of a contract the quote did not name', (deposit) => ({ receipt: withLog(paying(PAYOUT, OUTPUT, 101), paidFor(deposit, ATTACKER)) })],
    ['carries the person\'s deposit in a log of the output token, which no facilitator owns', (deposit) => ({ receipt: withLog(paying(PAYOUT, OUTPUT, 101), paidFor(deposit, USDC)) })],
    ['carries the person\'s deposit in an input the light client did not check', (deposit) => ({ receipt: paying(PAYOUT, OUTPUT, 101), input: { input: bytes(deposit), verified: false } })],
    ['carries the person\'s deposit only in the input of another transaction', (deposit) => ({ receipt: paying(PAYOUT, OUTPUT, 101), input: { input: bytes(deposit), verified: true }, inputOf: NOT_THE_DEPOSIT })],
    ['carries half of the person\'s deposit in its input', (deposit) => ({ receipt: paying(PAYOUT, OUTPUT, 101), input: { input: bytes(deposit.slice(0, 34)), verified: true } })]
  ])('does not end the leg when the payout %s', async (_name, make) => {
    const r = channelRig()
    const { executor, state } = await waiting(r)
    const made = make(state.txid)
    r.eth.world.receipts.set(PAYOUT, made.receipt)
    if (made.input !== undefined) r.eth.world.inputs.set(made.inputOf ?? PAYOUT, made.input)
    expect((await executor.advance(state, r.signal)).phase).toBe('confirming')
  })

  it('keeps the leg confirming when the input cannot be read, and never calls it failed', async () => {
    const r = channelRig()
    const { executor, state } = await waiting(r)
    r.eth.world.receipts.set(PAYOUT, paying(PAYOUT, OUTPUT, 101))
    r.eth.port.input = async () => { throw new Error('the node did not answer') }
    expect((await executor.advance(state, r.signal)).phase).toBe('confirming')
  })

  it('does not let a deposit carried by a payout that fell short end the leg', async () => {
    const r = channelRig()
    const { executor, state } = await waiting(r)
    r.eth.world.receipts.set(PAYOUT, paying(PAYOUT, OUTPUT - 1n, 101, PAYEE, USDC, CONTRACT, state.txid))
    expect((await executor.advance(state, r.signal)).phase).toBe('confirming')
  })

  it('never counts a pinned token among the contracts whose Transfer pays out, even when the quote named the token that goes in', async () => {
    const r = channelRig()
    r.world.from = 'DAI'
    const executor = r.executor()
    const leg = await r.confirm()
    const state = await executor.start(leg, r.signal)
    expect(state.expected.senders).toEqual([CONTRACT])
  })
})

describe('the words a facilitator says of a leg', () => {
  it('are kept only as the record reads them: a direction mark is taken out, and other controls drop the words', () => {
    expect(readAnswer({ state: 'waiting', words: 'sent\u200f to you\u200e' }).words).toBe('sent to you')
    for (const words of ['a\nb', 'a\u202eb', '', '\u200f', 'x'.repeat(161)]) expect(readAnswer({ state: 'waiting', words }).words, JSON.stringify(words)).toBeUndefined()
  })
})
