import { describe, expect, it } from 'vitest'
import { ALLOWANCE_SENT_FAILURE, NOT_SENT_FAILURE } from '../executors/executor.js'
import { ADDRESS_WAIT_NOW, feeAssetWords, ifItStopsWords, LOCKUP_DISMISS_RISK, nowWords, paymentsViewOf, reasonWords, SEND_DISMISS_RISK, stopWords, WATCH_DISMISS_RISK } from '../payments-view.js'
import type { StopReason } from '../in-progress-model.js'
import { bitcoinHeld, unresolvedHeld, watchedHeld } from './runner-launch.js'
import { heldOf, legOf, NOW, paymentOf, storedLeg } from './payments-fixture.js'

const none = { parked: new Map<string, StopReason>(), unreadable: [] as string[] }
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

  it('names what a leg sent ahead of its own transaction, whether or not its own went out', () => {
    const none_ = paymentOf({ legs: [storedLeg({ state: 'failed', stop: 'rejected', sent: 'allowance' }), storedLeg({ leg: legOf(true) })] })
    expect(paymentsViewOf([none_], none).items[0]?.ifItStops).toBe('An allowance may have been sent, and the payment itself was not: its outcome is in your wallet\'s activity.')
    const step = paymentOf({ legs: [storedLeg({ state: 'failed', stop: 'network-failed', sent: 'step' }), storedLeg({ leg: legOf(true) })] })
    expect(paymentsViewOf([step], none).items[0]?.ifItStops).toBe('An earlier transaction may have been sent, and the payment itself was not: its outcome is in your wallet\'s activity.')
    const both = paymentOf({ legs: [storedLeg({ state: 'failed', stop: 'network-failed', sent: 'allowance', held: heldOf({ phase: 'failed' }) }), storedLeg({ leg: legOf(true) })] })
    expect(paymentsViewOf([both], none).items[0]?.ifItStops).toBe('A transaction was sent, and an allowance may have been sent ahead of it: its outcome is in your wallet\'s activity.')
    const parked = paymentOf({ legs: [storedLeg({ state: 'done', held: heldOf({ phase: 'done' }) }), storedLeg({ leg: legOf(true), state: 'awaiting-signature', sent: 'allowance' })] })
    expect(ifItStopsWords(parked.legs[1] as never)).toBe('If it stops: an allowance may have been sent for this step and the step itself was not')
  })

  it('names what a later leg sent ahead of its own transaction beside what the earlier legs delivered', () => {
    const later = paymentOf({ legs: [storedLeg({ state: 'done', held: heldOf({ phase: 'done' }) }), storedLeg({ leg: legOf(true), state: 'failed', stop: 'network-failed', sent: 'step' })] })
    expect(paymentsViewOf([later], none).items[0]?.ifItStops).toBe('What the earlier steps delivered is in your own wallet. An earlier transaction may have been sent for a later step, and that step itself was not: its outcome is in your wallet\'s activity.')
    const swapped = paymentOf({ legs: [storedLeg({ state: 'done', sent: 'allowance', held: heldOf({ phase: 'done' }) }), storedLeg({ leg: legOf(true), state: 'failed', stop: 'rejected' })] })
    expect(paymentsViewOf([swapped], none).items[0]?.ifItStops).toBe('What the earlier steps delivered is in your own wallet.')
  })

  it('says a payment that stopped for its address did not begin its step', () => {
    const bare = paymentOf({ legs: [storedLeg({ state: 'failed', stop: 'address-held' })] })
    expect(paymentsViewOf([bare], none).items[0]).toMatchObject({ now: 'It stopped: another payment from the same address, or a transaction a site sent from it, had not gone through yet, so this step did not begin.', ifItStops: 'Nothing was sent.' })
  })

  it('names a transaction a later leg may have sent beside what the earlier legs delivered, even when no earlier transaction of that leg is recorded', () => {
    const later = paymentOf({ legs: [storedLeg({ state: 'done', held: heldOf({ phase: 'done' }) }), storedLeg({ leg: legOf(true), state: 'failed', stop: 'network-failed', held: heldOf({ phase: 'failed' }) })] })
    expect(paymentsViewOf([later], none).items[0]?.ifItStops).toBe('What the earlier steps delivered is in your own wallet. A transaction was sent: its outcome is in your wallet\'s activity.')
  })

  it('words a wait for the address as a wait for an earlier payment to go through, which is true of one that was sent and is not in a block', () => {
    const waiting = paymentOf({ legs: [storedLeg({ state: 'awaiting-signature' })] })
    expect(paymentsViewOf([waiting], { ...none, waiting: new Map<string, string | undefined>([[ID, undefined]]) }).items[0]?.now).toBe(ADDRESS_WAIT_NOW)
    expect(ADDRESS_WAIT_NOW).toBe('Now: waiting for an earlier payment from this address to go through')
  })

  it('shows a record it could not read as a card to dismiss, and shows nothing of what it held', () => {
    const view = paymentsViewOf([], { ...none, unreadable: ['{"secret":"x"}'] })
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

  it('offers Let go for a payment that stopped for a transaction a site sent while that hold is in force, and for no other holder', () => {
    const SITE_TX = `0x${'5e'.repeat(32)}`
    const stopped = paymentOf({ legs: [storedLeg({ state: 'failed', stop: 'address-held' })] })
    const holds = { holdOn: (txid: string) => txid === SITE_TX || txid === heldOf().txid ? {} : undefined }
    const view = (context: Partial<Parameters<typeof paymentsViewOf>[1]>, payments = [stopped]) => paymentsViewOf(payments, { ...none, holds, ...context }).items[0]
    expect(view({ heldBy: new Map([[ID, SITE_TX]]) })).toMatchObject({ actions: ['dismiss', 'let-go'], now: 'It stopped: another payment from the same address, or a transaction a site sent from it, had not gone through yet, so this step did not begin.' })
    expect(view({ heldBy: new Map([[ID, SITE_TX]]) })?.ifItStops).toMatch(/may then replace it.*restarts, the wait ends the same way/)
    expect(view({ heldBy: new Map([[ID, SITE_TX]]), letGoArmed: new Set([ID]) })?.now).toMatch(/^Press Let go again to stop waiting for the site's transaction/)
    expect(view({})?.actions).toEqual(['dismiss'])
    expect(view({ heldBy: new Map([[ID, `0x${'11'.repeat(32)}`]]) })?.actions).toEqual(['dismiss'])
    const mine = paymentOf({ id: 'ffffffffffffffff', legs: [storedLeg({ state: 'confirming', held: heldOf({ phase: 'broadcast' }) })] })
    expect(view({ heldBy: new Map([[ID, heldOf().txid]]) }, [stopped, mine])?.actions).toEqual(['dismiss'])
    const waiting = paymentOf({ legs: [storedLeg({ state: 'done', held: heldOf({ phase: 'done', txid: `0x${'01'.repeat(32)}` }) }), storedLeg({ leg: legOf(true), state: 'awaiting-signature' })] })
    expect(paymentsViewOf([waiting], { ...none, holds, parked: new Map<string, StopReason>([[ID, 'address-held']]), heldBy: new Map([[ID, SITE_TX]]) }).items[0]).toMatchObject({ status: 'waiting', actions: ['ask-again', 'let-go'] })
  })

  it('shows what the second press of Let go does on a later leg that waits for its address, as it does on a payment that stopped', () => {
    const SITE_TX = `0x${'5e'.repeat(32)}`
    const waiting = paymentOf({ legs: [storedLeg({ state: 'done', held: heldOf({ phase: 'done', txid: `0x${'01'.repeat(32)}` }) }), storedLeg({ leg: legOf(true), state: 'awaiting-signature' })] })
    const view = (context: Partial<Parameters<typeof paymentsViewOf>[1]>) => paymentsViewOf([waiting], { ...none, holds: { holdOn: (txid: string) => txid === SITE_TX ? {} : undefined }, parked: new Map<string, StopReason>([[ID, 'address-held']]), heldBy: new Map([[ID, SITE_TX]]), ...context }).items[0]
    expect(view({})?.now).toMatch(/^It is waiting: another payment from the same address/)
    expect(view({ letGoArmed: new Set([ID]) })).toMatchObject({ status: 'waiting', actions: ['ask-again', 'let-go'] })
    expect(view({ letGoArmed: new Set([ID]) })?.now).toMatch(/^Press Let go again to stop waiting for the site's transaction/)
    expect(view({ letGoArmed: new Set(['ffffffffffffffff']) })?.now).toMatch(/^It is waiting:/)
  })

  it('has Orivon\'s own sentence for every reason and every state, and never a service\'s text', () => {
    for (const reason of ['rejected', 'interrupted', 'check-failed', 'fee-not-covered', 'rule-broken', 'pays-less', 'deadline-passed', 'delivered-less', 'quote-unavailable', 'network-failed', 'no-executor', 'waiting-signature', 'waiting-refund', 'waiting-refund-account', 'address-held', 'given-up', 'slow', 'unreadable'] as const) expect(reasonWords(reason)).toMatch(/^[a-z]/)
    for (const state of ['quoted', 'awaiting-signature', 'broadcast', 'confirming', 'done', 'failed', 'refund-pending', 'refunded'] as const) expect(nowWords(storedLeg({ state }), 0).length).toBeGreaterThan(0)
  })

  it('names the coin a network fee is paid in by the chain a leg leaves from, in the words of a stop for it', () => {
    const bitcoin = legOf(true, 'fake', { from: { code: 'BTC_0_1', asset: 'BTC' } })
    const sepolia = legOf(false, 'fake', { from: { code: 'ETH_0_1', asset: 'ETH@sepolia' } })
    expect(feeAssetWords(bitcoin)).toBe('Bitcoin')
    expect(feeAssetWords(legOf(false))).toBe('Ether')
    expect(feeAssetWords(sepolia)).toBe('Ether on Sepolia')
    expect(stopWords(storedLeg({ leg: bitcoin, state: 'failed', stop: 'fee-not-covered' }))).toBe('the paying address did not hold enough for a step and its network fee, which is paid in Bitcoin, so nothing more was sent')
    expect(stopWords(storedLeg({ state: 'failed', stop: 'check-failed' }))).toBe(reasonWords('check-failed'))
    expect(stopWords(storedLeg({ state: 'failed' }))).toBe(reasonWords('check-failed'))
  })
})

describe('a Bitcoin send that was tried and that no node shows, while its payment goes on', () => {
  const goingOn = (held: ReturnType<typeof bitcoinHeld>, leg = legOf(true)) => paymentOf({ id: ID, legs: [storedLeg({ leg, state: 'broadcast', held })] })
  const tried = (over: Partial<ReturnType<typeof bitcoinHeld>> = {}, leg = legOf(true)) => goingOn(bitcoinHeld({ phase: 'signed', broadcastAt: NOW, ...over }), leg)

  it('offers Dismiss, which asks for a second press and says what it risks, before the three days are up', () => {
    const [item] = paymentsViewOf([tried()], none).items
    expect(item).toMatchObject({ status: 'active', actions: ['dismiss'], dismissRisk: SEND_DISMISS_RISK })
    expect(SEND_DISMISS_RISK).toMatch(/If it still arrives, you will have paid twice/)
  })

  it('says, for a Boltz lockup, that the swap is no longer watched either', () => {
    const [item] = paymentsViewOf([tried({}, legOf(true, 'fake', { mechanism: 'lightning' }))], none).items
    expect(item).toMatchObject({ actions: ['dismiss'], dismissRisk: LOCKUP_DISMISS_RISK })
    expect(LOCKUP_DISMISS_RISK).toMatch(/you will have paid twice/)
  })

  it.each([
    ['not tried yet', () => goingOn(bitcoinHeld({ phase: 'signed' }))],
    ['shown by a node', () => tried({ phase: 'confirming' })],
    ['an Ethereum transaction', () => tried({ network: 'ethereum' })]
  ])('offers no Dismiss when it is %s', (_name, payment) => {
    const [item] = paymentsViewOf([payment()], none).items
    expect(item?.actions).toEqual([])
    expect(item?.dismissRisk).toBeUndefined()
  })

  it('offers Dismiss, with the same words, once it was given up as one that may still arrive, and for a watched swap with the words of the watch', () => {
    expect(paymentsViewOf([paymentOf({ id: ID, legs: [storedLeg({ leg: legOf(true), state: 'failed', stop: 'network-failed', held: unresolvedHeld() })] })], none).items[0]).toMatchObject({ actions: ['dismiss'], dismissRisk: SEND_DISMISS_RISK })
    expect(paymentsViewOf([paymentOf({ id: ID, legs: [storedLeg({ leg: legOf(true), state: 'failed', stop: 'network-failed', held: watchedHeld() })] })], none).items[0]).toMatchObject({ actions: ['dismiss'], dismissRisk: WATCH_DISMISS_RISK })
  })

  it('asks no second press of a dismissal that drops no hold', () => {
    const stopped = paymentOf({ id: ID, legs: [storedLeg({ leg: legOf(true), state: 'failed', stop: 'rejected' })] })
    expect(paymentsViewOf([stopped], none).items[0]?.dismissRisk).toBeUndefined()
  })
})

describe('a send the site was told had failed, shown by a node afterwards, in a payment of several legs', () => {
  const late = bitcoinHeld({ phase: 'done', arrivedLate: true, delivered: '101000' })

  it('is told as paid late, with Dismiss, whichever leg it is', () => {
    const payment = paymentOf({ id: ID, legs: [storedLeg({ leg: legOf(false), state: 'done', held: late }), storedLeg({ leg: legOf(true), state: 'done', held: heldOf({ phase: 'done' }) })] })
    const [item] = paymentsViewOf([payment], none).items
    expect(item).toMatchObject({ status: 'done', actions: ['dismiss'] })
    expect(item?.now).toMatch(/after the site was told it had failed/)
  })

  it('says, while the leg goes on, what the ledger really does with a new payment from the address', () => {
    const going = bitcoinHeld({ phase: 'confirming', arrivedLate: true })
    const payment = paymentOf({ id: ID, legs: [storedLeg({ leg: legOf(true), state: 'confirming', held: going })] })
    const [item] = paymentsViewOf([payment], none).items
    expect(item?.now).toMatch(/spends the same coins, and is refused when they cannot pay it/)
    expect(item?.now).not.toMatch(/is refused until it is done/)
  })
})
