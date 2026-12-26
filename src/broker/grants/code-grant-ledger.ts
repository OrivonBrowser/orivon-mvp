// The standard-code grants of every principal: which groups of which codes a site, or an integration offered by a site, may use. Kept apart from
// GrantLedger, which holds a site's capability grants. A grant is never read from a manifest; it is what a person agreed to.

import { fail, errnoOf } from '../errors.js'
import { isPersistableOrigin } from '../policy/origin.js'
import { parsePrincipal } from '../policy/principal.js'
import type { ParsedPrincipal, Principal } from '../policy/principal.js'
import { isGroupId, moduleCodeOf, parseStandardCode } from '../policy/standard-code.js'
import { originHash } from './origin-hash.js'
import { isBudgetSetting, isServedBy, isThroughBudget, MAX_CODE_GRANTS_PER_PRINCIPAL, withThroughBudget } from './code-grant-storage.js'
import type { CodeGrant, CodeGrantDuration, CodeGrantStorage, DailyBudget, GivenUnder, PersistedCodeGrant, ThroughBudget } from './code-grant-storage.js'

export interface GrantOptions {
  readonly duration: CodeGrantDuration
  readonly askedAtInstall?: boolean
  readonly givenUnder?: GivenUnder
  /** The daily budget of each metered group among the groups granted; a group left out keeps the budget it holds, or has none. */
  readonly budgets?: Readonly<Record<string, DailyBudget>>
  /** For a group among the groups granted that is answered by an integration spending a metered group: the most the holder may use of it in a day; a group left out keeps the figures it holds. */
  readonly through?: Readonly<Record<string, ThroughBudget>>
}

export interface CodeGrantLedgerOptions {
  /** Absent, nothing is written: the ledger of a private window. */
  readonly storage?: CodeGrantStorage | undefined
  readonly now: () => number
  /** Told after everything held for a principal is forgotten, so what is kept apart for it (its use of a metered group) goes too. */
  readonly onForget?: ((principal: Principal) => void) | undefined
  /** Where the one line goes that says a stored file could not be read; it names the file's folder and never the principal, whose address a site's name may be. */
  readonly log?: ((message: string) => void) | undefined
}

export type CodeGrantListener = (principal: Principal) => void

interface PrincipalState {
  readonly rows: Map<string, CodeGrant>
  /** Codes the person said Not now to, and groups they switched off (`rowKey`): neither is asked again until the visit ends. */
  readonly declined: Set<string>
  /** Codes an Allow was answered for while nothing defined them: not asked again until the visit ends, or until a definition arrives, whichever is first. */
  readonly declinedWhileUndefined: Set<string>
  /** The person said Not now to a question: nothing more is asked of this principal until its visit ends. */
  visitDeclined: boolean
  /** The disk refused the last write of this principal's file, which may still hold a row memory no longer has: the next revoke writes the file whole, even for a row memory lacks. */
  unsaved: boolean
  /** Set when the stored file is there and could not be read: the rows it holds are unknown, none is held in this run, and nothing is written over the file. */
  unreadable?: true
}

const rowKey = (code: string, group: string): string => `${code}\n${group}`

/** The kinds that hold grants: a site, an integration it offers, and an installed extension. An internal principal holds none. */
const isHolder = (kind: ParsedPrincipal['kind'] | undefined): boolean => kind === 'site' || kind === 'integration' || kind === 'extension'

export class CodeGrantLedger {
  readonly #storage: CodeGrantStorage | undefined
  readonly #now: () => number
  readonly #onForget: ((principal: Principal) => void) | undefined
  readonly #log: (message: string) => void
  readonly #principals = new Map<Principal, PrincipalState>()
  readonly #listeners = new Set<CodeGrantListener>()
  /** The principals with a stored file, listed once on first use: what answers `holdsAny` for one nothing has touched. */
  #stored: Set<Principal> | undefined

  constructor (options: CodeGrantLedgerOptions) {
    this.#storage = options.storage
    this.#now = options.now
    this.#onForget = options.onForget
    this.#log = options.log ?? ((message) => { console.warn(message) })
  }

  /** Returns the unsubscribe. The listener is told which principal changed, after the change is applied. */
  onChange (listener: CodeGrantListener): () => void {
    this.#listeners.add(listener)
    return () => { this.#listeners.delete(listener) }
  }

  /**
   * Gives `groups` of `code` to `principal`. A group already held keeps the longer of the two durations,
   * so answering Only this time never weakens a remembered grant. An internal principal holds nothing,
   * so this does nothing for one. Throws `invalid` for a principal, code or group that is not well formed,
   * and `limit` past the rows one principal may hold; `internal` after applying the change when the disk
   * refuses it.
   */
  grant (principal: Principal, code: string, groups: readonly string[], options: GrantOptions): void {
    const kind = parsePrincipal(principal)?.kind
    if (kind === undefined) throw fail('invalid', 'not a principal')
    if (kind === 'internal') return
    if (parseStandardCode(code) === null) throw fail('invalid', 'not a standard code')
    if (!groups.every(isGroupId)) throw fail('invalid', 'not a group name')
    if (!Object.values(options.budgets ?? {}).every(isBudgetSetting)) throw fail('invalid', 'not a daily budget')
    if (!Object.values(options.through ?? {}).every(isThroughBudget)) throw fail('invalid', 'not a daily budget for a metered group')
    const state = this.#state(principal)
    const added = new Set(groups.filter((group) => !state.rows.has(rowKey(code, group))))
    if (state.rows.size + added.size > MAX_CODE_GRANTS_PER_PRINCIPAL) throw fail('limit', 'too many code grants for one principal')
    const grantedAt = this.#now()
    for (const group of new Set(groups)) {
      const held = state.rows.get(rowKey(code, group))
      if (held?.duration === 'remembered' && options.duration === 'this-time') continue
      const dailyBudget = Object.hasOwn(options.budgets ?? {}, group) ? options.budgets?.[group] : held?.dailyBudget
      const given = Object.hasOwn(options.through ?? {}, group) ? options.through?.[group] : undefined
      const throughBudgets = given === undefined ? held?.throughBudgets : withThroughBudget(held?.throughBudgets, given)
      state.rows.set(rowKey(code, group), Object.freeze({
        principal,
        code,
        group,
        grantedAt,
        duration: options.duration,
        askedAtInstall: options.askedAtInstall === true,
        ...(options.givenUnder === undefined ? {} : { givenUnder: options.givenUnder }),
        ...(dailyBudget === undefined ? {} : { dailyBudget }),
        ...(throughBudgets === undefined ? {} : { throughBudgets })
      }))
    }
    state.declined.delete(code)
    state.declinedWhileUndefined.delete(code)
    for (const group of groups) state.declined.delete(rowKey(code, group))
    this.#changed(principal, state)
  }

  /** Whether memory held the row. A row memory lacks is still taken from the file when the disk refused an earlier write, so a retried revoke reaches the disk. */
  revoke (principal: Principal, code: string, group: string): boolean {
    const state = this.#existing(principal)
    if (state === undefined) return false
    const removed = state.rows.delete(rowKey(code, group))
    if (!removed && !state.unsaved) return false
    this.#changed(principal, state)
    return removed
  }

  /** Keeps the row as it is with `givenUnder` replaced: what the person confirmed for a load that was not checked. Whether the row was there. */
  setGivenUnder (principal: Principal, code: string, group: string, givenUnder: GivenUnder): boolean {
    const state = this.#existing(principal)
    const held = state?.rows.get(rowKey(code, group))
    if (state === undefined || held === undefined) return false
    state.rows.set(rowKey(code, group), Object.freeze({ ...held, givenUnder }))
    this.#changed(principal, state)
    return true
  }

  /** Replaces the daily budget of a row that is held, by a number or by no limit. Whether the row was there; throws `invalid` for anything else. */
  setDailyBudget (principal: Principal, code: string, group: string, dailyBudget: DailyBudget): boolean {
    if (!isBudgetSetting(dailyBudget)) throw fail('invalid', 'not a daily budget')
    const state = this.#existing(principal)
    const held = state?.rows.get(rowKey(code, group))
    if (state === undefined || held === undefined) return false
    state.rows.set(rowKey(code, group), Object.freeze({ ...held, dailyBudget }))
    this.#changed(principal, state)
    return true
  }

  /**
   * Puts `figure` on a held row of a site: the entry the row carried for the same metered (code, group) is replaced, else the entry is added and the
   * newest `MAX_THROUGH_BUDGETS` stay. Only a site keeps one. Whether the row was there; throws `invalid` for a figure that is not a daily budget (never no limit) of a metered code and group.
   */
  setThroughBudget (principal: Principal, code: string, group: string, figure: ThroughBudget): boolean {
    if (!isThroughBudget(figure)) throw fail('invalid', 'not a daily budget for a metered group')
    if (parsePrincipal(principal)?.kind !== 'site') return false
    const state = this.#existing(principal)
    const held = state?.rows.get(rowKey(code, group))
    if (state === undefined || held === undefined) return false
    state.rows.set(rowKey(code, group), Object.freeze({ ...held, throughBudgets: withThroughBudget(held.throughBudgets, figure) }))
    this.#changed(principal, state)
    return true
  }

  /** Every group of `code`; the number removed. */
  revokeCode (principal: Principal, code: string): number {
    const state = this.#existing(principal)
    if (state === undefined) return 0
    let removed = 0
    for (const [key, row] of state.rows) {
      if (row.code !== code) continue
      state.rows.delete(key)
      removed += 1
    }
    if (removed > 0 || state.unsaved) this.#changed(principal, state)
    return removed
  }

  /**
   * Every group of `code`, of any profile of it and of the lower minors it serves, held by any site, integration or extension,
   * stored or not: the code's definition is gone, so a grant remembered on it must not meet a later definition of the same
   * code. A row on a lower minor goes with it though that minor may be defined on its own: the person is asked again, which is
   * the safe way to be wrong. Every principal is tried, and a principal whose file the disk refuses keeps its rows in memory
   * and on disk, so a second call finishes the work; this throws `internal` after the last, also when the stored principals
   * could not be listed. Returns the principals that lost rows; `givenBack` is filled with how to give each website its rows again.
   */
  forgetCode (code: string, givenBack?: Array<() => void>): readonly Principal[] {
    const listing = this.#listing()
    let failure = listing.failure
    const changed: Principal[] = []
    for (const principal of new Set<Principal>([...this.#principals.keys(), ...listing.stored])) {
      try {
        if (this.#forgetServedBy(principal, code, givenBack) > 0) changed.push(principal)
      } catch (error) {
        failure ??= error
      }
    }
    if (failure !== undefined) throw failure
    return changed
  }

  /** The sites that hold a row on exactly `code` now (with `profiles`, or on a profile of that module), stored or not. A disk that cannot be listed leaves out the stored ones. */
  holders (code: string, profiles = false): readonly Principal[] {
    const found: Principal[] = []
    for (const principal of new Set<Principal>([...this.#principals.keys(), ...this.#listStored()])) {
      if (parsePrincipal(principal)?.kind !== 'site') continue
      if ([...(this.#existing(principal)?.rows.values() ?? [])].some((row) => row.code === code || (profiles && moduleCodeOf(row.code) === code))) found.push(principal)
    }
    return found
  }

  /** The sites that hold a row now, stored or not. A disk that cannot be listed leaves out the stored ones. */
  sitePrincipals (): readonly Principal[] {
    const found: Principal[] = []
    for (const principal of new Set<Principal>([...this.#principals.keys(), ...this.#listStored()])) {
      if (parsePrincipal(principal)?.kind === 'site' && (this.#existing(principal)?.rows.size ?? 0) > 0) found.push(principal)
    }
    return found
  }

  /** The row `principal` holds for the group, or undefined. */
  get (principal: Principal, code: string, group: string): CodeGrant | undefined {
    return this.#existing(principal)?.rows.get(rowKey(code, group))
  }

  /** The integrations that hold a row now, and every one with a stored file whatever it reads as: a file that cannot be read still holds grants a set-aside must take back. Throws `internal` when the stored principals could not be listed: a list that leaves some out would hide a grant. */
  integrationPrincipals (): readonly Principal[] {
    const listing = this.#listing()
    if (listing.failure !== undefined) throw listing.failure
    const stored = new Set<Principal>(listing.stored)
    return [...new Set<Principal>([...this.#principals.keys(), ...stored])].filter((principal) => parsePrincipal(principal)?.kind === 'integration' && (stored.has(principal) || (this.#existing(principal)?.rows.size ?? 0) > 0))
  }

  granted (principal: Principal): readonly CodeGrant[] {
    return [...(this.#existing(principal)?.rows.values() ?? [])]
  }

  /** The rows `granted` gives, or `internal` when the stored file could not be read: for a caller that judges the person's record by what the ledger holds, an empty answer from an unread file is no answer. */
  grantedKnown (principal: Principal): readonly CodeGrant[] {
    const state = this.#existing(principal)
    if (state?.unreadable === true) throw fail('internal', 'the stored code grants could not be read')
    return [...(state?.rows.values() ?? [])]
  }

  /** The largest figure the rows of `principal` give for the metered `group` of the module `code`, or undefined when none gives one. */
  throughBudgetOf (principal: Principal, code: string, group: string): number | undefined {
    let largest: number | undefined
    for (const row of this.#existing(principal)?.rows.values() ?? []) {
      for (const entry of row.throughBudgets ?? []) if (entry.code === code && entry.group === group && entry.dailyBudget > (largest ?? 0)) largest = entry.dailyBudget
    }
    return largest
  }

  /**
   * Whether the principal holds any row now, read for every document a site loads: it creates no state for a principal that
   * holds nothing, and finds a remembered row stored on disk before anything has touched the ledger.
   */
  holdsAny (principal: Principal): boolean {
    if (!isHolder(parsePrincipal(principal)?.kind)) return false
    const state = this.#principals.get(principal)
    if (state !== undefined) return state.rows.size > 0
    this.#stored ??= new Set(this.#listStored())
    return this.#stored.has(principal)
  }

  has (principal: Principal, code: string, group: string): boolean {
    return this.#existing(principal)?.rows.has(rowKey(code, group)) === true
  }

  /** Not now for one code: it is not asked again for this principal until the site's last document closes (`dropOrigin`). */
  declineFor (principal: Principal, code: string): void {
    const kind = parsePrincipal(principal)?.kind
    if (kind === undefined || kind === 'internal') return
    this.#state(principal).declined.add(code)
  }

  isDeclined (principal: Principal, code: string): boolean {
    return this.#existing(principal)?.declined.has(code) === true
  }

  /**
   * An Allow answered for a code nothing defines, which stores no grant: the code is not asked about again for this principal until its visit ends. Unlike `declineFor`
   * it says nothing of the person's wishes, so the caller reads it only while the code stays undefined, and a definition that arrives (an install) makes the next ask a question.
   */
  declineWhileUndefined (principal: Principal, code: string): void {
    const kind = parsePrincipal(principal)?.kind
    if (kind === undefined || kind === 'internal') return
    this.#state(principal).declinedWhileUndefined.add(code)
  }

  isDeclinedWhileUndefined (principal: Principal, code: string): boolean {
    return this.#existing(principal)?.declinedWhileUndefined.has(code) === true
  }

  /** A group the question offered and the person switched off: not asked again for this principal until its visit ends, a grant of it sooner. Kept in memory only. */
  declineGroup (principal: Principal, code: string, group: string): void {
    const kind = parsePrincipal(principal)?.kind
    if (kind === undefined || kind === 'internal') return
    this.#state(principal).declined.add(rowKey(code, group))
  }

  isGroupDeclined (principal: Principal, code: string, group: string): boolean {
    return this.#existing(principal)?.declined.has(rowKey(code, group)) === true
  }

  /**
   * Not now, for everything: the principal is asked nothing more, whatever code it names, until its visit ends. A code
   * is only a string, so declining the ones asked would leave every alias, profile, lower minor and made-up code a new question.
   */
  declineVisit (principal: Principal): void {
    const kind = parsePrincipal(principal)?.kind
    if (kind === undefined || kind === 'internal') return
    this.#state(principal).visitDeclined = true
  }

  isVisitDeclined (principal: Principal): boolean {
    return this.#existing(principal)?.visitDeclined === true
  }

  /**
   * The site's last document closed: its Only this time rows and its Not now answers end. Remembered rows
   * stay, and so does everything of an integration the site offers, which has its own principal.
   */
  dropOrigin (origin: string): void {
    if (parsePrincipal(origin)?.kind === 'site') this.dropPrincipal(origin)
  }

  /**
   * The same ending for one integration: its Only this time rows and Not now answers go, its remembered rows stay.
   * Nothing calls this for an integration on its own, so until a caller does they last until the integration is
   * removed or the browser restarts.
   */
  dropPrincipal (principal: Principal): void {
    const kind = parsePrincipal(principal)?.kind
    const state = this.#principals.get(principal)
    if (state === undefined || !isHolder(kind)) return
    state.declined.clear()
    state.declinedWhileUndefined.clear()
    state.visitDeclined = false
    let removed = false
    for (const [key, row] of state.rows) {
      if (row.duration !== 'this-time') continue
      state.rows.delete(key)
      removed = true
    }
    // Only rows that were never stored went, so there is nothing to write.
    if (removed) this.#tell(principal)
  }

  /** Every row and answer of the site itself, stored or not. Its integrations are not the site's: see `forgetPrincipal`. */
  forgetOrigin (origin: string): void {
    if (parsePrincipal(origin)?.kind === 'site') this.forgetPrincipal(origin)
  }

  /**
   * Every row and answer of every site, in memory and on disk, and never an integration's or an extension's.
   * Each site is tried even when the disk refuses one, or refuses to list the stored sites: the ones it refused
   * keep their rows, and this throws `internal` after the last.
   */
  forgetAllSites (): void {
    const listing = this.#listing()
    let failure = listing.failure
    for (const principal of new Set<Principal>([...this.#principals.keys(), ...listing.stored])) {
      if (parsePrincipal(principal)?.kind !== 'site') continue
      try {
        this.forgetPrincipal(principal)
      } catch (error) {
        failure ??= error
      }
    }
    if (failure !== undefined) throw failure
  }

  /**
   * Everything held for one site, integration or extension principal. The stored file goes first: when the disk
   * refuses, this throws `internal` with memory untouched, so nothing is half forgotten.
   */
  forgetPrincipal (principal: Principal): void {
    if (!isHolder(parsePrincipal(principal)?.kind)) return
    const had = (this.#existing(principal)?.rows.size ?? 0) > 0
    try {
      this.#storage?.delete(principal)
    } catch (error) {
      throw fail('internal', 'the stored code grants could not be removed', undefined, errnoOf(error))
    }
    this.#principals.delete(principal)
    this.#stored?.delete(principal)
    this.#onForget?.(principal)
    if (had) this.#tell(principal)
  }

  /** The state of a principal that exists, read from storage on first touch; undefined for a string that names nobody. */
  #existing (principal: Principal): PrincipalState | undefined {
    return isHolder(parsePrincipal(principal)?.kind) ? this.#state(principal) : undefined
  }

  #state (principal: Principal): PrincipalState {
    const held = this.#principals.get(principal)
    if (held !== undefined) return held
    const state: PrincipalState = { rows: new Map(), declined: new Set(), declinedWhileUndefined: new Set(), visitDeclined: false, unsaved: false }
    this.#principals.set(principal, state)
    try {
      for (const stored of this.#storage?.read(principal) ?? []) {
        state.rows.set(rowKey(stored.code, stored.group), Object.freeze({ ...stored, principal, duration: 'remembered' as const }))
      }
    } catch (error) {
      // No row is held from a file that could not be read, so no call is allowed on it; and no write goes over it, which would lose the rows it holds.
      state.unreadable = true
      this.#log(`[grants] the stored code grants in folder ${originHash(principal)} could not be read, so none is held in this run and nothing is written over them: ${errnoOf(error) ?? (error instanceof Error ? error.message : 'unreadable')}`)
    }
    return state
  }

  #listStored (): readonly Principal[] {
    try {
      return this.#storage?.listPrincipals() ?? []
    } catch {
      return []
    }
  }

  /** The principals with a stored file, and the `internal` failure when the disk refuses to list them or to read one of their files. */
  #listing (): { readonly stored: readonly Principal[], readonly failure?: unknown } {
    try {
      let unread: unknown
      const stored = this.#storage?.listPrincipals((error) => { unread = error }) ?? []
      return unread === undefined ? { stored } : { stored, failure: fail('internal', 'a stored code grants file could not be read', undefined, errnoOf(unread)) }
    } catch (error) {
      return { stored: [], failure: fail('internal', 'the stored code grants could not be listed', undefined, errnoOf(error)) }
    }
  }

  /** Removes the rows the definition of `code` served, the file first: when the disk refuses, the rows stay in memory too and this throws `internal`. The number removed. */
  #forgetServedBy (principal: Principal, code: string, givenBack?: Array<() => void>): number {
    const state = this.#existing(principal)
    if (state === undefined) return 0
    if (state.unreadable === true) {
      // Read again at the next touch: a file another program held reads then.
      if (state.rows.size === 0) this.#principals.delete(principal)
      throw fail('internal', 'the code grants could not be read, so they could not be removed')
    }
    const gone = [...state.rows].filter(([, row]) => isServedBy(code, row.code))
    if (gone.length === 0) return 0
    for (const [key] of gone) state.rows.delete(key)
    try {
      this.#persist(principal, state)
    } catch (error) {
      for (const [key, row] of gone) state.rows.set(key, row)
      throw fail('internal', 'the code grants could not be removed', undefined, errnoOf(error))
    }
    this.#tell(principal)
    if (parsePrincipal(principal)?.kind === 'site') givenBack?.push(() => { this.#giveBack(principal, gone) }) // where nothing was granted in their place since
    return gone.length
  }

  #giveBack (principal: Principal, rows: ReadonlyArray<[string, CodeGrant]>): void {
    const state = this.#state(principal)
    for (const [key, row] of rows) if (!state.rows.has(key)) state.rows.set(key, row)
    this.#changed(principal, state)
  }

  /** Writes the remembered rows and tells the listeners; a refused write throws only after both. */
  #changed (principal: Principal, state: PrincipalState): void {
    let failure: unknown
    try {
      this.#persist(principal, state)
    } catch (error) {
      failure = error
    }
    this.#tell(principal)
    if (failure !== undefined) throw fail('internal', 'the code grants could not be persisted', undefined, errnoOf(failure))
  }

  #persist (principal: Principal, state: PrincipalState): void {
    const parsed = parsePrincipal(principal)
    if (this.#storage === undefined || parsed === null || parsed.kind === 'internal') return
    if (parsed.kind !== 'extension' && !isPersistableOrigin(parsed.origin)) return
    if (state.unreadable === true) throw new Error('the stored file could not be read, so it is not written over')
    const remembered = [...state.rows.values()].filter((row) => row.duration === 'remembered').map(
      ({ code, group, grantedAt, askedAtInstall, givenUnder, dailyBudget, throughBudgets }): PersistedCodeGrant => ({
        code, group, grantedAt, askedAtInstall, ...(givenUnder === undefined ? {} : { givenUnder }), ...(dailyBudget === undefined ? {} : { dailyBudget }), ...(throughBudgets === undefined ? {} : { throughBudgets })
      })
    )
    try {
      if (remembered.length === 0) this.#storage.delete(principal)
      else this.#storage.write(principal, remembered)
    } catch (error) {
      state.unsaved = true
      throw error
    }
    state.unsaved = false
    if (remembered.length === 0) this.#stored?.delete(principal)
    else this.#stored?.add(principal)
  }

  #tell (principal: Principal): void {
    for (const listener of this.#listeners) listener(principal)
  }
}
