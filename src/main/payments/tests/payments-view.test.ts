import { describe, expect, it } from 'vitest'
import { ALLOWANCE_SENT_FAILURE, NOT_SENT_FAILURE } from '../executors/executor.js'
import { ifItStopsWords, MAX_UNREADABLE_SHOWN, nowWords, paymentsViewOf, reasonWords, SWAPS_WAIT_WORDS } from '../payments-view.js'
import type { StopReason } from '../in-progress-model.js'
import { heldOf, legOf, paymentOf, storedLeg } from './payments-fixture.js'

const none = { parked: new Map<string, StopReason>(), unreadable: 0 }
const ID = 'a1b2c3d4e5f60718'

describe('the words of a payment in progress', () => {
  it('names the payment by its amount and the site, lists a step per leg with the state it is in, and says what it waits for', () => {
    const payment = paymentOf({ legs: [storedLeg({ state: 'done', held: heldOf({ phase: 'done' }) }), storedLeg({ leg: legOf(true), state: 'confirming', held: heldOf({ phase: 'confirming', confirmations: { have: 2, need: 3 }, network: 'bitcoin' }) })] })
    const view = paymentsViewOf([payment], none)
    expect(view.active).toBe(1)
    expect(view.items[0]).toEqual({
      id: ID,
      title: '25.00 USD to shop.eth',
      status: 'active',
      legs: [{ icon: 'done', text: 'Swap ETH to USDC' }, { icon: 'confirming', text: 'Send USDC' }],
      now: 'Now: waiting for 2 of 3 Bitcoin confirmations',
      ifItStops: 'If it stops: the transaction stays on the network and needs nothing from you',
      actions: []
    })
  })

  it('tells a refund by the block it opens at, and a lock still to be made by its length in time', () => {
    const locked = storedLeg({ state: 'refund-pending', held: heldOf({ phase: 'refund-pending', refundAfterBlock: 870_123 }) })
    expect(ifItStopsWords(locked)).toBe('If it stops: refund after block 870123')
    const timelocked = storedLeg({ leg: legOf(true, 'fake', { from: { code: 'BTC_0_1', asset: 'BTC' }, inputs: { custody: 'none', timelockBlocks: 144, whoCanStop: ['you'] } }) })
    expect(ifItStopsWords(timelocked)).toBe('If it stops: refund after 144 blocks (about 24 h)')
  })

  it('offers Ask again for a payment waiting on a signature and Dismiss for one that ended', () => {
    const waiting = paymentOf({ legs: [storedLeg({ state: 'done', held: heldOf({ phase: 'done' }) }), storedLeg({ leg: legOf(true), state: 'awaiting-signature' })] })
    expect(paymentsViewOf([waiting], { ...none, parked: new Map<string, StopReason>([[ID, 'waiting-signature']]) }).items[0]).toMatchObject({ status: 'waiting', now: 'Now: waiting for your signature', actions: ['ask-again'] })
    const gone = paymentOf({ legs: [storedLeg({ state: 'broadcast', held: heldOf({ phase: 'signed' }) })] })
    expect(paymentsViewOf([gone], { ...none, parked: new Map<string, StopReason>([[ID, 'no-executor']]) }).items[0]).toMatchObject({ status: 'waiting', now: 'It is waiting: the service for a step is not available.', actions: ['ask-again'] })
    const stopped = paymentOf({ legs: [storedLeg({ state: 'done', held: heldOf({ phase: 'done' }) }), storedLeg({ leg: legOf(true), state: 'failed', stop: 'rejected' })] })
    expect(paymentsViewOf([stopped], none).items[0]).toMatchObject({ status: 'stopped', now: 'It stopped: you declined a step.', ifItStops: 'What the earlier steps delivered is in your own wallet.', actions: ['dismiss'] })
    expect(paymentsViewOf([stopped], none).active).toBe(0)
  })

  it('says where the funds are when a sent transaction is all that moved, and that none moved otherwise', () => {
    const sent = paymentOf({ legs: [storedLeg({ state: 'failed', stop: 'network-failed', held: heldOf({ phase: 'failed' }) }), storedLeg({ leg: legOf(true) })] })
    expect(paymentsViewOf([sent], none).items[0]?.ifItStops).toBe('A transaction was sent: its outcome is in your wallet\'s activity.')
    const nothing = paymentOf({ legs: [storedLeg({ state: 'failed', stop: 'interrupted' }), storedLeg({ leg: legOf(true) })] })
    expect(paymentsViewOf([nothing], none).items[0]?.ifItStops).toBe('Nothing was sent.')
    const given = paymentOf({ legs: [storedLeg({ state: 'failed', stop: 'deadline-passed', held: heldOf({ phase: 'failed', failure: NOT_SENT_FAILURE }) }), storedLeg({ leg: legOf(true) })] })
    expect(paymentsViewOf([given], none).items[0]?.ifItStops).toBe('Nothing was sent.')
    const allowance = paymentOf({ legs: [storedLeg({ state: 'failed', stop: 'deadline-passed', held: heldOf({ phase: 'failed', failure: ALLOWANCE_SENT_FAILURE }) }), storedLeg({ leg: legOf(true) })] })
    expect(paymentsViewOf([allowance], none).items[0]?.ifItStops).toBe('A transaction was sent: its outcome is in your wallet\'s activity.')
    const dropped = paymentOf({ legs: [storedLeg({ state: 'failed', stop: 'network-failed', held: heldOf({ phase: 'failed', failure: 'the network dropped the payment' }) }), storedLeg({ leg: legOf(true) })] })
    expect(paymentsViewOf([dropped], none).items[0]?.ifItStops).toBe('A transaction was sent: its outcome is in your wallet\'s activity.')
  })

  it('shows a record it could not read as a card to dismiss, and shows nothing of what it held', () => {
    const view = paymentsViewOf([], { ...none, unreadable: 1 })
    expect(view.items).toEqual([{ id: 'unreadable-0', title: 'A saved payment', status: 'stopped', legs: [], now: 'Orivon could not read this saved payment, so it did nothing with it.', ifItStops: 'Nothing was done with it.', actions: ['dismiss'] }])
    expect(JSON.stringify(view)).not.toContain('secret')
  })

  it('names the Account a refund waits for, bounded and on one line, and says to make it the main Account', () => {
    const due = paymentOf({ legs: [storedLeg({ state: 'refund-pending', held: heldOf({ phase: 'refund-pending', refundAfterBlock: 870_123 }) })] })
    const parked = new Map<string, StopReason>([[ID, 'waiting-refund-account']])
    expect(paymentsViewOf([due], { ...none, parked, accounts: new Map([[ID, 'Savings from shop.example']]) }).items[0]).toMatchObject({
      status: 'waiting',
      now: 'Now: your refund waits for Savings from shop.example, the Account this swap was made with. Make it the main Account to sign the refund, then use Ask again.',
      ifItStops: 'If it stops: refund after block 870123',
      actions: ['ask-again']
    })
    expect(paymentsViewOf([due], { ...none, parked }).items[0]?.now).toBe('Now: your refund waits for the Account this swap was made with. Make it the main Account to sign the refund, then use Ask again.')
    const long = paymentsViewOf([due], { ...none, parked, accounts: new Map([[ID, `Savings\u202E\n${'x'.repeat(200)}`]]) }).items[0]?.now ?? ''
    expect(long).not.toMatch(/[\u202E\n]/)
    expect(long.length).toBeLessThan(250)
    expect(paymentsViewOf([due], { ...none, parked: new Map<string, StopReason>([[ID, 'waiting-refund']]) }).items[0]?.now).toBe('Now: your refund is waiting for your signature')
  })

  it('names the first saved payments it cannot read and counts the rest in the last, so a file of thousands is a short list', () => {
    const view = paymentsViewOf([], { ...none, unreadable: 500 })
    expect(view.items).toHaveLength(MAX_UNREADABLE_SHOWN)
    expect(view.items.map((item) => item.id)).toEqual(Array.from({ length: MAX_UNREADABLE_SHOWN }, (_, at) => `unreadable-${String(at)}`))
    expect(view.items.slice(0, -1).every((item) => !item.now.includes('500'))).toBe(true)
    expect(view.items.at(-1)?.now).toContain('500 could not be read in all')
  })

  it('says a payment waits for the file of Lightning swaps instead of offering Ask again, because nothing the person does reads that file', () => {
    const due = paymentOf({ legs: [storedLeg({ state: 'refund-pending', held: heldOf({ phase: 'refund-pending', refundAfterBlock: 870_123 }) })] })
    expect(paymentsViewOf([due], { ...none, swapsWait: new Set([ID]) }).items[0]).toMatchObject({ status: 'waiting', now: SWAPS_WAIT_WORDS, ifItStops: 'If it stops: refund after block 870123', actions: [] })
    expect(paymentsViewOf([due], { ...none, swapsWait: new Set() }).items[0]?.now).not.toBe(SWAPS_WAIT_WORDS)
  })

  it('names a file of payments left as it is, and swaps kept unread, each once and with nothing to press', () => {
    const view = paymentsViewOf([], { ...none, fileBlocked: true, keptSwaps: 1 })
    expect(view.items.map((item) => [item.id, item.actions])).toEqual([['payments-file', []], ['kept-swaps', []]])
    expect(view.items[1]?.now).toContain('1 record')
    expect(view.items[1]?.now).not.toContain('records')
    expect(paymentsViewOf([], { ...none, keptSwaps: 3 }).items[0]?.now).toContain('3 records')
    expect(paymentsViewOf([], none).items).toEqual([])
  })

  it('has Orivon\'s own sentence for every reason and every state, and never a service\'s text', () => {
    for (const reason of ['rejected', 'interrupted', 'check-failed', 'rule-broken', 'pays-less', 'deadline-passed', 'delivered-less', 'quote-unavailable', 'network-failed', 'no-executor', 'waiting-signature', 'waiting-refund', 'waiting-refund-account', 'slow', 'unreadable', 'waiting-swaps-file'] as const) expect(reasonWords(reason)).toMatch(/^[a-z]/)
    for (const state of ['quoted', 'awaiting-signature', 'broadcast', 'confirming', 'done', 'failed', 'refund-pending', 'refunded'] as const) expect(nowWords(storedLeg({ state }), 0).length).toBeGreaterThan(0)
  })
})
