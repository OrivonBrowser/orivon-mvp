// The address an Account's key has at an index of a wallet code, spelled as the code's Crypto spells it. The popover and
// the balance reads need the person's own addresses, and only the Account knows a public key: this asks it for the key at
// the path of the first usable list and hands the key to the Crypto.
import type { AccountProvider } from '../../wallet/account.js'
import type { HoldingSource } from './holdings.js'
import { BTC_SPELLING } from '../../wallet/btc/btc-code.js'
import type { CoreCrypto } from '../../wallet/crypto.js'
import { ETH_SPELLING } from '../../wallet/eth/eth-code.js'
import { pathForIndex } from '../../wallet/key-list.js'
import { NOSTR_SPELLING } from '../../wallet/nostr/nostr-code.js'
import { compatibleAccounts, listVerdicts } from '../../wallet/triage.js'
import type { TriageSources } from '../../wallet/triage.js'

export type WalletCode = 'ETH_0_1' | 'BTC_0_1' | 'NOSTR_0_1'
export const WALLET_CODES: readonly WalletCode[] = ['ETH_0_1', 'BTC_0_1', 'NOSTR_0_1']

/** The Cryptos only spell an address here: none of them reads the network or asks an Account to sign. */
const unused = async (): Promise<never> => { throw new Error('this Crypto only spells addresses here') }
const SPELLERS: Readonly<Record<WalletCode, Pick<CoreCrypto, 'addressFromKey'>>> = {
  ETH_0_1: ETH_SPELLING,
  BTC_0_1: BTC_SPELLING,
  NOSTR_0_1: NOSTR_SPELLING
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
export function createDeriver (sources: TriageSources, ref: AccountRef, provider: AccountProvider): (code: WalletCode, index: number) => Promise<HoldingSource | null> {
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
      const format = list.list.format === undefined ? {} : { format: list.list.format }
      const address = await SPELLERS[code].addressFromKey(key.publicKey, { path, ...format })
      return address === null ? null : { path, address, ...format }
    } catch {
      return null
    }
  }
}
