// The one sender of `OrivonIntegrationHost.onForget`, for every integration: the browser retires the spaces it kept for a site (the person cleared its data or deleted it), and each integration
// that was handed one of them in a call's context (`IntegrationCallContext.partition`) is told, at most 64 at a time and never one it was not handed. A host that runs hears it at once,
// on every route it runs on; one that does not hears what it missed when it next starts. What a host does with the stamps is its own: it is never told which site a stamp was. No Electron.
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

export function createForgetSender (): ForgetSender {
  const handedTo = new Map<Principal, Set<string>>()
  const owed = new Map<Principal, Set<string>>()
  const live = new Map<Principal, Set<ForgetSend>>()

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
      held.delete(space)
      held.add(space)
      while (held.size > MAX_HANDED) held.delete(held.values().next().value as string)
      handedTo.set(principal, held)
    },
    attach (principal, send) {
      const senders = live.get(principal) ?? new Set<ForgetSend>()
      senders.add(send)
      live.set(principal, senders)
      const missed = owed.get(principal)
      if (missed !== undefined && missed.size > 0 && deliver(send, [...missed])) owed.delete(principal)
      return () => {
        const current = live.get(principal)
        current?.delete(send)
        if (current?.size === 0) live.delete(principal)
      }
    },
    retired (spaces) {
      for (const [principal, held] of handedTo) {
        const told = spaces.filter((space) => held.delete(space))
        if (told.length === 0) continue
        if (held.size === 0) handedTo.delete(principal)
        const senders = live.get(principal)
        if (senders === undefined || senders.size === 0) { owe(principal, told); continue }
        // Every instance of the host (the own one and each route's) heard of the spaces it may have been handed; one that cannot be reached is told at its next start.
        let heard = false
        for (const send of senders) heard = deliver(send, told) || heard
        if (!heard) owe(principal, told)
      }
    }
  }
}
