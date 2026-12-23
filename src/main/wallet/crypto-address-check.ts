// Whether a Crypto would give every site connected to its coin the address it has now. The Crypto that answers the coin now spells an address from a public key; the other is
// asked for the same key and must spell it the same, or the person's sites would meet a new address. A site the Crypto in place cannot spell the address of cannot be cleared.
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { Connections } from './connections.js'
import type { CryptoProvider } from '../../wallet/crypto.js'
import type { WalletService } from './wallet-service.js'
import type { AddressRequest } from '../../wallet/crypto.js'

/** Most sites checked. A person with more connected is refused, as no site can go unchecked. */
const MAX_SITES = 500

/** A site the check could not clear: its address would change (`moved`), or the check could not be made (`unchecked`). */
export interface AddressProblem {
  readonly site: string
  readonly kind: 'moved' | 'unchecked'
}

/** What spells the address of a public key for one Crypto. */
export type Speller = Pick<CryptoProvider, 'addressFromKey'>

export interface AgainstActive {
  /** The row of the Crypto that answers a code now. */
  readonly activeRow: (code: string) => IntegrationEntry | undefined
  /** How a row's Crypto spells an address, asked on the wallet's own behalf; undefined for a row that cannot be asked. */
  readonly speller: (row: IntegrationEntry) => Speller | undefined
}

export interface AddressCheckDeps {
  readonly service: Pick<WalletService, 'siteAddress' | 'accountOf'>
  readonly connections: Pick<Connections, 'list'>
  /** The callers that hold an address choice for a code, besides those connected. */
  readonly callersOf: (code: string) => readonly string[]
  /** The Crypto in place and how each spells an address. */
  readonly against: AgainstActive
}

const hostOf = (principal: string): string => {
  const origin = principal.startsWith('integration:') ? principal.slice('integration:'.length).split('#')[0] ?? principal : principal
  return URL.canParse(origin) ? new URL(origin).host : origin
}

/** Every caller that has an address of the coin: the connected ones, and those that hold a choice. */
const callersOf = (deps: Pick<AddressCheckDeps, 'connections' | 'callersOf'>, code: string): string[] =>
  [...new Set([...deps.connections.list().filter((record) => record.code === code).map((record) => record.principal), ...deps.callersOf(code)])]

/** The address of a connected site as the Crypto in place spells it, with the key and the path it is spelled from. */
export interface HeldAddress extends PlacedKey {
  readonly site: string
  readonly address: string
}

/** A public key, and the place an address of it is spelled for. */
export interface PlacedKey {
  readonly publicKey: Uint8Array
  readonly path: string
  readonly format?: string
}

/** The address of every connected site of a coin, and the sites that could not be compared now. */
export interface HeldAddresses {
  readonly addresses: readonly HeldAddress[]
  readonly unchecked?: readonly string[]
}

export interface ConnectedAddressDeps extends Pick<AddressCheckDeps, 'service' | 'connections' | 'callersOf'>, Pick<AgainstActive, 'speller'> {
  /** Whether the person has an Account that is on. With one, a connected site that has no address now has one that cannot be read (the Account is locked); with none, there is none to keep. */
  readonly accountOn?: () => boolean
  /** The keys held for the places a site's address may be at, for a site whose Account gives no key now (`pinnedKeysOf`): undefined when they cannot be told, none for a site that was given no address. */
  readonly pinned?: (principal: string, code: string) => Promise<readonly PlacedKey[] | undefined>
}

export const requestOf = ({ path, format }: Pick<PlacedKey, 'path' | 'format'>): AddressRequest => ({ path, ...(format === undefined ? {} : { format }) })

/** The addresses the Crypto of `row` spells now for the sites connected to its coin. A site none of whose keys can be told now is `unchecked`, and so is one the Crypto spells nothing for. */
export function connectedAddresses (deps: ConnectedAddressDeps): (row: IntegrationEntry) => Promise<HeldAddresses> {
  /** The key of the address `principal` has, as its Account gives it now, else those held for the places it may be at. */
  async function keysOf (principal: string, code: string): Promise<readonly PlacedKey[] | undefined> {
    const found = await deps.service.siteAddress(principal, code)
    if (found.ok) {
      const { address } = found
      const key = await deps.service.accountOf(address.accountEntryId)?.accountGetKey(address.accountId, { scheme: address.scheme, path: address.path })
      if (key?.ok === true) return [{ publicKey: key.publicKey, ...requestOf(address) }]
    } else if (deps.accountOn?.() !== true || (found.reason !== 'no-account' && found.reason !== 'account-unavailable')) return []
    return await deps.pinned?.(principal, code)
  }

  return async (row) => {
    const speller = deps.speller(row)
    const callers = callersOf(deps, row.key)
    const addresses: HeldAddress[] = []
    const unchecked = callers.length > MAX_SITES ? [`${String(callers.length)} sites`] : []
    for (const principal of callers.slice(0, MAX_SITES)) {
      const site = hostOf(principal)
      const keys = await keysOf(principal, row.key)
      const spelled: HeldAddress[] = []
      for (const key of keys ?? []) {
        const address = await speller?.addressFromKey(key.publicKey, requestOf(key)) ?? null
        if (address !== null) spelled.push({ site, ...key, address })
      }
      addresses.push(...spelled)
      if (spelled.length !== keys?.length) unchecked.push(site)
    }
    return { addresses, ...(unchecked.length === 0 ? {} : { unchecked }) }
  }
}

/** The site whose address `row`'s Crypto would spell differently or that could not be checked, or undefined when every connected site keeps its address. */
export function addressChecker (deps: AddressCheckDeps): (row: IntegrationEntry) => Promise<AddressProblem | undefined> {
  return async (row) => {
    const code = row.key
    const active = deps.against.activeRow(code)
    const reference = active === undefined ? undefined : deps.against.speller(active)
    const candidate = deps.against.speller(row)
    if (candidate === undefined) return { site: row.name, kind: 'moved' }
    const callers = callersOf(deps, code)
    if (callers.length > MAX_SITES) return { site: `${callers.length} sites`, kind: 'unchecked' }
    for (const principal of callers) {
      const found = await deps.service.siteAddress(principal, code)
      if (!found.ok) continue
      const { address } = found
      const key = await deps.service.accountOf(address.accountEntryId)?.accountGetKey(address.accountId, { scheme: address.scheme, path: address.path })
      if (key?.ok !== true) return { site: hostOf(principal), kind: 'unchecked' }
      const request = { path: address.path, ...(address.format === undefined ? {} : { format: address.format }) }
      const own = reference === undefined ? null : await reference.addressFromKey(key.publicKey, request)
      // A Crypto in place that answers nothing leaves it unknown.
      if (own === null) return { site: hostOf(principal), kind: 'unchecked' }
      if (await candidate.addressFromKey(key.publicKey, request) !== own) return { site: hostOf(principal), kind: 'moved' }
    }
    return undefined
  }
}
