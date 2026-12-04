// What the wallet holds under one integration's principal, forgotten when the integration is removed: its connection records, switch-offs and address choices
// (`connections.ts`) and what it may use of an Account (`account-specific-grant.ts`). The principal names one declaration, so the site's own records and another
// declaration's stay. Tied to Electron through the wallet's services, which are read when a removal asks: they start after the install does.
import type { Principal } from '../../broker/policy/principal.js'
import type { AccountSpecificGrants } from '../wallet/account-specific-grant.js'
import { ConnectionsOwed } from '../wallet/connections.js'
import type { Connections } from '../wallet/connections.js'
import { walletServices } from '../wallet/wallet-subsystem.js'
import type { WalletForget } from './remove-integration.js'

/** The two stores of the wallet a removal asks, each by what it is asked of. */
export interface WalletRecords {
  readonly connections: Pick<Connections, 'forgetPrincipals'>
  readonly accountSpecific: Pick<AccountSpecificGrants, 'forgetPrincipal'>
}

/**
 * Forgets what `principal` holds in the wallet. `owed` when the connections file cannot be read but the forget was written down, which the first start that can read
 * it makes; `not-running` when the wallet has not started. Throws when the connections could be neither forgotten nor written down, and then the Account grants are left too.
 */
export function forgetWalletOf (principal: Principal, services: () => WalletRecords | undefined = walletServices): WalletForget {
  const wallet = services()
  if (wallet === undefined) return 'not-running'
  let forgot: WalletForget = 'forgotten'
  try {
    wallet.connections.forgetPrincipals([principal])
  } catch (error) {
    if (!(error instanceof ConnectionsOwed)) throw error
    forgot = 'owed'
  }
  wallet.accountSpecific.forgetPrincipal(principal)
  return forgot
}
