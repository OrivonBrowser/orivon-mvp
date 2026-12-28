// What the browser's own move of a Crypto's files (`../preinstalled/carried-move.ts`) does to the addresses of the connected sites. Nobody is asked, and a copy this browser cannot use is not
// left in place for a site that cannot be compared: a site whose Account gives no key is compared by the keys held for it, a site that still cannot be is named, and one the new copy says nothing of
// yet is compared when the Accounts next say something, and told to the person if its address is another one.
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { pinName } from './account-key-pins.js'
import type { AccountKeyPins } from './account-key-pins.js'
import { connectedAddresses, requestOf } from './crypto-address-check.js'
import type { ConnectedAddressDeps, HeldAddress, PlacedKey } from './crypto-address-check.js'
import type { WalletService } from './wallet-service.js'
import type { TriageState } from '../../wallet/address-groups.js'
import { placesOfCaller } from '../../wallet/triage.js'

export interface PinnedKeysDeps {
  readonly service: Pick<WalletService, 'sources'>
  readonly triage: () => TriageState
  readonly entries: () => readonly IntegrationEntry[]
  readonly pins: Pick<AccountKeyPins, 'get' | 'at' | 'heldBack'>
}

/**
 * The keys held for the places the address of a site may be at. A key an installed Account answered is held before it is believed, so a site that was given an address has its key among them.
 * Undefined when they cannot be told: none is held there, or the file of keys cannot be read for an Account the address may be of.
 */
export function pinnedKeysOf (deps: PinnedKeysDeps): NonNullable<ConnectedAddressDeps['pinned']> {
  return async (principal, code) => {
    const places = placesOfCaller(await deps.service.sources(), deps.triage(), principal, code)
    if (places === undefined) return undefined
    if (places.length === 0) return []
    const keys: PlacedKey[] = []
    for (const { path, scheme, format, account } of places) {
      for (const row of deps.entries()) {
        if (row.type !== 'account' || row.state !== 'on' || row.principal === undefined || (account !== undefined && account.entryId !== row.id)) continue
        if (deps.pins.heldBack(row.principal) !== undefined) return undefined
        const held = account === undefined ? deps.pins.at(row.principal, scheme, path) : [deps.pins.get(row.principal, pinName(account.id, scheme, path))]
        for (const publicKey of held) if (publicKey !== undefined) keys.push({ publicKey, ...requestOf({ path, ...(format === undefined ? {} : { format }) }) })
      }
    }
    return keys.length === 0 ? undefined : keys
  }
}

/** What a change of a Crypto's files did to the connected sites: the first whose address is another one now, and those that could not be compared. */
export interface AddressesAfter {
  readonly moved?: string
  readonly unchecked: readonly string[]
}

export interface CarriedAddressDeps extends ConnectedAddressDeps {
  /** The row of `moved` as it is now; undefined once it is gone. */
  readonly rowNow: (moved: IntegrationEntry) => IntegrationEntry | undefined
  /** Calls `listener` when the Accounts, their lists or the registry change. Returns the removal. */
  readonly onChange: (listener: () => void) => () => void
  /** Tells the person that the Crypto of `row` spells the address of `site` differently from the copy it took the place of. */
  readonly tell: (row: IntegrationEntry, site: string) => void
}

/** Spells the addresses of the connected sites before the files of a row's Crypto move; what it answers spells them again, by the row after the move. */
export type AddressesKept = (row: IntegrationEntry) => Promise<(moved: IntegrationEntry) => Promise<AddressesAfter>>

export function addressKeeper (deps: CarriedAddressDeps): AddressesKept {
  const read = connectedAddresses(deps)

  async function compare (held: readonly HeldAddress[], row: IntegrationEntry): Promise<{ readonly moved: readonly HeldAddress[], readonly silent: readonly HeldAddress[] }> {
    const speller = deps.speller(row)
    const moved: HeldAddress[] = []
    const silent: HeldAddress[] = []
    for (const each of held) {
      const address = await speller?.addressFromKey(each.publicKey, requestOf(each)) ?? null
      if (address === null) silent.push(each)
      else if (address !== each.address) moved.push(each)
    }
    return { moved, silent }
  }

  /** Compares `waiting` at each change until the Crypto has spelled every one of them, and tells the person of each site whose address is another one. */
  function compareLater (row: IntegrationEntry, waiting: readonly HeldAddress[]): void {
    let left = waiting
    let busy = false
    const stop = deps.onChange(() => {
      const current = deps.rowNow(row)
      if (current === undefined) stop()
      if (current === undefined || busy) return
      busy = true
      void compare(left, current).then(({ moved, silent }) => {
        left = silent
        if (silent.length === 0) stop()
        for (const site of new Set(moved.map((each) => each.site))) deps.tell(current, site)
      }).catch((error: unknown) => { console.warn(`[wallet] the addresses of connected sites could not be compared yet: ${String(error)}`) }).finally(() => { busy = false })
    })
  }

  return async (row) => {
    const held = await read(row)
    return async (moved) => {
      const after = await compare(held.addresses, moved)
      const first = after.moved[0]
      if (first !== undefined) return { moved: first.site, unchecked: [] }
      if (after.silent.length > 0) compareLater(moved, after.silent)
      return { unchecked: [...new Set([...held.unchecked ?? [], ...after.silent.map((each) => each.site)])] }
    }
  }
}
