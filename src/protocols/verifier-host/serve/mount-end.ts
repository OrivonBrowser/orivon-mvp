// How a mount that did not finish ended: what ends one whose time ran out, and what a failed one was doing.

import { ResolutionError, SourceOffered } from '../../resolution/records.js'
import { shownHost } from './shown-host.js'

/** After the deadline aborts a mount, how long the mount has to say why it stopped before the deadline answers for it. */
export const ABORT_GRACE_MS = 200

const failedContent = new WeakSet<object>()
const timedOut = new WeakSet<object>()

/** `error` ended a mount that had proved its name and was loading content; `expired` when its time ran out. */
export function noteFailedContent (error: unknown, expired: boolean): void {
  if (typeof error !== 'object' || error === null) return
  failedContent.add(error)
  if (expired) timedOut.add(error)
}

/** Whether a mount that threw `error` had proved the name and was loading its content. */
export function failedLoadingContent (error: unknown): boolean {
  return typeof error === 'object' && error !== null && failedContent.has(error)
}

/** Whether a mount that threw `error` ran out of time while it was loading content. */
export function timedOutLoadingContent (error: unknown): boolean {
  return typeof error === 'object' && error !== null && timedOut.has(error)
}

/**
 * What a mount of `host` is raced against: `expire`, called when its time ran out, stops it with `stop` and rejects `out`
 * after `ABORT_GRACE_MS`. `doing` says what the mount was doing, and `work` is the mount.
 */
export function expiryOf (host: string, doing: () => string, stop: () => void, work: () => Promise<unknown>): { readonly out: Promise<never>, readonly expire: (afterMs: number) => void } {
  let expire: (afterMs: number) => void = () => {}
  const out = new Promise<never>((_resolve, reject) => {
    expire = (afterMs) => {
      const seconds = String(afterMs / 1000)
      console.error(`[verifier] a name was not verified within ${seconds} s while ${doing()}`)
      stop()
      // A walk that gives the person a way on when its time runs out (an offer of a source) says so in the instant the abort reaches it.
      work().then(() => {}, (error: unknown) => { if (error instanceof SourceOffered) reject(error) })
      setTimeout(() => { reject(new ResolutionError('unavailable', `${shownHost(host)} could not be verified within ${seconds} s`)) }, ABORT_GRACE_MS).unref()
    }
  })
  return { out, expire }
}
