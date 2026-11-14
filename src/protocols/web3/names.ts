// ERC-6821: a name in the host of a web3:// address stands for a contract, by the contract record its name service holds, else (for a
// name that has an address record) its address record. The client resolves only that host name, and only through the `Web3Names` it
// is handed: a name in a path argument or in a next-chunk address is never looked up, because a lookup is a request to servers a page chose.

import { toChecksumAddress, ZERO_ADDRESS, isHexAddress } from './eth-address.js'
import { Web3Error } from './errors.js'
import { describeChain, invalid, type Host } from './host.js'
import { guarded } from './reader.js'

/** The records of a name that ERC-6821 reads, as the text they hold; null for a record the name does not have. */
export interface NameRecords {
  readonly contentContract: string | null
  readonly address: string | null
}

export interface Web3Names {
  /**
   * The records of `name` (lower case) at `block`: the contract record and the address record, the address only needed when the
   * contract record is empty. Null when the name has no resolver. It never follows an offchain lookup; a
   * resolver that asks for one rejects with `ChainError('offchain')`. Other failures reject with a `ChainError`.
   */
  resolve: (name: string, query: { readonly block: number, readonly signal?: AbortSignal }) => Promise<NameRecords | null>
}

/** What a name stands for. `kind` is `ethstorage` when the record said `es-m:`, a contract on Ethereum that keeps its files elsewhere. */
export interface Contract {
  readonly kind: 'ethereum' | 'ethstorage'
  /** In lower case. */
  readonly address: string
  readonly via: 'address' | 'contentcontract' | 'addr'
}

/** The name as its name service takes it, or null when it cannot be a name of any: lower case, two labels or more, each 1 to 63 letters, digits, hyphens or underscores, the last with no underscore and not all digits. */
export function normalizeName (text: string): string | null {
  const name = text.toLowerCase()
  if (name.length > 253 || !/^(?:[a-z0-9_-]{1,63}\.)+[a-z0-9-]{1,63}$/.test(name)) return null
  return /^[0-9]+$/.test(name.slice(name.lastIndexOf('.') + 1)) ? null : name
}

/** The host this build opens: an address, or a name of any namespace. Whether a name service answers for the namespace is for the name step to find out. */
export function openableHost (host: Host): Host {
  if (host.hostKind === 'address') return host
  const name = normalizeName(host.host)
  if (name === null) throw invalid('name-service')
  return { hostKind: 'name', host: name }
}

/** The value of a contract record: an address, `eth:` and an address, `es-m:` and an address (EthStorage), or another ERC-3770 chain, which is refused. */
export function parseContentContract (value: string): { kind: 'ethereum' | 'ethstorage', address: string } {
  if (isHexAddress(value)) return { kind: 'ethereum', address: toChecksumAddress(value) }
  const prefixed = /^([A-Za-z0-9-]+):(0x[0-9a-fA-F]{40})$/.exec(value)
  if (prefixed === null) throw new Web3Error('bad-answer', { reason: 'contentcontract', step: 'name', value: value.slice(0, 128) })
  const label = (prefixed[1] ?? '').toLowerCase()
  const address = toChecksumAddress(prefixed[2] ?? '')
  if (label === 'eth') return { kind: 'ethereum', address }
  if (label === 'es-m') return { kind: 'ethstorage', address }
  throw new Web3Error('unsupported-chain', { ...describeChain(label), source: 'contentcontract' })
}

function addressOf (value: string | null, name: string): string | null {
  if (value === null || value === '') return null
  if (!isHexAddress(value)) throw new Web3Error('bad-answer', { reason: 'addr-record', step: 'name', name })
  return value.toLowerCase() === ZERO_ADDRESS ? null : value.toLowerCase()
}

/** The contract the name of a host stands for (ERC-6821). */
export async function resolveContentName (names: Web3Names, name: string, block: number, signal: AbortSignal | undefined): Promise<Contract> {
  const records = await guarded(() => names.resolve(name, { block, ...(signal === undefined ? {} : { signal }) }), signal, 'name')
  if (records === null) throw new Web3Error('name-not-found', { name, reason: 'no-resolver', in: 'host' })
  if (records.contentContract !== null && records.contentContract !== '') {
    const found = parseContentContract(records.contentContract)
    if (found.address.toLowerCase() === ZERO_ADDRESS) throw new Web3Error('name-not-found', { name, reason: 'zero-address', in: 'host' })
    return { kind: found.kind, address: found.address.toLowerCase(), via: 'contentcontract' }
  }
  const address = addressOf(records.address, name)
  if (address === null) throw new Web3Error('name-not-found', { name, reason: 'no-record', in: 'host' })
  return { kind: 'ethereum', address, via: 'addr' }
}
