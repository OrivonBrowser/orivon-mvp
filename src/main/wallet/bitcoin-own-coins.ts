// The coins the wallet's Bitcoin Crypto can spend for one address the person gave: the coins of that receive address and of the change
// address at the same index, which is where its change goes. A coin still in the pool is not offered, and neither is one anywhere else.
// The bitcoin: link and a payment read them the same way, so a payment's change is spendable by the next.
import { PAYMENTS_PRINCIPAL } from '../../broker/policy/principal.js'
import { MAX_OWN_INDEXES } from '../../wallet/address-groups.js'
import { createBtcCrypto } from '../../wallet/btc/btc-crypto.js'
import { btcPath, parseBtcPath, schemeOfPurpose } from '../../wallet/btc/btc-paths.js'
import type { CryptoProvider } from '../../wallet/crypto.js'
import type { SiteAddress } from '../../wallet/triage.js'
import type { Session } from './wallet-session.js'
import type { FreshAddressRefusal, WalletService } from './wallet-service.js'

/** The receive address and the change address beside it: the only two the Crypto spends from. */
const OWN_ADDRESSES = 2

/** A fresh address with the path it is derived at, or the words of why the wallet gave none. */
export type FreshBitcoin = { readonly ok: true, readonly address: string, readonly path: string } | { readonly ok: false, readonly reason: string }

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

/** What the person's log says of each reason the wallet gave no fresh address. */
const FRESH_REFUSALS: Readonly<Record<FreshAddressRefusal, string>> = {
  'too-many': `the wallet already keeps ${String(MAX_OWN_INDEXES)} addresses of its own for refunds, the most its balance reads`,
  exhausted: 'the wallet has no unused address index left',
  unwritable: 'the wallet could not save the address it was giving, so it gave none',
  'no-index': 'the wallet has no address index it can give',
  'no-crypto': 'no Bitcoin Crypto is on',
  'no-account': 'no Account serves Bitcoin',
  'account-unavailable': 'the Account the payments use is not available',
  'no-list': 'the Account has no address list for Bitcoin',
  'list-unavailable': 'the address list the payments use is not available',
  unproven: 'the new address could not be derived',
  stopped: 'the wallet was asked to stop before it kept the address',
  moved: 'the wallet\'s next address index was taken by another address each time it tried'
}

/**
 * A fresh address of the Account and list the wallet pays Bitcoin from, with the path it is derived at: an index no caller or group holds, kept
 * before it is returned and listed for the balance, which reads it wherever its index lies. The address is derived and spelled, and `accept` has
 * judged it, before the wallet keeps the index, so an address that cannot be made or cannot be used takes none; an `AbortSignal` that has fired by then
 * takes none either. Not an address, and the words of why, when the wallet cannot name one.
 */
export function paymentsFreshBitcoin (service: Pick<WalletService, 'freshAddress' | 'accountOf'>): (accept: (candidate: { readonly address: string, readonly path: string }) => string | undefined, signal: AbortSignal) => Promise<FreshBitcoin> {
  return async (accept, signal) => {
    let judged: FreshBitcoin | undefined
    const prove = async (address: SiteAddress): Promise<boolean> => {
      // Each attempt is judged on its own: a proof that ends before it judges leaves nothing of the attempt before it.
      judged = undefined
      const account = service.accountOf(address.accountEntryId)
      if (account === undefined) { judged = { ok: false, reason: 'the Account that answers for Bitcoin is not available' }; return false }
      const key = await account.accountGetKey(address.accountId, { scheme: address.scheme, path: address.path }).catch(() => null)
      if (key === null || !key.ok) { judged = { ok: false, reason: 'the Account would not give the key of the new address' }; return false }
      const text = await speller.addressFromKey(key.publicKey, { path: address.path, ...(address.format === undefined ? {} : { format: address.format }) }).catch(() => null)
      if (text === null) { judged = { ok: false, reason: 'the new address could not be spelled' }; return false }
      const refusal = accept({ address: text, path: address.path })
      judged = refusal === undefined ? { ok: true, address: text, path: address.path } : { ok: false, reason: refusal }
      return refusal === undefined
    }
    const found = await service.freshAddress(PAYMENTS_PRINCIPAL, 'BTC_0_1', { prove, signal }).catch(() => null)
    if (found === null) return { ok: false, reason: 'the wallet could not be asked for an address' }
    if (!found.ok) return found.reason === 'unproven' && judged?.ok === false ? judged : { ok: false, reason: FRESH_REFUSALS[found.reason] }
    return judged?.ok === true && judged.path === found.address.path ? judged : { ok: false, reason: FRESH_REFUSALS.unproven }
  }
}

/**
 * What a payment can spend: the confirmed coins of the receive address the wallet pays from and of the change address beside it, the only two the Crypto
 * builds from. A coin anywhere else, at an own address a refund went to, is the person's and is not in this sum. Undefined when the two addresses cannot be
 * named or read, which is no holding and never zero.
 */
export function paymentsSpendableBitcoin (service: Pick<WalletService, 'siteAddress' | 'accountOf'>, net: (origin: string) => ((fn: string, args: readonly unknown[]) => Promise<unknown>) | undefined): (origin: string) => Promise<bigint | undefined> {
  return async (origin) => {
    const read = net(origin)
    const pair = read === undefined ? null : await paymentsOwnBitcoin(service)()
    if (read === undefined || pair === null) return undefined
    const coins = await confirmedCoinsOf(pair, read)
    return coins.reduce((sum, coin) => sum + BigInt(coin.sats), 0n)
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
