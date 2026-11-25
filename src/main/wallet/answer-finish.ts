// What the wallet makes of an Account's answer to one request, while the sheet is still open: its own check of the payload type
// (`../../wallet/answer-check.ts`), then the Crypto's finish. A request has two parties that can be wrong, and only one of them is struck:
// the Account when its answer fails the wallet's check, and the Crypto when it refuses an answer that passed. A type with no check there
// (a Bitcoin one) is judged by the build's own Crypto alone, so its refusal is the Account's fault: Bitcoin has no installed Crypto.
import type { SignRequest } from '../../wallet/account.js'
import { answerCheckOf } from '../../wallet/answer-check.js'
import type { AnswerKey } from '../../wallet/answer-check.js'
import type { CryptoOperation, CryptoProvider, PlainValue, PreparedOperation } from '../../wallet/crypto.js'

/** What an answer became: the result the page is given, or which party was wrong. */
export type Judged =
  | { readonly ok: true, readonly value: PlainValue }
  | { readonly ok: false, readonly fault: 'account' | 'crypto' }

/** Judges the signature an Account answered. It never throws. */
export type Finish = (signature: Uint8Array) => Promise<Judged>

/** The check of the request's payload type, then the Crypto's finish over what it kept when it prepared the request. */
export function finishing (crypto: Pick<CryptoProvider, 'finish'>, operation: CryptoOperation, ready: PreparedOperation, key: AnswerKey): Finish {
  const check = answerCheckOf(ready.request.payloadType)
  return async (signature) => {
    const holds = check === undefined ? undefined : await check(ready.request, key, signature)
    if (holds === false) return { ok: false, fault: 'account' }
    const fault = holds === undefined ? 'account' : 'crypto'
    try {
      const done = await crypto.finish(operation, ready.carry, signature)
      return done.ok ? { ok: true, value: done.result } : { ok: false, fault }
    } catch {
      return { ok: false, fault }
    }
  }
}

/** For a request no Crypto of the wallet made (a coin a site defines): the answer is the result when the check of its payload type holds. */
export function finishingAsGiven (request: Pick<SignRequest, 'scheme' | 'payloadType' | 'payload'>, key: AnswerKey): Finish {
  const check = answerCheckOf(request.payloadType)
  return async (signature) => check !== undefined && await check(request, key, signature) ? { ok: true, value: signature } : { ok: false, fault: 'account' }
}
