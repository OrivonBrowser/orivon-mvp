// The wallet page's own send, as the signature its payment asks for meets it: the entry the send book holds for the bytes about to be signed, and what that entry adds to the question.
import { fail } from '../../broker/errors.js'
import type { SignRequest } from '../../wallet/account.js'
import { noteProblem } from '../diagnostics/problem-hook.js'
import type { ServedParties } from '../standards/standard-router.js'
import { isOwnSend, payerOf } from './asking-place.js'
import type { SendBook, SendEntry } from './send-book.js'
import type { SignJob } from './sign-flow.js'

const OWN_SEND_MISS = 'wallet: a signature was asked for the wallet page\'s own send and the bytes matched no send the wallet holds, so it was denied'

/**
 * What the send book holds for a signature the payments ask for on behalf of the wallet page's own send, found from the bytes about to be signed; the call is
 * denied, before the Account is used, when it holds nothing. A miss leaves a line in the log and a report note, fixed words with no account, name or amount,
 * because the person is shown nothing for it. A call made for any other root is not an own send and is left as it was.
 */
export function ownSendOf (deps: { readonly sends?: SendBook, readonly log?: (message: string) => void }, parties: ServedParties, code: string, request: SignRequest, owns?: (script: Uint8Array) => boolean): SendEntry | undefined {
  if (!isOwnSend(parties)) return undefined
  const held = deps.sends?.find(payerOf(parties), code, request, owns)
  if (held === undefined) {
    const say = deps.log ?? ((message: string) => { console.warn(message) })
    say(OWN_SEND_MISS)
    noteProblem({ area: 'wallet', summary: 'A send from your wallet was not signed: what was to be signed matched no send your wallet was making.', code: 'own-send-not-held', detail: 'the bytes matched no held send' })
    throw fail('denied', 'this call is not allowed')
  }
  return held
}

/**
 * What an own send adds to the signature job: the caution chips, whether the send is still held (asked again just before the key is used), and for a name the
 * check that reads it again and what the sheet says meanwhile; its rows join the others by the caller.
 */
export const sendChecks = (deps: { readonly sends?: SendBook }, send: SendEntry | undefined): Pick<SignJob, 'cautions' | 'recheck' | 'rechecking' | 'stillHeld'> =>
  send === undefined
    ? {}
    : { cautions: send.cautions, stillHeld: () => deps.sends?.holds(send) === true, ...(send.kind === 'name' ? { recheck: send.recheck, ...(send.reading === undefined ? {} : { rechecking: send.reading }) } : {}) }
