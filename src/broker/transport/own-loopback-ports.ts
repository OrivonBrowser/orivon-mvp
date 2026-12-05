// `CreateBrokerOptions['ownLoopbackPort']`: the loopback listeners Orivon runs
// itself, and those an installed integration's page declares, which `orivon.net` must
// not dial (policy/own-loopback.ts). Each source is read on every call, because nodes,
// route fronts and installed integrations come and go while the browser runs; the Nym
// SOCKS port and the SOCKS port of a tunnel integration are held node ports.

/** A range of loopback ports an installed integration's declaration says its page holds, and the principal that holds it (`declaredListens` narrows what a declaration says to what it must hold). */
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
  /** The port ranges the installed integrations' declarations hold for their pages' listeners. A port is held for the principals whose ranges cover it, and for no other. */
  readonly declared: () => readonly DeclaredListenRange[]
  /** Whether a route front (an app's, a website's or a temporary tab's) listens on `port`. */
  readonly routeFront: (port: number) => boolean
}

/**
 * Whether `caller` may not dial or bind `port` on this machine. Orivon's own listeners are refused to every caller. A port an installed integration's
 * declaration holds is refused to every caller but the integrations whose ranges cover it, whatever grant the caller holds: a caller that names no
 * principal is refused it too. A port two declarations hold is open to both, so neither is kept off its own listener.
 */
export function ownLoopbackPortCheck (sources: OwnLoopbackSources): (port: number, caller: string) => boolean {
  return (port, caller) => sources.verifier().has(port) || sources.nodes().has(port) || sources.routeFront(port) || heldAgainst(sources.declared(), port, caller)
}

/** Whether a range covers `port` and none of the ranges that do is `caller`'s. */
function heldAgainst (ranges: readonly DeclaredListenRange[], port: number, caller: string): boolean {
  let covered = false
  for (const range of ranges) {
    if (port < range.lo || port > range.hi) continue
    if (range.principal === caller) return false
    covered = true
  }
  return covered
}
