// The Bitcoin addresses a site was given, with what a sats-connect dApp needs to build around them: the public key, the script and where
// the wallet's key for each is. Computed in main from the triage and the Account's public keys, for the principal the transport derived,
// never from anything a page said. A site holds one index of `BTC_0_1`; its `payment` address is that index on the list the site chose
// (native SegWit unless the person picked another) and its `ordinals` address is the same index on the Taproot list beside it, which
// stores nothing, so a separate address for the site moves both, and the sites of the main group share both.
import { hex } from '@scure/base'
import type { GivenAddress, Purpose, WalletNetwork } from '../../wallet/compat/sats-connect.js'
import type { GivenScript } from '../../wallet/btc/psbt-screen.js'
import { parseFormat, taprootPartnerOf } from '../../wallet/btc/btc-format.js'
import { createBtcCrypto } from '../../wallet/btc/btc-crypto.js'
import { decodeAddress, scriptKind, xOnlyOf } from '../../wallet/btc/btc-address.js'
import { choiceFor } from '../../wallet/address-groups.js'
import { siteAddressFor } from '../../wallet/triage.js'
import type { SiteAddress } from '../../wallet/triage.js'
import type { TriageStore } from './triage-store.js'
import type { WalletService } from './wallet-service.js'

const CODE = 'BTC_0_1'

export interface SiteBitcoinDeps {
  readonly service: Pick<WalletService, 'siteAddress' | 'accountOf' | 'sources' | 'usableLists'>
  readonly triage: Pick<TriageStore, 'state'>
}

export interface GivenBitcoin {
  readonly network: WalletNetwork
  /** The payment address first. */
  readonly addresses: readonly GivenAddress[]
  readonly scripts: readonly GivenScript[]
}

export interface SiteBitcoin {
  /** What `principal` was given, or null when no Account can answer for it. The Account is asked under `signal`, so the call that wants the answer ending ends the question. */
  readonly given: (principal: string, signal?: AbortSignal) => Promise<GivenBitcoin | null>
  /** The network of the list `principal` would be given an address on, read without giving it an index; null when no list answers. */
  readonly network: (principal: string) => Promise<WalletNetwork | null>
}

interface Spelled {
  readonly purpose: Purpose
  readonly address: string
  readonly script: Uint8Array
  readonly publicKey: Uint8Array
  readonly path: string
  readonly kind: 'p2wpkh' | 'p2tr'
}

export function createSiteBitcoin (deps: SiteBitcoinDeps): SiteBitcoin {
  const speller = createBtcCrypto({ publicKey: async () => null, getTransaction: async () => null })

  async function spell (purpose: Purpose, at: SiteAddress, signal?: AbortSignal): Promise<Spelled | null> {
    const account = deps.service.accountOf(at.accountEntryId)
    if (account === undefined) return null
    const key = await account.accountGetKey(at.accountId, { scheme: at.scheme, path: at.path }, signal === undefined ? undefined : { signal }).catch(() => null)
    if (key === null || !key.ok) return null
    const address = await speller.addressFromKey(key.publicKey, { path: at.path, ...(at.format === undefined ? {} : { format: at.format }) }).catch(() => null)
    const decoded = address === null ? null : decodeAddress(address)
    const kind = decoded === null ? null : scriptKind(decoded.script)
    if (address === null || decoded === null || (kind !== 'p2wpkh' && kind !== 'p2tr')) return null
    return { purpose, address, script: decoded.script, publicKey: key.publicKey, path: at.path, kind }
  }

  return {
    async network (principal) {
      const lists = await deps.service.usableLists(CODE)
      const wanted = choiceFor(deps.triage.state(), principal, CODE)?.listId
      const list = wanted === undefined ? lists[0] : lists.find((entry) => entry.id === wanted)
      return list === undefined ? null : parseFormat(list.format)?.network ?? 'mainnet'
    },
    async given (principal, signal) {
      const found = await deps.service.siteAddress(principal, CODE)
      if (!found.ok) return null
      const payment = await spell('payment', found.address, signal)
      if (payment === null) return null
      const read = await deps.service.sources()
      const partner = taprootPartnerOf(read.lists, found.address.listId)
      let ordinals: Spelled | null = null
      if (partner === found.address.listId) ordinals = { ...payment, purpose: 'ordinals' }
      else if (partner !== null) {
        const beside = siteAddressFor(read, deps.triage.state(), principal, CODE, { listId: partner })
        ordinals = beside.ok ? await spell('ordinals', beside.address, signal) : null
      }
      const all = ordinals === null ? [payment] : [payment, ordinals]
      return {
        network: parseFormat(found.address.format)?.network ?? 'mainnet',
        addresses: all.map((entry): GivenAddress => ({
          purpose: entry.purpose,
          address: entry.address,
          publicKey: hex.encode(entry.kind === 'p2tr' ? xOnlyOf(entry.publicKey) ?? entry.publicKey : entry.publicKey),
          addressType: entry.kind
        })),
        // The signer signs for the list the site chose, so only the payment address, and the ordinals address when it is the same one, are signed for.
        scripts: all.map((entry): GivenScript => ({ address: entry.address, script: entry.script, publicKey: entry.publicKey, path: entry.path, signs: entry.address === payment.address }))
      }
    }
  }
}
