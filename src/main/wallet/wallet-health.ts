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
}

export const NO_KEYRING_WORDS = 'no OS keyring'
const NOT_SAVED_WORDS = 'the account could not be saved'
const LOCKED_WORDS = 'the OS keyring is locked'
const UNREADABLE_WORDS = 'the saved accounts could not be read'

/** The Account's health from the facts. A private runtime makes no account: it works unless every account it was lent reads locked. */
export function accountHealth (facts: WalletFacts): AccountHealth {
  const { outcome, accounts } = facts
  if (outcome === undefined) return { status: 'starting' }
  if (outcome.kind === 'private') return accounts.length > 0 && accounts.every((account) => account.locked) ? { status: 'needs-setup', reason: LOCKED_WORDS } : { status: 'working' }
  if (outcome.kind === 'existing' && !outcome.keyring && accounts.some((account) => account.persisted)) return { status: 'needs-setup', reason: NO_KEYRING_WORDS }
  if (accounts.length > 0) return accounts.every((account) => account.locked) ? { status: 'needs-setup', reason: LOCKED_WORDS } : { status: 'working' }
  switch (outcome.kind) {
    case 'needs-setup': return { status: 'needs-setup', reason: outcome.reason === 'no-keyring' ? NO_KEYRING_WORDS : NOT_SAVED_WORDS }
    case 'existing': return outcome.opening === 'existing' ? { status: 'working' } : { status: 'needs-setup', reason: UNREADABLE_WORDS }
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
