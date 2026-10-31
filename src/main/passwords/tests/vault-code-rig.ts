// The password code as the shell has it, with no Electron: the real standards (official registry, router, tracker), the
// provider of PASSWORD_0_1, and the vault Accounts it is given. The built-in vault is a real memory vault behind the real
// Account adapter; another vault is whatever Account a test builds.
import type { Principal } from '../../../broker/policy/principal.js'
import { createStandardsService } from '../../standards/standards-service.js'
import type { StandardsService } from '../../standards/standards-service.js'
import type { BuiltinEnvironment } from '../../standards/builtin-providers/environment.js'
import { PASSWORDS_CODE, VAULT_ACCOUNT_NAME, VAULT_ENTRY_ID } from '../../integrations/builtins/passwords.js'
import { createPasswordCode } from '../password-code.js'
import type { PasswordCode } from '../password-code.js'
import { createPasswordsProvider } from '../passwords-provider.js'
import type { VaultAccountRef } from '../passwords-provider.js'
import { createVaultAccount, VAULT_ACCOUNT_ID, VAULT_SCHEME } from '../vault-account.js'
import { memoryVault } from '../vault.js'
import type { PasswordVault, VaultState } from '../vault.js'

export const SITE = 'https://site.example'
export const OTHER = 'https://other.example'
const never = new AbortController().signal

export interface VaultCodeRig {
  readonly standards: StandardsService
  readonly vault: PasswordVault
  /** The refs the provider asks, built-in vault first; a test adds the vaults of third parties here. */
  readonly refs: VaultAccountRef[]
  readonly code: PasswordCode
  /** One call of PASSWORD_0_1 as `principal` through the internal door. */
  readonly callAs: (principal: Principal, fn: string, args: readonly unknown[]) => Promise<unknown>
}

export function builtInRef (vault: PasswordVault): VaultAccountRef {
  return { entryId: VAULT_ENTRY_ID, accountId: VAULT_ACCOUNT_ID, name: VAULT_ACCOUNT_NAME, scheme: VAULT_SCHEME, provider: createVaultAccount(vault) }
}

export function vaultCodeRig (state: VaultState = 'ready', log: (message: string) => void = () => {}, installed?: () => Promise<readonly VaultAccountRef[]>): VaultCodeRig {
  const standards = createStandardsService({ now: Date.now })
  const vault = memoryVault(state)
  const refs: VaultAccountRef[] = [builtInRef(vault)]
  const env: BuiltinEnvironment = { now: Date.now, partiesOf: (context) => standards.router.partiesOf(context), routedApp: () => false }
  standards.providers.add(createPasswordsProvider({ env, accounts: async () => refs, installed }))
  return {
    standards,
    vault,
    refs,
    code: createPasswordCode(() => standards.router, log),
    callAs: async (principal, fn, args) => await standards.router.callInternal(principal, PASSWORDS_CODE, fn, args, { signal: never })
  }
}
