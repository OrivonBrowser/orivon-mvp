// The address an Account's key has at an index of a wallet code, spelled as the code's Crypto spells it. The popover and
// the balance reads need the person's own addresses, and only the Account knows a public key: this asks it for the key at
// the path of the first usable list and hands the key to the Crypto.
import type { AccountProvider } from '../../wallet/account.js'
import { createBtcCrypto } from '../../wallet/btc/btc-crypto.js'
import type { CryptoProvider } from '../../wallet/crypto.js'
import { createEthCrypto } from '../../wallet/eth/eth-crypto.js'
import { pathForIndex } from '../../wallet/key-list.js'
import { createNostrCrypto } from '../../wallet/nostr/nostr-crypto.js'
import { compatibleAccounts, listVerdicts } from '../../wallet/triage.js'
import type { TriageSources } from '../../wallet/triage.js'

export type WalletCode = 'ETH_0_1' | 'BTC_0_1' | 'NOSTR_0_1'
export const WALLET_CODES: readonly WalletCode[] = ['ETH_0_1', 'BTC_0_1', 'NOSTR_0_1']

/** The Cryptos only spell an address here: none of them reads the network or asks an Account to sign. */
const unused = async (): Promise<never> => { throw new Error('this Crypto only spells addresses here') }
const SPELLERS: Readonly<Record<WalletCode, CryptoProvider>> = {
  ETH_0_1: createEthCrypto({ net: unused }),
  BTC_0_1: createBtcCrypto({ publicKey: async () => null, getTransaction: unused }),
  NOSTR_0_1: createNostrCrypto()
}

export interface AccountRef {
  readonly entryId: string
  readonly accountId: string
}

/** The codes `ref` serves under the sources as they are now. */
export function codesServedBy (sources: TriageSources, ref: AccountRef): WalletCode[] {
  return WALLET_CODES.filter((code) => compatibleAccounts(sources, code).some((found) => found.offer.entryId === ref.entryId && found.offer.summary.id === ref.accountId))
}

/** `null` for a code the account does not serve, a path the list cannot fill, a key the Account will not give and a key the code cannot spell. */
export function createDeriver (sources: TriageSources, ref: AccountRef, provider: AccountProvider): (code: WalletCode, index: number) => Promise<string | null> {
  return async (code, index) => {
    const account = compatibleAccounts(sources, code).find((found) => found.offer.entryId === ref.entryId && found.offer.summary.id === ref.accountId)
    if (account === undefined) return null
    const list = listVerdicts(sources, code, account).find((verdict) => verdict.ok)
    if (list === undefined || !list.ok) return null
    const path = pathForIndex(list.template, index)
    if (path === null) return null
    const scheme = (list.descriptor ?? account.descriptor).algorithm.scheme
    try {
      const key = await provider.accountGetKey(ref.accountId, { scheme, path })
      if (!key.ok) return null
      return await SPELLERS[code].addressFromKey(key.publicKey, { path, ...(list.list.format === undefined ? {} : { format: list.list.format }) })
    } catch {
      return null
    }
  }
}
