// How a report reads what the wallet's send form did, without importing the wallet: src/main/wallet/ fills the reader once, when the wallet page's domain is made. Before that,
// and in a unit test, nothing was looked up. Counts only: a name, its ending, an account, an amount or who answered has no place in a report.

/**
 * One key for each way something ended. A lookup of a name ends in exactly one of the first eight: `lookupAnswered` is an account that was not proven and `lookupProven` one that
 * Orivon proved; `lookupClosed` is a lookup a newer one replaced or that the router ended because its asker was gone. A typed address ends `typedTaken` or, when it or any text that is
 * no name was refused, `typedRefused`. `begun` counts the sends that started from a held answer. A name read again before the key signed ends `recheckSame`, `recheckChanged` or `recheckUnread`.
 */
export const SEND_ENDINGS = [
  'lookupAnswered', 'lookupProven', 'lookupNoAccount', 'lookupInvalid', 'lookupUnavailable', 'lookupTimeout', 'lookupLimit', 'lookupClosed',
  'typedTaken', 'typedRefused', 'begun', 'recheckSame', 'recheckChanged', 'recheckUnread'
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
