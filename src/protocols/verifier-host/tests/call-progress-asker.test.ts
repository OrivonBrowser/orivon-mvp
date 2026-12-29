// The lines main relays of what an installed integration is doing reach the step of the call they are about, and only while that call is open.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createGatherAsker } from '../gather-asker.js'
import type { GatherAsk } from '../gather-asker.js'
import { createRowAsker } from '../integration-resolver.js'
import { createNodeAsker } from '../node-asker.js'
import type { NodeCall } from '../node-asker.js'
import type { FromHost, NameResolverEntry } from '../protocol.js'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

type Lines = Array<[string, number | undefined]>
const reportInto = (lines: Lines) => (detail: string, fraction?: number): void => { lines.push([detail, fraction]) }

const nodeCall: NodeCall = { code: 'NAMES_0_1', fn: 'resolve', args: ['bisq.fixturens'], provider: 'r1', onBehalfOf: 'load of bisq.fixturens', deadlineMs: 5_000 }
const gatherAsk: GatherAsk = { row: 'https://s.example#arw', call: { fn: 'mount', recordType: 'arw', value: 'A'.repeat(43), partition: 'k' }, onBehalfOf: 'load of bisq.eth', partition: 'k', deadlineMs: 5_000 }

describe('the host\'s asker of a provider main reaches', () => {
  function setup () {
    const posted: FromHost[] = []
    const asker = createNodeAsker((message) => { posted.push(message) })
    return { asker, calls: () => posted.filter((message) => message.type === 'code-call') }
  }

  it('asks main for the lines of a call only when it has a step to show them on', () => {
    const { asker, calls } = setup()
    void asker.ask(nodeCall).catch(() => {})
    void asker.ask({ ...nodeCall, report: reportInto([]) }).catch(() => {})
    expect(calls().map((call) => 'progress' in call ? call.progress : undefined)).toEqual([undefined, true])
  })

  it('hands a line to the report of the call it is about, with its fraction, and to no other', async () => {
    const { asker } = setup()
    const first: Lines = []
    const second: Lines = []
    const one = asker.ask({ ...nodeCall, report: reportInto(first) })
    const two = asker.ask({ ...nodeCall, report: reportInto(second) })
    asker.progress({ type: 'call-progress', kind: 'code', id: 2, detail: 'asking the registry', fraction: 0.25 })
    asker.progress({ type: 'call-progress', kind: 'code', id: 1, detail: 'reading the record' })
    expect(second).toEqual([['asking the registry', 0.25]])
    expect(first).toEqual([['reading the record', undefined]])
    asker.reply({ type: 'code-reply', id: 1, ok: true, value: [] })
    asker.reply({ type: 'code-reply', id: 2, ok: true, value: [] })
    await Promise.all([one, two])
  })

  it('drops a line for a call that was answered, one that was given up, one it never made, and a call with no report', async () => {
    const { asker } = setup()
    const lines: Lines = []
    const answered = asker.ask({ ...nodeCall, report: reportInto(lines) })
    asker.reply({ type: 'code-reply', id: 1, ok: true, value: [] })
    await answered
    asker.progress({ type: 'call-progress', kind: 'code', id: 1, detail: 'too late' })
    const stop = new AbortController()
    const left = asker.ask({ ...nodeCall, report: reportInto(lines) }, stop.signal)
    left.catch(() => {})
    stop.abort()
    asker.progress({ type: 'call-progress', kind: 'code', id: 2, detail: 'after the host left' })
    asker.progress({ type: 'call-progress', kind: 'code', id: 99, detail: 'a call nobody made' })
    const silent = asker.ask(nodeCall)
    silent.catch(() => {})
    expect(() => { asker.progress({ type: 'call-progress', kind: 'code', id: 3, detail: 'nobody listens' }) }).not.toThrow()
    expect(lines).toEqual([])
  })

  it('is not hurt by a report that throws: the call still ends', async () => {
    const { asker } = setup()
    const pending = asker.ask({ ...nodeCall, report: () => { throw new Error('the step broke') } })
    expect(() => { asker.progress({ type: 'call-progress', kind: 'code', id: 1, detail: 'one' }) }).not.toThrow()
    asker.reply({ type: 'code-reply', id: 1, ok: true, value: [] })
    await expect(pending).resolves.toEqual([])
  })

  it('does not take a line meant for the other asker: a gather line never reaches a code call', () => {
    const { asker } = setup()
    const lines: Lines = []
    void asker.ask({ ...nodeCall, report: reportInto(lines) }).catch(() => {})
    asker.progress({ type: 'call-progress', kind: 'gather', id: 1, detail: 'a source\'s line' })
    expect(lines).toEqual([])
  })
})

describe('the host\'s asker of a source that runs as a page', () => {
  function setup () {
    const posted: FromHost[] = []
    const asker = createGatherAsker((message) => { posted.push(message) })
    return { asker, calls: () => posted.filter((message) => message.type === 'gather-call') }
  }

  it('asks main for the lines of a call only when it has a step to show them on', () => {
    const { asker, calls } = setup()
    void asker.ask(gatherAsk).catch(() => {})
    void asker.ask({ ...gatherAsk, report: reportInto([]) }).catch(() => {})
    expect(calls().map((call) => 'progress' in call ? call.progress : undefined)).toEqual([undefined, true])
  })

  it('hands a line to the report of the call it is about, and drops one for a call that ended', async () => {
    const { asker } = setup()
    const lines: Lines = []
    const pending = asker.ask({ ...gatherAsk, report: reportInto(lines) })
    asker.progress({ type: 'call-progress', kind: 'gather', id: 1, detail: '3 of 5 chunks', fraction: 0.6 })
    asker.reply({ type: 'gather-reply', id: 1, ok: true, value: { mountId: 'm' } })
    await pending
    asker.progress({ type: 'call-progress', kind: 'gather', id: 1, detail: 'too late' })
    asker.progress({ type: 'call-progress', kind: 'code', id: 1, detail: 'a resolver\'s line' })
    expect(lines).toEqual([['3 of 5 chunks', 0.6]])
  })

  it('drops the lines of a call that timed out', async () => {
    const { asker } = setup()
    const lines: Lines = []
    const pending = asker.ask({ ...gatherAsk, report: reportInto(lines), deadlineMs: 1_000 })
    pending.catch(() => {})
    await vi.advanceTimersByTimeAsync(3_100)
    asker.progress({ type: 'call-progress', kind: 'gather', id: 1, detail: 'after the timeout' })
    expect(lines).toEqual([])
  })
})

describe('the row of an installed name resolver', () => {
  const entry: NameResolverEntry = { namespace: '.fixturens', handle: 'r1', name: 'Fixture names', reaches: false }

  it('hands the report of its step to the call it makes to the installed resolver', async () => {
    const asked: Array<NodeCall> = []
    const ask = createRowAsker({ asker: { ask: async (call: NodeCall) => { asked.push(call); return { records: [] } } }, tunnel: undefined, allowLoopback: false, budgetMs: () => 45_000, log: () => {} })(entry)
    const report = reportInto([])
    const signal = new AbortController().signal
    await ask('bisq.fixturens', signal, report, undefined)
    await ask('bisq.fixturens', signal, undefined, undefined)
    expect(asked[0]?.report).toBe(report)
    expect(asked[1]).not.toHaveProperty('report')
  })
})
