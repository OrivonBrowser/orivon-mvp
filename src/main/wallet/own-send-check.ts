// The browser's own payments as the signature they ask for meets them: the entry the send book holds for a send of the wallet's page and what it adds to the question, and the refusal of
// any payment the Crypto did not read.
import { fail } from '../../broker/errors.js'
import type { CryptoOperation } from '../../wallet/crypto.js'
import { providerNameShown } from '../../trust/provider-name.js'
import { noteProblem } from '../diagnostics/problem-hook.js'
import { failedSaying } from '../standards/failure-words.js'
import type { ServedParties } from '../standards/standard-router.js'
import { isOwnSend, payerOf } from './asking-place.js'
import type { SendBook, SendEntry } from './send-book.js'
import type { Work } from './sign-flow.js'
import { unreadPaymentWords } from './unread-payment.js'

const OWN_SEND_MISS = 'wallet: a signature was asked for the wallet page\'s own send and the wallet holds no send of that payment, so it was denied'

/**
 * What the send book holds for a signature the payments ask for on behalf of the wallet page's own send, found by the send's token and the coin; the call is denied, before the Account
 * is used, when it holds nothing or the call asks to sign anything but a transaction (a send's payment asks for nothing else). A miss leaves a line in the log and a report note, fixed
 * words with no account, name or amount, because the person is shown nothing for it. A call made for any other root is not an own send and is left as it was.
 */
export function ownSendOf (deps: { readonly sends?: SendBook, readonly log?: (message: string) => void }, parties: ServedParties, code: string, operation: CryptoOperation): SendEntry | undefined {
  if (!isOwnSend(parties)) return undefined
  const held = operation.name === 'signTransaction' ? deps.sends?.find(payerOf(parties), code) : undefined
  if (held === undefined) {
    const say = deps.log ?? ((message: string) => { console.warn(message) })
    say(OWN_SEND_MISS)
    noteProblem({ area: 'wallet', summary: 'A send from your wallet was not signed: your wallet was making no such send.', code: 'own-send-not-held', detail: 'no held send matches that payment' })
    throw fail('denied', 'this call is not allowed')
  }
  return held
}

const UNREAD_PAYMENT = 'wallet: the active Crypto gave no reading of a payment the browser was about to have signed, so nobody was asked and nothing was signed'

/**
 * Ends the call of one of the browser's own payments whose bytes the active Crypto did not read, before any sheet: the rows that say who is paid are written from what the person asked for, and only the
 * Crypto's reading beside them says that the bytes pay the same. The end is `unavailable` and says which Crypto it was, so the payment stops and names it rather than asking again; the line and the note hold no account, name or amount.
 */
export function refuseUnreadPayment (deps: { readonly log?: (message: string) => void }, code: string, crypto: string): never {
  const say = deps.log ?? ((message: string) => { console.warn(message) })
  say(UNREAD_PAYMENT)
  noteProblem({ area: 'wallet', summary: 'A payment was not signed: the coin support you use did not say what it does, so you were not asked.', code: 'own-payment-not-read', detail: `the active Crypto of ${code} gave no reading of the payment's bytes` })
  throw failedSaying(unreadPaymentWords(providerNameShown(crypto, [])))
}

/**
 * What an own send adds to the signature job: the caution chips, whether the send is still held (asked again just before the key is used), and for a name the
 * check that reads it again and what the sheet says meanwhile; its rows join the others by the caller.
 */
export const sendChecks = (deps: { readonly sends?: SendBook }, send: SendEntry | undefined): Pick<Work<unknown>, 'recheck' | 'rechecking' | 'stillHeld'> & { readonly cautions?: readonly string[] } =>
  send === undefined
    ? {}
    : { cautions: send.cautions, stillHeld: () => deps.sends?.holds(send) === true, ...(send.kind === 'name' ? { recheck: send.recheck, ...(send.reading === undefined ? {} : { rechecking: send.reading }) } : {}) }
