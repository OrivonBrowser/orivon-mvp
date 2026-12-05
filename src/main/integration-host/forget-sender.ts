// The one sender of `OrivonIntegrationHost.onForget`, for every integration: the browser retires the spaces it kept for a site (the person cleared its data or deleted it), and each integration
// that was handed one of them in a call's context (`IntegrationCallContext.partition`) is told, at most 64 at a time and never one it was not handed. A retirement is owed to the integration
// from the moment it is made, and stops being owed only when each host that runs says its page's handler received it (the send returns true or settles true): a host that is starting, that
// was asleep, that exits first or whose page registers no handler hears it at its next start. What a host does with the stamps is its own: it is never told which site a stamp was. When a
// ledger is given, what was handed and what is owed is kept between runs, so a space handed in an earlier run is told of when it is retired later and Clearing cached data reaches every
// space ever handed. No Electron.
import type { Principal } from '../../broker/policy/principal.js'
import { MAX_FORGET_PARTITIONS } from '../../integrations/host-protocol.js'

/**
 * The most spaces remembered as handed to one integration for a call that only read: the oldest are let go, so a space handed that long ago is not told of, and what it left is a cache for
 * the integration's own store to age out. A space the integration may hold data under (`MAX_KEPT`) is never let go of for one of these.
 */
export const MAX_HANDED = 4096
/** The most spaces remembered as handed to one integration for a call that may leave data under it (a write through a module that reaches a store of files, a page load): the oldest is let go of past it. */
export const MAX_KEPT = 4096
/** The most spaces held for one integration whose host has not heard them. */
export const MAX_OWED = 4096

/** The most integrations whose handed spaces are kept: the one handed to least recently is let go of past it. */
export const MAX_LEDGER_PRINCIPALS = 1024

/** Stamps handed since the ledger was last written whole, past which the next hand writes it whole again and so folds its lines in. */
export const COMPACT_AFTER = 4096

/**
 * Sends one message of at most `MAX_FORGET_PARTITIONS` stamps to a live host, or with `cleared` the one message that says every stamp is retired and names none. It returns true, or a promise
 * that settles true, only once the host's page has handled them; false, or a promise that settles false, when it could not be sent, the host exited first, or no handler was there to receive them.
 */
export type ForgetSend = (spaces: readonly string[], cleared?: true) => boolean | Promise<boolean>

/** What a ledger holds: for each integration, the stamps it was handed, which of them it may hold data under, and the ones it still has to be told are retired. */
export interface LedgerState {
  readonly handed: Readonly<Record<string, readonly string[]>>
  /** The stamps of `handed` the integration may hold data under; none when the ledger has no such stamp. */
  readonly kept?: Readonly<Record<string, readonly string[]>>
  readonly owed: Readonly<Record<string, readonly string[]>>
  /** The integrations that still have to be told every stamp is retired (the person cleared cached data); none when the ledger has no such record. */
  readonly owedAll?: readonly string[]
}

/** A stamp handed to an integration, as one line a ledger can append. */
export interface LedgerNote {
  readonly principal: string
  readonly space: string
  readonly keeping: boolean
}

/** Where a sender writes down what it would otherwise lose when the browser quits. `load` never throws; `save` and `note` may, and a failure of either is never the caller's. */
export interface ForgetLedger {
  readonly load: () => LedgerState
  /** Writes the whole state. */
  readonly save: (state: LedgerState) => void
  /** Writes down one stamp handed, in time proportional to that one stamp; without it every stamp handed writes the whole state. */
  readonly note?: (note: LedgerNote) => void
}

export interface ForgetSender {
  /**
   * `space` was handed to `principal` in a call's context, `keeping` when the integration may hold data under it: a space not handed to it before is written down in the ledger before this returns,
   * so before the integration can see it. A space the integration may hold data under is never let go of for a call that only read.
   */
  readonly handed: (principal: Principal, space: string, keeping?: boolean) => void
  /** A host of `principal` is live: it is sent what it missed, then every retirement. Returns the call that ends it, for the host that exits. */
  readonly attach: (principal: Principal, send: ForgetSend) => () => void
  /** The browser retired `spaces`: every integration that was handed one hears of those it was handed. */
  readonly retired: (spaces: readonly string[]) => void
  /**
   * The browser cleared what it kept about the sites visited, and replaced what every stamp is made with: every space ever handed to any integration is retired, the ones this sender holds
   * a record of told one by one, and each integration that was handed one, or whose host runs, is told that all are, so it drops what it kept under a stamp this sender lost, trimmed or never held.
   * That is owed to each of them, asleep or not running, until its host's page received it.
   */
  readonly retiredAll: () => void
  /** Whether some integration has still to be told `space` is retired: a space that is, is not handed to a site again. */
  readonly owes: (space: string) => boolean
}

/** The spaces handed to one integration, the oldest first, and the ones among them it may hold data under. */
interface Held {
  readonly reads: Set<string>
  readonly keeps: Set<string>
}

function held (records: Readonly<Record<string, readonly string[]>>, keeps: Readonly<Record<string, readonly string[]>> = {}): Map<Principal, Held> {
  const into = new Map<Principal, Held>()
  for (const [principal, spaces] of Object.entries(records)) {
    const kept = new Set(keeps[principal] ?? [])
    into.set(principal as Principal, { reads: new Set(spaces.filter((space) => !kept.has(space))), keeps: new Set(spaces.filter((space) => kept.has(space))) })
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
  const handedTo = held(loaded?.handed ?? {}, loaded?.kept)
  const owed = owedFrom(loaded?.owed ?? {})
  const owedAll = new Set<Principal>((loaded?.owedAll ?? []) as readonly Principal[])
  while (handedTo.size > MAX_LEDGER_PRINCIPALS) handedTo.delete(handedTo.keys().next().value as Principal)
  const live = new Map<Principal, Set<ForgetSend>>()
  let sinceWhole = 0

  /** Writes what is held down whole; a ledger that cannot be written leaves the sender as it was, which still tells every host it has. */
  function write (): void {
    if (ledger === undefined) return
    sinceWhole = 0
    const handed: Record<string, string[]> = {}
    const kept: Record<string, string[]> = {}
    const owing: Record<string, string[]> = {}
    for (const [principal, spaces] of handedTo) {
      handed[principal] = [...spaces.reads, ...spaces.keeps]
      if (spaces.keeps.size > 0) kept[principal] = [...spaces.keeps]
    }
    for (const [principal, spaces] of owed) owing[principal] = [...spaces]
    try {
      ledger.save({ handed, ...(Object.keys(kept).length === 0 ? {} : { kept }), owed: owing, ...(owedAll.size === 0 ? {} : { owedAll: [...owedAll] }) })
    } catch {
      // Told of at this run's retirements all the same.
    }
  }

  /** One stamp handed is one line written; the whole state is written again only after `COMPACT_AFTER` of them, so a site never makes the browser rewrite the file for each stamp. */
  function note (principal: Principal, space: string, keeping: boolean): void {
    if (ledger === undefined) return
    if (ledger.note === undefined || ++sinceWhole > COMPACT_AFTER) { write(); return }
    try {
      ledger.note({ principal, space, keeping })
    } catch {
      write()
    }
  }

  function deliver (send: ForgetSend, spaces: readonly string[], cleared?: true): boolean | Promise<boolean> {
    if (cleared === true) {
      try {
        return send([], true)
      } catch {
        return false
      }
    }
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

  /** Sends `spaces`, or with `cleared` the clear that names none, to each of `sends` and settles what was owed when every one has handled it; the ledger is written when the answers come, if they come after the call. */
  function tell (principal: Principal, sends: Iterable<ForgetSend>, spaces: readonly string[], cleared?: true): boolean {
    const answers = [...sends].map((send) => deliver(send, spaces, cleared))
    if (answers.length === 0 || answers.some((answer) => answer === false)) return false
    const settled = (): void => { if (cleared === true) owedAll.delete(principal); else settle(principal, spaces) }
    if (answers.every((answer) => answer === true)) { settled(); return true }
    void Promise.all(answers).then((all) => {
      if (!all.every(Boolean)) return
      settled()
      write()
    }, () => {})
    return true
  }

  function retire (spaces: readonly string[]): void {
    for (const [principal, spacesOf] of [...handedTo]) {
      const told = spaces.filter((space) => spacesOf.reads.delete(space) || spacesOf.keeps.delete(space))
      if (told.length === 0) continue
      if (spacesOf.reads.size === 0 && spacesOf.keeps.size === 0) handedTo.delete(principal)
      // Owed first, and written down with the rest: a host that has not handled it yet when the browser quits, or at all, is told at its next start.
      owe(principal, told)
      tell(principal, live.get(principal) ?? [], told)
    }
    write()
  }

  return {
    handed (principal, space, keeping = false) {
      const spacesOf = handedTo.get(principal) ?? { reads: new Set<string>(), keeps: new Set<string>() }
      const wasKept = spacesOf.keeps.has(space)
      const known = wasKept || spacesOf.reads.has(space)
      if (keeping) {
        spacesOf.reads.delete(space)
        spacesOf.keeps.delete(space)
        spacesOf.keeps.add(space)
        dropOldest(spacesOf.keeps, MAX_KEPT)
      } else if (!wasKept) {
        spacesOf.reads.delete(space)
        spacesOf.reads.add(space)
        dropOldest(spacesOf.reads, MAX_HANDED)
      }
      handedTo.delete(principal)
      handedTo.set(principal, spacesOf)
      while (handedTo.size > MAX_LEDGER_PRINCIPALS) handedTo.delete(handedTo.keys().next().value as Principal)
      if (!known || (keeping && !wasKept)) note(principal, space, keeping)
    },
    attach (principal, send) {
      const senders = live.get(principal) ?? new Set<ForgetSend>()
      senders.add(send)
      live.set(principal, senders)
      const missed = owed.get(principal)
      let told = missed !== undefined && missed.size > 0 && tell(principal, [send], [...missed])
      // The clear after the stamps it follows: what a host dropped for each stamp it held is dropped again for every other, before any call it answers.
      if (owedAll.has(principal) && tell(principal, [send], [], true)) told = true
      if (told) write()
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
      // Whoever was handed a stamp, whose host runs or who is still owed one, is owed the clear; it is written down with the stamps `retire` owes, before anything is sent.
      for (const principal of [...handedTo.keys(), ...live.keys(), ...owed.keys()]) owedAll.add(principal)
      retire([...new Set([...handedTo.values()].flatMap((spaces) => [...spaces.reads, ...spaces.keeps]))])
      for (const principal of [...owedAll]) tell(principal, live.get(principal) ?? [], [], true)
      write()
    },
    owes (space) {
      for (const spaces of owed.values()) if (spaces.has(space)) return true
      return false
    }
  }
}
