// Where the browser's own payments of a coin are signed from: the path, the scheme and the format of the address the wallet gives them, the address as the installed Crypto spells it, and the keys a Crypto
// may ask for to build a payment. The address comes from the wallet's own answer to the payments, so a payment is built from the address it is signed with; the public keys come from the Account.
import { PAYMENTS_PRINCIPAL } from '../../broker/policy/principal.js'
import type { StandardCode } from '../../contracts/index.js'
import type { SiteAddress } from '../../wallet/triage.js'
import type { KeyAsk } from './crypto-client.js'
import type { BuildContext, MoneySource } from './crypto-money.js'
import type { WalletService } from './wallet-service.js'

/** The paying source of a coin, whole. `receive` and `key` are what `build` is handed (`BuildContext`). */
export type PayingSource = MoneySource & Pick<BuildContext, 'receive' | 'key'>

const LAST_NUMBER = /\d+$/

/**
 * The receive keys at the indexes the wallet took for the person's own receiving, less any a site holds of its own. Only a list whose index is the last number of its path has them beside the paying
 * address; for any other none is named.
 */
function receiveKeys (address: SiteAddress, indexes: readonly number[]): readonly KeyAsk[] {
  if (LAST_NUMBER.exec(address.path)?.[0] !== String(address.index)) return []
  return indexes.filter((index) => index !== address.index).map((index) => ({ scheme: address.scheme, path: address.path.replace(LAST_NUMBER, String(index)) }))
}

const samePlace = (a: SiteAddress, b: SiteAddress): boolean => a.accountEntryId === b.accountEntryId && a.accountId === b.accountId && a.path === b.path && a.scheme === b.scheme && a.format === b.format

/**
 * The paying source of `code`, or null when the wallet names none. `spoken` is the wallet's answer to `getAddresses` for the payments. The address is believed to be the one at the path only when the
 * wallet gives the payments the same place before and after it: the person may change the Account in between.
 */
export async function payingSource (service: Pick<WalletService, 'siteAddress' | 'accountOf' | 'ownIndexes'>, code: string, spoken: () => Promise<string>, signal: AbortSignal): Promise<PayingSource | null> {
  const before = await service.siteAddress(PAYMENTS_PRINCIPAL, code)
  if (!before.ok) return null
  const address = await spoken()
  const after = await service.siteAddress(PAYMENTS_PRINCIPAL, code)
  if (!after.ok || !samePlace(before.address, after.address)) return null
  const held = after.address
  const account = service.accountOf(held.accountEntryId)
  if (account === undefined) return null
  return {
    path: held.path,
    scheme: held.scheme,
    address,
    ...(held.format === undefined ? {} : { format: held.format }),
    receive: receiveKeys(held, service.ownIndexes(code as StandardCode)),
    async key (ask) {
      const key = await account.accountGetKey(held.accountId, ask, { signal }).catch(() => null)
      return key?.ok === true ? key.publicKey : null
    }
  }
}
