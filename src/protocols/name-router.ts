// The one answer to "which path does this host take": the integration path (the name resolvers the person put above the
// built-in engine, asked in their order) or the engine path (the built-in engine, Chromium's own networking, by the site's route). A table of top-level domains
// computed from the ordered groups of name resolvers, and the per-host decision a front records before TLS. Pure: the
// registry feeds it (`src/main/verifier/name-router-feed.ts`) and every reader asks it. Rationale: README.md.

import { ADDRESS_SUFFIX } from './protocol.js'
import { RESERVED_TOP_LEVEL_DOMAINS } from './reserved-names.js'
import { isDnsLabel } from './resolution/dns-name.js'
import type { TunnelRoute } from './verifier-host/protocol.js'

export type NamePath = 'integration' | 'engine'

/** Why a row is not asked: `off` is skipped, `stopped` and `revoked` end the chain on a page of their own. Neither lets a name reach the engine. */
export type NameRowState = 'on' | 'off' | 'stopped' | 'revoked'

/** One row of a group of name resolvers: an integration, or the built-in engine, which no integration is. */
export interface NameRow {
  readonly kind: 'integration' | 'engine'
  readonly id: string
  readonly state: NameRowState
  /** On the engine row of a namespace the router keeps closed because the name resolver the build lists for it is not added yet: why, in words (`closed-namespace.ts` says them on a page). The row is off, so no name under the namespace opens, and none reaches DNS; absent when the person placed the engine row above the resolver's row, which opens the namespace. */
  readonly closed?: string
  /** On a closed engine row: a resolver for the namespace is still being added, so a name under it waits for that install to end (within the deadline of the load or call that asked) instead of being refused at once. Absent once every install for it was refused or given up, in a private window, and when the row is not closed. */
  readonly waits?: true
  /** The row cannot answer with an address (it provides no names code that lets a resolver do so, or the host's own resolvers answer for it), so an address answer is never put to it. Absent: it may have. */
  readonly noAddress?: true
}

/** The rows of a namespace (`.orv`) or of `*`, every other name, in the person's order. */
export interface NameGroup {
  readonly key: string
  readonly rows: readonly NameRow[]
}

/** How the front answered a host: with content the verifier serves, with an address to connect to, or by letting the engine take it. */
export type NameDecision = 'content' | 'address' | 'engine'

/** The route a decision was made on: the tunnel profile whose front asked the chain, or undefined for every front on no tunnel profile (the name front, the relay, the front of the whole browser's tunnel), which the host answers on its own road. It is the route the question was asked on, so two fronts that asked the same chain share a decision and no others do. */
export type DecisionRoute = TunnelRoute | undefined

/** What the router holds of the answer to a host on a route: the decision, the rows that could have given it when it was an address, and `provedBy`, the handles main gave the providers that resolver's own reads went through (absent when it named none). */
export interface HostAnswer {
  readonly decision: NameDecision | undefined
  readonly rows: readonly string[]
  readonly provedBy?: readonly string[]
}

/** Where the router's table came from: `waiting` before any table was given, `fed` once groups or paths were, `closed` while it is the table that carries every name to the front for lack of a registry to read. Every reader before the first table would read an empty one, which puts each name on the engine path. */
export type NameTable = 'waiting' | 'fed' | 'closed'

/** What a bug report holds of the router: the sets, which table they are and a count, never a host. */
export interface NameRouterSnapshot {
  readonly integration: readonly string[]
  readonly engine: readonly string[]
  readonly other: NamePath
  readonly decisions: number
  readonly table: NameTable
}

export interface NameRouterOptions {
  readonly now?: () => number
  readonly log?: (message: string) => void
}

/** How long a decision stands before the host is decided again. Provisional: the longest a connection's certificate verdict is expected to be asked for. */
export const DECISION_TTL_MS = 10 * 60 * 1000
/** The most decisions held: a page can name any number of hosts, so the oldest give way. */
export const MAX_DECISIONS = 4096

/** The full stops of other scripts (U+3002, U+FF0E, U+FF61), which a browser's URL parser reads as a dot: every reader of a host folds them, so one spelling is never two hosts. */
export const OTHER_STOP_CHARACTERS: readonly string[] = ['\u3002', '\uff0e', '\uff61']
const OTHER_STOPS = new RegExp(`[${OTHER_STOP_CHARACTERS.join('')}]`, 'g')

/** `host` with the full stops of other scripts as dots. */
export const foldStops = (host: string): string => host.replace(OTHER_STOPS, '.')

/** The id of the engine row of the closed table; it is off, so no name reaches the engine. */
const CLOSED_ENGINE_ROW = 'engine'

const NUMERIC_LAST_LABEL = /^(?:\d+|0x[0-9a-f]*)$/

interface Sets {
  readonly integration: ReadonlySet<string>
  readonly engine: ReadonlySet<string>
  readonly other: NamePath
}

/** A host broken into labels, or what it is when it is no name. */
type Spelling =
  | { readonly kind: 'none' }
  | { readonly kind: 'literal' }
  | { readonly kind: 'single', readonly key: string }
  | { readonly kind: 'name', readonly key: string, readonly labels: readonly string[] }

interface Held {
  readonly decision: NameDecision
  readonly at: number
  readonly spelling: Spelling
  /** For an `address` decision: the integration rows that could have answered, as the group stood when the front decided. */
  readonly answerers: readonly string[]
  /** For an `address` decision: the handles of the providers the answering resolver's reads went through, as the host said. */
  readonly provedBy: readonly string[]
}

/**
 * The host as the table reads it. Trailing dots and a port are dropped, case and the other scripts' stops are folded, and
 * an address in any spelling is a literal; what remains is one label or more, an empty one among them marking a spelling
 * no real name has.
 */
function spell (host: string): Spelling {
  let text = foldStops(host.toLowerCase())
  if (text.startsWith('[')) return { kind: 'literal' }
  const colons = text.split(':').length - 1
  if (colons >= 2) return { kind: 'literal' }
  if (colons === 1) text = text.slice(0, text.indexOf(':'))
  text = text.replace(/\.+$/, '')
  if (text === '') return { kind: 'none' }
  const labels = text.split('.')
  if (labels.length === 1) return { kind: 'single', key: text }
  if (NUMERIC_LAST_LABEL.test(labels[labels.length - 1] ?? '')) return { kind: 'literal' }
  return { kind: 'name', key: text, labels }
}

/** The domain a group's key names, without its dot, or `*`; undefined for a key that is no domain. */
function keyOf (key: string): string | undefined {
  if (key === '*') return key
  const domain = key.toLowerCase().replace(/^\./, '')
  return isDnsLabel(domain) ? domain : undefined
}

/**
 * The path of a group: the integration path when an integration row of any state is above the engine row, which is last when the group has none, or when the engine
 * row is off, since a name nobody above it answers is then "Nothing here" and never reaches DNS. The engine path otherwise.
 */
function pathOfRows (rows: readonly NameRow[]): NamePath {
  const engineAt = rows.findIndex((row) => row.kind === 'engine')
  if (engineAt !== -1 && rows[engineAt]?.state === 'off') return 'integration'
  return (engineAt === -1 ? rows.length : engineAt) > 0 ? 'integration' : 'engine'
}

function pathIn (sets: Sets, spelling: Spelling): NamePath {
  if (spelling.kind !== 'name') return 'engine'
  const { labels } = spelling
  // A spelling with an empty label is refused by the front, so it belongs to any integration domain it holds.
  if (labels.includes('') && labels.some((label) => sets.integration.has(label))) return 'integration'
  const domain = labels[labels.length - 1] ?? ''
  if (sets.integration.has(domain)) return 'integration'
  return sets.engine.has(domain) ? 'engine' : sets.other
}

/** The sets of domains each path takes, as a process that holds only the table's contents (the verifier host) has them. */
export interface PathSets {
  readonly integration: readonly string[]
  readonly engine: readonly string[]
  readonly other: NamePath
  /** The top-level domains found for a proxy, without dots, which a process that has no tab route never looks a name up under. Absent: none. */
  readonly found?: readonly string[]
}

/** The path of `host` in `paths`, read exactly as `NameRouter.pathOf` reads it. */
export function pathInSets (paths: PathSets, host: string): NamePath {
  return pathIn({ integration: new Set(paths.integration), engine: new Set(paths.engine), other: paths.other }, spell(host))
}

/** The top-level domain `host` is a name under, without its dot and spelled as the table reads it (any case, the full stops of other scripts, a trailing dot and an empty label read as the domain they hide); undefined for an address, a single label and anything that is no name. */
export function topLevelDomainOf (host: string): string | undefined {
  const spelling = spell(host)
  return spelling.kind === 'name' ? spelling.labels[spelling.labels.length - 1] : undefined
}

/** The domain among `found` (without dots) that `host` is a name under, as a namespace (`.tunnelled`), read as the table reads a host; undefined when it is under none, an address and a single label included. */
export function foundDomainIn (found: readonly string[], host: string): string | undefined {
  const domain = topLevelDomainOf(host)
  return domain !== undefined && found.includes(domain) ? `.${domain}` : undefined
}

/** A decision is held under the host and the route it was made on; a host's key holds no line break, so the two never run together. */
const decisionKey = (spelling: Extract<Spelling, { readonly key: string }>, route: DecisionRoute): string => `${route ?? ''}\n${spelling.key}`

const sameSet = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean => a.size === b.size && [...a].every((item) => b.has(item))

/** The rows of every group as text, in a fixed order of groups, so two tables hold the same rows exactly when their texts are equal. */
const rowsKey = (rows: ReadonlyMap<string, readonly NameRow[]>): string => JSON.stringify([...rows].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))

/** The integration rows of a group that are on and asked before the chain ends: those above the engine row, up to a row that is stopped or revoked, which ends it. */
function askedRows (rows: readonly NameRow[]): NameRow[] {
  const asked: NameRow[] = []
  for (const row of rows) {
    if (row.state === 'off') continue
    if (row.kind === 'engine') break
    if (row.state !== 'on') break
    asked.push(row)
  }
  return asked
}

export class NameRouter {
  readonly #now: () => number
  readonly #log: (message: string) => void
  readonly #listeners = new Set<() => void>()
  readonly #rowListeners = new Set<() => void>()
  readonly #recordedListeners = new Set<(host: string, decision: NameDecision) => void>()
  readonly #decisions = new Map<string, Held>()
  /** The rows that were revoked at the last `setGroups`, as `domain`, a line break and the row's id: a row revoked since is a change no path shows. */
  #revoked: ReadonlySet<string> = new Set()
  #rows: ReadonlyMap<string, readonly NameRow[]> = new Map()
  #sets: Sets = { integration: new Set([ADDRESS_SUFFIX]), engine: new Set(), other: 'engine' }
  /** The domains a process that holds only the table's contents was told were found for a proxy (`setPaths`); a table computed from groups holds none: main reads the record itself. */
  #found: readonly string[] = []
  #table: NameTable = 'waiting'
  readonly #tabled: Promise<void>
  #tableGiven: () => void = () => {}

  constructor (options: NameRouterOptions = {}) {
    this.#now = options.now ?? Date.now
    this.#log = options.log ?? (() => {})
    this.#tabled = new Promise<void>((resolve) => { this.#tableGiven = resolve })
  }

  /** Whether any table was given. Until one was, every name reads as the engine's, which only means nothing has been said yet. */
  hasTable (): boolean {
    return this.#table !== 'waiting'
  }

  /** Settles when the first table is given, and for whoever asks after it. */
  async whenTable (): Promise<void> {
    await this.#tabled
  }

  /**
   * Replaces the table with the one that puts every name on the integration path with nothing above to answer it: a name is then "Nothing here" and never reaches the engine.
   * For a registry that cannot be read; a table fed after it replaces this one. An address and a single label are the engine's as ever.
   */
  failClosed (): void {
    this.#setGroups([{ key: '*', rows: [{ kind: 'engine', id: CLOSED_ENGINE_ROW, state: 'off' }] }], 'closed')
  }

  #given (table: NameTable): void {
    this.#table = table
    this.#tableGiven()
  }

  /**
   * Replaces the table with the one these groups compute. A key may be given in any spelling, a key given twice has the rows of
   * both in the order given, and one that is no domain is left out. `orivon` is on the integration path whatever a group says.
   * A decision of a host whose path changed is forgotten, and so is one of a group that has a row newly revoked; listeners hear of a change in a set or in the path of every other name.
   */
  setGroups (groups: readonly NameGroup[]): void {
    this.#setGroups(groups, 'fed')
  }

  #setGroups (groups: readonly NameGroup[], table: NameTable): void {
    const rowsOf = new Map<string, NameRow[]>()
    for (const { key, rows } of groups) {
      const domain = keyOf(key)
      if (domain === undefined || domain === ADDRESS_SUFFIX) continue
      rowsOf.set(domain, [...rowsOf.get(domain) ?? [], ...rows])
    }
    const integration = new Set([ADDRESS_SUFFIX])
    const engine = new Set<string>()
    let other: NamePath = 'engine'
    const revoked = new Set<string>()
    for (const [domain, rows] of rowsOf) {
      const path = pathOfRows(rows)
      if (domain === '*') other = path
      else (path === 'integration' ? integration : engine).add(domain)
      for (const row of rows) if (row.state === 'revoked') revoked.add(`${domain}\n${row.id}`)
    }
    const revokedNow = [...revoked].filter((key) => !this.#revoked.has(key)).map((key) => key.slice(0, key.indexOf('\n')))
    this.#revoked = revoked
    this.#found = []
    this.#given(table)
    this.#replace({ integration, engine, other }, rowsOf)
    if (revokedNow.length > 0) this.#forgetDecisionsOf(new Set(revokedNow))
  }

  /**
   * Forgets the decisions of the hosts under `domains` (`*` for the names no group names). A row revoked changes no path while another row of its group stays above the engine (or it
   * stays above itself), so no move of a path drops what its answers decided, and a connection kept open for such a host would be judged by an answer of the integration the person took away.
   */
  #forgetDecisionsOf (domains: ReadonlySet<string>): void {
    for (const [key, held] of this.#decisions) {
      const domain = held.spelling.kind === 'name' ? held.spelling.labels[held.spelling.labels.length - 1] ?? '' : held.spelling.kind === 'single' ? held.spelling.key : ''
      const named = this.#sets.integration.has(domain) || this.#sets.engine.has(domain)
      if (domains.has(domain) || (!named && domains.has('*'))) this.#decisions.delete(key)
    }
  }

  /**
   * Replaces the table with the sets another process computed from its groups and sent (the verifier host, which holds no registry), read exactly as `setGroups`
   * leaves them: `orivon` is on the integration path whatever the sets say. A decision of a host whose path changed is forgotten; listeners hear of a change.
   * The domains found for a proxy replace the ones held and tell no listener: a name under one is no path of its own.
   */
  setPaths (paths: PathSets): void {
    this.#given('fed')
    this.#found = Object.freeze([...paths.found ?? []])
    this.#replace({ integration: new Set([...paths.integration, ADDRESS_SUFFIX]), engine: new Set(paths.engine), other: paths.other }, new Map())
  }

  #replace (after: Sets, rows: ReadonlyMap<string, readonly NameRow[]>): void {
    const before = this.#sets
    const rowsMoved = rowsKey(this.#rows) !== rowsKey(rows)
    this.#sets = after
    this.#rows = rows
    for (const [key, held] of this.#decisions) if (pathIn(before, held.spelling) !== pathIn(after, held.spelling)) this.#decisions.delete(key)
    if (!(sameSet(before.integration, after.integration) && sameSet(before.engine, after.engine) && before.other === after.other)) this.#tell(this.#listeners)
    if (rowsMoved) this.#tell(this.#rowListeners)
  }

  #tell (listeners: ReadonlySet<() => void>): void {
    for (const listener of [...listeners]) {
      try {
        listener()
      } catch (error) {
        this.#log(`[name-router] a listener failed: ${String(error)}`)
      }
    }
  }

  /** The domains on the integration path, without dots, and `orivon`. */
  integrationDomains (): readonly string[] {
    return [...this.#sets.integration].sort()
  }

  /** The domains an explicit group put on the engine path. */
  engineDomains (): readonly string[] {
    return [...this.#sets.engine].sort()
  }

  /** The domain found for a proxy that `host` is a name under, as a namespace (`.tunnelled`), when the process was told of it with its paths; undefined otherwise. */
  foundDomainOf (host: string): string | undefined {
    return foundDomainIn(this.#found, host)
  }

  /** The path of every name no group names: the engine when no group of `*` exists. */
  otherPath (): NamePath {
    return this.#sets.other
  }

  /** Whether a name resolver the person has on is asked for `host`: the group the router routes it through (its own top-level domain's when that has one, else the group of `*`) holds an integration row that is on, above the engine row and above any row stopped or revoked (`askedRows`). Never one the router hands no resolver: a special-use name, an address, a single label. `pathOf` is not this: a group of resolvers that are off, stopped or revoked, a closed group and the table of `failClosed` stay on the integration path so that no name reaches DNS. False for a table that arrived as sets (`setPaths`), which holds no rows. */
  hasResolverFor (host: string): boolean {
    const domain = topLevelDomainOf(host)
    return domain !== undefined && !RESERVED_TOP_LEVEL_DOMAINS.has(domain) && askedRows(this.#rows.get(domain) ?? this.#rows.get('*') ?? []).length > 0
  }

  /** Whether the row `id` is one of those asked for `host`, in a group whose engine row is on: a row left out of its own question may then leave the name to the engine. */
  asksWithEngine (host: string, id: string): boolean {
    const domain = topLevelDomainOf(host)
    const rows = domain === undefined ? [] : this.#rows.get(domain) ?? this.#rows.get('*') ?? []
    return askedRows(rows).some((row) => row.id === id) && !rows.some((row) => row.kind === 'engine' && row.state === 'off')
  }

  /** The path of a host, by its last label in any spelling. A single label and an address are the engine's. A trailing dot or an empty label is read as the domain it hides, so that a front can refuse the spelling instead of letting it through. */
  pathOf (host: string): NamePath {
    return pathIn(this.#sets, spell(host))
  }

  /** Calls `listener` when the integration set, the engine set or `otherPath` changed. Returns how to stop. */
  onChange (listener: () => void): () => void {
    this.#listeners.add(listener)
    return () => { this.#listeners.delete(listener) }
  }

  /**
   * Calls `listener` when a row of any group was added, removed, reordered, switched or revoked, which moves who answers a name without moving its path: the connections a session
   * kept open for a name were made under the old answer. Heard after `onChange`'s listeners. A table that arrives as sets (`setPaths`) holds no rows and never calls it.
   */
  onRowsChange (listener: () => void): () => void {
    this.#rowListeners.add(listener)
    return () => { this.#rowListeners.delete(listener) }
  }

  /** Calls `listener` with the host and the decision each time a front records one, which is once for each connection it carries: whoever acts on it must be cheap when nothing changed. Returns how to stop. */
  onRecorded (listener: (host: string, decision: NameDecision) => void): () => void {
    this.#recordedListeners.add(listener)
    return () => { this.#recordedListeners.delete(listener) }
  }

  /** What the front on `route` decided for `host`, before TLS. A host that is no name is not held. `route` is always stated: `undefined` is the host's own road, a front's own choice and never a default. `provedBy` is held for an `address` decision only; an address answer naming none keeps the providers of the address answer that stands for the host on that route (a resolver answering from its own cache reads through no node, so it never lifts the cap of the answer it repeats), and one naming some replaces them. */
  record (host: string, decision: NameDecision, route: DecisionRoute, provedBy: readonly string[] = []): void {
    const spelling = spell(host)
    if (spelling.kind !== 'name' && spelling.kind !== 'single') return
    const key = decisionKey(spelling, route)
    const earlier = this.#decisions.get(key)
    const cached = decision === 'address' && provedBy.length === 0 && earlier?.decision === 'address' && this.#now() - earlier.at < DECISION_TTL_MS
    this.#decisions.delete(key)
    this.#decisions.set(key, { decision, at: this.#now(), spelling, answerers: decision === 'address' ? this.#answerersOf(spelling) : [], provedBy: decision !== 'address' ? [] : cached ? [...earlier.provedBy] : [...provedBy] })
    while (this.#decisions.size > MAX_DECISIONS) {
      const oldest = this.#decisions.keys().next()
      if (oldest.done === true) break
      this.#decisions.delete(oldest.value)
    }
    for (const listener of [...this.#recordedListeners]) {
      try {
        listener(host, decision)
      } catch (error) {
        this.#log(`[name-router] a listener failed: ${String(error)}`)
      }
    }
  }

  /** The decision recorded for `host` by a front on `route` and not yet expired; undefined when none is, which the certificate check reads as content. */
  decisionOf (host: string, route: DecisionRoute): NameDecision | undefined {
    const spelling = spell(host)
    if (spelling.kind !== 'name' && spelling.kind !== 'single') return undefined
    const key = decisionKey(spelling, route)
    const held = this.#decisions.get(key)
    if (held === undefined) return undefined
    if (this.#now() - held.at < DECISION_TTL_MS) return held.decision
    this.#decisions.delete(key)
    return undefined
  }

  /**
   * Whether a front, on any route, answered `host` with an address or for the engine and that answer stands: a third party's server may be what a request for the host reaches,
   * whichever session makes it. A host nobody decided, one decided as content and one whose answers expired are not.
   */
  answeredByAThirdParty (host: string): boolean {
    const spelling = spell(host)
    if (spelling.kind !== 'name' && spelling.kind !== 'single') return false
    const now = this.#now()
    for (const held of this.#decisions.values()) {
      if (held.decision === 'content' || now - held.at >= DECISION_TTL_MS) continue
      if (held.spelling.kind !== 'literal' && held.spelling.kind !== 'none' && held.spelling.key === spelling.key) return true
    }
    return false
  }

  /**
   * Whether a front, on any route, decided `host` as content and that decision stands. A host nobody decided, one decided an address or for the engine, and one whose decision expired
   * are not: the verifier is known to be what answered it, as far as any front has said.
   */
  decidedAsContent (host: string): boolean {
    const spelling = spell(host)
    if (spelling.kind !== 'name' && spelling.kind !== 'single') return false
    const now = this.#now()
    for (const held of this.#decisions.values()) {
      if (held.decision !== 'content' || now - held.at >= DECISION_TTL_MS) continue
      if (held.spelling.kind !== 'literal' && held.spelling.kind !== 'none' && held.spelling.key === spelling.key) return true
    }
    return false
  }

  /**
   * `decisionOf`, and the decision stands for another `DECISION_TTL_MS` when it is read: the decision of a host that requests keep reading does not expire under them, so a connection kept
   * open for a page that goes on making requests keeps what it was decided. A decision nothing reads expires as it does.
   */
  touch (host: string, route: DecisionRoute): NameDecision | undefined {
    const decision = this.decisionOf(host, route)
    const spelling = spell(host)
    if (decision === undefined || (spelling.kind !== 'name' && spelling.kind !== 'single')) return decision
    const key = decisionKey(spelling, route)
    const held = this.#decisions.get(key)
    if (held !== undefined) this.#decisions.set(key, { ...held, at: this.#now() })
    return decision
  }

  /**
   * The integration rows that answered `host` with an address on `route`: every row of its group that was on above the engine row when the front decided and could answer
   * an address, since the answer does not say which of them gave it. One row when a group has one, and every one that could have when it has several. None for a host the
   * front did not answer with an address, one never decided and one whose decision expired.
   */
  answeredBy (host: string, route: DecisionRoute): readonly string[] {
    const spelling = spell(host)
    if (spelling.kind !== 'name' && spelling.kind !== 'single') return []
    const key = decisionKey(spelling, route)
    const held = this.#decisions.get(key)
    if (held === undefined || held.decision !== 'address') return []
    if (this.#now() - held.at >= DECISION_TTL_MS) {
      this.#decisions.delete(key)
      return []
    }
    return [...held.answerers]
  }

  /** The providers the answering resolver's reads went through, for an address answer that stands: none for any other decision, a host never decided and one whose decision expired. */
  provedByOf (host: string, route: DecisionRoute): readonly string[] {
    const spelling = spell(host)
    if (spelling.kind !== 'name' && spelling.kind !== 'single') return []
    const held = this.#decisions.get(decisionKey(spelling, route))
    return held === undefined || held.decision !== 'address' || this.#now() - held.at >= DECISION_TTL_MS ? [] : [...held.provedBy]
  }

  /** The decision a front on `route` holds for `host`, the rows it names and the providers its resolver read through, read together and without renewing the decision. */
  answerOf (host: string, route: DecisionRoute): HostAnswer {
    const provedBy = this.provedByOf(host, route)
    return { decision: this.decisionOf(host, route), rows: this.answeredBy(host, route), ...(provedBy.length === 0 ? {} : { provedBy }) }
  }

  /** The rows asked that can answer an address; when the group holds none that can by now, every row asked, so that an address answer is never attributed to no one. */
  #answerersOf (spelling: Spelling): readonly string[] {
    if (spelling.kind !== 'name') return []
    const domain = spelling.labels[spelling.labels.length - 1] ?? ''
    const asked = askedRows(this.#rows.get(domain) ?? this.#rows.get('*') ?? [])
    const capable = asked.filter((row) => row.noAddress !== true)
    return (capable.length > 0 ? capable : asked).map((row) => row.id)
  }

  snapshot (): NameRouterSnapshot {
    const now = this.#now()
    for (const [key, held] of this.#decisions) if (now - held.at >= DECISION_TTL_MS) this.#decisions.delete(key)
    return { integration: this.integrationDomains(), engine: this.engineDomains(), other: this.#sets.other, decisions: this.#decisions.size, table: this.#table }
  }
}

/** The router the browser shares, as `ADDRESSES` is the shared address table. */
export const NAME_ROUTER = new NameRouter()
