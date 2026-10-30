// Gives the standards the provider of `PASSWORD_0_1`: the browser's own Crypto over the built-in vault Account. The
// registry row of that Crypto (`../integrations/builtins/passwords.ts`) is bound to it in
// `../standards/builtin-providers/builtin-connection.ts`, so the person's switch on the row is the switch on the code.
import type { SubsystemContext } from '../registry.js'
import type { BuiltinEnvironment } from '../standards/builtin-providers/environment.js'
import { VAULT_ACCOUNT_NAME, VAULT_ENTRY_ID } from '../integrations/builtins/passwords.js'
import { createPasswordsProvider } from './passwords-provider.js'
import type { VaultAccountRef } from './passwords-provider.js'
import { createVaultAccount, VAULT_ACCOUNT_ID, VAULT_SCHEME } from './vault-account.js'
import type { PasswordVault } from './vault.js'

/** Adds the provider. Throws when the standards have not started. */
export function installPasswordsCode (ctx: SubsystemContext, vault: PasswordVault, now: () => number = Date.now): void {
  const standards = ctx.standards
  if (standards === undefined) throw new Error('the standards have not started')
  const env: BuiltinEnvironment = { now, partiesOf: (context) => standards.router.partiesOf(context), routedApp: () => false }
  const account = createVaultAccount(vault)
  const builtIn: VaultAccountRef = { entryId: VAULT_ENTRY_ID, accountId: VAULT_ACCOUNT_ID, name: VAULT_ACCOUNT_NAME, scheme: VAULT_SCHEME, provider: account }
  // Only the built-in vault is asked here; an installed vault Account joins this list when the wallet service lists the Accounts of the registry.
  standards.providers.add(createPasswordsProvider({ env, accounts: () => [builtIn] }))
}
