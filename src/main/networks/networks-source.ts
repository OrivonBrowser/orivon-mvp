// The Available networks popup's one door: gathers what the three nodes say (the IPFS
// node, the Swarm node, the Nym tunnel) and what the light client reports, builds the view from it, notes a card or an integration that failed so a report can be about it,
// and moves a card's switch by the setting Settings uses for the same thing, so the two never disagree. Electron-free:
// every source comes in.

import type { LocalNodeState } from '../../protocols/local-node/protocol.js'
import type { LoadRow } from '../../protocols/resolution/load-order.js'
import type { SettingValue } from '../settings/schema.js'
import type { SetResult } from '../settings/settings-store.js'
import type { NymState } from '../route/nym-status.js'
import type { TunnelKind } from '../route/route-state.js'
import type { ProcessInfo } from '../verifier/process-supervisor.js'
import type { LightClientView } from '../verifier/status-view.js'
import { LOG_AGAIN_MS } from '../diagnostics/problem-notes.js'
import { noteProblem, problemReportPath } from '../diagnostics/problem-hook.js'
import { nodeSwitchRuns } from '../integrations/builtins/network-nodes.js'
import { integrationNotes } from '../integrations/integration-problems.js'
import { problemOf } from './networks-problems.js'
import { buildNetworksView, dotOf, gnosisReading } from './networks-view.js'
import type { Dot, IntegrationFacts, NetworkCard, NetworkFacts, NetworkId, NetworksView, NodeFacts, ProcessFacts } from './networks-view.js'

/** One process as `app.getAppMetrics()` reports it. */
export interface ProcessMetric {
  readonly pid: number
  readonly serviceName: string | undefined
  readonly memoryKb: number
  /** Percent of one core since the last reading; undefined when this is a first one. */
  readonly cpuPercent: number | undefined
}

export interface LocalNodeSource {
  readonly state: () => LocalNodeState
  readonly processInfo: () => ProcessInfo | undefined
  readonly onChange: (listener: () => void) => () => void
}

export interface NetworksEnv {
  readonly now?: () => number
  /** The load order, which the registry of integrations holds: its rows, what the IPFS card reads of them, the way to give a node card's rows the one-choice source, and when it changes. */
  readonly loadOrder: {
    readonly rows: () => readonly LoadRow[]
    /** Whether the node is the source its network is read from and whether the network-only rows (gateways) are On, as the rows the integrations declare say it: the host's own answers. */
    readonly nodeSources: () => { readonly node: boolean, readonly gateways: boolean }
    /** Moves the rows of the record type the card `card` is named for, as the one-choice source of its node means them, and leaves every other row and the order as they are. False when the registry refused. */
    readonly useNodeCardSource: (card: NetworkId, source: 'node' | 'gateways') => boolean
    /** Sets the row that took over from the earlier row `from` (the id `rows` gives it) and leaves every other row and the order as they are. False while no row took over, or when the registry refused. */
    readonly useRowMode: (from: string, mode: 'on' | 'off') => boolean
    /** Whether a file of the registry cannot be used, so the changes above would be refused: the two nodes' cards hold their switches and say why. */
    readonly unusable?: () => boolean
    readonly onChange: (listener: () => void) => () => void
  }
  readonly settings: {
    readonly get: (key: NetworkSettingKey) => SettingValue
    readonly set: (key: string, value: unknown) => SetResult
    /** Whether this process is held to the setting's value (a private window that always goes through Nym). */
    readonly isHeld?: (key: NetworkSettingKey) => boolean
    readonly onChange: (listener: (change: { readonly key: string }) => void) => () => void
  }
  readonly lightClient: {
    readonly view: () => Pick<LightClientView, 'gnosis'>
    readonly forcedOff: () => boolean
    readonly onChange: (listener: () => void) => () => void
  }
  readonly ipfs: LocalNodeSource
  readonly swarm: LocalNodeSource
  /** Whether a key an earlier version left in plain hex is still on this computer: the Swarm node's card says so while it is. Left out: it never does. */
  readonly swarmPlainKeyLeft?: () => boolean
  /** What the verifier host has read from a local node, by the node's name. */
  readonly traffic: (node: 'ipfs-node' | 'swarm-node') => { readonly active: number, readonly bytes: number }
  readonly nym: {
    readonly state: () => NymState
    readonly tunnels: () => { readonly connecting: number, readonly ready: number }
    readonly processInfo: () => ProcessInfo | undefined
    readonly onChange: (listener: () => void) => () => void
    /** Whether any site, app or the whole browser goes through Nym; the tunnel chosen in Settings counts when this is left out. */
    readonly usedByRoutes?: () => boolean
    /** Called when what goes through Nym may have changed. Returns the removal. */
    readonly onRoutesChange?: (listener: () => void) => () => void
  }
  /**
   * The tunnel the routes send the default through and the tunnel integration that is active. Absent, or reading `undefined` before
   * the routes are published, the saved choice stands and no tunnel integration is known. A saved choice of the installed tunnel
   * reads as Nym here while none is active, as it does for the routes.
   */
  readonly tunnel?: {
    readonly defaultKind: () => TunnelKind | undefined
    readonly integrationName: () => string | undefined
    readonly onChange: (listener: () => void) => () => void
  }
  /** The installed integrations, with how each is doing (a row that is off reports so). Left out: no card of that kind is ever drawn. */
  readonly integrations?: {
    readonly list: () => readonly IntegrationFacts[]
    readonly onChange: (listener: () => void) => () => void
  }
  /** Whether the local nodes leave through the tunnel now, whatever puts them there: the person's setting, or a proxy of the system's own that applies while the whole browser is on the tunnel. A change redraws through the nodes' own changes. */
  readonly nodesThroughTunnel: () => boolean
  /** Reads `app.getAppMetrics()`; asked only when a popup is drawn. */
  readonly metrics: () => readonly ProcessMetric[]
}

export type NetworkSettingKey = 'web3.nodeLightClient' | 'web3.nodeLightClientCarried' | 'web3.lightClient' | 'network.nym.enabled' | 'network.route.kind' | 'network.tunnel.everywhere' | 'network.tunnel.nodes'

const WATCHED: ReadonlySet<string> = new Set<NetworkSettingKey>(['web3.nodeLightClient', 'network.nym.enabled', 'network.route.kind', 'network.tunnel.everywhere', 'network.tunnel.nodes'])

/** What each process is called to Electron's metrics, for a process whose pid the supervisor could not give. */
const SERVICE_NAMES: Readonly<Record<'ipfs' | 'swarm' | 'nym', string>> = {
  ipfs: 'Orivon IPFS node',
  swarm: 'Orivon Swarm node',
  nym: 'Orivon Nym tunnel'
}

/** Whether the order holds the row `id` and it is not Off: a card reads a row that is not in the order (its package is not in the registry, or its row not yet added) as Off, whatever the card is. */
const rowIsOn = (order: readonly LoadRow[], id: string): boolean => order.some((row) => row.id === id && row.mode !== 'off')

/** The earlier id of the load-order row the Swarm card's switch moves: the row of the package that took over from it (`NetworksEnv.loadOrder.useRowMode`). */
const SWARM_ROW = 'swarm-node'

/** The setting a card's switch writes, and the value `on` gives it: the same key Settings uses for the same thing. The two nodes' switches are no setting: they move rows of the load order (`NetworksEnv.loadOrder`). */
export function switchSetting (id: Exclude<NetworkId, 'ipfs' | 'swarm'>, on: boolean): { readonly key: string, readonly value: boolean } {
  switch (id) {
    case 'nym': return { key: 'network.nym.enabled', value: on }
  }
}

export function isNetworkId (value: unknown): value is NetworkId {
  return value === 'ipfs' || value === 'swarm' || value === 'nym'
}

export interface NetworksSource {
  /** The popup's view, with each running process's memory and CPU. */
  readonly view: () => NetworksView
  /** Only the toolbar dot: nothing is measured. */
  readonly dot: () => Dot
  /** Where each node stands, for a bug report: the word on its card, its tone and its switch, and Gnosis Chain's light client, which has no card. Nothing is measured and no problem is noted. */
  readonly states: () => ReadonlyArray<Pick<NetworkCard, 'status' | 'tone' | 'on'> & { readonly id: string }>
  /** Where a report about a failure opens: the note main made when the view last said the card (a node's, or an integration's by its row id) failed, never one the caller names. Undefined for something that is neither. */
  readonly reportPath: (id: unknown) => string | undefined
  /** Moves a card's switch. False when the card cannot be switched now, or the setting refused the value. */
  readonly setSwitch: (id: unknown, on: unknown) => boolean
  /** Called whenever what a card or the dot says may have changed; returns the unsubscribe. */
  readonly onChange: (listener: () => void) => () => void
}

function processFactsOf (info: ProcessInfo | undefined, serviceName: string, metrics: readonly ProcessMetric[]): ProcessFacts | undefined {
  if (info === undefined) return undefined
  const metric = (info.pid === undefined ? undefined : metrics.find((candidate) => candidate.pid === info.pid)) ?? (info.pid === undefined ? metrics.find((candidate) => candidate.serviceName === serviceName) : undefined)
  return {
    startedAt: info.startedAt,
    ...(metric === undefined ? {} : { memoryKb: metric.memoryKb }),
    ...(metric?.cpuPercent === undefined ? {} : { cpuPercent: metric.cpuPercent })
  }
}

/** The tunnel the setting names; anything else reads as Nym, the built-in one. */
function savedKind (value: SettingValue): TunnelKind {
  return value === 'socks5' || value === 'integration' ? value : 'nym'
}

/** The tunnel a node goes through when the default tunnel is `kind`: its name, and what its peers see of it. */
function throughOf (kind: TunnelKind, integration: string | undefined): { readonly name: string, readonly seen: string } {
  if (kind === 'nym') return { name: 'Nym', seen: "Nym's exit" }
  if (kind === 'integration' && integration !== undefined) return { name: integration, seen: integration }
  return { name: 'your tunnel', seen: 'your tunnel' }
}

/** What the Nym card says when Nym is not the default: the default tunnel, and the tunnel integration that serves the sites that chose it. */
function insteadOf (kind: TunnelKind, integration: string | undefined): { readonly instead?: string, readonly alongside?: string } {
  if (kind === 'nym') return integration === undefined ? {} : { alongside: integration }
  if (kind === 'integration') return { instead: integration === undefined ? 'the tunnel you installed' : `${integration}, the tunnel you installed` }
  return integration === undefined ? {} : { alongside: integration }
}

export function createNetworksSource (env: NetworksEnv): NetworksSource {
  const now = env.now ?? Date.now

  function facts (metrics: readonly ProcessMetric[]): NetworkFacts {
    // The nodes run through the tunnel while the whole browser is on it and the person asked them to follow (ADR-0087), or a proxy of the system's own applies; the card says the route they have, whatever put them there.
    const integration = env.tunnel?.integrationName()
    const kind = env.tunnel?.defaultKind() ?? savedKind(env.settings.get('network.route.kind'))
    const through = env.nodesThroughTunnel() ? throughOf(kind, integration) : undefined
    const node = (source: LocalNodeSource, traffic: 'ipfs-node' | 'swarm-node', serviceName: string): NodeFacts => {
      const process = processFactsOf(source.processInfo(), serviceName, metrics)
      return { state: source.state(), traffic: env.traffic(traffic), ...(through === undefined ? {} : { through }), ...(process === undefined ? {} : { process }) }
    }
    const order = env.loadOrder.rows()
    const sources = env.loadOrder.nodeSources()
    const nymProcess = processFactsOf(env.nym.processInfo(), SERVICE_NAMES.nym, metrics)
    return {
      now: now(),
      integrations: env.integrations?.list() ?? [],
      lightClient: { view: env.lightClient.view(), enabled: nodeSwitchRuns(env.settings), forcedOff: env.lightClient.forcedOff() },
      ipfs: { ...node(env.ipfs, 'ipfs-node', SERVICE_NAMES.ipfs), enabled: sources.node, gatewaysOn: sources.gateways, ...(env.loadOrder.unusable?.() === true ? { unusable: true } : {}) },
      swarm: { ...node(env.swarm, 'swarm-node', SERVICE_NAMES.swarm), enabled: rowIsOn(order, SWARM_ROW), ...(env.swarmPlainKeyLeft?.() === true ? { plainKeyLeft: true } : {}), ...(env.loadOrder.unusable?.() === true ? { unusable: true } : {}) },
      nym: { enabled: env.settings.get('network.nym.enabled') === true, ...(env.settings.isHeld?.('network.nym.enabled') === true ? { held: true } : {}), inUse: kind === 'nym' || env.nym.usedByRoutes?.() === true, ...insteadOf(kind, integration), state: env.nym.state(), tunnels: env.nym.tunnels(), ...(nymProcess === undefined ? {} : { process: nymProcess }) }
    }
  }

  /** The note made for each card that failed in the view last built, and the words and time it was made at. A press on "Report this problem" names only the card. */
  const noted = new Map<NetworkId, { readonly id: string, readonly words: string, readonly at: number }>()

  /**
   * Notes every card that failed, and forgets the note of one that did not: only what the person is shown is noted. A failure
   * that goes on is noted again once a minute, not on every draw, so the note's count says how long it lasted and not how
   * often the popup was redrawn.
   */
  function noteFailures (read: NetworkFacts, view: NetworksView): void {
    for (const card of view.cards) {
      const problem = problemOf(card, read)
      const earlier = noted.get(card.id)
      if (problem === undefined) { noted.delete(card.id); continue }
      const words = `${problem.area} ${problem.summary}`
      if (earlier?.words === words && read.now - earlier.at < LOG_AGAIN_MS) continue
      const id = noteProblem(problem)
      if (id === undefined) noted.delete(card.id)
      else noted.set(card.id, { id, words, at: read.now })
    }
  }

  /** The view with the cards of the integrations that failed flagged once a report about each was noted; an integration that works again is forgotten. */
  function noteIntegrations (read: NetworkFacts, view: NetworksView): NetworksView {
    integrationNotes.sync(read.integrations, read.now)
    return { ...view, integrations: view.integrations.map((card) => integrationNotes.has(card.id) ? { ...card, canReport: true as const } : card) }
  }

  /** What the last change left: the dot, until a node or a switch changes. A push of every window reads it, so it is never built from the nodes again meanwhile (the light client's view can read a file). */
  let dot: Dot | undefined
  let watching = false
  const subscribe = (listener: () => void): (() => void) => {
    const stops = [
      env.lightClient.onChange(listener),
      env.ipfs.onChange(listener),
      env.swarm.onChange(listener),
      env.nym.onChange(listener),
      ...(env.nym.onRoutesChange === undefined ? [] : [env.nym.onRoutesChange(listener)]),
      ...(env.tunnel === undefined ? [] : [env.tunnel.onChange(listener)]),
      ...(env.integrations === undefined ? [] : [env.integrations.onChange(listener)]),
      env.loadOrder.onChange(listener),
      env.settings.onChange(({ key }) => { if (WATCHED.has(key)) listener() })
    ]
    return () => { for (const stop of stops) stop() }
  }

  return {
    view: () => {
      const read = facts(env.metrics())
      const view = buildNetworksView(read)
      noteFailures(read, view)
      return noteIntegrations(read, view)
    },
    dot: () => {
      // Watching starts with the first read, once Nym and the rest are there to be watched, and then lasts.
      if (!watching) { watching = true; subscribe(() => { dot = undefined }) }
      if (dot === undefined) {
        const view = buildNetworksView(facts([]))
        dot = dotOf(view.cards, view.integrations)
      }
      return dot
    },
    states: () => {
      const read = facts([])
      return [...buildNetworksView(read).cards.map(({ id, status, tone, on }) => ({ id, status, tone, on })), gnosisReading(read.lightClient)]
    },
    reportPath: (id) => isNetworkId(id) ? problemReportPath(noted.get(id)?.id) : integrationNotes.reportPath(id),
    setSwitch: (id, on) => {
      if (!isNetworkId(id) || typeof on !== 'boolean') return false
      const card = buildNetworksView(facts([])).cards.find((candidate) => candidate.id === id)
      if (card === undefined || card.disabled) return false
      if (id === 'ipfs') return env.loadOrder.useNodeCardSource(id, on ? 'node' : 'gateways')
      if (id === 'swarm') return env.loadOrder.useRowMode(SWARM_ROW, on ? 'on' : 'off')
      const change = switchSetting(id, on)
      return env.settings.set(change.key, change.value).ok
    },
    // The cached dot goes first, so a listener that reads it on this very change reads the new one.
    onChange: (listener) => subscribe(() => { dot = undefined; listener() })
  }
}
