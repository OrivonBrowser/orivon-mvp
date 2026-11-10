// What the Swarm node asks of Gnosis Chain to pay for storage: the chain, the two contracts, the four calls and how their calldata reads.
// Each value is the node's own, from the fork's `crates/ant-chain` (lib.rs 86 and 89 for the contracts, tx.rs 34 for the chain id, tx.rs 293, 326,
// 341 and 351 for the signatures the selectors are of, funding.rs 40 for the bucket depth). Pure: bytes and bigints in, plain values out.

/** Gnosis Chain. The node signs every transaction for it (EIP-155). */
export const GNOSIS_CHAIN_ID = 100n
/** The postage stamp contract, lowercase. The node's default, and it is never given another (`--postage-contract` is not passed). */
export const POSTAGE_STAMP_ADDRESS = '0x45a1502382541cd610cc9068e88727426b696293'
/** The xBZZ token, lowercase. */
export const XBZZ_TOKEN_ADDRESS = '0xdbf3ea6f5bee45c02255b2c26a16f300502f68da'
/** Every batch the node creates has this bucket depth, and a batch's depth must exceed it. */
export const POSTAGE_BUCKET_DEPTH = 16

/** The first four bytes of the Keccak-256 of each signature, in hex. */
export const SELECTORS = {
  approve: '095ea7b3',
  createBatch: '5239af71',
  topUp: 'b67644b9',
  increaseDepth: '47aab79b',
  balanceOf: '70a08231'
} as const

export interface Approve { readonly spender: string, readonly amount: bigint }
export interface CreateBatch { readonly owner: string, readonly amountPerChunk: bigint, readonly depth: number, readonly bucketDepth: number, readonly immutable: boolean }
export interface TopUp { readonly batchId: string, readonly amountPerChunk: bigint }
export interface IncreaseDepth { readonly batchId: string, readonly depth: number }

const WORD = 32

const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex')

/** The selector of `data` in hex, or undefined when it holds fewer than four bytes. */
export function selectorOf (data: Uint8Array): string | undefined {
  return data.length < 4 ? undefined : hex(data.subarray(0, 4))
}

/** The `index`th argument word, when `data` is exactly the selector and `words` words: a call with trailing bytes is not read. */
function wordAt (data: Uint8Array, words: number, index: number): Uint8Array | undefined {
  return data.length === 4 + words * WORD ? data.subarray(4 + index * WORD, 4 + (index + 1) * WORD) : undefined
}

const zeros = (bytes: Uint8Array, count: number): boolean => bytes.subarray(0, count).every((byte) => byte === 0)

function addressWord (word: Uint8Array | undefined): string | undefined {
  return word !== undefined && zeros(word, 12) ? `0x${hex(word.subarray(12))}` : undefined
}

function uint256Word (word: Uint8Array | undefined): bigint | undefined {
  return word === undefined ? undefined : BigInt(`0x${hex(word)}`)
}

function smallWord (word: Uint8Array | undefined, max: number): number | undefined {
  return word !== undefined && zeros(word, WORD - 1) && (word[WORD - 1] as number) <= max ? word[WORD - 1] : undefined
}

/** `approve(address,uint256)`, or null when `data` is not exactly that call. */
export function readApprove (data: Uint8Array): Approve | null {
  if (selectorOf(data) !== SELECTORS.approve) return null
  const spender = addressWord(wordAt(data, 2, 0))
  const amount = uint256Word(wordAt(data, 2, 1))
  return spender === undefined || amount === undefined ? null : { spender, amount }
}

/** `createBatch(address,uint256,uint8,uint8,bytes32,bool)`; the nonce is the node's own random word and is not read. */
export function readCreateBatch (data: Uint8Array): CreateBatch | null {
  if (selectorOf(data) !== SELECTORS.createBatch) return null
  const owner = addressWord(wordAt(data, 6, 0))
  const amountPerChunk = uint256Word(wordAt(data, 6, 1))
  const depth = smallWord(wordAt(data, 6, 2), 255)
  const bucketDepth = smallWord(wordAt(data, 6, 3), 255)
  const immutable = smallWord(wordAt(data, 6, 5), 1)
  if (owner === undefined || amountPerChunk === undefined || depth === undefined || bucketDepth === undefined || immutable === undefined) return null
  return { owner, amountPerChunk, depth, bucketDepth, immutable: immutable === 1 }
}

/** `topUp(bytes32,uint256)`. */
export function readTopUp (data: Uint8Array): TopUp | null {
  if (selectorOf(data) !== SELECTORS.topUp) return null
  const id = wordAt(data, 2, 0)
  const amountPerChunk = uint256Word(wordAt(data, 2, 1))
  return id === undefined || amountPerChunk === undefined ? null : { batchId: hex(id), amountPerChunk }
}

/** `increaseDepth(bytes32,uint8)`. */
export function readIncreaseDepth (data: Uint8Array): IncreaseDepth | null {
  if (selectorOf(data) !== SELECTORS.increaseDepth) return null
  const id = wordAt(data, 2, 0)
  const depth = smallWord(wordAt(data, 2, 1), 255)
  return id === undefined || depth === undefined ? null : { batchId: hex(id), depth }
}

/** What a batch of `depth` holding `amountPerChunk` per chunk costs in PLUR (xBZZ has 16 decimals): the amount for each of the 2^depth chunks. */
export function planCost (amountPerChunk: bigint, depth: number): bigint {
  return amountPerChunk << BigInt(depth)
}

/** The data of `balanceOf(address)` for `address`, as the chain reads an `eth_call`. */
export function balanceOfCall (address: string): Uint8Array {
  return Uint8Array.from(Buffer.from(`${SELECTORS.balanceOf}${address.slice(2).toLowerCase().padStart(64, '0')}`, 'hex'))
}
