import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PROGRESS_LINES_PER_SECOND } from '../../../integrations/progress-line.js'
import { MAX_STEP_DETAIL } from '../../../protocols/resolution/progress.js'
import type { InboundCall } from '../channel.js'
import { NET, callsOf, rig } from './channel-fakes.js'
import type { Rig } from './channel-fakes.js'

beforeEach(() => { vi.useFakeTimers({ now: 1_000_000 }) })
afterEach(() => { vi.useRealTimers() })

const settle = async (ms = 0): Promise<void> => { await vi.advanceTimersByTimeAsync(ms) }

type Line = readonly [detail: string, fraction: number | undefined]

/** A call the document is asked to answer, with the sink the load it serves listens on; the sink's lines are collected. */
async function watched (r: Rig, overrides: Partial<Pick<InboundCall, 'progress' | 'serves'>> = {}): Promise<{ id: number, lines: Line[], settled: Promise<unknown> }> {
  const lines: Line[] = []
  const before = callsOf(r.sent).length
  const settled = r.channel.call({
    code: NET, fn: 'getBlockHeight', args: [], depth: 1, deadlineAt: Date.now() + 10_000, signal: new AbortController().signal,
    serves: { caller: 'https://bisq.eth', depth: 1, deadlineAt: Date.now() + 10_000 },
    progress: (detail, fraction) => { lines.push([detail, fraction]) },
    ...overrides
  })
  settled.catch(() => {})
  await settle()
  expect(callsOf(r.sent).length).toBe(before + 1)
  return { id: callsOf(r.sent).at(-1)?.id ?? 0, lines, settled }
}

describe('the lines of a call the browser asked to hear', () => {
  it('sends the document the same call whether or not anyone listens, so the document cannot tell', async () => {
    const r = rig()
    const heard = await watched(r)
    const unheard = r.channel.call({ code: NET, fn: 'getBlockHeight', args: [], depth: 1, deadlineAt: Date.now() + 10_000, signal: new AbortController().signal, serves: { caller: 'https://bisq.eth', depth: 1, deadlineAt: Date.now() + 10_000 } })
    unheard.catch(() => {})
    await settle()
    const [first, second] = callsOf(r.sent)
    expect(first).not.toHaveProperty('progress')
    expect(second).not.toHaveProperty('progress')
    expect(Object.keys(first ?? {}).sort()).toEqual(Object.keys(second ?? {}).sort())
    r.channel.receive({ type: 'reply', id: heard.id, ok: true, value: 1 })
  })

  it('drops a line for a call nobody listens to, quietly: the document says the same for every call', async () => {
    const r = rig()
    const unheard = r.channel.call({ code: NET, fn: 'getBlockHeight', args: [], depth: 1, deadlineAt: Date.now() + 10_000, signal: new AbortController().signal, serves: { caller: 'https://bisq.eth', depth: 1, deadlineAt: Date.now() + 10_000 } })
    unheard.catch(() => {})
    await settle()
    const id = callsOf(r.sent).at(-1)?.id ?? 0
    r.channel.receive({ type: 'progress', id, detail: 'nobody is looking' })
    expect(r.strikes).toEqual([])
    r.channel.receive({ type: 'reply', id, ok: true, value: 1 })
  })

  it('hands the line of the call it is about, with its fraction, to that call\'s sink and no other', async () => {
    const r = rig()
    const first = await watched(r)
    const second = await watched(r)
    r.channel.receive({ type: 'progress', id: second.id, detail: '3 of 5 chunks', fraction: 0.6 })
    r.channel.receive({ type: 'progress', id: first.id, detail: 'asking a peer' })
    expect(second.lines).toEqual([['3 of 5 chunks', 0.6]])
    expect(first.lines).toEqual([['asking a peer', undefined]])
    expect(r.strikes).toEqual([])
  })

  it('drops a line for a call that ended, quietly: an honest page can be late', async () => {
    const r = rig()
    const call = await watched(r)
    r.channel.receive({ type: 'reply', id: call.id, ok: true, value: 1 })
    await call.settled
    r.channel.receive({ type: 'progress', id: call.id, detail: 'too late' })
    expect(call.lines).toEqual([])
    expect(r.strikes).toEqual([])
  })

  it('refuses a line for a call it never asked the document to answer, and strikes the integration for it', async () => {
    const r = rig()
    const call = await watched(r)
    r.channel.receive({ type: 'progress', id: call.id + 7, detail: 'for a call nobody made' })
    expect(call.lines).toEqual([])
    expect(r.strikes).toHaveLength(1)
  })

  it('refuses a line of two thousand characters, a fraction that is not a number from 0 to 1, and a line with a field that is not its own, and relays none of them', async () => {
    const r = rig()
    const call = await watched(r)
    for (const bad of [
      { detail: 'x'.repeat(2_000) },
      { detail: 'x'.repeat(MAX_STEP_DETAIL + 1) },
      { detail: 'fine', fraction: NaN },
      { detail: 'fine', fraction: Infinity },
      { detail: 'fine', fraction: 1.5 },
      { detail: 'fine', serving: 1 }
    ]) r.channel.receive({ type: 'progress', id: call.id, ...bad })
    expect(call.lines).toEqual([])
    expect(r.strikes).toHaveLength(6)
  })

  it('drops the line of a call nobody listens to without a word', async () => {
    const r = rig()
    const unheard = r.channel.call({ code: NET, fn: 'getBlockHeight', args: [], depth: 1, deadlineAt: Date.now() + 10_000, signal: new AbortController().signal, serves: { caller: 'https://bisq.eth', depth: 1, deadlineAt: Date.now() + 10_000 } })
    unheard.catch(() => {})
    await settle()
    r.channel.receive({ type: 'progress', id: callsOf(r.sent)[0]?.id ?? 0, detail: 'nobody asked' })
    expect(r.strikes).toEqual([])
  })

  it('takes no more lines for one call in a second than the bridge sends, with room for the edge of a window', async () => {
    const r = rig()
    const call = await watched(r)
    for (let n = 0; n < 100; n++) r.channel.receive({ type: 'progress', id: call.id, detail: `line ${String(n)}` })
    expect(call.lines.length).toBe(2 * PROGRESS_LINES_PER_SECOND)
    await settle(1_000)
    r.channel.receive({ type: 'progress', id: call.id, detail: 'a second later' })
    expect(call.lines.at(-1)?.[0]).toBe('a second later')
    expect(r.strikes).toEqual([])
  })

  it('is not hurt by a sink that throws: the next line is relayed and the call still ends', async () => {
    const r = rig()
    let told = 0
    const call = await watched(r, { progress: () => { told++; throw new Error('the sink broke') } })
    r.channel.receive({ type: 'progress', id: call.id, detail: 'one' })
    r.channel.receive({ type: 'progress', id: call.id, detail: 'two' })
    expect(told).toBe(2)
    r.channel.receive({ type: 'reply', id: call.id, ok: true, value: 5 })
    await expect(call.settled).resolves.toBe(5)
  })

  it('gives a call the integration makes inside this one the chain\'s step under the provider\'s own name, and tells the document nothing of it', async () => {
    const r = rig({ eth: true })
    r.answerWith(() => 1)
    const said: string[] = []
    const sink = (detail: string): void => { said.push(detail) }
    const call = await watched(r, { progress: sink, serves: { caller: 'https://bisq.eth', depth: 1, deadlineAt: Date.now() + 10_000, lines: sink } })
    r.channel.receive({ type: 'call-code', id: 90, code: 'ETH_NET_0_1', fn: 'chainId', args: [], serving: call.id })
    await settle()
    const nested = r.seen.at(-1)
    expect(nested).toBeDefined()
    const parties = nested === undefined ? undefined : r.router.partiesOf(nested.context)
    parties?.progress?.('is syncing', 0.5)
    expect(said).toEqual(['double: is syncing'])
    // What the outer call says of itself still goes to the step as it is said, and the nested provider's words never pass through the outer call's document.
    r.channel.receive({ type: 'progress', id: call.id, detail: 'reading the record', fraction: 0.1 })
    expect(said).toEqual(['double: is syncing', 'reading the record'])
    expect(JSON.stringify(r.sent)).not.toContain('is syncing')
    expect(r.strikes).toEqual([])
  })

  it('gives a call the integration makes inside a call that serves no step none', async () => {
    const r = rig({ eth: true })
    r.answerWith(() => 1)
    const call = await watched(r)
    r.channel.receive({ type: 'call-code', id: 90, code: 'ETH_NET_0_1', fn: 'chainId', args: [], serving: call.id })
    await settle()
    const nested = r.seen.at(-1)
    expect(nested).toBeDefined()
    expect(nested === undefined ? undefined : r.router.partiesOf(nested.context)).not.toHaveProperty('progress')
    expect(call.lines).toEqual([])
  })
})
