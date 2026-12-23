// A send from its start to its end across the three parts that carry it: what the wallet holds for it (`send-begin.ts`), the door the payments give it (`own-send.ts`), and the gate and
// sheet that ask the person (`pay-request.ts`). The wallet's own timers run on the clock the test moves; the gate and the sheet are the real ones or stand-ins as the test says.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSendBegin, LOOKUP_EXPIRED_WORDS, SEND_REREAD_MS } from '../../wallet/send-begin.js'
import { createSendBook } from '../../wallet/send-book.js'
import type { SendEntry } from '../../wallet/send-book.js'
import type { HeldLookup } from '../../wallet/send-lookups.js'
import { createSendStats } from '../../wallet/send-stats.js'
import { createOwnSends } from '../own-send.js'
import { createPayRequests } from '../pay-request.js'
import type { PayRequests } from '../pay-request.js'
import type { PaymentEnd, PaymentSheetInput, PaymentSheetResult } from '../pay-sheet.js'
import { PAYEES } from './payees.js'
import { offeredAssets } from '../../wallet/tests/send-asset-rows.js'

const NOW = 1_800_000_000_000
const TEN_MINUTES = 10 * 60_000
const ACCOUNT = '0x52908400098527886E0F7030069857D2E4169EE7'
const TXID = `0x${'ab'.repeat(32)}`
const ETH = offeredAssets(false)[0] as ReturnType<typeof offeredAssets>[number]

const tick = async (): Promise<void> => { await new Promise((resolve) => setImmediate(resolve)); await new Promise((resolve) => setImmediate(resolve)) }

function deferred<T = void> (): { promise: Promise<T>, resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => {}
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }) })
afterEach(() => { vi.useRealTimers() })

/** What the wallet holds, over the door the payments give it: `door` is made from the `requests` the test hands over. */
function wallet (requests: Pick<PayRequests, 'beginInternal' | 'read' | 'wait' | 'takeInput'>, unread = { pauseMs: 0, reads: 2 }, unpin: () => void = () => {}) {
  const clock = { now: NOW }
  const held: HeldLookup = { id: 'lookup-1', text: ACCOUNT, coinType: 60, account: ACCOUNT, proven: false, kind: 'typed', number: 1, expires: NOW + TEN_MINUTES }
  const pins = { released: 0 }
  const book = createSendBook()
  const entries: SendEntry[] = []
  const lines: string[] = []
  const stats = createSendStats()
  const door = createOwnSends({ payee: () => PAYEES, requests, now: () => clock.now, stillOn: () => true, log: () => {}, unread, ethereumChain: async () => await Promise.resolve(1) })
  const sends = createSendBegin({
    book: () => ({ ...book, hold: (entry) => { entries.push(entry); return book.hold(entry) } }),
    door: () => door,
    lookups: { held: () => held, pin: () => () => { pins.released += 1; unpin() }, recheck: async () => 'same' },
    now: () => clock.now,
    log: (line) => { lines.push(line) },
    counts: stats
  })
  const owner = {}
  const begin = async (): Promise<string> => {
    const answer = await sends.begin(owner, { name: 'wallet tab' }, 'lookup-1', ETH, '0.5')
    if (!('sendId' in answer)) throw new Error(`refused: ${answer.refused}`)
    return answer.sendId
  }
  const counts = (): Record<string, number> => Object.fromEntries(Object.entries(stats.read()).filter(([key, value]) => key.startsWith('send') && value > 0))
  return { clock, book, entries, pins, lines, sends, owner, begin, counts }
}

describe('a send the person pressed Pay on when its lookup runs out', () => {
  /** The real gate over a sheet that waits for the person, then tells it saw the Confirm and waits on the network (as the sheet does while it prepares the payment), then returns. */
  function over () {
    const tab = { name: 'wallet tab' }
    const notices: string[] = []
    const sheet = { input: undefined as PaymentSheetInput | undefined, confirm: deferred(), network: deferred(), completion: deferred<PaymentEnd>() }
    const requests = createPayRequests({
payee: () => PAYEES,       isTab: (sender) => sender === tab,
      watchDocument: () => () => {},
      servedUnprotected: async () => false,
      showsWallet: () => true,
      personInput: () => true,
      holdInput: () => () => () => {},
      sheet: {
        show: async (input) => {
          sheet.input = input
          const closed = new Promise<'closed'>((resolve) => { input.signal.addEventListener('abort', () => { resolve('closed') }, { once: true }) })
          if (await Promise.race([sheet.confirm.promise.then(() => 'confirmed' as const), closed]) === 'closed') return { kind: 'closed' }
          input.onConfirm?.()
          await sheet.network.promise
          return { kind: 'confirmed', completion: sheet.completion.promise } satisfies PaymentSheetResult
        }
      },
      notify: async (_tab, _origin, words) => { notices.push(words) },
      privateSession: false,
      now: () => NOW,
      randomId: () => 'pay_1',
      log: () => {}
    })
    const made = wallet(requests)
    return { ...made, sheet, notices, begin: async () => await made.sends.begin(made.owner, tab, 'lookup-1', ETH, '0.5') }
  }

  it('is not taken down while the payment waits on the network after the Confirm, and it pays', async () => {
    const w = over()
    const answer = await w.begin()
    if (!('sendId' in answer)) throw new Error(`refused: ${answer.refused}`)
    await tick()
    expect(await w.sends.status(w.owner, answer.sendId)).toEqual({ status: 'asking' })
    w.sheet.confirm.resolve()
    await tick()
    // The record still says asking: it moves only once the sheet has returned.
    expect(await w.sends.status(w.owner, answer.sendId)).toEqual({ status: 'asking' })
    w.clock.now += TEN_MINUTES
    await vi.advanceTimersByTimeAsync(TEN_MINUTES)
    expect(w.sheet.input?.signal.aborted).toBe(false)
    expect(await w.sends.status(w.owner, answer.sendId)).toEqual({ status: 'asking' })
    w.sheet.network.resolve()
    await tick()
    expect(await w.sends.status(w.owner, answer.sendId)).toEqual({ status: 'paying' })
    w.sheet.completion.resolve({ kind: 'paid', receipt: { accepted: 0, txid: TXID } })
    await tick()
    expect(await w.sends.status(w.owner, answer.sendId)).toEqual({ status: 'paid', txid: TXID })
    expect(w.counts()).toEqual({ sendPaid: 1 })
    expect(w.lines.join('\n')).not.toContain('ran out')
    expect(w.notices).toEqual([])
  })

  it('is taken down, with words, when nobody pressed Pay yet', async () => {
    const w = over()
    const answer = await w.begin()
    if (!('sendId' in answer)) throw new Error(`refused: ${answer.refused}`)
    await tick()
    w.clock.now += TEN_MINUTES
    await vi.advanceTimersByTimeAsync(TEN_MINUTES)
    expect(w.sheet.input?.signal.aborted).toBe(true)
    await tick()
    expect(w.notices).toEqual([LOOKUP_EXPIRED_WORDS])
    expect(await w.sends.status(w.owner, answer.sendId)).toEqual({ status: 'expired' })
  })
})

describe('a send whose sheet is up when the tab commits another document', () => {
  it('is counted as the tab going to another page, though the tab still shows the wallet page: a reload is no decline', async () => {
    const tab = { name: 'wallet tab' }
    const listeners = new Set<() => void>()
    const requests = createPayRequests({
payee: () => PAYEES,       isTab: (sender) => sender === tab,
      watchDocument: (_tab, onChange) => { listeners.add(onChange); return () => { listeners.delete(onChange) } },
      servedUnprotected: async () => false,
      showsWallet: () => true,
      personInput: () => true,
      holdInput: () => () => () => {},
      sheet: { show: async (input) => { await new Promise<void>((resolve) => { input.signal.addEventListener('abort', () => { resolve() }, { once: true }) }); return { kind: 'closed' } } },
      notify: async () => {},
      privateSession: false,
      now: () => NOW,
      randomId: () => 'pay_1',
      log: () => {}
    })
    const w = wallet(requests)
    const answer = await w.sends.begin(w.owner, tab, 'lookup-1', ETH, '0.5')
    if (!('sendId' in answer)) throw new Error(`refused: ${answer.refused}`)
    await tick()
    for (const listener of [...listeners]) listener()
    await tick()
    await vi.advanceTimersByTimeAsync(0)
    expect(await w.sends.status(w.owner, answer.sendId)).toEqual({ status: 'denied' })
    expect(w.counts()).toEqual({ sendNavigated: 1 })
  })
})

describe('a send whose payment could not be read', () => {
  /** A gate whose wait never answers: the record is read directly, as `state` says. */
  function unread (unpin?: () => void) {
    const state = { answer: { status: 'paying' } as { status: string, receipt?: { accepted: number, txid: string } }, unreadable: false }
    const requests = {
      takeInput: () => ({ fresh: true, giveBack: () => {} }),
    beginInternal: async () => await Promise.resolve({ id: 'pay_1' }),
      read: () => { if (state.unreadable) throw new Error('the record could not be read'); return state.answer },
      wait: async () => await Promise.reject(new Error('the wait could not read the payment'))
    } as unknown as Pick<PayRequests, 'beginInternal' | 'read' | 'wait' | 'takeInput'>
    return { ...wallet(requests, undefined, unpin), state }
  }

  it('keeps the entry and the lookup held and answers what the payment is when it is asked, never `unknown` for good', async () => {
    const w = unread()
    const sendId = await w.begin()
    await vi.advanceTimersByTimeAsync(0)
    expect(w.counts()).toEqual({ sendUnknown: 1 })
    const [entry] = w.entries as [SendEntry]
    expect(w.book.holds(entry)).toBe(true)
    expect(w.pins.released).toBe(0)
    expect(await w.sends.status(w.owner, sendId)).toEqual({ status: 'paying' })
    w.state.answer = { status: 'paid', receipt: { accepted: 0, txid: TXID } }
    expect(await w.sends.status(w.owner, sendId)).toEqual({ status: 'paid', txid: TXID })
    expect(w.book.holds(entry)).toBe(false)
    expect(w.pins.released).toBe(1)
    expect(await w.sends.status(w.owner, sendId)).toEqual({ status: 'paid', txid: TXID })
    expect(w.counts()).toEqual({ sendUnknown: 1 })
  })

  it('lets go of the entry and the lookup when the payment ended, though nobody asked for its status', async () => {
    const w = unread()
    await w.begin()
    await vi.advanceTimersByTimeAsync(0)
    const [entry] = w.entries as [SendEntry]
    await vi.advanceTimersByTimeAsync(SEND_REREAD_MS)
    expect(w.book.holds(entry)).toBe(true)
    w.state.answer = { status: 'denied' }
    await vi.advanceTimersByTimeAsync(SEND_REREAD_MS)
    expect(w.book.holds(entry)).toBe(false)
    expect(w.pins.released).toBe(1)
  })

  it('reads again on the clock without an unhandled rejection when letting go of what it held throws', async () => {
    const reported = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const unreadable = unread(() => { throw new Error('the pin could not be released') })
      await unreadable.begin()
      await vi.advanceTimersByTimeAsync(0)
      unreadable.state.answer = { status: 'denied' }
      await vi.advanceTimersByTimeAsync(SEND_REREAD_MS)
      expect(unreadable.pins.released).toBe(1)
      expect(reported.mock.calls.some((call) => String(call[0]).includes('read again'))).toBe(true)
    } finally {
      reported.mockRestore()
    }
  })

  it('still answers `unknown` while the payment can be read no better than the wait could', async () => {
    const w = unread()
    const sendId = await w.begin()
    await vi.advanceTimersByTimeAsync(0)
    w.state.unreadable = true
    expect(await w.sends.status(w.owner, sendId)).toEqual({ status: 'unknown' })
  })
})
