// The keys a door's `keys` step names, by role: a Crypto is not told the paths of the address a site was given, so it names `site:<role>` and the browser finds them. `payment` is
// the address the site was given, `network` the format of the list it would be given, read without giving it an index. Another key is named by its path, which the Crypto works out
// from the first: it is told only when it is under the code's own key lists and is the one another address list the person has gives this very site, so no other site's key is told. A
// public key is told only for a request that asks to connect, or to a site that already holds its addresses; computed in main for the origin the transport derived.
import type { StandardCode } from '../../contracts/index.js'
import { keyListMatches } from '../../wallet/key-list.js'
import { choiceFor } from '../../wallet/address-groups.js'
import type { PlainValue } from '../../wallet/crypto.js'
import { siteAddressFor } from '../../wallet/triage.js'
import type { SiteAddress } from '../../wallet/triage.js'
import type { TriageStore } from './triage-store.js'
import type { WalletService } from './wallet-service.js'

export interface DoorKeyDeps {
  readonly service: Pick<WalletService, 'siteAddress' | 'accountOf' | 'sources' | 'usableLists'>
  readonly triage: Pick<TriageStore, 'state'>
  /** The subtrees whose keys the code signs with (`CRYPTO_REQUIRES`). */
  readonly keyList: (code: StandardCode) => readonly string[]
}

/** Undefined when a path is none the Crypto may name. */
export type DoorKeys = (principal: string, code: StandardCode, asks: ReadonlyArray<{ readonly scheme: string, readonly path: string }>, named: boolean, signal: AbortSignal) => Promise<PlainValue | undefined>

const ROLE = /^site:(payment|network)$/
/** The most keys one step names by path. */
const MAX_NAMED = 4

export function createDoorKeys (deps: DoorKeyDeps): DoorKeys {
  async function keyAt (role: string, at: SiteAddress, signal: AbortSignal): Promise<Record<string, PlainValue> | null> {
    const account = deps.service.accountOf(at.accountEntryId)
    if (account === undefined) return null
    const key = await account.accountGetKey(at.accountId, { scheme: at.scheme, path: at.path }, { signal }).catch(() => null)
    return key === null || !key.ok ? null : { role, scheme: at.scheme, path: at.path, publicKey: key.publicKey, ...(at.format === undefined ? {} : { format: at.format }) }
  }

  async function network (principal: string, code: StandardCode): Promise<Record<string, PlainValue> | null> {
    const lists = await deps.service.usableLists(code)
    const wanted = choiceFor(deps.triage.state(), principal, code)?.listId
    const list = wanted === undefined ? lists[0] : lists.find((each) => each.id === wanted)
    return list?.format === undefined ? null : { role: 'network', path: '', format: list.format }
  }

  return async (principal, code, asks, named, signal) => {
    const roles = new Set(asks.flatMap((ask) => ROLE.exec(ask.path)?.[1] ?? []))
    const paths = asks.filter((ask) => !ROLE.test(ask.path))
    if (paths.length > MAX_NAMED || paths.some((ask) => !keyListMatches(deps.keyList(code), ask.path))) return undefined
    const found: Record<string, PlainValue>[] = []
    if (roles.has('network')) {
      const read = await network(principal, code)
      if (read !== null) found.push(read)
    }
    if (!named || (!roles.has('payment') && paths.length === 0)) return found
    const given = await deps.service.siteAddress(principal, code)
    if (!given.ok) return found
    if (roles.has('payment')) {
      const payment = await keyAt('payment', given.address, signal)
      if (payment === null) return found
      found.push(payment)
    }
    if (paths.length === 0) return found
    // The addresses the person's lists give this site at the index it holds: a path is one of them, or it is told to nobody.
    const read = await deps.service.sources()
    const beside = read.lists.filter((list) => list.code === code).flatMap((list) => {
      const at = siteAddressFor(read, deps.triage.state(), principal, code, { listId: list.id })
      return at.ok ? [at.address] : []
    })
    for (const ask of paths) {
      // The key is read under the scheme the person's Account gives that list, whatever the Crypto wrote beside the path.
      const at = beside.find((each) => each.path === ask.path)
      const key = at === undefined ? null : await keyAt('named', at, signal)
      if (key !== null) found.push(key)
    }
    return found
  }
}
