import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NodeCallFailed, createNodeAsker } from '../node-asker.js'
import type { FromHost } from '../protocol.js'
import { MAX_CODE_CALL_MS } from '../protocol.js'

type CodeCall = Extract<FromHost, { type: 'code-call' }>

function setup () {
  const posted: FromHost[] = []
  const asker = createNodeAsker((message) => { posted.push(message) })
  const calls = (): CodeCall[] => posted.filter((message): message is CodeCall => message.type === 'code-call')
  return { asker, posted, calls }
}

const ask = { fn: 'getBlock', args: ['latest'], provider: 'n1', onBehalfOf: 'load of bisq.eth', deadlineMs: 5_000 }

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('the host\'s asker of an Ethereum node main reaches', () => {
  it('posts the call for the read-only code with its own id, and resolves with the value main answers', async () => {
    const { asker, calls } = setup()
    const pending = asker.ask(ask)
    expect(calls()).toEqual([{ type: 'code-call', id: 1, code: 'ETH_NET_0_1_READONLY', fn: 'getBlock', args: ['latest'], deadlineMs: 5_000, onBehalfOf: 'load of bisq.eth', provider: 'n1' }])
    asker.reply({ type: 'code-reply', id: 1, ok: true, value: { number: 7 } })
    await expect(pending).resolves.toEqual({ number: 7 })
  })

  it('numbers every call, and pairs each reply with its call alone', async () => {
    const { asker, calls } = setup()
    const first = asker.ask(ask)
    const second = asker.ask(ask)
    expect(calls().map((call) => call.id)).toEqual([1, 2])
    asker.reply({ type: 'code-reply', id: 2, ok: true, value: 'two' })
    asker.reply({ type: 'code-reply', id: 1, ok: true, value: 'one' })
    await expect(first).resolves.toBe('one')
    await expect(second).resolves.toBe('two')
  })

  it('rejects with the code main refused with', async () => {
    const { asker } = setup()
    const pending = asker.ask(ask)
    pending.catch(() => {})
    asker.reply({ type: 'code-reply', id: 1, ok: false, code: 'denied' })
    await expect(pending).rejects.toMatchObject({ name: 'Error', code: 'denied' })
    await expect(pending).rejects.toBeInstanceOf(NodeCallFailed)
  })

  it('drops a reply for a call that is not open, and one that comes twice', async () => {
    const { asker } = setup()
    asker.reply({ type: 'code-reply', id: 99, ok: true, value: 1 })
    const pending = asker.ask(ask)
    asker.reply({ type: 'code-reply', id: 1, ok: true, value: 'first' })
    asker.reply({ type: 'code-reply', id: 1, ok: true, value: 'second' })
    await expect(pending).resolves.toBe('first')
  })

  it('tells main to stop the call and rejects with the reason when the caller gives up', async () => {
    const { asker, posted } = setup()
    const stopped = new AbortController()
    const pending = asker.ask(ask, stopped.signal)
    pending.catch(() => {})
    stopped.abort(new Error('the load ended'))
    await expect(pending).rejects.toThrow('the load ended')
    expect(posted.at(-1)).toEqual({ type: 'code-cancel', id: 1 })
  })

  it('asks nothing for a caller that has already given up', async () => {
    const { asker, posted } = setup()
    const stopped = new AbortController()
    stopped.abort(new Error('gone'))
    await expect(asker.ask(ask, stopped.signal)).rejects.toThrow('gone')
    expect(posted).toEqual([])
  })

  it('counts a reply that never comes as the node not answering in time, a little after the deadline it named, and tells main to stop', async () => {
    const { asker, posted } = setup()
    const pending = asker.ask(ask)
    pending.catch(() => {})
    await vi.advanceTimersByTimeAsync(5_000)
    expect(posted.at(-1)?.type).toBe('code-call')
    await vi.advanceTimersByTimeAsync(2_001)
    await expect(pending).rejects.toMatchObject({ code: 'timeout' })
    expect(posted.at(-1)).toEqual({ type: 'code-cancel', id: 1 })
  })

  it('names a deadline main accepts: a whole number of milliseconds, at least 1 and no more than a call may take', () => {
    const { asker, calls } = setup()
    asker.ask({ ...ask, deadlineMs: 0.2 }).catch(() => {})
    asker.ask({ ...ask, deadlineMs: -5 }).catch(() => {})
    asker.ask({ ...ask, deadlineMs: 1_234.9 }).catch(() => {})
    asker.ask({ ...ask, deadlineMs: 10 * MAX_CODE_CALL_MS }).catch(() => {})
    expect(calls().map((call) => call.deadlineMs)).toEqual([1, 1, 1_234, MAX_CODE_CALL_MS])
  })
})
