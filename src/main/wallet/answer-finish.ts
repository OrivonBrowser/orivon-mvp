// What the wallet makes of an Account's answer to one request, while the sheet is still open: its own check of the payload type
// (`../../wallet/answer-check.ts`), then the Crypto's finish. A request has two parties that can be wrong, and only one of them is struck:
// the Account when its answer fails the wallet's check, and the Crypto when it refuses an answer that passed. The Crypto is handed what the
// check made of the answer (a Bitcoin transaction rebuilt from the request, never the Account's bytes), whoever the Crypto is. A payload type
// with no check is refused before any Crypto sees the answer, and blames neither party.
import type { SignRequest } from '../../wallet/account.js'
import { answerCheckOf } from '../../wallet/answer-check.js'
import type { AnswerKey } from '../../wallet/answer-check.js'
import type { CryptoOperation, CryptoProvider, PlainValue, PreparedOperation } from '../../wallet/crypto.js'

/** What an answer became: the result the page is given, or which party was wrong (`unchecked`: the wallet has no check for the payload type, so neither). */
export type Judged =
  | { readonly ok: true, readonly value: PlainValue }
  | { readonly ok: false, readonly fault: 'account' | 'crypto' | 'unchecked' }

/** Judges the signature an Account answered. It never throws. */
export type Finish = (signature: Uint8Array) => Promise<Judged>

/** The check of the request's payload type, then the Crypto's finish over what it kept when it prepared the request and the answer the check made of the Account's. */
export function finishing (crypto: Pick<CryptoProvider, 'finish'>, operation: CryptoOperation, ready: PreparedOperation, key: AnswerKey): Finish {
  const check = answerCheckOf(ready.request.payloadType)
  return async (signature) => {
    if (check === undefined) return { ok: false, fault: 'unchecked' }
    const checked = await check(ready.request, key, signature)
    if (checked === null) return { ok: false, fault: 'account' }
    try {
      const done = await crypto.finish(operation, ready.carry, checked)
      return done.ok ? { ok: true, value: done.result } : { ok: false, fault: 'crypto' }
    } catch {
      return { ok: false, fault: 'crypto' }
    }
  }
}

/** For a request no Crypto of the wallet made (a coin a site defines): the result is what the check of its payload type makes of the answer. */
export function finishingAsGiven (request: Pick<SignRequest, 'scheme' | 'path' | 'payloadType' | 'payload'>, key: AnswerKey): Finish {
  const check = answerCheckOf(request.payloadType)
  return async (signature) => {
    if (check === undefined) return { ok: false, fault: 'unchecked' }
    const checked = await check(request, key, signature)
    return checked === null ? { ok: false, fault: 'account' } : { ok: true, value: checked }
  }
}
