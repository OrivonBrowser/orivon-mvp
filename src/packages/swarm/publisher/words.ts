// The words a call is refused with, and the one error shape it throws. A refusal of what the caller may not ask is `invalid`, the same whatever the
// reason, so a caller learns nothing about folders and feeds that are not its own; a refusal for a reason the person can mend is `unavailable`, in
// words that say what to do; the person's own no to a question the call put is `denied`.

import type { OrivonError } from '../../../contracts/index.js'
import { failedWords } from '../node-protocol/upload-clock.js'
import type { FailedBecause } from '../node-protocol/upload-clock.js'
import type { PostFailure } from './node-api.js'
import { NODE_WORDS } from './own-node/words.js'
import type { NodeKind } from './ports.js'

export const REFUSED = 'the request was refused'
/** What `upload` of SWARM_0_2 and SWARM_0_3 answers (`unavailable`): they take no content id, and the folder is sent as files with SWARM_0_4. */
export const OLD_UPLOAD_WORDS = 'Send the files themselves: use SWARM_0_4 uploadBegin, uploadChunk, upload.'
export const TO_PACKAGE = 'Open the Swarm package'

/**
 * What makes the errors a call ends with. The publisher runs in the browser's main process today and will run in an integration's page, and each makes its errors its own way
 * (a page's are made by the host it runs on, and a page cannot make `denied`), so they are handed in once, by whatever builds the publisher.
 */
export interface ErrorMakers {
  /** The caller asked what it may not: `invalid`, the same whatever the reason. */
  readonly refusal: (reason: string) => Error
  /** A reason the person can mend, in words that say what to do. */
  readonly unavailable: (words: string) => Error
  /** A bound reached, or a count or a key that cannot be kept, in words of one line: the asker is answered `limit` with them, and is never told that the write may have left. Absent, a plain error that carries the code. */
  readonly limit?: (words: string) => Error
  /** A write refused before anything was sent or kept (`orivonIntegration.unsent`): the asker is answered `unavailable` with the words, not `timeout`, and no other provider is handed the call. Absent, as `unavailable`. */
  readonly unsent?: (words: string) => Error
}

/** Before any are handed in: a plain error that carries the code, which `asOrivonError` keeps as it is. */
const coded = (code: string) => (message: string): Error => Object.assign(new Error(message), { code })
let makers: ErrorMakers = { refusal: coded('invalid'), unavailable: coded('unavailable') }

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

/**
 * A refusal the page knows sent nothing, for a bound reached or a count or a key that cannot be kept. The asker is answered `limit` with the words, a definite answer that ends the walk, where
 * `unavailable` of a function that writes is read as a write that may have left (`timeout`), which a site or an agent may retry against a daily bound.
 */
export function bounded (words: string): never {
  throw own('limit', (makers.limit ?? coded('limit'))(words))
}

/**
 * A refusal of a write the page knows sent nothing and kept nothing, for a reason the person can mend, in words that say what to do. The asker is answered `unavailable` with the words, as it is for a read,
 * and the router's walk ends there, so no other provider is handed the call. Anything that may have left is `unavailable` (told `timeout` for a write), and a bound reached is `bounded` above.
 */
export function sentNothing (words: string): never {
  throw own('unavailable', (makers.unsent ?? makers.unavailable)(words))
}

/** Runs a step that refuses before anything is sent: what it ends with as `unavailable` is told as `sentNothing` says. */
export async function beforeSending<T> (step: () => Promise<T>): Promise<T> {
  try {
    return await step()
  } catch (error) {
    if (codeOf(error) === 'unavailable') return sentNothing((error as Error).message)
    throw error
  }
}

const UNKNOWN_FAILURE = 'Orivon could not do that just now. Try again in a moment.'

/** The error a call ends with: one already built here or by the broker stays, anything else (a host that rejected) is `unavailable`. */
export function asOrivonError (error: unknown): OrivonError {
  if (error instanceof Error && codeOf(error) !== undefined) return error as unknown as OrivonError
  return own('unavailable', makers.unavailable(UNKNOWN_FAILURE)) as unknown as OrivonError
}

/** What a failed feed post means to the person, in words that say what to do. */
export function feedFailedWords (because: PostFailure, node: NodeKind = 'builtin'): string {
  if (node === 'own' || because === 'token-unread') return ownFailedWords(because, 'update')
  switch (because) {
    case 'refused': return `The node refused the update. ${TO_PACKAGE} to see its storage.`
    case 'too-big': return 'The node could not take the update.'
    case 'no-peer': return 'No peer took the update in time. Nothing was lost: try again in a while.'
    case 'ceiling': return 'The update did not finish in time: try again, it resumes where the feed ends.'
    case 'unreachable': return "Orivon's Swarm node did not answer. Check the Swarm package, then try again."
    case 'unauthorized': return 'The node refused the update.'
    case 'unverified': return 'The node answered, but not as it was asked to, so Orivon did not accept it.'
  }
}

/** What a failed upload means to the person, for the node it went to. */
export function uploadFailedWords (because: FailedBecause, node: NodeKind = 'builtin'): string {
  return node === 'own' || because === 'token-unread' ? ownFailedWords(because, 'upload') : failedWords(because)
}

/** The failure of a request to the node the person named: every sentence names that node, never the browser's own, and says what to do about it. */
function ownFailedWords (because: FailedBecause, what: 'upload' | 'update'): string {
  switch (because) {
    case 'refused': return `Your Swarm node refused the ${what}: check its batch on your node.`
    case 'too-big': return what === 'upload' ? 'Your Swarm node cannot list this many files side by side in its index, so nothing was uploaded. Put the files in folders and try again.' : 'Your Swarm node could not take the update.'
    case 'no-peer': return `No peer took the ${what} in time and it may not stay: try again in a while.`
    case 'ceiling': return what === 'upload' ? 'The upload did not finish in time and may not stay: try a smaller folder.' : 'The update did not finish in time and may not stay: try again in a while.'
    case 'unreachable': return NODE_WORDS.unreachable
    case 'unauthorized': return NODE_WORDS.token
    case 'unverified': return NODE_WORDS.notAgain
    case 'token-unread': return NODE_WORDS.tokenRead
  }
}

/** The feeds one site has are at the most Orivon lets it have, so no new one was made. */
export const feedsFullWords = (most: number): string => `Use a feed this site has: it holds the most it may, ${String(most)}.`

/** A site has written to its feeds as often as Orivon lets it spend one batch of storage in a day. */
export const writesOverWords = (most: number): string => `Try again later: this site wrote ${String(most)} times to its feeds in a day, its most.`

export const COUNT_UNREADABLE = 'Try again later: Orivon cannot read this site\'s count of feed writes.'
export const COUNT_NOT_KEPT = 'Try again later: Orivon could not keep this site\'s count of feed writes.'

// What a refusal of a feed call that sent nothing says: the action first, in one line of at most 80 characters, which is all the asker is told.
export const NOT_READABLE = 'Leave this feed as it is: its key was written by another Orivon version.'
export const NOT_KEPT = 'Try again later: Orivon could not keep a key for this feed here.'
export const NOT_NOTED = 'Try again later: Orivon could not note this feed\'s progress here.'
export const NO_END = 'Try again in a moment: the network did not say where this feed ends.'
/** A read of the feed's key or of the site's count of writes that the browser or the store did not answer (too much asked at once, a timeout, a failed read), whether it came before a write or after one: nothing is known to be wrong with the record, and the same call answers once the read does. */
export const READ_REFUSED = 'Try again in a moment: Orivon could not read what it keeps for this site.'
