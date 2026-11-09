// What the keystore says of itself and takes in: the types of `keystore.ts`, apart so that the class stays one thing.
import type { EntropyBits } from '../../wallet/keys/mnemonic.js'
import type { StoreProblem } from '../integrations/stored-file.js'
import type { SafeStorageLike } from '../keyring/seed-store.js'

/** What a caller may know of an account: never the seal and never the phrase. */
export interface KeystoreAccountInfo {
  readonly id: string
  readonly label: string
  readonly createdAt: number
  readonly words: number
  readonly backedUp: boolean
  /** The keyring would not open it the last time it was asked. */
  readonly locked: boolean
  /** Kept in the file; false for an account that lives in memory until the process ends. */
  readonly persisted: boolean
}

/** What opening found: nothing yet, a keystore, a copy of one that was set aside earlier (the file itself is gone), or a file it could not use and left alone. */
export type KeystoreOpening = 'private' | 'first-start' | 'existing' | 'set-aside' | 'unreadable'

/**
 * Why the file is left as it is. `form`: it is there and is not one this version reads (a newer version wrote it, a cut or an edit left it); `copy` names the
 * copy kept beside it, and is missing when none could be made. `read`: it could not be read at all.
 */
export interface KeystoreBlock {
  readonly cause: 'form' | 'read'
  readonly copy?: string
}

export type KeystoreRefusal = 'private-session' | 'no-keyring' | 'unreadable-file' | 'too-many' | 'too-many-kept' | 'too-large' | 'invalid-phrase' | 'invalid-label' | 'not-saved' | 'unknown-account'
export type CreateResult = { readonly ok: true, readonly account: KeystoreAccountInfo } | { readonly ok: false, readonly reason: KeystoreRefusal }
export type RemoveOutcome = { readonly ok: true } | { readonly ok: false, readonly reason: KeystoreRefusal }
export type PhraseResult = { readonly ok: true, readonly phrase: string } | { readonly ok: false, readonly reason: 'private-session' | 'unknown-account' | 'locked' }

export interface KeystoreOptions {
  /** `<userData>/wallet`. */
  readonly dir: string
  readonly storage: SafeStorageLike
  /** A private runtime creates and imports nothing and copies no key material into its directory: it refuses every change. With no `borrowedFrom` it reads no file and reveals nothing. */
  readonly privateSession: boolean
  /** A private runtime's way to sign: the opening profile's keystore file, handed over by the process that opened it. It is read and never written, set aside or sealed anew, and only a private runtime may be given one. It is read again whenever the profile changes it, and holds no account the profile no longer does. */
  readonly borrowedFrom?: string
  readonly platform?: NodeJS.Platform
  readonly log?: (message: string) => void
  /** Told, for a report, when the file keeps accounts this build does not list. Fixed words and a code; the counts are in `detail`, which reaches the log only. */
  readonly noteProblem?: (problem: StoreProblem) => void
  readonly now?: () => number
  readonly newId?: () => string
  readonly newPhrase?: (bits: EntropyBits) => string
}
