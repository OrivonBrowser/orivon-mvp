// The authority of a web3:// address (ERC-6860): an address or a name, and an optional chain after a colon. Mainnet only: no chain
// means chain 1, and any other chain is an `unsupported-chain` error that names it. Pure; it never asks the network anything.

import { Web3Error } from './errors.js'
import { LIMITS } from './limits.js'

/** ERC-3770 short names, the ids they stand for, and what a person calls the chain. */
export const CHAINS = Object.freeze([
  { short: 'eth', id: 1, name: 'Ethereum' },
  { short: 'oeth', id: 10, name: 'Optimism' },
  { short: 'gno', id: 100, name: 'Gnosis' },
  { short: 'matic', id: 137, name: 'Polygon' },
  { short: 'es-m', id: 333, name: 'EthStorage' },
  { short: 'zksync', id: 324, name: 'zkSync Era' },
  { short: 'es-t', id: 3333, name: 'EthStorage testnet' },
  { short: 'base', id: 8453, name: 'Base' },
  { short: 'holesky', id: 17000, name: 'Holesky' },
  { short: 'arb1', id: 42161, name: 'Arbitrum One' },
  { short: 'arb-nova', id: 42170, name: 'Arbitrum Nova' },
  { short: 'linea', id: 59144, name: 'Linea' },
  { short: 'scr', id: 534352, name: 'Scroll' },
  { short: 'sep', id: 11155111, name: 'Sepolia' }
])

export interface ChainFacts {
  readonly chain: string
  readonly chainId: number | null
  readonly chainName: string | null
}

/** What a chain label of an address or of a `contentcontract` record means: a number or an ERC-3770 short name. The id and name are null for a chain this table does not know. */
export function describeChain (label: string): ChainFacts {
  const lower = label.toLowerCase()
  const known = CHAINS.find((one) => one.short === lower || String(one.id) === lower)
  if (known !== undefined) return { chain: label, chainId: known.id, chainName: known.name }
  const id = /^[1-9]\d*$/.test(lower) && Number.isSafeInteger(Number(lower)) ? Number(lower) : null
  return { chain: label, chainId: id, chainName: null }
}

export const invalid = (reason: string, more: Readonly<Record<string, unknown>> = {}): Web3Error => new Web3Error('invalid-url', { reason, ...more })

/** The text after the colon: digits, or an ERC-3770 short name. Anything but Ethereum mainnet is refused. */
function checkChain (label: string, source: string): void {
  if (/^0\d*$/.test(label) || !/^[A-Za-z0-9-]+$/.test(label)) throw invalid('chain')
  const found = describeChain(label)
  if (found.chainId !== 1) throw new Web3Error('unsupported-chain', { ...found, source })
}

/** The host and the chain label of `hostport`, which holds no `@`. */
function splitChain (hostport: string): { readonly hostText: string, readonly chainText: string | null } {
  const colon = hostport.indexOf(':')
  const hostText = colon < 0 ? hostport : hostport.slice(0, colon)
  const chainText = colon < 0 ? null : hostport.slice(colon + 1)
  if (chainText !== null && (chainText === '' || chainText.includes(':'))) throw invalid('chain')
  return { hostText, chainText }
}

export type Host =
  | { readonly hostKind: 'address', readonly host: string }
  | { readonly hostKind: 'name', readonly host: string }

function readHost (hostText: string): Host {
  if (hostText === '') throw invalid('host')
  if (/^0x[0-9a-fA-F]{40}$/.test(hostText)) return { hostKind: 'address', host: hostText.toLowerCase() }
  if (/^0x[0-9a-fA-F]*$/.test(hostText) && hostText.length > 10) throw invalid('address')
  const host = hostText.toLowerCase()
  if (host.length > 255 || !/^[a-z0-9_-]+(?:\.[a-z0-9_-]+)*$/.test(host) || host.split('.').some((label) => label.length > 63)) throw invalid('host')
  return { hostKind: 'name', host }
}

export interface Authority {
  readonly host: Host
  /** The address before `@`, parsed and ignored: no reference client honours it. */
  readonly userinfo: string | null
  /** Whether the chain was written (`:1` or `:eth`), which writing the address back keeps. */
  readonly chainGiven: boolean
}

/** The authority of a URL: `[0xaddress@]host[:chain]`. */
export function parseAuthority (authority: string): Authority {
  let hostport = authority
  let userinfo: string | null = null
  const at = authority.indexOf('@')
  if (at >= 0) {
    userinfo = authority.slice(0, at)
    hostport = authority.slice(at + 1)
    if (!/^0x[0-9a-fA-F]{40}$/.test(userinfo) || hostport.includes('@')) throw invalid('userinfo')
    userinfo = userinfo.toLowerCase()
  }
  const { hostText, chainText } = splitChain(hostport)
  if (chainText !== null) checkChain(chainText, 'url')
  return { host: readHost(hostText), userinfo, chainGiven: chainText !== null }
}

/**
 * The name a person or a link wrote after the scheme, as the address bar hands it over: `[A-Za-z0-9._~-]` and an optional `:chain`,
 * no userinfo. Whether the build can open the host is `openableHost`'s.
 */
export function parseWritten (text: string): Host {
  if (text === '') throw invalid('empty')
  if (text.length > LIMITS.writtenChars) throw invalid('too-long', { limit: LIMITS.writtenChars })
  if (!/^[A-Za-z0-9._~:-]+$/.test(text)) throw invalid('host')
  const { hostText, chainText } = splitChain(text)
  if (chainText !== null) checkChain(chainText, 'url')
  return readHost(hostText)
}
