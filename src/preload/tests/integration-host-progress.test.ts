import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PROGRESS_LINES_PER_SECOND } from '../../integrations/progress-line.js'
import { MAX_STEP_DETAIL } from '../../protocols/resolution/progress.js'
import { createHostRuntime } from '../integration-host-surface.js'
import type { ChannelEnd, HostRuntime } from '../integration-host-surface.js'

const CODE = 'ETH_NET_0_1_READONLY'

interface FakeEnd extends ChannelEnd { sent: unknown[], arrive: (data: unknown) => void }

function end (): FakeEnd {
  const port: FakeEnd = {
    sent: [], onmessage: null,
    start: () => {}, close: () => {},
    postMessage: (message) => { port.sent.push(message) },
    arrive: (data) => { port.onmessage?.({ data }) }
  }
  return port
}

beforeEach(() => { vi.useFakeTimers({ now: 1_000_000 }) })
afterEach(() => { vi.useRealTimers() })

const settle = async (ms = 0): Promise<void> => { await vi.advanceTimersByTimeAsync(ms) }

/** A runtime whose document provides the code with a function that stays open until released, on a port that is connected. */
function running () {
  const port = end()
  const runtime: HostRuntime = createHostRuntime({ [CODE]: ['chainId'] })
  const release = new Map<number, () => void>()
  const aborted: number[] = []
  runtime.bridge.provide(CODE, ['chainId'], async (id) => await new Promise((resolve) => { release.set(id, () => { resolve({ ok: true, value: 1 }) }) }), (id) => { aborted.push(id) }, async () => await Promise.resolve(null))
  runtime.accept(port)
  const call = async (id: number): Promise<void> => {
    port.arrive({ type: 'call', id, code: CODE, fn: 'chainId', args: [], depth: 1, deadlineAt: Date.now() + 60_000 })
    await settle()
  }
  const lines = (): Array<Record<string, unknown>> => port.sent.filter((message): message is Record<string, unknown> => (message as { type?: unknown }).type === 'progress') as Array<Record<string, unknown>>
  return { runtime, port, call, lines, release, aborted }
}

describe('the lines a call says of what it is doing, as the document sends them', () => {
  it('does the same work for every call in flight, so a call cannot tell from its own timing whether anyone is looking', async () => {
    const { runtime, port, call, lines } = running()
    await call(1)
    await call(2)
    for (let n = 0; n < 9; n++) {
      runtime.bridge.progress(1, `line ${String(n)}`, n / 10)
      runtime.bridge.progress(2, `line ${String(n)}`, n / 10)
      await settle(250)
    }
    const of = (id: number): unknown[] => lines().filter((line) => line['id'] === id).map(({ id: _, ...rest }) => rest)
    expect(of(1).length).toBeGreaterThan(PROGRESS_LINES_PER_SECOND)
    expect(of(1)).toEqual(of(2))
    // The call carries no field that says whether the browser wants its lines: one that does is not a call of this protocol.
    port.arrive({ type: 'call', id: 3, code: CODE, fn: 'chainId', args: [], depth: 1, deadlineAt: Date.now() + 60_000, progress: true })
    await settle()
    runtime.bridge.progress(3, 'asked')
    expect(lines().filter((line) => line['id'] === 3)).toEqual([])
  })

  it('keeps at most three combining marks after a character, so a stacked line cannot climb over what is above it', async () => {
    const { runtime, call, lines } = running()
    await call(5)
    runtime.bridge.progress(5, `e${'\u0301'.repeat(60)}`)
    expect(lines()).toEqual([{ type: 'progress', id: 5, detail: `e${'\u0301'.repeat(3)}` }])
  })

  it('sends a line of a running call, with its fraction', async () => {
    const { runtime, call, lines } = running()
    await call(5)
    runtime.bridge.progress(5, '3 of 5 chunks', 0.6)
    expect(lines()).toEqual([{ type: 'progress', id: 5, detail: '3 of 5 chunks', fraction: 0.6 }])
  })

  it('cuts a line of two thousand characters to a hundred, with an ellipsis, and removes control and direction characters', async () => {
    const { runtime, call, lines } = running()
    await call(5)
    runtime.bridge.progress(5, 'x'.repeat(2_000))
    await settle(1_000)
    runtime.bridge.progress(5, 'a‮b\u0000\nc')
    const sent = lines().map((line) => line['detail'] as string)
    expect(sent[0]).toHaveLength(MAX_STEP_DETAIL)
    expect(sent[0]?.endsWith('…')).toBe(true)
    expect(sent[1]).toBe('ab c')
  })

  it('keeps the line and leaves out a fraction that is not a finite number from 0 to 1', async () => {
    const { runtime, call, lines } = running()
    await call(5)
    for (const fraction of [NaN, Infinity, -1, 2, '0.5', null]) {
      runtime.bridge.progress(5, 'line', fraction)
      await settle(1_000)
    }
    expect(lines()).toHaveLength(6)
    for (const line of lines()) expect(line).toEqual({ type: 'progress', id: 5, detail: 'line' })
  })

  it('sends nothing for what is not text or is empty once cleaned, and never throws for any argument', async () => {
    const { runtime, call, lines } = running()
    await call(5)
    const hostile: unknown[] = [undefined, null, 7, 7n, Symbol('x'), {}, [], () => 1, '', '   ', '‮', { toString: () => { throw new Error('no') } }, new Proxy({}, { get: () => { throw new Error('no') } })]
    for (const detail of hostile) expect(() => { runtime.bridge.progress(5, detail, hostile[5]) }, String(typeof detail)).not.toThrow()
    expect(() => { runtime.bridge.progress(Number.NaN, 'x') }).not.toThrow()
    expect(() => { (runtime.bridge.progress as unknown as () => void)() }).not.toThrow()
    expect(lines()).toEqual([])
  })

  it('sends at most four lines a second for one call, and the latest line is the one sent when the next moment is free', async () => {
    const { runtime, call, lines } = running()
    await call(5)
    for (let n = 0; n < 50; n++) runtime.bridge.progress(5, `line ${String(n)}`)
    expect(lines().map((line) => line['detail'])).toEqual(Array.from({ length: PROGRESS_LINES_PER_SECOND }, (_, n) => `line ${String(n)}`))
    await settle(999)
    expect(lines()).toHaveLength(PROGRESS_LINES_PER_SECOND)
    await settle(1)
    expect(lines().at(-1)).toEqual({ type: 'progress', id: 5, detail: 'line 49' })
    expect(lines()).toHaveLength(PROGRESS_LINES_PER_SECOND + 1)
    await settle(10_000)
    expect(lines()).toHaveLength(PROGRESS_LINES_PER_SECOND + 1)
  })

  it('keeps the budget of each call apart', async () => {
    const { runtime, call, lines } = running()
    await call(5)
    await call(6)
    for (let n = 0; n < 10; n++) runtime.bridge.progress(5, `five ${String(n)}`)
    runtime.bridge.progress(6, 'six')
    expect(lines().filter((line) => line['id'] === 6)).toEqual([{ type: 'progress', id: 6, detail: 'six' }])
  })

  it('sends nothing for a call it never made, and a call that ended or was cancelled', async () => {
    const { runtime, port, call, lines, release } = running()
    await call(2)
    await call(3)
    runtime.bridge.progress(99, 'never made')
    release.get(2)?.()
    await settle()
    runtime.bridge.progress(2, 'ended')
    port.arrive({ type: 'cancel', id: 3 })
    runtime.bridge.progress(3, 'cancelled')
    expect(lines()).toEqual([])
  })

  it('does not send a line that waited for its moment when the call ended meanwhile', async () => {
    const { runtime, call, lines, release } = running()
    await call(5)
    for (let n = 0; n < 6; n++) runtime.bridge.progress(5, `line ${String(n)}`)
    release.get(5)?.()
    await settle(5_000)
    expect(lines()).toHaveLength(PROGRESS_LINES_PER_SECOND)
  })

  it('does not reuse the budget of a call for another call with the same id later', async () => {
    const { runtime, call, lines, release } = running()
    await call(5)
    for (let n = 0; n < 4; n++) runtime.bridge.progress(5, `old ${String(n)}`)
    release.get(5)?.()
    await settle()
    await call(5)
    runtime.bridge.progress(5, 'new')
    expect(lines().at(-1)).toEqual({ type: 'progress', id: 5, detail: 'new' })
  })
})
