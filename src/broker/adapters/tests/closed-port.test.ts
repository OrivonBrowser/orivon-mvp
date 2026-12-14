// The loopback port the broker keeps free of every listener (`closed-port.ts`), against real sockets: a dial to it is refused by the system, it is published before the sockets that
// proved it free close, it is drawn from the band it is given, it moves only when a dial to it connected or a range that covers it is declared, and it is never one the picker was told to avoid.

import { createServer } from 'node:net'
import type { AddressInfo, Server } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createClosedPort } from '../closed-port.js'
import { dialTcp } from '../node-adapters.js'

const open: Array<{ close: () => unknown }> = []

afterEach(async () => {
  vi.restoreAllMocks()
  for (const held of open.splice(0)) await Promise.resolve(held.close())
})

async function until<T> (read: () => T | undefined, what: string, ms = 5_000): Promise<T> {
  const deadline = Date.now() + ms
  for (;;) {
    const value = read()
    if (value !== undefined) return value
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`)
    await new Promise((resolve) => { setTimeout(resolve, 5) })
  }
}

/** Waits until `lines` holds `count` lines: the log line of a pick comes once its sockets are closed, a moment after the port is published. */
async function logged (lines: readonly string[], count: number): Promise<void> {
  await until(() => (lines.length >= count ? true : undefined), `${String(count)} log lines`)
}

/** The lines a picker logs, and the picker. */
function picker (avoid: (port: number) => boolean = () => false, band?: { first: number, last: number }, random?: () => number) {
  const lines: string[] = []
  const clock = { now: Date.now() }
  const closedPort = createClosedPort(avoid, { log: (line) => { lines.push(line) }, now: () => clock.now, ...(band === undefined ? {} : { band }), ...(random === undefined ? {} : { random }) })
  return { closedPort, lines, clock }
}

function listenOn (port: number, host: string): Promise<Server> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen({ port, host }, () => {
      open.push({ close: () => { server.close() } })
      resolve(server)
    })
  })
}

/** A port nothing listens on now, as the system gives one. */
async function freePort (): Promise<number> {
  const probe = await listenOn(0, '127.0.0.1')
  const { port } = probe.address() as AddressInfo
  await new Promise<void>((resolve) => { probe.close(() => { resolve() }) })
  return port
}

async function hasIpv6Loopback (): Promise<boolean> {
  try {
    const probe = await listenOn(0, '::1')
    probe.close()
    return true
  } catch {
    return false
  }
}

describe('the port kept closed', () => {
  it('is a loopback port that the system refuses a dial to, on both families where the computer has both', async () => {
    const { closedPort } = picker()
    const port = await until(() => closedPort.current(), 'a port')

    await expect(dialTcp(['127.0.0.1'], port, new AbortController().signal)).rejects.toMatchObject({ code: 'unreachable', platformCode: 'ECONNREFUSED' })
    if (await hasIpv6Loopback()) await expect(dialTcp(['::1'], port, new AbortController().signal)).rejects.toMatchObject({ code: 'unreachable', platformCode: 'ECONNREFUSED' })
  })

  it('is published before the sockets that proved it free are closed, so it is held while the broker still owns it', async () => {
    const seen: Array<number | undefined> = []
    const holder: { current?: () => number | undefined } = {}
    const close = Object.getPrototypeOf(createServer()).close as (this: Server, callback?: (error?: Error) => void) => Server
    vi.spyOn(Object.getPrototypeOf(createServer()) as Server, 'close').mockImplementation(function (this: Server, callback?: (error?: Error) => void) {
      seen.push(holder.current?.())
      return close.call(this, callback)
    })
    const { closedPort } = picker()
    holder.current = () => closedPort.current()
    await until(() => closedPort.current(), 'a port')
    await until(() => (seen.length > 0 ? true : undefined), 'the sockets to close')

    expect(seen.every((port) => port !== undefined)).toBe(true)
  })

  it('moves when a dial to it connected, never to the port it left, and ignores a report of a port it does not hold', async () => {
    const { closedPort, lines } = picker()
    const first = await until(() => closedPort.current(), 'a port')
    await logged(lines, 1)

    closedPort.taken(first + 1)
    expect(closedPort.current()).toBe(first)
    expect(lines).toHaveLength(1)

    const taker = await listenOn(first, '127.0.0.1')
    closedPort.taken(first)
    const second = await until(() => { const port = closedPort.current(); return port !== undefined && port !== first ? port : undefined }, 'another port')
    taker.close()
    await logged(lines, 3)

    expect(second).not.toBe(first)
    closedPort.taken(first)
    expect(closedPort.current()).toBe(second)
    expect(lines).toHaveLength(3)
  })

  it('never picks a port the picker was told to avoid, nor the port a dial to it connected', async () => {
    const refused = new Set<number>()
    const { closedPort } = picker((port) => { if (refused.size < 3) { refused.add(port); return true } return false })
    const port = await until(() => closedPort.current(), 'a port')

    expect(refused.size).toBe(3)
    expect(refused.has(port)).toBe(false)
  })

  it('moves when a range that covers it is declared, and answers none until the next is in', async () => {
    let covered = false
    let current: number | undefined
    const { closedPort, clock } = picker((port) => covered && port === current)
    current = await until(() => closedPort.current(), 'a port')
    covered = true
    clock.now += 1_001

    expect(closedPort.current()).toBeUndefined()
    const next = await until(() => closedPort.current(), 'another port')

    expect(next).not.toBe(current)
  })

  it('judges the port again at most once a second, since it is asked for at every dial and datagram', async () => {
    let asked = 0
    const { closedPort, clock } = picker(() => { asked += 1; return false })
    const port = await until(() => closedPort.current(), 'a port')
    const before = asked

    for (let i = 0; i < 100; i += 1) expect(closedPort.current()).toBe(port)
    expect(asked).toBe(before)
    clock.now += 1_001
    expect(closedPort.current()).toBe(port)
    expect(asked).toBe(before + 1)
  })

  it('gives up after a bounded number of tries when every port is to be avoided, and says so once without a port in it', async () => {
    const asked: number[] = []
    const { closedPort, lines } = picker((port) => { asked.push(port); return true })

    await until(() => (lines.length > 0 ? true : undefined), 'its log line')

    expect(closedPort.current()).toBeUndefined()
    expect(asked.length).toBeGreaterThan(0)
    expect(asked.length).toBeLessThanOrEqual(16)
    expect(lines).toHaveLength(1)
  })

  it('logs lines that name no port', async () => {
    const { closedPort, lines } = picker()
    const port = await until(() => closedPort.current(), 'a port')
    closedPort.taken(port)
    await until(() => { const next = closedPort.current(); return next !== undefined && next !== port ? next : undefined }, 'another port')
    await logged(lines, 3)

    expect(lines.length).toBeGreaterThanOrEqual(3)
    for (const line of lines) expect(line).not.toMatch(/\d{3,}/)
  })

  it('is left free on both families once picked: a listener can be put on it, as on any free port', async () => {
    const { closedPort } = picker()
    const port = await until(() => closedPort.current(), 'a port')
    await new Promise((resolve) => { setTimeout(resolve, 50) })

    const server = await listenOn(port, '127.0.0.1')

    expect((server.address() as AddressInfo).port).toBe(port)
  })

  it('draws from the band it is given, and from the system only when the band has none free', async () => {
    const band = await freePort()
    const inBand = picker(() => false, { first: band, last: band })
    expect(await until(() => inBand.closedPort.current(), 'a port of the band')).toBe(band)

    // The only port of the band is held by a listener: the pick falls back to what the system gives.
    const held = await freePort()
    await listenOn(held, '127.0.0.1')
    const fallback = picker(() => false, { first: held, last: held })
    const given = await until(() => fallback.closedPort.current(), 'a port the system gave')
    expect(given).not.toBe(held)
  })

  // The picker reads the declarations of the installed integrations; a read that throws leaves the port unjudged, which is a port not to keep, and must not leave its probe listening.
  it('treats an avoid that throws as a port not to keep, and closes its sockets', async () => {
    const band = await freePort()
    const { closedPort, lines } = picker(() => { throw new Error('the declarations could not be read') }, { first: band, last: band })

    await until(() => (lines.length > 0 ? true : undefined), 'its log line')

    expect(closedPort.current()).toBeUndefined()
    expect(lines).toEqual(['[closed-port] no loopback port could be kept free, so ports held for another principal answer at once'])
    // The probes are closed: the port is free to listen on, as it was before the pick.
    expect((await listenOn(band, '127.0.0.1')).listening).toBe(true)
  })

  it('moves on when the judgement of the port it holds throws', async () => {
    let throwing = false
    const { closedPort, clock } = picker(() => { if (throwing) throw new Error('the declarations could not be read'); return false })
    const first = await until(() => closedPort.current(), 'a port')
    throwing = true
    clock.now += 1_001

    expect(closedPort.current()).toBeUndefined()
    throwing = false
    const second = await until(() => closedPort.current(), 'another port')
    expect(second).not.toBe(first)
  })
})
