import { describe, expect, it, vi } from 'vitest'
import type { PayBegin, PayGrant } from '../../../broker/transport/pay-host.js'
import type { PaymentReceipt, PaymentRequest } from '../../../contracts/index.js'
import { PRIVATE_WORDS } from '../../wallet/bitcoin-link-plan.js'
import { NO_SHEET_WORDS, PAYMENTS_OFF_WORDS, createPayRequests } from '../pay-request.js'
import type { InternalBegin } from '../pay-request.js'
import { readOffer } from '../pay-offer.js'
import { MAX_POLLS_PER_ORIGIN, PAY_STATUS_POLL_MS } from '../pay-records.js'
import type { PaymentEnd, PaymentSheetResult } from '../pay-sheet.js'

const SITE = 'https://shop.example'
const ETH_TO = '0x52908400098527886E0F7030069857D2E4169EE7'
const REQUEST: PaymentRequest = { amount: { value: '25.00', unit: 'USD' }, accepts: [{ code: 'ETH_0_1', asset: 'USDC', to: ETH_TO }] }
const RECEIPT: PaymentReceipt = { accepted: 0, txid: '0xabc' }

function deferred<T> (): { promise: Promise<T>, resolve: (value: T) => void, reject: (error: unknown) => void } {
  let resolve: (value: T) => void = () => {}
  let reject: (error: unknown) => void = () => {}
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

const tick = async (): Promise<void> => { await new Promise((resolve) => setImmediate(resolve)); await new Promise((resolve) => setImmediate(resolve)) }

function setup (over: { privateSession?: boolean, noSheet?: boolean } = {}) {
  const tab = { name: 'tab' }
  const input = { fresh: true, spent: 0, given: 0 }
  const notices: string[] = []
  const noticesOpen: Array<() => void> = []
  const shown: Array<{ signal: AbortSignal, tab: unknown, origin: string, unprotected: boolean }> = []
  let next: Array<ReturnType<typeof deferred<PaymentSheetResult>>> = []
  const sheet = {
    show: vi.fn(async (call: { signal: AbortSignal, tab: unknown, origin: string, unprotected: boolean }) => {
      shown.push(call)
      const open = deferred<PaymentSheetResult>()
      next.push(open)
      return await open.promise
    })
  }
  let counter = 0
  /** What the browser's trust for the page the tab shows says: whether an unprotected mount served it, and the reads made of it. */
  const trust = { unprotected: false, unreadable: false, unreadableOn: [] as number[], during: (_read: number) => {}, reads: [] as Array<{ tab: unknown, origin: string }> }
  /** What the gate asked to be told of in the tab, and a way to commit another document in it: the cross-document, main-frame commits the browser reports. */
  const listeners = new Set<() => void>()
  const commits = { watched: [] as unknown[], stopped: 0, listeners, commit: (): void => { for (const listener of Array.from(listeners)) listener() } }
  /** The person's switches: whether the payments standard is off, what asked to be told of a change, and a way to turn it off or on and tell them. */
  const switches = { off: false, listeners: new Set<() => void>(), turn (off: boolean): void { switches.off = off; for (const listener of Array.from(switches.listeners)) listener() } }
  const requests = createPayRequests({
    isTab: (sender) => sender === tab,
    watchDocument: (watched, onChange) => {
      commits.watched.push(watched)
      listeners.add(onChange)
      return () => { commits.stopped += 1; listeners.delete(onChange) }
    },
    servedUnprotected: async (read, origin) => {
      const index = trust.reads.length
      trust.reads.push({ tab: read, origin })
      trust.during(index)
      if (trust.unreadable || trust.unreadableOn.includes(index)) throw new Error('the trust of the page could not be read')
      return trust.unprotected
    },
    personInput: () => input.fresh,
    spendInput: () => { input.spent += 1; input.fresh = false; return () => { input.given += 1; input.fresh = true } },
    ...(over.noSheet === true ? {} : { sheet }),
    notify: async (_tab, _origin, words) => { notices.push(words); await new Promise<void>((resolve) => { noticesOpen.push(resolve) }) },
    watchSwitches: (onChange) => { switches.listeners.add(onChange); return () => { switches.listeners.delete(onChange) } },
    privateSession: over.privateSession === true,
    now: () => 1_800_000_000_000,
    randomId: () => `pay_${++counter}`,
    log: () => {}
  })
  const aborted = new AbortController()
  const granted = { signal: new AbortController().signal, release: vi.fn(), standardOff: () => switches.off } satisfies PayGrant
  const grant = vi.fn(async (): Promise<PayGrant> => granted)
  const begin = (over: Partial<PayBegin> = {}) => requests.begin({ origin: SITE, request: REQUEST, sender: tab, stillOn: () => true, grant, abandoned: aborted.signal, ...over })
  const close = (index = 0, result: PaymentSheetResult = { kind: 'closed' }): void => { next[index]?.resolve(result); for (const done of noticesOpen.splice(0)) done() }
  const reset = (): void => { next = [] }
  return { tab, input, trust, commits, switches, notices, shown, sheet, requests, grant, granted, begin, close, reset, aborted }
}

const status = async (w: ReturnType<typeof setup>, id: string, origin = SITE) => await w.requests.status({ origin, id, abandoned: new AbortController().signal })

describe('the gate, in order', () => {
  it('answers unavailable for a sender that is no tab, before anything about the person is read', async () => {
    const w = setup()
    await expect(w.begin({ sender: { name: 'a hidden child host' } })).rejects.toMatchObject({ code: 'unavailable' })
    await expect(w.begin({ sender: null })).rejects.toMatchObject({ code: 'unavailable' })
    expect(w.grant).not.toHaveBeenCalled()
    expect(w.input.spent).toBe(0)
    expect(w.sheet.show).not.toHaveBeenCalled()
    expect(w.notices).toEqual([])
  })

  it('answers unavailable for a page that is not secure, before anything about the person is read', async () => {
    const w = setup()
    await expect(w.begin({ origin: 'http://shop.example' })).rejects.toMatchObject({ code: 'unavailable' })
    await expect(w.begin({ origin: 'http://192.168.1.5:8080' })).rejects.toMatchObject({ code: 'unavailable' })
    expect(w.grant).not.toHaveBeenCalled()
    expect(w.input.spent).toBe(0)
    expect(w.sheet.show).not.toHaveBeenCalled()
    expect(w.notices).toEqual([])
    const here = await w.begin({ origin: 'http://127.0.0.1:3000' })
    expect(here.id).toBe('pay_1')
  })

  it('does not read the trust of a page whose own origin is not secure, and answers it unavailable though a mount would have served it checked', async () => {
    const w = setup()
    w.trust.unprotected = true
    await expect(w.begin({ origin: 'http://shop.example' })).rejects.toMatchObject({ code: 'unavailable' })
    expect(w.trust.reads).toEqual([])
    expect(w.grant).not.toHaveBeenCalled()
    expect(w.input.spent).toBe(0)
    expect(w.sheet.show).not.toHaveBeenCalled()
    expect(w.notices).toEqual([])
  })

  it('shows the sheet, marked unprotected, for a page an unprotected mount served, though its origin is https', async () => {
    const w = setup()
    w.trust.unprotected = true
    await expect(w.begin()).resolves.toMatchObject({ id: 'pay_1' })
    await tick()
    expect(w.trust.reads, 'once as the call arrives and once as the question is answered').toEqual([{ tab: w.tab, origin: SITE }, { tab: w.tab, origin: SITE }])
    expect(w.grant, 'the site\'s right to ask is asked as for any page').toHaveBeenCalledTimes(1)
    expect(w.sheet.show).toHaveBeenCalledTimes(1)
    expect(w.shown[0]).toMatchObject({ origin: SITE, tab: w.tab, unprotected: true })
    expect(w.input.given, 'a click that led to a sheet stays spent').toBe(0)
    expect(w.notices).toEqual([])
  })

  it('shows the sheet unmarked for a page whose files were checked', async () => {
    const w = setup()
    await expect(w.begin()).resolves.toMatchObject({ id: 'pay_1' })
    await tick()
    expect(w.shown[0]).toMatchObject({ origin: SITE, unprotected: false })
  })

  it('reads the trust of the page only for a tab that shows a secure page, and shows the sheet marked unprotected when it cannot be read', async () => {
    const w = setup()
    await expect(w.begin({ sender: { name: 'a hidden child host' } })).rejects.toMatchObject({ code: 'unavailable' })
    await expect(w.begin({ origin: 'http://shop.example' })).rejects.toMatchObject({ code: 'unavailable' })
    expect(w.trust.reads).toEqual([])
    w.trust.unreadable = true
    await expect(w.begin()).resolves.toMatchObject({ id: 'pay_1' })
    await tick()
    expect(w.shown[0]).toMatchObject({ unprotected: true })
  })

  it('counts the click that was there when the call arrived, though the trust read outlasts the window a click lasts', async () => {
    const w = setup()
    w.trust.during = () => { w.input.fresh = false }
    await expect(w.begin()).resolves.toMatchObject({ id: 'pay_1' })
    expect(w.grant).toHaveBeenCalledTimes(1)
    expect(w.input.spent).toBe(1)
    expect(w.input.given, 'a click that led to a sheet stays spent').toBe(0)
  })

  it('answers denied for a call that arrived with no click, and reads no trust for it', async () => {
    const w = setup()
    w.input.fresh = false
    await expect(w.begin()).rejects.toMatchObject({ code: 'denied' })
    expect(w.grant).not.toHaveBeenCalled()
    expect(w.trust.reads).toEqual([])
  })

  it('answers invalid for a request it cannot read and asks nothing; the click it arrived with is given back', async () => {
    const w = setup()
    await expect(w.begin({ request: { ...REQUEST, amount: { value: '25', unit: 'GBP' } } })).rejects.toMatchObject({ code: 'invalid' })
    expect(w.grant).not.toHaveBeenCalled()
    expect(w.input.spent).toBe(1)
    expect(w.input.given).toBe(1)
    expect(w.input.fresh, 'so a window the same click opens as a fallback is the person\'s').toBe(true)
  })

  it('answers invalid, with words a site can read, for a payee that is the zero address, and asks nothing', async () => {
    const w = setup()
    const zero = { code: 'ETH_0_1', asset: 'USDC', to: '0x0000000000000000000000000000000000000000' }
    await expect(w.begin({ request: { ...REQUEST, accepts: [zero] } })).rejects.toMatchObject({ code: 'invalid', message: expect.stringContaining('the zero address as a payee') as unknown })
    expect(w.grant).not.toHaveBeenCalled()
    expect(w.input.given).toBe(1)
  })

  it('spends the click when the call arrives, so a pop-up in the window of the trust read cannot take the same one', async () => {
    const w = setup()
    let popups = 0
    w.trust.during = () => { if (w.input.fresh) { w.input.fresh = false; popups += 1 } }
    await expect(w.begin()).resolves.toMatchObject({ id: 'pay_1' })
    expect(popups).toBe(0)
    expect(w.input.spent).toBe(1)
  })

  it('answers denied with no question and no sheet when the browser saw no click, and one click gives one payment', async () => {
    const w = setup()
    w.input.fresh = false
    await expect(w.begin()).rejects.toMatchObject({ code: 'denied' })
    expect(w.grant).not.toHaveBeenCalled()
    w.input.fresh = true
    const first = await w.begin()
    expect(w.input.spent).toBe(1)
    await tick()
    w.close()
    await tick()
    await expect(status(w, first.id)).resolves.toEqual({ status: 'denied' })
    await expect(w.begin()).rejects.toMatchObject({ code: 'denied' })
    expect(w.sheet.show).toHaveBeenCalledTimes(1)
  })

  it('answers denied when the person refuses the site\'s right to ask, and the tab is free again', async () => {
    const w = setup()
    w.grant.mockRejectedValueOnce(Object.assign(new Error('declined'), { code: 'denied' }))
    await expect(w.begin()).rejects.toMatchObject({ code: 'denied' })
    expect(w.sheet.show).not.toHaveBeenCalled()
    w.input.fresh = true
    await expect(w.begin()).resolves.toMatchObject({ id: expect.any(String) })
  })

  it('shows nothing for a call whose budget ended while the question was open, and releases the right and the tab', async () => {
    const w = setup()
    const budget = new AbortController()
    w.grant.mockImplementationOnce(async () => { budget.abort(); return w.granted })
    await expect(w.begin({ abandoned: budget.signal })).rejects.toMatchObject({ code: 'closed' })
    await tick()
    expect(w.sheet.show).not.toHaveBeenCalled()
    expect(w.granted.release).toHaveBeenCalledTimes(1)
    expect(w.input.given, 'no sheet was shown for the click').toBe(1)
    await expect(w.begin()).resolves.toBeDefined()
  })

  it('marks the sheet when the page the call came from was unprotected, though the tab shows a checked one by the time the question is answered', async () => {
    const w = setup()
    w.trust.unprotected = true
    w.grant.mockImplementationOnce(async () => { w.trust.unprotected = false; return w.granted })
    await expect(w.begin()).resolves.toMatchObject({ id: 'pay_1' })
    await tick()
    expect(w.trust.reads).toHaveLength(2)
    expect(w.shown[0]).toMatchObject({ unprotected: true })
  })

  it('marks the sheet when the tab shows an unprotected page by the time the question is answered, though the page the call came from was checked', async () => {
    const w = setup()
    w.grant.mockImplementationOnce(async () => { w.trust.unprotected = true; return w.granted })
    await expect(w.begin()).resolves.toMatchObject({ id: 'pay_1' })
    await tick()
    expect(w.trust.reads).toHaveLength(2)
    expect(w.shown[0]).toMatchObject({ unprotected: true })
  })

  it('leaves the sheet unmarked when the page the call came from and the page the tab shows by the time of the answer were both checked', async () => {
    const w = setup()
    await expect(w.begin()).resolves.toMatchObject({ id: 'pay_1' })
    await tick()
    expect(w.trust.reads).toHaveLength(2)
    expect(w.shown[0]).toMatchObject({ unprotected: false })
  })

  it('marks the sheet when only the read at arrival could not be read, though the read after the answer says the page was checked', async () => {
    const w = setup()
    w.trust.unreadableOn = [0]
    await expect(w.begin()).resolves.toMatchObject({ id: 'pay_1' })
    await tick()
    expect(w.trust.reads, 'the read at arrival and the read after the answer').toHaveLength(2)
    expect(w.shown[0]).toMatchObject({ unprotected: true })
  })

  it('marks the sheet when only the read after the answer could not be read, though the read at arrival says the page was checked', async () => {
    const w = setup()
    w.trust.unreadableOn = [1]
    await expect(w.begin()).resolves.toMatchObject({ id: 'pay_1' })
    await tick()
    expect(w.trust.reads).toHaveLength(2)
    expect(w.shown[0]).toMatchObject({ unprotected: true })
  })

  it('reads the trust at arrival for a call that reaches the question and for no other', async () => {
    const w = setup()
    w.input.fresh = false
    await expect(w.begin()).rejects.toMatchObject({ code: 'denied' })
    await expect(w.begin({ request: { ...REQUEST, amount: { value: '25', unit: 'GBP' } } })).rejects.toMatchObject({ code: 'invalid' })
    expect(w.trust.reads).toEqual([])
    w.input.fresh = true
    await w.begin()
    w.input.fresh = true
    await expect(w.begin()).rejects.toMatchObject({ code: 'limit' })
    expect(w.trust.reads).toHaveLength(2)
  })

  it('ends closed, with no sheet and no trust read deciding, when the tab commits a document from a checked source while the question is open', async () => {
    const w = setup()
    w.trust.unprotected = true
    w.grant.mockImplementationOnce(async () => { w.trust.unprotected = false; w.commits.commit(); return w.granted })
    await expect(w.begin()).rejects.toMatchObject({ code: 'closed' })
    await tick()
    expect(w.sheet.show).not.toHaveBeenCalled()
    expect(w.trust.reads, 'only the read at arrival was made').toHaveLength(1)
    expect(w.granted.release).toHaveBeenCalledTimes(1)
    expect(w.input.given, 'no sheet was shown for the click').toBe(1)
    expect(w.commits.listeners.size, 'the watch ended with the call').toBe(0)
  })

  it('ends closed when the tab commits another document while the trust is read after the answer', async () => {
    const w = setup()
    w.trust.during = (read) => { if (read === 1) w.commits.commit() }
    await expect(w.begin()).rejects.toMatchObject({ code: 'closed' })
    await tick()
    expect(w.sheet.show).not.toHaveBeenCalled()
    expect(w.granted.release).toHaveBeenCalledTimes(1)
    expect(w.commits.listeners.size).toBe(0)
  })

  it('ends closed when the tab commits another document before the trust at arrival has come back', async () => {
    const w = setup()
    w.trust.during = (read) => { if (read === 0) w.commits.commit() }
    await expect(w.begin()).rejects.toMatchObject({ code: 'closed' })
    await tick()
    expect(w.sheet.show).not.toHaveBeenCalled()
  })

  it('shows no sheet when the tab commits another document after the call was answered and before the sheet opens, and the payment reads as one that ended unpaid', async () => {
    const w = setup()
    const begun = await w.begin()
    w.commits.commit()
    await tick()
    expect(w.sheet.show).not.toHaveBeenCalled()
    expect(w.notices).toEqual([])
    await expect(status(w, begun.id)).resolves.toEqual({ status: 'denied' })
    expect(w.granted.release).toHaveBeenCalledTimes(1)
    expect(w.commits.listeners.size).toBe(0)
  })

  it('withdraws a sheet that is open when the tab commits another document', async () => {
    const w = setup()
    await w.begin()
    await tick()
    expect(w.shown[0]?.signal.aborted).toBe(false)
    w.commits.commit()
    expect(w.shown[0]?.signal.aborted).toBe(true)
  })

  it('watches the tab from the call to the sheet\'s answer, and ignores a commit after it', async () => {
    const w = setup()
    w.input.fresh = false
    await expect(w.begin()).rejects.toMatchObject({ code: 'denied' })
    await expect(w.begin({ request: { ...REQUEST, amount: { value: '25', unit: 'GBP' } } })).rejects.toMatchObject({ code: 'invalid' })
    expect(w.commits.watched, 'a call that ends before the question watches nothing').toEqual([])
    w.input.fresh = true
    await w.begin()
    expect(w.commits.watched).toEqual([w.tab])
    await tick()
    expect(w.commits.listeners.size).toBe(1)
    w.close()
    await tick()
    expect(w.commits.stopped).toBe(1)
    expect(w.commits.listeners.size).toBe(0)
    expect(() => { w.commits.commit() }).not.toThrow()
  })

  it('shows nothing for a page that left while the question was open', async () => {
    const w = setup()
    await expect(w.begin({ stillOn: () => false })).rejects.toMatchObject({ code: 'closed' })
    expect(w.sheet.show).not.toHaveBeenCalled()
  })

  it('shows nothing for a page that left while the trust was read, and releases the right and the tab', async () => {
    const w = setup()
    let present = true
    w.trust.during = (read) => { if (read === 1) present = false }
    await expect(w.begin({ stillOn: () => present })).rejects.toMatchObject({ code: 'closed' })
    await tick()
    expect(w.trust.reads).toHaveLength(2)
    expect(w.sheet.show).not.toHaveBeenCalled()
    expect(w.notices).toEqual([])
    expect(w.granted.release).toHaveBeenCalledTimes(1)
    w.input.fresh = true
    await expect(w.begin()).resolves.toBeDefined()
  })

  it('shows nothing for a call whose budget ended while the trust was read', async () => {
    const w = setup()
    const budget = new AbortController()
    w.trust.during = () => { budget.abort() }
    await expect(w.begin({ abandoned: budget.signal })).rejects.toMatchObject({ code: 'closed' })
    await tick()
    expect(w.sheet.show).not.toHaveBeenCalled()
    expect(w.granted.release).toHaveBeenCalledTimes(1)
  })

  it('answers limit while the tab has a sheet open, and lets the next payment in once it closed', async () => {
    const w = setup()
    await w.begin()
    await tick()
    w.input.fresh = true
    await expect(w.begin()).rejects.toMatchObject({ code: 'limit' })
    expect(w.input.spent, 'one click for one attempt').toBe(2)
    expect(w.input.given, 'the attempt turned away gives its click back, the payment on screen keeps its own').toBe(1)
    w.close()
    await tick()
    w.input.fresh = true
    await expect(w.begin()).resolves.toBeDefined()
  })
})

describe('the answer comes before the sheet', () => {
  it('returns the payment\'s id, unguessable and in the status asking, and opens the sheet after', async () => {
    const w = setup()
    const started = await w.begin()
    expect(started.id).toMatch(/^pay_/)
    expect(w.sheet.show).not.toHaveBeenCalled()
    await expect(status(w, started.id)).resolves.toEqual({ status: 'asking' })
    await tick()
    expect(w.sheet.show).toHaveBeenCalledTimes(1)
    expect(w.shown[0]).toMatchObject({ origin: SITE, tab: w.tab })
  })

  it('withdraws the sheet, unconfirmed, when the site\'s right is taken back', async () => {
    const w = setup()
    const revoked = new AbortController()
    w.grant.mockResolvedValueOnce({ signal: revoked.signal, release: vi.fn() })
    await w.begin()
    await tick()
    expect(w.shown[0]?.signal.aborted).toBe(false)
    revoked.abort()
    expect(w.shown[0]?.signal.aborted).toBe(true)
  })
})

describe('a sheet while the person switches the payments standard off', () => {
  it('withdraws the sheet that is open, unconfirmed, tells the person why, and leaves the right held and the payment unpaid', async () => {
    const w = setup()
    const started = await w.begin()
    await tick()
    expect(w.shown[0]?.signal.aborted).toBe(false)
    w.switches.turn(true)
    expect(w.shown[0]?.signal.aborted).toBe(true)
    w.close()
    await tick()
    expect(w.notices).toEqual([PAYMENTS_OFF_WORDS])
    await expect(status(w, started.id)).resolves.toEqual({ status: 'denied' })
    expect(w.granted.release).toHaveBeenCalledTimes(1)
    expect(w.granted.signal.aborted, 'a switch is no revoke: the right is kept').toBe(false)
    expect(w.switches.listeners.size, 'the watch ended with the sheet').toBe(0)
  })

  it('withdraws at once a sheet that opens after the switch went off between the answer and the sheet, and tells the person', async () => {
    const w = setup()
    const started = await w.begin()
    w.switches.off = true
    await tick()
    expect(w.shown[0]?.signal.aborted, 'a sheet is only ever drawn told that it has ended').toBe(true)
    w.close()
    await tick()
    expect(w.notices).toEqual([PAYMENTS_OFF_WORDS])
    await expect(status(w, started.id)).resolves.toEqual({ status: 'denied' })
  })

  it('ends nothing for a change of the switches that leaves the payments standard on, and a standard switched on again does not bring the sheet back', async () => {
    const w = setup()
    await w.begin()
    await tick()
    w.switches.turn(false)
    expect(w.shown[0]?.signal.aborted).toBe(false)
    w.switches.turn(true)
    w.switches.turn(false)
    expect(w.shown[0]?.signal.aborted).toBe(true)
  })

  it('does not watch a payment that rests on no right of a site, whose sheet a switch leaves as it is', async () => {
    const w = setup()
    w.grant.mockResolvedValueOnce({ signal: new AbortController().signal, release: vi.fn() })
    await w.begin()
    await tick()
    expect(w.switches.listeners.size).toBe(0)
    w.switches.turn(true)
    expect(w.shown[0]?.signal.aborted).toBe(false)
  })

  it('goes on with a payment whose route the person confirmed before the switch went off', async () => {
    const w = setup()
    const started = await w.begin()
    await tick()
    w.close(0, { kind: 'confirmed', completion: new Promise<PaymentEnd>(() => {}) })
    await tick()
    w.switches.turn(true)
    await expect(status(w, started.id)).resolves.toEqual({ status: 'paying' })
    expect(w.notices).toEqual([])
    expect(w.switches.listeners.size).toBe(0)
  })

  it('says nothing more in a private window, where the sheet is a notice already up, nor for a page that left', async () => {
    const quiet = setup({ privateSession: true })
    await quiet.begin()
    await tick()
    quiet.switches.turn(true)
    quiet.close()
    await tick()
    expect(quiet.notices).toEqual([PRIVATE_WORDS])
    const left = setup()
    await left.begin()
    await tick()
    left.switches.turn(true)
    left.commits.commit()
    left.close()
    await tick()
    expect(left.notices).toEqual([])
  })
})

describe('every payment that ends unpaid before a route was confirmed looks alike', () => {
  async function trace (w: ReturnType<typeof setup>, finish: () => void): Promise<unknown[]> {
    const started = await w.begin()
    const seen: unknown[] = [await status(w, started.id)]
    await tick()
    seen.push(await status(w, started.id))
    finish()
    await tick()
    seen.push(await status(w, started.id))
    seen.push(await status(w, started.id))
    return seen
  }

  it('is the same answer and the same sequence of statuses for a cancelled sheet, a sheet that found no route and a private window', async () => {
    const cancelled = setup()
    const sequence = await trace(cancelled, () => { cancelled.close() })
    expect(sequence).toEqual([{ status: 'asking' }, { status: 'asking' }, { status: 'denied' }, { status: 'denied' }])

    // The sheet found nothing that could pay and says so to the person: it closes unpaid like a Cancel.
    const noRoute = setup({ noSheet: true })
    expect(await trace(noRoute, () => { noRoute.close() })).toEqual(sequence)
    expect(noRoute.notices).toEqual([NO_SHEET_WORDS])

    const quiet = setup({ privateSession: true })
    expect(await trace(quiet, () => { quiet.close() })).toEqual(sequence)
    expect(quiet.notices).toEqual([PRIVATE_WORDS])
    expect(quiet.sheet.show).not.toHaveBeenCalled()
  })

  it('is the same when the sheet throws, and a thrown sheet frees the tab', async () => {
    const w = setup()
    w.sheet.show.mockRejectedValueOnce(new Error('the sheet broke'))
    const sequence = await trace(w, () => {})
    expect(sequence.slice(-2)).toEqual([{ status: 'denied' }, { status: 'denied' }])
    w.input.fresh = true
    await expect(w.begin()).resolves.toBeDefined()
  })
})

describe('a route the person confirmed', () => {
  async function confirmed (completion: Promise<PaymentEnd>) {
    const w = setup()
    const started = await w.begin()
    await tick()
    w.close(0, { kind: 'confirmed', completion })
    await tick()
    return { w, id: started.id }
  }

  it('reads paying once the sheet is closed, then paid with the receipt, which stays readable', async () => {
    const end = deferred<PaymentEnd>()
    const { w, id } = await confirmed(end.promise)
    await expect(status(w, id)).resolves.toEqual({ status: 'paying' })
    end.resolve({ kind: 'paid', receipt: RECEIPT })
    await tick()
    await expect(status(w, id)).resolves.toEqual({ status: 'paid', receipt: RECEIPT })
    await expect(status(w, id)).resolves.toEqual({ status: 'paid', receipt: RECEIPT })
  })

  it('frees the tab at the close of the sheet, not at the end of the payment', async () => {
    const end = deferred<PaymentEnd>()
    const { w } = await confirmed(end.promise)
    w.input.fresh = true
    await expect(w.begin()).resolves.toBeDefined()
  })

  it('reads failed, with nothing else, when the payment does not complete or its completion throws', async () => {
    const failed = await confirmed(Promise.resolve({ kind: 'failed' }))
    await expect(status(failed.w, failed.id)).resolves.toEqual({ status: 'failed' })
    const broken = Promise.reject(new Error('swap refunded on the Boltz leg'))
    broken.catch(() => {})
    const thrown = await confirmed(broken)
    await expect(status(thrown.w, thrown.id)).resolves.toEqual({ status: 'failed' })
  })

  it.each([
    ['an entry that is not one of the request\'s', { accepted: 3, txid: '0x1' }],
    ['both a txid and a preimage', { accepted: 0, txid: '0x1', preimage: 'a'.repeat(64) }],
    ['a preimage that is not 64 lower-case hex digits', { accepted: 0, preimage: 'A'.repeat(64) }],
    ['no proof', { accepted: 0 }],
    ['a txid that is long', { accepted: 0, txid: '0x' + '1'.repeat(200) }]
  ])('reads failed, not paid, for a receipt with %s', async (_name, receipt) => {
    const { w, id } = await confirmed(Promise.resolve({ kind: 'paid', receipt: receipt as PaymentReceipt }))
    await expect(status(w, id)).resolves.toEqual({ status: 'failed' })
  })

  it('reads a Lightning receipt', async () => {
    const preimage = 'ab'.repeat(32)
    const { w, id } = await confirmed(Promise.resolve({ kind: 'paid', receipt: { accepted: 0, preimage } }))
    await expect(status(w, id)).resolves.toEqual({ status: 'paid', receipt: { accepted: 0, preimage } })
  })
})

describe('pay.status', () => {
  it('answers a stranger\'s id, an unknown id and a forgotten one the same way as a payment that ended unpaid', async () => {
    const w = setup()
    const started = await w.begin()
    await tick()
    w.close()
    await tick()
    const own = await status(w, started.id)
    expect(await status(w, started.id, 'https://other.example')).toEqual(own)
    expect(await status(w, 'pay_unknown')).toEqual(own)
    expect(own).toEqual({ status: 'denied' })
  })

  it('does not wait on an id it does not know, so a stranger learns nothing from the time it takes', async () => {
    const w = setup()
    const started = await w.begin()
    const answer = await w.requests.status({ origin: 'https://other.example', id: started.id, since: 'asking', abandoned: new AbortController().signal })
    expect(answer).toEqual({ status: 'denied' })
  })

  it('waits for a change from the status the page last read and answers it', async () => {
    const w = setup()
    const started = await w.begin()
    await tick()
    let answer: unknown
    const waiting = w.requests.status({ origin: SITE, id: started.id, since: 'asking', abandoned: new AbortController().signal }).then((value) => { answer = value })
    await tick()
    expect(answer).toBeUndefined()
    w.close()
    await waiting
    expect(answer).toEqual({ status: 'denied' })
  })

  it('answers a quiet poll with the status it started from, never an error, and ends the wait when the call is abandoned', async () => {
    vi.useFakeTimers()
    try {
      const w = setup()
      const started = await w.begin()
      const quiet = w.requests.status({ origin: SITE, id: started.id, since: 'asking', abandoned: new AbortController().signal })
      await vi.advanceTimersByTimeAsync(PAY_STATUS_POLL_MS)
      await expect(quiet).resolves.toEqual({ status: 'asking' })
      const gone = new AbortController()
      const abandoned = w.requests.status({ origin: SITE, id: started.id, since: 'asking', abandoned: gone.signal })
      gone.abort()
      await expect(abandoned).resolves.toEqual({ status: 'asking' })
    } finally {
      vi.useRealTimers()
    }
  })

  it('bounds the polls one origin has waiting', async () => {
    const w = setup()
    const started = await w.begin()
    const stop = new AbortController()
    const waiting = Array.from({ length: MAX_POLLS_PER_ORIGIN }, () => w.requests.status({ origin: SITE, id: started.id, since: 'asking', abandoned: stop.signal }))
    await tick()
    await expect(w.requests.status({ origin: SITE, id: started.id, since: 'asking', abandoned: stop.signal })).rejects.toMatchObject({ code: 'limit' })
    stop.abort()
    await Promise.all(waiting)
  })
})

describe('an offer main built itself passes the same gate', () => {
  function internal (w: ReturnType<typeof setup>, over: Partial<InternalBegin> = {}): InternalBegin {
    const read = readOffer({ amount: { value: '0.0001', unit: 'BTC' }, accepts: [{ code: 'BTC_0_1', to: 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4' }] }, 1_800_000_000_000)
    if (!read.ok) throw new Error(read.message)
    return { origin: SITE, sender: w.tab, offer: read.offer, ask: read.ask, grant: w.grant, abandoned: w.aborted.signal, ...over }
  }

  it('is refused for a sender that is no tab, a tab with no click, and a tab with a sheet already open, and asks the site\'s right first', async () => {
    const w = setup()
    await expect(w.requests.beginInternal(internal(w, { sender: {} }))).rejects.toMatchObject({ code: 'unavailable' })
    w.input.fresh = false
    await expect(w.requests.beginInternal(internal(w))).rejects.toMatchObject({ code: 'denied' })
    w.input.fresh = true
    const started = await w.requests.beginInternal(internal(w))
    expect(w.grant).toHaveBeenCalledTimes(1)
    await tick()
    w.input.fresh = true
    await expect(w.begin()).rejects.toMatchObject({ code: 'limit' })
    await expect(w.requests.beginInternal(internal(w))).rejects.toMatchObject({ code: 'limit' })
    w.close()
    await tick()
    await expect(status(w, started.id)).resolves.toEqual({ status: 'denied' })
  })

  it('is refused for a page that is not secure, as a page\'s own request is', async () => {
    const w = setup()
    await expect(w.requests.beginInternal(internal(w, { origin: 'http://shop.example' }))).rejects.toMatchObject({ code: 'unavailable' })
    expect(w.grant).not.toHaveBeenCalled()
    expect(w.input.spent).toBe(0)
  })

  it('shows the sheet, marked unprotected, for a page an unprotected mount served, as a page\'s own request does', async () => {
    const w = setup()
    w.trust.unprotected = true
    await expect(w.requests.beginInternal(internal(w))).resolves.toMatchObject({ id: 'pay_1' })
    await tick()
    expect(w.shown[0]).toMatchObject({ origin: SITE, unprotected: true })
  })

  it('marks the sheet for the page the call came from, though a checked page is shown by the time the question is answered', async () => {
    const w = setup()
    w.trust.unprotected = true
    w.grant.mockImplementationOnce(async () => { w.trust.unprotected = false; return w.granted })
    await expect(w.requests.beginInternal(internal(w))).resolves.toMatchObject({ id: 'pay_1' })
    await tick()
    expect(w.shown[0]).toMatchObject({ unprotected: true })
  })

  it('ends closed, with no sheet, when the tab commits another document while the question is open, as a page\'s own request does', async () => {
    const w = setup()
    w.trust.unprotected = true
    w.grant.mockImplementationOnce(async () => { w.trust.unprotected = false; w.commits.commit(); return w.granted })
    await expect(w.requests.beginInternal(internal(w))).rejects.toMatchObject({ code: 'closed' })
    await tick()
    expect(w.sheet.show).not.toHaveBeenCalled()
  })

  it('is refused when the site\'s right is not held, with no sheet', async () => {
    const w = setup()
    w.grant.mockRejectedValueOnce(Object.assign(new Error('off'), { code: 'denied' }))
    await expect(w.requests.beginInternal(internal(w))).rejects.toMatchObject({ code: 'denied' })
    await tick()
    expect(w.sheet.show).not.toHaveBeenCalled()
    expect(w.input.given, 'the person answered a question on that click').toBe(0)
  })
})
