// The address an Account's key has at an index of a wallet code, spelled as the code's active Crypto spells it. The popover and
// the balance reads need the person's own addresses, and only the Account knows a public key: this asks it for the key at
// the path of the first usable list and hands the key to the Crypto.
import type { AccountProvider } from '../../wallet/account.js'
import type { HoldingSource } from './holdings.js'
import { pathForIndex } from '../../wallet/key-list.js'
import { compatibleAccounts, listVerdicts } from '../../wallet/triage.js'
import type { TriageSources } from '../../wallet/triage.js'
import type { WalletService } from './wallet-service.js'

export type WalletCode = 'ETH_0_1' | 'BTC_0_1' | 'NOSTR_0_1'
export const WALLET_CODES: readonly WalletCode[] = ['ETH_0_1', 'BTC_0_1', 'NOSTR_0_1']

export interface AccountRef {
  readonly entryId: string
  readonly accountId: string
}

/** The codes `ref` serves under the sources as they are now. */
export function codesServedBy (sources: TriageSources, ref: AccountRef): WalletCode[] {
  return WALLET_CODES.filter((code) => compatibleAccounts(sources, code).some((found) => found.offer.entryId === ref.entryId && found.offer.summary.id === ref.accountId))
}

/** `null` where there is no address to read: a code the account does not serve, a path the list cannot fill. Rejects where there is one and it was not read (the Account gave no key, no Crypto spelled it), so that no sum leaves it out unsaid. */
export function createDeriver (sources: TriageSources, ref: AccountRef, provider: AccountProvider, speller: WalletService['speller']): (code: WalletCode, index: number) => Promise<HoldingSource | null> {
  return async (code, index) => {
    const account = compatibleAccounts(sources, code).find((found) => found.offer.entryId === ref.entryId && found.offer.summary.id === ref.accountId)
    if (account === undefined) return null
    const list = listVerdicts(sources, code, account).find((verdict) => verdict.ok)
    if (list === undefined || !list.ok) return null
    const path = pathForIndex(list.template, index)
    if (path === null) return null
    const scheme = (list.descriptor ?? account.descriptor).algorithm.scheme
    const key = await provider.accountGetKey(ref.accountId, { scheme, path })
    if (!key.ok) throw new Error('the account gave no key')
    const format = list.list.format === undefined ? {} : { format: list.list.format }
    const address = await speller(code)?.addressFromKey(key.publicKey, { path, ...format }) ?? null
    if (address === null) throw new Error('the key was not spelled')
    return { path, address, ...format }
  }
}
