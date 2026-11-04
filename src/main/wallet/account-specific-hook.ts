// The site-info popover's reach into the Account (specific) grants, read at each use: the store is made when the wallet starts, after the popover's
// controller is wired. With none published the popover shows no account on a row and has nothing to switch off.
import type { AccountSpecificGrants } from './account-specific-grant.js'

let published: Pick<AccountSpecificGrants, 'ofOrigin' | 'revoke' | 'onChange'> | undefined
let unwatch: (() => void) | undefined
const listeners = new Set<(origin: string) => void>()

/** Set by the wallet subsystem; the one store of this process. */
export function publishAccountSpecific (grants: Pick<AccountSpecificGrants, 'ofOrigin' | 'revoke' | 'onChange'> | undefined): void {
  unwatch?.()
  published = grants
  unwatch = grants?.onChange((origin) => { for (const listener of [...listeners]) listener(origin) })
}

/** Told of each site whose grants changed, whenever the store is made. */
export function onAccountSpecificChanged (listener: (origin: string) => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export const accountSpecificUses = {
  /** The label of the account the site let the integration `principal` use, or undefined when it let it use none. */
  labelOf: (principal: string, origin: string): string | undefined => published?.ofOrigin(origin).find((grant) => grant.principal === principal)?.account.label,
  /** Takes the grant back; whether there was one. */
  revoke: (principal: string, origin: string): boolean => published?.revoke(principal, origin) ?? false
}
