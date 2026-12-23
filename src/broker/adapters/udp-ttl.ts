// A time to live is a property of the SOCKET, and `send` hands a datagram to
// the system later than the call. So a datagram that names a TTL is only sent
// while nothing else is waiting to leave with a different one: the gate sets
// the socket, sends, and waits for every send of that value to finish before it
// sets another. Datagrams keep the order they were given in.

import { readFileSync } from 'node:fs'
import type { SendOutcome } from '../broker-contracts.js'

/** The TTL a socket starts with, which node:dgram cannot read back. Linux states it; the others are their documented defaults. */
export function systemTtl (platform: NodeJS.Platform = process.platform): number {
  if (platform === 'linux') {
    try {
      const value = Number(readFileSync('/proc/sys/net/ipv4/ip_default_ttl', 'utf8').trim())
      if (Number.isInteger(value) && value >= 1 && value <= 255) return value
    } catch {
      // No /proc: the usual default below.
    }
  }
  return platform === 'win32' ? 128 : 64
}

interface Job {
  readonly ttl: number | undefined
  readonly send: () => Promise<SendOutcome>
  readonly settle: (outcome: SendOutcome) => void
}

export interface TtlGate {
  /** `send` must resolve once the datagram has left, and never reject. */
  run: (ttl: number | undefined, send: () => Promise<SendOutcome>) => Promise<SendOutcome>
  /** Answers 'closed' to every datagram waiting or in flight, and to every later one. A closed socket reports no send it had not made yet. */
  close: () => void
}

const CLOSED: SendOutcome = { sent: false, code: 'closed' }

export function createTtlGate (socket: { setTTL: (ttl: number) => unknown }, defaultTtl: () => number = systemTtl): TtlGate {
  /** What the socket is set to now; undefined is the system's default. */
  let current: number | undefined
  /** `defaultTtl`, read at its first use: it reads a file, and the gate puts the default back many times a second. */
  let usual: number | undefined
  let closed = false
  const inFlight = new Set<Job>()
  const waiting: Job[] = []

  function set (ttl: number | undefined): void {
    if (ttl === current) return
    socket.setTTL(ttl ?? (usual ??= defaultTtl()))
    current = ttl
  }

  function start (job: Job): void {
    try {
      set(job.ttl)
    } catch {
      // A value in range is only refused by a socket that is closed.
      job.settle(CLOSED)
      return
    }
    inFlight.add(job)
    // orivon:floating-ok -- `send` never rejects (TtlGate.run's own contract)
    void job.send().then((outcome) => {
      inFlight.delete(job)
      job.settle(outcome)
      if (!closed) drain()
    })
  }

  const mayStart = (job: Job): boolean => inFlight.size === 0 || job.ttl === current

  function drain (): void {
    for (let next = waiting[0]; next !== undefined && mayStart(next); next = waiting[0]) {
      waiting.shift()
      start(next)
    }
    if (inFlight.size === 0 && waiting.length === 0) {
      try {
        set(undefined)
      } catch {
        // The socket is closed: there is nothing left to restore.
      }
    }
  }

  return {
    run: async (ttl, send) => await new Promise<SendOutcome>((settle) => {
      if (closed) {
        settle(CLOSED)
        return
      }
      const job: Job = { ttl, send, settle }
      if (waiting.length === 0 && mayStart(job)) start(job)
      else waiting.push(job)
    }),
    close () {
      closed = true
      for (const job of [...inFlight, ...waiting.splice(0)]) job.settle(CLOSED)
      inFlight.clear()
    }
  }
}
