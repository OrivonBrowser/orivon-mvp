// Transcribed from docs/architecture/integrations.md, section "What a manifest may declare".
//
// wallet-integrations.ts - The integrations a wallet is made of, but the Account: Cryptos, Address lists and payments
//
// Held in its own file so integrations.ts stays under the source-size limit;
// `Integration` there is the union that lists them.

import type { IntegrationBase } from './integrations.js'
import type { StandardCode } from './standards.js'

/** The one implementation of each crypto code it lists. */
export interface CryptoIntegration extends IntegrationBase {
  readonly type: 'crypto'
  readonly codes: readonly StandardCode[]
}

/** One path an Address list derives at. */
export interface AddressListPath {
  /** The crypto code whose addresses it lists: one of the list's `codes`, each named at most once. */
  readonly code: StandardCode
  /** The derivation path, with exactly one `{i}` the browser puts the index in. */
  readonly pathTemplate: string
  /** The spelling of the coin's key, when the coin has several. */
  readonly format?: string
}

/** Addresses for a crypto code, with no keys of its own. */
export interface AddressListIntegration extends IntegrationBase {
  readonly type: 'address-list'
  readonly codes: readonly StandardCode[]
  /**
   * What the list answers, for one hosted as `data`: the browser reads each
   * path from here and runs no code of the list. Required with
   * `hosting: 'data'`, which names no `entry`, and refused with any other
   * hosting.
   */
  readonly paths?: readonly AddressListPath[]
}

/** The payment legs it carries, each a kind and the two coins it goes between: `atomic-swap:<from>><to>`. */
export interface PaymentIntegration extends IntegrationBase {
  readonly type: 'payment'
  readonly legs: readonly string[]
}
