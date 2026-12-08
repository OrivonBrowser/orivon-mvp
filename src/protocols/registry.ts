// The canonical fallback rule across every registered protocol: a host's
// namespace picks its resolvers, each tried in order, the next taking over
// when one fails. `walk` loads the records the same way over the person's
// load order: one source per row, a share of the time for each, and a stop
// where a row asks.

import { PLAIN_ORIGIN, ProtocolAddresses } from './address.js'
import { closedNamespaceWords } from './closed-namespace.js'
import type { Protocol } from './protocol.js'
import { CHECK_WORDS, badgeOfType, rowNameOf, rowTypeOf } from './resolution/load-order.js'
import type { InstalledRows, LoadRow } from './resolution/load-order.js'
import { yesReasonOf } from './row-says.js'
import { GatewaysOffered, IDENTITY_TEXT, NoIntegrationNow, RecordsNotLoaded, ResolutionError, SourceHeld, SourceOffered, mostSpecificFailure, sourceOffered } from './resolution/records.js'
import type { ContentIdentity, ContentRoot, NameRecord, RecordType, ResolutionFailure, SourceChecks, SourceFailure } from './resolution/records.js'
import type { DataGatherer, MountedSite, NameResolver, Namespace, ResolveOptions, ServedFrom } from './resolution/providers.js'
import { openStep } from './resolution/progress.js'
import type { StepHandle } from './resolution/progress.js'
import { readPointerOf } from './resolution/record-address.js'
import type { LoadProgress } from './resolution/progress.js'
import { deadlineSignal, unlessAborted } from './resolution/timing.js'
import { checkReport } from '../standards/record-identity.js'
import type { ReportCheck } from '../standards/record-identity.js'
import { isDataStep, isHeldStep, planWalk, pointerKey, recordTypeOf, subDeadlineMs, tryStep } from './resolution/walk.js'
import type { HeldTransport, WalkPlan, WalkStep } from './resolution/walk.js'

export interface ResolvedName {
  readonly name: string
  readonly resolver: string
  /** The handle of the row of the person's order whose records these are, when a row of a group chose them. */
  readonly row?: string
  readonly records: readonly NameRecord[]
}

interface Attempt {
  readonly provider: string
  readonly failure: ResolutionFailure
  readonly message: string
  readonly sourceFault: boolean
  /** The walk's pointer key of the record the attempt was for; absent for a resolver's. */
  readonly key?: string
  /** The provider could not serve, and public gateways could, if the person says so. */
  readonly offersGateways?: boolean
  /** The row answered that no integration is on for its scheme. */
  readonly noIntegration?: NoIntegrationNow
}

function attemptOf (provider: string, error: unknown): Attempt {
  if (error instanceof ResolutionError) return { provider, failure: error.failure, message: error.message, sourceFault: error.sourceFault, ...(error instanceof GatewaysOffered && { offersGateways: true }), ...(error instanceof NoIntegrationNow && { noIntegration: error }) }
  // A bug is not an answer: it must never look like one, nor like a proven absence.
  return { provider, failure: 'unavailable', message: error instanceof Error ? error.message : String(error), sourceFault: false }
}

function exhausted (what: string, attempts: readonly Attempt[], installed?: InstalledRows, said?: string): ResolutionError {
  const reasons = attempts.map((a) => `${rowNameOf(a.provider, installed)}: ${a.message}`).join('; ')
  // Every row that was asked said no integration is on for what it reads: the person is told that, and not that the address could not be loaded.
  const idle = attempts.find((a) => a.noIntegration !== undefined)?.noIntegration
  if (idle !== undefined && attempts.every((a) => a.noIntegration !== undefined)) return idle
  const failure = mostSpecificFailure(attempts.map((a) => a.failure))
  // The offer survives only while nothing worse than "could not get it" was found: a lie or a missing name is not cured by asking a gateway. A source fault is kept only when every unverifiable attempt was one.
  if (failure === 'unavailable' && attempts.some((a) => a.offersGateways === true)) return new GatewaysOffered(`${what} (${reasons})`)
  const sourceFault = failure === 'unverifiable' && attempts.filter((a) => a.failure === 'unverifiable').every((a) => a.sourceFault)
  return new ResolutionError(failure, `${what} (${reasons})`, sourceFault, failure === 'not-found' ? said : undefined)
}

const WORDS_OF_LIST = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' })

/** What the page of a name with nothing to open says: who looked, by the name a person knows them by, and that none had a usable answer. */
function nothingFoundWords (name: string, resolvers: readonly string[]): string | undefined {
  return resolvers.length === 0 ? undefined : `No record was found for ${name}: ${WORDS_OF_LIST.format(resolvers)} gave no usable answer.`
}

/** A web server's files are checked against the DDOC record of the name, so its row is handed that record with the one it loads; so is a source that says it checks files that way. */
function anchorsFor (row: string, records: readonly NameRecord[], gatherer: DataGatherer | undefined): NameRecord[] {
  return row === 'https' || row === 'http' || gatherer?.checksDdoc === true ? records.filter((record) => record.type === 'ddoc') : []
}

/** What a question about a held load calls the source of a row that asks an integration for a scheme's addresses, where a server would be named. */
const readerOf = (row: string, installed: InstalledRows): string | undefined => {
  const integration = Object.hasOwn(installed, row) ? installed[row]?.integration : undefined
  return integration === undefined ? undefined : `the integration ${integration}`
}

/** The host of the first web server a record of `records` names, for the offer to load from it. */
function serverOf (records: readonly NameRecord[]): string | undefined {
  for (const record of records) {
    if (record.pointer.kind === 'url' && URL.canParse(record.pointer.url)) return new URL(record.pointer.url).host
  }
  return undefined
}

/** What the step list says of a load held for a source nothing can check, and of a plain http server a site that keeps data is offered. */
const HELD_WORDS = 'a source Orivon cannot check, held until you answer'
const DATA_WORDS = 'plain HTTP cannot be checked, and this site keeps data here'
export const WAITING_WORDS = 'waiting for your answer'
export const LOADING_LABEL = 'Loading the content'

/** The name resolver or Ethereum node `unproven`, in words, that said where `step`'s record points without proving it. */
const unprovenWho = (step: Extract<WalkStep, { kind: 'try' }>, unproven: string): string =>
  step.record.provenance.via === 'integration' ? `the name resolver ${unproven}` : `the Ethereum node ${unproven}`

/** The hold at `step`, in the few words a step list gives it. */
const heldWords = (step: Extract<WalkStep, { kind: 'try' }>): string => step.unprovenBy === undefined ? HELD_WORDS : `${unprovenWho(step, step.unprovenBy)} does not prove its answers`

/** The hold at `step`, a source nothing can check reached by a site that holds permissions the person has not confirmed for one. A load an unproven Ethereum node or an installed name resolver pointed at is held whatever the row, and the question names it. */
function heldAt (name: string, step: Extract<WalkStep, { kind: 'try' }>, installed: InstalledRows, nameRow?: string): SourceHeld {
  const server = serverOf([step.record]) ?? readerOf(step.row, installed)
  if (step.unprovenBy !== undefined) {
    const said = step.record.provenance
    const through = said.via === 'integration' ? { ...(nameRow === undefined ? {} : { row: nameRow }), nodes: said.provedBy ?? [] } : undefined
    return new SourceHeld(step.row, `${name} holds permissions it was given while its files were checked, and ${unprovenWho(step, step.unprovenBy)}, which said where it points, does not prove its answers, so its content is held back until the person answers`, server, step.unprovenBy, through === undefined ? undefined : true, through)
  }
  return new SourceHeld(step.row, `${name} holds permissions it was given while its files were checked, so a source Orivon cannot check is held back until the person answers`, server)
}

/** What a resolver's answer says of itself in a step list: how many records, and of which kinds. Never throws: a list that cannot be worded is still a count. */
function foundWords (records: readonly NameRecord[]): string {
  const count = `Found ${String(records.length)} ${records.length === 1 ? 'record' : 'records'}`
  try {
    return `${count}: ${[...new Set(records.map((record) => badgeOfType(recordTypeOf(record) ?? record.type)))].join(', ')}`
  } catch {
    return count
  }
}

/** The name a resolver's step goes by, read without trusting the resolver to let it be read. */
function titleOf (resolver: NameResolver): string {
  try {
    return resolver.title ?? resolver.id
  } catch {
    return resolver.id
  }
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
  /** The transports over which the site holds permissions the person has not confirmed for a source nothing can check: an unchecked row of such a transport is not fetched from, and the walk ends in a `SourceHeld` at it. */
  readonly holdUnchecked?: readonly HeldTransport[]
  /** The handle main gave the name resolver whose records the walk is given: a `SourceHeld` at one of its records says it, so main can tell whose word the hold is for. */
  readonly nameRow?: string
  /** The site keeps data in this browser (cookies, local storage, IndexedDB, caches): its plain `http` row nothing can check is offered, not fetched from, unless the person said yes to it or chose it for the site. */
  readonly holdsSiteData?: boolean
  /** Told each row just before it is tried. */
  readonly loading?: (row: string) => void
  /** The steps this load lists: the walk opens one for each (row, record) it tries and for the row it stops at to ask. Absent: none. */
  readonly progress?: LoadProgress
  /** Whom the load is for, in the words of a progress line, when it is not a load of the name: handed to every source as `MountHints.party`. */
  readonly party?: string
  /** A row whose content the core could not check is a failed row, and the next is tried: the answer is for a page, which is told the content's identity. */
  readonly checkedOnly?: true
  /**
   * For a `checkedOnly` walk, whether the word of the installed reader behind a row counts as the check of its bytes (main's answer: how the person's providers rate the reader). A row whose only
   * check is that word, and whose word does not count, is a failed row like one that checked nothing, and the next is tried, so a reader rated Level 1 placed first never denies content a later row
   * serves checked. Absent: no reader's word counts.
   */
  readonly readerCounts?: (row: string, signal?: AbortSignal) => Promise<boolean>
}

export interface WalkedSite {
  readonly site: MountedSite
  /** Every (row, record) pair the order could load, for a caller that compares sources. */
  readonly candidates: WalkPlan['candidates']
  /** The row the walk would stop at, to ask, after the one that served this site, for the very content it served: where the person is offered a way on when that row cannot give the page. */
  readonly askAfter?: string
}

/**
 * The record types whose content the host hashes itself, so a source's word that it checked the bytes is never the check of its own: the one exception is the word of a reader whose protocol
 * declares the type its identity (`checksIdentity`), which counts only up to that reader's own level (`ADR-TBD-a-protocols-report-of-an-identity-is-believed-up-to-its-own-level`).
 */
const HASHED_BY_HOST: ReadonlySet<RecordType> = new Set(['ipfs', 'bzz'])

/**
 * An identity a source reported is verified once the core has checked it against the record: it is the identity the record names, so the source's own check of its bytes is
 * against the name's. Not for IPFS or Swarm content, whose blocks the host's own gatherers hash: a source's report of an identity says nothing of bytes the host did not check, unless `readerChecks`:
 * the row is read by a protocol that declares that record type its identity, which hashes every block itself. That is the reader's word and counts as a check only up to the reader's own level:
 * `readersWord` says an answer rests on it, and the walk names the reader on the answer (`ServedFrom.checkedBy`), so that what the reader is rated at limits what the answer shows.
 */
function checksOf (root: ContentRoot | ContentIdentity | undefined, record: RecordType, report: ReportCheck, readerChecks = false): SourceChecks {
  if (root === undefined) return record === 'http' ? 'unprotected' : 'unchecked'
  if ('identity' in root) return report.ok && report.fixed && (readerChecks || !HASHED_BY_HOST.has(record)) ? 'verified' : 'unchecked'
  return root.kind === 'ddoc' ? 'ddoc' : 'verified'
}

/** Whether a verified answer rests on the word of the installed row that gave it: the check is the identity the row reported, and no hash of the host's own covers its bytes. */
/**
 * Whether an answer is the identity an installed reader that hashes every block reported for a record that fixes none (a key whose latest value only a reader could read): that identity is the reader's word
 * alone, so it is no check of the bytes (`checksOf` leaves the answer `unchecked`), and the walk names the reader beside it (`ServedFrom.keyedBy`) so that what it is rated at limits what a page or a pin of it shows.
 */
function keyedReader (root: ContentRoot | ContentIdentity | undefined, report: ReportCheck, row: string, installed: InstalledRows): boolean {
  return root !== undefined && 'identity' in root && report.ok && !report.fixed && Object.hasOwn(installed, row) && installed[row]?.checksIdentity === true
}

function readersWord (root: ContentRoot | ContentIdentity | undefined, checks: SourceChecks, row: string, installed: InstalledRows): boolean {
  return checks === 'verified' && root !== undefined && 'identity' in root && Object.hasOwn(installed, row)
}

/** Throws, as a source that sent what failed its check, unless the identity `mounted` reports is one `record` and the type of `row` allow (`../standards/record-identity.ts`). */
function checkedReport (mounted: MountedSite, type: RecordType, record: NameRecord): ReportCheck {
  const root = mounted.root
  if (root !== undefined && 'identity' in root && !IDENTITY_TEXT.test(root.identity)) {
    throw new ResolutionError('unverifiable', 'it reported an identity that is not text a score provider files content under', true)
  }
  const read = readPointerOf(type, record.pointer, mounted.pointers)
  const report = checkReport(type, { pointer: read.pointer }, root, read.followed)
  if (!report.ok) throw new ResolutionError('unverifiable', `its report of what it loaded was refused: ${report.reason}`, true)
  return report
}

export class ProtocolRegistry {
  readonly addresses: ProtocolAddresses
  /** The handles of the integrations that read the rows protocols brought, which this table holds: a page one of them served is answered again only while it is still among them. */
  readonly readers = new Set<string>()
  private readonly resolvers: readonly NameResolver[]
  private readonly sourceByRow: ReadonlyMap<string, DataGatherer>
  /** The address scheme of what each row serves, for the rows whose source names one. */
  private readonly schemeByRow: ReadonlyMap<string, string>
  /** The rows installed integrations brought, which the built-in table does not know the type or the name of. */
  private readonly installed: InstalledRows

  /** The resolver of a namespace no protocol serves, which the name resolvers the person put on the integration path make while the browser runs. */
  private readonly liveResolverOf: (namespace: Namespace) => NameResolver | undefined

  /** Resolvers are tried in the order their protocols are given; `liveResolverOf` answers for a top-level domain none of them serves, asked at each resolution. */
  constructor (protocols: readonly Protocol[], liveResolverOf: (namespace: Namespace) => NameResolver | undefined = () => undefined) {
    this.liveResolverOf = liveResolverOf
    this.addresses = new ProtocolAddresses(protocols.map((p) => p.descriptor))
    this.resolvers = protocols.flatMap((p) => p.resolvers)
    const sources = new Map<string, DataGatherer>()
    const schemes = new Map<string, string>()
    const installed: Record<string, InstalledRows[string]> = {}
    for (const source of protocols.flatMap((p) => p.sources ?? [])) {
      if (sources.has(source.row)) throw new Error(`two protocols declare the row ${source.row}`)
      sources.set(source.row, source.gatherer)
      if (source.scheme !== undefined) schemes.set(source.row, source.scheme)
      if (source.installed !== undefined) installed[source.row] = source.installed
    }
    this.sourceByRow = sources
    this.schemeByRow = schemes
    this.installed = installed
  }

  /** The rows installed integrations brought, by id. */
  installedRows (): InstalledRows {
    return this.installed
  }

  /**
   * What a name whose records `row` is tried for is shown under: the address scheme its source names, `PLAIN_ORIGIN` for a source that names none (a web server's, an installed
   * gatherer that declares none), and undefined for a row no source loads through.
   */
  shownSchemeOfRow (row: string): string | undefined {
    return this.sourceByRow.has(row) ? this.schemeByRow.get(row) ?? PLAIN_ORIGIN : undefined
  }

  /** The type of record row `row` loads, for a built-in row and for one an installed integration brought. */
  typeOfRow (row: string): RecordType | undefined {
    return rowTypeOf(row, this.installed)
  }

  private resolversFor (namespace: Namespace): NameResolver[] {
    const served = this.resolvers.filter((r) => r.namespaces.includes(namespace) && r.available?.() !== false)
    if (served.length > 0 || !namespace.startsWith('.')) return served
    const live = this.liveResolverOf(namespace)
    return live === undefined || live.available?.() === false ? [] : [live]
  }

  /** Why `namespace` is closed, when a resolver of it says so (`NameResolver.closed`): those the protocols serve it with, then the live one. */
  private closedWhy (namespace: Namespace): string | undefined {
    const live = namespace.startsWith('.') ? this.liveResolverOf(namespace) : undefined
    for (const resolver of [...this.resolvers.filter((each) => each.namespaces.includes(namespace)), ...live === undefined ? [] : [live]]) {
      const why = resolver.closed?.()
      if (why !== undefined) return why
    }
    return undefined
  }

  /** The first resolver that says why `namespace` is closed, in the order `closedWhy` asks. */
  private closedBy (namespace: Namespace): NameResolver | undefined {
    const live = namespace.startsWith('.') ? this.liveResolverOf(namespace) : undefined
    return [...this.resolvers.filter((each) => each.namespaces.includes(namespace)), ...live === undefined ? [] : [live]].find((resolver) => resolver.closed?.() !== undefined)
  }

  /**
   * Holds a load or a read of a name under a namespace that is closed only while the name resolver for it is being added, until the rows change so that a resolver can ask it or the install
   * ends refused or given up: the registry then goes on, and a namespace still closed is refused in its own words. Held no longer than `signal`, the deadline of the load or call that asked;
   * a call that names none does not wait. The wait is a step of the load, so a report says that it waited and for how long, and nothing is looked up anywhere else meanwhile.
   */
  private async whileAdding (namespace: Namespace, signal: AbortSignal | undefined, progress: LoadProgress | undefined): Promise<void> {
    if (signal === undefined) return
    let step: StepHandle | undefined
    let waited = false
    try {
      while (!signal.aborted && this.resolversFor(namespace).length === 0) {
        const holding = this.closedBy(namespace)?.awaitsOpening?.(signal)
        if (holding === undefined) return
        if (!waited) {
          waited = true
          step = openStep(progress, { stage: 'name', by: 'Name resolver', label: 'Waiting for the name resolver to be added' })
        }
        await holding
      }
    } finally {
      if (waited) {
        if (this.resolversFor(namespace).length > 0) step?.done('its name resolver was added')
        else step?.failed('its name resolver was not added in time')
      }
    }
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

  /** `progress` lists a name step for each resolver tried, each handed the report of its own; `options` is handed to each resolver as it is. */
  async resolve (host: string, signal?: AbortSignal, progress?: LoadProgress, options?: ResolveOptions): Promise<ResolvedName> {
    const served = this.addresses.servedName(host)
    if (served !== undefined) await this.whileAdding(served.namespace, signal, progress)
    const candidates = served === undefined ? [] : this.resolversFor(served.namespace)
    if (served === undefined || candidates.length === 0) {
      // A namespace the router keeps closed for a resolver not added yet is no namespace "no resolver is on" for: the name may well have a record.
      const closed = served === undefined ? undefined : this.closedWhy(served.namespace)
      if (served !== undefined && closed !== undefined) throw new ResolutionError('unavailable', `no resolver handles ${host}: ${closed}`, false, closedNamespaceWords(served.name, closed, served.namespace))
      const said = served?.namespace.startsWith('.') === true ? `No name resolver is on for ${served.namespace} names, so ${served.name} cannot be looked up.` : undefined
      throw new ResolutionError('not-found', `no resolver handles ${host}`, false, said)
    }
    const label = served.namespace.endsWith(':') ? 'Reading the address' : `Finding where ${served.name} points`
    const attempts: Attempt[] = []
    const foundNothing: string[] = []
    for (const resolver of candidates) {
      const step = openStep(progress, { stage: 'name', by: titleOf(resolver), label })
      try {
        const records = await resolver.resolve(served.name, signal, step?.report, options)
        if (records.length > 0) {
          const row = resolver.answeredByRow?.(records)
          const answered = { name: served.name, resolver: resolver.answeredBy?.(records) ?? resolver.id, ...(row === undefined ? {} : { row }), records }
          step?.done(foundWords(records))
          return answered
        }
        attempts.push({ provider: resolver.id, failure: 'not-found', message: 'no usable record', sourceFault: false })
        foundNothing.push(titleOf(resolver))
        step?.failed('no usable record')
      } catch (error) {
        const attempt = attemptOf(resolver.id, error)
        attempts.push(attempt)
        if (attempt.failure === 'not-found') foundNothing.push(titleOf(resolver))
        step?.failed(attempt.message)
      }
    }
    throw exhausted(`${served.name} could not be resolved`, attempts, undefined, nothingFoundWords(served.name, foundNothing))
  }

  /**
   * Loads `name` through the rows of `request.order`, each trying the records of its type with a share of the time left, and returns the
   * first site that loads. Throws a `ResolutionError`: a `SourceOffered` for the row the walk stops at when nothing worse than
   * "could not get it" happened before it.
   */
  async walk (name: string, records: readonly NameRecord[], request: WalkRequest): Promise<WalkedSite> {
    try {
      return await this.walkRecords(name, records, request)
    } catch (error) {
      // A name with nothing at all to load, or only content this build cannot load, is shown what its records do say.
      if (error instanceof ResolutionError && !(error instanceof RecordsNotLoaded) && (error.failure === 'not-found' || error.failure === 'unsupported')) throw new RecordsNotLoaded(error.failure, error.message, records)
      throw error
    }
  }

  /**
   * Mounts one candidate of a walk by itself, for a caller that compares a second source with the one that loaded the page: no walk,
   * no row asked about, no next row on a failure. The caller chooses the candidate from the walk's own, so a row the person left on
   * Ask or Off is its business to leave out. Throws a ResolutionError, a `SourceHeld` when the row is one the walk would hold back or offer, since nothing can check what it serves.
   */
  async mountCandidate (name: string, candidate: { readonly row: string, readonly record: NameRecord }, records: readonly NameRecord[], request: { readonly signal: AbortSignal, readonly partition?: string, readonly holdUnchecked?: readonly HeldTransport[], readonly holdsSiteData?: boolean }): Promise<MountedSite> {
    const gatherer = this.sourceByRow.get(candidate.row)
    if (gatherer === undefined) throw new ResolutionError('unsupported', `no source loads through ${rowNameOf(candidate.row, this.installed)}`)
    const type = this.typeOfRow(candidate.row)
    const step = tryStep(candidate.row, type, candidate.record, records.some((record) => record.type === 'ddoc'))
    if (isHeldStep(step, request.holdUnchecked)) throw heldAt(name, step, this.installed)
    if (isDataStep(step, request.holdsSiteData)) {
      throw new SourceHeld(candidate.row, `${name} keeps data in this browser, and a plain HTTP server is a source Orivon cannot check, so it is not read for a comparison`, serverOf([candidate.record]))
    }
    request.signal.throwIfAborted()
    return await gatherer.mount(name, [candidate.record, ...anchorsFor(candidate.row, records, gatherer)], request.signal, request.partition)
  }

  private async walkRecords (name: string, records: readonly NameRecord[], request: WalkRequest): Promise<WalkedSite> {
    const { signal, partition, deadlineAt } = request
    const options = { gathered: new Set(this.sourceByRow.keys()), installed: this.installed, ...(request.prefer !== undefined && { prefer: request.prefer }), ...(request.only !== undefined && { only: request.only }) }
    let plan = planWalk(records, request.order, options)
    const stop = plan.steps.at(-1)
    const consented = new Set<string>()
    const keepsData = (step: WalkStep): step is Extract<WalkStep, { kind: 'try' }> => step.kind === 'try' && isDataStep(step, request.holdsSiteData)
    // The row the walk would stop to offer: the Ask row it ends at, or a plain http row held back for the data the site keeps, unless the person chose it for the site.
    const offered = stop?.kind === 'ask' ? stop.row : plan.steps.find((step) => keepsData(step) && request.prefer !== step.row)?.row
    if (offered !== undefined && request.consent?.(offered) === true) {
      consented.add(offered)
      plan = planWalk(records, request.order, { ...options, consented })
    }
    if (plan.steps.length === 0) {
      // Records that are only links to follow (or checks) leave nothing to load: that is an empty name, not a kind of site Orivon cannot load.
      const nothing = records.length > 0 && records.every((record) => ['link', 'ddoc'].includes(recordTypeOf(record) ?? ''))
      // A walk held to one record (an update check) whose record the name no longer has finds nothing, not a kind of content it cannot load.
      const gone = request.only !== undefined && !records.some((record) => record.type === request.only)
      throw new RecordsNotLoaded(nothing || gone ? 'not-found' : 'unsupported', gone ? `${name} no longer has the record this was loaded from` : nothing ? `${name} has no content to load` : `no source can load ${name}'s records`, records)
    }
    const what = `${name} could not be loaded`
    const attempts: Attempt[] = []
    const failed: SourceFailure[] = []
    const dropped = new Set<string>()
    const record = (row: string, type: RecordType, key: string, found: Attempt): void => {
      const attempt = { ...found, key }
      attempts.push(attempt)
      failed.push({ source: row, record: type, failure: attempt.failure, sourceFault: attempt.sourceFault, message: attempt.message })
    }
    /** What the walk throws at an ask row: the offer, unless something worse than "could not get it" happened to a record the row would load. */
    const offerAt = (step: Extract<WalkStep, { kind: 'ask' }>): ResolutionError => {
      const open = new Set(step.records.map((r) => pointerKey(r.pointer)).filter((key) => !dropped.has(key)))
      if (open.size === 0 && attempts.length > 0) return exhausted(what, attempts, this.installed)
      const relevant = attempts.filter((attempt) => attempt.key !== undefined && open.has(attempt.key))
      if (relevant.length === 0) return sourceOffered(step.row, `${what}: ${rowNameOf(step.row, this.installed)} is set to ask`, serverOf(step.records))
      const error = exhausted(what, relevant, this.installed)
      return error.failure === 'unavailable' || (error.failure === 'unverifiable' && error.sourceFault) ? sourceOffered(step.row, error.message, serverOf(step.records)) : error
    }
    /** The walk stops at `row` for the person: the step the screen lists as waiting. */
    const stopAt = (row: string, words: string): void => {
      openStep(request.progress, { stage: 'content', by: rowNameOf(row, this.installed), label: LOADING_LABEL })?.asking(words)
    }
    /** What the walk throws at an Ask row, with the step that says it stopped there when it is an offer. */
    const offeredAt = (step: Extract<WalkStep, { kind: 'ask' }>): ResolutionError => {
      const offer = offerAt(step)
      if (offer instanceof SourceOffered) stopAt(step.row, WAITING_WORDS)
      return offer
    }
    const last = plan.steps.at(-1)
    const ranOut = (): ResolutionError => last?.kind === 'ask' ? offeredAt(last) : exhausted(what, attempts, this.installed)
    for (const [index, step] of plan.steps.entries()) {
      if (step.kind === 'ask') throw offeredAt(step)
      const key = pointerKey(step.record.pointer)
      const type = recordTypeOf(step.record) ?? step.record.type
      if (dropped.has(key)) continue
      if (signal.aborted) {
        record(step.row, type, key, { provider: step.row, failure: 'unavailable', message: 'the time for this load ran out', sourceFault: false })
        throw ranOut()
      }
      // Before the row is announced or fetched from, and outside the try below, which would count the hold as a failure and go on to the next row.
      if (isHeldStep(step, request.holdUnchecked)) {
        const held = heldAt(name, step, this.installed, request.nameRow)
        stopAt(step.row, heldWords(step))
        throw held
      }
      // A site that keeps data is offered a plain http row nothing can check, as it is offered a row set to Ask: one yes lets it load once.
      if (keepsData(step) && request.prefer !== step.row && !consented.has(step.row)) {
        if (request.consent?.(step.row) !== true) {
          stopAt(step.row, DATA_WORDS)
          throw sourceOffered(step.row, `${name} keeps data in this browser, and a plain HTTP server is a source Orivon cannot check: anyone on the network can change its files, and they would read that data`, serverOf([step.record]))
        }
        consented.add(step.row)
      }
      // A row the person said yes to gets the whole remainder: the rows after it run only if it fails in time.
      const attemptsLeft = consented.has(step.row) ? 1 : plan.steps.slice(index).filter((later) => later.kind === 'try' && !dropped.has(pointerKey(later.record.pointer))).length
      const budget = subDeadlineMs(deadlineAt - Date.now(), attemptsLeft)
      // A later row, or a different value later in the plan, is what makes this one worth checking before it is taken: a row that stalls on the content fails its mount in its share of the time and the walk moves on.
      const fallback = plan.steps.slice(index + 1).some((later) => later.kind === 'try' && (later.row !== step.row || pointerKey(later.record.pointer) !== key) && !dropped.has(pointerKey(later.record.pointer)))
      const gatherer = this.sourceByRow.get(step.row) as DataGatherer
      request.loading?.(step.row)
      const listed = openStep(request.progress, { stage: 'content', by: rowNameOf(step.row, this.installed), label: LOADING_LABEL, limitMs: budget })
      const timed = deadlineSignal(signal, budget)
      try {
        const hints = { fallback, ...(request.party !== undefined && { party: request.party }), ...(listed !== undefined && { report: listed.report }) }
        const mounted = await unlessAborted(gatherer.mount(name, [step.record, ...anchorsFor(step.row, records, gatherer)], timed.signal, partition, hints), timed.timeout)
        const report = checkedReport(mounted, type, step.record)
        const checks = checksOf(mounted.root, type, report, Object.hasOwn(this.installed, step.row) && this.installed[step.row]?.checksIdentity === true)
        if (request.checkedOnly === true && checks !== 'verified') throw new ResolutionError('unavailable', 'it vouched for no identity of the content it loaded, and a page is answered only with content that was checked')
        if (request.checkedOnly === true && readersWord(mounted.root, checks, step.row, this.installed) && !(await (request.readerCounts?.(step.row, signal) ?? false))) throw new ResolutionError('unavailable', 'the reader it was read through checked the content on its word alone, and the providers in use rate that word too low for a page to be told the content was checked')
        const reason = consented.has(step.row) ? mounted.servedFrom?.reason ?? yesReasonOf(step.row, this.installed) : mounted.servedFrom?.reason
        const { checkedBy: _theirs, keyedBy: _theirKey, ...gathered } = mounted.servedFrom ?? {}
        const servedFrom: ServedFrom = { ...gathered, source: step.row, record: type, checks, ...(reason !== undefined && { reason }), ...(readersWord(mounted.root, checks, step.row, this.installed) && { checkedBy: { id: step.row, name: rowNameOf(step.row, this.installed) } }), ...(keyedReader(mounted.root, report, step.row, this.installed) && { keyedBy: { id: step.row, name: rowNameOf(step.row, this.installed) } }), failed }
        listed?.done(CHECK_WORDS[checks].words)
        const next = plan.steps.slice(index + 1).find((later) => later.kind === 'ask' && later.records.some((offered) => pointerKey(offered.pointer) === key))
        return { site: { ...mounted, servedFrom }, candidates: plan.candidates, ...(next !== undefined && { askAfter: next.row }) }
      } catch (error) {
        const thrown = attemptOf(step.row, error)
        const attempt: Attempt = timed.timeout.aborted && !signal.aborted && !thrown.sourceFault
          ? { provider: step.row, failure: 'unavailable', message: `did not answer within ${String(Math.round(budget / 100) / 10)} s`, sourceFault: false }
          : thrown
        record(step.row, type, key, attempt)
        listed?.failed(attempt.message)
        const worst = attempts[attempts.length - 1] as Attempt
        if (signal.aborted) throw ranOut()
        if (worst.failure === 'not-found' || worst.failure === 'unsupported') dropped.add(key)
        else if (worst.failure === 'invalid-name' || worst.failure === 'not-synced' || (worst.failure === 'unverifiable' && !worst.sourceFault)) throw exhausted(what, attempts, this.installed)
      } finally {
        timed.dispose()
      }
    }
    throw exhausted(what, attempts, this.installed)
  }
}
