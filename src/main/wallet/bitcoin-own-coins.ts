// The coins the wallet's Bitcoin Crypto can spend for one address the person gave: the coins of that receive address and of the change
// address at the same index, which is where its change goes. A coin still in the pool is not offered, and neither is one anywhere else.
// The bitcoin: link and a payment read them the same way, so a payment's change is spendable by the next.
import { PAYMENTS_PRINCIPAL } from '../../broker/policy/principal.js'
import { createBtcCrypto } from '../../wallet/btc/btc-crypto.js'
import { btcPath, parseBtcPath, schemeOfPurpose } from '../../wallet/btc/btc-paths.js'
import type { CryptoProvider } from '../../wallet/crypto.js'
import type { Session } from './wallet-session.js'
import type { WalletService } from './wallet-service.js'

/** The receive address and the change address beside it: the only two the Crypto spends from. */
const OWN_ADDRESSES = 2

export interface OwnCoin { readonly txid: string, readonly index: number, readonly sats: number, readonly address: string }

/** The receive address of the session's index and the change address beside it, spelled as the Crypto spells them. */
export async function ownAddresses (session: Pick<Session, 'address' | 'account' | 'text'>, crypto: Pick<CryptoProvider, 'addressFromKey'>): Promise<readonly string[] | null> {
  const parts = parseBtcPath(session.address.path)
  if (parts === null) return null
  const change = await session.account.accountGetKey(session.address.accountId, { scheme: schemeOfPurpose(parts.purpose), path: btcPath({ ...parts, chain: 1 }) }).catch(() => null)
  const address = change?.ok === true ? await crypto.addressFromKey(change.publicKey, { path: btcPath({ ...parts, chain: 1 }), ...(session.address.format === undefined ? {} : { format: session.address.format }) }) : null
  return address === null ? null : [session.text, address]
}

const isCoin = (value: unknown): value is { txid: string, index: number, sats: number, height: number | null } =>
  typeof value === 'object' && value !== null && typeof (value as OwnCoin).txid === 'string' && Number.isSafeInteger((value as OwnCoin).index) && Number.isSafeInteger((value as OwnCoin).sats)

/** The confirmed coins of the addresses. A coin still in the pool is not spent: its payer can still take it back. */
export async function confirmedCoinsOf (addresses: readonly string[], net: (fn: string, args: readonly unknown[]) => Promise<unknown>): Promise<OwnCoin[]> {
  const coins: OwnCoin[] = []
  for (const address of addresses.slice(0, OWN_ADDRESSES)) {
    const found = await net('getUTXOs', [address])
    if (!Array.isArray(found)) continue
    for (const coin of found) if (isCoin(coin) && coin.height !== null) coins.push({ txid: coin.txid, index: coin.index, sats: coin.sats, address })
  }
  return coins
}

const speller = createBtcCrypto({ publicKey: async () => null, getTransaction: async () => { throw new Error('this Crypto only spells addresses here') } })

/** The receive address and the change address the wallet pays Bitcoin from, or null when the wallet cannot name them. */
export function paymentsOwnBitcoin (service: Pick<WalletService, 'siteAddress' | 'accountOf'>): () => Promise<readonly string[] | null> {
  return async () => {
    const found = await service.siteAddress(PAYMENTS_PRINCIPAL, 'BTC_0_1').catch(() => null)
    if (found === null || !found.ok) return null
    const account = service.accountOf(found.address.accountEntryId)
    if (account === undefined) return null
    const { address } = found
    const key = await account.accountGetKey(address.accountId, { scheme: address.scheme, path: address.path }).catch(() => null)
    if (key === null || !key.ok) return null
    const text = await speller.addressFromKey(key.publicKey, { path: address.path, ...(address.format === undefined ? {} : { format: address.format }) }).catch(() => null)
    return text === null ? null : await ownAddresses({ address, account, text }, speller).catch(() => null)
  }
}

/**
 * A fresh address of the Account and list the wallet pays Bitcoin from, with the path it is derived at: an index no caller or group holds, kept
 * before it is returned and listed for the balance, which reads it wherever its index lies. Null when the wallet cannot name one, and then nothing was handed out that a caller could use.
 */
export function paymentsFreshBitcoin (service: Pick<WalletService, 'freshAddress' | 'accountOf'>): () => Promise<{ readonly address: string, readonly path: string } | null> {
  return async () => {
    const found = await service.freshAddress(PAYMENTS_PRINCIPAL, 'BTC_0_1').catch(() => null)
    if (found === null || !found.ok) return null
    const { address } = found
    const account = service.accountOf(address.accountEntryId)
    if (account === undefined) return null
    const key = await account.accountGetKey(address.accountId, { scheme: address.scheme, path: address.path }).catch(() => null)
    if (key === null || !key.ok) return null
    const text = await speller.addressFromKey(key.publicKey, { path: address.path, ...(address.format === undefined ? {} : { format: address.format }) }).catch(() => null)
    return text === null ? null : { address: text, path: address.path }
  }
}

/**
 * The addresses a payment spends from, given the receive address the wallet pays from: that address and its change address. A wallet that
 * cannot name the change address leaves the receive address alone, never a guess.
 */
export function paymentsBitcoinAddresses (service: Pick<WalletService, 'siteAddress' | 'accountOf'>): (receive: string) => Promise<readonly string[]> {
  const own = paymentsOwnBitcoin(service)
  return async (receive) => {
    const pair = await own()
    return pair !== null && pair[0] === receive ? pair : [receive]
  }
}
