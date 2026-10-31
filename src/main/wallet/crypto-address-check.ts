// Whether a Crypto would give every site connected to its coin the address it has now. The build's own Crypto spells an address from a
// public key; the installed one is asked for the same key and must spell it the same, or the person's sites would meet a new address.
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { Connections } from './connections.js'
import { builtinCryptoFor } from './builtin-cryptos.js'
import type { InstalledCryptos } from './installed-cryptos.js'
import type { WalletService } from './wallet-service.js'

/** Most sites checked: a person with more connected still has every one checked at the call itself, where a different spelling is refused. */
const MAX_SITES = 500

export interface AddressCheckDeps {
  readonly service: Pick<WalletService, 'siteAddress' | 'accountOf'>
  readonly connections: Pick<Connections, 'list'>
  /** The callers that hold an address choice for a code, besides those connected. */
  readonly callersOf: (code: string) => readonly string[]
  readonly cryptos: Pick<InstalledCryptos, 'candidate'>
}

const hostOf = (principal: string): string => {
  const origin = principal.startsWith('integration:') ? principal.slice('integration:'.length).split('#')[0] ?? principal : principal
  return URL.canParse(origin) ? new URL(origin).host : origin
}

/** The site whose address `row`'s Crypto would spell differently, or undefined when every connected site keeps its address. */
export function addressChecker (deps: AddressCheckDeps): (row: IntegrationEntry) => Promise<string | undefined> {
  return async (row) => {
    const code = row.key
    const builtin = builtinCryptoFor(code)
    const candidate = builtin === undefined ? undefined : deps.cryptos.candidate(row, builtin)
    if (builtin === undefined || candidate === undefined) return row.name
    const callers = [...new Set([...deps.connections.list().filter((record) => record.code === code).map((record) => record.principal), ...deps.callersOf(code)])].slice(0, MAX_SITES)
    for (const principal of callers) {
      const found = await deps.service.siteAddress(principal, code)
      if (!found.ok) continue
      const { address } = found
      const key = await deps.service.accountOf(address.accountEntryId)?.accountGetKey(address.accountId, { scheme: address.scheme, path: address.path })
      if (key?.ok !== true) continue
      const request = { path: address.path, ...(address.format === undefined ? {} : { format: address.format }) }
      const own = await builtin.addressFromKey(key.publicKey, request)
      if (own !== null && await candidate.addressFromKey(key.publicKey, request) !== own) return hostOf(principal)
    }
    return undefined
  }
}
