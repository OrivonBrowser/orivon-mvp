// The host's way to the active row of a scheme: a call is a message with an id, main's reply settles it, and a call nobody answers or that the caller gives up is cancelled.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createProtocolAsker, ProtocolCallFailed } from '../protocol-asker.js'
import type { ProtocolAsk } from '../protocol-asker.js'
import type { FromHost } from '../protocol.js'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

const ask: ProtocolAsk = { row: 'p0123456789ab', scheme: 'fixproto', call: { fn: 'canonical', name: 'Hello' }, onBehalfOf: 'load of fixproto://hello', partition: 'k', deadlineMs: 5_000 }

function setup () {
  const posted: FromHost[] = []
  const asker = createProtocolAsker((message) => { posted.push(message) })
  return { asker, posted }
}

describe('the host\'s asker of the active row of a scheme', () => {
  it('posts a call with an id of its own, the row, the scheme, whom it serves, the space and the deadline', () => {
    const { asker, posted } = setup()
    void asker.ask(ask).catch(() => {})
    void asker.ask({ ...ask, call: { fn: 'read', name: 'hello', mountId: 'm1', path: '/a', query: 'x=1', offset: 0, length: 10 } }).catch(() => {})
    expect(posted).toEqual([
      { type: 'protocol-call', id: 1, row: 'p0123456789ab', scheme: 'fixproto', onBehalfOf: 'load of fixproto://hello', partition: 'k', deadlineMs: 5_000, call: { fn: 'canonical', name: 'Hello' } },
      { type: 'protocol-call', id: 2, row: 'p0123456789ab', scheme: 'fixproto', onBehalfOf: 'load of fixproto://hello', partition: 'k', deadlineMs: 5_000, call: { fn: 'read', name: 'hello', mountId: 'm1', path: '/a', query: 'x=1', offset: 0, length: 10 } }
    ])
  })

  it('hands the scope of the load with the call when it has one, and nothing of one when it has none', () => {
    const { asker, posted } = setup()
    void asker.ask({ ...ask, scope: 'abcDEF_-123abcDEF_-123' }).catch(() => {})
    void asker.ask(ask).catch(() => {})
    expect(posted[0]).toMatchObject({ id: 1, scope: 'abcDEF_-123abcDEF_-123' })
    expect(posted[1]).not.toHaveProperty('scope')
  })

  it('hands the tunnel of the load with the call when it has one, and nothing of one when it has none', () => {
    const { asker, posted } = setup()
    void asker.ask({ ...ask, route: 'nym' }).catch(() => {})
    void asker.ask(ask).catch(() => {})
    expect(posted[0]).toMatchObject({ id: 1, route: 'nym' })
    expect(posted[1]).not.toHaveProperty('route')
  })

  it('resolves with the value main answered, and rejects with the code main gave', async () => {
    const { asker } = setup()
    const first = asker.ask(ask)
    const second = asker.ask(ask)
    asker.reply({ type: 'protocol-reply', id: 2, ok: false, code: 'denied' })
    asker.reply({ type: 'protocol-reply', id: 1, ok: true, value: { name: 'hello', refusal: null } })
    await expect(first).resolves.toEqual({ name: 'hello', refusal: null })
    await expect(second).rejects.toMatchObject({ name: 'ProtocolCallFailed', code: 'denied' })
  })

  it('drops an answer for a call that is not open', async () => {
    const { asker } = setup()
    const open = asker.ask(ask)
    asker.reply({ type: 'protocol-reply', id: 7, ok: true, value: 1 })
    asker.reply({ type: 'protocol-reply', id: 1, ok: true, value: 'first' })
    asker.reply({ type: 'protocol-reply', id: 1, ok: true, value: 'second' })
    await expect(open).resolves.toBe('first')
  })

  it('cancels a call whose answer does not come within its deadline and a grace, and says it timed out', async () => {
    const { asker, posted } = setup()
    const waiting = asker.ask(ask)
    waiting.catch(() => {})
    await vi.advanceTimersByTimeAsync(5_000 + 2_000 + 1)
    await expect(waiting).rejects.toMatchObject({ code: 'timeout' })
    expect(posted.at(-1)).toEqual({ type: 'protocol-cancel', id: 1 })
  })

  it('never waits longer than the most a call may', async () => {
    const { asker, posted } = setup()
    void asker.ask({ ...ask, deadlineMs: 10 * 60_000 }).catch(() => {})
    expect(posted[0]).toMatchObject({ deadlineMs: 60_000 })
  })

  it('cancels a call its caller gives up, with the caller\'s reason, and throws at once for a signal already aborted', async () => {
    const { asker, posted } = setup()
    const stop = new AbortController()
    const left = asker.ask(ask, stop.signal)
    left.catch(() => {})
    stop.abort(new Error('the client went away'))
    await expect(left).rejects.toThrow('the client went away')
    expect(posted.at(-1)).toEqual({ type: 'protocol-cancel', id: 1 })
    const gone = new AbortController()
    gone.abort(new Error('already'))
    await expect(asker.ask(ask, gone.signal)).rejects.toThrow('already')
    expect(posted.filter((message) => message.type === 'protocol-call')).toHaveLength(1)
  })

  it('asks main for the lines of a call only when it has a step to show them on, and hands a line to that call alone', async () => {
    const { asker, posted } = setup()
    const lines: Array<[string, number | undefined]> = []
    const quiet = asker.ask(ask)
    const watched = asker.ask({ ...ask, report: (detail, fraction) => { lines.push([detail, fraction]) } })
    expect(posted.map((message) => 'progress' in message ? message.progress : undefined)).toEqual([undefined, true])
    asker.progress({ type: 'call-progress', kind: 'protocol', id: 2, detail: 'reading block 5', fraction: 0.5 })
    asker.progress({ type: 'call-progress', kind: 'protocol', id: 1, detail: 'nobody watches this' })
    asker.progress({ type: 'call-progress', kind: 'gather', id: 2, detail: 'a source\'s line, not a row\'s' })
    asker.progress({ type: 'call-progress', kind: 'protocol', id: 99, detail: 'a call nobody made' })
    expect(lines).toEqual([['reading block 5', 0.5]])
    asker.reply({ type: 'protocol-reply', id: 1, ok: true, value: null })
    asker.reply({ type: 'protocol-reply', id: 2, ok: true, value: null })
    await Promise.all([quiet, watched])
    asker.progress({ type: 'call-progress', kind: 'protocol', id: 2, detail: 'too late' })
    expect(lines).toHaveLength(1)
  })

  it('reads a failure code it does not know as unavailable', async () => {
    const { asker } = setup()
    const waiting = asker.ask(ask)
    asker.reply({ type: 'protocol-reply', id: 1, ok: false, code: 'exploded' as never })
    await expect(waiting).rejects.toBeInstanceOf(ProtocolCallFailed)
    await expect(waiting).rejects.toMatchObject({ code: 'unavailable' })
  })
})
