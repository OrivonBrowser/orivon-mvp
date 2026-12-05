// The one sender of `OrivonIntegrationHost.onForget`, for every integration: the browser retires the spaces it kept for a site (the person cleared its data or deleted it), and each integration
// that was handed one of them in a call's context (`IntegrationCallContext.partition`) is told, at most 64 at a time and never one it was not handed. A host that runs hears it at once,
// on every route it runs on; one that does not hears what it missed when it next starts. What a host does with the stamps is its own: it is never told which site a stamp was. When a ledger is given, what was
// handed and what is owed is kept between runs, so a space handed in an earlier run is told of when it is retired later and Clearing cached data reaches every space ever handed. No Electron.
import type { Principal } from '../../broker/policy/principal.js'
import { MAX_FORGET_PARTITIONS } from '../../integrations/host-protocol.js'

/** The most spaces remembered as handed to one integration: the oldest are let go, so a space handed that long ago is not told of, and what it kept is for its own store to age out. */
export const MAX_HANDED = 4096
/** The most spaces held for one integration whose host is not running. */
export const MAX_OWED = 4096

/** The most integrations whose handed spaces are kept between runs: the one handed to least recently is let go of past it. */
export const MAX_LEDGER_PRINCIPALS = 1024
/** How long a newly handed space waits to be written down: a burst of page loads is one write. */
const LEDGER_DELAY_MS = 1000

/** Sends one message of at most `MAX_FORGET_PARTITIONS` stamps to a live host; false when it could not be sent. */
export type ForgetSend = (spaces: readonly string[]) => boolean

/** What a ledger holds: for each integration, the stamps it was handed and the ones it still has to be told are retired. */
export interface LedgerState {
  readonly handed: Readonly<Record<string, readonly string[]>>
  readonly owed: Readonly<Record<string, readonly string[]>>
}

/** Where a sender writes down what it would otherwise lose when the browser quits. `load` never throws; `save` may, and a failure of it is never the caller's. */
export interface ForgetLedger {
  readonly load: () => LedgerState
  readonly save: (state: LedgerState) => void
}

export interface ForgetSender {
  /** `space` was handed to `principal` in a call's context. */
  readonly handed: (principal: Principal, space: string) => void
  /** A host of `principal` is live: it is sent what it missed, then every retirement. Returns the call that ends it, for the host that exits. */
  readonly attach: (principal: Principal, send: ForgetSend) => () => void
  /** The browser retired `spaces`: every integration that was handed one hears of those it was handed. */
  readonly retired: (spaces: readonly string[]) => void
  /** The browser cleared what it kept about the sites visited: every space ever handed to any integration is retired. */
  readonly retiredAll: () => void
}

function held (records: Readonly<Record<string, readonly string[]>>): Map<Principal, Set<string>> {
  const into = new Map<Principal, Set<string>>()
  for (const [principal, spaces] of Object.entries(records)) into.set(principal as Principal, new Set(spaces))
  return into
}

export function createForgetSender (ledger?: ForgetLedger): ForgetSender {
  const loaded = ledger?.load()
  const handedTo = held(loaded?.handed ?? {})
  const owed = held(loaded?.owed ?? {})
  const live = new Map<Principal, Set<ForgetSend>>()
  let writing: ReturnType<typeof setTimeout> | undefined

  const record = (from: Map<Principal, Set<string>>): Record<string, string[]> => Object.fromEntries([...from].map(([principal, spaces]) => [principal, [...spaces]]))
  /** Writes what is held down now; a ledger that cannot be written leaves the sender as it was, which still tells every host it has. */
  function write (): void {
    if (ledger === undefined) return
    if (writing !== undefined) { clearTimeout(writing); writing = undefined }
    try {
      ledger.save({ handed: record(handedTo), owed: record(owed) })
    } catch {
      // Told of at this run's retirements all the same.
    }
  }
  function writeLater (): void {
    if (ledger === undefined || writing !== undefined) return
    writing = setTimeout(() => { writing = undefined; write() }, LEDGER_DELAY_MS)
    writing.unref?.()
  }

  function deliver (send: ForgetSend, spaces: readonly string[]): boolean {
    for (let at = 0; at < spaces.length; at += MAX_FORGET_PARTITIONS) if (!send(spaces.slice(at, at + MAX_FORGET_PARTITIONS))) return false
    return true
  }

  function owe (principal: Principal, spaces: readonly string[]): void {
    const held = owed.get(principal) ?? new Set<string>()
    for (const space of spaces) held.add(space)
    while (held.size > MAX_OWED) held.delete(held.values().next().value as string)
    owed.set(principal, held)
  }

  function retire (spaces: readonly string[]): void {
    for (const [principal, handed] of handedTo) {
      const told = spaces.filter((space) => handed.delete(space))
      if (told.length === 0) continue
      if (handed.size === 0) handedTo.delete(principal)
      const senders = live.get(principal)
      if (senders === undefined || senders.size === 0) { owe(principal, told); continue }
      // Every instance of the host (the own one and each route's) heard of the spaces it may have been handed; one that cannot be reached is told at its next start.
      let heard = false
      for (const send of senders) heard = deliver(send, told) || heard
      if (!heard) owe(principal, told)
    }
    write()
  }

  return {
    handed (principal, space) {
      const held = handedTo.get(principal) ?? new Set<string>()
      const known = held.has(space)
      held.delete(space)
      held.add(space)
      while (held.size > MAX_HANDED) held.delete(held.values().next().value as string)
      handedTo.delete(principal)
      handedTo.set(principal, held)
      while (handedTo.size > MAX_LEDGER_PRINCIPALS) handedTo.delete(handedTo.keys().next().value as Principal)
      if (!known) writeLater()
    },
    attach (principal, send) {
      const senders = live.get(principal) ?? new Set<ForgetSend>()
      senders.add(send)
      live.set(principal, senders)
      const missed = owed.get(principal)
      if (missed !== undefined && missed.size > 0 && deliver(send, [...missed])) { owed.delete(principal); write() }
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
      retire([...new Set([...handedTo.values()].flatMap((spaces) => [...spaces]))])
    }
  }
}
