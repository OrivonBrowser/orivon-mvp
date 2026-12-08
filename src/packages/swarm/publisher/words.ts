// The words a call is refused with, and the one error shape it throws. A refusal of what the caller may not ask is `invalid`, the same whatever the
// reason, so a caller learns nothing about folders and feeds that are not its own; a refusal for a reason the person can mend is `unavailable`, in
// words that say what to do; the person's own no to a question the call put is `denied`.

import type { OrivonError } from '../../../contracts/index.js'
import { failedWords } from '../../../protocols/swarm-node/upload-clock.js'
import type { FailedBecause } from '../../../protocols/swarm-node/upload-clock.js'
import type { PostFailure } from './node-api.js'
import { NODE_WORDS } from './own-node/words.js'
import type { NodeKind } from './ports.js'

export const REFUSED = 'the request was refused'
export const TO_PACKAGE = 'Open the Swarm package in Integrations'

/**
 * What makes the errors a call ends with. The publisher runs in the browser's main process today and will run in an integration's page, and each makes its errors its own way
 * (a page's are made by the host it runs on, and a page cannot make `denied`), so they are handed in once, by whatever builds the publisher.
 */
export interface ErrorMakers {
  /** The caller asked what it may not: `invalid`, the same whatever the reason. */
  readonly refusal: (reason: string) => Error
  /** A reason the person can mend, in words that say what to do. */
  readonly unavailable: (words: string) => Error
  /** The person's own no to a question the call put. Absent where the errors cannot say it: it is then a refusal in the same words. */
  readonly denied?: (words: string) => Error
}

/** Before any are handed in: a plain error that carries the code, which `asOrivonError` keeps as it is. */
const coded = (code: string) => (message: string): Error => Object.assign(new Error(message), { code })
let makers: ErrorMakers = { refusal: coded('invalid'), unavailable: coded('unavailable'), denied: coded('denied') }

/** Hands in what makes the errors of every call after it. */
export function useErrorMakers (next: ErrorMakers): void {
  makers = next
}

/** The errors made here, whatever way their maker marks them, so a call keeps them as they are when it ends. */
const made = new WeakMap<object, string>()
const own = (code: string, error: Error): Error => {
  made.set(error, code)
  return error
}

/** The code a call's error carries: the one its maker was asked for, else the error's own. */
export function codeOf (error: unknown): string | undefined {
  if (typeof error === 'object' && error !== null && made.has(error)) return made.get(error)
  const code = (error as { code?: unknown } | null)?.code
  return typeof code === 'string' ? code : undefined
}

export function refused (): never {
  throw own('invalid', makers.refusal(REFUSED))
}

export function unavailable (words: string): never {
  throw own('unavailable', makers.unavailable(words))
}

/** The person said no to a question the call put to them. It is `denied` and not `unavailable`, which a caller reads as "try again later". */
export function declined (words: string): never {
  throw makers.denied === undefined ? own('invalid', makers.refusal(words)) : own('denied', makers.denied(words))
}

const UNKNOWN_FAILURE = 'Orivon could not do that just now. Try again in a moment.'

/** The error a call ends with: one already built here or by the broker stays, anything else (a host that rejected) is `unavailable`. */
export function asOrivonError (error: unknown): OrivonError {
  if (error instanceof Error && codeOf(error) !== undefined) return error as unknown as OrivonError
  return own('unavailable', makers.unavailable(UNKNOWN_FAILURE)) as unknown as OrivonError
}

/** What a failed feed post means to the person, in words that say what to do. */
export function feedFailedWords (because: PostFailure, node: NodeKind = 'builtin'): string {
  if (node === 'own') return ownFailedWords(because, 'update')
  switch (because) {
    case 'refused': return `The node refused the update: the storage cannot take it. ${TO_PACKAGE} to see the batch.`
    case 'too-big': return 'The node could not take the update.'
    case 'no-peer': return 'No peer took the update in time. Nothing was lost: try again in a while.'
    case 'ceiling': return 'The update did not finish in the time a call is given. Try again in a while; it carries on from where the feed ends.'
    case 'unreachable': return `Orivon's Swarm node did not answer. Check the Swarm package in Integrations, then try again.`
    case 'unauthorized': return 'The node refused the update.'
    case 'unverified': return 'The node answered, but not as it was asked to, so Orivon did not accept it.'
  }
}

/** What a failed upload means to the person, for the node it went to. */
export function uploadFailedWords (because: FailedBecause, node: NodeKind = 'builtin'): string {
  return node === 'own' ? ownFailedWords(because, 'upload') : failedWords(because)
}

/** The failure of a request to the node the person named: every sentence names that node, never the browser's own, and says what to do about it. */
function ownFailedWords (because: FailedBecause, what: 'upload' | 'update'): string {
  switch (because) {
    case 'refused': return `Your Swarm node refused the ${what}: its storage cannot take it. Check the batch on your node.`
    case 'too-big': return what === 'upload' ? 'Your Swarm node cannot list this many files side by side in its index, so nothing was uploaded. Put the files in folders and try again.' : 'Your Swarm node could not take the update.'
    case 'no-peer': return `No peer took the ${what} from your Swarm node in time. Nothing of it is promised to stay. Try again in a while.`
    case 'ceiling': return `The ${what} did not finish in the time Orivon waits for a node. Nothing of it is promised to stay. Try again in a while${what === 'upload' ? ', or with a smaller folder' : ''}.`
    case 'unreachable': return NODE_WORDS.unreachable
    case 'unauthorized': return NODE_WORDS.token
    case 'unverified': return NODE_WORDS.notAgain
  }
}

/** The feeds one site has are at the most Orivon lets it have, so no new one was made. */
export const feedsFullWords = (most: number): string => `This site already has ${String(most)} Swarm feeds, the most Orivon lets one site have, so no new one was made.`

/** A site has written to its feeds as often as Orivon lets it spend one batch of storage in a day. */
export const writesOverWords = (most: number): string => `This site has already written ${String(most)} times to its Swarm feeds in the last day, the most Orivon lets it spend on one batch of storage, so nothing was sent. Try again later.`

export const COUNT_UNREADABLE = 'Orivon cannot read what it kept of how often this site has written to its Swarm feeds, so nothing was sent.'
export const COUNT_NOT_KEPT = 'Orivon could not keep the count of this site\'s writes to its Swarm feeds on this computer, so nothing was sent.'
export const TARGET_DECLINED = 'The person chose not to point this feed at a reference that was not uploaded from this computer, so nothing was sent.'
