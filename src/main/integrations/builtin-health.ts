// What each built-in reports about itself: working, starting, needs setup (with the words the Health view shows) or
// failing. A built-in's own condition comes first: its switch in Settings, then what its node or tunnel says. A row that
// works on its own but uses a code nothing can answer needs setup for that code, so the Health view can offer to find one.
import { parseStandardCode, satisfiesCode } from '../../broker/policy/standard-code.js'
import type { Principal } from '../../broker/policy/principal.js'
import type { IntegrationHealth } from '../../integrations/health.js'
import type { HostedCondition } from '../../integrations/lifetime.js'
import { entryProvides, entryUses } from '../../integrations/dependency-graph.js'
import { neededUses } from '../../integrations/needed-uses.js'
import { entriesOf, KEY_KIND_BY_TYPE } from '../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { STOP_WORDS } from '../../integrations/publisher.js'
import { servingRows } from '../../integrations/serving.js'
import type { PublisherStop } from '../../integrations/publisher.js'
import { turnedOffWords } from '../../integrations/revoked-rows.js'
import type { LocalNodeState } from '../../protocols/local-node/protocol.js'
import { LOAD_ORDER_PLACE } from '../../protocols/resolution/load-order.js'
import { declarationIdOf } from '../../integrations/load-rows.js'
import type { NymState } from '../route/nym-status.js'
import type { LightClientView } from '../verifier/status-view.js'
import { MNEMONIC_ACCOUNT_ID } from '../wallet/builtins.js'
import type { AccountHealth } from '../wallet/wallet-health.js'
import { isNetworkNodeRow } from '../network-nodes/builtins.js'
import { isModelRowId } from '../standards/model-providers/connection.js'
import type { RowCondition } from '../standards/model-providers/model-service.js'
import { GNOSIS_LIGHT_CLIENT_ID, HELIOS_ID, IPFS_NODE_ID, SWARM_NODE_ID } from './builtins/network-nodes.js'
import { loadOrderOf } from './builtins/loading.js'
import { NYM_ID, SOCKS5_ID } from './builtins/tunnels.js'

export type HealthSettingKey = 'web3.lightClient' | 'web3.swarmNode' | 'network.nym.enabled' | 'network.route.kind' | 'network.route.proxy'

/** Where the built-ins read what is true now. Each is read when a row's health is asked, so nothing here goes stale. */
export interface HealthSources {
  readonly settings: { readonly get: (key: HealthSettingKey) => unknown }
  readonly lightClient: { readonly view: () => Pick<LightClientView, 'state' | 'summary' | 'gnosis'>, readonly forcedOff: () => boolean }
  readonly ipfs: { readonly state: () => LocalNodeState }
  readonly swarm: { readonly state: () => LocalNodeState }
  readonly nym: { readonly state: () => NymState }
  /** The built-in Account's condition; without it the Account works. */
  readonly wallet?: { readonly account: () => AccountHealth }
  readonly entries: () => readonly IntegrationEntry[]
  /** Why Orivon turned a row off, if it did (`IntegrationsService.revocationOf`). */
  readonly revocationOf: (entry: IntegrationEntry) => string | undefined
  /** Why an installed integration is stopped until the person accepts its publisher, or undefined when it is not (`GrantStore.get(principal)?.stopped`). */
  readonly stopOf?: (principal: Principal) => PublisherStop | undefined
  /** Whether the router has a provider for a code (`UseRouter.hasProvider`). */
  readonly hasProvider: (code: string, caller: Principal) => boolean
  /** How an installed integration's host is doing, when it is not simply working (`IntegrationLifetime.conditionOf`). */
  readonly hosted?: (principal: Principal) => HostedCondition | undefined
  /** The codes the installed integration's document refused for want of functions the standard has since gained, with the functions (`IntegrationLifetime.lacksOf`). */
  readonly lacksOf?: (principal: Principal) => ReadonlyArray<{ readonly code: string, readonly missing: readonly string[] }>
  /** Why an installed Account is answered by no new key, in words that give the way out, when it is (`AccountKeyPins.heldBack`). */
  readonly keysHeldBack?: (principal: Principal) => string | undefined
  /** Why a node of the main process is failing, when it is (`nodeConditions.failingOf`). */
  readonly nodeCondition?: (rowId: string) => { readonly reason: string, readonly since: number, readonly strikes: number } | undefined
  /** Why a model connection's row is not working, when it is not (`ModelService.conditionOf`). */
  readonly modelCondition?: (rowId: string) => RowCondition | undefined
  /** A payment that cannot go on, told by the facilitator whose leg it is stuck at (`paymentsFeed.stuckOf`). */
  readonly paymentCondition?: (rowId: string) => { readonly reason: string, readonly since: number } | undefined
  /** Called whenever any of the above may have changed. Returns the removal. */
  readonly onChange: (listener: () => void) => () => void
  readonly now?: () => number
}

export interface BuiltinHealth {
  /** The health of a row, built-in or not: a row with nothing to report works. */
  readonly healthOf: (entry: IntegrationEntry) => IntegrationHealth
  /**
   * Whether the row can answer a use now: its own condition works or is starting, whatever it uses itself. `healthOf` counts a use answered
   * by exactly such a row, so the Uses lines that read this are amber exactly when a status says "no <node>".
   */
  readonly serves: (entry: IntegrationEntry) => boolean
  /**
   * `healthOf` without the payments in progress: what a site that may list the integrations is told. A payment stuck at a facilitator belongs to the
   * person and the site they paid, so it stays on the pages of the browser (`healthOf`) and out of what any site reads.
   */
  readonly listedHealthOf: (entry: IntegrationEntry) => IntegrationHealth
  readonly onChange: (listener: () => void) => () => void
}

export const TURNED_OFF = 'Turned off in Settings'
/** The IPFS node is switched where the load order is. */
export const IPFS_TURNED_OFF = `Turned off in ${LOAD_ORDER_PLACE.words}`

type Own =
  | { readonly status: 'working' | 'starting' }
  | { readonly status: 'needs-setup', readonly reason: string, readonly startFailed?: true }
  | { readonly status: 'failing', readonly reason: string, readonly since?: number, readonly strikes?: number }

const WORKING: Own = { status: 'working' }
const STARTING: Own = { status: 'starting' }
const needsSetup = (reason: string, startFailed?: true): Own => ({ status: 'needs-setup', reason, ...(startFailed === true ? { startFailed } : {}) })
const failing = (reason: string): Own => ({ status: 'failing', reason })

const NOUNS: Readonly<Record<string, string>> = {
  ETH_NET: 'Ethereum node',
  BTC_NET: 'Bitcoin node',
  BOLTZ_NET: 'Boltz node',
  THORNODE_NET: 'THORChain node',
  ETH: 'Ethereum wallet',
  BTC: 'Bitcoin wallet',
  IPFS: 'IPFS node',
  SWARM: 'Swarm node',
  NAMES: 'name resolver',
  WEB3_SCORE: 'Web3 Score provider',
  LLM: 'language model',
  ETH_PRICE: 'Ether price source',
  BTC_PRICE: 'Bitcoin price source',
  CRYPTO_ACCESS: 'cryptocurrency support'
}

/** What a person looks for to meet a use of `code`: "Ethereum node" for `ETH_NET_0_1_READONLY`. */
export function nounFor (code: string): string {
  return NOUNS[parseStandardCode(code)?.name ?? ''] ?? `provider of ${code}`
}

function nodeHealth (switchedOn: boolean, state: LocalNodeState, turnedOff: string = TURNED_OFF): Own {
  if (!switchedOn) return needsSetup(turnedOff)
  switch (state.state) {
    case 'ready': return WORKING
    case 'starting': return STARTING
    case 'failed': return failing(state.reason)
    // A node that sleeps until a page needs it works; one that gives a reason it will not start is waiting for the person.
    case 'off': return state.reason === undefined ? WORKING : needsSetup(state.reason)
  }
}

function lightClientHealth (sources: HealthSources): Own {
  if (sources.settings.get('web3.lightClient') !== true) return needsSetup(TURNED_OFF)
  if (sources.lightClient.forcedOff()) return needsSetup('Turned off for this run')
  const view = sources.lightClient.view()
  switch (view.state) {
    case 'syncing': return needsSetup('still syncing')
    case 'starting': return STARTING
    case 'failed': case 'down': return failing(view.summary)
    case 'off': return needsSetup(TURNED_OFF)
    case 'waiting': case 'synced': return WORKING
  }
}

/** Gnosis Chain's client runs only while something reads the chain, so a client that is off works: it starts at the next read. */
function gnosisHealth (sources: HealthSources): Own {
  if (sources.settings.get('web3.lightClient') !== true) return needsSetup(TURNED_OFF)
  if (sources.lightClient.forcedOff()) return needsSetup('Turned off for this run')
  const client = sources.lightClient.view().gnosis
  switch (client?.state) {
    case 'starting': case 'syncing': return STARTING
    case 'failed': return failing(client.summary)
    case 'off': case 'synced': case undefined: return WORKING
  }
}

function nymHealth (sources: HealthSources): Own {
  if (sources.settings.get('network.nym.enabled') !== true) return needsSetup(TURNED_OFF)
  const state = sources.nym.state()
  switch (state.state) {
    case 'connecting': return STARTING
    case 'failed': return failing(state.reason)
    case 'unavailable': return needsSetup(state.reason)
    case 'off': case 'idle': case 'ready': return WORKING
  }
}

function socks5Health (sources: HealthSources): Own {
  const address = sources.settings.get('network.route.proxy')
  return typeof address === 'string' && address !== '' ? WORKING : needsSetup('No address in Settings')
}

function ipfsEnabled (sources: HealthSources): boolean {
  return loadOrderOf(sources.entries()).find((row) => row.id === 'ipfs-node')?.mode !== 'off'
}

/** Whether `entry` is a row of the load order that a protocol integration brought: its records are read by asking that integration. */
const isProtocolRow = (entry: IntegrationEntry): boolean => entry.type === 'data-gathering' && entry.declaration?.type === 'protocol'

/** A row a protocol brought can load nothing while the integration that declared it is gone, is not the one on, is turned off by Orivon, or is not running. */
function protocolRowHealth (entry: IntegrationEntry, sources: HealthSources): Own {
  const owner = sources.entries().find((each) => each.type === 'protocol' && each.id === declarationIdOf(entry))
  if (owner === undefined) return needsSetup('the integration that reads it is not installed')
  if (owner.state !== 'on' || sources.revocationOf(owner) !== undefined) return needsSetup(`${owner.name}, which reads it, is not on`)
  return serves(owner, sources) ? WORKING : needsSetup(`${owner.name}, which reads it, is not running`)
}

/** The row's own condition, before what it uses. */
function ownHealth (entry: IntegrationEntry, sources: HealthSources): Own {
  // A payment stuck at one of this facilitator's legs is its card; the row's own switch and node come first for every other row.
  const stuck = entry.type === 'payment' ? sources.paymentCondition?.(entry.id) : undefined
  if (stuck !== undefined) return { status: 'failing', reason: stuck.reason, since: stuck.since, strikes: 1 }
  switch (entry.id) {
    case IPFS_NODE_ID: return nodeHealth(ipfsEnabled(sources), sources.ipfs.state(), IPFS_TURNED_OFF)
    case SWARM_NODE_ID: return nodeHealth(sources.settings.get('web3.swarmNode') === true, sources.swarm.state())
    case HELIOS_ID: return lightClientHealth(sources)
    case GNOSIS_LIGHT_CLIENT_ID: return gnosisHealth(sources)
    case NYM_ID: return nymHealth(sources)
    case SOCKS5_ID: return sources.settings.get('network.route.kind') === 'socks5' ? socks5Health(sources) : WORKING
    case MNEMONIC_ACCOUNT_ID: return sources.wallet?.account() ?? WORKING
    default: return isProtocolRow(entry) ? protocolRowHealth(entry, sources) : isModelRowId(entry.id) ? modelHealth(entry, sources) : isNetworkNodeRow(entry.id) ? nodeFailing(entry, sources) : hostedHealth(entry, sources)
  }
}

/** A node of the main process works until three calls inside ten minutes found no server (or, for the price node, no Ethereum read) to answer them, and works again once it answers. */
function nodeFailing (entry: IntegrationEntry, sources: HealthSources): Own {
  const failure = sources.nodeCondition?.(entry.id)
  return failure === undefined ? WORKING : { status: 'failing', reason: failure.reason, since: failure.since, strikes: failure.strikes }
}

/**
 * The functions of a code that a row's document lacked at its last start, when it did. A row keyed by a code (a node, a Crypto, an Address list) is touched only by the lack of
 * that code, not of another code of the same integration; a row keyed by something else (a namespace, a record type) answers for every code its integration provides.
 */
function lackOf (entry: IntegrationEntry, sources: HealthSources): { readonly code: string, readonly missing: readonly string[] } | undefined {
  if (entry.principal === undefined) return undefined
  const provided = entryProvides(entry) as readonly string[]
  return sources.lacksOf?.(entry.principal).find((each) => KEY_KIND_BY_TYPE[entry.type] === 'code' ? each.code === entry.key : provided.includes(each.code))
}

/**
 * The next row of the person's order for this row's code that is on and works: where a call goes when this row is passed over. A row that lacks a function itself is
 * passed over too, and is not asked for its health, which would ask this row's in turn.
 */
function answersInstead (entry: IntegrationEntry, sources: HealthSources): IntegrationEntry | undefined {
  return entriesOf(sources.entries(), entry.type, entry.key).find((other) => {
    if (other.id === entry.id || other.state !== 'on' || lackOf(other, sources) !== undefined) return false
    const { status } = ownHealth(other, sources)
    return status === 'working' || status === 'starting'
  })
}

/**
 * A row whose document refused the code it stands for, because the standard has gained a function since the integration was built: the browser routes that
 * code past it, and the words say what answers in its place, so a person who chose it is not left thinking it does.
 */
function lackingHealth (entry: IntegrationEntry, sources: HealthSources): Own | undefined {
  const lack = lackOf(entry, sources)
  if (lack === undefined) return undefined
  const instead = answersInstead(entry, sources)
  const functions = lack.missing.length === 1 ? `the function ${lack.missing[0] as string}` : `the functions ${lack.missing.join(', ')}`
  const answer = instead === undefined ? 'nothing else answers them' : `${instead.name} answers them instead`
  return needsSetup(`it lacks ${functions} of ${lack.code}, which Orivon added after it was built, so Orivon skips it for ${nounFor(lack.code)} calls and ${answer}`)
}

/** A model connection works until its key is refused or missing (it then waits for the person) or the service fails it (the plan or balance spent, too many requests, the service down), and works again once it answers. */
function modelHealth (entry: IntegrationEntry, sources: HealthSources): Own {
  const condition = sources.modelCondition?.(entry.id)
  if (condition === undefined) return WORKING
  if (condition.state === 'needs-sign-in') return needsSetup(condition.words)
  return { status: 'failing', reason: condition.words, since: condition.since, strikes: condition.strikes }
}

/** An installed integration's host: failing after strikes, being made, or waiting for the person; otherwise it works, unless it lacks a function of a code it declares. */
function hostedHealth (entry: IntegrationEntry, sources: HealthSources): Own {
  const heldBack = entry.builtIn || entry.principal === undefined || entry.type !== 'account' ? undefined : sources.keysHeldBack?.(entry.principal)
  if (heldBack !== undefined) return needsSetup(heldBack)
  // A built-in that runs a bundle of the browser's own has a principal and a host like an installed row's, so its host's condition is read the same way.
  const condition = entry.principal === undefined ? undefined : sources.hosted?.(entry.principal)
  if (condition === undefined) return lackingHealth(entry, sources) ?? WORKING
  if (condition.status === 'starting') return STARTING
  if (condition.status === 'needs-setup') return needsSetup(condition.reason, condition.startFailed)
  return { status: 'failing', reason: condition.reason, since: condition.since, strikes: condition.strikes }
}

/** Whether the row's own condition lets it answer: it works or is starting. */
function serves (row: IntegrationEntry, sources: HealthSources): boolean {
  const { status } = ownHealth(row, sources)
  return status === 'working' || status === 'starting'
}

/**
 * Whether something can answer `code` now: a row that is on and itself works, else, when no row stands for it, whatever the router has. A row of an integration that
 * lacks a function of `code` does not answer it, whichever of its rows is asked: the router refuses that code for the integration across every key.
 */
function answered (code: string, caller: Principal, sources: HealthSources): boolean {
  const rows = servingRows(sources.entries(), code, { revoked: (row) => sources.revocationOf(row) !== undefined })
  if (rows.length === 0) return sources.hasProvider(code, caller)
  return rows.some((row) => {
    if (row.principal !== undefined && sources.lacksOf?.(row.principal).some((each) => satisfiesCode(each.code, code)) === true) return false
    return serves(row, sources)
  })
}

/** The health of the rows over `sources`, each failing row keeping the moment it was first seen failing. */
function healthReader (sources: HealthSources): BuiltinHealth['healthOf'] {
  const now = sources.now ?? Date.now
  /** When each row was first seen failing, so a failure that goes on keeps the moment it began. */
  const failingSince = new Map<string, number>()

  return (entry) => {
    const stop = entry.builtIn || entry.principal === undefined ? undefined : sources.stopOf?.(entry.principal)
    if (stop !== undefined && sources.revocationOf(entry) === undefined) {
      failingSince.delete(entry.id)
      return { status: 'needs-ok', reason: STOP_WORDS[stop.reason] }
    }
    const turnedOff = sources.revocationOf(entry)
    if (turnedOff !== undefined) {
      failingSince.delete(entry.id)
      return { status: 'off', reason: turnedOffWords(turnedOff) }
    }
    if (entry.state === 'off' || entry.state === 'idle') {
      failingSince.delete(entry.id)
      return entry.state === 'off' ? { status: 'off' } : { status: 'off', reason: 'Not the one in use' }
    }
    const own = ownHealth(entry, sources)
    if (own.status !== 'failing') failingSince.delete(entry.id)
    if (own.status === 'failing') {
      const since = own.since ?? failingSince.get(entry.id) ?? now()
      failingSince.set(entry.id, since)
      return { status: 'failing', reason: own.reason, since, strikes: own.strikes ?? 1 }
    }
    if (own.status === 'needs-setup') return own
    if (own.status === 'starting') return own
    const caller = entry.principal ?? 'internal:browser'
    const { unmet } = neededUses(entryUses(entry), (code) => answered(code, caller, sources))
    return unmet === undefined ? own : { status: 'needs-setup', reason: `no ${nounFor(unmet.code)}`, code: unmet.code }
  }
}

export function createBuiltinHealth (sources: HealthSources): BuiltinHealth {
  return {
    onChange: sources.onChange,
    healthOf: healthReader(sources),
    listedHealthOf: healthReader({ ...sources, paymentCondition: () => undefined }),
    serves: (entry) => serves(entry, sources)
  }
}
