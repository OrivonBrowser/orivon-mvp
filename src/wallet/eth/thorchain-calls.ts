// The calls a swap through THORChain's router makes and the event its payout leaves: the deposit that starts the swap, the exact
// allowance a token deposit needs, the router's `TransferOut`, which names the deposit it pays out for in its memo, and the
// `TransferFailed` a router may write beside it (*provisional*, same reason) when the send bounced.
// Pure functions over bytes; `viem` is used here for the ABI, as in `eth-token-calls.ts`.

import { bytesToHex, decodeEventLog, encodeAbiParameters, encodeEventTopics, encodeFunctionData, hexToBytes, parseAbi, toEventSelector } from 'viem'

const abi = parseAbi([
  'function depositWithExpiry(address vault, address asset, uint256 amount, string memo, uint256 expiration) payable',
  'function approve(address spender, uint256 amount) returns (bool)',
  'event TransferOut(address indexed vault, address indexed to, address asset, uint256 amount, string memo)',
  'event TransferFailed(address indexed vault, address indexed to, address asset, uint256 amount, string memo)',
  'event Deposit(address indexed to, address indexed asset, uint256 amount, string memo)'
])

/** The first topic of each event: the decoder is handed an ABI of one event and does not compare it, so a log is told apart here. */
export const TRANSFER_OUT_TOPIC = toEventSelector('TransferOut(address,address,address,uint256,string)')
export const TRANSFER_FAILED_TOPIC = toEventSelector('TransferFailed(address,address,address,uint256,string)')
export const DEPOSIT_TOPIC = toEventSelector('Deposit(address,address,uint256,string)')

const ZERO = '0x0000000000000000000000000000000000000000'
const asHex = (address: string): `0x${string}` => address as `0x${string}`

/** The calldata of `depositWithExpiry`; an `asset` of null is the chain's own coin, which the router takes from the transaction's value. */
export function encodeDepositWithExpiry (vault: string, asset: string | null, amount: bigint, memo: string, expiration: bigint): Uint8Array {
  return hexToBytes(encodeFunctionData({ abi, functionName: 'depositWithExpiry', args: [asHex(vault), asHex(asset ?? ZERO), amount, memo, expiration] }))
}

/** The calldata of `approve(spender, amount)`. */
export function encodeApprove (spender: string, amount: bigint): Uint8Array {
  return hexToBytes(encodeFunctionData({ abi, functionName: 'approve', args: [asHex(spender), amount] }))
}

/** The spender and amount of an `approve` call, or null for any other calldata. */
export function decodeApprove (data: Uint8Array): { readonly spender: string, readonly amount: bigint } | null {
  if (data.length !== 4 + 64 || bytesToHex(data.subarray(0, 4)) !== '0x095ea7b3' || data.subarray(4, 16).some((byte) => byte !== 0)) return null
  return { spender: bytesToHex(data.subarray(16, 36)), amount: BigInt(bytesToHex(data.subarray(36, 68))) }
}

export interface RouterLog {
  readonly address: string
  readonly topics: readonly string[]
  readonly data: Uint8Array
}

/** What the router wrote when it paid out, or when a payout bounced: to whom, what, how much, and the memo that names the deposit it answers (`OUT:` and the deposit's id). */
export interface TransferOut {
  readonly vault: string
  readonly to: string
  /** The token the router paid out; null for the chain's own coin. Lower case. */
  readonly asset: string | null
  readonly amount: bigint
  readonly memo: string
}

/** What the router wrote when it took a deposit. */
export interface DepositEvent {
  /** The vault the deposit was credited to. Lower case. */
  readonly vault: string
  readonly asset: string | null
  readonly amount: bigint
  readonly memo: string
}

const assetOf = (asset: string): string | null => asset.toLowerCase() === ZERO ? null : asset.toLowerCase()
const wordsOf = (topics: readonly unknown[]): string[] => topics.filter((topic): topic is string => typeof topic === 'string')
const topicsOf = (log: RouterLog): [`0x${string}`, ...`0x${string}`[]] => log.topics as [`0x${string}`, ...`0x${string}`[]]

/** The `TransferOut` a log is, or null for any other log. The address of the log, which says it came from the router, is the caller's to check. */
export function readTransferOut (log: RouterLog): TransferOut | null {
  try {
    if (log.topics.length !== 3 || log.topics[0]?.toLowerCase() !== TRANSFER_OUT_TOPIC) return null
    const { args } = decodeEventLog({ abi, eventName: 'TransferOut', data: bytesToHex(log.data), topics: topicsOf(log), strict: true })
    return { vault: args.vault.toLowerCase(), to: args.to.toLowerCase(), asset: assetOf(args.asset), amount: args.amount, memo: args.memo }
  } catch {
    return null
  }
}

/** The `TransferFailed` a log is, or null for any other log: the router could not send to `to`, so what it was to pay went back to the vault. */
export function readTransferFailed (log: RouterLog): TransferOut | null {
  try {
    if (log.topics.length !== 3 || log.topics[0]?.toLowerCase() !== TRANSFER_FAILED_TOPIC) return null
    const { args } = decodeEventLog({ abi, eventName: 'TransferFailed', data: bytesToHex(log.data), topics: topicsOf(log), strict: true })
    return { vault: args.vault.toLowerCase(), to: args.to.toLowerCase(), asset: assetOf(args.asset), amount: args.amount, memo: args.memo }
  } catch {
    return null
  }
}

/** The `Deposit` a log is, or null for any other log. */
export function readDepositEvent (log: RouterLog): DepositEvent | null {
  try {
    if (log.topics.length !== 3 || log.topics[0]?.toLowerCase() !== DEPOSIT_TOPIC) return null
    const { args } = decodeEventLog({ abi, eventName: 'Deposit', data: bytesToHex(log.data), topics: topicsOf(log), strict: true })
    return { vault: args.to.toLowerCase(), asset: assetOf(args.asset), amount: args.amount, memo: args.memo }
  } catch {
    return null
  }
}

/** The topics and data of the router's `TransferOut`, for a test that stands in for the router. */
export function transferOutLog (out: TransferOut): { readonly topics: readonly string[], readonly data: Uint8Array } {
  const topics = encodeEventTopics({ abi, eventName: 'TransferOut', args: { vault: asHex(out.vault), to: asHex(out.to) } })
  return { topics: wordsOf(topics), data: hexToBytes(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }, { type: 'string' }], [asHex(out.asset ?? ZERO), out.amount, out.memo])) }
}

/** The topics and data of the router's `TransferFailed`, for a test that stands in for the router. */
export function transferFailedLog (out: TransferOut): { readonly topics: readonly string[], readonly data: Uint8Array } {
  const topics = encodeEventTopics({ abi, eventName: 'TransferFailed', args: { vault: asHex(out.vault), to: asHex(out.to) } })
  return { topics: wordsOf(topics), data: hexToBytes(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }, { type: 'string' }], [asHex(out.asset ?? ZERO), out.amount, out.memo])) }
}

/** The topics and data of the router's `Deposit`, for a test that stands in for the router. */
export function depositLog (event: DepositEvent): { readonly topics: readonly string[], readonly data: Uint8Array } {
  const topics = encodeEventTopics({ abi, eventName: 'Deposit', args: { to: asHex(event.vault), asset: asHex(event.asset ?? ZERO) } })
  return { topics: wordsOf(topics), data: hexToBytes(encodeAbiParameters([{ type: 'uint256' }, { type: 'string' }], [event.amount, event.memo])) }
}
