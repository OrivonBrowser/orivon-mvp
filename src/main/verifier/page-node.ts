// A local node that runs as an installed integration's page: the browser neither starts nor stops it. What it knows of it is what the integration declared and
// what the person decided about the integration: the loopback port the declaration listens on, and whether the integration is on. The page holds that port from
// its own start and runs the node at the first connection (the integration's own lifecycle), so asking for the node is connecting to the port, and `ensure` has
// nothing to wait for. Generic over the node: the code that names it is the caller's.

import { MIN_UNPRIVILEGED_PORT } from '../../broker/policy/canonical-host.js'
import { parsePortSpec } from '../../broker/policy/connect-patterns.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { LocalNodeState } from '../../protocols/local-node/protocol.js'

/** The integration that answers a node's code, as far as its API is concerned. */
export interface DeclaredNode {
  readonly name: string
  /** The loopback port its declaration says it listens on. */
  readonly port: number
  /** Whether the person has the integration on. */
  readonly on: boolean
  /** The integration's principal, which the listeners of a port are told apart by; a row with none is never asked who listens. */
  readonly principal?: string
}

/** Who listens on a node's port now: the node's own page, another principal (the page then cannot take it), nobody (the page has not taken it yet), or the node's page on another port, a program outside the browser holding the declared one. */
export type PortHolder = 'page' | 'other' | 'nobody' | { readonly movedTo: number }

const FIRST_PORT = /^\s*(\d{1,5})/u

/** The first loopback port a declaration lists in `tcp.listen.local`, or none. */
export function declaredLoopbackPort (entry: Pick<IntegrationEntry, 'declaration'>): number | undefined {
  const declaration = entry.declaration
  if (declaration?.type !== 'network-node') return undefined
  for (const pattern of declaration.capabilities?.net?.tcp?.listen?.local ?? []) {
    const port = Number(FIRST_PORT.exec(pattern)?.[1])
    if (Number.isInteger(port) && port >= 1024 && port <= 65_535) return port
  }
  return undefined
}

/** A range of loopback ports one installed integration's declaration holds against a dial for its page; a bind reads none of it (a declaration holds nothing for a bind). */
export interface DeclaredListen {
  /** The integration's principal, which declared the range: it, the other integrations of its origin (its package) and any other whose range covers the same port may dial it through `orivon.net`, and no other caller (`broker/transport/own-loopback-ports.ts`). */
  readonly principal: string
  readonly lo: number
  readonly hi: number
}

/** The most ports a declared range holds against a dial from the declaration alone; a wider one holds only the ports its integration listens on. Provisional: what a node declares is a port or a few. */
export const HELD_RANGE_PORTS = 16

const NO_PORTS: ReadonlySet<number> = new Set()

/** The ranges a declaration lists in `tcp.listen.local` and `tcp.listen.network` as written, whatever `HELD_RANGE_PORTS` would hold of them. */
export function listenRangesOf (declaration: Pick<IntegrationEntry, 'declaration'>['declaration']): ReadonlyArray<{ readonly lo: number, readonly hi: number }> {
  const listen = declaration?.capabilities?.net?.tcp?.listen
  if (listen === undefined) return []
  return [...(listen.local ?? []), ...(listen.network ?? [])].flatMap((pattern) => {
    const spec = typeof pattern === 'string' ? parsePortSpec(pattern.trim()) : null
    return spec === null || spec === 'any' || spec.lo < MIN_UNPRIVILEGED_PORT ? [] : [{ lo: spec.lo, hi: spec.hi }]
  })
}

/**
 * The port ranges the rows' declarations hold against a dial, with the principal of the row. A row's `tcp.listen.local` and `tcp.listen.network` both count, because a network listener answers on loopback
 * too. A pattern a listen grant could never carry (`*`, a port under 1024, one that does not parse) holds nothing. A row is read whatever its state, because the page may start at any
 * moment and what the declaration says is what it will hold, with two bounds so a declaration cannot keep the machine's other ports from the other principals: a range of more than
 * `HELD_RANGE_PORTS` ports holds only the ports its integration listens on now (`listensNow`), and a port that several declarations hold goes to those of them that listen on it now, or to
 * all of them while none does. Declarations of different origins may overlap (an install does not refuse it), so each range of a principal stays whole until another principal listens on a port of it:
 * that port is then the listener's and its package's alone, and the other's dial to it is answered as a closed port (`ECONNREFUSED`). A bind reads none of this, since a declaration holds nothing for a bind: the other's bind of that port is answered as a port something else holds (`EADDRINUSE`) because the listener really runs there (`takenPorts`, `broker/capabilities/net-bind-grant.ts`). Nothing here names a package or a port.
 */
export function declaredListens (entries: ReadonlyArray<Pick<IntegrationEntry, 'principal' | 'declaration'>>, listensNow: (principal: string) => ReadonlySet<number> = () => NO_PORTS): readonly DeclaredListen[] {
  /** The principals that claim each port, in the order the rows name them. */
  const claims = new Map<number, Set<string>>()
  const claim = (port: number, principal: string): void => { claims.set(port, (claims.get(port) ?? new Set<string>()).add(principal)) }
  for (const { principal, declaration } of entries) {
    if (principal === undefined) continue
    for (const spec of listenRangesOf(declaration)) {
      if (spec.hi - spec.lo < HELD_RANGE_PORTS) {
        for (let port = spec.lo; port <= spec.hi; port++) claim(port, principal)
      } else {
        for (const port of listensNow(principal)) if (port >= spec.lo && port <= spec.hi) claim(port, principal)
      }
    }
  }
  const kept = new Map<string, number[]>()
  for (const [port, claimants] of claims) {
    const listening = [...claimants].filter((principal) => listensNow(principal).has(port))
    for (const principal of listening.length > 0 ? listening : claimants) kept.set(principal, [...kept.get(principal) ?? [], port])
  }
  return [...kept].flatMap(([principal, ports]) => rangesOf(ports.sort((a, b) => a - b)).map(([lo, hi]) => ({ principal, lo, hi })))
}

/**
 * `declaredListens` over what the running browser holds now: the registry's rows and the ports each integration listens on at the broker. The one reading the broker's check of a dial and every random port pick of
 * the browser (`loopback-port.ts`) go by, so a port one refuses to a page is a port the other never hands out. A registry or a broker that is not up holds nothing; `sources` is read at each call.
 */
export function declaredListensOf (sources: {
  readonly integrations?: { readonly entries: () => ReadonlyArray<Pick<IntegrationEntry, 'principal' | 'declaration'>> } | undefined
  readonly broker?: { readonly app: { readonly listenPortsSync: (principal: string) => ReadonlySet<number> } } | undefined
}): readonly DeclaredListen[] {
  return declaredListens(sources.integrations?.entries() ?? [], (principal) => sources.broker?.app.listenPortsSync(principal) ?? NO_PORTS)
}

/** Sorted ports as the runs of consecutive ones. */
function rangesOf (ports: readonly number[]): ReadonlyArray<readonly [number, number]> {
  const runs: Array<[number, number]> = []
  for (const port of ports) {
    const last = runs[runs.length - 1]
    if (last !== undefined && port === last[1] + 1) last[1] = port
    else runs.push([port, port])
  }
  return runs
}

/**
 * The installed node that answers `code`, in the person's order, that declares a loopback port: a row the browser carries has none, since it runs no page
 * of its own for the node. The first row that is on wins, else the first row, so a node the person turned off is still named.
 */
export function declaredNodeOf (entries: readonly IntegrationEntry[], code: string): DeclaredNode | undefined {
  const rows = entries
    .filter((entry) => entry.type === 'network-node' && entry.key === code && !entry.builtIn && declaredLoopbackPort(entry) !== undefined)
    .sort((a, b) => a.order - b.order)
  const row = rows.find((entry) => entry.state === 'on') ?? rows[0]
  const port = row === undefined ? undefined : declaredLoopbackPort(row)
  return row === undefined || port === undefined ? undefined : { name: row.name, port, on: row.state === 'on', ...(row.principal === undefined ? {} : { principal: row.principal }) }
}

/** Who listens on `port` now, read from the broker's listeners: undefined while the broker is not up, which leaves the node as ready as it is on. */
export function portHolderOf (broker: { readonly listenPortsSync: (principal: string) => ReadonlySet<number>, readonly listenedPortsSync: () => ReadonlySet<number>, readonly movedPortSync?: (principal: string, port: number) => number | undefined } | undefined, principal: string, port: number): PortHolder | undefined {
  if (broker === undefined) return undefined
  const movedTo = broker.movedPortSync?.(principal, port)
  if (movedTo !== undefined && broker.listenPortsSync(principal).has(movedTo)) return { movedTo }
  if (broker.listenPortsSync(principal).has(port)) return 'page'
  return broker.listenedPortsSync().has(port) ? 'other' : 'nobody'
}

/**
 * Where a node's API port stands at the broker, in the closed words a package's section of the bug report states it with: `held` when the node's own page listens on it, `taken` when another integration's page does (the node
 * cannot start), `not-held` when no integration's page does. `not-held` is not "free": the broker sees only the listeners of integrations' pages, so a program outside the browser may hold the port, the page not have
 * been given it yet or not have taken it; the page's condition says which refusal it met. `moved` when the node's page listens on another port, a program outside the browser holding the declared one.
 */
export const API_PORT_WORDS = ['held', 'taken', 'not-held', 'moved'] as const
export type ApiPortWord = typeof API_PORT_WORDS[number]

/** `holder` as the word the report states, or none while the broker is not up. */
export function apiPortWordOf (holder: PortHolder | undefined): ApiPortWord | undefined {
  if (typeof holder === 'object') return 'moved'
  return holder === 'page' ? 'held' : holder === 'other' ? 'taken' : holder === 'nobody' ? 'not-held' : undefined
}

export interface PageNodeSpec {
  /** The installed node now, read at every ask. */
  readonly node: () => DeclaredNode | undefined
  /** Why the node must not be used in this build or by the person's choice, in words, or undefined. */
  readonly disabled?: () => string | undefined
  /** What the person reads when no installed integration declares the node. */
  readonly missing: string
  /** A test build's stand-in: a server that answers as the node, ready at this endpoint, with nothing installed. */
  readonly standIn?: () => { readonly endpoint: string } | undefined
  /**
   * Who listens on `port` now, for the principal the row has. The node is ready only while its own page does: a port held by another principal is a node that cannot start, and
   * one nobody holds is a node whose page has not taken it, so nothing is sent to the port as to the node. Omitted, or answering undefined, the node is ready while it is on.
   */
  readonly holder?: (principal: string, port: number) => PortHolder | undefined
}

/**
 * A local node as the rest of the shell reaches it: ask for it (`ensure`), read what it is doing, and tell it the verifier host went to sleep. No node runs in a process of the browser's own, so it has no process to
 * restart, hold or forget: the page starts it at its first connection and deletes what it kept itself when the browser tells it every space is retired (`OrivonIntegrationHost.onForget`, `cleared`).
 */
export interface PageNode {
  /** A mount needs the node: answers its state. Starts nothing, since the node's page starts it at its first connection. */
  ensure: () => Promise<LocalNodeState>
  /** What the node is doing; off while the integration is not installed or turned off. */
  state: () => LocalNodeState
  /** The node's API origin, `http://127.0.0.1:<port>`: the port its page listens on, which is the declared one unless a program outside the browser holds that. */
  endpoint: () => string
  /** Whether the node's spec names a stand-in now (`PageNodeSpec.standIn`), which a package gives only in a test build. */
  standsIn: () => boolean
  /** The person's switch for the node changed: reads it again, so a node that must not run says why. */
  reconsider: () => void
  /** The verifier host went to sleep: no process of the browser's own sleeps with it, so this does nothing. */
  verifierIdle: () => void
  /** What decides the node's arguments or route changed: no process of the browser's own is stopped and started again, so this does nothing. */
  recycle: () => void
  /** Called whenever what `state` says may have changed; returns the unsubscribe. */
  onChange: (listener: () => void) => () => void
  /**
   * Called when the node's endpoint changed, because its port was taken: whoever fixed the old one in place (the
   * verifier host holds it for as long as it runs) starts afresh. Returns the unsubscribe.
   */
  onEndpointChange: (listener: () => void) => () => void
  /** Reads the node again, tells the listeners when what `state` or `endpoint` says changed, and answers whether it did. */
  refresh: () => boolean
}

/** The endpoint a node reports while no installed integration declares it: a port nothing listens on. */
const NOWHERE = 'http://127.0.0.1:0'

export function createPageNode (spec: PageNodeSpec): PageNode {
  const listeners = new Set<() => void>()
  const endpointListeners = new Set<() => void>()
  const endpoint = (): string => {
    const standIn = spec.standIn?.()
    if (standIn !== undefined) return standIn.endpoint
    const node = spec.node()
    if (node === undefined) return NOWHERE
    const holder = !node.on || node.principal === undefined ? undefined : spec.holder?.(node.principal, node.port)
    return `http://127.0.0.1:${String(typeof holder === 'object' ? holder.movedTo : node.port)}`
  }
  const state = (): LocalNodeState => {
    if (spec.standIn?.() !== undefined) return { state: 'ready', peers: 0 }
    const disabled = spec.disabled?.()
    if (disabled !== undefined) return { state: 'off', reason: disabled }
    const node = spec.node()
    if (node === undefined) return { state: 'off', reason: spec.missing }
    if (!node.on) return { state: 'off', reason: `${node.name} is turned off in Integrations` }
    const holder = node.principal === undefined ? undefined : spec.holder?.(node.principal, node.port)
    if (holder === 'other') return { state: 'failed', reason: `port ${String(node.port)} is held by another program or integration, so ${node.name} cannot take it` }
    return holder === 'nobody' ? { state: 'starting' } : { state: 'ready', peers: 0 }
  }
  let seen = JSON.stringify([endpoint(), state()])
  const refresh = (): boolean => {
    const was = seen
    seen = JSON.stringify([endpoint(), state()])
    if (seen === was) return false
    for (const listener of [...listeners]) listener()
    if (JSON.parse(was)[0] !== JSON.parse(seen)[0]) for (const listener of [...endpointListeners]) listener()
    return true
  }
  return {
    ensure: async () => state(),
    state,
    endpoint,
    standsIn: () => spec.standIn?.() !== undefined,
    reconsider: () => { refresh() },
    verifierIdle: () => {},
    recycle: () => {},
    onChange: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    onEndpointChange: (listener) => { endpointListeners.add(listener); return () => { endpointListeners.delete(listener) } },
    refresh
  }
}
