// The time between a node's host being started and its page taking the loopback port its declaration lists. The browser starts a background node at the moment web pages may load, so the first
// page the person opens can have another integration of the node's package (its reader) dial the port before the node's page listens there. That dial is held until the page does, and refused as
// ever when nothing brings the node up. Generic over the node: only what a declaration lists and what its host is doing are read. No Electron.
import { ofSamePackage, reachesThisComputer } from '../../broker/policy/own-loopback.js'
import type { Principal } from '../../broker/policy/principal.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { HostedCondition, LifetimeState } from '../../integrations/lifetime.js'
import { HELD_RANGE_PORTS, listenRangesOf } from '../verifier/page-node.js'
import type { RouteNet } from './route-net.js'

/**
 * How long a node may take to listen, counted from the last step of its host (its start, then its document up), and the longest one dial is held. Under the share of a mount's time a row of the
 * person's order gets beside a second one (22.5 s), so the walk still hears why the node could not serve. Provisional: a start takes one or two seconds on an ordinary computer.
 */
export const NODE_START_WAIT_MS = 20_000

/**
 * Where a node that does not listen stands: its host is `due` (it runs in the background and has not begun), being started, or up with its page still to listen; or it runs in the background and is
 * `stopped`, the browser or the node itself saying that it fails.
 */
export type NodeStage = 'due' | 'starting' | 'running' | 'stopped'

/** The stage of a node that does not listen, or none when nothing brings it up: it is off, or it sleeps until a call asks for it. */
export function nodeStageOf (host: { readonly runs: boolean, readonly condition: HostedCondition | undefined, readonly state: LifetimeState, readonly background: () => boolean }): NodeStage | undefined {
  if (!host.runs) return undefined
  if (host.condition !== undefined && host.condition.status !== 'starting') return host.background() ? 'stopped' : undefined
  if (host.state === 'starting' || host.state === 'running') return host.state
  return host.background() ? 'due' : undefined
}

export interface NodeStartsDeps {
  /** The registry's rows, read at every question. */
  readonly entries: () => ReadonlyArray<Pick<IntegrationEntry, 'principal' | 'declaration'>>
  readonly stageOf: (principal: Principal) => NodeStage | undefined
  /** Whether a listener of `principal` holds `port` now. */
  readonly listens: (principal: Principal, port: number) => boolean
  /** A node listens now that a dial was refused for want of; `since` is when the first was, so a load that failed from then on may have failed for that. Not called for a node no dial missed. */
  readonly onUp: (since: number) => void
  readonly log: (message: string) => void
  readonly now?: () => number
  readonly waitMs?: number
}

export interface NodeStarts {
  /** Reads the nodes again: called whenever a row, a host's state or a listener changes. */
  readonly settle: () => void
  /**
   * Whether a dial by `caller` to `port` on this computer, just refused, is worth making again: a node of its package lists the port and listens there, now or once it has started. False at once when no
   * such node is being brought up, and when `abandoned` ends or the node takes too long.
   */
  readonly up: (caller: Principal, port: number, abandoned?: AbortSignal) => Promise<boolean>
}

/** A port a node lists and does not hold. */
interface Missed {
  readonly principal: Principal
  readonly port: number
  readonly since: number
  stage: NodeStage
  /** When the host took the step it is at. */
  steppedAt: number
  /** The dials held for the port since it was first missed. */
  held: number
  /** When a dial was first refused, or given up, for want of the node. */
  refusedAt: number | undefined
  /** Whether the log says that this step of the host took too long. */
  saidLate: boolean
}

export function createNodeStarts (deps: NodeStartsDeps): NodeStarts {
  const now = deps.now ?? Date.now
  const waitMs = deps.waitMs ?? NODE_START_WAIT_MS
  const missed = new Map<string, Missed>()
  const waiting = new Set<() => void>()
  const keyOf = (principal: Principal, port: number): string => `${principal} ${String(port)}`

  /** The ports each integration lists, but for a range too wide to say which port its page takes. */
  const listed = (): Array<{ readonly principal: Principal, readonly port: number }> => deps.entries().flatMap(({ principal, declaration }) => principal === undefined
    ? []
    : listenRangesOf(declaration).filter(({ lo, hi }) => hi - lo < HELD_RANGE_PORTS).flatMap(({ lo, hi }) => Array.from({ length: hi - lo + 1 }, (_, at) => ({ principal: principal as Principal, port: lo + at }))))

  const settle = (): void => {
    const lacking = new Set<string>()
    let upSince: number | undefined
    for (const { principal, port } of listed()) {
      const key = keyOf(principal, port)
      const before = missed.get(key)
      if (deps.listens(principal, port)) {
        if (before === undefined) continue
        if (before.refusedAt !== undefined) upSince = Math.min(upSince ?? before.refusedAt, before.refusedAt)
        if (before.held > 0) deps.log(`[integration-host] ${principal} took port ${String(port)}: ${String(before.held)} connection${before.held === 1 ? '' : 's'} waited for it, ${String(Math.round(now() - before.since))} ms after it was first missed`)
        continue
      }
      const stage = deps.stageOf(principal)
      if (stage === undefined) continue
      lacking.add(key)
      if (before === undefined) missed.set(key, { principal, port, since: now(), stage, steppedAt: now(), held: 0, refusedAt: undefined, saidLate: false })
      else if (before.stage !== stage) Object.assign(before, { stage, steppedAt: now(), saidLate: false })
    }
    for (const key of [...missed.keys()]) if (!lacking.has(key)) missed.delete(key)
    for (const look of [...waiting]) look()
    if (upSince !== undefined) deps.onUp(upSince)
  }

  /** Whether one of `nodes` listens on `port`, now or once it has started; false when a dial is not to be held for them any longer. */
  const comesUp = async (nodes: readonly Principal[], port: number, abandoned: AbortSignal | undefined): Promise<boolean> => {
    const listening = (): boolean => nodes.some((principal) => deps.listens(principal, port))
    const starting = (): Missed[] => nodes.flatMap((principal) => missed.get(keyOf(principal, port)) ?? []).filter(({ stage }) => stage !== 'stopped')
    if (listening()) return true
    const [node] = starting()
    if (node === undefined || abandoned?.aborted === true) return false
    // A host that is due has not begun its time: only what this dial may be held for bounds it.
    const leftMs = waitMs - (node.stage === 'due' ? 0 : now() - node.steppedAt)
    if (leftMs <= 0) return false
    if (node.held === 0) deps.log(`[integration-host] a connection waits for ${node.principal}, which is starting, to take port ${String(port)}`)
    node.held += 1
    return await new Promise<boolean>((resolve) => {
      const end = (up: boolean): void => {
        clearTimeout(timer)
        waiting.delete(look)
        abandoned?.removeEventListener('abort', leave)
        resolve(up)
      }
      const look = (): void => {
        if (listening()) end(true)
        else if (starting().length === 0) end(false)
      }
      const leave = (): void => { end(false) }
      const timer = setTimeout(() => {
        if (!node.saidLate) deps.log(`[integration-host] ${node.principal} did not take port ${String(port)} in the ${String(waitMs / 1000)} s its start is given: a connection that waited for it is refused`)
        node.saidLate = true
        end(false)
      }, leftMs)
      waiting.add(look)
      abandoned?.addEventListener('abort', leave, { once: true })
    })
  }

  return {
    settle,
    up: async (caller, port, abandoned) => {
      const nodes = listed().filter((node) => node.port === port && node.principal !== caller && ofSamePackage(node.principal, caller)).map((node) => node.principal)
      if (nodes.length === 0) return false
      settle()
      if (await comesUp(nodes, port, abandoned)) return true
      for (const principal of nodes) {
        const node = missed.get(keyOf(principal, port))
        if (node !== undefined) node.refusedAt ??= now()
      }
      return false
    }
  }
}

/** Whether `error` is the refusal of a dial to a port of this computer nothing listens on. */
const nobodyListens = (error: unknown, host: string): boolean => (error as { platformCode?: unknown } | null)?.platformCode === 'ECONNREFUSED' && reachesThisComputer([host])

/**
 * `net` as the integration `caller` is given it, with a dial refused at a port of this computer made once more when `up` says the node it was for listens after all. `reaches` is the loopback rule of
 * the host's route: a port the route may not reach is refused whoever listens there, so nothing is waited for.
 */
export function dialNodesThatStart (net: RouteNet, caller: Principal, reaches: (port: number) => boolean, up: NodeStarts['up']): RouteNet {
  const again = async <T>({ host, port, signal }: { readonly host: string, readonly port: number, readonly signal?: AbortSignal }, dial: () => Promise<T>): Promise<T> => {
    try {
      return await dial()
    } catch (error) {
      if (!nobodyListens(error, host) || !reaches(port) || !await up(caller, port, signal)) throw error
      return await dial()
    }
  }
  return {
    ...net,
    connect: async (origin, options, way) => await again(options, async () => await net.connect(origin, options, way)),
    connectSecure: async (origin, options, way) => await again(options, async () => await net.connectSecure(origin, options, way))
  }
}
