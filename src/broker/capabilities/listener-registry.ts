// Which TCP ports each origin holds a listener on, so `web.embed`'s local
// pattern (ADR-0047) can be answered synchronously. `net.ts` registers a
// listener when `orivon.net.listen` succeeds and drops it from the
// resource's own teardown, which every close path reaches: the app's
// `close`, a revoked or narrowed grant, and a listener that failed. A
// `listenSecure` listener is also listed here with a reader of its facts, for
// `orivon://report`.

import type { BindScope } from '../../contracts/index.js'
import { isolationKeyFromUrl } from '../policy/origin.js'
import type { TlsListenerReport, TlsServerFacts } from '../secure-listen-contracts.js'

/** A TLS listener as the registry keeps it: its facts are read each time the report asks, never copied. */
export interface SecureListenerEntry {
  readonly port: number
  readonly scope: BindScope
  readonly facts: () => TlsServerFacts
}

/** Built once by ../index.ts and handed to both `net.ts` (writes) and `embed.ts` (reads). */
export interface ListenerRegistry {
  /** Records `origin` (already canonical) as holding `port`; the returned function forgets it, and is safe to call twice. */
  readonly add: (origin: string, port: number) => () => void
  readonly holds: (origin: string, port: number) => boolean
  /** Whether an origin other than `origin` holds `port`. */
  readonly heldByOther: (origin: string, port: number) => boolean
  /** Every port an origin other than `origin` holds. */
  readonly heldByOthers: (origin: string) => ReadonlySet<number>
  /**
   * Calls `listener(origin, port)` each time the count for a port reaches
   * zero, so a page shown from a listener that is gone can be closed
   * (ADR-0047). A listener that throws is skipped. Returns the unsubscribe.
   */
  readonly onLastForgotten: (listener: (origin: string, port: number) => void) => () => void
  /** Lists a TLS listener of `origin` (already canonical) for the report; the returned function forgets it, and is safe to call twice. */
  readonly addSecure: (origin: string, entry: SecureListenerEntry) => () => void
  /** The TLS listeners `origin` holds now, facts read live. Never throws: a string that is not an origin holds none. */
  readonly secureOf: (origin: string) => readonly TlsListenerReport[]
}

export function createListenerRegistry (): ListenerRegistry {
  // A count per port, not a flag: the operating system will not bind one
  // port twice, but a close and a fresh listen on the same port can overlap.
  const ports = new Map<string, Map<number, number>>()

  const subscribers = new Set<(origin: string, port: number) => void>()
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

  function add (origin: string, port: number): () => void {
    const byPort = ports.get(origin) ?? new Map<number, number>()
    ports.set(origin, byPort)
    byPort.set(port, (byPort.get(port) ?? 0) + 1)
    let forgotten = false
    return () => {
      if (forgotten) return
      forgotten = true
      const left = (byPort.get(port) ?? 1) - 1
      if (left > 0) {
        byPort.set(port, left)
        return
      }
      byPort.delete(port)
      if (byPort.size === 0 && ports.get(origin) === byPort) ports.delete(origin)
      announce(origin, port)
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
    const entries = secure.get(isolationKeyFromUrl(origin) ?? origin)
    return entries === undefined ? [] : [...entries].map((entry) => ({ port: entry.port, scope: entry.scope, ...entry.facts() }))
  }

  return {
    add,
    addSecure,
    secureOf,
    holds: (origin, port) => ports.get(origin)?.has(port) === true,
    heldByOther: (origin, port) => [...ports].some(([holder, held]) => holder !== origin && held.has(port)),
    heldByOthers: (origin) => new Set([...ports].flatMap(([holder, held]) => holder === origin ? [] : [...held.keys()])),
    onLastForgotten: (listener) => {
      subscribers.add(listener)
      return () => { subscribers.delete(listener) }
    }
  }
}
