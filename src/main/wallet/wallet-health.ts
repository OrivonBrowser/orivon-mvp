// What the built-in Account says of itself to the Health view and the Available networks popup. Electron-free: the
// subsystem publishes where the facts are read, and the registry's health asks when it is asked about the row.
import type { FirstLaunchOutcome } from './first-launch-account.js'
import type { KeystoreAccountInfo } from './keystore.js'

export type AccountHealth =
  | { readonly status: 'working' | 'starting' }
  | { readonly status: 'needs-setup', readonly reason: string }

export interface WalletFacts {
  /** What the first start decided; undefined until it has. */
  readonly outcome: FirstLaunchOutcome | undefined
  readonly accounts: readonly Pick<KeystoreAccountInfo, 'locked' | 'persisted'>[]
  /** How many saved accounts the keystore file keeps that this version cannot use (`Keystore.unusableCount`): not the repeats, the accounts past the limit or the values that are no account. */
  readonly kept?: number
  /** Why the keystore file is left as it is (`Keystore.blocked`), when it is. */
  readonly blocked?: 'form' | 'read'
  /** Whether a copy of the keystore file was kept beside it (`Keystore.blocked().copy`); only a `true` lets the words say one was. */
  readonly copied?: boolean
}

export const NO_KEYRING_WORDS = 'no OS keyring'
const NOT_SAVED_WORDS = 'the account could not be saved'
const LOCKED_WORDS = 'the OS keyring is locked'
const UNREADABLE_WORDS = 'the saved accounts could not be read'
const BLOCKED_FORM_WORDS = 'the file of saved accounts is not one this version of Orivon can read, so it was left as it is and a copy was kept; open the Wallet page to set it aside and start again, or use the version of Orivon that wrote it'
const BLOCKED_FORM_NO_COPY_WORDS = 'the file of saved accounts is not one this version of Orivon can read, so it was left as it is, and no copy of it could be kept, so do not delete it; open the Wallet page to set it aside and start again, or use the version of Orivon that wrote it; if setting it aside fails, check that the wallet folder of your profile can be written'
const BLOCKED_READ_WORDS = 'the file of saved accounts could not be read, so it was left as it is. Restart Orivon; if this stays, check that wallet/keystore.json in your profile folder can be opened'
const keptWords = (kept: number): string => `the saved accounts could not be read by this version of Orivon (${String(kept)} kept as they are)`

/** The Account's health from the facts. A private runtime makes no account: it works unless every account it was lent reads locked. */
export function accountHealth (facts: WalletFacts): AccountHealth {
  const { outcome, accounts } = facts
  if (outcome === undefined) return { status: 'starting' }
  if (facts.blocked !== undefined) return { status: 'needs-setup', reason: facts.blocked === 'form' ? (facts.copied === true ? BLOCKED_FORM_WORDS : BLOCKED_FORM_NO_COPY_WORDS) : BLOCKED_READ_WORDS }
  if (outcome.kind === 'private') return accounts.length > 0 && accounts.every((account) => account.locked) ? { status: 'needs-setup', reason: LOCKED_WORDS } : { status: 'working' }
  if (outcome.kind === 'existing' && !outcome.keyring && accounts.some((account) => account.persisted)) return { status: 'needs-setup', reason: NO_KEYRING_WORDS }
  if (accounts.length > 0) return accounts.every((account) => account.locked) ? { status: 'needs-setup', reason: LOCKED_WORDS } : { status: 'working' }
  switch (outcome.kind) {
    case 'needs-setup': return { status: 'needs-setup', reason: outcome.reason === 'no-keyring' ? NO_KEYRING_WORDS : NOT_SAVED_WORDS }
    case 'existing':
      if (outcome.opening !== 'existing') return { status: 'needs-setup', reason: UNREADABLE_WORDS }
      return (facts.kept ?? 0) > 0 ? { status: 'needs-setup', reason: keptWords(facts.kept ?? 0) } : { status: 'working' }
    default: return { status: 'working' }
  }
}

export interface WalletHealth {
  account: () => AccountHealth
  onChange: (listener: () => void) => () => void
  /** Says where the facts are read. Until then the Account works. */
  publish: (read: () => WalletFacts) => void
  /** The facts may have changed. */
  changed: () => void
}

export function createWalletHealth (): WalletHealth {
  let read: (() => WalletFacts) | undefined
  const listeners = new Set<() => void>()
  return {
    account: () => read === undefined ? { status: 'working' } : accountHealth(read()),
    onChange: (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    publish: (source) => { read = source },
    changed: () => {
      for (const listener of [...listeners]) {
        try {
          listener()
        } catch (error) {
          console.warn(`[wallet] a health listener failed: ${String(error)}`)
        }
      }
    }
  }
}

/** The one this process's registry reads. */
export const walletHealth: WalletHealth = createWalletHealth()
