// A loopback port the broker keeps free of every listener, so a connection to a port held for another principal can be dialled as a connection to a closed port is: the same call on
// the same addresses with only the port swapped, and the system answers in its own time, code and platform code. The port is kept closed by policy (`ownLoopbackPort` holds it for every
// caller) and by never listening on it, not by a socket: Node binds a TCP port only to listen on it. It is drawn from a band the system never hands out for a connection's own end
// or a `listen(0)` (the quiet band of the browser's own pickers, which are told to leave it alone), so nothing of Orivon's takes it by chance. A dial that ever connects there, or gives
// up waiting there, is the signal that something took the port; the caller reports it to `taken` and the port is replaced. It is never replaced for any other reason, so a page that probes the ports it may listen on
// cannot watch it move.

import { createServer } from 'node:net'
import type { Server } from 'node:net'
import type { ClosedPort } from '../broker-options.js'

/** How many loopback ports one pick tries before it gives up, leaving held answers to refuse at once as they did with no port. */
const PICK_ATTEMPTS = 16

/** How many of those draw from the band: the rest take what the system gives (`listen(0)`), the last resort when the band's ports are all held or taken, or when there is no band. */
const BAND_ATTEMPTS = 12

/** What a closed port can be told besides what to avoid; each is for a test but `band`. */
export interface ClosedPortOptions {
  /** The ports a pick draws from first, both ends included. Without it a pick takes what the system gives. */
  readonly band?: { readonly first: number, readonly last: number }
  readonly log?: (line: string) => void
  readonly now?: () => number
  readonly random?: () => number
}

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
 * Picks the port at creation and again after each `taken`, both without waiting: the broker starts with none, and a held port answers at once until the first pick is in. `band`, when given,
 * is where the picks draw from (at random, each port free on both families), with the system's own choice as the last resort. `avoid` is
 * every port some principal holds or may hold (the verifier's, the nodes', an integration's declared ranges), asked at each pick and at each `current`, so the port never lands where a
 * listener is, or may soon be; one that throws is a port not to keep. `log` is told one fixed line for each pick and each burn, with no port in it. The port is judged again by `avoid` at most once a second, since `current` is asked at
 * every dial and datagram.
 */
export function createClosedPort (avoid: (port: number) => boolean, options: ClosedPortOptions = {}): ClosedPort {
  const { band, log = (line: string) => { console.info(line) }, now = Date.now, random = Math.random } = options
  let port: number | undefined
  let judgedAt = 0
  let picking = false
  /** The ports a dial connected to: never picked again in this run. */
  const burnt = new Set<number>()

  /** A port that is burnt or avoided, and one `avoid` cannot judge (it threw): not a port to keep. */
  const unfit = (candidate: number): boolean => {
    if (burnt.has(candidate)) return true
    try {
      return avoid(candidate)
    } catch {
      return true
    }
  }

  /** The port to try at `attempt`: one of the band, drawn at random, while the band's attempts last, then 0, which the system fills in. */
  const wanted = (attempt: number): number => band === undefined || attempt >= BAND_ATTEMPTS ? 0 : band.first + Math.floor(random() * (band.last - band.first + 1))

  /** One candidate, `want` or any the system gives for 0: a free loopback port on both families, or undefined when this one is taken, avoided or unusable. The sockets stay open for the caller to close. */
  async function candidate (probes: Probe[], want: number): Promise<number | undefined> {
    const v4 = createServer()
    v4.unref()
    probes.push(v4)
    try {
      await listenOn(v4, want, '127.0.0.1')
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
        let found: number | undefined
        try {
          found = await candidate(probes, wanted(attempt))
          // Published before the probes close, so the browser's own check already holds the port while the broker still owns it: no listener the broker opens lands on it in between.
          if (found !== undefined) { port = found; judgedAt = now() }
        } finally {
          await Promise.all(probes.map(closeServer))
        }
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
      if (!unfit(port)) return port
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
