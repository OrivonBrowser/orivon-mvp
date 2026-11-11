// The identifier a Web3 Score provider files an operation's rating under: the `caip10:` identifier of the contract the
// operation calls (docs/architecture/web3-score-provider.md section Identifiers). Pure.

export interface OperationTarget {
  /** An EVM chain: its number, its CAIP-2 name (`eip155:1`) or the number as decimal text. A chain of another namespace has no subject yet. */
  readonly chainId: number | string
  /** The contract's `0x` address, in any letter case. */
  readonly address: string
}

const CHAIN_REFERENCE = /^[1-9][0-9]{0,15}$/
const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/
const CAIP10 = /^caip10:eip155:[1-9][0-9]{0,15}:0x[0-9a-f]{40}$/

function chainReference (chainId: number | string): string | undefined {
  if (typeof chainId === 'number') return Number.isSafeInteger(chainId) && chainId > 0 ? String(chainId) : undefined
  const reference = chainId.startsWith('eip155:') ? chainId.slice('eip155:'.length) : chainId
  return CHAIN_REFERENCE.test(reference) && Number.isSafeInteger(Number(reference)) ? reference : undefined
}

/**
 * The subject of an operation that calls `address` on `chainId`, or undefined when this build has none for it: the
 * confirmation then reads "not rated". Every identifier is `<type>:<value>`, so the CAIP-10 account carries its `caip10:`
 * type. The address is written in lowercase, because the bucket is the hash of the whole identifier and a provider files
 * each contract under one spelling.
 */
export function caip10For (target: OperationTarget): string | undefined {
  const reference = chainReference(target.chainId)
  if (reference === undefined || !EVM_ADDRESS.test(target.address)) return undefined
  return `caip10:eip155:${reference}:${target.address.toLowerCase()}`
}

/** Whether `id` is exactly the form `caip10For` writes, so a value that breaks it is never looked up. */
export function isCaip10 (id: string): boolean {
  return CAIP10.test(id) && Number.isSafeInteger(Number(id.split(':')[2]))
}
