// How a report reads what the wallet's send form did, without importing the wallet: src/main/wallet/ fills the reader once, when the wallet page's domain is made. Before that,
// and in a unit test, nothing was looked up. Counts only: a name, its ending, an account, an amount or who answered has no place in a report.

/**
 * One key for each way something ended. A lookup of a name ends in exactly one of the first eight: `lookupAnswered` is an account that was not proven and `lookupProven` one that
 * Orivon proved; `lookupClosed` is a lookup a newer one replaced or that the router ended because its asker was gone. A typed address ends `typedTaken` or, when it or any text that is
 * no name was refused, `typedRefused`. `begun` counts the sends that started from a held answer. A name read again before the key signed ends `recheckSame`, `recheckChanged` or `recheckUnread`.
 * A send ends in exactly one of the others: not started (`sendStale` for a lookup that is gone or not that coin's, `sendInvalid` for an amount or asset that is no payment, `sendBusy`,
 * `sendUnavailable`, `sendRefused` for a click not seen or a tab that is not the wallet page, `sendClosed` for a page that left, or a send that was ended, before its sheet was shown), or
 * started and then `sendPaid`, `sendDeclined` (the person closed the sheet or refused), `sendNavigated` (the tab committed another document, a reload of the wallet page included), `sendPageGone` (the wallet page was closed), `sendFailed`, `sendUnknown` (the payment's state could not be read), `sendExpired` (the lookup
 * ran out before Pay), or stopped by the name read again (`sendChanged`, `sendUnread`).
 */
export const SEND_ENDINGS = [
  'lookupAnswered', 'lookupProven', 'lookupNoAccount', 'lookupInvalid', 'lookupUnavailable', 'lookupTimeout', 'lookupLimit', 'lookupClosed',
  'typedTaken', 'typedRefused', 'begun', 'recheckSame', 'recheckChanged', 'recheckUnread',
  'sendStale', 'sendInvalid', 'sendBusy', 'sendUnavailable', 'sendRefused', 'sendClosed',
  'sendPaid', 'sendDeclined', 'sendNavigated', 'sendPageGone', 'sendFailed', 'sendUnknown', 'sendExpired', 'sendChanged', 'sendUnread'
] as const

export type SendEnding = typeof SEND_ENDINGS[number]

export type SendCounts = Readonly<Record<SendEnding, number>>

const NONE: SendCounts = Object.fromEntries(SEND_ENDINGS.map((ending) => [ending, 0])) as SendCounts

let reader: () => SendCounts = () => NONE

export function setSendReader (next: typeof reader): void {
  reader = next
}

/** The counts as of now, for the `browser` block of a report. It never throws: a report that cannot read them is still a report. */
export function sendReading (): SendCounts {
  try {
    return reader()
  } catch {
    return NONE
  }
}

/** The reading restated ending by ending: a reader that knows more cannot put it in a report. */
export function sendsStated (reading: SendCounts): SendCounts {
  return Object.fromEntries(SEND_ENDINGS.map((ending) => [ending, reading[ending]])) as SendCounts
}
