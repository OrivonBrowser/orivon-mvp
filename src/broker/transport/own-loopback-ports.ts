// `CreateBrokerOptions['ownLoopbackPort']`: the loopback listeners Orivon runs
// itself, and those an installed integration's page declares, which `orivon.net` must
// not dial (policy/own-loopback.ts). Each source is read on every call, because nodes,
// route fronts and installed integrations come and go while the browser runs; the Nym
// SOCKS port and the SOCKS port of a tunnel integration are held node ports.

/** A range of loopback ports an installed integration's declaration says its page listens on, and the principal that declared it. */
export interface DeclaredListenRange {
  readonly principal: string
  readonly lo: number
  readonly hi: number
}

export interface OwnLoopbackSources {
  /** The ports the .eth verifier listens on: its own road's and one for each tunnel. */
  readonly verifier: () => ReadonlySet<number>
  /** The ports local nodes hold. */
  readonly nodes: () => ReadonlySet<number>
  /** The port ranges each installed integration's declaration lists for its page's listeners. Held for the declaring principal alone. */
  readonly declared: () => readonly DeclaredListenRange[]
  /** Whether a route front (an app's, a website's or a temporary tab's) listens on `port`. */
  readonly routeFront: (port: number) => boolean
}

/**
 * Whether `caller` may not dial `port` on this machine. Orivon's own listeners are refused to every caller. A port an installed integration's
 * declaration lists is refused to every caller but that integration, whatever grant the caller holds: a caller that names no principal is
 * refused it too.
 */
export function ownLoopbackPortCheck (sources: OwnLoopbackSources): (port: number, caller: string) => boolean {
  return (port, caller) => sources.verifier().has(port) || sources.nodes().has(port) || sources.routeFront(port) ||
    sources.declared().some((range) => port >= range.lo && port <= range.hi && range.principal !== caller)
}
