// The coins the wallet's Bitcoin Crypto can spend for the payments: the coins of the receive address the person pays from and of the change
// address at the same index, which is where its change goes, and the coins at the addresses the wallet took for the person's own receiving
// (a Boltz refund's). A coin still in the pool is not offered, and neither is one anywhere else, or one beyond what a single payment can
// prove and fit. The holdings and the executor read them the same way, so the planner counts no coin that one build cannot prove or fit (the network fee is not reserved).
import { PAYMENTS_PRINCIPAL } from '../../broker/policy/principal.js'
import { MAX_OWN_INDEXES } from '../../wallet/address-groups.js'
import { buildableCoins } from '../../wallet/btc/btc-build.js'
import { createBtcCrypto } from '../../wallet/btc/btc-crypto.js'
import { BTC_CODE } from '../../wallet/btc/btc-address-lists.js'
import { btcPath, parseBtcPath, schemeOfPurpose } from '../../wallet/btc/btc-paths.js'
import type { CryptoProvider } from '../../wallet/crypto.js'
import type { SiteAddress } from '../../wallet/triage.js'
import { inPool } from './balances.js'
import { MNEMONIC_ACCOUNT_ID } from './builtins.js'
import type { Session } from './wallet-session.js'
import type { FreshAddressRefusal, WalletService } from './wallet-service.js'

/** The receive address and the change address beside it, then at most one receive address for each index the wallet took for the person's own receiving. */
const MAX_PAYMENT_ADDRESSES = 2 + MAX_OWN_INDEXES

/** The receive address and the change address: a payment is built from these before anything else, so their reads must not fail unnoticed. */
const PAYING_ADDRESSES = 2

/**
 * Reads of the node a payment's coins may be waiting on at once. The browser's own calls on a code share a limit of 16 in flight whichever site they serve
 * (`USE_LIMITS.inFlightPerCode`), so a read of this width leaves room for the payment reads of three other sites at the same moment.
 */
export const COIN_READ_WIDTH = 4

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

/**
 * The confirmed coins of the addresses that one payment can be built from (`buildableCoins`). A coin still in the pool is not spent: its payer can
 * still take it back. The first address is read alone, so a node that cannot answer is found out by one read. The first two addresses are the
 * paying address and its change address, and a read of either that fails fails the whole read, which is no holding and never zero. A refund
 * address that cannot be read, because the node did not answer or the browser's limit on reads was reached, holds nothing here: a smaller sum
 * is the safe direction, and a Bitcoin payment that needs the coin is refused at the check of the executor.
 */
export async function confirmedCoinsOf (addresses: readonly string[], net: (fn: string, args: readonly unknown[]) => Promise<unknown>): Promise<OwnCoin[]> {
  const read = async (address: string): Promise<OwnCoin[]> => {
    const found = await net('getUTXOs', [address])
    return Array.isArray(found) ? found.flatMap((coin): OwnCoin[] => isCoin(coin) && coin.height !== null ? [{ txid: coin.txid, index: coin.index, sats: coin.sats, address }] : []) : []
  }
  const listed = addresses.slice(0, MAX_PAYMENT_ADDRESSES)
  const [first, ...rest] = listed
  if (first === undefined) return []
  const coins = await read(first)
  const settled = await inPool(rest.map((address, at) => ({ address, paying: at + 1 < PAYING_ADDRESSES })), COIN_READ_WIDTH, async ({ address, paying }) => paying ? await read(address) : await read(address).catch((): OwnCoin[] => []))
  return buildableCoins([...coins, ...settled.flat()])
}

const speller = createBtcCrypto({ publicKey: async () => null, getTransaction: async () => { throw new Error('this Crypto only spells addresses here') } })

/** The Account, address and spelling of the address the payments are given for Bitcoin. */
type PaymentsAddress = Pick<Session, 'address' | 'account' | 'text'>

async function paymentsAddress (service: Pick<WalletService, 'siteAddress' | 'accountOf'>): Promise<PaymentsAddress | null> {
  const found = await service.siteAddress(PAYMENTS_PRINCIPAL, 'BTC_0_1').catch(() => null)
  if (found === null || !found.ok) return null
  const account = service.accountOf(found.address.accountEntryId)
  if (account === undefined) return null
  const { address } = found
  const key = await account.accountGetKey(address.accountId, { scheme: address.scheme, path: address.path }).catch(() => null)
  if (key === null || !key.ok) return null
  const text = await speller.addressFromKey(key.publicKey, { path: address.path, ...(address.format === undefined ? {} : { format: address.format }) }).catch(() => null)
  return text === null ? null : { address, account, text }
}

/**
 * The indexes, beside the one the payments are given, whose receive addresses a payment may spend from: the ones the wallet took for the person's own
 * receiving, less any a site holds of its own. Only the built-in Account has them, because only its signer proves an index from the seed; the coins
 * at those addresses under another Account are shown in the wallet's total and are not spent by a payment.
 */
export function paymentsRefundIndexes (service: Pick<WalletService, 'ownIndexes'>, address: Pick<SiteAddress, 'accountEntryId'>): readonly number[] {
  return address.accountEntryId === MNEMONIC_ACCOUNT_ID ? service.ownIndexes(BTC_CODE) : []
}

/** The receive address at each of `indexes` in the account of the session's own path, spelled as the Crypto spells it; an index the Account will not derive is left out. */
async function refundAddresses (session: PaymentsAddress, crypto: Pick<CryptoProvider, 'addressFromKey'>, indexes: readonly number[]): Promise<string[]> {
  const parts = parseBtcPath(session.address.path)
  if (parts === null) return []
  const found: string[] = []
  for (const index of indexes) {
    const path = btcPath({ ...parts, chain: 0, index })
    const key = await session.account.accountGetKey(session.address.accountId, { scheme: schemeOfPurpose(parts.purpose), path }).catch(() => null)
    const text = key?.ok === true ? await crypto.addressFromKey(key.publicKey, { path, ...(session.address.format === undefined ? {} : { format: session.address.format }) }).catch(() => null) : null
    if (text !== null) found.push(text)
  }
  return found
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
      const key = await account.accountGetKey(address.accountId, { scheme: address.scheme, path: address.path }, { signal }).catch(() => null)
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
 * The addresses a payment spends from: the receive address the wallet pays from, its change address, and the receive address at each index the wallet took
 * for the person's own receiving (`paymentsRefundIndexes`). Null when the wallet cannot name the first two. The one list the planner's holdings and the
 * executors' coins are read from, so what the planner counts is what an executor can spend.
 */
export function paymentsSpendableAddresses (service: Pick<WalletService, 'siteAddress' | 'accountOf' | 'ownIndexes'>): () => Promise<readonly string[] | null> {
  return async () => {
    const held = await paymentsAddress(service)
    const pair = held === null ? null : await ownAddresses(held, speller).catch(() => null)
    if (held === null || pair === null) return null
    const refunds = await refundAddresses(held, speller, paymentsRefundIndexes(service, held.address))
    return [...new Set([...pair, ...refunds])]
  }
}

/** What a payment can spend: its sum and the coins it is made of, which the planner prices the inputs of a payment from. */
export interface SpendableBitcoin {
  readonly units: bigint
  readonly coins: readonly OwnCoin[]
}

/**
 * What a payment can spend: the confirmed coins of every address `paymentsSpendableAddresses` lists, a Boltz refund's included. Undefined when the first
 * two addresses cannot be named or read, which is no holding and never zero.
 */
export function paymentsSpendableBitcoin (service: Pick<WalletService, 'siteAddress' | 'accountOf' | 'ownIndexes'>, net: (origin: string) => ((fn: string, args: readonly unknown[]) => Promise<unknown>) | undefined): (origin: string) => Promise<SpendableBitcoin | undefined> {
  return async (origin) => {
    const read = net(origin)
    const addresses = read === undefined ? null : await paymentsSpendableAddresses(service)()
    if (read === undefined || addresses === null) return undefined
    const coins = await confirmedCoinsOf(addresses, read)
    return { units: coins.reduce((sum, coin) => sum + BigInt(coin.sats), 0n), coins }
  }
}

/**
 * The addresses a payment spends from, given the receive address the wallet pays from: that address, its change address and the refund addresses. A wallet
 * that cannot name the change address leaves the receive address alone, never a guess.
 */
export function paymentsBitcoinAddresses (service: Pick<WalletService, 'siteAddress' | 'accountOf' | 'ownIndexes'>): (receive: string) => Promise<readonly string[]> {
  const own = paymentsSpendableAddresses(service)
  return async (receive) => {
    const found = await own()
    return found !== null && found[0] === receive ? found : [receive]
  }
}
