// The marks the router and the wallet put on an error a call ends with, so that a caller can tell a failure that may have done what it was
// asked (an answer of the wrong shape, a provider that crashed) and a wait for a held address from the same code raised for another reason.

const UNREADABLE = Symbol('unreadable answer')

/**
 * Marks the `invalid` the router raises when a provider answered but its answer is not the shape the call declares. It is no refusal by the network: whatever the
 * call asked for may have been done, which a caller that sends something needs to tell from a provider that refused the request itself.
 */
export function unreadableAnswer<T extends Error> (error: T): T {
  Object.defineProperty(error, UNREADABLE, { value: true })
  return error
}

/** Whether `error` is the router's answer-shape failure (`unreadableAnswer`), as opposed to an `invalid` a provider raised. */
export const isUnreadableAnswer = (error: unknown): boolean => typeof error === 'object' && error !== null && (error as Record<symbol, unknown>)[UNREADABLE] === true

const CRASHED = Symbol('provider crash')

/** Marks the `unavailable` the router ends a walk with after a provider threw something that is no error of ours: that provider may have done what it was asked. */
export function providerCrashed<T extends Error> (error: T): T {
  Object.defineProperty(error, CRASHED, { value: true })
  return error
}

/** Whether `error` is the end of a walk after a provider crashed (`providerCrashed`), as opposed to an `unavailable` a provider chose to raise, which says nothing was done. */
export const isProviderCrash = (error: unknown): boolean => typeof error === 'object' && error !== null && (error as Record<symbol, unknown>)[CRASHED] === true

const ADDRESS_HELD = Symbol('address held')

/**
 * Marks the `limit` the wallet raises when a transaction it was asked to sign waited for its address to be free of earlier transactions, and ran out of patience. The router passes
 * the mark on to the caller, because `limit` is also the router's own answer to a meter, a cap on calls in flight and a depth, and a caller that words what went wrong needs to tell them apart.
 */
export function addressHeld<T extends Error> (error: T): T {
  Object.defineProperty(error, ADDRESS_HELD, { value: true })
  return error
}

/** Whether `error` is the end of a wait for an address held by earlier transactions (`addressHeld`), as opposed to any other `limit`. */
export const isAddressHeld = (error: unknown): boolean => typeof error === 'object' && error !== null && (error as Record<symbol, unknown>)[ADDRESS_HELD] === true

const SENT_NOTHING = Symbol('write sent nothing')

/**
 * Marks the `unavailable` an integration's provider ends a write with when the integration said that the write sent and kept nothing (`orivonIntegration.unsent`). The router answers the asker with it
 * and ends its walk there, so no other provider is handed the write: what a write names (a staged upload, an import, a feed's label) is often held by the provider asked and by none other.
 */
export function endedUnsent<T extends Error> (error: T): T {
  Object.defineProperty(error, SENT_NOTHING, { value: true })
  return error
}

/** Whether `error` ends a write the integration said sent and kept nothing (`endedUnsent`), as opposed to any other `unavailable`, which lets the walk go on for a read. */
export const isEndedUnsent = (error: unknown): boolean => typeof error === 'object' && error !== null && (error as Record<symbol, unknown>)[SENT_NOTHING] === true

const ANSWERED_BY_ROW = Symbol('answered by the row')

/**
 * Marks the error a provider ends a call with when the row itself answered: its function ran and threw, or it says it does not offer what was asked. A row that
 * fails without this mark could not be asked, which the router tells the rows below it (`ProviderContext.passedOver`).
 */
export function answeredByRow<T extends Error> (error: T): T {
  Object.defineProperty(error, ANSWERED_BY_ROW, { value: true, configurable: true })
  return error
}

/** Whether the row the call asked answered it (`answeredByRow`). */
export const isAnsweredByRow = (error: unknown): boolean => typeof error === 'object' && error !== null && (error as Record<symbol, unknown>)[ANSWERED_BY_ROW] === true
