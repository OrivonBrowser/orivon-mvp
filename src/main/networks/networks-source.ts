// The Available networks popup's one door: gathers what the nodes that run on this computer say (each installed node row, and the Nym tunnel), builds the view from it, notes a card or an
// integration that failed so a report can be about it, and moves a card's switch by the rows or the setting Integrations and Settings use for the same thing, so they never disagree.
// Electron-free: every source comes in.

import type { SettingValue } from '../settings/schema.js'
import type { SetResult } from '../settings/settings-store.js'
import type { NymState } from '../route/nym-status.js'
import type { TunnelKind } from '../route/route-state.js'
import type { TunnelDescription } from '../route/route-domain.js'
import type { IntegrationHealth } from '../../integrations/health.js'
import type { ProcessInfo } from '../verifier/process-supervisor.js'
import { LOG_AGAIN_MS } from '../diagnostics/problem-notes.js'
import { noteProblem, problemReportPath } from '../diagnostics/problem-hook.js'
import { typeWords } from '../integrations/install-refusals.js'
import { integrationNotes } from '../integrations/integration-problems.js'
import type { ProblemRow } from '../integrations/integration-problems.js'
import { problemOf } from './networks-problems.js'
import { buildNetworksView, dotOf } from './networks-view.js'
import type { Dot, IntegrationFacts, NetworkCard, NetworkFacts, NetworksView, NodeFacts, ProcessFacts } from './networks-view.js'

/** One process as `app.getAppMetrics()` reports it. */
export interface ProcessMetric {
  readonly pid: number
  readonly serviceName: string | undefined
  /** The process's own memory; undefined until it was read once. */
  readonly memoryKb: number | undefined
  /** Percent of one core since the last reading; undefined when this is a first one. */
  readonly cpuPercent: number | undefined
}

/** One network node that runs on this computer, as the registry and the integration host say it. */
export interface NodeRow {
  /** The row's id, `<origin>#<declarationId>`. */
  readonly id: string
  readonly name: string
  readonly summary?: string
  readonly iconUrl?: string
  readonly health: IntegrationHealth
  readonly on: boolean
  /** A row of "Load sites from" reads through the node. */
  readonly read: boolean
  /** Its host process, while one runs. */
  readonly processInfo?: ProcessInfo
  readonly shipped?: true
}

export interface NetworksEnv {
  readonly now?: () => number
  /** The nodes that run on this computer, as rows: each installed network node row that says it runs here. */
  readonly nodes: {
    readonly list: () => readonly NodeRow[]
    /** Sets the node `id` On or Off as its switch means it: the rows that read through it, or its own row when none does. False when the registry refused. */
    readonly use: (id: string, on: boolean) => boolean
    /** Whether a file of the registry cannot be used, so `use` would be refused: the nodes' cards hold their switches and say why. */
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
  /** The installed tunnels in use, and the switch of one: its row, on or off. */
  readonly installedTunnels?: {
    readonly list: () => readonly TunnelDescription[]
    readonly use: (tunnel: TunnelDescription, on: boolean) => boolean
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

export type NetworkSettingKey = 'network.nym.enabled' | 'network.route.kind' | 'network.tunnel.everywhere' | 'network.tunnel.nodes'

const WATCHED: ReadonlySet<string> = new Set<NetworkSettingKey>(['network.nym.enabled', 'network.route.kind', 'network.tunnel.everywhere', 'network.tunnel.nodes'])

/** What the Nym tunnel's process is called to Electron's metrics, for a process whose pid the supervisor could not give. */
const NYM_SERVICE = 'Orivon Nym tunnel'

/** The setting a card's switch writes, and the value `on` gives it: the same key Settings uses for the same thing. Only the Nym card has one: a node's switch moves rows (`NetworksEnv.nodes.use`). */
export function switchSetting (id: 'nym', on: boolean): { readonly key: string, readonly value: boolean } {
  switch (id) {
    case 'nym': return { key: 'network.nym.enabled', value: on }
  }
}

export interface NetworksSource {
  /** The popup's view, with each running process's memory and CPU. */
  readonly view: () => NetworksView
  /** Only the toolbar dot: nothing is measured. */
  readonly dot: () => Dot
  /** Where each card stands, for a bug report: the word on it, its tone and its switch, by the card's id (`nym` or a node row's id). Nothing is measured and no problem is noted. */
  readonly states: () => ReadonlyArray<Pick<NetworkCard, 'status' | 'tone' | 'on'> & { readonly id: string }>
  /** Where a report about a failure opens: the note main made when the view last said the card (a node's, or an integration's by its row id) failed, never one the caller names. Undefined for something that is neither. */
  readonly reportPath: (id: unknown) => string | undefined
  /** Moves a card's switch. False when the card cannot be switched now, or the setting refused the value. */
  readonly setSwitch: (id: unknown, on: unknown) => boolean
  /** Called whenever what a card or the dot says may have changed; returns the unsubscribe. */
  readonly onChange: (listener: () => void) => () => void
}

function processFactsOf (info: ProcessInfo | undefined, serviceName: string | undefined, metrics: readonly ProcessMetric[]): ProcessFacts | undefined {
  if (info === undefined) return undefined
  const metric = (info.pid === undefined ? undefined : metrics.find((candidate) => candidate.pid === info.pid)) ?? (info.pid === undefined ? serviceName === undefined ? undefined : metrics.find((candidate) => candidate.serviceName === serviceName) : undefined)
  return {
    startedAt: info.startedAt,
    ...(metric?.memoryKb === undefined ? {} : { memoryKb: metric.memoryKb }),
    ...(metric?.cpuPercent === undefined ? {} : { cpuPercent: metric.cpuPercent })
  }
}

/** The key of the tunnel the setting names; a value that is none reads as the build's own. */
function savedKind (value: SettingValue): TunnelKind {
  return typeof value === 'string' && value !== '' ? value : 'nym'
}

/** The tunnel a node goes through when the default tunnel is `kind`: its name, and what its peers see of it. */
function throughOf (kind: TunnelKind, integration: string | undefined, chosen: string | undefined): { readonly name: string, readonly seen: string } {
  if (chosen !== undefined) return { name: chosen, seen: chosen }
  if (kind === 'nym') return { name: 'Nym', seen: "Nym's exit" }
  if (kind === 'integration' && integration !== undefined) return { name: integration, seen: integration }
  return { name: 'your tunnel', seen: 'your tunnel' }
}

/** What the Nym card says when Nym is not the default: the default tunnel, and the tunnel integration that serves the sites that chose it. */
function insteadOf (kind: TunnelKind, integration: string | undefined, chosen: string | undefined): { readonly instead?: string, readonly alongside?: string } {
  if (chosen !== undefined) return { instead: `${chosen}, the tunnel you installed` }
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
    const tunnels = env.installedTunnels?.list() ?? []
    // The default tunnel's own name, when it is an installed one.
    const chosen = tunnels.find((tunnel) => tunnel.isDefault)?.name
    const through = env.nodesThroughTunnel() ? throughOf(kind, integration, chosen) : undefined
    const unusable = env.nodes.unusable?.() === true
    const nymProcess = processFactsOf(env.nym.processInfo(), NYM_SERVICE, metrics)
    return {
      now: now(),
      integrations: env.integrations?.list() ?? [],
      tunnels,
      nodes: env.nodes.list().map((row): NodeFacts => {
        const process = processFactsOf(row.processInfo, undefined, metrics)
        return {
          id: row.id,
          name: row.name,
          ...(row.summary === undefined ? {} : { summary: row.summary }),
          ...(row.iconUrl === undefined ? {} : { iconUrl: row.iconUrl }),
          health: row.health,
          on: row.on,
          read: row.read,
          started: row.processInfo !== undefined,
          ...(through === undefined ? {} : { through }),
          ...(process === undefined ? {} : { process }),
          ...(unusable ? { unusable: true as const } : {}),
          ...(row.shipped === true ? { shipped: true as const } : {})
        }
      }),
      nym: { enabled: env.settings.get('network.nym.enabled') === true, ...(env.settings.isHeld?.('network.nym.enabled') === true ? { held: true } : {}), inUse: kind === 'nym' || env.nym.usedByRoutes?.() === true, ...insteadOf(kind, integration, chosen), state: env.nym.state(), tunnels: env.nym.tunnels(), ...(nymProcess === undefined ? {} : { process: nymProcess }) }
    }
  }

  /** The note made for each card that failed in the view last built, and the words and time it was made at. A press on "Report this problem" names only the card. */
  const noted = new Map<string, { readonly id: string, readonly words: string, readonly at: number }>()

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

  /**
   * The view with the cards of the integrations that failed flagged once a report about each was noted; an integration that works again is forgotten. A node's card is noted as
   * an integration is, by its row's id with the health's reason, so the Integrations page's Health view and the popup share its one note. A node whose switch is Off is noted for nothing:
   * what it did while the person had it switched off is not a failure to report.
   */
  function noteIntegrations (read: NetworkFacts, view: NetworksView): NetworksView {
    const nodes = read.nodes.filter((node) => node.on).map((node): ProblemRow => ({ id: node.id, name: node.name, typeWords: typeWords('network-node'), health: node.health, ...(node.shipped === true ? { shipped: true as const } : {}) }))
    integrationNotes.sync([...read.integrations, ...nodes], read.now)
    // A tunnel with a card of its own is not listed a second time under the integrations that do not work; one waiting for its publisher's yes is, for the buttons that answer it.
    const carded = new Set((read.tunnels ?? []).map((tunnel) => tunnel.row))
    return { ...view, integrations: view.integrations.filter((card) => card.needsOk === true || !carded.has(card.id)).map((card) => integrationNotes.has(card.id) ? { ...card, canReport: true as const } : card) }
  }

  /** What the last change left: the dot, until a node or a switch changes. A push of every window reads it, so it is never built from the nodes again meanwhile (the light client's view can read a file). */
  let dot: Dot | undefined
  let watching = false
  const subscribe = (listener: () => void): (() => void) => {
    const stops = [
      env.nodes.onChange(listener),
      env.nym.onChange(listener),
      ...(env.nym.onRoutesChange === undefined ? [] : [env.nym.onRoutesChange(listener)]),
      ...(env.tunnel === undefined ? [] : [env.tunnel.onChange(listener)]),
      ...(env.integrations === undefined ? [] : [env.integrations.onChange(listener)]),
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
      return buildNetworksView(read).cards.map(({ id, status, tone, on }) => ({ id, status, tone, on }))
    },
    reportPath: (id) => id === 'nym' ? problemReportPath(noted.get(id)?.id) : integrationNotes.reportPath(env.installedTunnels?.list().find((tunnel) => tunnel.key === id)?.row ?? id),
    setSwitch: (id, on) => {
      if (typeof id !== 'string' || typeof on !== 'boolean') return false
      const card = buildNetworksView(facts([])).cards.find((candidate) => candidate.id === id)
      if (card === undefined || card.disabled) return false
      const tunnel = env.installedTunnels?.list().find((each) => each.key === id)
      if (tunnel !== undefined) return env.installedTunnels?.use(tunnel, on) === true
      if (id !== 'nym') return env.nodes.use(id, on)
      const change = switchSetting(id, on)
      return env.settings.set(change.key, change.value).ok
    },
    // The cached dot goes first, so a listener that reads it on this very change reads the new one.
    onChange: (listener) => subscribe(() => { dot = undefined; listener() })
  }
}
