// One datagram's own hop limit (IPv4 TTL, IPv6 hop limit) on a socket whose
// setting is per socket, not per packet: `setTTL`, or `setMulticastTTL` for a group. A packet with its own limit
// is sent ALONE: after every earlier send has reached the system, with later
// ones held until the usual limit is back. Setting and restoring around the
// call without that would not hold, since Node looks the address up and libuv
// queues the packet before the system reads the option.

import { readFileSync } from 'node:fs'
import type { Socket as DgramSocket } from 'node:dgram'
import type { Datagram } from '../../contracts/index.js'
import type { SendOutcome } from '../broker-contracts.js'
import { errnoOf } from '../errors.js'
import { isDatagramTtl, MAX_HOP_LIMIT } from '../policy/datagram-ttl.js'
import { isMulticast } from '../policy/discovery.js'

/**
 * The limit the system gives a packet, which `setTTL` cannot ask to have back.
 * Read once per socket: Linux says in `/proc`, Windows sends 128 and macOS 64
 * unless an administrator changed it. An IPv6 limit a router advertised for
 * one link is not seen, so a socket that has sent a packet with its own limit
 * sends the system's from then on.
 */
export function usualHopLimit (family: 'ipv4' | 'ipv6', platform: NodeJS.Platform = process.platform, read: (path: string) => string = (path) => readFileSync(path, 'utf8')): number {
  if (platform === 'win32') return 128
  if (platform !== 'linux') return 64
  try {
    const value = Number.parseInt(read(family === 'ipv4' ? '/proc/sys/net/ipv4/ip_default_ttl' : '/proc/sys/net/ipv6/conf/default/hop_limit'), 10)
    return Number.isInteger(value) && value >= 1 && value <= MAX_HOP_LIMIT ? value : 64
  } catch {
    return 64
  }
}

const CLOSED: SendOutcome = { sent: false, code: 'closed' }

/** Hands one datagram to the system and never rejects. */
export interface HopLimitedSend {
  (datagram: Datagram): Promise<SendOutcome>
  /** Answers 'closed' to every datagram waiting or in flight, and to every later one: a closed socket reports no send it had not made yet. */
  readonly close: () => void
}

interface Job {
  readonly alone: boolean
  readonly run: () => Promise<void>
}

/**
 * The socket's sends, in the order they were asked for. `send` hands one
 * datagram to the system and never rejects. With nothing limited waiting or
 * running, it is called at once, as many at a time as the caller likes.
 *
 * On Windows the runtime's `setTTL` on an IPv6 socket sets `IPV6_HOPLIMIT`,
 * which leaves the limit packets are sent with alone, and reports success: a
 * datagram asking for its own is refused there rather than sent with another.
 */
export function createHopLimitedSend (
  socket: Pick<DgramSocket, 'setTTL' | 'setMulticastTTL'>,
  family: 'ipv4' | 'ipv6',
  send: (datagram: Datagram) => Promise<SendOutcome>,
  usual: () => number = () => usualHopLimit(family),
  platform: NodeJS.Platform = process.platform
): HopLimitedSend {
  const waiting: Job[] = []
  const unsettled = new Set<(outcome: SendOutcome) => void>()
  let closed = false
  let running = 0
  let aloneRunning = false
  // Asked for once: a page sets the pace of limited datagrams, and on Linux asking reads a file.
  let restored: number | undefined

  function pump (): void {
    while (!aloneRunning) {
      const job = waiting[0]
      if (job === undefined || (job.alone && running > 0)) return
      waiting.shift()
      running += 1
      aloneRunning = job.alone
      void job.run().finally(() => { // orivon:floating-ok -- `run` settles its caller's promise on every path and never rejects
        running -= 1
        if (job.alone) aloneRunning = false
        pump()
      })
    }
  }

  async function withLimit (datagram: Datagram, ttl: number): Promise<SendOutcome> {
    // A multicast packet has a limit of its own, 1 until it is set.
    const multicast = isMulticast(datagram.address)
    const set = (limit: number): void => { if (multicast) socket.setMulticastTTL(limit); else socket.setTTL(limit) }
    try {
      set(ttl)
    } catch (error) {
      const code = errnoOf(error)
      return code === undefined ? { sent: false, code: 'invalid' } : { sent: false, code: 'invalid', platformCode: code }
    }
    try {
      return await send(datagram)
    } finally {
      try {
        set(multicast ? 1 : (restored ??= usual()))
      } catch {
        // Only a closed socket refuses, and it sends nothing further.
      }
    }
  }

  const limited = async (datagram: Datagram): Promise<SendOutcome> => {
    const { ttl } = datagram
    if (ttl !== undefined && !isDatagramTtl(ttl)) return { sent: false, code: 'invalid' }
    if (ttl !== undefined && family === 'ipv6' && platform === 'win32') return { sent: false, code: 'invalid', platformCode: 'ENOTSUP' }
    if (closed) return CLOSED
    return await new Promise<SendOutcome>((settle) => {
      const resolve = (outcome: SendOutcome): void => { unsettled.delete(resolve); settle(outcome) }
      unsettled.add(resolve)
      const run = async (): Promise<void> => {
        try {
          resolve(await (ttl === undefined ? send(datagram) : withLimit(datagram, ttl)))
        } catch {
          resolve({ sent: false, code: 'internal' })
        }
      }
      waiting.push({ alone: ttl !== undefined, run })
      pump()
    })
  }
  return Object.assign(limited, {
    close: () => {
      closed = true
      waiting.length = 0
      for (const resolve of [...unsettled]) resolve(CLOSED)
    }
  })
}
