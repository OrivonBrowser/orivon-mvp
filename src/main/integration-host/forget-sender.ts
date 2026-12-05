// The one sender of `OrivonIntegrationHost.onForget`, for every integration: the browser retires the spaces it kept for a site (the person cleared its data or deleted it), and each host of an
// integration (its own, and each instance on a tunnel's route) that was handed one of them in a call's context (`IntegrationCallContext.partition`) is told, at most 64 at a time and never one it was not handed. A retirement
// is owed to each host that was handed the stamp from the moment it is made, and stops being owed only when that host, if it runs, says its page's handler received it (the send returns true or settles true): a host that is starting, that
// was asleep, that exits first or whose page registers no handler hears it at its next start. What a host does with the stamps is its own: it is never told which site a stamp was. When a
// ledger is given, what was handed and what is owed is kept between runs, so a space handed in an earlier run is told of when it is retired later and Clearing cached data reaches every
// space ever handed. No Electron.
import type { Principal } from '../../broker/policy/principal.js'
import { MAX_FORGET_PARTITIONS } from '../../integrations/host-protocol.js'
import { TUNNEL_KINDS } from '../route/route-state.js'
import type { TunnelKind } from '../route/route-state.js'
import { hostIdOf } from './host-pool.js'

/**
 * The most spaces remembered as handed to one host for a call that only read: the oldest are let go, so a space handed that long ago is not told of, and what it left is a cache for
 * the host's own store to age out. A space the host may hold data under (`MAX_KEPT`) is never let go of for one of these.
 */
export const MAX_HANDED = 4096
/** The most spaces remembered as handed to one host for a call that may leave data under it (a write through a module that reaches a store of files, a page load): the oldest is let go of past it. */
export const MAX_KEPT = 4096
/** The most spaces held for one host that has not heard them: past it the host is owed the one clear instead, which retires every stamp, so none is dropped unsaid. */
export const MAX_OWED = 4096

/** The most hosts whose handed spaces are kept, and the most integrations whose instances are remembered: the one handed to least recently is let go of past it. */
export const MAX_LEDGER_PRINCIPALS = 1024

/** The most hosts a ledger holds as owed the clear: an integration has its own host and one on each tunnel's route, for each of `MAX_LEDGER_PRINCIPALS` integrations, and the newest are kept past it. */
export const MAX_OWED_CLEARS = MAX_LEDGER_PRINCIPALS * (TUNNEL_KINDS.length + 1)

/** The most instances on a tunnel's route (hosts of their own, beside the integration's own host) remembered for one integration. */
export const MAX_INSTANCES = 16

/** Stamps handed since the ledger was last written whole, past which the next hand writes it whole again and so folds its lines in. */
export const COMPACT_AFTER = 4096

/**
 * Sends one message of at most `MAX_FORGET_PARTITIONS` stamps to a live host, or with `cleared` the one message that says every stamp is retired and names none. It returns true, or a promise
 * that settles true, only once the host's page has handled them; false, or a promise that settles false, when it could not be sent, the host exited first, or no handler was there to receive them.
 */
export type ForgetSend = (spaces: readonly string[], cleared?: true) => boolean | Promise<boolean>

/**
 * What a ledger holds: for each host, the stamps it was handed and which of them it may hold data under (an integration's own host by its principal, and an instance on a tunnel's route, which has
 * its own page and storage and so its own stamps, by `hostIdOf`); the hosts of each integration that may run; and for each host the stamps it still has to be told are retired.
 */
export interface LedgerState {
  /** The stamps each host was handed, by `hostIdOf`. */
  readonly handed: Readonly<Record<string, readonly string[]>>
  /** The stamps of `handed` the host may hold data under, by `hostIdOf`; none when the ledger has no such stamp. */
  readonly kept?: Readonly<Record<string, readonly string[]>>
  /** The stamps each host still has to be told, by `hostIdOf`: an integration's own host by its principal. */
  readonly owed: Readonly<Record<string, readonly string[]>>
  /** The hosts that still have to be told every stamp is retired (the person cleared cached data), by `hostIdOf`; none when the ledger has no such record. */
  readonly owedAll?: readonly string[]
  /** The instances on a tunnel's route each integration has had, by `hostIdOf`, besides its own host; none when the ledger has no such record. */
  readonly instances?: Readonly<Record<string, readonly string[]>>
  /**
   * The hosts a mark names (`ForgetLedger.markClear`), none or more, when a clear was marked and the state has not been written since the hosts were owed it: every host the state holds is then owed it, and
   * these as well, as the state read may be the one from before the clear. A state to save that names them is written while the clear is not over, and the ledger keeps the mark with them.
   */
  readonly clearMarked?: readonly string[]
}

/** A stamp handed to a host, as one line a ledger can append. */
export interface LedgerNote {
  /** The host, by `hostIdOf`: the integration's principal for its own host. */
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
  /**
   * Writes down, apart from the whole state, that a clear is owed to `hosts` (every host the sender knows, running ones included) and to every host the state holds: a `load` then says `clearMarked` until a
   * `save` that does not name `clearMarked` has succeeded; one that does keeps the mark, with the hosts it names. A clear whose whole write failed, or that a quit cut short (the state is large, the disk refused it, or
   * the browser left before it ended), leaves the state from before it, whose hosts are held as told; the mark is small enough to be written when the state is not, and the next start owes the clear to every host.
   */
  readonly markClear?: (hosts: readonly string[]) => void
}

export interface ForgetSender {
  /**
   * `space` was handed to `principal` in a call's context, `keeping` when the integration may hold data under it, to its host on `route` or to its own host when none: a space not handed to it before is
   * written down in the ledger before this returns, so before the integration can see it. A space is the host's own, so only that host is told when it is retired: the stamp of a site served through a
   * tunnel's instance is never told to the integration's direct host, or to another instance. A space the integration may hold data under is never let go of for a call that only read.
   */
  readonly handed: (principal: Principal, space: string, keeping?: boolean, route?: TunnelKind) => void
  /**
   * A host of `principal` is live, the one of its own or its instance on `route`: it is sent what that host missed, then every retirement. What is owed is owed to each host, so an instance asleep
   * while another heard is told at its own next start. Returns the call that ends it, for the host that exits.
   */
  readonly attach: (principal: Principal, send: ForgetSend, route?: TunnelKind) => () => void
  /** The browser retired `spaces`: every integration that was handed one hears of those it was handed. True once what is owed for them is written down (or there is no ledger), false when the ledger could not take it. */
  readonly retired: (spaces: readonly string[]) => boolean
  /**
   * The browser cleared what it kept about the sites visited, and replaced what every stamp is made with: every space handed to any integration before it did (`saltReplaced`) is retired, the ones this sender holds
   * a record of told one by one, and each integration that was handed one, or whose host runs, is told that all are, so it drops what it kept under a stamp this sender lost, trimmed or never held.
   * That is owed to each of them, asleep or not running, until its host's page received it.
   */
  readonly retiredAll: () => void
  /**
   * The browser is about to clear what it kept about the sites visited, before anything is deleted or the salt replaced: a mark is written down, apart from the whole state, so a start after a quit in the
   * middle owes every host the clear. It stays until `retiredAll` has written the clear as owed: every whole write between the two, a Delete's, a host that starts or a late answer, carries it. Each call
   * is one clear begun and each `retiredAll` one ended, since nothing makes the clears of two Settings pages wait for each other: the mark ends only when every clear that began has ended.
   */
  readonly markClear: () => void
  /**
   * The browser replaced the salt every stamp is made with, for a clear in progress, in the turn it did and not after the host that held the old salt has exited: the stamps handed so far are the ones that clear
   * retires when it ends, since they are the ones named under the old salt, and a stamp handed after it is made with the new salt, which no clear retires, so it is neither owed nor refused and its site is served
   * as before. A clear whose salt was not replaced retires every stamp handed.
   */
  readonly saltReplaced: () => void
  /** Whether some integration has still to be told `space` is retired: a space that is, is not handed to a site again. */
  readonly owes: (space: string) => boolean
  /**
   * `principal` was removed with everything it held: nothing is owed to any of its hosts (its own and each instance on a route) and it is remembered as handed no space, so an integration installed
   * again under the same principal starts with nothing to be told and hears only what is retired after it. The other integrations keep what they are owed.
   */
  readonly released: (principal: Principal) => void
}

/** The spaces handed to one host of an integration, the oldest first, and the ones among them it may hold data under. */
interface Held {
  readonly reads: Set<string>
  readonly keeps: Set<string>
}

/** The spaces handed to each host, by `hostIdOf`. */
function held (records: Readonly<Record<string, readonly string[]>>, keeps: Readonly<Record<string, readonly string[]>> = {}): Map<string, Held> {
  const into = new Map<string, Held>()
  for (const [host, spaces] of Object.entries(records)) {
    const kept = new Set(keeps[host] ?? [])
    into.set(host, { reads: new Set(spaces.filter((space) => !kept.has(space))), keeps: new Set(spaces.filter((space) => kept.has(space))) })
  }
  return into
}

function owedFrom (records: Readonly<Record<string, readonly string[]>>): Map<string, Set<string>> {
  const into = new Map<string, Set<string>>()
  for (const [host, spaces] of Object.entries(records)) into.set(host, new Set(spaces))
  return into
}

function dropOldest (spaces: Set<string>, max: number): void {
  while (spaces.size > max) spaces.delete(spaces.values().next().value as string)
}

/**
 * `replaceSalt` replaces what every stamp is made with. A start that finds the mark of a clear that did not end calls it before anything is told or served, since a quit between the clear's beginning and
 * the salt's replacement leaves every stamp still the one a site is handed: with a new one the stamps the state holds are dead and the clear owed to each host covers them, so none is owed one by one.
 */
export function createForgetSender (ledger?: ForgetLedger, log?: (line: string) => void, replaceSalt?: () => void): ForgetSender {
  const loaded = ledger?.load()
  const handedTo = held(loaded?.handed ?? {}, loaded?.kept)
  const owed = owedFrom(loaded?.owed ?? {})
  const owedAll = new Set<string>(loaded?.owedAll ?? [])
  /** How many times each host has been owed the clear in this run: a clear that was sent settles only while no later one was owed, so a late answer never forgets a clear that came after it. */
  const clearsOwed = new Map<string, number>()
  const oweClear = (host: string): void => {
    owedAll.add(host)
    clearsOwed.set(host, (clearsOwed.get(host) ?? 0) + 1)
  }
  /** The instances on a tunnel's route each integration has had, which are hosts of their own to be told what was retired. */
  const instances = new Map<Principal, Set<string>>(Object.entries(loaded?.instances ?? {}).map(([principal, hosts]) => [principal as Principal, new Set(hosts)]))
  const hostsOf = (principal: Principal): string[] => [principal, ...(instances.get(principal) ?? [])]
  while (handedTo.size > MAX_LEDGER_PRINCIPALS) handedTo.delete(handedTo.keys().next().value as string)
  /** The live hosts, by `hostIdOf`. */
  const live = new Map<string, Set<ForgetSend>>()
  let sinceWhole = 0
  /**
   * How many clears have begun and not ended: nothing makes the clears of two Settings pages wait for each other, so the end of one never ends the mark of another that began during it. Every whole write
   * while one is in progress names the hosts, so the ledger keeps the mark and a quit still owes each of them the clear.
   */
  let clears = 0
  /**
   * The stamps named under the salts the clears in progress replaced, taken in the turn each salt was: what a clear that ends retires. None while no clear in progress replaced its salt (one that could not,
   * or that was never announced), which retires every stamp handed.
   */
  let replacedStamps: Set<string> | undefined
  /** Whether a clear that ended, or one a start could not finish, is not yet written down as owed: every whole write keeps the mark until the ending write has succeeded. */
  let unwritten = false
  /** Every host this sender knows: the ones handed a stamp, every instance and the principal it belongs to, the ones that run and the ones owed something. */
  const everyHost = (): string[] => [...handedTo.keys(), ...[...instances].flatMap(([principal, ids]) => [principal, ...ids]), ...live.keys(), ...owed.keys(), ...owedAll]

  /**
   * Writes what is held down whole, and says whether it was; a ledger that cannot be written leaves the sender as it was, which still tells every host it has. While a clear is in progress, or one that ended is not
   * yet written down as owed, it carries the mark, so a write for another reason never forgets it; `ending` is the write that holds the ended clear as owed, and a successful one ends the mark unless
   * another clear is still in progress.
   */
  function write (ending = false): boolean {
    if (ledger === undefined) {
      if (ending) unwritten = false
      return true
    }
    sinceWhole = 0
    const handed: Record<string, string[]> = {}
    const kept: Record<string, string[]> = {}
    const owing: Record<string, string[]> = {}
    for (const [host, spaces] of handedTo) {
      handed[host] = [...spaces.reads, ...spaces.keeps]
      if (spaces.keeps.size > 0) kept[host] = [...spaces.keeps]
    }
    for (const [host, spaces] of owed) owing[host] = [...spaces]
    const hosts: Record<string, string[]> = {}
    for (const [principal, ids] of instances) hosts[principal] = [...ids]
    try {
      ledger.save({ handed, ...(Object.keys(kept).length === 0 ? {} : { kept }), owed: owing, ...(owedAll.size === 0 ? {} : { owedAll: [...owedAll] }), ...(instances.size === 0 ? {} : { instances: hosts }), ...(clears > 0 || (unwritten && !ending) ? { clearMarked: [...new Set(everyHost())] } : {}) })
      if (ending) unwritten = false
      return true
    } catch {
      // Told of at this run's retirements all the same.
      return false
    }
  }

  /** One stamp handed is one line written; the whole state is written again only after `COMPACT_AFTER` of them, so a site never makes the browser rewrite the file for each stamp. */
  function note (host: string, space: string, keeping: boolean): void {
    if (ledger === undefined) return
    if (ledger.note === undefined || ++sinceWhole > COMPACT_AFTER) { write(); return }
    try {
      ledger.note({ principal: host, space, keeping })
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

  function owe (host: string, spaces: readonly string[]): void {
    const owing = owed.get(host) ?? new Set<string>()
    for (const space of spaces) owing.add(space)
    // More than a host can be told one by one is owed as the one clear, which retires every stamp whether the sender held a record of it or not: no stamp is let go of unsaid.
    if (owing.size > MAX_OWED) { oweClear(host); owed.delete(host); return }
    owed.set(host, owing)
  }

  /** What `spaces` were told to is no longer owed it. */
  function settle (host: string, spaces: readonly string[]): void {
    const owing = owed.get(host)
    if (owing === undefined) return
    for (const space of spaces) owing.delete(space)
    if (owing.size === 0) owed.delete(host)
  }

  /** Sends `spaces`, or with `cleared` the clear that names none, to each of `sends` and settles what was owed when every one has handled it; the ledger is written when the answers come, if they come after the call. */
  function tell (host: string, sends: Iterable<ForgetSend>, spaces: readonly string[], cleared?: true): boolean {
    const answers = [...sends].map((send) => deliver(send, spaces, cleared))
    if (answers.length === 0 || answers.some((answer) => answer === false)) return false
    const sentAt = clearsOwed.get(host) ?? 0
    const settled = (): void => {
      if (cleared !== true) settle(host, spaces)
      else if ((clearsOwed.get(host) ?? 0) === sentAt) owedAll.delete(host)
    }
    if (answers.every((answer) => answer === true)) { settled(); return true }
    void Promise.all(answers).then((all) => {
      if (!all.every(Boolean)) return
      settled()
      write()
    }, () => {})
    return true
  }

  function retire (spaces: readonly string[]): boolean {
    for (const [host, spacesOf] of [...handedTo]) {
      const told = spaces.filter((space) => spacesOf.reads.delete(space) || spacesOf.keeps.delete(space))
      if (told.length === 0) continue
      if (spacesOf.reads.size === 0 && spacesOf.keeps.size === 0) handedTo.delete(host)
      // Owed first, and written down with the rest: a host that has not handled it yet when the browser quits, or at all, is told at its next start. Only the host that was handed a stamp is owed it:
      // an instance on a tunnel's route has a page and storage of its own, and a stamp of the site it serves is not one the integration's direct host or another instance may learn.
      owe(host, told)
      // Everything the host is still owed, not only these: what an earlier send did not settle (the page rejected it, answered after the host left) is sent again whenever the host is told.
      const owing = owed.get(host)
      if (owing !== undefined) tell(host, live.get(host) ?? [], [...owing])
      if (owedAll.has(host)) tell(host, live.get(host) ?? [], [], true)
    }
    return write()
  }

  /** Every stamp some host was handed. */
  const everyStamp = (): string[] => [...new Set([...handedTo.values()].flatMap((spaces) => [...spaces.reads, ...spaces.keeps]))]

  /** The stamps the clear that ends retires: the ones named under the old salt when its salt was replaced, else every one handed. */
  const clearRetires = (): string[] => replacedStamps === undefined ? everyStamp() : everyStamp().filter((space) => replacedStamps?.has(space) === true)

  /** Writes the mark apart from the whole state, naming every host this sender knows. */
  function writeMark (): void {
    const hosts = [...new Set(everyHost())]
    try {
      ledger?.markClear?.(hosts)
    } catch {
      // The whole write that follows is the record when it can be made; counts only, never a host.
      log?.(`[forget] the mark of a clear could not be written: ${String(hosts.length)} hosts would owe it`)
    }
  }

  function markClear (): void {
    clears += 1
    writeMark()
  }

  // A start after a clear that did not end, or whose whole write failed: the state read is from before it. Every host it holds, and every host the mark names (one that ran only at the clear), is owed the clear,
  // and it is written down now. The salt is replaced first, so the stamps the state holds are never handed again: the clear covers what each host kept under them, and none is owed one by one, which would refuse
  // the site a stamp that is still its own. A salt that cannot be replaced leaves every stamp owed and the mark in place, and the site is refused until its hosts have heard it, and the next start tries again.
  if (loaded?.clearMarked !== undefined) {
    for (const host of new Set([...everyHost(), ...loaded.clearMarked])) oweClear(host)
    let replaced = false
    try {
      if (replaceSalt !== undefined) {
        replaceSalt()
        replaced = true
      }
    } catch {
      // Counts only, never a host.
      log?.(`[forget] the salt could not be replaced at the start that finishes a clear: ${String(handedTo.size)} hosts hold stamps that are still named, and the mark stays`)
    }
    if (replaced) {
      handedTo.clear()
      write()
    } else {
      unwritten = true
      retire(everyStamp())
    }
  }

  return {
    handed (principal, space, keeping = false, route) {
      const host = hostIdOf(principal, route)
      const spacesOf = handedTo.get(host) ?? { reads: new Set<string>(), keeps: new Set<string>() }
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
      handedTo.delete(host)
      handedTo.set(host, spacesOf)
      while (handedTo.size > MAX_LEDGER_PRINCIPALS) handedTo.delete(handedTo.keys().next().value as string)
      if (!known || (keeping && !wasKept)) note(host, space, keeping)
    },
    attach (principal, send, route) {
      const host = hostIdOf(principal, route)
      // An instance is recorded the first time it runs, so a retirement made while it sleeps, in this run or a later one, is owed to it.
      let told = false
      if (route !== undefined && !hostsOf(principal).includes(host)) {
        const known = instances.get(principal) ?? new Set<string>()
        known.add(host)
        while (known.size > MAX_INSTANCES) known.delete(known.values().next().value as string)
        instances.delete(principal)
        instances.set(principal, known)
        while (instances.size > MAX_LEDGER_PRINCIPALS) instances.delete(instances.keys().next().value as Principal)
        told = true
      }
      const senders = live.get(host) ?? new Set<ForgetSend>()
      senders.add(send)
      live.set(host, senders)
      const missed = owed.get(host)
      if (missed !== undefined && missed.size > 0 && tell(host, [send], [...missed])) told = true
      // The clear after the stamps it follows: what a host dropped for each stamp it held is dropped again for every other, before any call it answers.
      if (owedAll.has(host) && tell(host, [send], [], true)) told = true
      if (told) write()
      return () => {
        const current = live.get(host)
        current?.delete(send)
        if (current?.size === 0) live.delete(host)
      }
    },
    retired (spaces) {
      return retire(spaces)
    },
    markClear,
    saltReplaced () {
      replacedStamps = new Set([...(replacedStamps ?? []), ...everyStamp()])
    },
    retiredAll () {
      // Every host of whoever was handed a stamp, whose host runs or who is still owed one, is owed the clear; it is written down with the stamps `retire` owes, before anything is sent.
      // A clear that was never announced is the one clear this ends; the mark is written again, in case the one written when it began could not be.
      if (clears === 0) clears = 1
      writeMark()
      clears -= 1
      unwritten = true
      for (const host of everyHost()) oweClear(host)
      const stamps = clearRetires()
      if (clears === 0) replacedStamps = undefined
      retire(stamps)
      for (const host of [...owedAll]) tell(host, live.get(host) ?? [], [], true)
      write(true)
    },
    owes (space) {
      for (const spaces of owed.values()) if (spaces.has(space)) return true
      return false
    },
    released (principal) {
      // The hosts it ran, and any on a route that was handed a stamp before it ran for the first time.
      for (const host of new Set([...hostsOf(principal), ...TUNNEL_KINDS.map((route) => hostIdOf(principal, route))])) {
        owed.delete(host)
        owedAll.delete(host)
        clearsOwed.delete(host)
        handedTo.delete(host)
      }
      instances.delete(principal)
      write()
    }
  }
}
