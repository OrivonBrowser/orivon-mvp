// Whether a Crypto would give every site connected to its coin the address it has now. The build's own Crypto spells an address from a
// public key; the installed one is asked for the same key and must spell it the same, or the person's sites would meet a new address. Where the installed Crypto alone reads and checks its coin
// (`onePath`), the reference is the Crypto that answers the coin now, and a site it cannot spell the address of cannot be cleared.
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { Connections } from './connections.js'
import type { CryptoProvider } from '../../wallet/crypto.js'
import { builtinCryptoFor } from './builtin-cryptos.js'
import type { InstalledCryptos } from './installed-cryptos.js'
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
  readonly cryptos: Pick<InstalledCryptos, 'candidate'>
  /** Given, the Crypto is compared with the one that answers its coin now, not with the build's own. */
  readonly onePath?: AgainstActive
}

const hostOf = (principal: string): string => {
  const origin = principal.startsWith('integration:') ? principal.slice('integration:'.length).split('#')[0] ?? principal : principal
  return URL.canParse(origin) ? new URL(origin).host : origin
}

/** Every caller that has an address of the coin: the connected ones, and those that hold a choice. */
const callersOf = (deps: Pick<AddressCheckDeps, 'connections' | 'callersOf'>, code: string): string[] =>
  [...new Set([...deps.connections.list().filter((record) => record.code === code).map((record) => record.principal), ...deps.callersOf(code)])]

/** The address of a connected site as the Crypto in place spells it, with the key and the path it is spelled from. */
export interface HeldAddress {
  readonly site: string
  readonly publicKey: Uint8Array
  readonly path: string
  readonly format?: string
  readonly address: string
}

/** The address of every connected site of a coin, and the first site, if any, that could not be compared now. */
export interface HeldAddresses {
  readonly addresses: readonly HeldAddress[]
  readonly unchecked?: string
}

export interface ConnectedAddressDeps extends Pick<AddressCheckDeps, 'service' | 'connections' | 'callersOf'>, Pick<AgainstActive, 'speller'> {
  /** Whether the person has an Account that is on. With one, a connected site that has no address now has one that cannot be read (the Account is locked); with none, there is none to keep. */
  readonly accountOn?: () => boolean
}

/** The addresses the Crypto of `row` spells now for the sites connected to its coin. A site whose key an Account does not give now is `unchecked`, and so is one the Crypto spells nothing for. */
export function connectedAddresses (deps: ConnectedAddressDeps): (row: IntegrationEntry) => Promise<HeldAddresses> {
  return async (row) => {
    const code = row.key
    const speller = deps.speller(row)
    const callers = callersOf(deps, code)
    const addresses: HeldAddress[] = []
    let unchecked: string | undefined = callers.length > MAX_SITES ? `${String(callers.length)} sites` : undefined
    for (const principal of callers.slice(0, MAX_SITES)) {
      const found = await deps.service.siteAddress(principal, code)
      if (!found.ok) {
        if (deps.accountOn?.() === true && (found.reason === 'no-account' || found.reason === 'account-unavailable')) unchecked ??= hostOf(principal)
        continue
      }
      const { address } = found
      const key = await deps.service.accountOf(address.accountEntryId)?.accountGetKey(address.accountId, { scheme: address.scheme, path: address.path })
      const request = { path: address.path, ...(address.format === undefined ? {} : { format: address.format }) }
      const text = key?.ok === true && speller !== undefined ? await speller.addressFromKey(key.publicKey, request) : null
      if (key?.ok !== true || text === null) unchecked ??= hostOf(principal)
      else addresses.push({ site: hostOf(principal), publicKey: key.publicKey, ...request, address: text })
    }
    return { addresses, ...(unchecked === undefined ? {} : { unchecked }) }
  }
}

/**
 * Whether every connected site keeps its address through a change of the files behind `row`: the addresses are spelled by the Crypto in place before the change, and the function answered
 * spells them again after it. A site that cannot be compared before the change is answered at once, in place of the function: nothing is moved to find out.
 */
export function addressKeeper (deps: ConnectedAddressDeps): (row: IntegrationEntry) => Promise<AddressProblem | ((moved: IntegrationEntry) => Promise<AddressProblem | undefined>)> {
  const read = connectedAddresses(deps)
  return async (row) => {
    const held = await read(row)
    if (held.unchecked !== undefined) return { site: held.unchecked, kind: 'unchecked' }
    return async (moved) => {
      const after = deps.speller(moved)
      let unchecked: string | undefined
      for (const { site, publicKey, path, format, address } of held.addresses) {
        const now = after === undefined ? null : await after.addressFromKey(publicKey, { path, ...(format === undefined ? {} : { format }) })
        if (now !== null && now !== address) return { site, kind: 'moved' }
        if (now === null) unchecked ??= site
      }
      return unchecked === undefined ? undefined : { site: unchecked, kind: 'unchecked' }
    }
  }
}

/** The site whose address `row`'s Crypto would spell differently or that could not be checked, or undefined when every connected site keeps its address. */
export function addressChecker (deps: AddressCheckDeps): (row: IntegrationEntry) => Promise<AddressProblem | undefined> {
  return async (row) => {
    const code = row.key
    let reference: Speller | undefined
    let candidate: Speller | undefined
    if (deps.onePath !== undefined) {
      const active = deps.onePath.activeRow(code)
      reference = active === undefined ? undefined : deps.onePath.speller(active)
      candidate = deps.onePath.speller(row)
    } else {
      const builtin = builtinCryptoFor(code)
      reference = builtin
      candidate = builtin === undefined ? undefined : deps.cryptos.candidate(row, builtin)
    }
    if (candidate === undefined || (reference === undefined && deps.onePath === undefined)) return { site: row.name, kind: 'moved' }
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
      // The build's own Crypto cannot spell a key it cannot encode, so there is no address to move; the active one that answers nothing leaves it unknown.
      if (own === null && deps.onePath !== undefined) return { site: hostOf(principal), kind: 'unchecked' }
      if (own !== null && await candidate.addressFromKey(key.publicKey, request) !== own) return { site: hostOf(principal), kind: 'moved' }
    }
    return undefined
  }
}
