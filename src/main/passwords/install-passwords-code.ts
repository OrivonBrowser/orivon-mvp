// Gives the standards the provider of `PASSWORD_0_1`: the browser's own Crypto over the built-in vault Account. The
// registry row of that Crypto (`../integrations/builtins/passwords.ts`) names it as its provider
// (`NewBuiltIn.provider`), which `install-standards.ts` binds, and is exclusive, so it only has Default and Make default. The
// switch is the one on the `builtin:saved-passwords` Account row, read at each call: off, the code lists nothing and reveals nothing.
import type { SubsystemContext } from '../registry.js'
import type { BuiltinEnvironment } from '../standards/builtin-providers/environment.js'
import { VAULT_ACCOUNT_NAME, VAULT_ENTRY_ID } from '../integrations/builtins/passwords.js'
import { createPasswordsProvider } from './passwords-provider.js'
import type { VaultAccountRef } from './passwords-provider.js'
import { installedAccountsOf } from '../wallet/installed-accounts.js'
import { createVaultAccount, VAULT_ACCOUNT_ID, VAULT_SCHEME } from './vault-account.js'
import type { PasswordVault } from './vault.js'

/** Adds the provider. Throws when the standards have not started. */
export function installPasswordsCode (ctx: SubsystemContext, vault: PasswordVault, now: () => number = Date.now): void {
  const standards = ctx.standards
  if (standards === undefined) throw new Error('the standards have not started')
  const env: BuiltinEnvironment = { now, partiesOf: (context) => standards.router.partiesOf(context), routedApp: () => false }
  const account = createVaultAccount(vault)
  const builtIn: VaultAccountRef = { entryId: VAULT_ENTRY_ID, accountId: VAULT_ACCOUNT_ID, name: VAULT_ACCOUNT_NAME, scheme: VAULT_SCHEME, provider: account }
  const switchedOn = (): boolean => ctx.integrations?.entries().some((row) => row.id === VAULT_ENTRY_ID && row.state === 'on') === true
  // The built-in vault first, then the installed Accounts that hold logins, in the person's order; each is asked alone for what it holds.
  const installed = installedAccountsOf(ctx)
  standards.providers.add(createPasswordsProvider({ env, accounts: async () => await Promise.resolve(switchedOn() ? [builtIn] : []), installed: installed.vaults }))
}
