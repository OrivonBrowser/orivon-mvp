// A link of a scheme can be answered in place: the active row of the scheme is an installed integration that declares it opens payments, and the link is read by that row and the payment sheet opened on the tab
// it came from, instead of the link going to an app or to the question. Nothing in scheme routing knows what the row reads: it finds the row, and the feature that opens the sheet (`../payments/pay-link.ts`)
// does the rest.
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { entriesOf } from '../../integrations/registry-model.js'
import type { BuiltInLinkSource } from '../sessions/external-links.js'

/** What opens a link for the row that reads it in place. It answers nothing: the person is asked, or told, from the tab the link came from. */
export interface InPlaceLinks {
  readonly open: (row: IntegrationEntry, url: string, from: BuiltInLinkSource) => void
}

/** Why Orivon turned an integration off, or undefined: the registry's `revocationOf`. */
type RevocationOf = (entry: IntegrationEntry) => string | undefined

/** The row that is the active one of `scheme`, when it is an installed link scheme that opens payments and Orivon has not turned it off. */
export function activeInPlaceRow (entries: readonly IntegrationEntry[], scheme: string, revocationOf: RevocationOf): IntegrationEntry | undefined {
  const active = entriesOf(entries, 'link-scheme', scheme).find((row) => row.state === 'on')
  if (active === undefined || active.builtIn || active.declaration?.type !== 'link-scheme' || active.declaration.opens !== 'payment') return undefined
  return revocationOf(active) === undefined ? active : undefined
}
