// The rows the saved-login store brings to the registry: the Account that holds the logins, and the Crypto that answers
// `PASSWORD_0_1` over the vault Accounts. The Account is named for what the person reads in the chooser.
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'
import { ORIVON_MARK } from './marks.js'

export const PASSWORDS_CODE = 'PASSWORD_0_1'
export const VAULT_ENTRY_ID = 'builtin:saved-passwords'
export const PASSWORDS_CRYPTO_ID = 'builtin:passwords'
/** The provider that answers for `PASSWORDS_CRYPTO_ID`, named by its row (`NewBuiltIn.provider`). */
export const PASSWORDS_PROVIDER_ID = 'builtin-passwords'
export const VAULT_ACCOUNT_NAME = 'Saved passwords (this computer)'
/** What the Account keeps, in the words of its card in the wallet and of its row in the Integrations page. */
export const VAULT_ACCOUNT_WORDS = 'Saved passwords'

export const passwordsSource = (): readonly NewBuiltIn[] => [
  { builtIn: true, id: VAULT_ENTRY_ID, type: 'account', key: 'account', name: VAULT_ACCOUNT_NAME, note: VAULT_ACCOUNT_WORDS, icon: ORIVON_MARK, installedAt: 0 },
  { builtIn: true, id: PASSWORDS_CRYPTO_ID, type: 'crypto', key: PASSWORDS_CODE, name: 'Orivon passwords', provides: [PASSWORDS_CODE], icon: ORIVON_MARK, provider: PASSWORDS_PROVIDER_ID, installedAt: 0 }
]
