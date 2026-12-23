// A name system's contracts as a test world: contract code a declaration is true of, a declaration that names it, a node the Crypto reads through `use`, and what the browser tells the Crypto.
import { keccak_256 } from '@noble/hashes/sha3.js'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { encodeAbiParameters, encodeFunctionData, parseAbi, serializeTransaction } from 'viem'
import type { Hex, TransactionSerializable } from 'viem'
import type { NameCallContract, NameCallFunction, NameCallRead, OrivonUse } from '../../../../../contracts/index.js'
import { selectorOf } from '../../../../../wallet/eth/abi-read.js'
import { ethPayload } from '../../../../../wallet/sign-payloads/eth.js'
import { ethFacts } from '../../facts.js'
import { ERC1967_BEACON_SLOT, ERC1967_IMPLEMENTATION_SLOT } from '../code-walk.js'
import { createToldReader } from '../index.js'
import type { ToldReading } from '../index.js'
import { nameCallHashOf } from '../told-input.js'

export const REGISTRY = `0x${'11'.repeat(20)}`
export const OTHER = `0x${'22'.repeat(20)}`
export const IMPLEMENTATION = `0x${'33'.repeat(20)}`
export const NAMESPACE = '.demo'
export const HELD_BY = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'
export const FIRST = 'Attila'
export const SECOND = 'Kann'
export const HIGH = 8
export const BASE = 100

export const HOLDER: NameCallRead = { signature: 'holderOf(bytes32)', args: ['name'], returns: 'address' }
export const RECORD: NameCallRead = { signature: 'record(bytes32,string)', args: ['name', 'key'], returns: 'text' }
export const CONTENT: NameCallRead = { signature: 'contentOf(bytes32)', args: ['name'], returns: 'contenthash' }
export const FUNCTIONS: readonly NameCallFunction[] = [
  { signature: 'claim(bytes32)', shape: 'claim-name', args: [{ role: 'name', as: 'label-bytes32' }], now: HOLDER },
  { signature: 'setText(bytes32,string,string)', shape: 'set-record', args: [{ role: 'name', as: 'label-bytes32' }, { role: 'key' }, { role: 'value', as: 'text' }], now: RECORD }
]
export const SET_CONTENT: NameCallFunction = { signature: 'setContent(bytes32,bytes)', shape: 'set-record', args: [{ role: 'name', as: 'label-bytes32' }, { role: 'value', as: 'contenthash' }], now: CONTENT }
export const SIGNATURES: readonly string[] = ['claim(bytes32)', 'holderOf(bytes32)', 'setText(bytes32,string,string)', 'record(bytes32,string)', 'setContent(bytes32,bytes)', 'contentOf(bytes32)']

export const hashOfCode = (code: Uint8Array): string => `0x${bytesToHex(keccak_256(code))}`
const bytesOf = (hex: string): number[] => hex.match(/../g)?.map((pair) => Number.parseInt(pair, 16)) ?? []

export function dispatcher (signatures: readonly string[], more: readonly number[] = []): Uint8Array {
  return Uint8Array.from([...signatures.flatMap((signature) => [0x63, ...bytesOf(selectorOf(signature).slice(2)), 0x50]), ...more, 0x00])
}

export interface Deployed {
  readonly code: Uint8Array
  readonly implementation?: string
}

export const plain = (signatures: readonly string[] = SIGNATURES, more: readonly number[] = []): Deployed => ({ code: dispatcher(signatures, more) })
export const held = plain()

export function describing (deployed: Deployed, over: Partial<NameCallContract> = {}): NameCallContract {
  return { chainId: 1, address: REGISTRY, codeHash: hashOfCode(deployed.code), namespace: NAMESPACE, functions: FUNCTIONS, ...over }
}

export const labelOf = (label: string): Hex => `0x${Buffer.from(label).toString('hex').padEnd(64, '0')}`
export const claimData = (label: string): Uint8Array => hexToBytes(encodeFunctionData({ abi: parseAbi(['function claim(bytes32 name)']), args: [labelOf(label)] } as never).slice(2))
export const setTextData = (label: string, key: string, value: string): Uint8Array =>
  hexToBytes(encodeFunctionData({ abi: parseAbi(['function setText(bytes32 name, string key, string value)']), args: [labelOf(label), key, value] } as never).slice(2))
export const addressWord = (address: string): Uint8Array => hexToBytes(`${'00'.repeat(12)}${address.slice(2)}`)
export const stringAnswer = (text: string): Uint8Array => hexToBytes(encodeAbiParameters([{ type: 'string' }], [text]).slice(2))
export const bytesAnswer = (bytes: Uint8Array): Uint8Array => hexToBytes(encodeAbiParameters([{ type: 'bytes' }], [`0x${bytesToHex(bytes)}`]).slice(2))

export interface NodeOptions {
  readonly world?: Readonly<Record<string, Deployed>>
  readonly proven?: boolean
  readonly holder?: string
  readonly text?: string
  readonly content?: Uint8Array
  /** Answers nothing, ever: the node is out of reach. */
  readonly silent?: boolean
  readonly refusing?: boolean
  /** The `call` view refuses though the code is answered. */
  readonly noViews?: boolean
}

export interface Asked {
  readonly fn: string
  readonly args: readonly unknown[]
  readonly code: string
  readonly proof: string | undefined
}

/** `use` over a chain: every read answers `{ value, proven, block }`, as a call asked for proof gets. */
export function nodeWith (options: NodeOptions = {}): { readonly use: OrivonUse, readonly asked: Asked[] } {
  const asked: Asked[] = []
  const world = options.world ?? { [REGISTRY]: held }
  const proven = options.proven ?? true
  const use = (async (code: string, over?: { proof?: string }) => {
    if (code !== 'ETH_NET_0_1_READONLY') return null
    const answer = (fn: string) => async (...args: unknown[]) => {
      asked.push({ fn, args, code, proof: over?.proof })
      if (options.silent === true) return await new Promise(() => {})
      if (options.refusing === true) throw new Error('no provider can answer this call now')
      const block = 100
      if (fn === 'getCode') return { value: world[String(args[0])]?.code ?? new Uint8Array(), proven, block }
      if (fn === 'getStorageAt') {
        const at = world[String(args[0])]
        const slot = args[1] === ERC1967_IMPLEMENTATION_SLOT ? at?.implementation : args[1] === ERC1967_BEACON_SLOT ? undefined : undefined
        return { value: slot === undefined ? new Uint8Array(32) : addressWord(slot), proven, block }
      }
      if (options.noViews === true) throw new Error('no answer')
      const data = (args[0] as { data: Uint8Array }).data
      const holder = bytesToHex(data.subarray(0, 4)) === selectorOf(HOLDER.signature).slice(2)
      const value = holder ? addressWord(options.holder ?? `0x${'00'.repeat(20)}`) : options.content !== undefined ? bytesAnswer(options.content) : stringAnswer(options.text ?? '')
      return { value: { data: value, revert: null, offchainLookup: null }, proven, block }
    }
    return { getCode: answer('getCode'), getStorageAt: answer('getStorageAt'), call: answer('call') }
  }) as unknown as OrivonUse
  return { use, asked }
}

export const PUBLIC_KEY = hexToBytes('0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798')
export const PATH = "m/44'/60'/0'/0/0"
export const KEYS = [{ scheme: 'secp256k1-ecdsa', path: PATH, publicKey: PUBLIC_KEY }]
export const SIGNER = '0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf'

export function transaction (data: Uint8Array, fields: { to?: string, value?: bigint, chainId?: number } = {}): Uint8Array {
  const tx = { type: 'eip1559', chainId: fields.chainId ?? 1, nonce: 3, gas: 80_000n, maxFeePerGas: 20_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n, to: (fields.to ?? REGISTRY) as Hex, data: `0x${bytesToHex(data)}`, value: fields.value ?? 0n } as TransactionSerializable
  return ethPayload('eth-transaction', hexToBytes(serializeTransaction(tx).slice(2)))
}

export interface ProviderSay {
  readonly by: string
  readonly says: string
  readonly level?: number
  readonly functions?: unknown
  readonly confirms?: readonly string[]
}

export const confirming = (by: string, hash: string | undefined, functions?: unknown): ProviderSay =>
  ({ by, says: 'judged', level: 3, ...(hash === undefined ? {} : { confirms: [hash] }), ...(functions === undefined ? {} : { functions }) })

export interface ToldOptions extends NodeOptions {
  readonly contract?: NameCallContract
  readonly providers?: (hash: string) => readonly ProviderSay[]
  readonly answers?: boolean
  readonly published?: readonly string[]
  /** The hash `told` names for the declaration, when it is not the entry's own. */
  readonly namedHash?: string
  readonly undeclared?: boolean
}

export function toldOf (over: ToldOptions = {}): { readonly told: unknown, readonly hash: string } {
  const contract = over.contract ?? describing(held)
  const hash = over.namedHash ?? nameCallHashOf(contract)
  const providers = (over.providers ?? ((each) => [confirming(FIRST, each)]))(hash).map((each) => ({ ...each, ...(each.functions === undefined ? {} : { functions: JSON.stringify(each.functions) }) }))
  const declared = over.undeclared === true ? [] : [{ by: 'Demo names', id: 'demo.names', answers: over.answers ?? true, hash, contract: JSON.stringify(contract), siblings: [] }]
  return { told: { providers, declared, ...(over.published === undefined ? {} : { published: over.published }) }, hash }
}

export interface Sheet {
  readonly reading: ToldReading
  readonly reader: ReturnType<typeof createToldReader>
  readonly asked: Asked[]
  readonly use: OrivonUse
  readonly payload: Uint8Array
}

export async function sheetOf (data: Uint8Array, over: ToldOptions & { readonly fields?: Parameters<typeof transaction>[1], readonly names?: readonly string[], readonly keys?: typeof KEYS, readonly risk?: number, readonly deadlineAt?: number } = {}): Promise<Sheet> {
  const node = nodeWith(over)
  const payload = transaction(data, over.fields)
  const reader = createToldReader()
  const facts = ethFacts(payload)
  if (facts === null) throw new Error('the payload is not read')
  const reading = await reader.read({ use: node.use, ...(over.deadlineAt === undefined ? {} : { deadlineAt: over.deadlineAt }) }, {
    request: { payload, path: PATH, scheme: 'secp256k1-ecdsa' },
    keys: over.keys ?? KEYS,
    names: over.names,
    told: toldOf(over).told,
    base: { facts, risk: over.risk ?? HIGH }
  })
  return { reading, reader, asked: node.asked, use: node.use, payload }
}

export const rowOf = (reading: ToldReading, label: string): string | undefined => reading.facts.rows.find((row) => row.label === label)?.value
export const UNKNOWN = /^Contract call \(unknown function 0x[0-9a-f]{8}\)$/
