// What the host does with the rows of a group: the chain of a name (`name-chain.ts`) built from the list main sent, the one resolver each top-level domain
// a protocol serves gets in its place, and the question a front asks, "what becomes of this host". A row asks for itself: an installed resolver through main,
// and the host's own resolvers of the namespace (Orivon's name service) for the row main marked as theirs. The order is the person's; nothing here knows who is built in.

import type { NameOutcome } from '../name-outcome.js'
import type { NameRowState } from '../name-router.js'
import { ADDRESS_SUFFIX, defineProtocol } from '../protocol.js'
import { LOCAL_NETWORK_TOP_LEVELS } from '../reserved-names.js'
import type { Protocol } from '../protocol.js'
import type { StepReport } from '../resolution/progress.js'
import type { NameResolver, Namespace, ResolveOptions } from '../resolution/providers.js'
import { ResolutionError, mostSpecificFailure } from '../resolution/records.js'
import type { NameRecord } from '../resolution/records.js'
import { deadlineSignal, unlessAborted } from '../resolution/timing.js'
import { spellHost } from './host-spelling.js'
import { chainClosedWhy, chainTitle, chainWaits, isChainAvailable, outcomeOf, walkChain } from './name-chain.js'
import type { AskRow, ChainEnd, ChainRow } from './name-chain.js'
import { INSTALLED_RESOLVER_ID, createRowAsker } from './integration-resolver.js'
import type { IntegrationNames } from './integration-names.js'
import { isEngineEntry } from './protocol.js'
import type { NameChainEntry, TunnelRoute } from './protocol.js'
import type { FixtureSeam } from './fixture-resolver.js'
import { FAILURE_TTL_MS, SITE_TTL_MS } from './serve/sites.js'
import { listWalk } from './walk-listing.js'
import type { ListWalk, WalkListing } from './walk-listing.js'

export interface IntegrationNamesRoute {
  /** The tunnel whose profile the websites these protocols serve live in; absent for the direct route's. */
  readonly tunnel?: TunnelRoute
  /** A test build's fixture names, answered in place of one row of a group for the names they map (`fixture-resolver.ts`). Absent in every other build. */
  readonly fixtures?: FixtureSeam
  readonly allowLoopback: boolean
  /** How long a name may take in all on this route. */
  readonly budgetMs: () => number
  /** Where a word to the person who reads the log goes. */
  readonly log: (message: string) => void
  /** Where the walk made for a front is listed as a load, so the shell can show it. Absent: no one follows a walk. */
  readonly listWalk?: ListWalk
}

export interface NameChains {
  /** `protocols` with the one resolver of each top-level domain they serve replaced by the chain of the domain's group. */
  readonly protocols: readonly Protocol[]
  /**
   * What becomes of `host`: the chain of its group, walked as far as it goes. A host under the suffix the protocols serve their addresses at is content, which no
   * group decides; a host no group names goes where the router sends every other name, to the engine. The one walk of a name in progress is shared by every
   * question about it, and its end is kept as a resolution is. A question whose `signal` ends stops waiting; the walk itself stops, with the call of each resolver
   * it is making, once no question that can end waits for it, and a walk stopped so keeps no end.
   */
  readonly outcome: (host: string, signal?: AbortSignal) => Promise<NameOutcome>
  /** Drops what the host kept of the walk of `host` (every name's: none) and the walks under way: whatever it answers next is read again from the rows. */
  readonly forget: (host?: string) => void
  /** The resolver that stands for the group of any top-level domain, read from the rows as they are at each resolution: what a registry answers a domain with that no protocol serves, which an installed resolver may add at any time. */
  readonly resolverOf: (namespace: Namespace) => NameResolver
}

/** How long the end of a walk waits for the mount that follows it, so that a name a front asked about is resolved once. A host that is not mounted in this time is walked again. */
export const HANDOFF_TTL_MS = 15_000
/** How long an end is kept to answer questions: as long as a mount of the name is, and a stop as long as a failed mount (`serve/sites.ts`). */
export const OUTCOME_TTL_MS = SITE_TTL_MS
export const FAILED_OUTCOME_TTL_MS = FAILURE_TTL_MS
/** The most ends kept: a page can name any number of hosts. */
export const MAX_KEPT_OUTCOMES = 64

/** What a record the fixture seam answered is credited to. */
export const FIXTURE_RESOLVER_ID = 'fixture'

/** The last line a walk said, kept for the mount that takes the walk, whose step lists what the walk said. */
interface Said {
  readonly detail: string
  readonly fraction?: number
}

/**
 * One walk of a name for the questions a front asks: the end they all wait for, the controller that stops it, and how many questions wait. `taken` is the walk that
 * began again for those questions when the list or a forget overtook this one, which then holds their count.
 */
interface Walk {
  readonly end: Promise<ChainEnd>
  readonly stop: AbortController
  waiting: number
  taken?: Walk
}

/** What the host keeps of a finished walk of a name. `taken`: a mount has looked at it (a mount takes a walk made for a front once). */
interface Kept {
  readonly end: ChainEnd
  readonly at: number
  readonly said: Said | undefined
  /** The load the walk was listed on, still open until the mount takes the walk. */
  readonly listing: WalkListing | undefined
  taken: boolean
}

function failureOf (error: unknown): ResolutionError {
  return error instanceof ResolutionError ? error : new ResolutionError('unavailable', error instanceof Error ? error.message : String(error))
}

/** One failure for several resolvers of one row that failed: the most specific of them, with every reason. */
function combined (failures: readonly ResolutionError[]): ResolutionError {
  const [first] = failures
  if (failures.length === 1 && first !== undefined) return first
  const worst = mostSpecificFailure(failures.map((failure) => failure.failure))
  return new ResolutionError(worst, failures.map((failure) => failure.message).join('; '), failures.every((failure) => failure.sourceFault), undefined, failures.find((failure) => failure.failure === worst)?.retryInMs)
}

/**
 * The row the host's own resolvers of a namespace answer, asked in the order the protocol lists them. The first with records answers. A resolver nothing proves
 * (`unprovenAnswerBy`) that found nothing makes the nothing final; every other failure is the row's failure, and only a plain "not found" lets the chain go on.
 * A row none of whose resolvers can be asked has proved nothing: it fails.
 */
function askOwn (resolvers: readonly NameResolver[], namespace: string): AskRow {
  return async (name, signal, report, options) => {
    if (resolvers.length === 0) throw new ResolutionError('unavailable', `this build has no resolver of its own for ${namespace} names`)
    const askable = resolvers.filter((resolver) => resolver.available?.() !== false)
    if (askable.length === 0) throw new ResolutionError('unavailable', `none of the resolvers of its own for ${namespace} names can be asked now`)
    const failures: ResolutionError[] = []
    let unproven = false
    for (const resolver of askable) {
      try {
        const records = await resolver.resolve(name, signal, report, options)
        if (records.length > 0) return { kind: 'records', records, answeredBy: resolver.id }
        unproven ||= resolver.unprovenAnswerBy?.(records) !== undefined
      } catch (error) {
        signal.throwIfAborted()
        const failure = failureOf(error)
        unproven ||= resolver.unprovenAnswerBy?.(failure) !== undefined
        failures.push(failure)
      }
    }
    if (!failures.every((failure) => failure.failure === 'not-found')) throw combined(failures)
    return { kind: 'nothing', ...(unproven && { unproven: true as const }), ...(failures.length > 0 && { failure: combined(failures) }) }
  }
}

/** The group a namespace's names are asked of: the rows of its own group, else the rows of `*`. The host's own resolvers of a namespace whose group has no row are asked alone, as the list before the first one does. */
function groupOf (entries: readonly NameChainEntry[], namespace: Namespace, hasOwn: boolean): readonly NameChainEntry[] | 'own' {
  const mine = entries.filter((entry) => entry.namespace === namespace)
  if (mine.length > 0) return mine
  if (hasOwn) return 'own'
  return LOCAL_NETWORK_TOP_LEVELS.has(namespace.slice(1)) ? [] : entries.filter((entry) => entry.namespace === '*')
}

export function createNameChains (protocols: readonly Protocol[], names: IntegrationNames, route: IntegrationNamesRoute): NameChains {
  const askerOf = createRowAsker({ asker: names.asker, tunnel: route.tunnel, allowLoopback: route.allowLoopback, budgetMs: route.budgetMs, log: route.log })
  const ownOf = (namespace: Namespace): readonly NameResolver[] => protocols.flatMap((protocol) => protocol.resolvers).filter((resolver) => resolver.namespaces.includes(namespace))
  /** The finished walk of each name (the newest last), the walks under way, and the walks that began and were not forgotten since: only such a walk may leave its end. */
  const kept = new Map<string, Kept>()
  const walking = new Map<string, Walk>()
  const live = new Map<object, string>()
  /** The walks of a front's question that still wait, by the token they are live under: the end a mount's walk of the same name reaches first is theirs, whatever lane their own asks wait in. */
  const adopters = new Map<object, (end: ChainEnd) => void>()
  const forget = (host?: string): void => {
    const spelled = host === undefined ? undefined : spellHost(host)
    if (spelled !== undefined && spelled.kind !== 'name') return
    const name = spelled?.name
    for (const [token, walked] of live) if (name === undefined || walked === name) live.delete(token)
    if (name === undefined) {
      kept.clear()
      walking.clear()
    } else {
      kept.delete(name)
      walking.delete(name)
    }
  }
  names.onChange(() => { forget() })
  const keep = (name: string, end: ChainEnd, said: Said | undefined, taken: boolean, listing?: WalkListing): void => {
    kept.delete(name)
    kept.set(name, { end, at: Date.now(), said, listing, taken })
    while (kept.size > MAX_KEPT_OUTCOMES) {
      const oldest = kept.keys().next()
      if (oldest.done === true) break
      kept.delete(oldest.value)
    }
  }
  const fresh = (held: Kept): boolean => Date.now() - held.at < (held.end.kind === 'stop' ? FAILED_OUTCOME_TTL_MS : OUTCOME_TTL_MS)

  /**
   * Where a test build's fixture seam takes its turn in a group: the place of the host's own row, which the seam stands in for since the host's own resolvers need a chain
   * a test build lacks; else the place of the row the suite named (`standIn`), the resolver of the group a build ships, whose answers a test build cannot make; else the place of
   * the group's last resolver row. Never ahead of a row above that place, so what the person ordered above it answers first, and a row below it is never asked for a name the seam
   * holds, as the resolver it stands in for would have ended the chain there.
   */
  const standInAt = (rows: readonly ChainRow[]): number => {
    const own = rows.findIndex((row) => row.kind === 'integration' && row.own === true)
    if (own >= 0) return own
    const named = rows.findIndex((row) => row.kind === 'integration' && row.standIn === true)
    return named >= 0 ? named : rows.findLastIndex((row) => row.kind === 'integration')
  }

  /**
   * The rows `name`'s chain walks: the group's, with the seam answering in place of one of them when the map holds the name. The row keeps its place, state and title, and
   * its handle when it is the host's own or the one the suite named, so a page a fixture name loaded is held to the rating of the row it was held to. A group with no row to stand in for is the group's.
   */
  function rowsFor (name: string, namespace: Namespace): ChainRow[] {
    const rows = rowsOf(namespace)
    const seam = route.fixtures
    if (seam?.holds(name) !== true) return rows
    const at = standInAt(rows)
    const row = rows[at]
    if (row?.kind !== 'integration') return rows
    const ask: AskRow = async (asked, signal) => ({ kind: 'records', records: await seam.resolve(asked, signal), answeredBy: FIXTURE_RESOLVER_ID })
    const { handle, ...rest } = row
    return rows.map((one, index) => index === at ? { ...rest, ask, ...((row.own === true || row.standIn === true) && handle !== undefined ? { handle } : {}) } : one)
  }

  function rowsOf (namespace: Namespace): ChainRow[] {
    const own = ownOf(namespace)
    const group = groupOf(names.entries(), namespace, own.length > 0)
    const ownRow = (state: NameRowState, handle?: string): ChainRow => ({ kind: 'integration', state, name: own.map((resolver) => resolver.title ?? resolver.id).join(', then '), own: true, ask: askOwn(own, namespace), ...(handle === undefined ? {} : { handle }) })
    if (group === 'own') return [ownRow('on')]
    return group.map((entry): ChainRow => {
      if (isEngineEntry(entry)) return { kind: 'engine', state: entry.closed === undefined ? entry.state ?? 'on' : 'off', ...(entry.closed === undefined ? {} : { closed: entry.closed, ...entry.waits === true ? { waits: true as const } : {} }) }
      const state = entry.state ?? 'on'
      return entry.own === true ? ownRow(state, entry.handle) : { kind: 'integration', state, name: entry.name, ask: askerOf(entry), handle: entry.handle, ...(entry.standIn === true ? { standIn: true as const } : {}) }
    })
  }

  /** Settles after the next change of the rows, or when `signal` ends: what a name waiting for a resolver being added is woken by. */
  const nextChange = async (signal: AbortSignal): Promise<void> => {
    await new Promise<void>((resolve) => {
      if (signal.aborted) {
        resolve()
        return
      }
      const woken = (): void => {
        stop()
        signal.removeEventListener('abort', woken)
        resolve()
      }
      const stop = names.onChange(woken)
      signal.addEventListener('abort', woken, { once: true })
    })
  }

  /**
   * For a namespace whose names wait for a resolver being added: the wait for the next change of the rows (or the end of `signal`), after which the caller looks at the rows again.
   * Undefined for any other namespace, and for one whose install was refused or given up: its names are refused with its reason. The check and the wait for the change are one
   * step, so a change cannot fall between them.
   */
  const awaitOpening = (namespace: Namespace, signal: AbortSignal): Promise<void> | undefined => chainWaits(rowsOf(namespace)) ? nextChange(signal) : undefined

  /**
   * Holds a question about a name whose namespace waits for a resolver being added until the rows change so that one can be asked or its install ends refused, within the walk's own
   * budget and the question's own signal. The host's log says, by namespace and never by name, that a question waited and how long.
   */
  async function holdWhileAdding (namespace: Namespace, signal: AbortSignal | undefined): Promise<void> {
    if (!chainWaits(rowsOf(namespace))) return
    const began = Date.now()
    const limit = deadlineSignal(signal ?? new AbortController().signal, route.budgetMs())
    try {
      for (let holding = awaitOpening(namespace, limit.signal); holding !== undefined && !limit.signal.aborted; holding = awaitOpening(namespace, limit.signal)) {
        // Looked at again at each change of the rows, until one can be asked or the wait has nothing left to wait for.
        await holding
      }
    } finally {
      limit.dispose()
      route.log(`[names] a question about a ${namespace} name waited ${String(Date.now() - began)} ms for its name resolver to be added`)
    }
  }

  /**
   * The end of `name`'s chain: what a mount's walk of it ends in, or the one a front's question left for it, with the line that walk last said. Only a walk made
   * as a plain load is taken or kept: one that follows no offchain lookup is a different question.
   */
  async function endOf (name: string, namespace: Namespace, signal: AbortSignal, report: StepReport | undefined, options: ResolveOptions | undefined): Promise<ChainEnd> {
    // The lane says only whose room the asks take, never what the answer may be, so a walk in the page lane is still a plain load.
    const plain = options?.ccipRead === undefined
    const waited = kept.get(name)
    if (waited !== undefined) {
      const reuse = plain && !waited.taken && Date.now() - waited.at < HANDOFF_TTL_MS
      waited.taken = true
      waited.listing?.close()
      if (reuse) {
        if (waited.said !== undefined) report?.(waited.said.detail, waited.said.fraction)
        return waited.end
      }
    }
    const token = {}
    live.set(token, name)
    try {
      const end = await walkChain(rowsFor(name, namespace), name, { signal, ...(report === undefined ? {} : { report }), ...(options === undefined ? {} : { options }) })
      if (plain && live.has(token)) {
        keep(name, end, undefined, true)
        for (const [waiting, adopt] of adopters) if (live.get(waiting) === name) adopt(end)
      }
      return end
    } finally {
      live.delete(token)
    }
  }

  /** The resolver of a namespace that stands for its whole group. */
  function resolverOf (namespace: Namespace): NameResolver {
    const answered = new WeakMap<object, string>()
    const answeredRow = new WeakMap<object, string>()
    const canonicalName = ownOf(namespace).find((resolver) => resolver.canonicalName !== undefined)?.canonicalName
    return {
      id: INSTALLED_RESOLVER_ID,
      // Read at each resolution: the rows asked go by their own names, the installed ones by the kind when there are several in a row.
      get title () { return chainTitle(rowsOf(namespace)) },
      namespaces: [namespace],
      ...(canonicalName !== undefined && { canonicalName }),
      answeredBy: (records) => answered.get(records) ?? INSTALLED_RESOLVER_ID,
      answeredByRow: (records) => answeredRow.get(records),
      available: () => isChainAvailable(rowsOf(namespace)),
      closed: () => chainClosedWhy(rowsOf(namespace)),
      awaitsOpening: (signal) => awaitOpening(namespace, signal),
      async resolve (name, signal = new AbortController().signal, report, options): Promise<NameRecord[]> {
        const end = await endOf(name, namespace, signal, report, options)
        switch (end.kind) {
          case 'records': {
            const records = [...end.records]
            answered.set(records, end.answeredBy)
            if (end.row !== undefined) answeredRow.set(records, end.row)
            return records
          }
          case 'stop': throw end.error
          // A mount is a request that already reached this host, which the engine cannot serve: what the rows above it found is all there is to say.
          case 'engine': throw new ResolutionError('not-found', `${name} is not one a name resolver serves: the rows above the browser's own networking found nothing for it`)
          case 'addresses': throw new ResolutionError('unavailable', `${name} is at the address of a server, which Orivon does not serve pages from`)
        }
      }
    }
  }

  /**
   * The walk of `name` for a front's question: the one under way, shared by every question while it runs, or the end kept from an earlier walk while a resolution is
   * kept. A walk the list or a forget overtook is made again for the questions waiting on it, once, and is a stop when that one is overtaken too. A walk that is stopped
   * because no question waits for it (`left`) leaves nothing: it is neither kept nor made again.
   */
  function walkFor (name: string, namespace: Namespace, host: string, again = false): Walk {
    const running = walking.get(name)
    if (running !== undefined) return running
    const held = kept.get(name)
    if (held !== undefined && fresh(held)) return { end: Promise.resolve(held.end), stop: new AbortController(), waiting: 0 }
    const token = {}
    live.set(token, name)
    const stop = new AbortController()
    const limit = deadlineSignal(stop.signal, route.budgetMs())
    let said: Said | undefined
    const rows = rowsFor(name, namespace)
    const listing = listWalk(route.listWalk, host, name, chainTitle(rows), HANDOFF_TTL_MS)
    const report: StepReport = (detail, fraction) => {
      said = { detail, ...(fraction === undefined ? {} : { fraction }) }
      listing?.report(detail, fraction)
    }
    const own = (async (): Promise<ChainEnd> => {
      try {
        return await walkChain(rows, name, { signal: limit.signal, report })
      } catch (error) {
        const slow = limit.timeout.aborted
        const failure = slow ? new ResolutionError('unavailable', `${name} took longer than a name may take`) : failureOf(error)
        return { kind: 'stop', reason: failure.failure, error: failure }
      } finally {
        limit.dispose()
      }
    })()
    // The question is for a name a page may be opening: the mount of that page asks in the page lane and the question in the lane of the page's own names, where it can wait
    // as long as they take. The end the mount reaches first answers it, and the question's own asks, still waiting for room, are stopped.
    let adopted = false
    const handed = new Promise<ChainEnd>((resolve) => {
      adopters.set(token, (end) => {
        adopted = true
        resolve(end)
        stop.abort()
      })
    })
    const run: Promise<ChainEnd> = Promise.race([own, handed]).then(async (end) => {
      adopters.delete(token)
      if (adopted) listing?.close()
      else listing?.ended(end)
      const current = live.delete(token)
      if (walking.get(name) === walk) walking.delete(name)
      if (stop.signal.aborted) return end
      if (current) {
        keep(name, end, said, false, listing)
        return end
      }
      if (!again) {
        const next = walkFor(name, namespace, host, true)
        walk.taken = next
        next.waiting += walk.waiting
        return await next.end
      }
      const error = new ResolutionError('unavailable', `${name} was being looked up when the name resolvers changed`)
      return { kind: 'stop', reason: error.failure, error }
    })
    const walk: Walk = { end: run, stop, waiting: 0 }
    walking.set(name, walk)
    return walk
  }

  /** One question about `name` no longer waits on `walk` (it was answered or cancelled): the walk is stopped, and no later question joins it, when none is left. */
  function left (name: string, walk: Walk): void {
    let current = walk
    while (current.taken !== undefined) current = current.taken
    current.waiting -= 1
    if (current.waiting > 0) return
    if (walking.get(name) === current) walking.delete(name)
    current.stop.abort()
  }

  return {
    protocols: protocols.map((protocol) => {
      if (protocol.descriptor.topLevelDomains.length === 0) return protocol
      const namespaces = protocol.descriptor.topLevelDomains.map((domain) => `.${domain}` as Namespace)
      const kept = protocol.resolvers.flatMap((resolver) => {
        const left = resolver.namespaces.filter((namespace) => !namespaces.includes(namespace))
        return left.length === 0 ? [] : [{ ...resolver, namespaces: left }]
      })
      return defineProtocol(protocol.descriptor, { resolvers: [...kept, ...namespaces.map(resolverOf)], sources: protocol.sources })
    }),
    async outcome (host, signal) {
      const spelled = spellHost(host)
      if (spelled.kind === 'engine') return { kind: 'engine' }
      if (spelled.kind === 'invalid') return { kind: 'stop', reason: 'invalid-name' }
      // The protocols serve these from their own resolvers, which no group decides: a name resolver is never asked for one, and the engine never takes it.
      if (spelled.namespace === `.${ADDRESS_SUFFIX}`) return { kind: 'content' }
      // No group names the domain and none stands for every other name: the router sends such a host to the engine.
      if (rowsOf(spelled.namespace).length === 0) return { kind: 'engine' }
      signal?.throwIfAborted()
      await holdWhileAdding(spelled.namespace, signal)
      signal?.throwIfAborted()
      const walk = walkFor(spelled.name, spelled.namespace, host)
      walk.waiting += 1
      try {
        return outcomeOf(await unlessAborted(walk.end, signal))
      } finally {
        left(spelled.name, walk)
      }
    },
    forget,
    resolverOf
  }
}
