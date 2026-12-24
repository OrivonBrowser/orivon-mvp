// Which TCP ports each origin holds a listener on, so `web.embed`'s local
// pattern (ADR-0047) can be answered synchronously. `net.ts` registers a
// listener when `orivon.net.listen` succeeds and drops it from the
// resource's own teardown, which every close path reaches: the app's
// `close`, a revoked or narrowed grant, and a listener that failed. A
// `listenSecure` listener is also listed here with a reader of its facts, for
// `orivon://report`.

import type { BindScope, IpFamily } from '../../contracts/index.js'
import { principalKey } from '../policy/principal.js'
import { holdsIpv4Loopback } from './chosen-endpoint.js'
import type { TlsListenerReport, TlsServerFacts } from '../secure-listen-contracts.js'

/** A TLS listener as the registry keeps it: its facts are read each time the report asks, never copied. */
export interface SecureListenerEntry {
  readonly port: number
  readonly scope: BindScope
  readonly facts: () => TlsServerFacts
}

/** Which addresses a listener or socket holds its port on: the scope's own, or the one `address` it chose. */
export interface Opened { readonly family: IpFamily, readonly scope: BindScope, readonly address?: string | undefined }

/** Built once by ../index.ts and handed to both `net.ts` (writes) and `embed.ts` (reads). */
export interface ListenerRegistry {
  /**
   * Records `origin` (already canonical) as holding `port`; the returned function forgets it, and is safe to call twice. `end`, when given, ends this listener
   * (`endWhere`); it is never called once the listener is forgotten. `opened` omitted is IPv4 loopback.
   */
  readonly add: (origin: string, port: number, end?: () => void, opened?: Opened) => () => void
  /** Ends every listener recorded with an `end` for which `held(origin, port)` is true, each once: a listener that throws is skipped. Returns how many it called. */
  readonly endWhere: (held: (origin: string, port: number) => boolean) => number
  /** Whether `origin` holds `port` on `127.0.0.1`: what a page may load from there (`web.embed`, its media). A listener on IPv6 only, or on another chosen address, leaves it to whoever else holds it. */
  readonly holds: (origin: string, port: number) => boolean
  /** The scope at which `origin` holds `port` on `127.0.0.1`: `'local'` when it does at both. */
  readonly ownIpv4: (origin: string, port: number) => BindScope | undefined
  /**
   * Calls `listener(origin, port)` each time an origin stops holding a port
   * on IPv4, so a page shown from a listener that is gone can be closed
   * (ADR-0047). A listener that throws is skipped. Returns the unsubscribe.
   */
  readonly onLastForgotten: (listener: (origin: string, port: number) => void) => () => void
  /** Lists a TLS listener of `origin` (already canonical) for the report; the returned function forgets it, and is safe to call twice. */
  readonly addSecure: (origin: string, entry: SecureListenerEntry) => () => void
  /** The TLS listeners `origin` holds now, facts read live. Never throws: a string that is not an origin holds none. */
  readonly secureOf: (origin: string) => readonly TlsListenerReport[]
  /** The ports held now by the origins `owns` accepts, at either scope, in either IP version and by a TLS listener as by a plain one. */
  readonly portsOf: (owns: (origin: string) => boolean) => ReadonlySet<number>
  /** Calls `listener()` each time a port starts being held by an origin or stops being held by every origin. A listener that throws is skipped. Returns the unsubscribe. */
  readonly onChange: (listener: () => void) => () => void
}

export function createListenerRegistry (): ListenerRegistry {
  // Several holdings a port: an origin's IPv4 and IPv6 listeners, or a close
  // and a fresh listen on the same port that overlap.
  const ports = new Map<string, Map<number, Set<Opened>>>()
  const onIpv4 = (origin: string, port: number): readonly Opened[] => [...ports.get(origin)?.get(port) ?? []].filter((one) => holdsIpv4Loopback(one.family, one.address))

  const subscribers = new Set<(origin: string, port: number) => void>()
  const endings = new Set<{ readonly origin: string, readonly port: number, readonly end: () => void }>()
  const changes = new Set<() => void>()
  const secure = new Map<string, Set<SecureListenerEntry>>()

  function announce (origin: string, port: number): void {
    for (const listener of [...subscribers]) {
      try {
        listener(origin, port)
      } catch {
        // One subscriber failing must not keep the others from hearing it.
      }
    }
  }

  function changed (): void {
    for (const listener of [...changes]) {
      try {
        listener()
      } catch {
        // One subscriber failing must not keep the others from hearing it.
      }
    }
  }

  function add (origin: string, port: number, end?: () => void, opened: Opened = { family: 'ipv4', scope: 'local' }): () => void {
    const byPort = ports.get(origin) ?? new Map<number, Set<Opened>>()
    ports.set(origin, byPort)
    const holdings = byPort.get(port) ?? new Set<Opened>()
    byPort.set(port, holdings)
    // A copy, so that two holdings given the same object are two.
    const holding = { ...opened }
    holdings.add(holding)
    if (holdings.size === 1) changed()
    const ending = end === undefined ? undefined : { origin, port, end }
    if (ending !== undefined) endings.add(ending)
    let forgotten = false
    return () => {
      if (forgotten) return
      forgotten = true
      if (ending !== undefined) endings.delete(ending)
      holdings.delete(holding)
      const none = holdings.size === 0
      if (none && byPort.get(port) === holdings) byPort.delete(port)
      if (byPort.size === 0 && ports.get(origin) === byPort) ports.delete(origin)
      if (holdsIpv4Loopback(holding.family, holding.address) && onIpv4(origin, port).length === 0) announce(origin, port)
      if (none) changed()
    }
  }

  function addSecure (origin: string, entry: SecureListenerEntry): () => void {
    const entries = secure.get(origin) ?? new Set<SecureListenerEntry>()
    secure.set(origin, entries)
    entries.add(entry)
    return () => {
      entries.delete(entry)
      if (entries.size === 0 && secure.get(origin) === entries) secure.delete(origin)
    }
  }

  function secureOf (origin: string): readonly TlsListenerReport[] {
    const entries = secure.get(principalKey(origin) ?? origin)
    return entries === undefined ? [] : [...entries].map((entry) => ({ port: entry.port, scope: entry.scope, ...entry.facts() }))
  }

  return {
    add,
    addSecure,
    secureOf,
    endWhere: (held) => {
      let ended = 0
      for (const ending of [...endings]) {
        if (!endings.has(ending) || !held(ending.origin, ending.port)) continue
        ended += 1
        try {
          ending.end()
        } catch {
          // One listener that cannot be ended must not keep the others on a held port.
        }
      }
      return ended
    },
    holds: (origin, port) => onIpv4(origin, port).length > 0,
    ownIpv4: (origin, port) => {
      const own = onIpv4(origin, port)
      return own.some((one) => one.scope === 'local') ? 'local' : own[0]?.scope
    },
    portsOf: (owns) => new Set([...ports].flatMap(([origin, byPort]) => owns(origin) ? [...byPort.keys()] : [])),
    onLastForgotten: (listener) => {
      subscribers.add(listener)
      return () => { subscribers.delete(listener) }
    },
    onChange: (listener) => {
      changes.add(listener)
      return () => { changes.delete(listener) }
    }
  }
}
