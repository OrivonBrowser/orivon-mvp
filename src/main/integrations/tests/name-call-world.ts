// A name system's contracts as a test world: contract code a declaration is true of, a declaration that names it, and a node that answers
// about it the way the light client does, with every answer proven unless the test says otherwise.
import { keccak_256 } from '@noble/hashes/sha3.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import type { NameCallContract, NameCallFunction, NameCallRead, NameResolutionIntegration } from '../../../contracts/index.js'
import { selectorOf } from '../../../packages/coin-lib/eth/abi-read.js'
import type { ProvenRead, ProvenReadOptions } from '../../standards/routed-proven-read.js'

/** The two ERC-1967 storage slots: keccak-256 of `eip1967.proxy.implementation` and `eip1967.proxy.beacon`, each minus one. */
const ERC1967_IMPLEMENTATION_SLOT = '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc'
const ERC1967_BEACON_SLOT = '0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50'

export const REGISTRY = `0x${'11'.repeat(20)}`
export const OTHER = `0x${'22'.repeat(20)}`
export const IMPLEMENTATION = `0x${'33'.repeat(20)}`
export const NAMESPACE = '.demo'

export const HOLDER: NameCallRead = { signature: 'holderOf(bytes32)', args: ['name'], returns: 'address' }
export const RECORD: NameCallRead = { signature: 'record(bytes32,string)', args: ['name', 'key'], returns: 'text' }
export const FUNCTIONS: readonly NameCallFunction[] = [
  { signature: 'claim(bytes32)', shape: 'claim-name', args: [{ role: 'name', as: 'label-bytes32' }], now: HOLDER },
  { signature: 'setText(bytes32,string,string)', shape: 'set-record', args: [{ role: 'name', as: 'label-bytes32' }, { role: 'key' }, { role: 'value', as: 'text' }], now: RECORD }
]
/** A function that points a name at an address, with the read of the address it holds: a declaration may add it to `FUNCTIONS`. */
export const CONTENT: NameCallRead = { signature: 'contentOf(bytes32)', args: ['name'], returns: 'contenthash' }
export const SET_CONTENT: NameCallFunction = { signature: 'setContent(bytes32,bytes)', shape: 'set-record', args: [{ role: 'name', as: 'label-bytes32' }, { role: 'value', as: 'contenthash' }], now: CONTENT }
/** Every selector the honest declaration names, the reads included. */
export const SIGNATURES: readonly string[] = ['claim(bytes32)', 'holderOf(bytes32)', 'setText(bytes32,string,string)', 'record(bytes32,string)']

/** The selectors of `FUNCTIONS` and of `SET_CONTENT`, for a contract that holds both. */
export const SIGNATURES_WITH_CONTENT: readonly string[] = [...SIGNATURES, 'setContent(bytes32,bytes)', 'contentOf(bytes32)']

export const hashOf = (code: Uint8Array): string => `0x${bytesToHex(keccak_256(code))}`
const bytesOf = (hex: string): number[] => hex.match(/../g)?.map((pair) => Number.parseInt(pair, 16)) ?? []

/** Code that compares the first four bytes of the call with each signature's selector and does nothing else; `more` is any other instructions. */
export function dispatcher (signatures: readonly string[], more: readonly number[] = []): Uint8Array {
  return Uint8Array.from([...signatures.flatMap((signature) => [0x63, ...bytesOf(selectorOf(signature).slice(2)), 0x50]), ...more, 0x00])
}

/** What one address holds on the chain. */
export interface Deployed {
  readonly code: Uint8Array
  readonly implementation?: string
  readonly beacon?: string
}

export const plain = (signatures: readonly string[] = SIGNATURES, more: readonly number[] = []): Deployed => ({ code: dispatcher(signatures, more) })

const wordOf = (address: string | undefined): Uint8Array => Uint8Array.from(bytesOf(address === undefined ? '00'.repeat(32) : `${'00'.repeat(12)}${address.slice(2)}`))

export interface FakeNode {
  readonly read: (fn: string, args: readonly unknown[], options: ProvenReadOptions) => Promise<ProvenRead>
  /** The methods asked, in order, each as `getCode 0x11...`. */
  readonly asked: string[]
}

/** A node over `world`; `proven` is what every answer says of itself. */
export function nodeOver (world: Readonly<Record<string, Deployed>>, proven = true): FakeNode {
  const asked: string[] = []
  return {
    asked,
    read: async (fn, args) => {
      const address = String(args[0])
      asked.push(`${fn} ${address}`)
      const held = world[address]
      if (fn === 'getCode') return { value: held?.code ?? new Uint8Array(), proven, block: 100 }
      if (fn === 'getStorageAt') return { value: wordOf(args[1] === ERC1967_IMPLEMENTATION_SLOT ? held?.implementation : args[1] === ERC1967_BEACON_SLOT ? held?.beacon : undefined), proven, block: 100 }
      throw new Error(`not asked for: ${fn}`)
    }
  }
}

/** The declaration of the contract the world's `REGISTRY` holds, true of `deployed`. */
export function describing (deployed: Deployed, over: Partial<NameCallContract> = {}): NameCallContract {
  return { chainId: 1, address: REGISTRY, codeHash: hashOf(deployed.code), namespace: NAMESPACE, functions: FUNCTIONS, ...over }
}

export const resolverOf = (contracts: readonly NameCallContract[] | undefined, over: Partial<NameResolutionIntegration> = {}): NameResolutionIntegration =>
  ({ type: 'name-resolution', id: 'demo', name: 'Demo names', namespaces: [NAMESPACE], ...(contracts === undefined ? {} : { contracts }), ...over })
