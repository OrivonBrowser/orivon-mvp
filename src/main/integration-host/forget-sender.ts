// The one sender of `OrivonIntegrationHost.onForget`, for every integration: the browser retires the spaces it kept for a site (the person cleared its data or deleted it), and each integration
// that was handed one of them in a call's context (`IntegrationCallContext.partition`) is told, at most 64 at a time and never one it was not handed. A retirement is owed to the integration
// from the moment it is made, and stops being owed only when each host that runs says its page's handler received it (the send returns true or settles true): a host that is starting, that
// was asleep, that exits first or whose page registers no handler hears it at its next start. What a host does with the stamps is its own: it is never told which site a stamp was. When a
// ledger is given, what was handed and what is owed is kept between runs, so a space handed in an earlier run is told of when it is retired later and Clearing cached data reaches every
// space ever handed. A space an integration may hold data under (a keep) is counted for the top-level site it was handed for and is never let go of to make room: past a site's share, the
// integration's (a byte budget over what a kept stamp holds), or the browser's (a larger one over every integration's), a new keep is refused before the integration sees the space, and each refusal
// is noted once for the integration and the cap, with counts only. No Electron.
import { createHash, randomBytes } from 'node:crypto'
import { fail } from '../../broker/errors.js'
import type { Principal } from '../../broker/policy/principal.js'
import { MAX_FORGET_PARTITIONS } from '../../integrations/host-protocol.js'
import { noteProblem } from '../diagnostics/problem-hook.js'

/**
 * The most spaces remembered as handed to one integration for a call that only read: the oldest are let go, so a space handed that long ago is not told of, and what it left is a cache for
 * the integration's own store to age out (`README.md` section What the sender keeps names the bound that does it). A space the integration may hold data under is never let go of for one of these.
 */
export const MAX_HANDED = 4096
/**
 * The most spaces one top-level site may have an integration hold data under (a write through a module that reaches a store of files, a page load): past it the site's new keep is refused and
 * nothing is let go of, so no site's activity makes the sender forget a space another site kept data under.
 */
export const MAX_KEPT = 4096
/**
 * What one kept stamp holds, in bytes: 200.5 of heap in the sender (measured with `node --expose-gc`: 60,000 stamps of 43 characters, each handed with its site, the heap after a full collection less the
 * heap before, over the 60,000), 163 of ledger text when the state is written whole and 114 as the line appended for it, and the entry it takes in the set of what is owed when it is retired (about 30), rounded up.
 */
export const KEPT_ENTRY_BYTES = 256
/** What one integration's keeps may hold in all. *Provisional*: the keeps one profile reaches in real use, which the sender's own counts show, settle it. */
export const MAX_KEPT_BYTES = 16 * 1024 * 1024
/** The most spaces one integration may hold data under for every site together: past it a new keep is refused, whichever site asks. */
export const MAX_KEPT_TOTAL = MAX_KEPT_BYTES / KEPT_ENTRY_BYTES
/** What the keeps of every integration together may hold in all, so the keeps the sender holds and its file records stay within it whatever the number of integrations (the stamps an integration only read, `MAX_HANDED` each, and the retirements it is owed, `MAX_OWED` each, are bounded for each integration and have no total across them). *Provisional*, as `MAX_KEPT_BYTES` is. */
export const MAX_LEDGER_BYTES = 64 * 1024 * 1024
/** The most spaces every integration together may hold data under: past it a new keep is refused, whichever integration and site ask, and nothing is let go of. */
export const MAX_LEDGER_KEPT = MAX_LEDGER_BYTES / KEPT_ENTRY_BYTES
/** The most spaces held for one integration whose host has not heard them: room for everything it may be handed, so retiring all of it at once loses none. */
export const MAX_OWED = MAX_HANDED + MAX_KEPT_TOTAL

/** The most refusals noted in one run: one per integration and cap, and none past this. */
const MAX_NOTED_REFUSALS = 4 * 1024

/** The most integrations whose handed spaces are kept. An integration that may hold data under a space is never let go of: past it, the one that only read and was handed to least recently is, and when none is, a new integration's keep is refused. */
export const MAX_LEDGER_PRINCIPALS = 1024

/** Stamps handed since the ledger was last written whole, past which the next hand writes it whole again and so folds its lines in. */
export const COMPACT_AFTER = 4096

/**
 * Sends one message of at most `MAX_FORGET_PARTITIONS` stamps to a live host. It returns true, or a promise that settles true, only once the host's page has handled them; false, or a
 * promise that settles false, when it could not be sent, the host exited first, or no handler was there to receive them.
 */
export type ForgetSend = (spaces: readonly string[]) => boolean | Promise<boolean>

/** What a ledger holds: for each integration, the stamps it was handed, which of them it may hold data under, and the ones it still has to be told are retired. */
export interface LedgerState {
  readonly handed: Readonly<Record<string, readonly string[]>>
  /** The stamps of `handed` the integration may hold data under; none when the ledger has no such stamp. */
  readonly kept?: Readonly<Record<string, readonly string[]>>
  /** For a stamp of `kept`, the tag of the top-level site it was handed for; a stamp with none was handed for no site this ledger knows. Tags are made with `salt`, so the file names a site only by a keyed hash. */
  readonly sites?: Readonly<Record<string, Readonly<Record<string, string>>>>
  /** What the tags of `sites` are made with; held for as long as the ledger holds a tag. */
  readonly salt?: string
  readonly owed: Readonly<Record<string, readonly string[]>>
}

/** A stamp handed to an integration, as one line a ledger can append. */
export interface LedgerNote {
  readonly principal: string
  readonly space: string
  readonly keeping: boolean
  /** The tag of the site a keep was handed for. */
  readonly site?: string
}

/** Where a sender writes down what it would otherwise lose when the browser quits. `load` never throws; `save` and `note` may, and a failure of either is never the caller's. */
export interface ForgetLedger {
  readonly load: () => LedgerState
  /** Writes the whole state. */
  readonly save: (state: LedgerState) => void
  /** Writes down one stamp handed, in time proportional to that one stamp; without it every stamp handed writes the whole state. */
  readonly note?: (note: LedgerNote) => void
}

/** What a space was handed for: `keeping` when the integration may hold data under it, and the top-level `site` whose space it is (the sender keeps a tag of it, never the text). */
export interface HandedFor {
  readonly keeping?: boolean
  readonly site?: string
}

export interface ForgetSender {
  /**
   * `space` was handed to `principal` in a call's context: a space not handed to it before is written down in the ledger before this returns, so before the integration can see it. A space the
   * integration may hold data under is never let go of for a call that only read, nor for another site's. Throws `unavailable`, with nothing recorded, for a new keep that `site` has no share left
   * for, or the integration none, or the browser none (`MAX_KEPT`, `MAX_KEPT_TOTAL`, `MAX_LEDGER_KEPT`, `MAX_LEDGER_PRINCIPALS`): no keep starts that a Delete could not find. Each of those refusals
   * is noted once for the integration and the cap, with counts only.
   */
  readonly handed: (principal: Principal, space: string, handedFor?: HandedFor) => void
  /** A host of `principal` is live: it is sent what it missed, then every retirement. Returns the call that ends it, for the host that exits. */
  readonly attach: (principal: Principal, send: ForgetSend) => () => void
  /** The browser retired `spaces`: every integration that was handed one hears of those it was handed. */
  readonly retired: (spaces: readonly string[]) => void
  /** The browser cleared what it kept about the sites visited: every space ever handed to any integration is retired. */
  readonly retiredAll: () => void
  /** Whether some integration has still to be told `space` is retired: a space that is, is not handed to a site again. */
  readonly owes: (space: string) => boolean
}

/** The tag of a keep handed for no site: those count together, in a share of their own. */
const NO_SITE = ''

/** The spaces handed to one integration, the oldest first: the ones it only read through, and the ones it may hold data under, each with the tag of the site it was handed for. */
interface Held {
  readonly reads: Set<string>
  readonly keeps: Map<string, string>
  /** How many of `keeps` each site tag holds. */
  readonly perSite: Map<string, number>
}

function addKeep (spacesOf: Held, space: string, tag: string): void {
  spacesOf.keeps.set(space, tag)
  spacesOf.perSite.set(tag, (spacesOf.perSite.get(tag) ?? 0) + 1)
}

function dropKeep (spacesOf: Held, space: string): boolean {
  const tag = spacesOf.keeps.get(space)
  if (tag === undefined) return false
  spacesOf.keeps.delete(space)
  const left = (spacesOf.perSite.get(tag) ?? 1) - 1
  if (left > 0) spacesOf.perSite.set(tag, left)
  else spacesOf.perSite.delete(tag)
  return true
}

function held (state: LedgerState | undefined): Map<Principal, Held> {
  const into = new Map<Principal, Held>()
  for (const [principal, spaces] of Object.entries(state?.handed ?? {})) {
    const kept = new Set(state?.kept?.[principal] ?? [])
    const spacesOf: Held = { reads: new Set(spaces.filter((space) => !kept.has(space))), keeps: new Map(), perSite: new Map() }
    for (const space of kept) addKeep(spacesOf, space, state?.sites?.[principal]?.[space] ?? NO_SITE)
    into.set(principal as Principal, spacesOf)
  }
  // An integration that holds a keep the handed list lost is still told of it.
  for (const [principal, kept] of Object.entries(state?.kept ?? {})) {
    const spacesOf = into.get(principal as Principal) ?? { reads: new Set<string>(), keeps: new Map<string, string>(), perSite: new Map<string, number>() }
    for (const space of kept) if (!spacesOf.keeps.has(space)) addKeep(spacesOf, space, state?.sites?.[principal]?.[space] ?? NO_SITE)
    into.set(principal as Principal, spacesOf)
  }
  return into
}

function owedFrom (records: Readonly<Record<string, readonly string[]>>): Map<Principal, Set<string>> {
  const into = new Map<Principal, Set<string>>()
  for (const [principal, spaces] of Object.entries(records)) into.set(principal as Principal, new Set(spaces))
  return into
}

function dropOldest (spaces: Set<string>, max: number): void {
  while (spaces.size > max) spaces.delete(spaces.values().next().value as string)
}

export function createForgetSender (ledger?: ForgetLedger): ForgetSender {
  const loaded = ledger?.load()
  const handedTo = held(loaded)
  const owed = owedFrom(loaded?.owed ?? {})
  const live = new Map<Principal, Set<ForgetSend>>()
  let sinceWhole = 0
  // What a site's tag is made with: kept in the ledger for as long as it holds a tag, so a site's count is the same after a restart.
  let salt = loaded?.salt ?? randomBytes(16).toString('hex')
  let saltWritten = loaded?.salt !== undefined
  const tagOf = (site: string): string => createHash('sha256').update(salt).update('\0').update(site).digest('base64url').slice(0, 22)

  /** The refusals already noted in this run, by integration and cap: a line each, so an integration that keeps asking cannot fill the notes. */
  const refused = new Set<string>()

  /** Refuses a keep, with `unavailable` and the words, after noting it once for this integration and cap: the number held and the most it may, and no site and no stamp. */
  function refuse (principal: Principal, cap: 'site' | 'integration' | 'browser' | 'integrations', held: number, most: number, words: string): never {
    const key = `${principal}\0${cap}`
    if (!refused.has(key) && refused.size < MAX_NOTED_REFUSALS) {
      refused.add(key)
      noteProblem({ area: 'forget-sender', summary: `A keep through an integration was refused: ${words} (${String(held)} of at most ${String(most)}, cap: ${cap}).`, code: `keep-refused-${cap}`, detail: `cap ${cap}: ${String(held)} of at most ${String(most)}` })
    }
    throw fail('unavailable', words)
  }

  /** Writes what is held down whole; a ledger that cannot be written leaves the sender as it was, which still tells every host it has. */
  function write (): void {
    if (ledger === undefined) return
    sinceWhole = 0
    const handed: Record<string, string[]> = {}
    const kept: Record<string, string[]> = {}
    const sites: Record<string, Record<string, string>> = {}
    const owing: Record<string, string[]> = {}
    for (const [principal, spaces] of handedTo) {
      handed[principal] = [...spaces.reads, ...spaces.keeps.keys()]
      if (spaces.keeps.size === 0) continue
      kept[principal] = [...spaces.keeps.keys()]
      const named = [...spaces.keeps].filter(([, tag]) => tag !== NO_SITE)
      if (named.length > 0) sites[principal] = Object.fromEntries(named)
    }
    for (const [principal, spaces] of owed) owing[principal] = [...spaces]
    const hasTags = Object.keys(sites).length > 0
    try {
      ledger.save({ handed, ...(Object.keys(kept).length === 0 ? {} : { kept }), ...(hasTags ? { sites, salt } : {}), owed: owing })
      saltWritten = hasTags
    } catch {
      // Told of at this run's retirements all the same.
    }
  }

  /** One stamp handed is one line written; the whole state is written again only after `COMPACT_AFTER` of them, so a site never makes the browser rewrite the file for each stamp. */
  function note (principal: Principal, space: string, keeping: boolean, tag: string): void {
    if (ledger === undefined) return
    // The salt a tag is made with is on disk before the first tag is, so a restart counts a site's keeps as this run did.
    if (ledger.note === undefined || ++sinceWhole > COMPACT_AFTER || (tag !== NO_SITE && !saltWritten)) { write(); return }
    try {
      ledger.note({ principal, space, keeping, ...(tag === NO_SITE ? {} : { site: tag }) })
    } catch {
      write()
    }
  }

  function deliver (send: ForgetSend, spaces: readonly string[]): boolean | Promise<boolean> {
    const results: Array<boolean | Promise<boolean>> = []
    for (let at = 0; at < spaces.length; at += MAX_FORGET_PARTITIONS) {
      let result: boolean | Promise<boolean>
      try {
        result = send(spaces.slice(at, at + MAX_FORGET_PARTITIONS))
      } catch {
        return false
      }
      if (result === false) return false
      results.push(result)
    }
    return results.every((result) => result === true) ? true : Promise.all(results).then((all) => all.every(Boolean), () => false)
  }

  function owe (principal: Principal, spaces: readonly string[]): void {
    const owing = owed.get(principal) ?? new Set<string>()
    for (const space of spaces) owing.add(space)
    dropOldest(owing, MAX_OWED)
    owed.set(principal, owing)
  }

  /** What `spaces` were told to is no longer owed it. */
  function settle (principal: Principal, spaces: readonly string[]): void {
    const owing = owed.get(principal)
    if (owing === undefined) return
    for (const space of spaces) owing.delete(space)
    if (owing.size === 0) owed.delete(principal)
  }

  /** Sends `spaces` to each of `sends` and settles them when every one has handled them; the ledger is written when the answers come, if they come after the call. */
  function tell (principal: Principal, sends: Iterable<ForgetSend>, spaces: readonly string[]): boolean {
    const answers = [...sends].map((send) => deliver(send, spaces))
    if (answers.length === 0 || answers.some((answer) => answer === false)) return false
    if (answers.every((answer) => answer === true)) { settle(principal, spaces); return true }
    void Promise.all(answers).then((all) => {
      if (!all.every(Boolean)) return
      settle(principal, spaces)
      write()
    }, () => {})
    return true
  }

  function retire (spaces: readonly string[]): void {
    for (const [principal, spacesOf] of [...handedTo]) {
      const told = spaces.filter((space) => spacesOf.reads.delete(space) || dropKeep(spacesOf, space))
      if (told.length === 0) continue
      if (spacesOf.reads.size === 0 && spacesOf.keeps.size === 0) handedTo.delete(principal)
      // Owed first, and written down with the rest: a host that has not handled it yet when the browser quits, or at all, is told at its next start.
      owe(principal, told)
      tell(principal, live.get(principal) ?? [], told)
    }
    write()
  }

  return {
    handed (principal, space, { keeping = false, site } = {}) {
      const existing = handedTo.get(principal)
      const wasKept = existing?.keeps.has(space) === true
      const known = wasKept || existing?.reads.has(space) === true
      const tag = site === undefined ? NO_SITE : tagOf(site)
      // Everything that can refuse is asked before anything is recorded: a refused keep leaves the sender as it was.
      if (keeping && !wasKept) {
        const ofSite = existing?.perSite.get(tag) ?? 0
        if (ofSite >= MAX_KEPT) refuse(principal, 'site', ofSite, MAX_KEPT, 'the integration holds as much for this site as it may')
        const ofIntegration = existing?.keeps.size ?? 0
        if (ofIntegration >= MAX_KEPT_TOTAL) refuse(principal, 'integration', ofIntegration, MAX_KEPT_TOTAL, 'the integration holds as much as it may')
        let everywhere = 0
        for (const spacesOf of handedTo.values()) everywhere += spacesOf.keeps.size
        if (everywhere >= MAX_LEDGER_KEPT) refuse(principal, 'browser', everywhere, MAX_LEDGER_KEPT, 'the browser holds as much for integrations as it may')
      }
      if (existing === undefined && handedTo.size >= MAX_LEDGER_PRINCIPALS) {
        // An integration that holds no keep is let go of, the one handed to least recently first: what it only read is a cache its store ages out. One that holds a keep never is.
        const idle = [...handedTo].find(([, spacesOf]) => spacesOf.keeps.size === 0)?.[0]
        if (idle !== undefined) handedTo.delete(idle)
        else if (keeping) refuse(principal, 'integrations', handedTo.size, MAX_LEDGER_PRINCIPALS, 'the browser holds as many integrations as it may')
        else return
      }
      const spacesOf = existing ?? { reads: new Set<string>(), keeps: new Map<string, string>(), perSite: new Map<string, number>() }
      if (keeping) {
        spacesOf.reads.delete(space)
        if (!wasKept) addKeep(spacesOf, space, tag)
      } else if (!wasKept) {
        spacesOf.reads.delete(space)
        spacesOf.reads.add(space)
        dropOldest(spacesOf.reads, MAX_HANDED)
      }
      handedTo.delete(principal)
      handedTo.set(principal, spacesOf)
      if (!known || (keeping && !wasKept)) note(principal, space, keeping, tag)
    },
    attach (principal, send) {
      const senders = live.get(principal) ?? new Set<ForgetSend>()
      senders.add(send)
      live.set(principal, senders)
      const missed = owed.get(principal)
      if (missed !== undefined && missed.size > 0 && tell(principal, [send], [...missed])) write()
      return () => {
        const current = live.get(principal)
        current?.delete(send)
        if (current?.size === 0) live.delete(principal)
      }
    },
    retired (spaces) {
      retire(spaces)
    },
    retiredAll () {
      retire([...new Set([...handedTo.values()].flatMap((spaces) => [...spaces.reads, ...spaces.keeps.keys()]))])
      // Every keep is retired and holds no tag now: a site is tagged anew from here, so a tag written before the clear names nothing after it.
      salt = randomBytes(16).toString('hex')
      saltWritten = false
    },
    owes (space) {
      for (const spaces of owed.values()) if (spaces.has(space)) return true
      return false
    }
  }
}
