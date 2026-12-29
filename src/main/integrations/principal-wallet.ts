// What the wallet holds under one integration's principal, forgotten when the integration is removed: its connection records, switch-offs and address choices
// (`connections.ts`) and what it may use of an Account (`account-specific-grant.ts`). The principal names one declaration, so the site's own records and another
// declaration's stay. A wallet that is not running is no reason to keep the integration: the forget is written down in the lists the wallet's stores keep for a forget
// they could not make, and the wallet's next start makes it before it answers anything. Tied to Electron through the wallet's services, which are read when a removal
// asks: they start after the install does.
import { join } from 'node:path'
import type { Principal } from '../../broker/policy/principal.js'
import type { BrokerUseMethods } from '../../broker/use-contracts.js'
import { forgetSite } from '../../wallet/address-groups.js'
import { noteProblem } from '../diagnostics/problem-hook.js'
import { ACCOUNT_SPECIFIC_OWED_FAILED_NOTE, ACCOUNT_SPECIFIC_OWED_FILE, createAccountSpecificOwed } from '../wallet/account-specific-owed.js'
import { accountSpecificFileOf } from '../wallet/account-specific-grant.js'
import type { AccountSpecificGrants } from '../wallet/account-specific-grant.js'
import { CONNECTIONS_FILE, ConnectionsOwed, walletDirOf } from '../wallet/connections.js'
import type { Connections } from '../wallet/connections.js'
import { createConnectionsOwed } from '../wallet/connections-owed.js'
import { createTriageStore } from '../wallet/triage-store.js'
import { accountRemovalOf } from '../wallet/account-connections.js'
import { seatedWalletService } from '../wallet/wallet-service-seat.js'
import { walletServices } from '../wallet/wallet-subsystem.js'
import type { WalletForget } from './remove-integration.js'

/** The two stores of the wallet a removal asks, each by what it is asked of. */
export interface WalletRecords {
  readonly connections: Pick<Connections, 'forgetPrincipals'>
  readonly accountSpecific: Pick<AccountSpecificGrants, 'forgetPrincipal'>
}

/** Writes down what the wallet holds under `principal` as a forget for its next start, and forgets the principal's address choices now. Throws when it cannot be written down. */
export type WalletOwing = (principal: Principal) => void

/** The words of a report when a removal found the wallet not running: what the wallet holds for the integration is forgotten at the next start that has the wallet. */
export const WALLET_DOWN_OWED_WORDS = 'An integration was removed while the wallet was not running: what the wallet holds for it is forgotten at the first start that has the wallet.'

/**
 * Forgets what `principal` holds in the wallet. `owed` when the connections file cannot be read but the forget was written down, which the first start that can read
 * it makes; the same when the wallet is not running and `owing` writes the forget down. `not-running` when the wallet is not running and there is no `owing`. Throws when
 * the connections could be neither forgotten nor written down, and then the Account grants are left too.
 */
export function forgetWalletOf (principal: Principal, services: () => WalletRecords | undefined = walletServices, owing?: WalletOwing): WalletForget {
  const wallet = services()
  if (wallet === undefined) {
    if (owing === undefined) return 'not-running'
    owing(principal)
    return 'owed'
  }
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

/**
 * The forget of a principal's wallet records for a wallet that is not running, over the files in `userData`. The connections' forget and the Account grants' are written in the
 * lists the two stores pay at their start, each taking only what was made at or before `now()`: a record the integration makes when it is added again is never taken. The
 * address choices carry no time, so they are forgotten now, while they can only be the removed integration's. The Account grants' list is the lesser: the person is told when it
 * cannot be written (the store's own forget over a file it leaves as it is does the same) and the removal goes on, so the connections' is the one that refuses it. Each list is
 * read afresh, since a start of the wallet in between pays and rewrites it.
 */
export function walletOwing (userData: string, now: () => number = Date.now): WalletOwing {
  const dir = walletDirOf(userData)
  const log = (message: string): void => { console.warn(message) }
  return (principal) => {
    const at = now()
    if (!createConnectionsOwed(join(dir, CONNECTIONS_FILE), log).owe({ kind: 'principals', principals: [principal] }, at)) {
      throw new Error('the wallet is not running and the forget of its connections could not be written down')
    }
    noteProblem({ area: 'wallet', summary: WALLET_DOWN_OWED_WORDS, code: 'wallet-down-forget-owed', detail: 'connections-owed.json' })
    const triage = createTriageStore({ dir, log })
    if (triage.blocked()) throw new Error('the address choices could not be read')
    if (triage.state().choices.some((choice) => choice.principal === principal)) {
      const edit = triage.edit((state) => ({ ok: true, state: forgetSite(state, principal) }))
      if (!edit.ok) throw new Error(`the address choices could not be forgotten: ${edit.reason}`)
    }
    if (!createAccountSpecificOwed(accountSpecificFileOf(userData), log).owe({ kind: 'principal', principal }, at)) {
      noteProblem({ area: 'wallet', summary: ACCOUNT_SPECIFIC_OWED_FAILED_NOTE, code: 'account-specific-owed-failed', detail: ACCOUNT_SPECIFIC_OWED_FILE })
    }
  }
}

/**
 * Removing an Account ends what it served (`account-connections.ts`): each site that used it loses its grant of the wallet code and its
 * choice, so the site can be connected again. A wallet that is not running reads the choices from its file in `userData`.
 */
export async function accountServedOf (entryId: string, userData: string, use: Pick<BrokerUseMethods, 'holders' | 'revoke'> | undefined): Promise<() => void> {
  const log = (message: string): void => { console.warn(message) }
  const triage = walletServices()?.triage ?? createTriageStore({ dir: walletDirOf(userData), log })
  const service = seatedWalletService()
  return await accountRemovalOf({
    triage,
    ...(service === undefined ? {} : { service }),
    holders: (code) => use?.holders(code) ?? [],
    revoke: (principal, code) => { use?.revoke(principal, code) },
    log
  }, entryId)
}
