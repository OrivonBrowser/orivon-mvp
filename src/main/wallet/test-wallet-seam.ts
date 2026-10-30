// Test builds only: the recovery phrase of an account that lives in memory, so an end-to-end run, which has no OS
// keyring, can have an Account that works without the one a person gets at first launch; and a hook a spec reads the
// accounts through. Gated on the compiled-in flag of the developer grant, so an ordinary build carries none of it and an
// environment variable alone does nothing.
import type { FirstLaunchOutcome } from './first-launch-account.js'
import type { Keystore, KeystoreAccountInfo } from './keystore.js'

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

export interface DevWalletHook {
  /** The accounts this process holds, without a phrase or a seal. */
  accounts: () => readonly KeystoreAccountInfo[]
  /** What the first start decided; undefined until it has. */
  outcome: () => FirstLaunchOutcome | undefined
}

declare global {
  var __orivonDevWallet: DevWalletHook | undefined
}

/** The phrase a test build asked for, or undefined: an ordinary build, or a variable that is unset or empty. */
export function testWalletPhrase (env: NodeJS.ProcessEnv = process.env): string | undefined {
  if (!SEAM_ENABLED) return undefined
  const phrase = env['ORIVON_TEST_WALLET_MNEMONIC']
  return phrase === undefined || phrase.trim() === '' ? undefined : phrase
}

/** Puts the hook on `globalThis` in a build that carries the seam. */
export function exposeWalletForTests (keystore: Keystore, outcome: () => FirstLaunchOutcome | undefined): void {
  if (!SEAM_ENABLED) return
  globalThis.__orivonDevWallet = { accounts: () => keystore.list(), outcome }
}
