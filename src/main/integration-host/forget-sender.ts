// The one sender of `OrivonIntegrationHost.onForget`, for every integration: the browser retires the spaces it kept for a site (the person cleared its data or deleted it), and each integration
// that was handed one of them in a call's context (`IntegrationCallContext.partition`) is told, at most 64 at a time and never one it was not handed. A retirement is owed to the integration
// from the moment it is made, and stops being owed only when each host that runs says its page's handler received it (the send returns true or settles true): a host that is starting, that
// was asleep, that exits first or whose page registers no handler hears it at its next start. What a host does with the stamps is its own: it is never told which site a stamp was. When a
// ledger is given, what was handed and what is owed is kept between runs, so a space handed in an earlier run is told of when it is retired later and Clearing cached data reaches every
// space ever handed. No Electron.
import type { Principal } from '../../broker/policy/principal.js'
import { MAX_FORGET_PARTITIONS } from '../../integrations/host-protocol.js'
import type { TunnelKind } from '../route/route-state.js'
import { hostIdOf } from './host-pool.js'

/**
 * The most spaces remembered as handed to one integration for a call that only read: the oldest are let go, so a space handed that long ago is not told of, and what it left is a cache for
 * the integration's own store to age out. A space the integration may hold data under (`MAX_KEPT`) is never let go of for one of these.
 */
export const MAX_HANDED = 4096
/** The most spaces remembered as handed to one integration for a call that may leave data under it (a write through a module that reaches a store of files, a page load): the oldest is let go of past it. */
export const MAX_KEPT = 4096
/** The most spaces held for one host that has not heard them: past it the host is owed the one clear instead, which retires every stamp, so none is dropped unsaid. */
export const MAX_OWED = 4096

/** The most integrations whose handed spaces are kept: the one handed to least recently is let go of past it. */
export const MAX_LEDGER_PRINCIPALS = 1024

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
 * What a ledger holds: for each integration, the stamps it was handed and which of them it may hold data under; the hosts of each that may run (its own, and an instance on a tunnel's route has its
 * own page and storage, so what it was told is its own); and for each host the stamps it still has to be told are retired.
 */
export interface LedgerState {
  readonly handed: Readonly<Record<string, readonly string[]>>
  /** The stamps of `handed` the integration may hold data under; none when the ledger has no such stamp. */
  readonly kept?: Readonly<Record<string, readonly string[]>>
  /** The stamps each host still has to be told, by `hostIdOf`: an integration's own host by its principal. */
  readonly owed: Readonly<Record<string, readonly string[]>>
  /** The hosts that still have to be told every stamp is retired (the person cleared cached data), by `hostIdOf`; none when the ledger has no such record. */
  readonly owedAll?: readonly string[]
  /** The instances on a tunnel's route each integration has had, by `hostIdOf`, besides its own host; none when the ledger has no such record. */
  readonly instances?: Readonly<Record<string, readonly string[]>>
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
  /**
   * A host of `principal` is live, the one of its own or its instance on `route`: it is sent what that host missed, then every retirement. What is owed is owed to each host, so an instance asleep
   * while another heard is told at its own next start. Returns the call that ends it, for the host that exits.
   */
  readonly attach: (principal: Principal, send: ForgetSend, route?: TunnelKind) => () => void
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
  /**
   * `principal` was removed with everything it held: nothing is owed to any of its hosts (its own and each instance on a route) and it is remembered as handed no space, so an integration installed
   * again under the same principal starts with nothing to be told and hears only what is retired after it. The other integrations keep what they are owed.
   */
  readonly released: (principal: Principal) => void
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

function owedFrom (records: Readonly<Record<string, readonly string[]>>): Map<string, Set<string>> {
  const into = new Map<string, Set<string>>()
  for (const [host, spaces] of Object.entries(records)) into.set(host, new Set(spaces))
  return into
}

function dropOldest (spaces: Set<string>, max: number): void {
  while (spaces.size > max) spaces.delete(spaces.values().next().value as string)
}

export function createForgetSender (ledger?: ForgetLedger): ForgetSender {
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
  while (handedTo.size > MAX_LEDGER_PRINCIPALS) handedTo.delete(handedTo.keys().next().value as Principal)
  /** The live hosts, by `hostIdOf`. */
  const live = new Map<string, Set<ForgetSend>>()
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
    for (const [host, spaces] of owed) owing[host] = [...spaces]
    const hosts: Record<string, string[]> = {}
    for (const [principal, ids] of instances) hosts[principal] = [...ids]
    try {
      ledger.save({ handed, ...(Object.keys(kept).length === 0 ? {} : { kept }), owed: owing, ...(owedAll.size === 0 ? {} : { owedAll: [...owedAll] }), ...(instances.size === 0 ? {} : { instances: hosts }) })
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

  function retire (spaces: readonly string[]): void {
    for (const [principal, spacesOf] of [...handedTo]) {
      const told = spaces.filter((space) => spacesOf.reads.delete(space) || spacesOf.keeps.delete(space))
      if (told.length === 0) continue
      if (spacesOf.reads.size === 0 && spacesOf.keeps.size === 0) handedTo.delete(principal)
      // Owed first, and written down with the rest: a host that has not handled it yet when the browser quits, or at all, is told at its next start. Each host of the integration is owed it, the instances on a
      // tunnel's route as well as its own, since each has a page and storage of its own and hears at its own start.
      for (const host of hostsOf(principal)) {
        owe(host, told)
        // Everything the host is still owed, not only these: what an earlier send did not settle (the page rejected it, answered after the host left) is sent again whenever the host is told.
        const owing = owed.get(host)
        if (owing !== undefined) tell(host, live.get(host) ?? [], [...owing])
        if (owedAll.has(host)) tell(host, live.get(host) ?? [], [], true)
      }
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
      retire(spaces)
    },
    retiredAll () {
      // Every host of whoever was handed a stamp, whose host runs or who is still owed one, is owed the clear; it is written down with the stamps `retire` owes, before anything is sent.
      for (const host of [...[...handedTo.keys()].flatMap(hostsOf), ...live.keys(), ...owed.keys()]) oweClear(host)
      retire([...new Set([...handedTo.values()].flatMap((spaces) => [...spaces.reads, ...spaces.keeps]))])
      for (const host of [...owedAll]) tell(host, live.get(host) ?? [], [], true)
      write()
    },
    owes (space) {
      for (const spaces of owed.values()) if (spaces.has(space)) return true
      return false
    },
    released (principal) {
      for (const host of hostsOf(principal)) {
        owed.delete(host)
        owedAll.delete(host)
      }
      handedTo.delete(principal)
      instances.delete(principal)
      write()
    }
  }
}
