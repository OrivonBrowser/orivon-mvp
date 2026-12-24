import { createSocket } from 'node:dgram'
import { networkInterfaces } from 'node:os'
import { afterEach, describe, expect, it } from 'vitest'
import type { Datagram } from '../../../contracts/index.js'
import { cardArgument } from '../../policy/discovery.js'
import { reachableCards } from '../../policy/local-addresses.js'
import { bindUdp } from '../udp-adapter.js'
import type { BoundUdpSocket } from '../../broker-contracts.js'

// The multicast controls over real sockets, on this computer's own network
// card. Skipped where it has none but loopback.

const [card] = reachableCards(networkInterfaces())
const address = card === undefined ? undefined : cardArgument(card, 'IPv4')
const GROUP = '239.255.77.77'

const open: BoundUdpSocket[] = []
afterEach(async () => { for (const socket of open.splice(0)) await socket.destroy('closed') })

async function bind (port: number, reuse = false): Promise<BoundUdpSocket> {
  const socket = await bindUdp([{ lo: port, hi: port + (reuse ? 0 : 40) }], new AbortController().signal, 'network', undefined, 'ipv4', undefined, undefined, reuse)
  open.push(socket)
  return socket
}

function firstDatagram (socket: BoundUdpSocket): Promise<Datagram | undefined> {
  const reader = socket.readable.getReader()
  const deadline = new Promise<undefined>((resolve) => { setTimeout(resolve, 3_000) })
  return Promise.race([reader.read().then((r) => r.value), deadline]).finally(() => { reader.releaseLock() })
}

const to = (at: string, port: number, ttl?: number): Datagram => ({ data: Buffer.from('hello'), address: at, port, family: 'IPv4', ...(ttl === undefined ? {} : { ttl }) })

describe.skipIf(address === undefined)('multicast over a real card', () => {
  it('delivers a group to a socket that joined it, and no more once it left', async () => {
    const [receiver, sender] = [await bind(44100), await bind(44200)]
    receiver.multicast!.join('IPv4', GROUP, address!)
    sender.multicast!.setInterface('IPv4', address!)
    const got = firstDatagram(receiver)
    expect(await sender.send(to(GROUP, receiver.localPort, 2))).toEqual({ sent: true })
    expect((await got)?.data).toEqual(new Uint8Array(Buffer.from('hello')))
    receiver.multicast!.leave('IPv4', GROUP, address!)
    const none = firstDatagram(receiver)
    await sender.send(to(GROUP, receiver.localPort))
    expect(await none).toBeUndefined()
  })

  it('sends a broadcast only once allowed', async () => {
    const [receiver, sender] = [await bind(44300), await bind(44400)]
    expect(await sender.send(to('255.255.255.255', receiver.localPort))).toMatchObject({ sent: false })
    sender.multicast!.allowBroadcast()
    const got = firstDatagram(receiver)
    expect(await sender.send(to('255.255.255.255', receiver.localPort))).toEqual({ sent: true })
    expect((await got)?.port).toBe(sender.localPort)
  })

  it('shares a port between sockets that ask to, each hearing the group, and not with one that did not', async () => {
    const first = await bind(44500, true)
    const second = await bind(44500, true)
    for (const socket of [first, second]) socket.multicast!.join('IPv4', GROUP, address!)
    const both = [firstDatagram(first), firstDatagram(second)]
    const sender = await bind(44600)
    sender.multicast!.setInterface('IPv4', address!)
    await sender.send(to(GROUP, 44500))
    expect((await Promise.all(both)).map((d) => d?.port)).toEqual([sender.localPort, sender.localPort])
    await expect(bindUdp([{ lo: 44500, hi: 44500 }], new AbortController().signal, 'network')).rejects.toMatchObject({ code: 'limit' })
  })
})

// Needs no card: an IPv6 bind asks 127.0.0.1 first (../family-bind.ts).
describe('a shared IPv6 port beside a program on 127.0.0.1', () => {
  it('is refused when that program does not share', async () => {
    const other = createSocket('udp4')
    await new Promise<void>((resolve) => { other.bind(44600, '127.0.0.1', resolve) })
    try {
      await expect(bindUdp([{ lo: 44600, hi: 44600 }], new AbortController().signal, 'network', undefined, 'ipv6', undefined, undefined, true)).rejects.toMatchObject({ code: 'limit' })
    } finally {
      await new Promise<void>((resolve) => { other.close(() => { resolve() }) })
    }
  })
})
