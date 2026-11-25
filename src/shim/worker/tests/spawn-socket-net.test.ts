// The sockets a page's child is given: `orivon.net` of its Worker, whose every member name is a call to the page. The net the WASI host
// reads must hold the members `orivon.net` defines and no other, so a bind that names a port asks no source port and leaves nothing behind.

import { afterEach, describe, expect, it } from 'vitest'
import type { IpSocketAddress } from '../../wasi-p2/addresses.js'
import { socketNetOf } from '../../wasi-p2/addresses.js'
import { socketInterfaces } from '../../wasi-p2/sockets.js'
import type { TcpSocket } from '../../wasi-p2/tcp.js'
import { createFakeTcpSocket } from '../../tests/support/fake-tcp-socket.js'
import { createOrivonClient } from '../orivon-client.js'
import { type OrivonServer, serveOrivon } from '../orivon-server.js'

let server: OrivonServer | undefined
let channel: MessageChannel | undefined

afterEach(async () => {
  await server?.dispose()
  channel?.port2.close()
  server = undefined
})

/** A Worker's `orivon` over a real MessageChannel to a fake page whose `net` is the contract's four members; `sent` is every call the Worker made. */
function worker (): { orivon: Record<string, unknown>, sent: string[][], connected: unknown[] } {
  const sent: string[][] = []
  const connected: unknown[] = []
  channel = new MessageChannel()
  const post = channel.port2.postMessage.bind(channel.port2)
  channel.port2.postMessage = ((message: { path?: string[] }) => { if (message.path !== undefined) sent.push(message.path); post(message as never) }) as typeof post
  server = serveOrivon(channel.port1, {
    net: {
      connect: async (options: { host: string, port: number }) => { connected.push({ host: options.host, port: options.port, ...('localPort' in options && { localPort: options.localPort }) }); return createFakeTcpSocket({ remoteAddress: '93.184.216.34', remotePort: 443 }).socket },
      listen: async () => { throw Object.assign(new Error('no'), { code: 'denied' }) },
      udpBind: async () => { throw Object.assign(new Error('no'), { code: 'denied' }) },
      lookup: async () => [{ address: '93.184.216.34', family: 'IPv4' }]
    }
  })
  return { orivon: createOrivonClient(channel.port2), sent, connected }
}

const v4 = (a: number, b: number, c: number, d: number, port: number): IpSocketAddress => ({ tag: 'ipv4', val: { port, address: [a, b, c, d] } })

describe('the net a page\'s child runs its sockets over', () => {
  it('holds the members orivon.net has and no other, so no member is an async stub for a rule the net lacks', () => {
    const { orivon } = worker()
    const net = socketNetOf(orivon.net as never)
    expect(Object.keys(net).sort()).toEqual(['connect', 'listen', 'lookup', 'udpBind'])
    expect(net).not.toHaveProperty('bindSource')
    expect((net as { bindSource?: unknown }).bindSource).toBeUndefined()
  })

  it('carries a connect and a lookup to the page', async () => {
    const { orivon, sent, connected } = worker()
    const net = socketNetOf(orivon.net as never)
    expect(await net.lookup({ hostname: 'a.example' })).toEqual([{ address: '93.184.216.34', family: 'IPv4' }])
    await net.connect({ host: '93.184.216.34', port: 443 })
    expect(sent).toEqual([['net', 'lookup'], ['net', 'connect']])
    expect(connected).toEqual([{ host: '93.184.216.34', port: 443 }])
  })

  it('asks the page nothing at a bind that names a port, and leaves no rejection, whatever the port', async () => {
    const unhandled: unknown[] = []
    const watch = (reason: unknown): void => { unhandled.push(reason) }
    process.on('unhandledRejection', watch)
    try {
      const { orivon, sent, connected } = worker()
      const create = socketInterfaces(socketNetOf(orivon.net as never))['wasi:sockets/tcp-create-socket']?.createTcpSocket as (family: string) => TcpSocket
      const socket = create('ipv4')
      socket.startBind({}, v4(0, 0, 0, 0, 52_000))
      socket.finishBind()
      socket.startConnect({}, v4(93, 184, 216, 34, 443))
      await socket.subscribe().block()
      socket.finishConnect()
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(sent).toEqual([['net', 'connect']])
      expect(connected).toEqual([{ host: '93.184.216.34', port: 443 }])
      expect(unhandled).toEqual([])
    } finally {
      process.off('unhandledRejection', watch)
    }
  })
})
