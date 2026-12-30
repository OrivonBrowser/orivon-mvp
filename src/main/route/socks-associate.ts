// UDP ASSOCIATE of the loopback SOCKS5 server (./socks-server.ts): one client's datagrams, relayed on loopback, through its tunnel.

import { createSocket } from 'node:dgram'
import type { Socket as DgramSocket } from 'node:dgram'
import type { Socket } from 'node:net'
import { SocksClient } from 'socks'
import { describe, reply, REPLY_HOST_UNREACHABLE, REPLY_OK } from './socks-reply.js'
import type { Lease, UdpChannel } from './socks-server.js'

const CLIENT_ADDRESS = '127.0.0.1'
/** How long a datagram receive waits before the association is looked at again: a closed channel cannot wake one. */
const RECEIVE_SLICE_MS = 5_000
const MAX_RECEIVE_ERRORS = 5

/**
 * `clientPort` is the port the client declared in its request, on this computer: the only one whose datagrams the relay passes
 * on and the only one it answers. A client that declares none is refused before this runs.
 */
export async function associate (control: Socket, lease: Lease, clientPort: number): Promise<void> {
  let channel: UdpChannel
  try {
    channel = await lease.tunnel.bindUdp()
  } catch {
    lease.release()
    control.end(reply(REPLY_HOST_UNREACHABLE))
    return
  }
  const relay: DgramSocket = createSocket('udp4')
  let closed = false
  const finish = (): void => {
    if (closed) return
    closed = true
    channel.close()
    try { relay.close() } catch { /* never bound */ }
    lease.release()
    control.destroy()
  }
  try {
    await new Promise<void>((resolve, reject) => {
      relay.once('error', reject)
      relay.bind(0, '127.0.0.1', () => { relay.off('error', reject); resolve() })
    })
  } catch {
    finish()
    return
  }
  if (control.destroyed) { finish(); return }
  relay.on('error', finish)
  control.on('close', finish)
  control.on('end', finish)
  control.on('error', finish)
  control.on('data', () => {})
  control.resume()
  control.write(reply(REPLY_OK, { address: '127.0.0.1', port: relay.address().port }))

  // The client's datagrams come from the port it declared, on loopback; a datagram from any other sender is not the client's.
  relay.on('message', (message, from) => {
    if (from.address !== CLIENT_ADDRESS || from.port !== clientPort) return
    try {
      const frame = SocksClient.parseUDPFrame(message)
      if (frame.frameNumber !== 0) return
      channel.sendTo(frame.remoteHost.host, frame.remoteHost.port, new Uint8Array(frame.data)).catch(() => {})
    } catch {
      // A frame that does not parse is dropped, like any lost datagram.
    }
  })

  let failures = 0
  while (!closed) {
    try {
      const datagram = await channel.recv(RECEIVE_SLICE_MS)
      failures = 0
      if (closed) continue
      const frame = SocksClient.createUDPFrame({ remoteHost: { host: datagram.host, port: datagram.port }, data: Buffer.from(datagram.data) })
      relay.send(frame, clientPort, CLIENT_ADDRESS)
    } catch (error) {
      if (closed || describe(error).includes('closed')) break
      if (describe(error).includes('timed out')) continue
      failures += 1
      if (failures >= MAX_RECEIVE_ERRORS) break
      await new Promise<void>((resolve) => { setTimeout(resolve, 200) })
    }
  }
  finish()
}
