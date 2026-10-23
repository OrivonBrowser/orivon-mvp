// The canonical fallback rule across every registered protocol: a host's
// namespace picks its resolvers, and every gatherer may load the records,
// each tried in order, the next taking over when one fails. `walk` is the
// same rule over the person's load order: one source per row, a share of
// the time for each, and a stop where a row asks.

import { ProtocolAddresses } from './address.js'
import type { Protocol } from './protocol.js'
import type { LoadRow } from './resolution/load-order.js'
import { GatewaysOffered, ResolutionError, SourceOffered, mostSpecificFailure } from './resolution/records.js'
import type { ContentRoot, NameRecord, RecordType, ResolutionFailure, SourceChecks, SourceFailure } from './resolution/records.js'
import type { DataGatherer, MountedSite, NameResolver, Namespace, ServedFrom } from './resolution/providers.js'
import { deadlineSignal, unlessAborted } from './resolution/timing.js'
import { planWalk, pointerKey, recordTypeOf, subDeadlineMs } from './resolution/walk.js'
import type { WalkPlan } from './resolution/walk.js'

export interface ResolvedName {
  readonly name: string
  readonly resolver: string
  readonly records: readonly NameRecord[]
}

interface Attempt {
  readonly provider: string
  readonly failure: ResolutionFailure
  readonly message: string
  readonly sourceFault: boolean
  /** The provider could not serve, and public gateways could, if the person says so. */
  readonly offersGateways?: boolean
}

function attemptOf (provider: string, error: unknown): Attempt {
  if (error instanceof ResolutionError) return { provider, failure: error.failure, message: error.message, sourceFault: error.sourceFault, ...(error instanceof GatewaysOffered && { offersGateways: true }) }
  // A bug is not an answer: it must never look like one, nor like a proven absence.
  return { provider, failure: 'unavailable', message: error instanceof Error ? error.message : String(error), sourceFault: false }
}

function exhausted (what: string, attempts: readonly Attempt[]): ResolutionError {
  const reasons = attempts.map((a) => `${a.provider}: ${a.message}`).join('; ')
  const failure = mostSpecificFailure(attempts.map((a) => a.failure))
  // The offer survives only while nothing worse than "could not get it" was found: a lie or a missing name is not cured by asking a gateway. A source fault is kept only when every unverifiable attempt was one.
  if (failure === 'unavailable' && attempts.some((a) => a.offersGateways === true)) return new GatewaysOffered(`${what} (${reasons})`)
  const sourceFault = failure === 'unverifiable' && attempts.filter((a) => a.failure === 'unverifiable').every((a) => a.sourceFault)
  return new ResolutionError(failure, `${what} (${reasons})`, sourceFault)
}

export interface WalkRequest {
  readonly order: readonly LoadRow[]
  /** The whole load's end: aborting it stops the walk. */
  readonly signal: AbortSignal
  readonly partition?: string
  /** When the whole load runs out, in epoch milliseconds: each row gets a share of what is left. */
  readonly deadlineAt: number
  /** Whether the person said yes, for this load, to the row the walk would stop to ask about. Asked at most once, and only then. */
  readonly consent?: (row: string) => boolean
  readonly prefer?: string
  readonly only?: RecordType
  /** Told each row just before it is tried. */
  readonly loading?: (row: string) => void
}

export interface WalkedSite {
  readonly site: MountedSite
  /** Every (row, record) pair the order could load, for a caller that compares sources. */
  readonly candidates: WalkPlan['candidates']
}

function checksOf (root: ContentRoot | undefined, record: RecordType): SourceChecks {
  if (root === undefined) return record === 'http' ? 'unprotected' : 'unchecked'
  return root.kind === 'ddoc' ? 'ddoc' : 'verified'
}

export class ProtocolRegistry {
  readonly addresses: ProtocolAddresses
  private readonly resolvers: readonly NameResolver[]
  private readonly gatherers: readonly DataGatherer[]
  private readonly schemeByGatherer: ReadonlyMap<string, string>
  private readonly sourceByRow: ReadonlyMap<string, DataGatherer>

  /** Resolvers and gatherers are tried in the order their protocols are given. */
  constructor (protocols: readonly Protocol[]) {
    this.addresses = new ProtocolAddresses(protocols.map((p) => p.descriptor))
    this.resolvers = protocols.flatMap((p) => p.resolvers)
    this.gatherers = protocols.flatMap((p) => p.gatherers)
    const sources = new Map<string, DataGatherer>()
    for (const source of protocols.flatMap((p) => p.sources ?? [])) {
      if (sources.has(source.row)) throw new Error(`two protocols declare the row ${source.row}`)
      sources.set(source.row, source.gatherer)
    }
    this.sourceByRow = sources
    this.schemeByGatherer = new Map(protocols.flatMap((p) => {
      const scheme = p.descriptor.schemes[0]
      return scheme === undefined ? [] : p.gatherers.map((g): [string, string] => [g.id, scheme])
    }))
  }

  /** The address scheme of the protocol that owns the gatherer: where a site it mounted lives (`bzz` for Swarm's). Undefined for a protocol with no scheme. */
  schemeOfGatherer (gatherer: string): string | undefined {
    return this.schemeByGatherer.get(gatherer)
  }

  private resolversFor (namespace: Namespace): NameResolver[] {
    return this.resolvers.filter((r) => r.namespaces.includes(namespace))
  }

  /** Whether any resolver answers the namespace this host is in. */
  handles (host: string): boolean {
    const served = this.addresses.servedName(host)
    return served !== undefined && this.resolversFor(served.namespace).length > 0
  }

  /** A scheme's one spelling of `name`, from the first resolver of that scheme that defines one. Throws a ResolutionError. */
  canonicalName (scheme: string, name: string): string {
    const candidates = this.resolversFor(`${scheme}:`)
    if (candidates.length === 0) throw new ResolutionError('not-found', `no protocol serves ${scheme}://`)
    const canonical = candidates.find((r) => r.canonicalName !== undefined)?.canonicalName
    return canonical === undefined ? name.toLowerCase() : canonical(name)
  }

  async resolve (host: string, signal?: AbortSignal): Promise<ResolvedName> {
    const served = this.addresses.servedName(host)
    const candidates = served === undefined ? [] : this.resolversFor(served.namespace)
    if (served === undefined || candidates.length === 0) throw new ResolutionError('not-found', `no resolver handles ${host}`)
    const attempts: Attempt[] = []
    for (const resolver of candidates) {
      try {
        const records = await resolver.resolve(served.name, signal)
        if (records.length > 0) return { name: served.name, resolver: resolver.id, records }
        attempts.push({ provider: resolver.id, failure: 'not-found', message: 'no usable record', sourceFault: false })
      } catch (error) {
        attempts.push(attemptOf(resolver.id, error))
      }
    }
    throw exhausted(`${served.name} could not be resolved`, attempts)
  }

  /** `loading` is told each gatherer's id just before it is tried, so a caller learns where the content lives before any of it is fetched. */
  async mount (name: string, records: readonly NameRecord[], signal?: AbortSignal, partition?: string, loading?: (gatherer: string) => void): Promise<MountedSite> {
    const candidates = this.gatherers.filter((g) => g.supports(records))
    if (candidates.length === 0) throw new ResolutionError('unsupported', `no gatherer can load ${name}'s records`)
    const attempts: Attempt[] = []
    for (const gatherer of candidates) {
      try {
        loading?.(gatherer.id)
        return await gatherer.mount(name, records, signal, partition)
      } catch (error) {
        attempts.push(attemptOf(gatherer.id, error))
      }
    }
    throw exhausted(`${name} could not be loaded`, attempts)
  }

  /**
   * Loads `name` through the rows of `request.order`, each trying the records of its type with a share of the time left, and returns the
   * first site that loads. Throws what `mount` throws, and a `SourceOffered` for the row the walk stops at when nothing worse than
   * "could not get it" happened before it.
   */
  async walk (name: string, records: readonly NameRecord[], request: WalkRequest): Promise<WalkedSite> {
    const { signal, partition, deadlineAt } = request
    const options = { gathered: new Set(this.sourceByRow.keys()), ...(request.prefer !== undefined && { prefer: request.prefer }), ...(request.only !== undefined && { only: request.only }) }
    let plan = planWalk(records, request.order, options)
    const stop = plan.steps.at(-1)
    const consented = new Set<string>()
    if (stop?.kind === 'ask' && request.consent?.(stop.row) === true) {
      consented.add(stop.row)
      plan = planWalk(records, request.order, { ...options, consented })
    }
    if (plan.steps.length === 0) throw new ResolutionError('unsupported', `no source can load ${name}'s records`)
    const what = `${name} could not be loaded`
    const attempts: Attempt[] = []
    const failed: SourceFailure[] = []
    const dropped = new Set<string>()
    const record = (row: string, type: RecordType, attempt: Attempt): void => {
      attempts.push(attempt)
      failed.push({ source: row, record: type, failure: attempt.failure, sourceFault: attempt.sourceFault, message: attempt.message })
    }
    for (const [index, step] of plan.steps.entries()) {
      if (step.kind === 'ask') {
        if (attempts.length === 0) throw new SourceOffered(step.row, `${what}: the row ${step.row} is set to ask`)
        const error = exhausted(what, attempts)
        throw error.failure === 'unavailable' || (error.failure === 'unverifiable' && error.sourceFault) ? new SourceOffered(step.row, error.message) : error
      }
      const key = pointerKey(step.record.pointer)
      const type = recordTypeOf(step.record) ?? step.record.type
      if (dropped.has(key)) continue
      if (signal.aborted) {
        record(step.row, type, { provider: step.row, failure: 'unavailable', message: 'the time for this load ran out', sourceFault: false })
        throw exhausted(what, attempts)
      }
      const attemptsLeft = plan.steps.slice(index).filter((later) => later.kind === 'try' && !dropped.has(pointerKey(later.record.pointer))).length
      const budget = subDeadlineMs(deadlineAt - Date.now(), attemptsLeft)
      const gatherer = this.sourceByRow.get(step.row) as DataGatherer
      request.loading?.(step.row)
      const timed = deadlineSignal(signal, budget)
      try {
        const mounted = await unlessAborted(gatherer.mount(name, [step.record], timed.signal, partition), timed.timeout)
        const reason = consented.has(step.row) ? mounted.servedFrom?.reason ?? 'you said yes to loading it this way, for this one load' : mounted.servedFrom?.reason
        const servedFrom: ServedFrom = { ...mounted.servedFrom, source: step.row, record: type, checks: checksOf(mounted.root, type), ...(reason !== undefined && { reason }), failed }
        return { site: { ...mounted, servedFrom }, candidates: plan.candidates }
      } catch (error) {
        const attempt = attemptOf(step.row, error)
        record(step.row, type, timed.timeout.aborted && !signal.aborted && !attempt.sourceFault
          ? { provider: step.row, failure: 'unavailable', message: `did not answer within ${String(Math.round(budget / 100) / 10)} s`, sourceFault: false }
          : attempt)
        const worst = attempts[attempts.length - 1] as Attempt
        if (signal.aborted) throw exhausted(what, attempts)
        if (worst.failure === 'not-found' || worst.failure === 'unsupported') dropped.add(key)
        else if (worst.failure === 'invalid-name' || worst.failure === 'not-synced' || (worst.failure === 'unverifiable' && !worst.sourceFault)) throw exhausted(what, attempts)
      } finally {
        timed.dispose()
      }
    }
    throw exhausted(what, attempts)
  }
}
