// A local node that runs as an installed integration's page: the browser neither starts nor stops it. What it knows of it is what the integration declared and
// what the person decided about the integration: the loopback port the declaration listens on, and whether the integration is on. The page holds that port from
// its own start and runs the node at the first connection (the integration's own lifecycle), so asking for the node is connecting to the port, and `ensure` has
// nothing to wait for. Generic over the node: the code that names it is the caller's.

import { MIN_UNPRIVILEGED_PORT } from '../../broker/policy/canonical-host.js'
import { parsePortSpec } from '../../broker/policy/connect-patterns.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { LocalNodeState } from '../../protocols/local-node/protocol.js'
import type { LocalNodeSubsystem } from './local-node-subsystem.js'

/** The integration that answers a node's code, as far as its API is concerned. */
export interface DeclaredNode {
  readonly name: string
  /** The loopback port its declaration says it listens on. */
  readonly port: number
  /** Whether the person has the integration on. */
  readonly on: boolean
}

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

/** A range of loopback ports one installed integration's declaration says its page listens on. */
export interface DeclaredListen {
  /** The integration's principal, which declared the range: it and the other integrations of its origin (its package) may reach it through `orivon.net`, and no other caller (`broker/transport/own-loopback-ports.ts`). */
  readonly principal: string
  readonly lo: number
  readonly hi: number
}

/**
 * Every port range a row's declaration lists in `tcp.listen.local` or `tcp.listen.network`, with the principal of the row. A network listener answers on loopback too, so both
 * scopes hold. A pattern a listen grant could never carry (`*`, a port under 1024, one that does not parse) holds nothing. A row is read whatever its state, because the page may
 * start at any moment and what the declaration says is what it will hold: nothing here names a package or a port.
 */
export function declaredListens (entries: ReadonlyArray<Pick<IntegrationEntry, 'principal' | 'declaration'>>): readonly DeclaredListen[] {
  const found: DeclaredListen[] = []
  for (const { principal, declaration } of entries) {
    const listen = declaration?.capabilities?.net?.tcp?.listen
    if (principal === undefined || listen === undefined) continue
    for (const pattern of [...(listen.local ?? []), ...(listen.network ?? [])]) {
      const spec = typeof pattern === 'string' ? parsePortSpec(pattern.trim()) : null
      if (spec !== null && spec !== 'any' && spec.lo >= MIN_UNPRIVILEGED_PORT) found.push({ principal, lo: spec.lo, hi: spec.hi })
    }
  }
  return found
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
  return row === undefined || port === undefined ? undefined : { name: row.name, port, on: row.state === 'on' }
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
}

export interface PageNode extends LocalNodeSubsystem {
  /** Reads the node again, tells the listeners when what `state` or `endpoint` says changed, and answers whether it did. */
  refresh: () => boolean
}

const NOWHERE = 'http://127.0.0.1:0'

export function createPageNode (spec: PageNodeSpec): PageNode {
  const listeners = new Set<() => void>()
  const endpointListeners = new Set<() => void>()
  const endpoint = (): string => {
    const standIn = spec.standIn?.()
    if (standIn !== undefined) return standIn.endpoint
    const node = spec.node()
    return node === undefined ? NOWHERE : `http://127.0.0.1:${String(node.port)}`
  }
  const state = (): LocalNodeState => {
    if (spec.standIn?.() !== undefined) return { state: 'ready', peers: 0 }
    const disabled = spec.disabled?.()
    if (disabled !== undefined) return { state: 'off', reason: disabled }
    const node = spec.node()
    if (node === undefined) return { state: 'off', reason: spec.missing }
    return node.on ? { state: 'ready', peers: 0 } : { state: 'off', reason: `${node.name} is turned off in Integrations` }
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
    restart: async () => state(),
    state,
    processInfo: () => undefined,
    endpoint,
    // The files of a node that runs as a page are the page's own storage, out of the browser's reach: the page deletes its store itself when the browser tells it every space is retired (`OrivonIntegrationHost.onForget`, `cleared`).
    forget: async () => {},
    reconsider: () => { refresh() },
    verifierIdle: () => {},
    hold: () => {},
    held: () => false,
    recycle: () => {},
    onChange: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    onEndpointChange: (listener) => { endpointListeners.add(listener); return () => { endpointListeners.delete(listener) } },
    refresh
  }
}
