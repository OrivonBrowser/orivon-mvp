// What the Available networks popup shows: one card per node Orivon runs on this computer, in words, and under them a card
// for each installed integration (and the built-in Account) that is failing or waits for the person. Pure: the facts come in (networks-source.ts
// gathers them), nothing here reads a process, a setting or a clock.

import type { IntegrationHealth } from '../../integrations/health.js'
import type { LocalNodeState } from '../../protocols/local-node/protocol.js'
import { markOf } from '../integrations/builtins/marks.js'
import { LOAD_ORDER_PLACE } from '../../protocols/resolution/load-order.js'
import { HELIOS_NAME } from '../integrations/builtins/network-nodes.js'
import { MNEMONIC_ACCOUNT_ID } from '../wallet/builtins.js'
import type { NymState } from '../route/nym-status.js'
import type { LightClientView } from '../verifier/status-view.js'
import { ago } from '../verifier/status-view.js'

export type NetworkId = 'light-client' | 'ipfs' | 'swarm' | 'nym'
export type StatusWord = 'Running' | 'Starting' | 'Syncing' | 'Asleep' | 'Off' | 'Not running'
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
  /** What the node does for the person, in one sentence. */
  readonly does: string
  /** The id of the bundled mark of the service the node is (`builtins/marks.ts`); absent for a card with none. */
  readonly icon?: string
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
  /** Set on the built-in Account while it needs setup: the card then also offers Import a recovery phrase, which opens the wallet page's import view. */
  readonly importPhrase?: true
  /** Set by the source once a report about this failure was noted: the card then offers Report this problem. */
  readonly canReport?: true
  /** The id of the bundled mark of a built-in row (`builtins/marks.ts`); an installed integration has none. */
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
}

/** What `app.getAppMetrics()` and the supervisor say of one process; a field not known is absent. */
export interface ProcessFacts {
  readonly memoryKb?: number
  /** Percent of one core, absent until a second reading. */
  readonly cpuPercent?: number
  readonly startedAt?: number
}

export interface NodeFacts {
  /** Set while the whole browser is on a tunnel, which then carries the node: the tunnel as the person knows it, and what the node's peers see of it. Absent: the node connects directly. */
  readonly through?: { readonly name: string, readonly seen: string }
  readonly state: LocalNodeState
  readonly process?: ProcessFacts
  /** Reads in flight and bytes read this session, as the verifier host counted them. */
  readonly traffic: { readonly active: number, readonly bytes: number }
}

export interface NetworkFacts {
  readonly now: number
  /** Every installed integration row, and the built-in Account: the other built-in rows have the cards above. */
  readonly integrations: readonly IntegrationFacts[]
  readonly lightClient: {
    readonly view: LightClientView
    /** The person's switch (`web3.lightClient`). */
    readonly enabled: boolean
    /** The run was started with the light client forced off from outside: the switch cannot change it. */
    readonly forcedOff: boolean
    readonly process?: ProcessFacts
  }
  /** `enabled` is the node being the IPFS source; `gatewaysOn` is the gateways row being On, which is what an Off node means for the person. */
  readonly ipfs: NodeFacts & { readonly enabled: boolean, readonly gatewaysOn: boolean, readonly unusable?: boolean }
  /** `plainKeyLeft`: a key an earlier version left in plain hex is still on this computer, because no secret store has sealed it yet. */
  readonly swarm: NodeFacts & { readonly enabled: boolean, readonly plainKeyLeft?: boolean, readonly unusable?: boolean }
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

/** The built-in row each node card stands for, which gives the card its mark. */
const ROW_OF_CARD: Readonly<Partial<Record<NetworkId, string>>> = { 'light-client': 'builtin:helios', ipfs: 'builtin:load-ipfs-node', nym: 'builtin:nym' }

/** The mark of a card whose node is a package's, not a built-in row's. */
const MARK_OF_CARD: Readonly<Partial<Record<NetworkId, string>>> = { swarm: 'swarm' }

function withMark (card: NetworkCard): NetworkCard {
  const row = ROW_OF_CARD[card.id]
  const icon = (row === undefined ? undefined : markOf(row)) ?? MARK_OF_CARD[card.id]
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

function checkpointAge (seconds: number): string {
  const hours = seconds / 3600
  if (hours < 1) return 'under an hour'
  const [count, unit] = hours < 48 ? [Math.round(hours), 'hour'] : [Math.round(hours / 24), 'day']
  return `${String(count)} ${unit}${count === 1 ? '' : 's'}`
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

function lightClientCard (facts: NetworkFacts['lightClient'], now: number): NetworkCard {
  const { view } = facts
  const on = facts.enabled && !facts.forcedOff
  const base = { id: 'light-client', name: HELIOS_NAME, on, disabled: facts.forcedOff, does: 'Helios, the Ethereum light client, proves what a .eth name points to on this computer before its page loads, so nobody has to be trusted to say.' } as const
  if (!on) {
    return { ...base, status: 'Off', tone: 'idle', note: facts.forcedOff ? 'This run was started with Helios switched off, so the switch cannot change it.' : 'Switched off: no .eth name loads.', metrics: [] }
  }
  const metrics = (running: boolean): Metric[] => [
    ...(view.block === undefined ? [] : [{ label: 'Latest verified block', value: view.block.toLocaleString('en-US') }]),
    ...(view.headAt === undefined ? [] : [{ label: 'Block produced', value: ago(now - view.headAt) }]),
    ...(view.checkpointAgeSeconds === undefined ? [] : [{ label: 'Checkpoint', value: `${checkpointAge(view.checkpointAgeSeconds)} old${view.checkpointFetched === true ? ', fetched from beacon servers' : ''}` }]),
    ...(running ? processMetrics(facts.process, now) : [])
  ]
  switch (view.state) {
    case 'waiting': return { ...base, status: 'Asleep', tone: 'idle', note: ASLEEP, metrics: metrics(false) }
    case 'starting': return { ...base, status: 'Starting', tone: 'busy', metrics: metrics(true) }
    case 'syncing': return { ...base, status: 'Syncing', tone: 'busy', note: view.summary, metrics: metrics(true) }
    case 'synced': return { ...base, status: 'Running', tone: 'ok', metrics: metrics(true) }
    case 'failed':
    case 'down': return { ...base, status: 'Not running', tone: 'bad', note: view.summary, metrics: metrics(false) }
    case 'off': return { ...base, status: 'Off', tone: 'idle', note: view.summary, metrics: metrics(false) }
  }
}

/**
 * Gnosis Chain's light client as a report reads it: one reading, with no card on the popup, since it runs only while something reads the chain and
 * is off the rest of the time. Words and a flag, never an address or a reason.
 */
export function gnosisReading (facts: NetworkFacts['lightClient']): { readonly id: 'gnosis', readonly status: StatusWord, readonly tone: Tone, readonly on: boolean } {
  const on = facts.enabled && !facts.forcedOff
  if (!on) return { id: 'gnosis', status: 'Off', tone: 'idle', on }
  switch (facts.view.gnosis?.state) {
    case undefined: case 'off': return { id: 'gnosis', status: 'Asleep', tone: 'idle', on }
    case 'starting': return { id: 'gnosis', status: 'Starting', tone: 'busy', on }
    case 'syncing': return { id: 'gnosis', status: 'Syncing', tone: 'busy', on }
    case 'synced': return { id: 'gnosis', status: 'Running', tone: 'ok', on }
    case 'failed': return { id: 'gnosis', status: 'Not running', tone: 'bad', on }
  }
}

/** What an IPFS node that is not the source means: the gateways answer for it while their row is On, else the next IPFS row in the order does. */
function ipfsOffNote (gatewaysOn: boolean): string {
  return gatewaysOn
    ? 'Switched off: ipfs:// pages load through public gateways, which learn which sites you open.'
    : `Switched off: ipfs:// pages load from the next IPFS row in ${LOAD_ORDER_PLACE.words}.`
}

/** What the Swarm node's card adds while a key from an earlier version is kept unprotected. */
const PLAIN_KEY_NOTE = 'A key from an earlier version is still kept unprotected on this computer until Orivon can seal it with the system\'s secret store.'

const withKeyNote = (card: NetworkCard, facts: { readonly plainKeyLeft?: boolean }): NetworkCard =>
  facts.plainKeyLeft === true ? { ...card, note: card.note === undefined ? PLAIN_KEY_NOTE : `${card.note} ${PLAIN_KEY_NOTE}` } : card

/** What a switch that cannot move says while a file of the registry cannot be used: the switch changes a built-in's choice, which that file would have to record. */
const FILE_UNUSABLE = 'A file of your integrations cannot be used, so this switch cannot be changed. Integrations, Health says which file and how to go on.'

/** The card of an IPFS or Swarm node, with the note a key kept unprotected adds, and its switch held while a file of the registry cannot be used. */
function nodeCard (kind: 'ipfs' | 'swarm', facts: NodeFacts & { readonly enabled: boolean, readonly gatewaysOn?: boolean, readonly unusable?: boolean, readonly plainKeyLeft?: boolean }, now: number): NetworkCard {
  const card = withKeyNote(nodeCardOf(kind, facts, now), facts)
  return facts.unusable === true ? { ...card, disabled: true, note: card.note === undefined ? FILE_UNUSABLE : `${card.note} ${FILE_UNUSABLE}` } : card
}

/** The card of an IPFS or Swarm node: the two differ in their words, their switch and whether they count peers. */
function nodeCardOf (kind: 'ipfs' | 'swarm', facts: NodeFacts & { readonly enabled: boolean, readonly gatewaysOn?: boolean }, now: number): NetworkCard {
  const ipfs = kind === 'ipfs'
  const base = {
    id: kind,
    name: ipfs ? 'IPFS node' : 'Swarm node',
    on: facts.enabled,
    disabled: false,
    does: ipfs
      ? 'Fetches ipfs:// and ipns:// pages from the IPFS network and checks every block before it is shown.'
      : 'Fetches bzz:// pages from the Swarm network and checks every chunk before it is shown.'
  } as const
  if (!facts.enabled) {
    return { ...base, status: 'Off', tone: 'idle', note: ipfs ? ipfsOffNote(facts.gatewaysOn === true) : `Switched off: the Swarm row is Off in ${LOAD_ORDER_PLACE.words}, so a bzz:// address does not load.`, metrics: [] }
  }
  const { state, through } = facts
  const slower = through === undefined ? undefined : `Connected through ${through.name}: its peers see ${through.seen}, not your address. This is slower than a direct connection.`
  const peers = state.state === 'ready' || state.state === 'starting' ? state.peers : undefined
  const metrics = (): Metric[] => [
    ...(!ipfs && peers !== undefined ? [{ label: 'Peers', value: String(peers) }] : []),
    { label: 'Requests now', value: String(facts.traffic.active) },
    { label: 'Data read this session', value: bytesWords(facts.traffic.bytes) },
    ...processMetrics(facts.process, now)
  ]
  switch (state.state) {
    case 'ready': return { ...base, status: 'Running', tone: 'ok', ...(slower === undefined ? {} : { note: slower }), metrics: metrics() }
    case 'starting': return { ...base, status: 'Starting', tone: 'busy', ...(through === undefined ? {} : { note: `Starting through ${through.name}: the first connection takes a little while.` }), metrics: metrics() }
    case 'failed': return { ...base, status: 'Not running', tone: 'bad', note: `${state.reason}.`, metrics: [] }
    case 'off': return state.reason === undefined
      ? { ...base, status: 'Asleep', tone: 'idle', note: through === undefined ? ASLEEP : `${ASLEEP} It then connects through ${through.name}.`, metrics: [] }
      : { ...base, status: 'Off', tone: 'idle', note: `${state.reason}.`, metrics: [] }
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
 * The toolbar button's dot, from the cards a person has switched on: red when one of them failed, amber while one starts
 * or syncs or while an integration card shows, green when one runs, none when nothing does (a node that sleeps or is off
 * shows nothing).
 */
export function dotOf (cards: ReadonlyArray<Pick<NetworkCard, 'on' | 'tone'>>, integrations: readonly unknown[] = []): Dot {
  const live = cards.filter((card) => card.on)
  if (live.some((card) => card.tone === 'bad')) return 'red'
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
      ...(health.status === 'needs-setup' && fact.id === MNEMONIC_ACCOUNT_ID ? { importPhrase: true as const } : {}),
      ...(fact.icon === undefined ? {} : { icon: fact.icon })
    }]
  })
}

export function buildNetworksView (facts: NetworkFacts): NetworksView {
  const cards = [
    lightClientCard(facts.lightClient, facts.now),
    nodeCard('ipfs', facts.ipfs, facts.now),
    nodeCard('swarm', facts.swarm, facts.now),
    nymCard(facts.nym, facts.now)
  ].map(withMark)
  const integrations = integrationCards(facts.integrations)
  return { cards, integrations, dot: dotOf(cards, integrations) }
}
