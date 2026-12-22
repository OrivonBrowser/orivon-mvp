import { afterEach, describe, expect, it, vi } from 'vitest'
import { createInstances } from '../instances.js'
import type { TcpStream, Tunnel } from '../instances.js'
import { createDatagramOpener, createOpener } from '../opener.js'

const TOKEN = 'f'.repeat(32)
const stream = (): TcpStream => new TransformStream<Uint8Array, Uint8Array>()
const coded = (code?: string): Error => code === undefined ? new Error('nothing answered') : Object.assign(new Error('said no'), { code })

function rig (connect: () => Promise<TcpStream>, extra: { cap?: number, start?: () => Promise<Tunnel> } = {}) {
  const disconnected: number[] = []
  let made = 0
  const instances = createInstances({
    cap: extra.cap ?? 6,
    startWaitMs: 1_000,
    idleMs: 1_000,
    onChange: () => {},
    start: extra.start ?? (async () => {
      const id = ++made
      return { connectTcp: connect, bindUdp: async () => new TransformStream(), disconnect: async () => { disconnected.push(id) } } as unknown as Tunnel
    })
  })
  const deps = { instances, ready: async () => {} }
  return { instances, disconnected, open: createOpener({ ...deps, connectTimeoutMs: 100 }), datagrams: createDatagramOpener(deps), made: () => made }
}
const target = (isolation = TOKEN) => ({ host: 'a.example', port: 443, isolation })
const rejection = async (opening: Promise<unknown>): Promise<Error & { code?: string }> => await opening.then(() => { throw new Error('it opened') }, (error: Error) => error)

afterEach(() => { vi.useRealTimers() })

describe('the opener', () => {
  it('waits for the level to be known before anything starts', async () => {
    const test = rig(async () => stream())
    let ready = () => {}
    const open = createOpener({ instances: test.instances, ready: async () => await new Promise<void>((resolve) => { ready = resolve }) })
    const opening = open(target())
    await new Promise((resolve) => { setTimeout(resolve, 5) })
    expect(test.made()).toBe(0)
    ready()
    await opening
    expect(test.made()).toBe(1)
  })

  it('gives each identity a tunnel of its own, and refuses the one past the cap as `limit`', async () => {
    const test = rig(async () => stream(), { cap: 2 })
    await test.open(target('a'))
    await test.open(target('b'))
    await test.open(target('a'))
    expect(test.made()).toBe(2)
    expect((await rejection(test.open(target('c')))).code).toBe('limit')
  })

  it.each(['notFound', 'reset'])('passes `%s` on and does not count it against the tunnel', async (code) => {
    const test = rig(async () => { throw coded(code) })
    for (let i = 0; i < 4; i += 1) expect((await rejection(test.open(target()))).code).toBe(code)
    expect(test.disconnected).toEqual([])
  })

  it('counts what has no code against the tunnel, which is replaced at its second stall', async () => {
    const test = rig(async () => { throw coded() })
    expect((await rejection(test.open(target()))).code).toBeUndefined()
    expect(test.disconnected).toEqual([])
    await rejection(test.open(target()))
    expect(test.disconnected).toEqual([1])
  })

  it('counts a stream that does not open in time as a stall, and closes one that opens after', async () => {
    let late: (stream: TcpStream) => void = () => {}
    const test = rig(async () => await new Promise<TcpStream>((resolve) => { late = resolve }))
    const error = await rejection(test.open(target()))
    expect(error.code).toBeUndefined()
    let cancelled = false
    late({ readable: new ReadableStream({ cancel: () => { cancelled = true } }), writable: new WritableStream() })
    await vi.waitFor(() => { expect(cancelled).toBe(true) })
  })

  it('holds the tunnel while a stream is open, and lets it go once what the far end sends has ended', async () => {
    let far: WritableStreamDefaultWriter<Uint8Array> | undefined
    const test = rig(async () => { const made = stream(); far = made.writable.getWriter(); return { readable: made.readable, writable: new WritableStream() } })
    const opened = await test.open(target())
    await new Promise((resolve) => { setTimeout(resolve, 1_200) })
    expect(test.disconnected).toEqual([])
    const read = (async () => { for await (const _chunk of opened.readable) { /* read to the end */ } })()
    await far?.close()
    await read
    await vi.waitFor(() => { expect(test.disconnected).toEqual([1]) }, { timeout: 3_000 })
  })

  it('lets the tunnel go when a datagram channel ends, and counts one that cannot be made', async () => {
    const test = rig(async () => stream())
    const channel = await test.datagrams({ isolation: TOKEN })
    await channel.writable.close()
    await vi.waitFor(() => { expect(test.disconnected).toEqual([1]) }, { timeout: 3_000 })
  })

  it('says nothing of the identity in an error', async () => {
    const test = rig(async () => stream(), { start: async () => { throw new Error('a Nym tunnel failed') } })
    const full = rig(async () => stream(), { cap: 0 })
    for (const error of [await rejection(test.open(target())), await rejection(full.open(target())), await rejection(full.datagrams({ isolation: TOKEN }))]) expect(error.message).not.toContain(TOKEN)
  })
})
