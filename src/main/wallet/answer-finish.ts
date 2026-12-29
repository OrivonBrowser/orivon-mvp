// What the wallet makes of an Account's answer to one request, while the sheet is still open. A request an installed Crypto made is judged by that Crypto's `finish`, which reads the coin's
// bytes: what it says of the Account is its word, so nobody is struck for it. A request of a coin a site defines itself was made by no Crypto and can only be a digest, so the wallet
// checks the signature itself, with the key it read for the path, and an answer that fails is the Account's strike. A payload type that is no digest is refused and blames no party.
import { providerNameShown } from '../../trust/provider-name.js'
import { noteProblem } from '../diagnostics/problem-hook.js'
import type { SignRequest } from '../../wallet/account.js'
import type { AnsweredKey, CryptoOperation, PlainValue } from '../../wallet/crypto.js'
import { digestSignatureHolds, DIGEST_PAYLOAD_TYPES } from '../../wallet/digest-check.js'
import type { SignedAs } from '../../standards/call-context.js'
import type { CryptoClient, Finished } from './crypto-client.js'
import type { Session } from './wallet-session.js'

/**
 * What an answer became: the result the page is given, or which party was wrong. `account`: the wallet judged the answer and it fails, with `reason` a fixed word a report carries.
 * `crypto`: the Crypto refused the answer. `unchecked`: the wallet has no check for the payload type. Only `account` is a strike.
 * `said`: a Crypto says the answer is not the Account's, on its word alone, so either of the two may be the one at fault: the person is told who says so and nobody is counted.
 */
export type Judged =
  | { readonly ok: true, readonly value: PlainValue }
  | { readonly ok: false, readonly fault: 'account', readonly reason: string }
  | { readonly ok: false, readonly fault: 'crypto', readonly by: CryptoClient['by'] }
  | { readonly ok: false, readonly fault: 'unchecked' }
  | { readonly ok: false, readonly fault: 'said', readonly by: CryptoClient['by'], readonly of: AnswerOf }

/** What an Account was asked for: a signature, or a private message sealed or opened. */
export type AnswerOf = 'signature' | 'message'

/** Judges the signature an Account answered. It never throws. */
export type Finish = (signature: Uint8Array) => Promise<Judged>

/** What a Crypto's `finish` makes of an answer: its `bad-signature` is that Crypto's word about the Account; any other refusal, and silence, are nobody's. */
export function judgedBy (crypto: Pick<CryptoClient, 'by'>, done: Finished, of: AnswerOf): Judged {
  if (done.ok) return { ok: true, value: done.result }
  return done.reason === 'bad-signature' ? { ok: false, fault: 'said', by: crypto.by, of } : { ok: false, fault: 'crypto', by: crypto.by }
}

/**
 * The judging of a request an installed Crypto made: the Crypto's `finish` alone, handed the Account's bytes and the keys its `prepare` asked for. `signed` is told how the Crypto named the
 * transaction of an answer it took.
 */
export function finishingBy (crypto: Pick<CryptoClient, 'finish' | 'by'>, operation: CryptoOperation, carry: string | undefined, keys: readonly AnsweredKey[], of: AnswerOf, signed?: (as: SignedAs) => void): Finish {
  return async (signature) => {
    const done = await crypto.finish(operation, carry, signature, keys)
    if (done.ok && done.sent !== undefined) signed?.(done.sent)
    return judgedBy(crypto, done, of)
  }
}

/** For a request no Crypto of the wallet made (a coin a site defines): the answer itself, when it is the signature of the request's digest by the key read for its path. */
export function finishingAsGiven (request: Pick<SignRequest, 'scheme' | 'payloadType' | 'payload'>, key: Pick<Session, 'publicKey'>): Finish {
  return async (signature) => {
    if (!DIGEST_PAYLOAD_TYPES.includes(request.payloadType)) return { ok: false, fault: 'unchecked' }
    return await digestSignatureHolds(request, key.publicKey, signature) ? { ok: true, value: signature } : { ok: false, fault: 'account', reason: 'signature' }
  }
}

/** The sentence for an answer a Crypto did not take, or did not answer about: the Account is not said to have failed. */
export const notTakenWords = (by: CryptoClient['by']): string => `${providerNameShown(by.name, [])} did not take the answer of your account, so nothing was signed.`

const SAID_LINE = 'wallet: a Crypto says an Account\'s answer is not of its key, so nothing was signed; which of the two is wrong is not known and neither was counted against'

/**
 * Logs and notes that a Crypto says an answer is not the Account's, and answers the sentence the person reads. The browser cannot tell whether the Crypto or the Account is the one at
 * fault, so the sentence says whose word it is and the note names both.
 */
export function tellSaid ({ by, of }: Extract<Judged, { readonly fault: 'said' }>, accountEntryId: string, say: (line: string) => void): string {
  say(SAID_LINE)
  noteProblem({ area: 'wallet', summary: 'The coin support you use says the answer of your account does not match its key, so nothing was signed. Either of the two may be wrong.', code: 'crypto-says-bad-signature', detail: `the Crypto ${by.id} says so of the Account ${accountEntryId}` })
  const name = providerNameShown(by.name, [])
  return of === 'message' ? `${name} says what your account answered is not the message it was asked for.` : `${name} says the signature does not match the key of your account.`
}
