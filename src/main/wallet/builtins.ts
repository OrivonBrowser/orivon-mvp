// The built-in Account as the registry lists it: one row, in the Account list, beside the ones a site offers.
import type { NewBuiltIn } from '../../integrations/registry-edit.js'

export const MNEMONIC_ACCOUNT_ID = 'builtin:orivon-mnemonic'
/** What the person reads on its card and in its page. */
export const MNEMONIC_ACCOUNT_NAME = 'Main account (this computer)'

/**
 * A new row of the Account type answers 'Allow in private windows' with no (`allowedInPrivateWindows`), so a private session
 * lists it only when the person turned that switch on in a normal window.
 */
export const accountSource = (): readonly NewBuiltIn[] => [
  { builtIn: true, id: MNEMONIC_ACCOUNT_ID, type: 'account', key: 'account', name: MNEMONIC_ACCOUNT_NAME, installedAt: 0 }
]
