// The host's way to an installed name resolver: a call posted with an id, an answer matched to it by id, a deadline of the call's own that a late
// reply does not beat, and a cancel sent to main when the caller gives up.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createNamesAsker, NamesCallFailed } from '../names-asker.js'
import { MAX_NAMES_CALL_MS } from '../protocol.js'
import type { FromHost } from '../protocol.js'

const CALL = { provider: 'r1', name: 'site.fixturens', onBehalfOf: 'load of site.fixturens', deadlineMs: 5000 }

function asker (): { readonly posted: FromHost[], readonly asker: ReturnType<typeof createNamesAsker> } {
  const posted: FromHost[] = []
  return { posted, asker: createNamesAsker((message) => posted.push(message)) }
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('the host asking an installed name resolver', () => {
  it('posts a call under a fresh id and resolves with the value main answered', async () => {
    const { asker: a, posted } = asker()
    const first = a.ask(CALL)
    const second = a.ask({ ...CALL, name: 'other.fixturens', onBehalfOf: 'load of other.fixturens' })
    expect(posted).toEqual([
      { type: 'names-call', id: 1, name: 'site.fixturens', deadlineMs: 5000, onBehalfOf: 'load of site.fixturens', provider: 'r1' },
      { type: 'names-call', id: 2, name: 'other.fixturens', deadlineMs: 5000, onBehalfOf: 'load of other.fixturens', provider: 'r1' }
    ])
    a.reply({ type: 'names-reply', id: 2, ok: true, value: 'two' })
    a.reply({ type: 'names-reply', id: 1, ok: true, value: 'one' })
    await expect(first).resolves.toBe('one')
    await expect(second).resolves.toBe('two')
  })

  it('rejects with the code main gave, and with unavailable for a code it does not know', async () => {
    const { asker: a } = asker()
    const denied = a.ask(CALL)
    const odd = a.ask(CALL)
    a.reply({ type: 'names-reply', id: 1, ok: false, code: 'denied' })
    a.reply({ type: 'names-reply', id: 2, ok: false, code: 'weird' as never })
    await expect(denied).rejects.toMatchObject({ code: 'denied' })
    await expect(odd).rejects.toMatchObject({ code: 'unavailable' })
    await expect(denied).rejects.toBeInstanceOf(NamesCallFailed)
  })

  it('drops a reply for a call that is not open, and a second reply for one that was answered', async () => {
    const { asker: a } = asker()
    const open = a.ask(CALL)
    a.reply({ type: 'names-reply', id: 99, ok: true, value: 'stray' })
    a.reply({ type: 'names-reply', id: 1, ok: true, value: 'first' })
    a.reply({ type: 'names-reply', id: 1, ok: true, value: 'again' })
    await expect(open).resolves.toBe('first')
  })

  it('never lets a deadline past the longest stand, nor one below a millisecond', async () => {
    const { asker: a, posted } = asker()
    const long = a.ask({ ...CALL, deadlineMs: 10 * MAX_NAMES_CALL_MS })
    const short = a.ask({ ...CALL, deadlineMs: 0 })
    expect(posted.map((message) => message.type === 'names-call' ? message.deadlineMs : undefined)).toEqual([MAX_NAMES_CALL_MS, 1])
    a.reply({ type: 'names-reply', id: 1, ok: true, value: null })
    a.reply({ type: 'names-reply', id: 2, ok: true, value: null })
    await Promise.all([long, short])
  })

  it('gives up a call main never answers, telling main to stop, after the deadline and a grace', async () => {
    const { asker: a, posted } = asker()
    const lost = a.ask({ ...CALL, deadlineMs: 1000 })
    const seen = expect(lost).rejects.toMatchObject({ code: 'timeout' })
    await vi.advanceTimersByTimeAsync(2999)
    expect(posted).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(2)
    await seen
    expect(posted[1]).toEqual({ type: 'names-cancel', id: 1 })
  })

  it('counts a reply that comes after the deadline as a timeout, even within the grace', async () => {
    const { asker: a } = asker()
    const late = a.ask({ ...CALL, deadlineMs: 1000 })
    const seen = expect(late).rejects.toMatchObject({ code: 'timeout' })
    await vi.advanceTimersByTimeAsync(1500)
    a.reply({ type: 'names-reply', id: 1, ok: true, value: { ownerDefault: null, records: [] } })
    await seen
  })

  it('stops, telling main, when the caller gives up, and posts nothing for a caller that already had', async () => {
    const { asker: a, posted } = asker()
    const controller = new AbortController()
    const open = a.ask(CALL, controller.signal)
    const seen = expect(open).rejects.toThrow('gone')
    controller.abort(new Error('gone'))
    await seen
    expect(posted).toEqual([expect.objectContaining({ type: 'names-call', id: 1 }), { type: 'names-cancel', id: 1 }])
    const before = posted.length
    await expect(a.ask(CALL, controller.signal)).rejects.toThrow('gone')
    expect(posted).toHaveLength(before)
    a.reply({ type: 'names-reply', id: 1, ok: true, value: 'late' })
  })
})
