// Transcribed from docs/architecture/integrations.md, section "What a manifest may declare".
//
// account-descriptors.ts - The Account integration and the Account document it lists
//
// Held in its own file so integrations.ts stays under the source-size limit;
// `Integration` there is the union that lists `AccountIntegration`.

import type { IntegrationBase } from './integrations.js'
import type { StandardCode } from './standards.js'

/** What an Account's algorithm is, in the words of the Account document. */
export interface AccountAlgorithm {
  readonly mode: string
  readonly scheme: string
  readonly capabilities: readonly string[]
}

/** Where an Account's key lives and which paths it can derive. */
export interface AccountKey {
  /** Which paths the Account can derive, in the grammar of the Account document (`m/44'/60'/0'/0/{0-*}`). */
  readonly keyList: readonly string[]
  /** Where the secret lives: on this computer, on a device, or somewhere else. */
  readonly held: 'here' | 'device' | 'elsewhere'
  /** With `held: 'elsewhere'`, the one network code the Account reaches the key through. */
  readonly transport?: StandardCode
}

/** The chain an Account signs for and the largest payload it signs. */
export interface AccountContext {
  readonly chain?: string
  readonly network?: string
  /** The largest payload, in bytes, the Account will sign. */
  readonly maxPayloadSize: number
}

/**
 * One kind of key an Account holds and what it can do with it. The words
 * for `mode`, `scheme` and `capabilities` are the Account document's.
 */
export interface AccountDescriptor {
  readonly algorithm: AccountAlgorithm
  readonly key: AccountKey
  readonly context: AccountContext
}

/** Keys held and signing done, for what the descriptors list. */
export interface AccountIntegration extends IntegrationBase {
  readonly type: 'account'
  readonly descriptors: readonly AccountDescriptor[]
}
