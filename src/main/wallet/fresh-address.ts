// A fresh Bitcoin address of the person's own for a later step of a payment to pay (a refund's), and the indexes the wallet has taken for them so far, whose coins a payment may spend. The path is the
// address list's, and the coin's active Crypto spells the address.
import { PAYMENTS_PRINCIPAL } from '../../broker/policy/principal.js'
import { BITCOIN_CODE } from '../../payments/assets.js'
import { MAX_OWN_INDEXES } from '../../wallet/address-groups.js'
import type { SiteAddress } from '../../wallet/triage.js'
import type { FreshAddressRefusal, WalletService } from './wallet-service.js'

/** A fresh address with the path it is derived at, or the words of why the wallet gave none. */
export type FreshBitcoin = { readonly ok: true, readonly address: string, readonly path: string } | { readonly ok: false, readonly reason: string }

/**
 * The indexes, beside the one the payments are given, whose receive addresses a payment may spend from: the ones the wallet took for the person's own
 * receiving, less any a site holds of its own. Any Account is asked to sign at them: the one that holds the keys derives them from its seed, and the answer is
 * checked against the keys the wallet pinned like every other answer, so an Account that does not know the indexes signs none of those inputs and leaves the transaction unfinished.
 */
export function paymentsRefundIndexes (service: Pick<WalletService, 'ownIndexes'>): readonly number[] {
  return service.ownIndexes(BITCOIN_CODE)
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
export function paymentsFreshBitcoin (service: Pick<WalletService, 'freshAddress' | 'accountOf' | 'speller'>): (accept: (candidate: { readonly address: string, readonly path: string }) => string | undefined, signal: AbortSignal) => Promise<FreshBitcoin> {
  return async (accept, signal) => {
    let judged: FreshBitcoin | undefined
    const prove = async (address: SiteAddress): Promise<boolean> => {
      // Each attempt is judged on its own: a proof that ends before it judges leaves nothing of the attempt before it.
      judged = undefined
      const account = service.accountOf(address.accountEntryId)
      if (account === undefined) { judged = { ok: false, reason: 'the Account that answers for Bitcoin is not available' }; return false }
      const key = await account.accountGetKey(address.accountId, { scheme: address.scheme, path: address.path }, { signal }).catch(() => null)
      if (key === null || !key.ok) { judged = { ok: false, reason: 'the Account would not give the key of the new address' }; return false }
      const text = await service.speller(BITCOIN_CODE)?.addressFromKey(key.publicKey, { path: address.path, ...(address.format === undefined ? {} : { format: address.format }) }).catch(() => null) ?? null
      if (text === null) { judged = { ok: false, reason: 'the new address could not be spelled' }; return false }
      const refusal = accept({ address: text, path: address.path })
      judged = refusal === undefined ? { ok: true, address: text, path: address.path } : { ok: false, reason: refusal }
      return refusal === undefined
    }
    const found = await service.freshAddress(PAYMENTS_PRINCIPAL, BITCOIN_CODE, { prove, signal }).catch(() => null)
    if (found === null) return { ok: false, reason: 'the wallet could not be asked for an address' }
    if (!found.ok) return found.reason === 'unproven' && judged?.ok === false ? judged : { ok: false, reason: FRESH_REFUSALS[found.reason] }
    return judged?.ok === true && judged.path === found.address.path ? judged : { ok: false, reason: FRESH_REFUSALS.unproven }
  }
}
