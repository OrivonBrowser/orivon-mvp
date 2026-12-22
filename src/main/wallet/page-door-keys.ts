// The keys a door's `keys` step names, by role: a Crypto is not told the paths of the address a site was given, so it names `site:<role>` and the browser finds them. `payment` is
// the address the site was given, `ordinals` the one beside it at the same index, `network` the format of the list it would be given, read without giving it an index. A public key
// is told only for a request that asks to connect, or to a site that already holds its addresses; computed in main for the origin the transport derived.
import type { StandardCode } from '../../contracts/index.js'
import type { AddressListInfo } from '../../wallet/address-list.js'
import { choiceFor } from '../../wallet/address-groups.js'
import type { PlainValue } from '../../wallet/crypto.js'
import { siteAddressFor } from '../../wallet/triage.js'
import type { SiteAddress } from '../../wallet/triage.js'
import type { TriageStore } from './triage-store.js'
import type { WalletService } from './wallet-service.js'

export interface DoorKeyDeps {
  readonly service: Pick<WalletService, 'siteAddress' | 'accountOf' | 'sources' | 'usableLists'>
  readonly triage: Pick<TriageStore, 'state'>
  /** The list beside `listId` that holds the address of the same index another way, or null when there is none. */
  readonly partner: (lists: readonly AddressListInfo[], listId: string) => string | null
}

export type DoorKeys = (principal: string, code: StandardCode, asks: ReadonlyArray<{ readonly scheme: string, readonly path: string }>, named: boolean, signal: AbortSignal) => Promise<PlainValue>

const ROLE = /^site:(payment|ordinals|network)$/

export function createDoorKeys (deps: DoorKeyDeps): DoorKeys {
  async function keyAt (role: string, at: SiteAddress, signal: AbortSignal): Promise<Record<string, PlainValue> | null> {
    const account = deps.service.accountOf(at.accountEntryId)
    if (account === undefined) return null
    const key = await account.accountGetKey(at.accountId, { scheme: at.scheme, path: at.path }, { signal }).catch(() => null)
    return key === null || !key.ok ? null : { role, path: at.path, publicKey: key.publicKey, ...(at.format === undefined ? {} : { format: at.format }) }
  }

  async function network (principal: string, code: StandardCode): Promise<Record<string, PlainValue> | null> {
    const lists = await deps.service.usableLists(code)
    const wanted = choiceFor(deps.triage.state(), principal, code)?.listId
    const list = wanted === undefined ? lists[0] : lists.find((each) => each.id === wanted)
    return list?.format === undefined ? null : { role: 'network', path: '', format: list.format }
  }

  return async (principal, code, asks, named, signal) => {
    const roles = new Set(asks.flatMap((ask) => ROLE.exec(ask.path)?.[1] ?? []))
    const found: Record<string, PlainValue>[] = []
    if (roles.has('network')) {
      const read = await network(principal, code)
      if (read !== null) found.push(read)
    }
    if (!named || (!roles.has('payment') && !roles.has('ordinals'))) return found
    const given = await deps.service.siteAddress(principal, code)
    if (!given.ok) return found
    const payment = await keyAt('payment', given.address, signal)
    if (payment === null) return found
    if (roles.has('payment')) found.push(payment)
    if (!roles.has('ordinals')) return found
    const read = await deps.service.sources()
    const partner = deps.partner(read.lists, given.address.listId)
    if (partner === null) return found
    if (partner === given.address.listId) {
      found.push({ ...payment, role: 'ordinals' })
      return found
    }
    const beside = siteAddressFor(read, deps.triage.state(), principal, code, { listId: partner })
    const ordinals = beside.ok ? await keyAt('ordinals', beside.address, signal) : null
    if (ordinals !== null) found.push(ordinals)
    return found
  }
}
