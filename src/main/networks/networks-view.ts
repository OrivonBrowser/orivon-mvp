// What the Available networks popup shows: one card per network node that runs on this computer (each installed row that says it runs here, whoever made it), one per installed tunnel in use and one for
// the Nym tunnel, in words, and under them a card for each installed integration (and the built-in Account) that is failing or waits for the person. Pure: the facts come in (networks-source.ts
// gathers them), nothing here reads a process, a setting or a clock.

import type { IntegrationHealth } from '../../integrations/health.js'
import { rowOf } from '../integrations/builtins/marks.js'
import { tunnelsSource } from '../integrations/builtins/tunnels.js'
import { LOAD_ORDER_PLACE } from '../../protocols/resolution/load-order.js'
import type { NymState } from '../route/nym-status.js'
import type { TunnelDescription } from '../route/route-domain.js'

/** `nym`, the key of an installed tunnel, or the id of the row of a node that runs on this computer. */
export type NetworkId = string
export type StatusWord = 'Running' | 'Starting' | 'Syncing' | 'Asleep' | 'Off' | 'Not running' | 'Needs setup' | 'Needs your OK'
/** How a card counts toward the toolbar dot, and how its status is coloured: `ok` runs, `busy` starts or syncs, `bad` failed while switched on, `idle` is none of those. */
export type Tone = 'ok' | 'busy' | 'bad' | 'idle'
export type Dot = 'green' | 'amber' | 'red' | 'none'

export interface Metric {
  readonly label: string
  readonly value: string
}

export interface NetworkCard {
  readonly id: NetworkId
  readonly name: string
  readonly status: StatusWord
  readonly tone: Tone
  /** The switch: where it stands, and whether it can be moved. */
  readonly on: boolean
  readonly disabled: boolean
  /** Under the status: why the node is off, or that it sleeps until a page needs it. */
  readonly note?: string
  /** What the node does for the person, in one sentence: its package's summary, none when the package says none. */
  readonly does: string
  /** The id of the bundled mark of the service the node is (the file the renderer bundles for it); absent for a card with none. */
  readonly icon?: string
  /** The icon main vetted for an installed node, as a `data:` URL; absent for a node whose files name none, or whose icon failed. */
  readonly iconUrl?: string
  /** Only the rows known: a node that does not run has no memory to show. */
  readonly metrics: readonly Metric[]
}

/** An integration that does not work now, an installed one or the built-in Account: the one card the popup gives it, with a button into the Integrations page. */
export interface IntegrationCard {
  /** The row's id, `<origin>#<declarationId>` or `builtin:<name>`. */
  readonly id: string
  readonly name: string
  /** What it is, in the words the install question uses: `Ethereum node`, `tunnel`. */
  readonly typeWords: string
  /** `Failing: did not answer 3 times`, `Needs setup: no Bitcoin node`, or, for one Orivon could not start, the reason alone. */
  readonly state: string
  /** `bad` for a failing integration, `busy` for one that waits for the person or that Orivon could not start. */
  readonly tone: 'bad' | 'busy'
  /** Set while the integration is stopped until the person accepts its publisher: the card then offers Review and Remove in place of the button into the Integrations page. */
  readonly needsOk?: true
  /** Set by the source once a report about this failure was noted: the card then offers Report this problem. */
  readonly canReport?: true
  /** The id of the bundled mark of a built-in row (`NewBuiltIn.icon`); an installed integration has none. */
  readonly icon?: string
}

export interface NetworksView {
  readonly cards: readonly NetworkCard[]
  /** Empty while every installed integration works, which is most of the time. */
  readonly integrations: readonly IntegrationCard[]
  readonly dot: Dot
}

/** One installed integration as the registry and its health describe it. */
export interface IntegrationFacts {
  readonly id: string
  readonly name: string
  readonly typeWords: string
  readonly health: IntegrationHealth
  readonly icon?: string
  /** The row is one the browser's own build carries: a report names it (`ProblemRow.shipped`). */
  readonly shipped?: true
}

/** What `app.getAppMetrics()` and the supervisor say of one process; a field not known is absent. */
export interface ProcessFacts {
  readonly memoryKb?: number
  /** Percent of one core, absent until a second reading. */
  readonly cpuPercent?: number
  readonly startedAt?: number
}

/** One network node that runs on this computer, as its row, its health and its host say it. */
export interface NodeFacts {
  /** The row's id, `<origin>#<declarationId>`: the card's id. */
  readonly id: string
  readonly name: string
  /** The one line its package gives of what it is (`PackageInfo.summary`). */
  readonly summary?: string
  /** The icon the install vetted, as a `data:` URL. */
  readonly iconUrl?: string
  /** What the row's health says now (`ctx.integrationHealth`). */
  readonly health: IntegrationHealth
  /** The switch: a row of "Load sites from" that reads through the node is not Off, or, with none, the node's own row is on. */
  readonly on: boolean
  /** A row of "Load sites from" reads through the node, so the switch moves those rows. */
  readonly read: boolean
  /** Its host process runs now; an on node that has none sleeps until a page needs it. */
  readonly started: boolean
  /** Set while the whole browser is on a tunnel, which then carries the node: the tunnel as the person knows it, and what the node's peers see of it. Absent: the node connects directly. */
  readonly through?: { readonly name: string, readonly seen: string }
  readonly process?: ProcessFacts
  /** A file of the registry cannot be used, so the switch would be refused. */
  readonly unusable?: true
  /** The row is one the browser's own build carries: a report names it (`ProblemRow.shipped`). */
  readonly shipped?: true
}

export interface NetworkFacts {
  readonly now: number
  /** Every installed integration row that is not a node with a card, and the built-in Account. */
  readonly integrations: readonly IntegrationFacts[]
  /** Each network node that runs on this computer, one for each declaration, in the registry's order. */
  readonly nodes: readonly NodeFacts[]
  /** Each installed tunnel that is in use: the default one, or one a site, an app or a tab is set to. */
  readonly tunnels?: readonly TunnelDescription[]
  readonly nym: {
    /** The person's switch (`network.nym.enabled`). */
    readonly enabled: boolean
    /** Whether the default tunnel is Nym, or a site, an app or the node uses it, and it is not only the person's own SOCKS5 address or the tunnel they installed. */
    readonly inUse: boolean
    /** With Nym not the default: what the default tunnel is, as a sentence names it ("your own SOCKS5 address"). */
    readonly instead?: string
    /** The name of the tunnel integration that is active while it is not the default tunnel: the sites that chose it still go through it. */
    readonly alongside?: string
    /** This is a private window that always goes through Nym: the switch is on and cannot be moved. */
    readonly held?: boolean
    readonly state: NymState
    readonly tunnels: { readonly connecting: number, readonly ready: number }
    readonly process?: ProcessFacts
  }
}

const ASLEEP = 'Asleep: it starts when a page needs it.'

/** The built-in row a card stands for, which gives the card its mark: the Nym tunnel's. A node's card is drawn from its own row and never from this table. */
const ROW_OF_CARD: Readonly<Partial<Record<NetworkId, string>>> = { nym: 'builtin:nym' }

function withMark (card: NetworkCard): NetworkCard {
  const row = ROW_OF_CARD[card.id]
  const icon = row === undefined ? undefined : rowOf(tunnelsSource(), row).icon
  return icon === undefined ? card : { ...card, icon }
}

const KB = 1024

/** A size a person reads: bytes up to a kilobyte, then one decimal below ten and none above. */
export function bytesWords (bytes: number): string {
  if (bytes < KB) return `${String(bytes)} bytes`
  const units = ['KB', 'MB', 'GB']
  let value = bytes / KB
  let unit = 0
  while (unit < units.length - 1 && Number(value.toFixed(value < 10 ? 1 : 0)) >= KB) {
    value /= KB
    unit += 1
  }
  return `${value.toFixed(value < 10 ? 1 : 0)} ${units[unit] ?? 'GB'}`
}

function durationWords (ms: number): string {
  const seconds = Math.floor(ms / 1000)
  if (seconds < 60) return `${String(seconds)} s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${String(minutes)} min`
  const hours = Math.floor(minutes / 60)
  return hours < 48 ? `${String(hours)} h ${String(minutes % 60)} min` : `${String(Math.floor(hours / 24))} days`
}

/** Memory, CPU and how long it has run: only for a process that runs, and only the figures known. */
export function processMetrics (process: ProcessFacts | undefined, now: number): Metric[] {
  if (process === undefined) return []
  return [
    ...(process.memoryKb === undefined ? [] : [{ label: 'Memory', value: bytesWords(process.memoryKb * KB) }]),
    ...(process.cpuPercent === undefined ? [] : [{ label: 'CPU', value: `${String(Math.round(process.cpuPercent))}%` }]),
    ...(process.startedAt === undefined ? [] : [{ label: 'Running for', value: durationWords(Math.max(0, now - process.startedAt)) }])
  ]
}

/** What a node that is switched off means: the rows of "Load sites from" that read through it are Off, so nothing is read from it. A node no row reads through says only that it is off. */
const offNote = (read: boolean): string =>
  read ? `Switched off: the rows that read through it are Off in ${LOAD_ORDER_PLACE.words}, so nothing is read from it.` : 'Switched off.'

/** What a switch that cannot move says while a file of the registry cannot be used: the switch changes a row, which that file would have to record. */
const FILE_UNUSABLE = 'A file of your integrations cannot be used, so this switch cannot be changed. Integrations, Health says which file and how to go on.'

const sentence = (reason: string): string => reason.endsWith('.') ? reason : `${reason}.`

/** The card of a node that runs on this computer, drawn from its row: its words, its health and its host; the switch held while a file of the registry cannot be used. */
export function nodeCard (node: NodeFacts, now: number): NetworkCard {
  const card = nodeCardOf(node, now)
  return node.unusable === true ? { ...card, disabled: true, note: card.note === undefined ? FILE_UNUSABLE : `${card.note} ${FILE_UNUSABLE}` } : card
}

function nodeCardOf (node: NodeFacts, now: number): NetworkCard {
  const { health, through } = node
  const base = { id: node.id, name: node.name, on: node.on, disabled: false, does: node.summary ?? '', ...(node.iconUrl === undefined ? {} : { iconUrl: node.iconUrl }) } as const
  if (!node.on) return { ...base, status: 'Off', tone: 'idle', note: health.status === 'off' && health.reason !== undefined ? sentence(health.reason) : offNote(node.read), metrics: [] }
  const metrics = (): Metric[] => processMetrics(node.process, now)
  const slower = through === undefined ? undefined : `Connected through ${through.name}: its peers see ${through.seen}, not your address. This is slower than a direct connection.`
  switch (health.status) {
    // No reason: the node's own row is Off while a row that reads through it is not. The switch then stands Off, so a press turns the node back on (`useNode`).
    case 'off': return health.reason === undefined
      ? { ...base, on: false, status: 'Off', tone: 'idle', note: `${node.name} is turned off in Integrations.`, metrics: [] }
      : { ...base, status: 'Off', tone: 'idle', note: sentence(health.reason), metrics: [] }
    case 'failing': return { ...base, status: 'Not running', tone: 'bad', note: sentence(health.reason), metrics: [] }
    case 'needs-ok': return { ...base, status: 'Needs your OK', tone: 'busy', note: sentence(health.reason), metrics: [] }
    case 'needs-setup':
      if (health.heldOff === true) return { ...base, status: 'Off', tone: 'idle', note: offNote(node.read), metrics: [] }
      return health.startFailed === true
        ? { ...base, status: 'Not running', tone: 'bad', note: sentence(health.reason), metrics: [] }
        : { ...base, status: 'Needs setup', tone: 'busy', note: sentence(health.reason), metrics: [] }
    case 'starting': return { ...base, status: 'Starting', tone: 'busy', ...(through === undefined ? {} : { note: `Starting through ${through.name}: the first connection takes a little while.` }), metrics: metrics() }
    case 'working':
      return node.started
        ? { ...base, status: 'Running', tone: 'ok', ...(slower === undefined ? {} : { note: slower }), metrics: metrics() }
        : { ...base, status: 'Asleep', tone: 'idle', note: through === undefined ? ASLEEP : `${ASLEEP} It then connects through ${through.name}.`, metrics: [] }
  }
}

const STOPPED = 'every site set to use it is stopped, not sent directly.'

/** The card of an installed tunnel in use. One whose row is gone has a switch that cannot move: there is nothing to turn on. */
export function tunnelCard (tunnel: TunnelDescription): NetworkCard {
  const base = { id: tunnel.key, name: tunnel.name, on: tunnel.state !== 'off' && tunnel.state !== 'missing', disabled: tunnel.row === undefined, does: 'Carries the traffic of every site you set to use this tunnel.', metrics: [] } as const
  const because = tunnel.reason === undefined ? '' : `${sentence(tunnel.reason)} `
  switch (tunnel.state) {
    case 'ready': return { ...base, status: 'Running', tone: 'ok', metrics: [{ label: 'Connections', value: String(tunnel.connections) }] }
    case 'connecting': return { ...base, status: 'Starting', tone: 'busy' }
    case 'failing': return { ...base, status: 'Not running', tone: 'bad', note: `${because}Sites set to use it connect only once it carries a connection again.` }
    case 'off': return { ...base, status: 'Off', tone: 'idle', note: `${because}Switched off: ${STOPPED}` }
    case 'missing': return { ...base, on: tunnel.row !== undefined, status: 'Needs setup', tone: 'busy', note: `${because}Not available: ${STOPPED}` }
    case 'idle':
    case 'no-address': return { ...base, status: 'Asleep', tone: 'idle', note: 'Asleep: it starts when a site set to use the tunnel connects.' }
  }
}

function nymCard (facts: NetworkFacts['nym'], now: number): NetworkCard {
  const does = 'Carries the traffic of every site you set to use the tunnel through the Nym mixnet.'
  const carried = facts.alongside === undefined || !facts.inUse ? '' : ` ${facts.alongside}, the tunnel you installed, carries the sites that chose it.`
  const base = { id: 'nym', name: 'Nym tunnel', on: facts.enabled, does: `${facts.held === true ? `${does} This private window always goes through Nym, so this switch cannot be changed.` : does}${carried}` } as const
  if (!facts.inUse) {
    const note = `Nym is not in use: your tunnel is ${facts.instead ?? 'your own SOCKS5 address'}.${facts.alongside === undefined ? '' : ` ${facts.alongside}, the tunnel you installed, carries the sites that chose it.`} Choose Nym under Tunnels in Settings to use it.`
    return { ...base, disabled: true, status: 'Off', tone: 'idle', note, metrics: [] }
  }
  const movable = { ...base, disabled: facts.held === true } as const
  if (!facts.enabled) {
    return { ...movable, status: 'Off', tone: 'idle', note: 'Switched off: every site set to use the tunnel is stopped, not sent directly.', metrics: [] }
  }
  const { state, tunnels } = facts
  const metrics = (): Metric[] => [
    { label: 'Tunnels open', value: String(tunnels.ready) },
    ...(tunnels.connecting > 0 ? [{ label: 'Tunnels connecting', value: String(tunnels.connecting) }] : []),
    ...processMetrics(facts.process, now)
  ]
  switch (state.state) {
    case 'off': return { ...movable, status: 'Asleep', tone: 'idle', note: 'Asleep: it starts when a site set to use the tunnel connects.', metrics: [] }
    case 'idle': return { ...movable, status: 'Running', tone: 'ok', note: 'No tunnel is open now.', metrics: metrics() }
    case 'connecting': return { ...movable, status: 'Starting', tone: 'busy', metrics: metrics() }
    case 'ready': return { ...movable, status: 'Running', tone: 'ok', ...(state.reason === undefined ? {} : { note: state.reason }), metrics: metrics() }
    case 'failed': return { ...movable, status: 'Not running', tone: 'bad', note: `${state.reason}.`, metrics: [] }
    case 'unavailable': return { ...movable, status: 'Off', tone: 'idle', note: `${state.reason}.`, metrics: [] }
  }
}

/**
 * The toolbar button's dot, from the cards a person has switched on and the integration cards: red when one of the nodes failed or an
 * integration's standing report says failing, amber while one starts or syncs or while an integration waits for the person, green
 * when one runs, none when nothing does (a node that sleeps or is off shows nothing).
 */
export function dotOf (cards: ReadonlyArray<Pick<NetworkCard, 'on' | 'tone'>>, integrations: ReadonlyArray<Pick<IntegrationCard, 'tone'>> = []): Dot {
  const live = cards.filter((card) => card.on)
  if (live.some((card) => card.tone === 'bad') || integrations.some((card) => card.tone === 'bad')) return 'red'
  if (integrations.length > 0 || live.some((card) => card.tone === 'busy')) return 'amber'
  if (live.some((card) => card.tone === 'ok')) return 'green'
  return 'none'
}

/** The integrations that do not work: failing, or waiting for something the person must do. One card for each declaration, however many codes it answers. */
export function integrationCards (facts: readonly IntegrationFacts[]): IntegrationCard[] {
  const seen = new Set<string>()
  return facts.flatMap((fact): IntegrationCard[] => {
    if (seen.has(fact.id)) return []
    const { health } = fact
    if (health.status !== 'failing' && health.status !== 'needs-setup' && health.status !== 'needs-ok') return []
    seen.add(fact.id)
    const orivonFailed = health.status === 'needs-setup' && health.startFailed === true
    const state = health.status === 'failing' ? `Failing: ${health.reason}` : health.status === 'needs-ok' ? `Needs your OK: ${health.reason}` : orivonFailed ? health.reason : `Needs setup: ${health.reason}`
    return [{
      id: fact.id,
      name: fact.name,
      typeWords: fact.typeWords,
      state,
      tone: health.status === 'failing' ? 'bad' : 'busy',
      ...(health.status === 'needs-ok' ? { needsOk: true as const } : {}),
      ...(fact.icon === undefined ? {} : { icon: fact.icon })
    }]
  })
}

export function buildNetworksView (facts: NetworkFacts): NetworksView {
  const cards = [
    ...facts.nodes.map((node) => nodeCard(node, facts.now)),
    ...(facts.tunnels ?? []).map(tunnelCard),
    nymCard(facts.nym, facts.now)
  ].map(withMark)
  const integrations = integrationCards(facts.integrations)
  return { cards, integrations, dot: dotOf(cards, integrations) }
}
