// The site-info popover's reach into the Account (specific) grants, read at each use: the store is made when the wallet starts, after the popover's
// controller is wired. With none published the popover shows no account on a row and has nothing to switch off.
import type { AccountSpecificGrants } from './account-specific-grant.js'

let published: Pick<AccountSpecificGrants, 'ofOrigin' | 'revoke'> | undefined

/** Set by the wallet subsystem; the one store of this process. */
export function publishAccountSpecific (grants: Pick<AccountSpecificGrants, 'ofOrigin' | 'revoke'> | undefined): void {
  published = grants
}

export const accountSpecificUses = {
  /** The label of the account the site let the integration `principal` use, or undefined when it let it use none. */
  labelOf: (principal: string, origin: string): string | undefined => published?.ofOrigin(origin).find((grant) => grant.principal === principal)?.account.label,
  /** Takes the grant back; whether there was one. */
  revoke: (principal: string, origin: string): boolean => published?.revoke(principal, origin) ?? false
}
