import { describe, expect, it } from 'vitest'
import { ALLOWANCE_SENT_FAILURE, NOT_SENT_FAILURE } from '../executors/executor.js'
import { ADDRESS_WAIT_NOW, feeAssetWords, ifItStopsWords, LOCKUP_DISMISS_RISK, MAX_UNREADABLE_SHOWN, nowWords, paymentsViewOf, PAYMENTS_FILE_WORDS, PAYMENTS_FOREIGN_WORDS, reasonWords, ROOM_PAYMENT_IF_IT_STOPS, ROOM_PAYMENT_WORDS, SEND_DISMISS_RISK, stopWords, SWAP_LOST_WORDS, SWAP_NOT_FOUND_WORDS, SWAPS_BLOCKED_NOTE, SWAPS_FOREIGN_WORDS, SWAPS_WAIT_WORDS, swapInCopyWords, UNREAD_PAYMENT_IF_IT_STOPS, UNREAD_PAYMENT_WORDS, WATCH_DISMISS_RISK } from '../payments-view.js'
import type { PendingStep, RequestHold } from '../executors/executor.js'
import type { HoldNote } from '../executors/nonce-ledger.js'
import type { StopReason } from '../in-progress-model.js'
import type { ParkReason } from '../payments-view.js'
import { IN_PROGRESS_ASIDE_WORDS } from '../in-progress-store.js'
import { putBackWords } from '../kept-file.js'
import { swapsAsideCopiesWords } from '../swap-store.js'
import { bitcoinHeld, unresolvedHeld, watchedHeld } from './runner-launch.js'
import { heldOf, legOf, NOW, OWN, paymentOf, storedLeg } from './payments-fixture.js'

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

  it('titles a send made in the wallet page by who sent it, and a site named `wallet` as a site', () => {
    const own = paymentsViewOf([paymentOf({ payer: 'orivon://wallet#7f3c9a52-1e0d-4b9e-8c11-5d2e6a7b8c90', amount: '0.1', unit: { symbol: 'ETH', decimals: 18 } })], none).items[0]?.title
    const bare = paymentsViewOf([paymentOf({ payer: 'orivon://wallet', amount: '0.1', unit: { symbol: 'ETH', decimals: 18 } })], none).items[0]?.title
    const site = paymentsViewOf([paymentOf({ payer: 'https://wallet', amount: '0.1', unit: { symbol: 'ETH', decimals: 18 } })], none).items[0]?.title
    expect(own).toBe('Sent from your wallet: 0.1 ETH')
    expect(bare).toBe(own)
    expect(site).toBe('0.1 ETH to wallet')
    expect(site).not.toBe(own)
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
    const said = paymentOf({ legs: [storedLeg({ state: 'failed', stop: 'network-failed', held: heldOf({ phase: 'failed', words: 'The coins were spent another way.' }) }), storedLeg({ leg: legOf(true) })] })
    expect(paymentsViewOf([said], none).items[0]?.now, 'the page\'s own words of why, under its name').toMatch(/^It stopped: .*\. https:\/\/fake\.example says: The coins were spent another way\.$/)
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

  it('names the site, and the other tab, when a payment stopped because a request of a site waited for the person\'s answer', () => {
    const stopped = paymentOf({ legs: [storedLeg({ state: 'failed', stop: 'address-held' })] })
    const view = (request: RequestHold | undefined) => paymentsViewOf([stopped], { ...none, ...request === undefined ? {} : { requests: new Map([[ID, request]]) } }).items[0]
    expect(view({ origin: 'https://shop.example', elsewhere: false })).toMatchObject({ status: 'stopped', now: 'It stopped: a request from shop.example was waiting for your answer, so this step did not begin. Answer that request, then try again.', ifItStops: 'Nothing was sent.', actions: ['dismiss'] })
    expect(view({ origin: 'https://shop.example', elsewhere: true })?.now).toBe('It stopped: a request from shop.example was waiting for your answer in another tab, so this step did not begin. Answer that request, then try again.')
    expect(view({ origin: 'https://shop.example', elsewhere: false, signing: true })?.now).toBe('It stopped: a request from shop.example is being signed by your account, so this step did not begin. Try again once it has ended.')
    expect(view(undefined)?.now).toMatch(/^It stopped: another payment from the same address/)
  })

  it('says the same of a later leg that waits, and a request main no longer remembers reads as any other hold of the address', () => {
    const waiting = paymentOf({ legs: [storedLeg({ state: 'done', held: heldOf({ phase: 'done' }) }), storedLeg({ leg: legOf(true), state: 'awaiting-signature' })] })
    const parkedFor = new Map<string, StopReason>([[ID, 'address-held']])
    expect(paymentsViewOf([waiting], { ...none, parked: parkedFor, requests: new Map([[ID, { origin: 'https://shop.example', elsewhere: true }]]) }).items[0]).toMatchObject({ status: 'waiting', now: 'It is waiting: a request from shop.example was waiting for your answer in another tab, so this step did not begin. Answer that request, then try again.', actions: ['ask-again'] })
    expect(paymentsViewOf([waiting], { ...none, parked: parkedFor }).items[0]?.now).toMatch(/^It is waiting: another payment from the same address/)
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
    const view = paymentsViewOf([], { ...none, unreadable: 1 })
    expect(view.items).toEqual([{ id: 'unreadable-0', title: 'A saved payment (1)', status: 'stopped', legs: [], now: UNREAD_PAYMENT_WORDS, ifItStops: UNREAD_PAYMENT_IF_IT_STOPS, actions: ['dismiss'] }])
    expect(JSON.stringify(view)).not.toContain('secret')
  })

  it('tells the saved payments it cannot read apart by their place and, when they say one, the start of their id, and never says what they hold', () => {
    const view = paymentsViewOf([], { ...none, unreadable: 3, unreadableNames: ['00000000000003e8', undefined, 'secret-words-that-are-no-id'] })
    expect(view.items.map((item) => item.title)).toEqual(['A saved payment (1, id 00000000)', 'A saved payment (2)', 'A saved payment (3)'])
    expect(JSON.stringify(view)).not.toContain('secret')
  })

  it('says what dismissing a saved payment it cannot read does, and that no version of Orivon follows it afterwards', () => {
    expect(UNREAD_PAYMENT_IF_IT_STOPS).toContain('Dismiss deletes it')
    expect(UNREAD_PAYMENT_IF_IT_STOPS).toContain('no version of Orivon can follow or refund it afterwards')
    expect(UNREAD_PAYMENT_WORDS).not.toContain('could not read')
  })

  it('shows a file set aside as a whole last, after the payments kept, with the name of the copy and an honest way out', () => {
    const view = paymentsViewOf([], { ...none, unreadable: 3, unreadableNames: ['00000000000003e8', undefined], setAside: 'in-progress.json.unreadable-1800000000000' })
    expect(view.items.map((item) => item.title)).toEqual(['A saved payment (1, id 00000000)', 'A saved payment (2)', 'Saved payments'])
    expect(view.items[2]?.now).toContain('in-progress.json.unreadable-1800000000000')
    expect(view.items[2]?.ifItStops).toContain('Keep the copy')
    expect(view.items[2]?.ifItStops).not.toMatch(/newer version|can read it\./)
    expect(view.items[2]?.ifItStops).toContain('only takes this note away')
  })

  it('tells the person not to delete a file of payments it cannot read: it may hold a payment or a refund under way', () => {
    const [row] = paymentsViewOf([], { ...none, fileBlocked: true }).items
    expect(row).toMatchObject({ id: 'payments-file', now: PAYMENTS_FILE_WORDS, actions: [] })
    expect(PAYMENTS_FILE_WORDS).toContain('Do not delete the file')
    expect(PAYMENTS_FILE_WORDS).not.toMatch(/remove|mend/)
    expect(PAYMENTS_FILE_WORDS).toContain('refunds included')
  })

  it('says a refund cannot find its swap, offers no Ask again that could not succeed, and says who can refund it', () => {
    const due = paymentOf({ legs: [storedLeg({ state: 'refund-pending', held: heldOf({ phase: 'refund-pending', refundAfterBlock: 870_123 }) })] })
    const parked = new Map<string, ParkReason>([[ID, 'swap-not-found']])
    expect(paymentsViewOf([due], { ...none, parked }).items[0]).toMatchObject({ status: 'waiting', now: SWAP_NOT_FOUND_WORDS, actions: [] })
    expect(SWAP_NOT_FOUND_WORDS).toContain('boltz-swaps.json')
    expect(SWAP_NOT_FOUND_WORDS).not.toContain('signature')
  })

  it('says a refund waits for a swap that may be in the copy of the swaps file that was set aside, and names the copy', () => {
    const due = paymentOf({ legs: [storedLeg({ state: 'refund-pending', held: heldOf({ phase: 'refund-pending', refundAfterBlock: 870_123 }) })] })
    const item = paymentsViewOf([due], { ...none, swapInCopy: new Set([ID]), asideSwaps: ['boltz-swaps.json.unreadable-0', 'boltz-swaps.json.unreadable-1'] }).items[0]
    expect(item).toMatchObject({ status: 'waiting', now: swapInCopyWords('boltz-swaps.json.unreadable-1', true, 2), actions: [] })
    expect(item?.now).toContain('boltz-swaps.json.unreadable-1')
  })

  it('says to keep every copy of the swaps file when more than one is kept, since the swap may be in an older one, and to keep that copy when there is one', () => {
    expect(swapInCopyWords('boltz-swaps.json.unreadable-2', true, 2)).toMatch(/copies of that file are kept beside it, the latest as boltz-swaps\.json\.unreadable-2\. Keep every copy: the swap may be in any of them/)
    expect(swapInCopyWords('boltz-swaps.json.unreadable-2', false, 2)).toContain('Keep every copy')
    expect(swapInCopyWords('boltz-swaps.json.unreadable-2')).toMatch(/a copy of that file is kept beside it as boltz-swaps\.json\.unreadable-2\. Keep that copy: the swap may be in it/)
  })

  it('names the copy of a swaps file that is left where it is in the row of that file only, since the copies row says what the file no longer holds', () => {
    const view = paymentsViewOf([], { ...none, swapsBlocked: true, swapsCanSetAside: true, asideSwaps: ['boltz-swaps.json.unreadable-1'] })
    expect(view.items.map((item) => [item.id, item.actions])).toEqual([['swaps-file', ['set-aside']]])
    expect(view.items[0]?.now).toContain('copy beside it')
  })

  it('names the copies of the swaps file that were set aside, once, with nothing to press and without promising a refund', () => {
    const view = paymentsViewOf([], { ...none, asideSwaps: ['boltz-swaps.json.unreadable-1', 'boltz-swaps.json.unreadable-2'] })
    expect(view.items.map((item) => [item.id, item.actions])).toEqual([['swaps-aside', []]])
    expect(view.items[0]?.now).toContain('boltz-swaps.json.unreadable-2')
    expect(view.items[0]?.now).toContain('2 copies')
    expect(view.items[0]?.ifItStops).toContain('keep every copy')
    expect(view.items[0]?.ifItStops).not.toContain('keep the copy')
    expect(paymentsViewOf([], { ...none, asideSwaps: ['boltz-swaps.json.unreadable-1'] }).items[0]?.ifItStops).toContain('keep the copy')
  })

  it('names no copy it does not know when the refund waits for one before the copies are listed, and speaks of one copy, not of several', () => {
    const due = paymentOf({ legs: [storedLeg({ state: 'refund-pending', held: heldOf({ phase: 'refund-pending', refundAfterBlock: 870_123 }) })] })
    const now = paymentsViewOf([due], { ...none, swapInCopy: new Set([ID]), asideSwaps: [] }).items[0]?.now ?? ''
    expect(now).toMatch(/a copy of that file is kept beside it\. Keep that copy: the swap may be in it/)
    expect(now).not.toMatch(/copies of that file|the latest as/)
  })

  it('says, wherever a copy is to be put back under the name of its file, to rename the file that is there now first and keep both', () => {
    const due = paymentOf({ legs: [storedLeg({ state: 'refund-pending', held: heldOf({ phase: 'refund-pending', refundAfterBlock: 870_123 }) })] })
    const swaps = /rename the boltz-swaps\.json that is there now \(it holds the swaps made since\) to a name that starts with boltz-swaps\.json\.unreadable- and that no file there has yet \(such as boltz-swaps\.json\.unreadable-mine-2\) first, so both are kept and listed, then put the copy back as boltz-swaps\.json/
    const payments = /rename the in-progress\.json that is there now \(it holds the payments made since\) to a name that no file there has yet \(such as in-progress\.json\.unreadable-mine-2\) first, so both are kept, then put the copy back as (?:payments\/)?in-progress\.json/
    expect(swapInCopyWords('boltz-swaps.json.unreadable-1')).toMatch(swaps)
    expect(paymentsViewOf([], { ...none, asideSwaps: ['boltz-swaps.json.unreadable-1'] }).items[0]?.ifItStops).toMatch(swaps)
    expect(paymentsViewOf([due], { ...none, swapsBlocked: true, swapsCanSetAside: true }).items.find((item) => item.id === 'swaps-file')?.ifItStops).toMatch(swaps)
    expect(paymentsViewOf([], { ...none, fileBlocked: true, fileCanSetAside: true }).items.find((item) => item.id === 'payments-file')?.ifItStops).toMatch(payments)
    expect(paymentsViewOf([], { ...none, unreadable: 1, setAside: 'in-progress.json.unreadable-1' }).items.at(-1)?.ifItStops).toMatch(payments)
    expect(IN_PROGRESS_ASIDE_WORDS).toMatch(payments)
    expect(swapsAsideCopiesWords(2)).toMatch(swaps)
  })

  it('promises a listing of the renamed file only where the copies of that file are listed: the swaps file, never the file of payments in progress', () => {
    const due = paymentOf({ legs: [storedLeg({ state: 'refund-pending', held: heldOf({ phase: 'refund-pending', refundAfterBlock: 870_123 }) })] })
    const payments = [
      IN_PROGRESS_ASIDE_WORDS,
      paymentsViewOf([], { ...none, fileBlocked: true, fileCanSetAside: true }).items.find((item) => item.id === 'payments-file')?.ifItStops,
      paymentsViewOf([], { ...none, unreadable: 1, setAside: 'in-progress.json.unreadable-1' }).items.at(-1)?.ifItStops
    ]
    for (const words of payments) {
      expect(words).toContain('in-progress.json')
      expect(words).not.toMatch(/listed/)
    }
    const swaps = [
      swapInCopyWords('boltz-swaps.json.unreadable-1'),
      swapsAsideCopiesWords(1),
      paymentsViewOf([due], { ...none, swapsBlocked: true, swapsCanSetAside: true }).items.find((item) => item.id === 'swaps-file')?.ifItStops
    ]
    for (const words of swaps) expect(words).toContain('so both are kept and listed')
    expect(putBackWords('in-progress.json', 'the payments made since')).not.toMatch(/listed/)
    expect(putBackWords('boltz-swaps.json', 'the swaps made since', { listed: true })).toContain('so both are kept and listed')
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
    expect(view.items[1]?.now).toContain('stays in boltz-swaps.json as written and Orivon makes no refund from it')
    expect(view.items[1]?.ifItStops).toContain('a version of Orivon that reads it can refund it')
    expect(paymentsViewOf([], { ...none, keptSwaps: 3 }).items[0]?.now).toContain('3 records')
    expect(paymentsViewOf([], none).items).toEqual([])
  })

  it('offers to set aside a file of payments or of swaps that a version does not read, with words that promise no version reads the copy', () => {
    const view = paymentsViewOf([], { ...none, fileBlocked: true, fileCanSetAside: true, swapsBlocked: true, swapsCanSetAside: true })
    expect(view.items.map((item) => [item.id, item.actions])).toEqual([['payments-file', ['set-aside']], ['swaps-file', ['set-aside']]])
    expect(view.items[0]?.now).toBe(PAYMENTS_FOREIGN_WORDS)
    expect(view.items[1]?.now).toBe(SWAPS_FOREIGN_WORDS)
    for (const item of view.items) {
      expect(item.ifItStops).toMatch(/^Setting it aside moves the file/)
      expect(item.ifItStops).toContain('No version reads it there')
    }
  })

  it('offers nothing to press for a swaps file that could not be read, and says it reads it again', () => {
    const [row] = paymentsViewOf([], { ...none, swapsBlocked: true, swapsCanSetAside: false }).items
    expect(row).toMatchObject({ id: 'swaps-file', now: SWAPS_BLOCKED_NOTE, actions: [] })
  })

  it('tells a saved payment that was kept only for want of room as that, and not as one it cannot read', () => {
    const view = paymentsViewOf([], { ...none, unreadable: 2, unreadableKinds: ['unread', 'room'] })
    expect(view.items.map((item) => item.now)).toEqual([UNREAD_PAYMENT_WORDS, ROOM_PAYMENT_WORDS])
    expect(view.items[1]?.now).not.toContain('cannot read')
    expect(view.items[1]?.ifItStops).toBe(ROOM_PAYMENT_IF_IT_STOPS)
    expect(view.items[1]?.ifItStops).toContain('read again at the next start')
  })

  it('has Orivon\'s own sentence for every reason and every state, and never a service\'s text', () => {
    for (const reason of ['rejected', 'interrupted', 'check-failed', 'fee-not-covered', 'rule-broken', 'pays-less', 'deadline-passed', 'delivered-less', 'quote-unavailable', 'network-failed', 'no-executor', 'waiting-signature', 'waiting-refund', 'waiting-refund-account', 'address-held', 'given-up', 'slow', 'unreadable', 'waiting-swaps-file', 'swap-not-found', 'swap-in-copy'] as const) expect(reasonWords(reason)).toMatch(/^[a-z]/)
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

  it('offers Dismiss, with the risk of a lockup, to a lockup whose swap is not in the file of swaps, which parks it as lost', () => {
    const parked = new Map<string, ParkReason>([[ID, 'swap-not-found']])
    const [item] = paymentsViewOf([tried({}, legOf(true, 'fake', { mechanism: 'lightning' }))], { ...none, parked }).items
    expect(item).toMatchObject({ status: 'waiting', now: SWAP_LOST_WORDS, actions: ['dismiss'], dismissRisk: LOCKUP_DISMISS_RISK })
  })

  it('offers a lost lockup that the nonce ledger lets go of no action at all, as it does any payment let go', () => {
    const parked = new Map<string, ParkReason>([[ID, 'swap-not-found']])
    const [item] = paymentsViewOf([tried({}, legOf(true, 'fake', { mechanism: 'lightning' }))], { ...none, parked, holds: { holdOn: () => ({ letGo: 3 }) } }).items
    expect(item?.actions).toEqual([])
    expect(item?.dismissRisk).toBeUndefined()
  })

  it('offers a send parked for another reason a second asking, and no Dismiss', () => {
    const parked = new Map<string, ParkReason>([[ID, 'waiting-signature']])
    const [item] = paymentsViewOf([tried()], { ...none, parked }).items
    expect(item?.actions).toEqual(['ask-again'])
    expect(item?.dismissRisk).toBeUndefined()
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

describe('a payment that holds its address for a transaction no block has shown', () => {
  const EARLIER: PendingStep = { chainId: 1, from: OWN, nonce: 7, txid: `0x${'cd'.repeat(32)}`, sentAt: NOW }
  const holdsOf = (note: HoldNote | undefined) => ({ holdOn: (txid: string) => txid === EARLIER.txid || txid === heldOf().txid ? note : undefined })
  const ended = (over: Partial<ReturnType<typeof storedLeg>> = {}) => paymentOf({ id: ID, legs: [storedLeg({ state: 'failed', stop: 'network-failed', pending: EARLIER, ...over })] })

  it('carries the words of what dismissing does as the risk to be read between the two presses of a Dismiss that lets it go', () => {
    const [item] = paymentsViewOf([ended()], { ...none, holds: holdsOf({}) }).items
    expect(item).toMatchObject({ status: 'stopped', actions: ['dismiss'], now: 'It stopped: the network did not carry a step.' })
    expect(item?.dismissRisk).toMatch(/^Dismissing this stops the wait for it\. Orivon will no longer follow it, and it may still be mined later\.$/)
  })

  it('joins the risk of a kept send to it, so that both are read before the second press', () => {
    const payment = paymentOf({ id: ID, legs: [storedLeg({ leg: legOf(true), state: 'failed', stop: 'network-failed', held: unresolvedHeld(), pending: EARLIER })] })
    const [item] = paymentsViewOf([payment], { ...none, holds: holdsOf({}) }).items
    expect(item?.dismissRisk).toBe(`${SEND_DISMISS_RISK} Dismissing this stops the wait for it. Orivon will no longer follow it, and it may still be mined later.`)
  })

  it('carries it for a payment that is over and paid late or refunded, which Dismiss removes with its hold', () => {
    const refunded = paymentOf({ id: ID, legs: [storedLeg({ state: 'refunded', held: heldOf({ phase: 'refunded' }), pending: EARLIER })] })
    const [item] = paymentsViewOf([refunded], { ...none, holds: holdsOf({}) }).items
    expect(item).toMatchObject({ status: 'stopped', actions: ['dismiss'] })
    expect(item?.dismissRisk).toMatch(/stops the wait for it/)
    expect(paymentsViewOf([refunded], none).items[0]?.dismissRisk).toBeUndefined()
  })

  it('carries none once the person let it go, or when the ledger knows nothing of it, as a Dismiss of it drops no hold', () => {
    expect(paymentsViewOf([ended()], { ...none, holds: holdsOf({ letGo: 5 }) }).items[0]?.dismissRisk).toBeUndefined()
    expect(paymentsViewOf([ended()], { ...none, holds: holdsOf(undefined) }).items[0]?.dismissRisk).toBeUndefined()
    expect(paymentsViewOf([ended()], none).items[0]?.dismissRisk).toBeUndefined()
  })

  it('carries the words of what letting go does for a payment stuck behind a missing transaction, whose own words stay as they are', () => {
    const stuck = paymentOf({ id: ID, legs: [storedLeg({ state: 'broadcast', held: heldOf({ phase: 'broadcast' }) })] })
    const [item] = paymentsViewOf([stuck], { ...none, holds: holdsOf({ missing: 4 }) }).items
    expect(item).toMatchObject({ status: 'active', actions: ['dismiss'], now: expect.stringMatching(/^Now: stuck\. It cannot go on without a transaction numbered 4/) })
    expect(item?.dismissRisk).toBe('Dismissing this lets go of this address. Orivon goes on following this payment. If any payment from this address takes number 4, this one will most likely be paid too, so paying this site again may pay twice.')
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
