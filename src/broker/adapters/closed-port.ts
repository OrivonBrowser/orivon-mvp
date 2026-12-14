// A loopback port the broker keeps free of every listener, so a connection to a port held for another principal can be dialled as a connection to a closed port is: the same call on
// the same addresses with only the port swapped, and the system answers in its own time, code and platform code. The port is kept closed by policy (`ownLoopbackPort` holds it for every
// caller) and by never listening on it, not by a socket: Node binds a TCP port only to listen on it. A dial that ever connects there is the signal that something took the port; the caller
// reports it to `taken` and the port is replaced. It is never replaced for any other reason, so a page that probes the ports it may listen on cannot watch it move.

import { createServer } from 'node:net'
import type { Server } from 'node:net'
import type { ClosedPort } from '../broker-options.js'

/** How many loopback ports one pick tries before it gives up, leaving held answers to refuse at once as they did with no port. */
const PICK_ATTEMPTS = 16

/** How long the port stays as it was judged: `current` is asked for every datagram and dial of every principal, and `avoid` reads every installed declaration. */
const RECHECK_MS = 1_000

/** The sockets a pick listens on, each closed once the port is published. */
type Probe = Server

function listenOn (server: Probe, port: number, host: string, ipv6Only = false): Promise<void> {
  return new Promise((resolve, reject) => {
    const onError = (error: Error): void => { server.removeListener('listening', onListening); reject(error) }
    const onListening = (): void => { server.removeListener('error', onError); resolve() }
    server.once('error', onError)
    server.once('listening', onListening)
    server.listen({ port, host, ...(ipv6Only ? { ipv6Only: true } : {}) })
  })
}

function closeServer (server: Probe): Promise<void> {
  return new Promise((resolve) => {
    if (!server.listening) { resolve(); return }
    server.close(() => { resolve() })
  })
}

/** An errno that says this computer has no IPv6 loopback to hold the port on, which leaves the IPv4 one to answer for it. */
function noIpv6 (error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code
  return code === 'EADDRNOTAVAIL' || code === 'EAFNOSUPPORT'
}

/**
 * Picks the port at creation and again after each `taken`, both without waiting: the broker starts with none, and a held port answers at once until the first pick is in. `avoid` is
 * every port some principal holds or may hold (the verifier's, the nodes', an integration's declared ranges), asked at each pick and at each `current`, so the port never lands where a
 * listener is, or may soon be. `log` is told one fixed line for each pick and each burn, with no port in it. The port is judged again by `avoid` at most once a second, since `current` is asked at
 * every dial and datagram.
 */
export function createClosedPort (avoid: (port: number) => boolean, log: (line: string) => void = (line) => { console.info(line) }, now: () => number = Date.now): ClosedPort {
  let port: number | undefined
  let judgedAt = 0
  let picking = false
  /** The ports a dial connected to: never picked again in this run. */
  const burnt = new Set<number>()

  const unfit = (candidate: number): boolean => burnt.has(candidate) || avoid(candidate)

  /** One candidate: a free loopback port on both families, or undefined when this one is taken, avoided or unusable. The sockets stay open for the caller to close. */
  async function candidate (probes: Probe[]): Promise<number | undefined> {
    const v4 = createServer()
    v4.unref()
    probes.push(v4)
    try {
      await listenOn(v4, 0, '127.0.0.1')
    } catch {
      return undefined
    }
    const address = v4.address()
    if (address === null || typeof address === 'string' || unfit(address.port)) return undefined
    const v6 = createServer()
    v6.unref()
    probes.push(v6)
    try {
      // Loopback only, never a wildcard: no firewall prompt, and nothing beyond this computer is told the port exists.
      await listenOn(v6, address.port, '::1', true)
    } catch (error) {
      if (!noIpv6(error)) return undefined
    }
    return address.port
  }

  async function pick (): Promise<void> {
    if (picking) return
    picking = true
    try {
      for (let attempt = 0; attempt < PICK_ATTEMPTS; attempt += 1) {
        const probes: Probe[] = []
        const found = await candidate(probes)
        // Published before the probes close, so the browser's own check already holds the port while the broker still owns it: no listener the broker opens lands on it in between.
        if (found !== undefined) { port = found; judgedAt = now() }
        await Promise.all(probes.map(closeServer))
        // A dial that reached the probe while it was still open reported the port taken: it is not the port to keep, and the next candidate is picked here, since nothing else will.
        if (found !== undefined && port === found) {
          log('[closed-port] a loopback port is kept free for the answers of ports held for another principal')
          return
        }
      }
      log('[closed-port] no loopback port could be kept free, so ports held for another principal answer at once')
    } finally {
      picking = false
    }
  }

  void pick().catch(() => { log('[closed-port] picking a loopback port failed') })

  return {
    current: () => {
      if (port === undefined) return undefined
      if (now() - judgedAt < RECHECK_MS) return port
      judgedAt = now()
      if (!avoid(port)) return port
      // An installation now declares a range that covers it: its integration must be able to listen there, so the port moves on and held answers refuse at once until the next is in.
      burnt.add(port)
      port = undefined
      void pick().catch(() => { log('[closed-port] picking a loopback port failed') })
      return undefined
    },
    taken: (taken) => {
      if (taken !== port) return
      burnt.add(taken)
      port = undefined
      log('[closed-port] a connection to the port kept free connected, so another is picked')
      void pick().catch(() => { log('[closed-port] picking a loopback port failed') })
    }
  }
}
