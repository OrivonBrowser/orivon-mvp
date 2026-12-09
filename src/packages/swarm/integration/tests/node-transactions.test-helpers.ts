// Signed transactions as the Swarm node would send them, made with viem so the reader under test is checked against a library that does not share its code.
import { encodeFunctionData, parseAbi } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { POSTAGE_STAMP_ADDRESS, XBZZ_TOKEN_ADDRESS } from '../../../../protocols/swarm-node/postage.js'

export const NODE_KEY = `0x${'11'.repeat(32)}` as const
export const OTHER_KEY = `0x${'22'.repeat(32)}` as const
export const NODE_ADDRESS = privateKeyToAccount(NODE_KEY).address.toLowerCase()
export const OTHER_ADDRESS = privateKeyToAccount(OTHER_KEY).address.toLowerCase()
export const BATCH_ID = `0x${'ab'.repeat(32)}` as const

const ABI = parseAbi([
  'function approve(address spender, uint256 value)',
  'function transfer(address to, uint256 value)',
  'function createBatch(address owner, uint256 initialBalancePerChunk, uint8 depth, uint8 bucketDepth, bytes32 nonce, bool immutableFlag)',
  'function topUp(bytes32 batchId, uint256 topupAmountPerChunk)',
  'function increaseDepth(bytes32 batchId, uint8 newDepth)',
  'function setPrice(uint256 price)'
])

const hex = (value: string): `0x${string}` => value as `0x${string}`

export const calls = {
  approve: (spender: string, value: bigint) => encodeFunctionData({ abi: ABI, functionName: 'approve', args: [hex(spender), value] }),
  transfer: (to: string, value: bigint) => encodeFunctionData({ abi: ABI, functionName: 'transfer', args: [hex(to), value] }),
  createBatch: (owner: string, amount: bigint, depth: number, bucketDepth = 16, immutable = true) =>
    encodeFunctionData({ abi: ABI, functionName: 'createBatch', args: [hex(owner), amount, depth, bucketDepth, `0x${'07'.repeat(32)}`, immutable] }),
  topUp: (batchId: string, amount: bigint) => encodeFunctionData({ abi: ABI, functionName: 'topUp', args: [hex(batchId), amount] }),
  increaseDepth: (batchId: string, depth: number) => encodeFunctionData({ abi: ABI, functionName: 'increaseDepth', args: [hex(batchId), depth] }),
  setPrice: (price: bigint) => encodeFunctionData({ abi: ABI, functionName: 'setPrice', args: [price] })
}

export interface TxOptions {
  readonly to?: string | null
  readonly data?: string
  readonly value?: bigint
  readonly chainId?: number
  readonly nonce?: number
  readonly gas?: bigint
  readonly gasPrice?: bigint
  readonly key?: `0x${string}`
  readonly accessList?: readonly { readonly address: `0x${string}`, readonly storageKeys: readonly `0x${string}`[] }[]
}

const bytesOf = (text: string): Uint8Array => Uint8Array.from(Buffer.from(text.slice(2), 'hex'))

function common (options: TxOptions) {
  return {
    chainId: options.chainId ?? 100,
    nonce: options.nonce ?? 0,
    gas: options.gas ?? 300_000n,
    ...(options.to === null ? {} : { to: hex(options.to ?? POSTAGE_STAMP_ADDRESS) }),
    value: options.value ?? 0n,
    data: hex(options.data ?? '0x')
  }
}

/** A legacy EIP-155 transaction, the form the node signs. */
export async function legacyTx (options: TxOptions = {}): Promise<Uint8Array> {
  const account = privateKeyToAccount(options.key ?? NODE_KEY)
  return bytesOf(await account.signTransaction({ type: 'legacy', ...common(options), gasPrice: options.gasPrice ?? 2_000_000_000n }))
}

export async function eip1559Tx (options: TxOptions = {}): Promise<Uint8Array> {
  const account = privateKeyToAccount(options.key ?? NODE_KEY)
  const price = options.gasPrice ?? 2_000_000_000n
  return bytesOf(await account.signTransaction({ type: 'eip1559', ...common(options), maxFeePerGas: price, maxPriorityFeePerGas: price, ...(options.accessList === undefined ? {} : { accessList: options.accessList }) }))
}

/** A call to the token and one to the postage contract, as the node sends them for a purchase. */
export const toToken = XBZZ_TOKEN_ADDRESS
export const toPostage = POSTAGE_STAMP_ADDRESS
