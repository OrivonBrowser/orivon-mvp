// The line the send form shows for where a coin is paid from: the Account's label and the address the payments pay from, which is the address the wallet gives
// `internal:payments`. It is read for display only, so an index the payments have not taken yet is worked out and never kept.
import { PAYMENTS_PRINCIPAL } from '../../broker/policy/principal.js'
import { choiceFor, ensureIndex, MAIN_GROUP_ID } from '../../wallet/address-groups.js'
import { siteAddressFor } from '../../wallet/triage.js'
import type { SiteAddressResult } from '../../wallet/triage.js'
import { accountName, addressText } from './address-views.js'
import type { AddressDeps } from './address-views.js'
import type { FromLine } from './wallet-send-domain.js'

/** The line `code` is paid from, or undefined when no Account can give an address for it now. Changes nothing the wallet keeps. */
export async function fromLineOf (deps: AddressDeps, code: string): Promise<FromLine | undefined> {
  const read = await deps.service.sources()
  const state = deps.triage.state()
  let found: SiteAddressResult = siteAddressFor(read, state, PAYMENTS_PRINCIPAL, code)
  if (!found.ok && found.reason === 'no-index') {
    const ensured = ensureIndex(state, choiceFor(state, PAYMENTS_PRINCIPAL, code)?.groupId ?? MAIN_GROUP_ID, code)
    if (ensured.ok) found = siteAddressFor(read, ensured.state, PAYMENTS_PRINCIPAL, code)
  }
  if (!found.ok) return undefined
  const { address } = found
  const text = await addressText(deps, address)
  if (text === null) return undefined
  const summary = read.accounts.find((offer) => offer.entryId === address.accountEntryId && offer.summary.id === address.accountId)?.summary
  return { label: summary === undefined ? 'Account' : accountName(summary), address: text }
}
