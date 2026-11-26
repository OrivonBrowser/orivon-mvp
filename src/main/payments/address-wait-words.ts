// What the panel says of a payment whose address is held: while it waits for an earlier payment, and when it was told at once that a request of a site waits for the person's answer.
import { BUILTIN_ADDRESSES } from '../../protocols/builtin.js'
import type { RequestHold } from './executors/executor.js'
import type { StoredPayment } from './in-progress-model.js'
import { stuckBehind } from './payment-holds.js'
import type { HoldsRead } from './payment-holds.js'
import { titleOf } from './payment-title.js'

/** What a leg reads while it waits for an earlier payment from its address to go through: nothing is asked of the person. */
export const ADDRESS_WAIT_NOW = 'Now: waiting for an earlier payment from this address to go through'

const ADDRESS_WAIT_PREFIX = 'Now: waiting for an earlier payment from this address'

/** Whether a line is what a leg reads while it waits for its address, however much of the payment that holds it the line names. */
export const isAddressWait = (now: string | undefined): boolean => now?.startsWith(ADDRESS_WAIT_PREFIX) === true

/** The wait, naming the payment that holds the address when it is known, and saying what to do when that payment is stuck. */
export function addressWaitWords (holder: StoredPayment | undefined, holds: HoldsRead | undefined): string {
  if (holder === undefined) return ADDRESS_WAIT_NOW
  const stuck = stuckBehind(holder, holds)
  const named = `${ADDRESS_WAIT_PREFIX}, ${titleOf(holder)}`
  if (stuck === undefined) return `${named}, to go through`
  return `${named}, which is stuck: it cannot go on without a transaction numbered ${String(stuck.missing)} from this address. Dismiss that payment to stop waiting for it`
}

/**
 * Why a step did not begin when its address was held by a request of a site that the person had not answered, or that their Account was signing: it names the site as its sheet
 * does, and the other tab when the sheet waited in a tab that was not in front. Nothing was waited for, since only the person's answer, or the Account's end, lets such a hold go.
 */
export const requestWords = (request: RequestHold): string => {
  const site = BUILTIN_ADDRESSES.displayOrigin(request.origin).replace(/^https?:\/\//i, '')
  if (request.signing === true) return `a request from ${site} is being signed by your account, so this step did not begin. Try again once it has ended`
  return `a request from ${site} was waiting for your answer${request.elsewhere ? ' in another tab' : ''}, so this step did not begin. Answer that request, then try again`
}
