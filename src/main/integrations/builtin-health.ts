// What each row reports about itself: working, starting, needs setup (with the words the Health view shows) or failing. A
// condition a service registered for the rows it runs comes first (`own-conditions.ts`: its switch in Settings, its node or
// tunnel), then a protocol row's integration, then the row's host. A row that works on its own but uses a code nothing can
// answer needs setup for that code, so the Health view can offer to find one.
import { parseStandardCode, satisfiesCode } from '../../broker/policy/standard-code.js'
import type { StandardModule } from '../../standards/module-format.js'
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
import { heldOffWords } from './held-node.js'
import { UNREAD_SERVER_WORDS, serverUnread } from './unread-server.js'
import { declarationIdOf } from '../../integrations/load-rows.js'
import { needsSetup, STARTING, WORKING } from './own-conditions.js'
import type { Own, OwnConditionSource } from './own-conditions.js'

/** Where the built-ins read what is true now. Each is read when a row's health is asked, so nothing here goes stale. */
export interface HealthSources {
  /** What the services that run rows say of them (`own-conditions.ts`). */
  readonly ownConditions: OwnConditionSource
  /** The module that defines a code, read for the words it gives for what waits on the code ("your <name> node"), its title and whether the core answers it; undefined for a code no module defines (`StandardRegistryView.lookup`). */
  readonly waitWordsOf: (code: string) => Pick<StandardModule, 'waitWords' | 'title' | 'coreAnswered'> | undefined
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

/**
 * What a person looks for to meet a use of `code`: "<name> node" for a node code, the words its module gives for what waits on it without
 * the leading "your". A code the core answers has nothing a person sets up beside the browser, so its module's title says what is missing, as a lower-case phrase.
 * A code no module describes is named by the code.
 */
export function nounFor (code: string, waitWordsOf: HealthSources['waitWordsOf']): string {
  const parsed = parseStandardCode(code)
  const found = waitWordsOf(code) ?? (parsed?.profile === undefined ? undefined : waitWordsOf(`${parsed.name}_${parsed.major}_${parsed.minor}`))
  if (found === undefined) return `provider of ${code}`
  return found.coreAnswered === true ? found.title.replace(/^[A-Z](?=[a-z])/, (letter) => letter.toLowerCase()) : found.waitWords.replace(/^your /, '')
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

/** The row's own condition, before what it uses: what the service that runs it says, else its protocol's integration, else its host. */
function ownHealth (entry: IntegrationEntry, sources: HealthSources): Own {
  return sources.ownConditions.read(entry) ?? (isProtocolRow(entry) ? protocolRowHealth(entry, sources) : hostedHealth(entry, sources))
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
  return needsSetup(`it lacks ${functions} of ${lack.code}, which Orivon added after it was built, so Orivon skips it for ${nounFor(lack.code, sources.waitWordsOf)} calls and ${answer}`)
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
      // A node that stands Off because the row that reads through it is Off is not the person's choice of the node: the card says where it is switched on.
      const held = entry.state === 'off' ? heldOffWords(entry, sources.entries(), sources.revocationOf) : undefined
      if (held !== undefined) return { status: 'needs-setup', reason: held, heldOff: true }
      return entry.state === 'off' ? { status: 'off' } : { status: 'off', reason: 'Not the one in use' }
    }
    // A server named for content whose reader reads this computer alone stays in the person's order and is never asked: the row says so.
    if (serverUnread(entry.declaration, sources.entries())) {
      failingSince.delete(entry.id)
      return { status: 'off', reason: UNREAD_SERVER_WORDS }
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
    return unmet === undefined ? own : { status: 'needs-setup', reason: `no ${nounFor(unmet.code, sources.waitWordsOf)}`, code: unmet.code }
  }
}

export function createBuiltinHealth (sources: HealthSources): BuiltinHealth {
  return {
    onChange: (listener) => {
      const stops = [sources.onChange(listener), sources.ownConditions.onChange(listener)]
      return () => { for (const stop of stops) stop() }
    },
    healthOf: healthReader(sources),
    listedHealthOf: healthReader({ ...sources, ownConditions: { ...sources.ownConditions.listed, listed: sources.ownConditions.listed } }),
    serves: (entry) => serves(entry, sources)
  }
}
