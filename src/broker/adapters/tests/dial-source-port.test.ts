// The port a dial comes from, against real sockets: `dialTcp` binds each attempt to the port it is given, on the wildcard address, and
// with none gives the system's choice as it always did. Whether a caller may name one is that caller's rule (../../../protocols/local-node/node-net.ts).

import { createServer } from 'node:net'
import type { AddressInfo, Server, Socket } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { dialTcp } from '../node-adapters.js'
import type { DialedSocket } from '../../broker-contracts.js'

const open: Array<{ close: () => unknown }> = []

afterEach(async () => {
  for (const held of open.splice(0)) await Promise.resolve(held.close())
})

async function serve (): Promise<{ port: number, seen: Promise<Socket> }> {
  const server: Server = createServer()
  const seen = new Promise<Socket>((resolve) => { server.once('connection', resolve) })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  open.push({ close: () => { server.close() } })
  return { port: (server.address() as AddressInfo).port, seen }
}

/** A port nothing holds right now: the system's pick, given back. */
async function freePort (): Promise<number> {
  const probe = createServer()
  await new Promise<void>((resolve) => { probe.listen(0, '0.0.0.0', resolve) })
  const { port } = probe.address() as AddressInfo
  await new Promise<void>((resolve) => { probe.close(() => { resolve() }) })
  return port
}

async function dial (port: number, localPort?: number): Promise<DialedSocket> {
  const dialed = await dialTcp(['127.0.0.1'], port, new AbortController().signal, localPort)
  open.push({ close: async () => { await dialed.destroy('closed') } })
  return dialed
}

describe('dialTcp from a given port', () => {
  it('connects from exactly that port, which the peer sees and the socket reports', async () => {
    const { port, seen } = await serve()
    const from = await freePort()
    const dialed = await dial(port, from)
    expect(dialed.localPort).toBe(from)
    expect((await seen).remotePort).toBe(from)
  })

  it('connects from a port the system picks when it is given none', async () => {
    const { port, seen } = await serve()
    const dialed = await dial(port)
    expect(dialed.localPort).toBeGreaterThan(0)
    expect((await seen).remotePort).toBe(dialed.localPort)
  })

  it.skipIf(process.platform !== 'linux')('fails as unreachable, with the system\'s address-in-use code for the host to name, when a listener holds the port', async () => {
    const { port } = await serve()
    const holder = createServer()
    await new Promise<void>((resolve) => { holder.listen(0, '0.0.0.0', resolve) })
    open.push({ close: () => { holder.close() } })
    await expect(dial(port, (holder.address() as AddressInfo).port)).rejects.toMatchObject({ code: 'unreachable', platformCode: 'EADDRINUSE' })
  })

  it.skipIf(process.platform !== 'linux')('connects to a second peer from the same port while the first connection is open', async () => {
    const first = await serve()
    const second = await serve()
    const from = await freePort()
    const one = await dial(first.port, from)
    const two = await dial(second.port, from)
    expect([one.localPort, two.localPort]).toEqual([from, from])
  })
})
