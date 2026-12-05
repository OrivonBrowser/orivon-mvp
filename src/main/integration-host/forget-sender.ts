// The one sender of `OrivonIntegrationHost.onForget`, for every integration: the browser retires the spaces it kept for a site (the person cleared its data or deleted it), and each integration
// that was handed one of them in a call's context (`IntegrationCallContext.partition`) is told, at most 64 at a time and never one it was not handed. A host that runs hears it at once,
// on every route it runs on; one that does not hears what it missed when it next starts. What a host does with the stamps is its own: it is never told which site a stamp was. Which spaces each
// integration was handed, and which it still owes a tell of, are kept in one small file of the profile (when it has one), so a space retired after the browser restarted is still sent to the
// integration that was handed it before. No Electron.
import { existsSync, readFileSync } from 'node:fs'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import type { Principal } from '../../broker/policy/principal.js'
import { MAX_FORGET_PARTITIONS } from '../../integrations/host-protocol.js'

/** The most spaces remembered as handed to one integration: the oldest are let go, so a space handed that long ago is not told of, and what it kept is for its own store to age out. */
export const MAX_HANDED = 4096
/** The most spaces held for one integration whose host is not running. */
export const MAX_OWED = 4096

/** Sends one message of at most `MAX_FORGET_PARTITIONS` stamps to a live host; false when it could not be sent. */
export type ForgetSend = (spaces: readonly string[]) => boolean

export interface ForgetSender {
  /** `space` was handed to `principal` in a call's context. */
  readonly handed: (principal: Principal, space: string) => void
  /** A host of `principal` is live: it is sent what it missed, then every retirement. Returns the call that ends it, for the host that exits. */
  readonly attach: (principal: Principal, send: ForgetSend) => () => void
  /** The browser retired `spaces`: every integration that was handed one hears of those it was handed. */
  readonly retired: (spaces: readonly string[]) => void
}

export interface ForgetSenderOptions {
  /** The file the handed and owed spaces are kept in; without it they last for the run. */
  readonly path?: string
}

const FILE_VERSION = 1
/** The most integrations the file holds spaces for. */
const MAX_PRINCIPALS = 256
/** A space as the browser stamps it (`verifierCodePartition`): the base64url of a SHA-256. Anything else in the file is not one, and is left out. */
const STAMP = /^[A-Za-z0-9_-]{43}$/

function spacesOf (value: unknown, bound: number): Map<Principal, Set<string>> {
  const spaces = new Map<Principal, Set<string>>()
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return spaces
  for (const [principal, list] of Object.entries(value)) {
    if (spaces.size >= MAX_PRINCIPALS || principal.length === 0 || principal.length > 512 || !Array.isArray(list)) continue
    const held = new Set<string>()
    for (const space of list as unknown[]) if (typeof space === 'string' && STAMP.test(space)) held.add(space)
    while (held.size > bound) held.delete(held.values().next().value as string)
    if (held.size > 0) spaces.set(principal as Principal, held)
  }
  return spaces
}

/** What the file holds, or nothing for a file that is missing, unreadable or not what this writes. */
function loaded (path: string | undefined): { readonly handed: Map<Principal, Set<string>>, readonly owed: Map<Principal, Set<string>> } {
  try {
    if (path === undefined || !existsSync(path)) return { handed: new Map(), owed: new Map() }
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as { version?: unknown, handed?: unknown, owed?: unknown } | null
    if (parsed === null || typeof parsed !== 'object' || parsed.version !== FILE_VERSION) return { handed: new Map(), owed: new Map() }
    return { handed: spacesOf(parsed.handed, MAX_HANDED), owed: spacesOf(parsed.owed, MAX_OWED) }
  } catch {
    return { handed: new Map(), owed: new Map() }
  }
}

export function createForgetSender (options: ForgetSenderOptions = {}): ForgetSender {
  const { path } = options
  const start = loaded(path)
  const handedTo = start.handed
  const owed = start.owed
  const live = new Map<Principal, Set<ForgetSend>>()

  const listed = (spaces: Map<Principal, Set<string>>): Record<string, string[]> => Object.fromEntries([...spaces].map(([principal, held]) => [principal, [...held]]))
  /** Writes what is held; a disk that refuses leaves the run's own memory as it was, and the next change tries again. */
  function save (): void {
    if (path === undefined) return
    try {
      writeFileAtomic(path, JSON.stringify({ version: FILE_VERSION, handed: listed(handedTo), owed: listed(owed) }))
    } catch { /* the spaces are held in memory still */ }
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

  return {
    handed (principal, space) {
      const held = handedTo.get(principal) ?? new Set<string>()
      const known = held.delete(space)
      held.add(space)
      let evicted = false
      while (held.size > MAX_HANDED) { held.delete(held.values().next().value as string); evicted = true }
      handedTo.set(principal, held)
      // A call of a space the integration already holds changes nothing to keep.
      if (!known || evicted) save()
    },
    attach (principal, send) {
      const senders = live.get(principal) ?? new Set<ForgetSend>()
      senders.add(send)
      live.set(principal, senders)
      const missed = owed.get(principal)
      if (missed !== undefined && missed.size > 0 && deliver(send, [...missed])) { owed.delete(principal); save() }
      return () => {
        const current = live.get(principal)
        current?.delete(send)
        if (current?.size === 0) live.delete(principal)
      }
    },
    retired (spaces) {
      let changed = false
      for (const [principal, held] of handedTo) {
        const told = spaces.filter((space) => held.delete(space))
        if (told.length === 0) continue
        changed = true
        if (held.size === 0) handedTo.delete(principal)
        const senders = live.get(principal)
        if (senders === undefined || senders.size === 0) { owe(principal, told); continue }
        // Every instance of the host (the own one and each route's) heard of the spaces it may have been handed; one that cannot be reached is told at its next start.
        let heard = false
        for (const send of senders) heard = deliver(send, told) || heard
        if (!heard) owe(principal, told)
      }
      if (changed) save()
    }
  }
}
