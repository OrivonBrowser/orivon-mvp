// What the wallet makes of an Account's answer to one request, while the sheet is still open: its own check of the payload type
// (`../../wallet/answer-check.ts`), then the Crypto's finish. Three parties can be wrong, and only one of them is struck: the Account, when
// its answer was judged and fails the wallet's check. The request is wrong when the wallet cannot judge it (a PSBT it cannot read, an input
// with no amount), and the Crypto when it refuses an answer that passed; neither strikes anyone. The Crypto is handed what the check made of
// the answer (a Bitcoin transaction rebuilt from the request, never the Account's bytes) with the keys it was asked for, whoever the Crypto is,
// and its own `bad-signature` for an answer that passed is its refusal, never a strike on the Account the wallet's own check just cleared. A payload
// type with no check is refused before any Crypto sees the answer, and blames no party.
import { providerNameShown } from '../../trust/provider-name.js'
import { noteProblem } from '../diagnostics/problem-hook.js'
import type { SignRequest } from '../../wallet/account.js'
import { answeredKeysOf, answerCheckOf, answerKeysOf } from '../../wallet/answer-check.js'
import type { AnswerKey } from '../../wallet/answer-check.js'
import type { AnsweredKey, CryptoOperation, CryptoProvider, PlainValue, PreparedOperation } from '../../wallet/crypto.js'
import type { SignedAs } from '../../standards/call-context.js'
import type { CryptoClient, Finished } from './crypto-client.js'
import type { Session } from './wallet-session.js'

/**
 * What an answer became: the result the page is given, or which party was wrong. `account`: the answer was judged and fails. `request`: the wallet could not judge the request, so
 * nothing is known of the answer. `crypto`: the Crypto refused an answer that passed. `unchecked`: the wallet has no check for the payload type. Only `account` is a strike.
 * `said`: a Crypto says the answer is not the Account's, on its word alone, so either of the two may be the one at fault: the person is told who says so and nobody is counted.
 * The `reason` of the first two is a fixed word of the check that refused, which a report carries.
 */
export type Judged =
  | { readonly ok: true, readonly value: PlainValue }
  | { readonly ok: false, readonly fault: 'account' | 'request', readonly reason: string }
  | { readonly ok: false, readonly fault: 'crypto' }
  | { readonly ok: false, readonly fault: 'unchecked' }
  | { readonly ok: false, readonly fault: 'said', readonly by: CryptoClient['by'], readonly of: AnswerOf }

/** What an Account was asked for: a signature, or a private message sealed or opened. */
export type AnswerOf = 'signature' | 'message'

/**
 * Asks the Account, once, for each key the check of `request` will read, before the person is asked, and has the session remember what it answered. The check reads those keys
 * as remembered and asks nobody, so an Account that refuses a second question never turns a request the person confirmed into one the wallet cannot judge.
 */
export async function pinKeysFor (session: Pick<Session, 'readKey'>, request: Parameters<typeof answerKeysOf>[0]): Promise<void> {
  for (const { scheme, path } of answerKeysOf(request)) await session.readKey(scheme, path)
}

/** Judges the signature an Account answered. It never throws. */
export type Finish = (signature: Uint8Array) => Promise<Judged>

/**
 * The check of the request's payload type, then the Crypto's finish over what it kept when it prepared the request, the answer the check made of the Account's and the keys
 * the answer was asked for. The check is the wallet's and always runs first, so a Crypto is never handed an answer the wallet has not judged, and only the check strikes.
 */
export function finishing (crypto: Pick<CryptoProvider, 'finish'>, operation: CryptoOperation, ready: PreparedOperation, key: AnswerKey): Finish {
  const check = answerCheckOf(ready.request.payloadType)
  return async (signature) => {
    if (check === undefined) return { ok: false, fault: 'unchecked' }
    const checked = await check(ready.request, key, signature)
    if (!checked.ok) return { ok: false, fault: checked.side === 'request' ? 'request' : 'account', reason: checked.reason }
    try {
      const done = await crypto.finish(operation, ready.carry, checked.value, answeredKeysOf(ready.request, key))
      return done.ok ? { ok: true, value: done.result } : { ok: false, fault: 'crypto' }
    } catch {
      return { ok: false, fault: 'crypto' }
    }
  }
}

/** What a Crypto's `finish` makes of an answer: its `bad-signature` is that Crypto's word about the Account; any other refusal, and silence, are nobody's. */
export function judgedBy (crypto: Pick<CryptoClient, 'by'>, done: Finished, of: AnswerOf): Judged {
  if (done.ok) return { ok: true, value: done.result }
  return done.reason === 'bad-signature' ? { ok: false, fault: 'said', by: crypto.by, of } : { ok: false, fault: 'crypto' }
}

/**
 * The judging of the one path of the crypto codes: the Crypto's `finish` alone, handed the Account's bytes and the keys its `prepare` asked for. `signed` is told how the Crypto named the
 * transaction of an answer it took.
 */
export function finishingBy (crypto: Pick<CryptoClient, 'finish' | 'by'>, operation: CryptoOperation, carry: string | undefined, keys: readonly AnsweredKey[], of: AnswerOf, signed?: (as: SignedAs) => void): Finish {
  return async (signature) => {
    const done = await crypto.finish(operation, carry, signature, keys)
    if (done.ok && done.sent !== undefined) signed?.(done.sent)
    return judgedBy(crypto, done, of)
  }
}

/** For a request no Crypto of the wallet made (a coin a site defines): the result is what the check of its payload type makes of the answer. */
export function finishingAsGiven (request: Pick<SignRequest, 'scheme' | 'path' | 'payloadType' | 'payload'>, key: AnswerKey): Finish {
  const check = answerCheckOf(request.payloadType)
  return async (signature) => {
    if (check === undefined) return { ok: false, fault: 'unchecked' }
    const checked = await check(request, key, signature)
    return checked.ok ? { ok: true, value: checked.value } : { ok: false, fault: checked.side === 'request' ? 'request' : 'account', reason: checked.reason }
  }
}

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
