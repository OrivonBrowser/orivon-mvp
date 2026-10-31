// The built-in Account, made without a question the first time a profile starts. README.md's Design notes say when that is.
import type { Keystore, KeystoreOpening } from './keystore.js'

export const MAIN_ACCOUNT_LABEL = 'Main account'

export type FirstLaunchOutcome =
  /** A private runtime: nothing is made; it signs from the keystore it was lent, if any. */
  | { readonly kind: 'private' }
  /** A test build's account, held in memory. */
  | { readonly kind: 'test-account' }
  /** The profile has a keystore, or a copy of one that could not be used: nothing is made. `opening` says which. */
  | { readonly kind: 'existing', readonly opening: Exclude<KeystoreOpening, 'private' | 'first-start'>, readonly keyring: boolean }
  | { readonly kind: 'created', readonly id: string }
  | { readonly kind: 'needs-setup', readonly reason: 'no-keyring' | 'not-saved' }

export interface FirstLaunchDeps {
  readonly keystore: Keystore
  readonly privateSession: boolean
  /** The recovery phrase a test build asked for. Read only once the start is known not to be private. */
  readonly testPhrase?: () => string | undefined
  readonly log?: (message: string) => void
}

export interface FirstLaunch {
  /** Decides and, on a first start, creates. Every caller gets the one promise, so windows racing to start cannot make two accounts. */
  run: () => Promise<FirstLaunchOutcome>
  /** What `run` decided; undefined until it has. */
  outcome: () => FirstLaunchOutcome | undefined
}

export function createFirstLaunch (deps: FirstLaunchDeps): FirstLaunch {
  const { keystore } = deps
  const log = deps.log ?? ((message: string) => { console.warn(message) })
  let decided: FirstLaunchOutcome | undefined
  let running: Promise<FirstLaunchOutcome> | undefined

  async function decide (): Promise<FirstLaunchOutcome> {
    // First, before the test phrase and before the keystore is looked at: a private runtime is told by the process it is, never by what its keyring is like.
    if (deps.privateSession) return { kind: 'private' }

    const phrase = deps.testPhrase?.()
    if (phrase !== undefined) {
      const made = await keystore.importPhrase({ phrase, label: MAIN_ACCOUNT_LABEL, memoryOnly: true })
      if (made.ok) return { kind: 'test-account' }
      log(`[wallet] the test account was not made: ${made.reason}`)
    }

    const opening = await keystore.open()
    if (opening === 'private') return { kind: 'private' }
    // hasKeyring opens no seal and raises no prompt, so a profile whose keyring is gone can say so before the first signature.
    if (opening !== 'first-start') return { kind: 'existing', opening, keyring: await keystore.hasKeyring() }
    if (!await keystore.hasKeyring()) return { kind: 'needs-setup', reason: 'no-keyring' }
    const made = await keystore.create({ label: MAIN_ACCOUNT_LABEL })
    if (made.ok) return { kind: 'created', id: made.account.id }
    log(`[wallet] the first account was not made: ${made.reason}`)
    return { kind: 'needs-setup', reason: made.reason === 'no-keyring' ? 'no-keyring' : 'not-saved' }
  }

  return {
    run: async () => {
      running ??= decide().then((outcome) => {
        decided = outcome
        return outcome
      })
      return await running
    },
    outcome: () => decided
  }
}
