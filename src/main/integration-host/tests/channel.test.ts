import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { USE_LIMITS } from '../../../contracts/index.js'
import { isDeclined, isLimited } from '../../../integrations/condition-report.js'
import { HOP_MARGIN_MS } from '../../../standards/call-context.js'
import type { InboundCall } from '../channel.js'
import { MAX_IN_FLIGHT, PROVIDE_WAIT_MS, REQUEST_BUCKET } from '../channel.js'
import { OTHER_LANE_WINDOW, PAGE_LANE_ROOM } from '../channel-lane.js'
import { ETH, NET, NODE, OTHER_SITE, SITE, answersOf, callsOf, rig } from './channel-fakes.js'
import type { Rig } from './channel-fakes.js'
import { reportedWords } from '../channel-words.js'

beforeEach(() => { vi.useFakeTimers({ now: 1_000_000 }) })
afterEach(() => { vi.useRealTimers() })

const settle = async (ms = 0): Promise<void> => { await vi.advanceTimersByTimeAsync(ms) }

function inbound (overrides: Partial<Omit<InboundCall, 'serves'>> & { serves?: Partial<InboundCall['serves']> } = {}): InboundCall {
  const deadlineAt = overrides.deadlineAt ?? Date.now() + 10_000
  const { serves, ...rest } = overrides
  const base = { code: NET, fn: 'getBlockHeight', args: [], depth: 1, deadlineAt, signal: new AbortController().signal, ...rest }
  return { ...base, serves: { caller: SITE, depth: base.depth, deadlineAt: base.deadlineAt, ...serves } }
}

/** Asks the document for a call and waits until it was sent; returns the call's id. */
async function ask (r: Rig, overrides: Parameters<typeof inbound>[0] = {}): Promise<{ id: number, settled: Promise<unknown> }> {
  const before = callsOf(r.sent).length
  const settled = r.channel.call(inbound(overrides))
  settled.catch(() => {})
  await settle()
  const sent = callsOf(r.sent)
  expect(sent.length).toBe(before + 1)
  return { id: sent[sent.length - 1]?.id ?? 0, settled }
}

/** Asks the document for a call and does not wait for it to be sent: a call held in main has not been. */
function offer (r: Rig, overrides: Parameters<typeof inbound>[0] = {}): Promise<unknown> {
  const settled = r.channel.call(inbound(overrides))
  settled.catch(() => {})
  return settled
}

describe('a call to the integration', () => {
  it('sends the code it provided, the function, the arguments, the depth and the deadline, and resolves what it replies', async () => {
    const r = rig()
    const deadlineAt = Date.now() + 10_000
    const { id, settled } = await ask(r, { depth: 2, deadlineAt, args: [] })
    expect(callsOf(r.sent)[0]).toEqual({ type: 'call', id, code: NET, fn: 'getBlockHeight', args: [], depth: 2, deadlineAt })
    r.channel.receive({ type: 'reply', id, ok: true, value: 812 })
    await expect(settled).resolves.toBe(812)
  })

  it('carries no caller, origin, declaration or party: a message to the document names only what the call itself carries', async () => {
    const r = rig()
    await ask(r, { serves: { caller: SITE, onBehalfOf: 'the load of bisq.eth' } })
    expect(Object.keys(callsOf(r.sent)[0] ?? {}).sort()).toEqual(['args', 'code', 'deadlineAt', 'depth', 'fn', 'id', 'type'])
    expect(JSON.stringify(r.sent)).not.toContain(SITE)
    expect(JSON.stringify(r.sent)).not.toContain('bisq')
  })

  it('carries the code the integration reported, so a conformance check beneath the adapter can read it', async () => {
    const r = rig()
    const { id, settled } = await ask(r)
    r.channel.receive({ type: 'reply', id, ok: false, code: 'invalid' })
    await expect(settled).rejects.toMatchObject({ code: 'invalid' })
    const next = await ask(r)
    r.channel.receive({ type: 'reply', id: next.id, ok: false, code: 'nonsense' })
    await expect(next.settled).rejects.toMatchObject({ code: 'unavailable' })
  })

  it('marks the failure of a function that declined the call on purpose, which a plain invalid is not, and logs nothing but the line for a failed call', async () => {
    const r = rig()
    const declinedCall = await ask(r)
    r.channel.receive({ type: 'reply', id: declinedCall.id, ok: false, code: 'invalid', refused: true, detail: 'the explorer said no' })
    const declined = await declinedCall.settled.catch((error: unknown) => error)
    expect(declined).toMatchObject({ code: 'invalid' })
    expect(isDeclined(declined)).toBe(true)
    const plainCall = await ask(r)
    r.channel.receive({ type: 'reply', id: plainCall.id, ok: false, code: 'invalid' })
    expect(isDeclined(await plainCall.settled.catch((error: unknown) => error))).toBe(false)
    expect(r.strikes).toEqual([])
    expect(r.logged.join('\n')).not.toContain('explorer')
  })

  it('keeps the words the document gave beside the error of an unavailable failure, a declined call and a limit, and of no other failure', async () => {
    const r = rig()
    const failures: Array<[Record<string, unknown>, string | undefined]> = [
      [{ code: 'unavailable', words: 'the explorer is down' }, 'the explorer is down'],
      [{ code: 'invalid', refused: true, words: 'the explorer said no' }, 'the explorer said no'],
      [{ code: 'limit', limited: true, words: 'this site keeps as much as it may' }, 'this site keeps as much as it may'],
      [{ code: 'invalid', words: 'plain invalid' }, undefined],
      [{ code: 'limit', words: 'a nested limit' }, undefined],
      [{ code: 'denied', words: 'you may not' }, undefined],
      [{ code: 'unavailable' }, undefined]
    ]
    for (const [failure, words] of failures) {
      const { id, settled } = await ask(r)
      r.channel.receive({ type: 'reply', id, ok: false, ...failure })
      const error = await settled.catch((caught: unknown) => caught)
      expect(reportedWords(error), JSON.stringify(failure)).toBe(words)
    }
    const limited = await ask(r)
    r.channel.receive({ type: 'reply', id: limited.id, ok: false, code: 'limit', limited: true, words: 'full' })
    expect(isLimited(await limited.settled.catch((caught: unknown) => caught))).toBe(true)
    expect(r.strikes).toEqual([])
  })

  it('times out at the deadline, tells the document to stop, and drops its late reply', async () => {
    const r = rig()
    const { id, settled } = await ask(r, { deadlineAt: Date.now() + 5_000 })
    await settle(5_000)
    await expect(settled).rejects.toMatchObject({ code: 'timeout' })
    expect(r.sent.at(-1)).toEqual({ type: 'cancel', id })
    r.channel.receive({ type: 'reply', id, ok: true, value: 1 })
    expect(r.strikes).toEqual([])
  })

  it('is closed and cancelled when the asker leaves', async () => {
    const r = rig()
    const controller = new AbortController()
    const { id, settled } = await ask(r, { signal: controller.signal })
    controller.abort()
    await expect(settled).rejects.toMatchObject({ code: 'closed' })
    expect(r.sent.at(-1)).toEqual({ type: 'cancel', id })
  })

  it('refuses a call whose asker has left already, and sends nothing', async () => {
    const r = rig()
    const controller = new AbortController()
    controller.abort()
    await expect(r.channel.call(inbound({ signal: controller.signal }))).rejects.toMatchObject({ code: 'closed' })
    expect(callsOf(r.sent)).toEqual([])
  })

  it('refuses a reply that is not plain data within the size a result may have, as unavailable with a strike', async () => {
    const r = rig()
    const { id, settled } = await ask(r)
    r.channel.receive({ type: 'reply', id, ok: true, value: new Uint8Array(USE_LIMITS.resultBytes + 1) })
    await expect(settled).rejects.toMatchObject({ code: 'unavailable' })
    expect(r.strikes).toHaveLength(1)
    const next = await ask(r)
    r.channel.receive({ type: 'reply', id: next.id, ok: true, value: { fn () {} } })
    await expect(next.settled).rejects.toMatchObject({ code: 'unavailable' })
    expect(r.strikes).toHaveLength(2)
  })

  it('hears that the background instance of a component ended, with the failure it ended in or with none', () => {
    const r = rig()
    r.channel.receive({ type: 'background-ended', failure: 'timeout' })
    r.channel.receive({ type: 'background-ended' })
    expect(r.backgroundEnds).toEqual(['timeout', undefined])
    expect(r.strikes).toEqual([])
  })

  it('passes on what the document says of how the integration stands, with the words or without them, as no strike', () => {
    const r = rig()
    r.channel.receive({ type: 'condition', id: 'vaults', words: 'the operators disagree' })
    r.channel.receive({ type: 'condition', id: 'vaults' })
    r.channel.receive({ type: 'condition', id: 'Bad Id', words: '' })
    expect(r.conditions).toEqual([{ id: 'vaults', words: 'the operators disagree' }, { id: 'vaults', words: undefined }, { id: 'Bad Id', words: '' }])
    expect(r.strikes).toEqual([])
  })

  it('passes on a standing report as one, and a report with no mark as it was', () => {
    const r = rig()
    r.channel.receive({ type: 'condition', id: 'client', words: 'it could not start', standing: true })
    r.channel.receive({ type: 'condition', id: 'client' })
    expect(r.conditions).toEqual([{ id: 'client', words: 'it could not start', standing: true }, { id: 'client', words: undefined }])
    expect(r.strikes).toEqual([])
  })

  it('refuses a condition that is not the shape a host sends, as a strike, and passes nothing on', () => {
    const r = rig()
    r.channel.receive({ type: 'condition', id: 7 })
    r.channel.receive({ type: 'condition', id: 'x', words: 'two\nlines' })
    expect(r.conditions).toEqual([])
    expect(r.strikes).toHaveLength(2)
  })

  it('drops a flood of conditions past the requests a document may make, and writes one line in the log for it', () => {
    const r = rig()
    for (let message = 0; message < REQUEST_BUCKET.capacity + 50; message++) r.channel.receive({ type: 'condition', id: 'vaults', words: 'down' })
    expect(r.conditions.length).toBeLessThan(REQUEST_BUCKET.capacity + 50)
    expect(r.conditions.length).toBeGreaterThanOrEqual(REQUEST_BUCKET.capacity)
    expect(r.logged.filter((line) => line.includes('condition') && line.includes('dropped'))).not.toEqual([])
    expect(r.strikes).toEqual([])
  })

  it('passes on the functions a document says its implementation lacks for a declared code, and ignores the same for a code it did not declare', () => {
    const r = rig({ provide: false })
    r.channel.receive({ type: 'lacks', code: NET, missing: ['getOutspend'] })
    r.channel.receive({ type: 'lacks', code: ETH, missing: ['call'] })
    expect(r.lacks).toEqual([{ code: NET, missing: ['getOutspend'] }])
    expect(r.strikes).toEqual([])
  })

  it('hears what the document lacks of a code once for each start of the host, so a page that alternates two lists cannot make a report line for every message', () => {
    const r = rig({ provide: false, declared: { provides: [NET, ETH], uses: [] } })
    for (let message = 0; message < 6; message++) r.channel.receive({ type: 'lacks', code: NET, missing: message % 2 === 0 ? ['getOutspend'] : ['getRaw'] })
    expect(r.lacks).toEqual([{ code: NET, missing: ['getOutspend'] }])
    r.channel.receive({ type: 'lacks', code: ETH, missing: ['call'] })
    r.channel.receive({ type: 'lacks', code: ETH, missing: ['getProof'] })
    expect(r.lacks).toEqual([{ code: NET, missing: ['getOutspend'] }, { code: ETH, missing: ['call'] }])
    expect(r.strikes).toEqual([])
  })

  it('refuses a code whose lack it was told of, though the document lists it as provided, and ignores a note for a code it already provided', () => {
    const r = rig({ provide: false })
    r.channel.receive({ type: 'lacks', code: NET, missing: ['getOutspend'] })
    r.channel.receive({ type: 'ready', provides: [NET] })
    expect(r.lacks).toEqual([{ code: NET, missing: ['getOutspend'] }])
    expect(r.channel.provided()).toEqual([])
    const whole = rig()
    whole.channel.receive({ type: 'lacks', code: NET, missing: ['getBlockHeight'] })
    expect(whole.lacks).toEqual([{ code: NET, missing: [] }])
    expect(whole.channel.provided()).toEqual([NET])
  })

  it('tells the note of a code to be taken back each time a document provides it, so one an earlier host left does not outlive it', () => {
    const r = rig()
    expect(r.lacks).toEqual([{ code: NET, missing: [] }])
  })

  it('strikes an end of the background instance it cannot read, and does not count it as an ending', () => {
    const r = rig()
    r.channel.receive({ type: 'background-ended', failure: 'nonsense' })
    expect(r.backgroundEnds).toEqual([])
    expect(r.strikes).toHaveLength(1)
  })

  it('strikes a reply to a call it was never sent, and a message it cannot read, and ignores a duplicate reply', async () => {
    const r = rig()
    const { id, settled } = await ask(r)
    r.channel.receive({ type: 'reply', id, ok: true, value: 1 })
    await settled
    r.channel.receive({ type: 'reply', id, ok: true, value: 2 })
    expect(r.strikes).toEqual([])
    r.channel.receive({ type: 'reply', id: id + 50, ok: true, value: 1 })
    expect(r.strikes).toHaveLength(1)
    r.channel.receive({ type: 'nope' })
    r.channel.receive('text')
    expect(r.strikes).toHaveLength(3)
  })

  it('answers unavailable for a code the document has not provided, after waiting only while the host is young', async () => {
    const r = rig({ provide: false, provideWaitMs: 1_000 })
    const waiting = r.channel.call(inbound())
    waiting.catch(() => {})
    await settle(500)
    r.channel.receive({ type: 'ready', provides: [NET] })
    await settle()
    expect(callsOf(r.sent)).toHaveLength(1)
    const late = rig({ provide: false, provideWaitMs: 1_000 })
    const refused = late.channel.call(inbound())
    refused.catch(() => {})
    await settle(1_000)
    await expect(refused).rejects.toMatchObject({ code: 'unavailable' })
    await settle(5_000)
    const after = late.channel.call(inbound())
    await expect(after).rejects.toMatchObject({ code: 'unavailable' })
    expect(callsOf(late.sent)).toEqual([])
    expect(PROVIDE_WAIT_MS).toBeGreaterThan(0)
  })

  it('starts the provide window when the port is connected, so a slow open does not refuse the first call', async () => {
    let connect: () => void = () => {}
    const r = rig({ provide: false, provideWaitMs: 1_000, connected: new Promise<void>((resolve) => { connect = resolve }) })
    const first = r.channel.call(inbound({ deadlineAt: Date.now() + 60_000 }))
    first.catch(() => {})
    await settle(5_000)
    connect()
    await settle(50)
    r.channel.receive({ type: 'ready', provides: [NET] })
    await settle()
    expect(callsOf(r.sent)).toHaveLength(1)
  })

  it('narrows what it provides to the declaration: a code the declaration does not name is never called, and is struck', async () => {
    const r = rig({ provide: false })
    r.channel.receive({ type: 'ready', provides: [NET, 'ETH_NET_0_1'] })
    expect(r.channel.provided()).toEqual([NET])
    expect(r.strikes).toHaveLength(1)
    const none = rig({ provide: false, declared: { provides: [], uses: [] }, provideWaitMs: 0 })
    none.channel.receive({ type: 'ready', provides: [NET] })
    expect(none.channel.provided()).toEqual([])
    await expect(none.channel.call(inbound())).rejects.toMatchObject({ code: 'unavailable' })
  })

  it('keeps at most 24 calls that serve anything but a page the person opened in flight, those waiting in main included, and ends every one when the host exits', async () => {
    const r = rig()
    const calls = []
    for (let index = 0; index < MAX_IN_FLIGHT - PAGE_LANE_ROOM; index++) calls.push(offer(r))
    await settle()
    expect(callsOf(r.sent)).toHaveLength(OTHER_LANE_WINDOW)
    await expect(r.channel.call(inbound())).rejects.toMatchObject({ code: 'limit' })
    r.channel.close()
    for (const call of calls) await expect(call).rejects.toMatchObject({ code: 'unavailable', message: expect.stringContaining('the host is gone') })
    await expect(r.channel.call(inbound())).rejects.toMatchObject({ code: 'unavailable' })
  })

  it('keeps the other eight of its 32 places for the calls that serve a page the person opened, and no more than 32 in all', async () => {
    const r = rig()
    for (let index = 0; index < MAX_IN_FLIGHT - PAGE_LANE_ROOM; index++) offer(r)
    await settle()
    await expect(r.channel.call(inbound())).rejects.toMatchObject({ code: 'limit' })
    for (let index = 0; index < PAGE_LANE_ROOM; index++) await ask(r, { lane: 'page' })
    await expect(r.channel.call(inbound({ lane: 'page' }))).rejects.toMatchObject({ code: 'limit' })
    await expect(r.channel.call(inbound())).rejects.toMatchObject({ code: 'limit' })
    expect(callsOf(r.sent)).toHaveLength(OTHER_LANE_WINDOW + PAGE_LANE_ROOM)
  })

  it('gives a place back when a call that took one of the kept places ends', async () => {
    const r = rig()
    for (let index = 0; index < MAX_IN_FLIGHT - PAGE_LANE_ROOM; index++) offer(r)
    await settle()
    const pages = []
    for (let index = 0; index < PAGE_LANE_ROOM; index++) pages.push(await ask(r, { lane: 'page' }))
    r.channel.receive({ type: 'reply', id: pages[0]?.id ?? 0, ok: true, value: 1 })
    await settle()
    await ask(r, { lane: 'page' })
    expect(callsOf(r.sent)).toHaveLength(OTHER_LANE_WINDOW + PAGE_LANE_ROOM + 1)
  })

  it('sends the document the same message for a call that serves a page the person opened as for any other: nothing tells it which is which', async () => {
    const r = rig()
    const deadlineAt = Date.now() + 10_000
    const other = await ask(r, { deadlineAt })
    const page = await ask(r, { deadlineAt, lane: 'page', serves: { lane: 'page', onBehalfOf: 'load of site.fixturens' } })
    const [first, second] = callsOf(r.sent)
    expect(Object.keys(first ?? {}).sort()).toEqual(['args', 'code', 'deadlineAt', 'depth', 'fn', 'id', 'type'])
    expect(Object.keys(second ?? {}).sort()).toEqual(['args', 'code', 'deadlineAt', 'depth', 'fn', 'id', 'type'])
    expect({ ...second, id: 0 }).toEqual({ ...first, id: 0 })
    expect(JSON.stringify(r.sent)).not.toMatch(/lane|page|fixturens/)
    r.channel.receive({ type: 'reply', id: other.id, ok: true, value: 1 })
    r.channel.receive({ type: 'reply', id: page.id, ok: true, value: 1 })
  })
})

describe('the calls the integration is handed at once', () => {
  const fill = async (r: Rig): Promise<Array<{ id: number, settled: Promise<unknown> }>> => {
    const posted = []
    for (let index = 0; index < OTHER_LANE_WINDOW; index++) posted.push(await ask(r))
    return posted
  }

  it('posts a page the person opened at once when eight other calls are posted and unanswered, and holds the ninth other call in main', async () => {
    const r = rig()
    await fill(r)
    const ninth = offer(r, { args: ['ninth'] })
    await settle()
    expect(callsOf(r.sent)).toHaveLength(OTHER_LANE_WINDOW)
    expect(callsOf(r.sent).some((call) => call.args[0] === 'ninth')).toBe(false)
    const page = await ask(r, { lane: 'page', args: ['page'] })
    expect(callsOf(r.sent)).toHaveLength(OTHER_LANE_WINDOW + 1)
    expect(callsOf(r.sent).at(-1)?.args).toEqual(['page'])
    r.channel.receive({ type: 'reply', id: page.id, ok: true, value: 1 })
    await settle()
    expect(callsOf(r.sent)).toHaveLength(OTHER_LANE_WINDOW + 1)
    r.channel.close()
    await expect(ninth).rejects.toMatchObject({ code: 'unavailable' })
  })

  it('posts the oldest waiting call when an answer comes, and one only', async () => {
    const r = rig()
    const posted = await fill(r)
    for (const name of ['first', 'second', 'third']) offer(r, { args: [name] })
    await settle()
    expect(callsOf(r.sent)).toHaveLength(OTHER_LANE_WINDOW)
    r.channel.receive({ type: 'reply', id: posted[3]?.id ?? 0, ok: true, value: 1 })
    await settle()
    expect(callsOf(r.sent)).toHaveLength(OTHER_LANE_WINDOW + 1)
    expect(callsOf(r.sent).at(-1)?.args).toEqual(['first'])
    r.channel.receive({ type: 'reply', id: posted[0]?.id ?? 0, ok: false, code: 'invalid' })
    await settle()
    expect(callsOf(r.sent).at(-1)?.args).toEqual(['second'])
    expect(callsOf(r.sent)).toHaveLength(OTHER_LANE_WINDOW + 2)
  })

  it('posts the next waiting call when a call it posted times out or its asker leaves', async () => {
    const r = rig()
    const leaving = new AbortController()
    await ask(r, { signal: leaving.signal })
    for (let index = 1; index < OTHER_LANE_WINDOW - 1; index++) await ask(r)
    const timing = await ask(r, { deadlineAt: Date.now() + 2_000 })
    offer(r, { args: ['one'] })
    offer(r, { args: ['two'] })
    await settle()
    leaving.abort()
    await settle()
    expect(callsOf(r.sent).at(-1)?.args).toEqual(['one'])
    await settle(2_000)
    await expect(timing.settled).rejects.toMatchObject({ code: 'timeout' })
    expect(callsOf(r.sent).at(-1)?.args).toEqual(['two'])
  })

  it('drops a waiting call whose deadline passes, answers it timeout and never posts it', async () => {
    const r = rig()
    await fill(r)
    const waiting = offer(r, { args: ['late'], deadlineAt: Date.now() + 3_000 })
    await settle(3_000)
    await expect(waiting).rejects.toMatchObject({ code: 'timeout' })
    expect(callsOf(r.sent)).toHaveLength(OTHER_LANE_WINDOW)
    expect(r.sent.filter((message) => message.type === 'cancel')).toEqual([])
    for (const call of callsOf(r.sent)) r.channel.receive({ type: 'reply', id: call.id, ok: true, value: 1 })
    await settle()
    expect(callsOf(r.sent)).toHaveLength(OTHER_LANE_WINDOW)
  })

  it('drops a waiting call whose asker leaves, answers it closed and never posts it', async () => {
    const r = rig()
    const posted = await fill(r)
    const asker = new AbortController()
    const waiting = offer(r, { args: ['gone'], signal: asker.signal })
    const after = offer(r, { args: ['after'] })
    await settle()
    asker.abort()
    await expect(waiting).rejects.toMatchObject({ code: 'closed' })
    expect(r.sent.filter((message) => message.type === 'cancel')).toEqual([])
    r.channel.receive({ type: 'reply', id: posted[0]?.id ?? 0, ok: true, value: 1 })
    await settle()
    expect(callsOf(r.sent).some((call) => call.args[0] === 'gone')).toBe(false)
    expect(callsOf(r.sent).at(-1)?.args).toEqual(['after'])
    r.channel.close()
    await expect(after).rejects.toMatchObject({ code: 'unavailable' })
  })

  it('refuses a call whose asker left before it was offered, without letting it wait', async () => {
    const r = rig()
    await fill(r)
    const asker = new AbortController()
    asker.abort()
    await expect(r.channel.call(inbound({ signal: asker.signal }))).rejects.toMatchObject({ code: 'closed' })
    expect(callsOf(r.sent)).toHaveLength(OTHER_LANE_WINDOW)
  })

  it('counts the calls waiting in main among the 24 an other call may have in flight, and refuses past them as limit', async () => {
    const r = rig()
    await fill(r)
    const waiting = []
    for (let index = OTHER_LANE_WINDOW; index < MAX_IN_FLIGHT - PAGE_LANE_ROOM; index++) waiting.push(offer(r))
    await settle()
    await expect(r.channel.call(inbound())).rejects.toMatchObject({ code: 'limit' })
    await ask(r, { lane: 'page' })
    expect(callsOf(r.sent)).toHaveLength(OTHER_LANE_WINDOW + 1)
    r.channel.close()
    for (const call of waiting) await expect(call).rejects.toMatchObject({ code: 'unavailable' })
  })

  it('does not hold a page the person opened behind the calls waiting for a place, and gives its own place back when it ends', async () => {
    const r = rig()
    await fill(r)
    for (let index = 0; index < 10; index++) offer(r)
    await settle()
    const pages = []
    for (let index = 0; index < PAGE_LANE_ROOM; index++) pages.push(await ask(r, { lane: 'page' }))
    for (const page of pages) r.channel.receive({ type: 'reply', id: page.id, ok: true, value: 1 })
    await settle()
    expect(callsOf(r.sent)).toHaveLength(OTHER_LANE_WINDOW + PAGE_LANE_ROOM)
  })

  it('gives its place to the next waiting call when the document cannot be sent a call', async () => {
    const r = rig({ send: (message) => { if (message.type === 'call' && message.args[0] === 'unsendable') throw new Error('port closed'); r.sent.push(message) } })
    const posted = await fill(r)
    const unsendable = offer(r, { args: ['unsendable'] })
    offer(r, { args: ['next'] })
    await settle()
    r.channel.receive({ type: 'reply', id: posted[0]?.id ?? 0, ok: true, value: 1 })
    await settle()
    await expect(unsendable).rejects.toMatchObject({ code: 'unavailable' })
    expect(r.strikes).toHaveLength(1)
    expect(callsOf(r.sent).at(-1)?.args).toEqual(['next'])
  })

  it('posts only the keys a call always had, whether the call waited or not', async () => {
    const r = rig()
    const posted = await fill(r)
    offer(r, { args: ['queued'] })
    await settle()
    r.channel.receive({ type: 'reply', id: posted[0]?.id ?? 0, ok: true, value: 1 })
    await settle()
    for (const call of callsOf(r.sent)) expect(Object.keys(call).sort()).toEqual(['args', 'code', 'deadlineAt', 'depth', 'fn', 'id', 'type'])
    expect(JSON.stringify(r.sent)).not.toMatch(/lane|page|wait|window/)
  })
})

async function request (r: Rig, message: Record<string, unknown>): Promise<void> {
  r.channel.receive({ type: 'call-code', id: 1, code: NET, fn: 'getBlockHeight', args: [], ...message })
  await settle()
}

describe('a request the integration makes while it answers', () => {
  it('is a call inside the one it serves: its caller is the integration, it serves whom the chain serves, one level deeper, with less time', async () => {
    const r = rig()
    const deadlineAt = Date.now() + 10_000
    const { id } = await ask(r, { depth: 1, deadlineAt })
    await request(r, { serving: id })
    expect(r.seen).toHaveLength(1)
    expect(r.seen[0]?.context.depth).toBe(2)
    expect(r.seen[0]?.context.deadlineAt).toBe(deadlineAt - HOP_MARGIN_MS)
    expect(r.seen[0]?.parties).toEqual({ caller: NODE, root: SITE, onBehalfOf: SITE })
    expect(answersOf(r.sent)).toEqual([{ type: 'answer', id: 1, ok: true, value: 7 }])
  })

  it('carries the tab and the tunnel of the chain into every call it makes inside it, with the root of the chain as the party: what a provider it reads through needs to check the same website', async () => {
    const r = rig()
    const root = await ask(r, { serves: { caller: SITE, sender: 7, tunnel: 'nym' } })
    await request(r, { serving: root.id })
    expect(r.seen[0]?.parties).toEqual({ caller: NODE, root: SITE, onBehalfOf: SITE, sender: 7, tunnel: 'nym' })
    const walk = await ask(r, { serves: { caller: 'internal:verifier', onBehalfOf: 'load of bisq.eth', tunnel: 'socks5' } })
    await request(r, { id: 2, serving: walk.id })
    expect(r.seen[1]?.parties).toEqual({ caller: NODE, root: 'internal:verifier', onBehalfOf: 'load of bisq.eth', tunnel: 'socks5' })
    const direct = await ask(r, { serves: { caller: SITE } })
    await request(r, { id: 3, serving: direct.id })
    expect(r.seen[2]?.parties).toEqual({ caller: NODE, root: SITE, onBehalfOf: SITE })
  })

  it('puts the route of an instance on every call it makes: on its own behalf or inside a call it serves, the tunnel is the instance\'s, and a chain\'s own tunnel is kept', async () => {
    const own = rig()
    await request(own, {})
    expect(own.seen[0]?.parties).toEqual({ caller: NODE })
    const r = rig({ route: 'socks5' })
    await request(r, {})
    expect(r.seen[0]?.parties).toEqual({ caller: NODE, tunnel: 'socks5' })
    const site = await ask(r, { serves: { caller: SITE, sender: 7 } })
    await request(r, { id: 2, serving: site.id })
    expect(r.seen[1]?.parties).toEqual({ caller: NODE, root: SITE, onBehalfOf: SITE, sender: 7, tunnel: 'socks5' })
    const walk = await ask(r, { serves: { caller: 'internal:verifier', onBehalfOf: 'load of bisq.eth', tunnel: 'nym' } })
    await request(r, { id: 3, serving: walk.id })
    expect(r.seen[2]?.parties).toEqual({ caller: NODE, root: 'internal:verifier', onBehalfOf: 'load of bisq.eth', tunnel: 'nym' })
  })

  it('puts the route of the nodes setting on a call a network node makes on its own behalf, read at each call, and leaves an instance\'s own route and a call inside a chain as they are', async () => {
    let setting: 'nym' | 'socks5' | undefined = 'nym'
    const node = rig({ nodeRoute: () => setting })
    await request(node, {})
    expect(node.seen[0]?.parties, 'the setting puts the node on nym').toEqual({ caller: NODE, tunnel: 'nym' })
    setting = 'socks5'
    await request(node, { id: 2 })
    expect(node.seen[1]?.parties, 'the setting is read at each call').toEqual({ caller: NODE, tunnel: 'socks5' })
    setting = undefined
    await request(node, { id: 3 })
    expect(node.seen[2]?.parties, 'a node the setting leaves direct asks on no tunnel').toEqual({ caller: NODE })
    setting = 'nym'
    const site = await ask(node, { serves: { caller: SITE } })
    await request(node, { id: 4, serving: site.id })
    expect(node.seen[3]?.parties, 'a call inside a chain serves the chain, which carries no tunnel here').toEqual({ caller: NODE, root: SITE, onBehalfOf: SITE })
    const instance = rig({ route: 'socks5', nodeRoute: () => 'nym' })
    await request(instance, {})
    expect(instance.seen[0]?.parties, 'an instance asks on the route it runs on').toEqual({ caller: NODE, tunnel: 'socks5' })
    const other = rig()
    await request(other, {})
    expect(other.seen[0]?.parties, 'a host that is no node has no setting for nodes').toEqual({ caller: NODE })
  })

  it('keeps the root of the chain at every depth, and refuses the fifth level as limit without reaching the router', async () => {
    const r = rig()
    const root = await ask(r, { depth: 3, serves: { caller: SITE, onBehalfOf: SITE, depth: 3 } })
    await request(r, { id: 1, serving: root.id })
    expect(r.seen.at(-1)?.context.depth).toBe(4)
    expect(r.seen.at(-1)?.parties?.onBehalfOf).toBe(SITE)
    const deepest = await ask(r, { depth: 4, serves: { caller: NODE, onBehalfOf: SITE, depth: 4 } })
    const reached = r.seen.length
    await request(r, { id: 2, serving: deepest.id })
    expect(answersOf(r.sent).at(-1)).toEqual({ type: 'answer', id: 2, ok: false, code: 'limit' })
    expect(r.seen).toHaveLength(reached)
  })

  it('refuses a request with no time left as timeout', async () => {
    const r = rig()
    const { id } = await ask(r, { deadlineAt: Date.now() + HOP_MARGIN_MS })
    await request(r, { serving: id })
    expect(answersOf(r.sent).at(-1)).toMatchObject({ ok: false, code: 'timeout' })
    expect(r.seen).toHaveLength(0)
  })

  it('never outlasts the function\'s own deadline, whatever the parent has left', async () => {
    const r = rig()
    const { id } = await ask(r, { deadlineAt: Date.now() + 600_000 })
    await request(r, { serving: id })
    expect(r.seen[0]?.context.deadlineAt).toBeLessThanOrEqual(Date.now() + 10_000)
  })

  it('is a call on its own behalf when it names no call it is serving: depth 1, a fresh deadline, no party', async () => {
    const r = rig()
    await request(r, {})
    expect(r.seen[0]?.context.depth).toBe(1)
    expect(r.seen[0]?.parties).toEqual({ caller: NODE })
  })

  it('is refused when it names a call it is not serving, and reaches no provider: a call that ended, one never sent, and one another host is serving', async () => {
    const r = rig({ route: 'socks5' })
    const ended = await ask(r)
    r.channel.receive({ type: 'reply', id: ended.id, ok: true, value: 1 })
    await ended.settled
    const other = rig()
    const theirs = await ask(other)
    for (const [index, serving] of [ended.id, 999, theirs.id].entries()) {
      await request(r, { id: 10 + index, serving })
      expect(answersOf(r.sent).at(-1), `serving ${String(serving)}`).toMatchObject({ id: 10 + index, ok: false, code: 'closed' })
    }
    expect(r.seen, 'a call that serves no live call is not made on the integration\'s own route').toEqual([])
  })

  it('strikes a request that names a call this host was never asked, as it strikes a reply to one, and not one that merely ended', async () => {
    const r = rig()
    const ended = await ask(r)
    r.channel.receive({ type: 'reply', id: ended.id, ok: true, value: 1 })
    await ended.settled
    await request(r, { id: 2, serving: ended.id })
    expect(r.strikes).toEqual([])
    await request(r, { id: 3, serving: 999 })
    expect(r.strikes).toHaveLength(1)
  })

  describe('on the integration\'s own behalf while a name resolver answers a call in a tunnel', () => {
    const IN_TUNNEL = { serves: { caller: 'internal:verifier', onBehalfOf: 'load of shop.sol', tunnel: 'nym' } } as const

    it('is refused, and reaches no provider, when the host is not an instance on that tunnel; the same request inside the call is made', async () => {
      const r = rig({ answersOnCallRoute: true })
      const walk = await ask(r, IN_TUNNEL)
      await request(r, { id: 5 })
      expect(answersOf(r.sent).at(-1)).toMatchObject({ id: 5, ok: false, code: 'closed' })
      expect(r.seen, 'nothing is made on the integration\'s own route while it answers a call in a tunnel').toEqual([])
      expect(r.logged.join('\n')).toContain('on its own behalf')
      await request(r, { id: 6, serving: walk.id })
      expect(r.seen).toHaveLength(1)
      expect(r.seen[0]?.parties).toMatchObject({ onBehalfOf: 'load of shop.sol', tunnel: 'nym' })
    })

    it('is made by an instance on that tunnel, and refused for an instance on another tunnel and for the own host, whatever route that leaves by: its own requests carry no tunnel', async () => {
      const own = rig({ answersOnCallRoute: true })
      await ask(own, IN_TUNNEL)
      await request(own, { id: 5 })
      expect(answersOf(own.sent).at(-1)).toMatchObject({ id: 5, ok: false, code: 'closed' })
      expect(own.seen).toEqual([])
      const instance = rig({ answersOnCallRoute: true, route: 'nym' })
      await ask(instance, IN_TUNNEL)
      await request(instance, { id: 5 })
      expect(instance.seen[0]?.parties).toMatchObject({ caller: NODE, tunnel: 'nym' })
      const other = rig({ answersOnCallRoute: true, route: 'socks5' })
      await ask(other, IN_TUNNEL)
      await request(other, { id: 5 })
      expect(answersOf(other.sent).at(-1)).toMatchObject({ id: 5, ok: false, code: 'closed' })
      expect(other.seen).toEqual([])
    })

    it('is made when no call in a tunnel is being answered, and by a host that answers no names', async () => {
      const r = rig({ answersOnCallRoute: true })
      const plain = await ask(r)
      await request(r, { id: 5 })
      expect(r.seen).toHaveLength(1)
      r.channel.receive({ type: 'reply', id: plain.id, ok: true, value: 1 })
      await plain.settled
      const walk = await ask(r, IN_TUNNEL)
      r.channel.receive({ type: 'reply', id: walk.id, ok: true, value: 1 })
      await walk.settled
      await request(r, { id: 6 })
      expect(r.seen).toHaveLength(2)
      const other = rig()
      await ask(other, IN_TUNNEL)
      await request(other, { id: 5 })
      expect(other.seen).toHaveLength(1)
    })
  })

  it('is made as the integration whatever the message says: it cannot name a caller, an origin, a declaration, a depth, a deadline or a party', async () => {
    const r = rig()
    for (const [index, field] of ['caller', 'origin', 'declarationId', 'depth', 'deadlineAt', 'onBehalfOf'].entries()) {
      await request(r, { id: 20 + index, [field]: field === 'depth' ? 1 : 'x' })
      expect(answersOf(r.sent).at(-1)).toEqual({ type: 'answer', id: 20 + index, ok: false, code: 'invalid' })
    }
    expect(r.seen).toHaveLength(0)
    expect(r.strikes).toHaveLength(6)
  })

  it('is denied for a code the declaration does not name in uses, and null for a declared code nobody granted', async () => {
    const r = rig({ declared: { provides: [NET], uses: [NET] } })
    await request(r, { code: 'ETH_NET_0_1' })
    expect(answersOf(r.sent).at(-1)).toMatchObject({ ok: false, code: 'denied' })
    r.channel.receive({ type: 'use', id: 2, codes: ['ETH_NET_0_1'] })
    expect(answersOf(r.sent).at(-1)).toMatchObject({ id: 2, ok: false, code: 'denied' })
    const none = rig({ granted: false })
    none.channel.receive({ type: 'use', id: 3, codes: [NET] })
    expect(answersOf(none.sent).at(-1)).toEqual({ type: 'answer', id: 3, ok: true, value: [null] })
    await request(none, {})
    expect(answersOf(none.sent).at(-1)).toMatchObject({ ok: false, code: 'denied' })
    expect(none.seen).toHaveLength(0)
  })

  it('answers a use with the handle of what was granted, and a narrower request with fewer functions', async () => {
    const r = rig()
    r.channel.receive({ type: 'use', id: 4, codes: [NET] })
    expect(answersOf(r.sent).at(-1)).toEqual({ type: 'answer', id: 4, ok: true, value: [{ code: NET, functions: ['getBlockHeight', 'getUTXOs'] }] })
    r.channel.receive({ type: 'use', id: 5, codes: [NET], groups: ['broadcast'] })
    expect(answersOf(r.sent).at(-1)).toEqual({ type: 'answer', id: 5, ok: true, value: [null] })
  })

  it('answers denied, and never reaches the router, for a code the person revoked or declined after install', async () => {
    const r = rig()
    r.ledger.revoke(NODE, NET, 'read')
    await request(r, {})
    expect(answersOf(r.sent).at(-1)).toMatchObject({ ok: false, code: 'denied' })
    expect(r.seen).toHaveLength(0)
    r.channel.receive({ type: 'use', id: 2, codes: [NET] })
    expect(answersOf(r.sent).at(-1)).toEqual({ type: 'answer', id: 2, ok: true, value: [null] })
  })

  it('answers denied when the grant is revoked while the call is out, and withdraws the call', async () => {
    const r = rig()
    let withdrawn = false
    r.answerWith((_fn, _args, context) => new Promise((_resolve, reject) => { context.signal.addEventListener('abort', () => { withdrawn = true; reject(new Error('stop')) }) }))
    await request(r, {})
    r.ledger.revoke(NODE, NET, 'read')
    await settle()
    expect(answersOf(r.sent).at(-1)).toMatchObject({ id: 1, ok: false, code: 'denied' })
    expect(withdrawn).toBe(true)
  })

  it('answers unavailable for an answer that breaks the shape the standard defines, and invalid for the argument shape', async () => {
    const r = rig()
    r.answerWith(() => 'not a height')
    await request(r, {})
    expect(answersOf(r.sent).at(-1)).toMatchObject({ ok: false })
    await request(r, { id: 2, fn: 'getUTXOs', args: ['not bytes'] })
    expect(answersOf(r.sent).at(-1)).toEqual({ type: 'answer', id: 2, ok: false, code: 'invalid' })
  })

  it('holds its in-flight slot until the call ends, and frees it when it does', async () => {
    const r = rig()
    const finishers: Array<() => void> = []
    r.answerWith(async () => await new Promise<number>((resolve) => { finishers.push(() => { resolve(7) }) }))
    for (let index = 1; index <= USE_LIMITS.inFlightPerCode; index++) await request(r, { id: index })
    await request(r, { id: 100 })
    expect(answersOf(r.sent).at(-1)).toEqual({ type: 'answer', id: 100, ok: false, code: 'limit' })
    for (const finish of finishers.splice(0)) finish()
    await settle()
    expect(answersOf(r.sent).filter((a) => a.ok)).toHaveLength(USE_LIMITS.inFlightPerCode)
    await request(r, { id: 101 })
    for (const finish of finishers.splice(0)) finish()
    await settle()
    expect(answersOf(r.sent).at(-1)).toEqual({ type: 'answer', id: 101, ok: true, value: 7 })
  })

  it('keeps one site\'s requests from taking the slots another site\'s need', async () => {
    const r = rig()
    r.answerWith(async () => await new Promise<number>(() => {}))
    const a = await ask(r, { serves: { caller: SITE } })
    const b = await ask(r, { serves: { caller: OTHER_SITE } })
    for (let index = 1; index <= USE_LIMITS.inFlightPerCode; index++) await request(r, { id: index, serving: a.id })
    await request(r, { id: 50, serving: a.id })
    expect(answersOf(r.sent).at(-1)).toEqual({ type: 'answer', id: 50, ok: false, code: 'limit' })
    const before = r.seen.length
    await request(r, { id: 60, serving: b.id })
    expect(r.seen.length).toBe(before + 1)
    expect(r.seen.at(-1)?.parties).toEqual({ caller: NODE, root: OTHER_SITE, onBehalfOf: OTHER_SITE })
  })

  it('asks no off-chain lookup of ETH_NET_0_1.call, whatever the integration wrote: the option is set false, and a lookup answer is passed on as an answer', async () => {
    const r = rig({ eth: true })
    r.answerWith(() => ({ data: null, revert: null, offchainLookup: new Uint8Array([1]) }))
    const transaction = { to: '0xeeeeeeee14d718c2b47d9923deab1335e144eeee' }
    const options = [undefined, { ccipRead: true }, {}] as const
    for (const [index, given] of options.entries()) {
      await request(r, { id: 10 + index, code: ETH, fn: 'call', args: given === undefined ? [transaction] : [transaction, '0x10', given] })
    }
    expect(r.seen.map((seen) => seen.args)).toEqual([
      [transaction, 'latest', { ccipRead: false }],
      [transaction, '0x10', { ccipRead: false }],
      [transaction, '0x10', { ccipRead: false }]
    ])
    expect(answersOf(r.sent).map((answer) => answer.ok)).toEqual([true, true, true])
  })

  it('leaves the arguments of every other function, and of a call that is not shaped like one, as they are', async () => {
    const r = rig({ eth: true })
    r.answerWith(() => 7)
    await request(r, { id: 20, code: ETH, fn: 'getBalance', args: ['0x0000000000000000000000000000000000000001'] })
    await request(r, { id: 21, code: ETH, fn: 'call', args: [{ to: '0xeeeeeeee14d718c2b47d9923deab1335e144eeee' }, 'latest', 'not an object'] })
    expect(r.seen.map((seen) => seen.args[1])).toEqual([undefined])
    expect(answersOf(r.sent).at(-1)).toEqual({ type: 'answer', id: 21, ok: false, code: 'invalid' })
  })

  it('is withdrawn when the call it serves ends, and when the host exits', async () => {
    const r = rig()
    const seenSignals: AbortSignal[] = []
    r.answerWith(async (_fn, _args, context) => { seenSignals.push(context.signal); return await new Promise<number>(() => {}) })
    const parent = await ask(r)
    await request(r, { id: 1, serving: parent.id })
    await request(r, { id: 2 })
    expect(seenSignals.map((signal) => signal.aborted)).toEqual([false, false])
    r.channel.receive({ type: 'reply', id: parent.id, ok: true, value: 1 })
    await settle()
    expect(seenSignals.map((signal) => signal.aborted)).toEqual([true, false])
    r.channel.close()
    await settle()
    expect(seenSignals.map((signal) => signal.aborted)).toEqual([true, true])
  })

  it('meters its requests: a burst, then a steady rate, and an id still in flight is refused', async () => {
    const r = rig()
    r.answerWith(async () => await new Promise<number>(() => {}))
    for (let index = 0; index < MAX_IN_FLIGHT; index++) r.channel.receive({ type: 'use', id: 1000 + index, codes: [NET] })
    expect(answersOf(r.sent).filter((a) => a.ok)).toHaveLength(MAX_IN_FLIGHT)
    await request(r, { id: 5 })
    await request(r, { id: 5 })
    expect(answersOf(r.sent).at(-1)).toEqual({ type: 'answer', id: 5, ok: false, code: 'invalid' })
    expect(r.strikes).toHaveLength(1)
    expect(REQUEST_BUCKET.capacity).toBeGreaterThan(MAX_IN_FLIGHT)
  })
})
