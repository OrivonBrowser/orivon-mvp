// What a host's page hears of the spaces the browser retired (`onForget`): a retirement that arrives while the page is still starting is held and handed over when the handler registers,
// and the browser is told the handler received it only then, so it keeps owing what no handler has yet heard.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FORGET_SETTLE_MS } from '../forget-settle.js'
import { createHostRuntime } from '../integration-host-surface.js'
import type { ChannelEnd } from '../integration-host-surface.js'

interface FakeEnd extends ChannelEnd { sent: unknown[], arrive: (data: unknown) => void }

function end (): FakeEnd {
  const port: FakeEnd = {
    sent: [],
    onmessage: null,
    start: () => {},
    close: () => {},
    postMessage: (message) => { port.sent.push(message) },
    arrive: (data) => { port.onmessage?.({ data }) }
  }
  return port
}

const forget = (id: number, ...partitions: string[]): unknown => ({ type: 'forget', id, partitions })
const cleared = (id: number): unknown => ({ type: 'forget', id, partitions: [], all: true })
const acknowledged = (port: FakeEnd): unknown[] => port.sent.filter((message) => (message as { type?: string }).type === 'forgot')

describe('a retirement that reaches a host before its page registers onForget', () => {
  it('is held, handed to the handler once it registers, and acknowledged only then', () => {
    const runtime = createHostRuntime({})
    const port = end()
    runtime.accept(port)
    port.arrive(forget(7, 'a', 'b'))
    port.arrive(forget(8, 'c'))
    expect(acknowledged(port)).toEqual([])
    const heard: Array<readonly string[]> = []
    runtime.bridge.onForget((partitions) => { heard.push(partitions) })
    expect(heard).toEqual([['a', 'b'], ['c']])
    expect(acknowledged(port)).toEqual([{ type: 'forgot', id: 7 }, { type: 'forgot', id: 8 }])
  })

  it('is handed over and acknowledged at once when the handler is already there, even one that throws', () => {
    const runtime = createHostRuntime({})
    const port = end()
    runtime.accept(port)
    runtime.bridge.onForget(() => { throw new Error('a page that cannot cope') })
    port.arrive(forget(3, 'a'))
    expect(acknowledged(port)).toEqual([{ type: 'forgot', id: 3 }])
  })

  it('is held only up to a bound: the oldest past it is never acknowledged, so the browser keeps owing it', () => {
    const runtime = createHostRuntime({})
    const port = end()
    runtime.accept(port)
    const names = (from: number): string[] => Array.from({ length: 64 }, (_, at) => `s${String(from + at)}`)
    for (let id = 1; id <= 80; id++) port.arrive(forget(id, ...names(id * 64)))
    const heard: Array<readonly string[]> = []
    runtime.bridge.onForget((partitions) => { heard.push(partitions) })
    const ids = acknowledged(port).map((message) => (message as { id: number }).id)
    expect(ids.length).toBeLessThan(80)
    expect(ids.at(-1)).toBe(80)
    expect(ids[0]).toBeGreaterThan(1)
    expect(heard).toHaveLength(ids.length)
  })
})

describe('a clear that reaches a host', () => {
  it('is handed to the handler as a clear with no partition, once it registers, and acknowledged then', () => {
    const runtime = createHostRuntime({})
    const port = end()
    runtime.accept(port)
    port.arrive(cleared(5))
    expect(acknowledged(port)).toEqual([])
    const heard: Array<readonly [readonly string[], boolean]> = []
    runtime.bridge.onForget((partitions, all) => { heard.push([partitions, all]) })
    expect(heard).toEqual([[[], true]])
    expect(acknowledged(port)).toEqual([{ type: 'forgot', id: 5 }])
  })

  it('is told after the forgets before it, in the order they arrived, and a forget of partitions says it is not one', () => {
    const runtime = createHostRuntime({})
    const port = end()
    runtime.accept(port)
    const heard: Array<readonly [readonly string[], boolean]> = []
    runtime.bridge.onForget((partitions, all) => { heard.push([partitions, all]) })
    port.arrive(forget(1, 'a'))
    port.arrive(cleared(2))
    expect(heard).toEqual([[['a'], false], [[], true]])
  })

  it('counts against the held bound as one stamp, so a page that registers late cannot be made to hold an endless line of clears', () => {
    const runtime = createHostRuntime({})
    const port = end()
    runtime.accept(port)
    for (let id = 1; id <= 10_000; id++) port.arrive(cleared(id))
    let told = 0
    runtime.bridge.onForget(() => { told++ })
    expect(told).toBeLessThanOrEqual(4096)
    expect(acknowledged(port).at(-1)).toEqual({ type: 'forgot', id: 10_000 })
  })
})

describe('a handler that returns a promise: the delete of what the page kept commits later', () => {
  afterEach(() => { vi.useRealTimers() })
  const settle = async (): Promise<void> => { await Promise.resolve(); await Promise.resolve() }

  it('is acknowledged once the promise fulfils, and not before', async () => {
    const runtime = createHostRuntime({})
    const port = end()
    runtime.accept(port)
    let commit: () => void = () => {}
    runtime.bridge.onForget(async () => await new Promise<void>((resolve) => { commit = resolve }))
    port.arrive(forget(1, 'a'))
    await settle()
    expect(acknowledged(port)).toEqual([])
    commit()
    await settle()
    expect(acknowledged(port)).toEqual([{ type: 'forgot', id: 1 }])
  })

  it('is never acknowledged when the promise rejects, so the browser keeps owing the stamps', async () => {
    const runtime = createHostRuntime({})
    const port = end()
    runtime.accept(port)
    runtime.bridge.onForget(async () => { throw new Error('the delete failed') })
    port.arrive(forget(1, 'a'))
    port.arrive(cleared(2))
    await settle()
    await settle()
    expect(acknowledged(port)).toEqual([])
  })

  it('is never acknowledged when the promise has not settled by the bound, even if it fulfils later', async () => {
    vi.useFakeTimers()
    const runtime = createHostRuntime({})
    const port = end()
    runtime.accept(port)
    let commit: () => void = () => {}
    runtime.bridge.onForget(async () => await new Promise<void>((resolve) => { commit = resolve }))
    port.arrive(forget(1, 'a'))
    await vi.advanceTimersByTimeAsync(FORGET_SETTLE_MS + 1)
    commit()
    await settle()
    expect(acknowledged(port)).toEqual([])
  })

  it('is acknowledged when the promise of a handler that answers for a bound of its own fulfils after the minute a page\'s handler is given', async () => {
    vi.useFakeTimers()
    const runtime = createHostRuntime({})
    const port = end()
    runtime.accept(port)
    let commit: () => void = () => {}
    runtime.bridge.onForget(async () => await new Promise<void>((resolve) => { commit = resolve }), { unbounded: true })
    port.arrive(forget(1, 'a'))
    await vi.advanceTimersByTimeAsync(FORGET_SETTLE_MS + 1)
    expect(acknowledged(port)).toEqual([])
    commit()
    await settle()
    expect(acknowledged(port)).toEqual([{ type: 'forgot', id: 1 }])
  })

  it('is never acknowledged when the promise of a handler that answers for a bound of its own rejects', async () => {
    const runtime = createHostRuntime({})
    const port = end()
    runtime.accept(port)
    runtime.bridge.onForget(async () => { throw new Error('the component did not forget') }, { unbounded: true })
    port.arrive(forget(1, 'a'))
    await settle()
    expect(acknowledged(port)).toEqual([])
  })

  it('is held with the retirements before the handler registers, and acknowledged when what it returned fulfils', async () => {
    const runtime = createHostRuntime({})
    const port = end()
    runtime.accept(port)
    port.arrive(forget(3, 'a'))
    runtime.bridge.onForget(async () => {})
    await settle()
    expect(acknowledged(port)).toEqual([{ type: 'forgot', id: 3 }])
  })
})

describe('the site ids a Delete hands a host', () => {
  const deleted = (id: number, partitions: string[], siteIds: string[]): unknown => ({ type: 'forget', id, partitions, siteIds })

  it('reach the handler as its third argument, frozen, beside the stamps of the Delete', () => {
    const runtime = createHostRuntime({})
    const port = end()
    runtime.accept(port)
    const heard: Array<readonly [readonly string[], boolean, readonly string[]]> = []
    runtime.bridge.onForget((partitions, all, siteIds) => { heard.push([partitions, all, siteIds]) })
    port.arrive(deleted(1, ['a'], ['id-a', 'id-b']))
    expect(heard).toEqual([[['a'], false, ['id-a', 'id-b']]])
    expect(Object.isFrozen(heard[0]?.[2])).toBe(true)
    expect(acknowledged(port)).toEqual([{ type: 'forgot', id: 1 }])
  })

  it('are an empty list for a Delete that names none and for a clear, which ids outlast', () => {
    const runtime = createHostRuntime({})
    const port = end()
    runtime.accept(port)
    const heard: Array<readonly string[]> = []
    runtime.bridge.onForget((_partitions, _all, siteIds) => { heard.push(siteIds) })
    port.arrive(forget(1, 'a'))
    port.arrive(cleared(2))
    expect(heard).toEqual([[], []])
  })

  it('are held with the retirement that carries them, and handed over when the handler registers', () => {
    const runtime = createHostRuntime({})
    const port = end()
    runtime.accept(port)
    port.arrive(deleted(4, ['a'], ['id-a']))
    expect(acknowledged(port)).toEqual([])
    const heard: Array<readonly string[]> = []
    runtime.bridge.onForget((_partitions, _all, siteIds) => { heard.push(siteIds) })
    expect(heard).toEqual([['id-a']])
    expect(acknowledged(port)).toEqual([{ type: 'forgot', id: 4 }])
  })

  it('are not heard from a message the parser refuses: a clear that names one never reaches the handler', () => {
    const runtime = createHostRuntime({})
    const port = end()
    runtime.accept(port)
    let told = 0
    runtime.bridge.onForget(() => { told++ })
    port.arrive({ type: 'forget', id: 6, partitions: [], all: true, siteIds: ['id-a'] })
    expect(told).toBe(0)
  })
})
